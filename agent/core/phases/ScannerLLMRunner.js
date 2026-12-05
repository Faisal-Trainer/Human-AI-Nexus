const fs = require("fs-extra");
const path = require("path");
const crypto = require("crypto");
const rulebook = require("../../tools/lib/rulebook");

/**
 * 🤖 ScannerLLMRunner — perekat pipeline "Guard-as-Rule → LLM → Guard Gate →
 * Grouped Cache" (Tahap 1 pilot: seo-analyzer).
 *
 * Alur (dieksekusi SERIAL di proses utama, BUKAN di worker scanner — satu model
 * resident agar RAM/Vega 8 aman):
 *   1. cache lookup  : memory/cache/scanners/<scannerId>/<md5(scannerId+rulesHash+contentHash)>.json
 *                      HIT → kembalikan temuan tersimpan, tanpa sentuh LLM.
 *   2. LLM generate  : aturan rulebook jadi system prompt; output dipaksa JSON
 *                      findings[] via GBNF schema (options.schema LocalIntelligence).
 *   3. guard gate    : tiap temuan lulus validator deterministik rulebook +
 *                      de-dup terhadap kind yang sudah dilaporkan scanner regex.
 *                      Yang gagal → karantina logs/scanner-llm-rejects.json,
 *                      TIDAK pernah masuk cache (pola gerbang-before-write blueprint).
 *   4. persist       : hanya hasil lolos gerbang ditulis ke cache berkelompok.
 *
 * Fallback: LLM mati/timeout → return [] tanpa throw; pipeline deterministik
 * tetap utuh. LLM hanya MENAMBAH temuan advisory — tidak pernah menimpa temuan
 * regex dan tidak pernah mutate kode (konvensi Bot vs Guard).
 */

const CACHE_REL = path.join("memory", "cache", "scanners");
const REJECTS_REL = path.join("logs", "scanner-llm-rejects.json");
// Flywheel LoRA per-scanner (Tahap 3): sampel 'konten→temuan lolos gerbang'
// berlabel source — bahan DatasetExtractor/ModelTrainer scan-train.
const TRAIN_REL = path.join("memory", "datasets", "scanners");
// Kelompok cache SELALU di root repo (bukan root sandbox) supaya lintas project
// tergerup per scanner — sama seperti cache global blueprint (getEngineRoot).
const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const DEFAULT_MAX_CHARS = 8000; // budget konten per file → muat context 4096
const DEFAULT_LLM_TIMEOUT_MS = 120000;

// GBNF-backed JSON schema: memaksa bentuk output, bukan sekadar harapan prompt.
const FINDINGS_SCHEMA = {
  type: "object",
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string" },
          severity: { type: "string" },
          file: { type: "string" },
          message: { type: "string" },
          rationale: { type: "string" },
          recommendation: { type: "string" },
        },
        required: ["kind", "severity", "file", "message"],
      },
    },
  },
  required: ["findings"],
};

function contentHashOf(scannerId, rulesHash, contents) {
  // Deterministik: file di-sort, hash per file atas konten yang sudah dipotong.
  const parts = [...contents.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(
      ([f, c]) => `${f}:${crypto.createHash("md5").update(c).digest("hex")}`,
    );
  return crypto
    .createHash("md5")
    .update(JSON.stringify([scannerId, rulesHash, parts]))
    .digest("hex");
}

/** Ekstrak objek JSON pertama dari output LLM (toleransi prose pagar kode). */
function extractFirstJson(text) {
  if (!text) return null;
  const s = String(text);
  const start = s.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(s.slice(start, i + 1));
        } catch (_) {
          return null;
        }
      }
    }
  }
  return null;
}

function buildPrompt(scannerId, contents, maxChars) {
  const files = [...contents.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  const body = files
    .map(([f, c]) => `--- FILE: ${f} ---\n${String(c).slice(0, maxChars)}`)
    .join("\n\n");
  return `[SCANNER=${scannerId}] Review file-file berikut HANYA menurut aturan rulebook. Hasilkan maksimal 8 temuan baru dalam JSON {"findings":[{kind,severity,file,message,rationale,recommendation}]} — jangan mengarang file, jangan mengulang temuan deterministik.\n\n${body}`;
}

/** Temuan regex scanner → set kind yang sudah dilaporkan (base de-dup). */
function existingKinds(baseFindings) {
  const kinds = new Set();
  for (const f of baseFindings || []) {
    const m = /kind[:\s]+([a-z0-9-]+)/i.exec(f.message || "");
    if (m) kinds.add(m[1].toLowerCase());
    // bentuk pesan scanner: "<label> — N file (project)." → label→kind tak langsung;
    // fallback: cocokkan nama file agregat bila sama.
    if (f.file) kinds.add(`file:${rulebook.normRel(f.file)}`);
  }
  return kinds;
}

const ALLOWED_SEVERITIES = new Set(["CRITICAL", "WARNING", "INFO"]);
const VALID_KIND_RE = /^[a-z0-9][a-z0-9_-]{1,64}$/;

/**
 * Validasi ketat struktur kandidat temuan LLM sebelum masuk gerbang rulebook/cache.
 * @returns {{ ok: boolean, reason?: string }}
 */
function validateCandidateSchema(f, projectRoot = null, knownFiles = null) {
  if (!f || typeof f !== "object" || Array.isArray(f)) {
    return { ok: false, reason: "schema: finding must be an object" };
  }
  const sev = String(f.severity || "").toUpperCase();
  if (!ALLOWED_SEVERITIES.has(sev)) {
    return {
      ok: false,
      reason: `schema: invalid severity '${f.severity}' (allowed: CRITICAL, WARNING, INFO)`,
    };
  }
  const kind = String(f.kind || "").trim().toLowerCase();
  if (!VALID_KIND_RE.test(kind)) {
    return {
      ok: false,
      reason: `schema: invalid kind '${f.kind}' (must match ^[a-z0-9][a-z0-9_-]{1,64}$)`,
    };
  }
  const rawFile = String(f.file || "").trim();
  if (!rawFile || rawFile.includes("\0")) {
    return { ok: false, reason: "schema: missing or invalid file path" };
  }
  const normFile = rulebook.normRel(rawFile);
  if (
    !normFile ||
    path.isAbsolute(rawFile) ||
    normFile.startsWith("..") ||
    normFile.includes("/../")
  ) {
    return {
      ok: false,
      reason: `security: file path escapes project root ('${rawFile}')`,
    };
  }
  if (projectRoot) {
    const resolvedRoot = path.resolve(projectRoot);
    const resolvedFile = path.resolve(resolvedRoot, normFile);
    const rel = path.relative(resolvedRoot, resolvedFile);
    const inKnown = knownFiles instanceof Set && knownFiles.has(normFile);
    if (
      rel.startsWith("..") ||
      path.isAbsolute(rel) ||
      (!inKnown && !fs.existsSync(resolvedFile))
    ) {
      return {
        ok: false,
        reason: `grounding: claimed file does not exist in project root ('${normFile}')`,
      };
    }
  }
  if (typeof f.message !== "string" || !f.message.trim()) {
    return { ok: false, reason: "schema: message must be a non-empty string" };
  }
  return { ok: true };
}

class ScannerLLMRunner {
  /**
   * @param {object} engine  NexusEngine (untuk log) — boleh null di test.
   * @param {object} [deps]  { llm, repoRoot } — injeksi stub/temp untuk TDD.
   */
  constructor(engine = null, deps = {}) {
    this.engine = engine;
    this.llm = deps.llm || null; // lazy: baru require bila tahap LLM aktif
    this.repoRoot = deps.repoRoot || REPO_ROOT;
    // Tahap 4: GGUF adapter per-scanner selalu di models/ root repo nyata
    // (deps.modelsRoot diinjeksi temp saat TDD).
    this.modelsRoot = deps.modelsRoot || REPO_ROOT;
    this._swapped = false; // ada swap adapter aktif → dispose wajib pulihkan base
  }

  log(msg, level = "info") {
    if (this.engine && typeof this.engine.log === "function") {
      this.engine.log(msg, level);
    }
  }

  cacheDir(scannerId) {
    return path.join(this.repoRoot, CACHE_REL, scannerId);
  }

  /** 🔄 Tahap 4: path GGUF adapter hasil `nexus scan-train --scanner <id>`. */
  scannerModelFile(scannerId) {
    return path.join(this.modelsRoot, "models", `nexus-${scannerId}.gguf`);
  }

  _repoRoot() {
    return this.repoRoot;
  }

  /**
   * Tahap enhancement LLM untuk satu scanner. Serial, aman dipanggil berulang.
   * @param {string} scannerId   id manifest (mis. 'seo-analyzer')
   * @param {string} rulebookId  id rulebook (mis. 'seo')
   * @param {Map<string,string>} contents  file rel → konten (sudah dibaca scanner)
   * @param {object} [opts]      { baseFindings } temuan regex yang sudah ada
   * @returns {Promise<{findings: object[], stats: {hits:number, generated:number, rejected:number}}>}
   */
  async enhance(scannerId, rulebookId, contents, opts = {}) {
    const stats = { hits: 0, generated: 0, rejected: 0 };
    const rb = rulebook.getRulebook(rulebookId);
    const maxChars =
      parseInt(process.env.NEXUS_LLM_MAX_CHARS, 10) || DEFAULT_MAX_CHARS;

    // Hash dihitung atas konten TERPOTONG yang benar-benar dikirim ke LLM,
    // supaya key cache selalu identik dengan prompt yang dipakai.
    const clipped = new Map(
      [...contents.entries()].map(([f, c]) => [
        f,
        String(c).slice(0, maxChars),
      ]),
    );
    const rHash = rulebook.rulesHash(rb.rules);
    const key = contentHashOf(scannerId, rHash, clipped);
    const cacheFile = path.join(this.cacheDir(scannerId), `${key}.json`);

    // 1. Cache lookup — determinisme dipulihkan di sini (LLM tidak deterministik,
    //    tapi hasil yang lolos gerbang di-key oleh hash aturan+konten).
    if (await fs.pathExists(cacheFile)) {
      try {
        const doc = await fs.readJson(cacheFile);
        if (
          doc &&
          doc.rulesHash === rHash &&
          doc.contentHash === key &&
          Array.isArray(doc.findings)
        ) {
          stats.hits = 1;
          this.log(
            `   ⚡ [LLM:${scannerId}] cache HIT (${key.slice(0, 8)}…) — skip LLM.`,
            "success",
          );
          return { findings: doc.findings, stats };
        }
      } catch (_) {
        /* cache korup → regen */
      }
    }

    // 2. Generate lewat LocalIntelligence (task whitelist 'review_code_quality').
    const llm =
      this.llm ||
      (this.llm = require("../LocalIntelligence")); /* singleton modul */
    let raw = null;
    const timeoutMs =
      parseInt(process.env.NEXUS_SCANNER_LLM_TIMEOUT_MS, 10) ||
      DEFAULT_LLM_TIMEOUT_MS;
    const systemPrompt = `Aturan pemeriksaan (rulebook ${rb.id}):\n${rb.rules
      .map((r, i) => `${i + 1}. ${r}`)
      .join("\n")}`;
    try {
      if (!(await llm.checkAvailability())) {
        this.log(
          `   ⚠️ [LLM:${scannerId}] model tidak available — fallback deterministik.`,
          "warning",
        );
        return { findings: [], stats };
      }
      // 2a. 🔄 Swap adapter per-scanner (HANYA jalur miss — cache HIT sudah return
      // di langkah 1, jadi reload mahal tak pernah terjadi tanpa perlu).
      // Opt-in NEXUS_SCANNER_MODEL=1; file ada = hasil scan-train; fail-soft.
      if (
        process.env.NEXUS_SCANNER_MODEL === "1" &&
        typeof llm.setModelOverride === "function"
      ) {
        const mFile = this.scannerModelFile(scannerId);
        if (await fs.pathExists(mFile)) {
          const ok = await llm.setModelOverride(mFile);
          stats.model = ok ? path.basename(mFile) : "base(fallback)";
          if (ok) this._swapped = true; // satu kali terswap → tetap true sampai dispose
          this.log(
            ok
              ? `   🔄 [LLM:${scannerId}] adapter per-scanner termuat: ${path.basename(mFile)}.`
              : `   ⚠️ [LLM:${scannerId}] swap adapter gagal — lanjut dengan base model.`,
            ok ? "info" : "warning",
          );
        }
      }
      raw = await llm.generate(
        buildPrompt(scannerId, clipped, maxChars),
        "review_code_quality",
        systemPrompt,
        { schema: FINDINGS_SCHEMA, timeoutMs },
      );
    } catch (e) {
      this.log(
        `   ⚠️ [LLM:${scannerId}] generate gagal (${String(e.message).slice(0, 120)}) — fallback deterministik.`,
        "warning",
      );
      return { findings: [], stats };
    }

    const parsed = extractFirstJson(raw);
    const candidates = Array.isArray(parsed && parsed.findings)
      ? parsed.findings
      : [];

    // 3. GERBANG GUARD — SEBELUM tulis cache (pola _blueprintQualityDecision).
    const fileSet = new Set([...clipped.keys()].map(rulebook.normRel));
    const baseKinds = existingKinds(opts.baseFindings);
    const projectRoot = opts.projectRoot || this.engine?.rootPath || null;
    const passed = [];
    const rejected = [];
    const seenKinds = new Set();
    for (const f of candidates) {
      const schemaCheck = validateCandidateSchema(f, projectRoot, fileSet);
      if (!schemaCheck.ok) {
        rejected.push({ ...f, rejectReason: schemaCheck.reason });
        continue;
      }
      const kind = String(f.kind || "").toLowerCase();
      const v = rulebook.validateFinding(rulebookId, f, fileSet, clipped);
      if (!v.ok) {
        rejected.push({ ...f, rejectReason: v.reason });
        continue;
      }
      if (kind && (baseKinds.has(kind) || seenKinds.has(kind))) continue; // de-dup
      if (
        !kind &&
        f.file &&
        baseKinds.has(`file:${rulebook.normRel(f.file)}`)
      ) {
        continue;
      }
      if (kind) seenKinds.add(kind);
      passed.push({
        kind,
        severity: String(f.severity).toUpperCase(),
        file: rulebook.normRel(f.file),
        line: Number.isInteger(f.line) && f.line > 0 ? f.line : null,
        message: String(f.message || "").slice(0, 400),
        rationale: String(
          f.rationale || `Temuan LLM sesuai rulebook ${rb.id}.`,
        ).slice(0, 600),
        recommendation: String(f.recommendation || "").slice(0, 600),
        source: "llm",
        advisory: true,
      });
    }
    stats.generated = passed.length;
    stats.rejected = rejected.length;

    // 4a. Karantina temuan gagal — TIDAK pernah masuk cache.
    if (rejected.length) {
      await this._writeRejects(scannerId, rejected);
      this.log(
        `   ⛔ [LLM:${scannerId}] ${rejected.length} temuan DITOLAK gerbang rulebook (dikarantina ${REJECTS_REL}).`,
        "warning",
      );
    }

    // 4b. Persist hanya hasil lolos gerbang (termasuk array kosong = lolos bersih,
    //     supaya run kedua tidak memanggil LLM ulang untuk konten yang sama).
    await fs.ensureDir(path.dirname(cacheFile));
    await fs.writeJson(
      cacheFile,
      {
        scannerId,
        rulebookId: rb.id,
        rulesHash: rHash,
        contentHash: key,
        ts: new Date().toISOString(),
        findings: passed,
      },
      { spaces: 2 },
    );
    this.log(
      `   ✅ [LLM:${scannerId}] ${passed.length} temuan lolos gerbang → cache ${path.relative(this._repoRoot(), cacheFile).replace(/\\/g, "/")}.`,
      "success",
    );

    // 4c. Flywheel LoRA (Tahap 3): hanya GENERATE run dengan temuan lolos yang
    // jadi sampel berlabel — cache HIT tidak menduplikasi pasangan.
    if (passed.length && process.env.NEXUS_LLM_TRAIN_PAIRS !== "0") {
      await this._appendTrainPair({
        scannerId,
        rb,
        systemPrompt,
        prompt: buildPrompt(scannerId, clipped, maxChars),
        rHash,
        key,
        passed,
      });
    }

    return { findings: passed, stats };
  }

  /**
   * Append satu pasangan latihan Alpaca-format ke memory/datasets/scanners/<id>.jsonl.
   * Idempoten per key (contentHash+rulesHash) — pasangan lama tak ditulis ulang.
   * Best-effort: kegagalan fs tidak pernah memutus pipeline (pola _writeRejects).
   */
  async _appendTrainPair({
    scannerId,
    rb,
    systemPrompt,
    prompt,
    rHash,
    key,
    passed,
  }) {
    try {
      const file = path.join(this._repoRoot(), TRAIN_REL, `${scannerId}.jsonl`);
      await fs.ensureDir(path.dirname(file));
      if (await fs.pathExists(file)) {
        const prev = await fs.readFile(file, "utf8");
        if (prev.includes(`"key":${JSON.stringify(key)}`)) return; // sudah ada
      }
      const record = {
        instruction: `${systemPrompt}\n\n${prompt}`,
        output: JSON.stringify({ findings: passed }),
        task_type: "review_code_quality",
        source: "scanner-llm",
        scannerId,
        rulebookId: rb.id,
        rulesHash: rHash,
        key,
        ts: new Date().toISOString(),
      };
      await fs.appendFile(file, JSON.stringify(record) + "\n");
    } catch (_) {
      /* flywheel capture best-effort */
    }
  }

  async _writeRejects(scannerId, rejected) {
    // best-effort: karantina tidak pernah memutus pipeline.
    try {
      const root = this._repoRoot();
      const file = path.join(root, REJECTS_REL);
      await fs.ensureDir(path.dirname(file));
      const doc = (await fs.pathExists(file)) ? await fs.readJson(file) : {};
      doc[scannerId] = [
        { at: new Date().toISOString(), rejected },
        ...(Array.isArray(doc[scannerId]) ? doc[scannerId].slice(0, 19) : []),
      ];
      await fs.writeJson(file, doc, { spaces: 2 });
    } catch (_) {
      /* karantina best-effort */
    }
  }

  /** Lepas VRAM context bersama antar batch scanner (pola disposeSharedContext). */
  async dispose() {
    try {
      // 🔄 Tahap 4: pulihkan model resident ke base supaya fase pipeline
      // berikutnya tidak mewarisi adapter scanner terakhir.
      if (
        this._swapped &&
        this.llm &&
        typeof this.llm.setModelOverride === "function"
      ) {
        await this.llm.setModelOverride(null);
        this._swapped = false;
      }
      if (this.llm && typeof this.llm.disposeSharedContext === "function") {
        await this.llm.disposeSharedContext();
      }
    } catch (_) {
      /* dispose best-effort */
    }
  }
}

module.exports = ScannerLLMRunner;
module.exports.FINDINGS_SCHEMA = FINDINGS_SCHEMA;
module.exports.CACHE_REL = CACHE_REL;
module.exports.REJECTS_REL = REJECTS_REL;
module.exports.TRAIN_REL = TRAIN_REL;
module.exports.extractFirstJson = extractFirstJson;
module.exports.contentHashOf = contentHashOf;
module.exports.validateCandidateSchema = validateCandidateSchema;
