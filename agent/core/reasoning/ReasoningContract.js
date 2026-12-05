/**
 * ReasoningContract — kontrak data antar-stage pipeline reasoning (Roadmap R1).
 *
 * Prinsip yang diwujudkan modul ini (dari NEXUS Reasoning Architecture v1.0 §5):
 *  - "Boundary contract": tiap stage pipeline bertukar OBJEK BERSKEMA, bukan
 *    teks bebas. Output LLM diperiksa melawan skema SEBELUM diteruskan —
 *    pola yang sama dengn rulebook.validateFinding di jalur scanner.
 *  - "Safety is enforced by code" (§2.5): action_type dibatasi ALLOWLIST.
 *    Model tidak bisa mengeksekusi shell arbitrer hanya dengan menghasilkan
 *    JSON yang valid — ia harus memilih aksi yang dikenal sistem.
 *  - Zero-dependency: TIDAK pakai ajv. Validator mini di sini mendukung tepat
 *    subset JSON Schema yang dipakai LocalIntelligence.schemas (type,
 *    properties, required, items, enum, additionalProperties) sehingga skema
 *    di file ini suatu saat bisa dikompilasi jadi grammar GBNF tanpa diubah.
 *
 * Murni & deterministik (kecuali persistEnvelope — I/O best-effort), jadi
 * seluruh kontrak bisa diuji offline tanpa model.
 */
const fs = require("fs-extra");
const path = require("path");
const crypto = require("crypto");

const REPO_ROOT = path.join(__dirname, "..", "..", "..");

// ─── Enum terkunci (satu sumber kebenaran) ─────────────────────────────────
// Allowlist aksi yang boleh diminta reasoning ke eksekusi (v1 cermin tipe
// action milik Validator + aksi non-fisik pipeline). TIDAK ada "run_shell".
const ENFORCEABLE_ACTIONS = Object.freeze([
  "FILE_CREATE",
  "FILE_REPLACE",
  "FILE_APPEND",
  "FILE_DELETE",
  "INSPECT_FILE",
  "RUN_TEST",
  "RUN_GUARD",
  "QUERY_KNOWLEDGE",
  "ESCALATE_MODEL",
  "NOOP",
]);
const HYPOTHESIS_STATUSES = Object.freeze(["untested", "supported", "refuted"]);
const RISK_LEVELS = Object.freeze(["low", "medium", "high"]);
const EVAL_STATUSES = Object.freeze(["passed", "failed", "partial", "blocked"]);
const NEXT_ACTIONS = Object.freeze([
  "retry",
  "reanalyze",
  "escalate",
  "stop",
  "done",
]);
const FAILURE_KINDS = Object.freeze([
  "syntax",
  "schema",
  "migration",
  "route",
  "view",
  "runtime",
  "test",
  "resource",
  "policy",
  "unknown",
]);

// ─── Empat kontrak §5.1–5.4 (subset skema gaya LocalIntelligence) ──────────
const stringArray = { type: "array", items: { type: "string" } };
const looseObject = { type: "object", additionalProperties: true };

const CONTRACT_SCHEMAS = Object.freeze({
  // §5.1 — apa yang dibutuhkan reasoning SEBELUM berpikir.
  reasoningContext: {
    type: "object",
    properties: {
      task_id: { type: "string" },
      goal: { type: "string" },
      constraints: stringArray,
      project_state: looseObject,
      retrieved_knowledge: {
        type: "array",
        items: {
          type: "object",
          properties: { source: { type: "string" }, ref: { type: "string" } },
          required: ["source"],
          additionalProperties: true,
        },
      },
      previous_attempts: { type: "array", items: looseObject },
      acceptance_criteria: stringArray,
    },
    required: ["task_id", "goal", "acceptance_criteria"],
  },
  // §5.2 — hasil berpikir: hipotesis + strategi + pilihan + rencana verifikasi.
  reasoningResult: {
    type: "object",
    properties: {
      task_id: { type: "string" },
      problem_summary: { type: "string" },
      hypotheses: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            statement: { type: "string" },
            evidence: { type: "array", items: { type: "string" } },
            status: { type: "string", enum: HYPOTHESIS_STATUSES },
          },
          required: ["id", "statement", "status"],
        },
      },
      information_gaps: stringArray,
      strategies: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            description: { type: "string" },
            expected_outcome: { type: "string" },
            risk: { type: "string", enum: RISK_LEVELS },
          },
          required: ["id", "description"],
        },
      },
      selected_strategy: { type: "string" },
      verification_plan: stringArray,
      // Artefak generatif (mis. blueprint JSON) menempel lewat dua field ini,
      // bukan sebagai teks bebas.
      artifact_type: { type: "string" },
      artifact: looseObject,
      // Nalar model ASLI dalam teks bebas — diset lewat RC.isNalarEnabled()
      // (default ON sejak 29 Okt; NEXUS_NALAR=0 mematikan). Field opsional: tanpa
      // nalar, envelope tidak pernah memilikinya (bukan ilusi “pikiran” template R1).
      nalar: { type: "string" },
    },
    required: ["task_id", "problem_summary", "strategies", "selected_strategy"],
  },
  // §5.3 — permintaan tindakan; action_type HARUS dari allowlist.
  actionRequest: {
    type: "object",
    properties: {
      task_id: { type: "string" },
      action_id: { type: "string" },
      action_type: { type: "string", enum: ENFORCEABLE_ACTIONS },
      target: { type: "string" },
      reason: { type: "string" },
      expected_result: { type: "string" },
      requires_approval: { type: "boolean" },
    },
    required: ["task_id", "action_id", "action_type", "target"],
  },
  // §5.4 — penilaian berbasis bukti terhadap hasil eksekusi.
  evaluationResult: {
    type: "object",
    properties: {
      task_id: { type: "string" },
      status: { type: "string", enum: EVAL_STATUSES },
      criteria: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            expected: {},
            actual: {},
            passed: { type: "boolean" },
            evidence_ref: { type: "string" },
          },
          required: ["name", "passed"],
        },
      },
      failure_summary: { type: "string" },
      failure_kind: { type: "string", enum: FAILURE_KINDS },
      next_action: { type: "string", enum: NEXT_ACTIONS },
    },
    required: ["task_id", "status", "criteria"],
  },
});

// ─── Validator mini subset JSON Schema (gaya SCHEMAS LocalIntelligence) ────
function typeOf(value) {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  if (typeof value === "number")
    return Number.isInteger(value) ? "integer" : "number";
  return typeof value; // string, boolean, object, undefined, function
}

function validateAgainstSchema(schema, value, pointer, errors) {
  if (!schema || Object.keys(schema).length === 0) return; // {} = bebas

  const t = schema.type;
  if (t === "integer") {
    if (typeOf(value) !== "integer") {
      errors.push(`${pointer}: expected integer, got ${typeOf(value)}`);
      return;
    }
  } else if (t) {
    const vt = typeOf(value);
    const ok =
      vt === t ||
      (t === "integer" && vt === "number") ||
      (t === "number" && vt === "integer");
    if (!ok) {
      errors.push(`${pointer}: expected ${t}, got ${vt}`);
      return;
    }
  }

  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(
      `${pointer}: '${value}' not in enum [${schema.enum.join(", ")}]`,
    );
  }

  if (
    t === "object" &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    for (const req of schema.required || []) {
      if (value[req] === undefined)
        errors.push(`${pointer}: missing required '${req}'`);
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (value[key] !== undefined)
        validateAgainstSchema(sub, value[key], `${pointer}.${key}`, errors);
    }
    // additionalProperties: object schema → validasi sisanya; true → bebas.
    if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === "object"
    ) {
      const known = new Set(Object.keys(schema.properties || {}));
      for (const [key, v] of Object.entries(value)) {
        if (!known.has(key))
          validateAgainstSchema(
            schema.additionalProperties,
            v,
            `${pointer}.${key}`,
            errors,
          );
      }
    }
  }

  if (t === "array" && schema.items && Array.isArray(value)) {
    value.forEach((item, i) =>
      validateAgainstSchema(schema.items, item, `${pointer}[${i}]`, errors),
    );
  }
}

/**
 * Validasi objek melawan satu kontrak. Tidak melempar — selalu mengembalikan
 * { valid, errors[] } supaya pemanggil bisa memutuskan (retry vs tolak).
 */
function validateContract(name, value) {
  const schema = CONTRACT_SCHEMAS[name];
  if (!schema)
    throw new Error(
      `Unknown contract '${name}' (Known: ${Object.keys(CONTRACT_SCHEMAS).join(", ")})`,
    );
  const errors = [];
  validateAgainstSchema(schema, value, `$`, errors);
  return { valid: errors.length === 0, errors };
}

// ─── Factory fail-fast (contract-first: objek cacah ditolak di tempat lahir) ─
function enforce(name, obj) {
  const { valid, errors } = validateContract(name, obj);
  if (!valid) throw new Error(`${name} invalid: ${errors.join("; ")}`);
  return obj;
}

function makeContext(fields) {
  return enforce("reasoningContext", {
    constraints: [],
    retrieved_knowledge: [],
    previous_attempts: [],
    ...fields,
  });
}
function makeResult(fields) {
  return enforce("reasoningResult", {
    hypotheses: [],
    information_gaps: [],
    verification_plan: [],
    ...fields,
  });
}
function makeActionRequest(fields) {
  return enforce("actionRequest", { requires_approval: false, ...fields });
}
function makeEvaluationResult(fields) {
  return enforce("evaluationResult", {
    criteria: [],
    failure_kind: "unknown",
    next_action: "done",
    ...fields,
  });
}

// ─── Pembungkus blueprint (R1: output generatif pertama yang berkontrak) ────
/**
 * Bungkus blueprint JSON yang LOLOS guard menjadi ReasoningResult lite.
 * Dipanggil HANYA di jalur GENERATE sukses — sama pola "capture after gate"
 * pada flywheel scanner: yang masuk kontrak adalah yang sudah terbukti.
 */
function wrapBlueprintAsResult(
  blueprint,
  { taskId, goal, score = null, attempts = 1 } = {},
) {
  if (!taskId) throw new Error("wrapBlueprintAsResult: taskId wajib");
  const evidence = [`blueprint:${taskId}`];
  if (score !== null) evidence.push(`blueprint_score:${score}`);
  return makeResult({
    task_id: taskId,
    problem_summary: goal
      ? String(goal).slice(0, 300)
      : `Blueprint ${blueprint.project_name || taskId}`,
    hypotheses: [
      {
        id: "hyp-001",
        statement: `Blueprint '${blueprint.project_name || taskId}' lolos guard deterministik`,
        evidence,
        status: "supported",
      },
    ],
    strategies: [
      {
        id: "strategy-001",
        description: "generate-blueprint + schema-guard + score-gate",
        expected_outcome: "NEXUS_BLUEPRINT.json tervalidasi siap scaffolding",
        risk: "low",
      },
    ],
    selected_strategy: "strategy-001",
    verification_plan: [
      "validator.validate(blueprint)",
      "blueprint_score >= MIN_BLUEPRINT_SCORE",
    ],
    artifact_type: "blueprint",
    artifact: blueprint,
    _attempts: attempts,
  });
}

/** Ambil kembali blueprint dari selubung; gagal bila bukan artefak blueprint. */
function unwrapBlueprint(result) {
  if (!result || result.artifact_type !== "blueprint" || !result.artifact) {
    throw new Error("unwrapBlueprint: ReasoningResult bukan artefak blueprint");
  }
  return result.artifact;
}

// ─── Fingerprint deterministik (bekal no-progress detection di R2) ─────────
// Kunci deteksi "strategi/error berubah atau tidak" antar percobaan: hash
// stabil atas objek (kunci disortir → tidak bergantung urutan property).
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
function fingerprint(obj) {
  return crypto
    .createHash("md5")
    .update(stableStringify(obj))
    .digest("hex")
    .slice(0, 12);
}

// ─── Persistensi best-effort (jangan pernah menjatuhkan pipeline) ──────────
const ENVELOPE_REL = path.join("memory", "operational", "reasoning");

function isEnabled() {
  // Promosi 29 Okt: DEFAULT ON (bukti pilot R2 10/10 + benchmark R5 15/15,
  // verdict B6 keep_infinity). Escape hatch: set NEXUS_REASONING=0 untuk
  // kembali persis ke perilaku lama (semua jalur reasoning digerbangi fungsi ini).
  return process.env.NEXUS_REASONING !== "0";
}

function isNalarEnabled() {
  // Promosi 29 Okt:DEFAULT ON setelah B tervalidasi end-to-end live — run
  // `bookmark-manager` menerbitkan nalar ASLI model (bukan template), dan
  // task `reasoning_nalar` sudah terdaftar di ALLOWED_TASKS. Escape hatch:
  // NEXUS_NALAR=0 mematikan SATU panggilan inferensi tambahan ini (patut
  // diingat: tiap generate membayar ±2-4 mnt ekstra di Vega 8).
  // Kompat rename 29 Okt (`nalur`→`nalar`): kunci lama NEXUS_NALUR=0 turut
  // mematikan, agar pengguna yang belum sempat mengganti .env tak diam-diam
  // dapat ON. default ON: hanya OFF eksplisit (key baru ATAU lama) yang mematikan.
  return process.env.NEXUS_NALAR !== "0" && process.env.NEXUS_NALUR !== "0";
}

async function persistEnvelope(
  envelope,
  { dir = path.join(REPO_ROOT, ENVELOPE_REL), taskId } = {},
) {
  try {
    await fs.ensureDir(dir);
    const id = taskId || envelope.task_id;
    const file = path.join(dir, `${id}.json`);
    await fs.writeJson(
      file,
      { ...envelope, _savedAt: new Date().toISOString() },
      { spaces: 2 },
    );
    return file;
  } catch (_) {
    return null; // kontrak penyimpanan tidak boleh mematikan generasi
  }
}

module.exports = {
  ENFORCEABLE_ACTIONS,
  HYPOTHESIS_STATUSES,
  RISK_LEVELS,
  EVAL_STATUSES,
  NEXT_ACTIONS,
  FAILURE_KINDS,
  CONTRACT_SCHEMAS,
  ENVELOPE_REL,
  validateContract,
  makeContext,
  makeResult,
  makeActionRequest,
  makeEvaluationResult,
  wrapBlueprintAsResult,
  unwrapBlueprint,
  fingerprint,
  stableStringify,
  isEnabled,
  isNalarEnabled,
  persistEnvelope,
};
