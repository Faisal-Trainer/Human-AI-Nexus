// tests/TDD/ReasoningContract.test.js
// R1 Roadmap — Kontrak data reasoning (ReasoningContract.js) harus valid
// seluruhnya TANPA model: skema, validator mini, allowlist aksi, pembungkus
// blueprint, fingerprint no-progress, dan gerbang flag di NexusEngine.

const assert = require("assert");
const fs = require("fs-extra");
const path = require("path");
const os = require("os");

const RC = require("../../agent/core/reasoning/ReasoningContract");
const li = require("../../agent/core/LocalIntelligence");

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}`);
  }
}

async function main() {
  console.log("🧪 ReasoningContract (R1) — kontrak data antar-stage...\n");

  // 1. Empat kontrak terdaftar — satu sumber kebenaran, ikut di SCHEMAS engine
  console.log("🔹 Blok 1: Registrasi skema");
  const names = [
    "reasoningContext",
    "reasoningResult",
    "actionRequest",
    "evaluationResult",
  ];
  for (const n of names) {
    check(`CONTRACT_SCHEMAS.${n} ada`, Boolean(RC.CONTRACT_SCHEMAS[n]));
    check(
      `LocalIntelligence.schemas.${n} terdaftar (jalur GBNF masa depan)`,
      Boolean(li.schemas[n]),
    );
  }
  check(
    "4 enum kunci diekspor",
    [
      RC.ENFORCEABLE_ACTIONS,
      RC.HYPOTHESIS_STATUSES,
      RC.EVAL_STATUSES,
      RC.FAILURE_KINDS,
    ].every((e) => Array.isArray(e) && e.length),
  );

  // 2. Validator mini — terima bentuk baik (contoh §5.1 dokumen planning)
  console.log("\n🔹 Blok 2: accept/reject reasoninContext");
  const goodCtx = RC.makeContext({
    task_id: "task-001",
    goal: "Memperbaiki halaman dashboard Laravel",
    constraints: [
      "Jangan mengubah autentikasi",
      "Pertahankan struktur database",
    ],
    acceptance_criteria: ["Dashboard dapat diakses", "Tidak ada HTTP 500"],
  });
  check(
    "context baik → valid",
    RC.validateContract("reasoningContext", goodCtx).valid,
  );
  check(
    "makeContext mengisi default array",
    Array.isArray(goodCtx.previous_attempts) &&
      Array.isArray(goodCtx.retrieved_knowledge),
  );
  const noGoal = { task_id: "t", acceptance_criteria: [] };
  let r = RC.validateContract("reasoningContext", noGoal);
  check(
    "missing required 'goal' ditolak",
    !r.valid && r.errors.some((e) => e.includes("goal")),
  );
  const badType = { ...goodCtx, constraints: "satu string bukan array" };
  r = RC.validateContract("reasoningContext", badType);
  check(
    "tipe salah (constraints string) ditolak dgn path",
    !r.valid && r.errors.some((e) => e.includes("$.constraints")),
  );
  check(
    "nama kontrak tak dikenal → throw",
    (() => {
      try {
        RC.validateContract("nope", {});
        return false;
      } catch (_) {
        return true;
      }
    })(),
  );

  // 3. Safety §2.5 — action_type HARUS dari allowlist, bukan karangan model
  console.log("\n🔹 Blok 3: ActionRequest + allowlist");
  const okAction = RC.makeActionRequest({
    task_id: "t1",
    action_id: "a1",
    action_type: "FILE_CREATE",
    target: "resources/views/dashboard.blade.php",
    reason: "verifikasi view",
    expected_result: "view ada",
  });
  check(
    "FILE_CREATE (di allowlist) diterima",
    RC.validateContract("actionRequest", okAction).valid,
  );
  r = RC.validateContract("actionRequest", {
    ...okAction,
    action_type: "run_shell_rm_rf",
  });
  check(
    "shell arbitrer model DITOLAK enum allowlist",
    !r.valid && r.errors.some((e) => e.includes("enum")),
  );
  check(
    "makeActionRequest fail-fast (throw) utk aksi ilegal",
    (() => {
      try {
        RC.makeActionRequest({
          task_id: "t",
          action_id: "a",
          action_type: "curl_pipe_bash",
          target: "x",
        });
        return false;
      } catch (_) {
        return true;
      }
    })(),
  );
  check(
    "requires_approval default false",
    okAction.requires_approval === false,
  );

  // 4. EvaluationResult §5.4 — status & next_action terkunci enum
  console.log("\n🔹 Blok 4: EvaluationResult");
  const evalRes = RC.makeEvaluationResult({
    task_id: "t1",
    status: "failed",
    criteria: [
      {
        name: "dashboard_http_status",
        expected: 200,
        actual: 500,
        passed: false,
        evidence_ref: "execution-001",
      },
    ],
    failure_summary: "Dashboard masih mengembalikan HTTP 500",
    failure_kind: "route",
    next_action: "reanalyze",
  });
  check(
    "evaluationResult baik → valid",
    RC.validateContract("evaluationResult", evalRes).valid,
  );
  check(
    "default failure_kind=unknown & next_action=done",
    (() => {
      const e = RC.makeEvaluationResult({ task_id: "t", status: "passed" });
      return e.failure_kind === "unknown" && e.next_action === "done";
    })(),
  );
  r = RC.validateContract("evaluationResult", {
    ...evalRes,
    status: "probably_ok",
  });
  check("status bebas karangan model ditolak", !r.valid);
  r = RC.validateContract("evaluationResult", {
    ...evalRes,
    criteria: [{ expected: 200, passed: true }],
  });
  check(
    "criteria tanpa 'name' ditolak",
    !r.valid && r.errors.some((e) => e.includes("name")),
  );

  // 5. Hipotesis enum — status harus dari {untested,supported,refuted}
  console.log("\n🔹 Blok 5: ReasoningResult hipotesis");
  const res = RC.makeResult({
    task_id: "t1",
    problem_summary: "x",
    hypotheses: [
      { id: "h1", statement: "view hilang", evidence: [], status: "untested" },
    ],
    strategies: [{ id: "s1", description: "cek controller" }],
    selected_strategy: "s1",
  });
  check(
    "result baik → valid",
    RC.validateContract("reasoningResult", res).valid,
  );
  r = RC.validateContract("reasoningResult", {
    ...res,
    hypotheses: [{ id: "h1", statement: "x", status: "maybe" }],
  });
  check(
    "status hipotesis 'maybe' ditolak (mencegah kepercayaan tanpa bukti)",
    !r.valid,
  );

  // 6. Pembungkus blueprint — GENERATE-only, round-trip lossless
  console.log("\n🔹 Blok 6: wrapBlueprintAsResult / unwrap");
  const fakeBlueprint = {
    project_name: "DemoPOS",
    models: ["Product"],
    schema: { Product: { name: "string" } },
    routes: ["/pos"],
  };
  const env = RC.wrapBlueprintAsResult(fakeBlueprint, {
    taskId: "demo",
    goal: "app POS",
    score: 87,
  });
  check(
    "selubung adalah ReasoningResult tervalidasi",
    RC.validateContract("reasoningResult", env).valid,
  );
  check(
    "hyp status=supported + evidence memuat skor",
    env.hypotheses[0].status === "supported" &&
      env.hypotheses[0].evidence.some((e) => e.includes("blueprint_score:87")),
  );
  assert.deepStrictEqual(RC.unwrapBlueprint(env), fakeBlueprint);
  check("round-trip unwrap === blueprint asal (lossless)", true);
  check(
    "unwrap selubung non-blueprint → throw",
    (() => {
      try {
        RC.unwrapBlueprint({ artifact_type: "lain", artifact: {} });
        return false;
      } catch (_) {
        return true;
      }
    })(),
  );
  check(
    "wrap tanpa taskId → throw",
    (() => {
      try {
        RC.wrapBlueprintAsResult(fakeBlueprint, {});
        return false;
      } catch (_) {
        return true;
      }
    })(),
  );

  // 7. Fingerprint — bekal no-progress detection R2: stabil & sensitif perubahan
  console.log("\n🔹 Blok 7: fingerprint deterministik");
  const fpA = RC.fingerprint({ a: 1, b: { c: 2, d: 3 } });
  const fpB = RC.fingerprint({ b: { d: 3, c: 2 }, a: 1 }); // urutan kunci berbeda
  check("urutan property tidak mengubah fingerprint (stabil)", fpA === fpB);
  check(
    "error berubah → fingerprint berubah (strategi berubah terdeteksi)",
    fpA !== RC.fingerprint({ a: 1, b: { c: 2, d: 4 } }),
  );
  check("fingerprint 12 char hex", /^[0-9a-f]{12}$/.test(fpA));

  // 8. Flag & persistensi best-effort
  console.log("\n🔹 Blok 8: gerbang flag + persistEnvelope");
  const prevFlag = process.env.NEXUS_REASONING;
  delete process.env.NEXUS_REASONING;
  check("default ON tanpa env (promosi 29 Okt)", RC.isEnabled() === true);
  process.env.NEXUS_REASONING = "0";
  check(
    "NEXUS_REASONING=0 → OFF (escape hatch persis perilaku lama)",
    RC.isEnabled() === false,
  );
  process.env.NEXUS_REASONING = "1";
  check("NEXUS_REASONING=1 → ON", RC.isEnabled() === true);
  if (prevFlag === undefined) delete process.env.NEXUS_REASONING;
  else process.env.NEXUS_REASONING = prevFlag;

  // Promosi NALAR (29 Okt): selaras isEnabled — default ON, 0 = escape hatch.
  const prevNalar = process.env.NEXUS_NALAR;
  delete process.env.NEXUS_NALAR;
  check(
    "nalar default ON tanpa env (promosi 29 Okt)",
    RC.isNalarEnabled() === true,
  );
  process.env.NEXUS_NALAR = "0";
  check(
    "NEXUS_NALAR=0 → OFF (escape hatch hemat 1 inferensi)",
    RC.isNalarEnabled() === false,
  );
  process.env.NEXUS_NALAR = "1";
  check("NEXUS_NALAR=1 → ON", RC.isNalarEnabled() === true);
  if (prevNalar === undefined) delete process.env.NEXUS_NALAR;
  else process.env.NEXUS_NALAR = prevNalar;

  // Kompat rename 29 Okt: kunci LAMA NEXUS_NALUR=0 tetap bisa mematikan,
  // agar .env lama tak diam-diam jadi ON pasca-ganti nama.
  const prevNalurLegacy = process.env.NEXUS_NALUR;
  const savedNalar = process.env.NEXUS_NALAR;
  delete process.env.NEXUS_NALAR;
  process.env.NEXUS_NALUR = "0";
  check(
    "legacy NEXUS_NALUR=0 → OFF (fallback pasca-rename)",
    RC.isNalarEnabled() === false,
  );
  process.env.NEXUS_NALUR = "1";
  check(
    "legacy NEXUS_NALUR=1 tanpa key baru → ON",
    RC.isNalarEnabled() === true,
  );
  if (prevNalurLegacy === undefined) delete process.env.NEXUS_NALUR;
  else process.env.NEXUS_NALUR = prevNalurLegacy;
  if (savedNalar === undefined) delete process.env.NEXUS_NALAR;
  else process.env.NEXUS_NALAR = savedNalar;

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-r1-"));
  const saved = await RC.persistEnvelope(env, { dir: tmp });
  check(
    "persistEnvelope menulis file <task_id>.json",
    Boolean(saved) &&
      (await fs.pathExists(saved)) &&
      path.basename(saved) === "demo.json",
  );
  const back = await fs.readJson(saved);
  check(
    "file memuat _savedAt + artifact utuh",
    Boolean(back._savedAt) && back.artifact.project_name === "DemoPOS",
  );
  const soft = await RC.persistEnvelope(env, {
    dir: path.join(tmp, "\u0000haram"),
  });
  check(
    "persist gagal → return null TANPA melempar (fail-soft)",
    soft === null,
  );
  await fs.remove(tmp);

  // 9. Kontrak sumber: integrasi NexusEngineGENERATE-only + gerbang flag
  console.log("\n🔹 Blok 9: integrasi NexusEngine (source contract)");
  const engineSrc = await fs.readFile(
    path.join(__dirname, "..", "..", "agent", "core", "NexusEngine.js"),
    "utf8",
  );
  check(
    "blok R1 digerbangi isEnabled()",
    engineSrc.includes('require("./reasoning/ReasoningContract").isEnabled()'),
  );
  check(
    // R1 menambah selubung hasil; R2 menambah trail percobaan (`persistEnvelope(trail`).
    // Dua titik — keduanya jalur GENERATE. invariant ASLI tetap: cache-HIT tak dibungkus.
    "tepat DUA titik persistEnvelope (selubung R1 + trail R2; keduanya GENERATE)",
    (engineSrc.match(/persistEnvelope/g) || []).length === 2 &&
      engineSrc.includes("RC.persistEnvelope(trail") &&
      !/cacheHit[\s\S]{0,400}persistEnvelope/.test(engineSrc),
  );
  check(
    "wrap gagal tidak menjatuhkan pipeline (try/catch)",
    /Kontrak reasoning dilewati/.test(engineSrc),
  );
  const envExample = await fs.readFile(
    path.join(__dirname, "..", "..", "config", ".env.example"),
    "utf8",
  );
  check(
    ".env.example mendokumentasikan NEXUS_REASONING=1 (default ON pascapromosi)",
    /^NEXUS_REASONING=1/m.test(envExample),
  );
  check(
    ".env.example mendokumentasikan NEXUS_NALAR=1 (default ON pascapromosi)",
    /^NEXUS_NALAR=1/m.test(envExample),
  );

  console.log(
    `\n${fail === 0 ? "🎉" : "❌"} ReasoningContract (R1): ${pass} lulus, ${fail} gagal`,
  );
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("❌ Test crash:", e);
  process.exit(1);
});
