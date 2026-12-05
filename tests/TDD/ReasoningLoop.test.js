// tests/TDD/ReasoningLoop.test.js
// R2 Roadmap — ReasoningLoop.js adalah kebijakan murni (tanpa model, tanpa I/O):
// gerbang bentuk, prompt repair berbatas, dan no-progress fingerprint harus
// terbukti offline SEBELUM disuntik ke loop blueprint NexusEngine.

const fs = require("fs");

const RC = require("../../agent/core/reasoning/ReasoningContract");
const RL = require("../../agent/core/reasoning/ReasoningLoop");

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

/** Blueprint minimal yang LOLOS gerbang bentuk (bukan gate tulis penuh). */
function goodBlueprint(overrides = {}) {
  return {
    project_name: "demo-app",
    models: ["User", "Invoice"],
    schema: {
      User: { name: "string" },
      Invoice: { number: "string:unique" },
    },
    routes: ["/dashboard", "/invoices", "/invoices/create"],
    ...overrides,
  };
}

function main() {
  console.log("🧪 ReasoningLoop (R2) — kebijakan closed-loop...\n");

  // 1. evaluateCandidate — matriks lulus/tolak gerbang bentuk
  console.log("🔹 Blok 1: evaluateCandidate (gerbang bentuk lite)");
  const ok = RL.evaluateCandidate(goodBlueprint(), { taskId: "t-ok" });
  check("blueprint sehat → status passed", ok.status === "passed");
  check("next_action done saat lulus", ok.next_action === "done");
  check(
    "keluaran adalah kontrak evaluationResult valid",
    RC.validateContract("evaluationResult", ok).valid,
  );
  check("task_id dipropagasikan", ok.task_id === "t-ok");

  const arr = RL.evaluateCandidate(["not", "an", "object"]);
  check("array bukan kandidat → failed json_object", arr.status === "failed");
  check(
    "json_object ada di daftar gagal",
    RL.failureMessages(arr).some((m) => m.startsWith("json_object")),
  );

  const rel = RL.evaluateCandidate(
    goodBlueprint({ routes: ["/dashboard", "invoices/create"] }),
  );
  check(
    "route relatif → failed routes_absolute",
    RL.failureMessages(rel).some((m) => m.startsWith("routes_absolute")),
  );
  check("failure_kind route utk cacat route", rel.failure_kind === "route");

  const leak = RL.evaluateCandidate(
    goodBlueprint({ models: ["User", "<<PrimaryModel>>"] }),
  );
  check(
    "slot <<...>> bocor → failed no_slot_leaks",
    RL.failureMessages(leak).some((m) => m.startsWith("no_slot_leaks")),
  );

  const empty = RL.evaluateCandidate(
    goodBlueprint({ schema: {}, models: [], routes: [] }),
  );
  const emptyMsgs = RL.failureMessages(empty);
  check(
    "models/schema/routes kosong → 3 kriteria gagal",
    ["models_nonempty", "schema_nonempty", "routes_nonempty"].every((n) =>
      emptyMsgs.some((m) => m.startsWith(n)),
    ),
  );

  const noName = RL.evaluateCandidate(goodBlueprint({ project_name: "  " }));
  check(
    "project_name kosong → failed project_name",
    RL.failureMessages(noName).some((m) => m.startsWith("project_name")),
  );

  // 2. failureMessages — format & clip bukti
  console.log("\n🔹 Blok 2: failureMessages");
  const longEvidence = RL.evaluateCandidate(
    goodBlueprint({ routes: [`/${"x".repeat(200)}`, "relative"] }),
  );
  const fmt = RL.failureMessages(longEvidence).find((m) =>
    m.startsWith("routes_absolute"),
  );
  check(
    "bukti ikut terformat `name (evidence)`",
    Boolean(fmt) && fmt.includes("("),
  );
  check(
    "bukti di-clip ≤ 80 karakter",
    fmt.length <= "routes_absolute (".length + 80 + 1,
  );

  // 3. buildRepairPrompt — hanya kesalahan TERAKHIR, berbatas karakter
  console.log("\n🔹 Blok 3: buildRepairPrompt");
  const base = "BASE PROMPT ARCHITECT";
  const repaired = RL.buildRepairPrompt(base, rel);
  check("prompt basis tetap utuh di depan", repaired.startsWith(base));
  check(
    "blok PERBAIKAN + SEBELUMNYA GAGAL ada",
    repaired.includes("PERBAIKAN") && repaired.includes("SEBELUMNYA GAGAL"),
  );
  check("kesalahan routes_absolute ikut", repaired.includes("routes_absolute"));
  check("instruksi output JSON utuh ada", repaired.includes("HANYA JSON"));

  const giant = RL.evaluateCandidate(
    goodBlueprint({ routes: ["a".repeat(5000)] }),
  );
  const clippedRepair = RL.buildRepairPrompt(base, giant);
  check(
    `body repair ≤ REPAIR_BUDGET_CHARS (${RL.REPAIR_BUDGET_CHARS}) + elipsis`,
    clippedRepair.length - base.length <= RL.REPAIR_BUDGET_CHARS + 200,
  );

  // 4. createAttemptPolicy — no-progress & prompt per percobaan
  console.log("\n🔹 Blok 4: createAttemptPolicy (no-progress detection)");
  const pol = RL.createAttemptPolicy({ taskId: "demo", maxAttempts: 3 });
  check(
    "tanpa riwayat → prompt bawaan utuh (flag OFF-like)",
    pol.repairPromptFor(base) === base,
  );

  const np1 = pol.noteEvaluation(rel);
  check("kegagalan pertama → noProgress false", np1.noProgress === false);
  check("riwayat tercatat 1", pol.state.history.length === 1);
  const withRepair = pol.repairPromptFor(base);
  check(
    "setelah gagal → prompt repair dipakai",
    withRepair !== base && withRepair.includes("routes_absolute"),
  );
  check(
    "repair hanya kesalahan TERAKHIR (riwayat lain tidak ikut)",
    !withRepair.includes("no_slot_leaks"),
  );

  const np2 = pol.noteEvaluation(rel);
  check("fingerprint identik 2× → noProgress TRUE", np2.noProgress === true);
  check("shouldStopEarly ikut true", pol.shouldStopEarly() === true);

  const pol2 = RL.createAttemptPolicy({ taskId: "demo2" });
  pol2.noteEvaluation(rel);
  const pol2np = pol2.noteEvaluation(leak);
  check(
    "kesalahan BERBEDA dua kali → noProgress tetap false",
    pol2np.noProgress === false,
  );
  check(
    "fingerprint berbeda utk kesalahan berbeda",
    pol2.state.history[0].fp !== pol2.state.history[1].fp,
  );

  const pol3 = RL.createAttemptPolicy({ taskId: "demo3" });
  const ef1 = pol3.noteFailure("empty-response");
  check(
    "noteFailure tercatat sebagai kriteria attempt_error",
    pol3.state.history[0].errors.some((e) => e.startsWith("attempt_error")),
  );
  const ef2 = pol3.noteFailure("empty-response");
  check("empty-response identik 2× → noProgress", ef2.noProgress === true);
  check(
    "fingerprint stabil (bukan Date/random)",
    ef1.fp === ef2.fp && /^[0-9a-f]{12}$/.test(ef1.fp),
  );

  // 5. Bentuk "trail" seperti yang dipersist NexusEngine — wajib kontrak-valid
  console.log("\n🔹 Blok 5: trail evaluasi (kontrak round-trip)");
  const trail = RC.makeEvaluationResult({
    task_id: "demo.attempts",
    status: pol.state.noProgress ? "blocked" : "partial",
    criteria: pol.state.history.flatMap((h, i) =>
      h.errors.map((e) => ({
        name: `attempt${i + 1}:${e}`,
        passed: false,
        evidence_ref: h.fp,
      })),
    ),
    failure_summary: `${pol.state.history.length} percobaan gagal sebelum hasil akhir`,
  });
  check(
    "trail lolos validateContract",
    RC.validateContract("evaluationResult", trail).valid,
  );
  check(
    "trail berisi 2 percobaan × kriteria gagal",
    trail.criteria.length ===
      pol.state.history.reduce((a, h) => a + h.errors.length, 0) &&
      trail.criteria.length >= 2,
  );

  // 6. Kontrak sumber di NexusEngine — injeksi R2 benar & ter-gate flag
  console.log("\n🔹 Blok 6: kontrak sumber NexusEngine (R2)");
  const engineSrc = fs.readFileSync(
    require.resolve("../../agent/core/NexusEngine.js"),
    "utf8",
  );
  check(
    "policy dibuat HANYA saat isEnabled()",
    /r2RC\.isEnabled\(\)\s*\?\s*r2RL\.createAttemptPolicy/.test(engineSrc),
  );
  check(
    "activePrompt dipakai di generate()",
    /localAI\.generate\(\s*activePrompt/.test(engineSrc),
  );
  check(
    "gerbang bentuk sebelum break sukses",
    engineSrc.includes("r2RL.evaluateCandidate(blueprint"),
  );
  check(
    "no-progress berhenti dini ke fallback",
    engineSrc.includes("[R2] No-progress") &&
      engineSrc.includes("gagal gerbang bentuk"),
  );
  check(
    "trail persistEnvelope dipanggil utk riwayat",
    engineSrc.includes("RC.persistEnvelope(trail"),
  );

  console.log(`\n📊 ReasoningLoop: ${pass} lulus, ${fail} gagal`);
  if (fail > 0) process.exitCode = 1;
}

main();
