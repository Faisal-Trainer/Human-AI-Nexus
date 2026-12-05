// tests/TDD/EvaluationGate.test.js
// R3 Roadmap — EvaluationGate MENGAGREGASI bukti yang sudah ada (bukan membuat
// verifikasi baru). Offline murni: gerbang adalah fungsi policy; satu-satunya
// jalur nyata yang diuji langsung adalah "artisan tidak ada" (early return).

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const RC = require("../../agent/core/reasoning/ReasoningContract");
const EG = require("../../agent/core/evaluation/EvaluationGate");
const ExecutionPhase = require("../../agent/core/phases/ExecutionPhase");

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

const allGreen = {
  migrate: true,
  smoke: true,
  logClean: true,
  tdd: { ran: true, passed: true, summary: "artisan test exit 0" },
};
// Cermin persis r3BlocksFastTrack di ExecutionPhase (bukan formula kedua):
// hanya status `failed` yang memblokir fast-track.
const blocks = (evaluation) =>
  evaluation !== null &&
  evaluation.status !== "passed" &&
  evaluation.status !== "partial";

function main() {
  console.log("🧪 EvaluationGate (R3) — agregasi bukti deterministik...\n");

  // 1. Semua hijau → passed, siap fast-track
  console.log("🔹 Blok 1: agregat semua hijau");
  const ok = EG.aggregateEvidence(allGreen, { taskId: "demo-app" });
  check("status passed", ok.status === "passed");
  check("isReady true", EG.isReady(ok) === true);
  check("task_id .final", ok.task_id === "demo-app.final");
  check(
    "4 kriteria wajib ada",
    ["migration_fresh_seeded", "route_smoke", "log_clean", "tdd_green"].every(
      (n) => ok.criteria.some((c) => c.name === n && c.passed === true),
    ),
  );
  check(
    "lolos validateContract",
    RC.validateContract("evaluationResult", ok).valid,
  );

  // 2. Test merah — cacat yang DULU tak terlihat: fast-track lama buta TDD
  console.log("\n🔹 Blok 2: TDD merah (gap lama: hasil dibuang)");
  const red = EG.aggregateEvidence({
    ...allGreen,
    tdd: { ran: true, passed: false, summary: "Failed asserting 200 vs 500" },
  });
  check("status failed", red.status === "failed");
  check("failure_kind test", red.failure_kind === "test");
  check("next_action stop", red.next_action === "stop");
  check("fast-track diblokir", blocks(red) === true);
  check(
    "bukti memuat ringkasan failure",
    red.criteria.some(
      (c) =>
        c.name === "tdd_green" && c.evidence_ref.includes("Failed asserting"),
    ),
  );

  // 3. Migrate gagal — fakta yang dulu hanya `warning` lalu dilupakan
  console.log("\n🔹 Blok 3: migrate merah");
  const mig = EG.aggregateEvidence({ ...allGreen, migrate: false });
  check("failure_kind migration", mig.failure_kind === "migration");
  check("fast-track diblokir", blocks(mig) === true);
  check(
    "kriteria failed dgn bukti perintah asal",
    mig.criteria.some(
      (c) =>
        c.name === "migration_fresh_seeded" &&
        c.passed === false &&
        c.evidence_ref.startsWith("failed:php artisan migrate:fresh"),
    ),
  );

  // 4. Smoke merah → kind route
  const smoke = EG.aggregateEvidence({ ...allGreen, smoke: false });
  check("smoke merah → failure_kind route", smoke.failure_kind === "route");

  // 5. Tri-state jujur: sumber tanpa bukti → partial, TIDAK memblokir
  console.log(
    "\n🔹 Blok 5: unknown = jujur, bukan lulus palsu dan bukan vonis",
  );
  const part = EG.aggregateEvidence({ ...allGreen, tdd: null });
  check("tdd tanpa sumber → status partial", part.status === "partial");
  check("isReady false (partial ≠ siap)", EG.isReady(part) === false);
  check("partial TIDAK memblokir fast-track", blocks(part) === false);
  check(
    "kriteria tdd_green tercatat unknown",
    part.criteria.some(
      (c) => c.name === "tdd_green" && c.evidence_ref.startsWith("unknown"),
    ),
  );
  check(
    "lolos validateContract (partial)",
    RC.validateContract("evaluationResult", part).valid,
  );

  // 6. Log kotor saja → failed kind runtime
  const dirty = EG.aggregateEvidence({ ...allGreen, logClean: false });
  check("log kotor → failure_kind runtime", dirty.failure_kind === "runtime");

  // 7. Sumber tambahan lewat extra + determinisme fingerprint
  console.log("\n🔹 Blok 7: extra sumber & determinisme");
  const withExtra = EG.aggregateEvidence({
    ...allGreen,
    extra: [
      { name: "task_verification", passed: false, evidence: "2/9 task gagal" },
    ],
  });
  check(
    "extra masuk sebagai kriteria",
    withExtra.criteria.some(
      (c) => c.name === "task_verification" && c.evidence_ref.includes("2/9"),
    ),
  );
  check("fast-track diblokir", blocks(withExtra) === true);
  check(
    "agregat deterministik (fingerprint sama utk bukti sama)",
    RC.fingerprint(EG.aggregateEvidence(allGreen)) ===
      RC.fingerprint(EG.aggregateEvidence(allGreen)),
  );

  // 8. runTDDFeedbackLoop mengembalikan bukti "tidak berjalan" (jalur offline nyata)
  console.log("\n🔹 Blok 8: bukti TDD dari ExecutionPhase (early return)");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-r3-"));
  const phase = Object.create(ExecutionPhase.prototype);
  phase.engine = { rcAnalyzer: null };
  phase.log = () => {}; // BasePhase.log tidak needed — early return saja
  const ev = phase.runTDDFeedbackLoop(tmp).then((r) => {
    check("return ran:false saat artisan tidak ada", r && r.ran === false);
    check("passed null = jujur unknown, bukan lulus", r.passed === null);
    const gate = EG.aggregateEvidence({
      ...allGreen,
      tdd: r.ran ? r : null,
    });
    check("gerbang memperlakukannya partial", gate.status === "partial");
    fs.removeSync(tmp);
  });

  return ev.then(() => {
    // 9. Kontrak sumber: integrasi di ExecutionPhase benar & ter-gate flag
    console.log("\n🔹 Blok 9: kontrak sumber ExecutionPhase (R3)");
    const src = fs.readFileSync(
      require.resolve("../../agent/core/phases/ExecutionPhase.js"),
      "utf8",
    );
    check(
      "gate digerbangi r3RC.isEnabled()",
      /const r3RC = require\("\.\.\/reasoning\/ReasoningContract"\);[\s\S]{0,80}if \(r3RC\.isEnabled\(\)\)/.test(
        src,
      ),
    );
    check(
      "fakta migrate dipakai, bukan SUCCESS hardcoded",
      src.includes(
        'Database Fresh Migration: ${migrateOk ? "SUCCESS" : "FAILED"}',
      ) && !src.includes("Database Fresh Migration: SUCCESS\\n"),
    );
    check(
      "hasil TDD ditangkap pemanggil",
      src.includes("const tddEvidence = await this.runTDDFeedbackLoop"),
    );
    check(
      "fast-track menghormati gerbang failed",
      src.includes("hasSmokePassed && isLogClean && !r3BlocksFastTrack"),
    );
    check(
      "fail-soft: gerbang error tidak menjatuhkan run",
      src.includes("Gerbang evaluasi dilewati"),
    );
    check(
      "persistEnvelope utk agregat",
      src.includes("r3RC.persistEnvelope(r3Gate)"),
    );

    // 10. R3 SURFACING — readinessFromGate (proyeksi jujur, reuse isReady)
    console.log("\n🔹 Blok 10: readinessFromGate (proyeksi verdict)");
    const rOk = EG.readinessFromGate(ok);
    check(
      "passed → ready:true",
      rOk && rOk.ready === true && rOk.status === "passed",
    );
    check(
      "passed → gagal/unknown kosong",
      rOk.failedCriteria.length === 0 && rOk.unknownCriteria.length === 0,
    );
    check("isReady konsisten dgn ready", rOk.ready === EG.isReady(ok));
    const rMig = EG.readinessFromGate(mig);
    check(
      "migrate merah → ready:false + failedCriteria berisi migration",
      rMig.ready === false &&
        rMig.failedCriteria.includes("migration_fresh_seeded"),
    );
    check("gagal ikut failureKind dari gate", rMig.failureKind === "migration");
    const rPart = EG.readinessFromGate(part);
    check(
      "partial → ready:false + unknownCriteria terisi",
      rPart.ready === false &&
        rPart.status === "partial" &&
        rPart.unknownCriteria.includes("tdd_green"),
    );
    check("gate null → null", EG.readinessFromGate(null) === null);
    check(
      "objek tanpa criteria → null",
      EG.readinessFromGate({ status: "passed" }) === null,
    );

    // 11. Kontrak sumber: surfacing wired + flag-gated (byte-identik OFF)
    console.log("\n🔹 Blok 11: kontrak sumber R3 surfacing");
    check(
      "ExecutionPhase menyimpan lastReadiness via readinessFromGate",
      src.includes("this.engine.lastReadiness = EG.readinessFromGate(r3Gate)"),
    );
    check(
      "cleanCodeAndVerify mengembalikan verdict (fast-track + loop-end)",
      (src.match(/return r3Gate;/g) || []).length >= 2,
    );
    const neSrc = fs.readFileSync(
      require.resolve("../../agent/core/NexusEngine.js"),
      "utf8",
    );
    check(
      "generateCycleSummary menulis readiness HANYA saat isEnabled (flag-gated)",
      /if \(require\("\.\/reasoning\/ReasoningContract"\)\.isEnabled\(\)\)\s*\{[\s\S]{0,220}summary\.readiness =/.test(
        neSrc,
      ),
    );
    check(
      "_doRunCycle memproyeksi verdict via readinessFromGate (reuse isReady)",
      neSrc.includes("EG.readinessFromGate(r3Verdict)"),
    );
    check(
      "verdict merah → log peringatan saja (fail-soft, tak menggagalkan)",
      neSrc.includes("siklus tak digagalkan"),
    );

    console.log(`\n📊 EvaluationGate: ${pass} lulus, ${fail} gagal`);
    if (fail > 0) process.exitCode = 1;
  });
}

main().catch((e) => {
  console.error("💥 Test crash:", e);
  process.exitCode = 1;
});
