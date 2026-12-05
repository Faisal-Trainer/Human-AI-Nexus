// tests/TDD/PlanningPhase.test.js
// Gerbang sinyal perencanaan (NEXUS_PLAN_SIGNAL) — baris status INFO/SUCCESS yang
// tak punya isi actionable tidak dijadikan task. Offline murni: predikat diuji
// langsung; alur run() pakai engine stub + temp dir (tanpa LLM, tanpa fs proyek).
// Kontrak byte-identik: flag =0 => hanya "Audit completed" yang disaring (lama).

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const PlanningPhase = require("../../agent/core/phases/PlanningPhase");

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

const isStatus = PlanningPhase.isStatusOnlyFinding;

// Satu engine stub minimal: cukup untuk PlanningPhase.run (log noop, tanpa
// searchKnowledgeGraph agar cabang GraphRAG dilewati; tulis plan ke temp dir).
function makeEngine(planningPath) {
  return {
    logger: null,
    config: {},
    planningPath,
    currentAudit: null,
    currentPlan: null,
    log() {},
  };
}

function baseFindings() {
  return [
    {
      severity: "INFO",
      message: "✅ Audit completed for proj",
      file: "system",
    },
    {
      // ringkasan coverage — TANPA recommendation/rationale → status-only
      severity: "INFO",
      message: "Dok-coverage proj: 3/24 artefak didokumentasikan (12%).",
      file: "system",
    },
    {
      // good-news blueprint — status-only
      severity: "SUCCESS",
      message: "Blueprint lolos semua check deterministik.",
      file: "proj",
    },
    {
      // INFO ACTIONABLE — punya rationale + recommendation → TETAP task
      severity: "INFO",
      message: "Model domain tipis (< MIN)",
      file: "bp.json",
      rationale: "Blueprint < 3 model domain terlalu cetek.",
      recommendation:
        "Regen: `nexus blueprint --all --only proj --regenerate`.",
    },
    {
      // WARNING agregat — selalu task
      severity: "WARNING",
      message: "Dokumentasi belum menjelaskan 21/24 artefak.",
      file: "README.md",
      rationale: "Konten dibangun tapi tak dijelaskan.",
      recommendation: "Buka gaps.md lalu tulis README.",
    },
  ];
}

async function runWith(flagValue) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-plan-"));
  const prev = process.env.NEXUS_PLAN_SIGNAL;
  if (flagValue === undefined) delete process.env.NEXUS_PLAN_SIGNAL;
  else process.env.NEXUS_PLAN_SIGNAL = flagValue;
  try {
    const phase = new PlanningPhase(makeEngine(dir));
    const plan = await phase.run({ id: "AUD-TEST", findings: baseFindings() });
    await fs.remove(dir);
    return plan;
  } catch (e) {
    await fs.remove(dir).catch(() => {});
    throw e;
  } finally {
    if (prev === undefined) delete process.env.NEXUS_PLAN_SIGNAL;
    else process.env.NEXUS_PLAN_SIGNAL = prev;
  }
}

async function main() {
  console.log("🧪 PlanningPhase — gerbang sinyal (NEXUS_PLAN_SIGNAL)...\n");

  // ── Blok 1: predikat isStatusOnlyFinding ──
  console.log("🔹 Blok 1: predikat baris-status");
  check("null → false", isStatus(null) === false);
  check(
    "INFO tanpa isi → true",
    isStatus({ severity: "INFO", message: "ringkasan", file: "system" }) ===
      true,
  );
  check(
    "SUCCESS tanpa isi → true",
    isStatus({ severity: "SUCCESS", message: "lolos" }) === true,
  );
  check(
    "severity lowercase juga kena",
    isStatus({ severity: "info", message: "x" }) === true,
  );
  check(
    "INFO + recommendation → false (actionable)",
    isStatus({ severity: "INFO", message: "x", recommendation: "regen" }) ===
      false,
  );
  check(
    "INFO + rationale → false (actionable)",
    isStatus({ severity: "INFO", message: "x", rationale: "karena y" }) ===
      false,
  );
  check(
    "INFO + recommendation whitespace-only → true (kosong ≠ isi)",
    isStatus({ severity: "INFO", message: "x", recommendation: "   " }) ===
      true,
  );
  check(
    "INFO + action object → false (auto-fix)",
    isStatus({
      severity: "INFO",
      message: "x",
      action: { type: "FILE_APPEND" },
    }) === false,
  );
  check(
    "WARNING → false (bukan status-only)",
    isStatus({ severity: "WARNING", message: "x" }) === false,
  );
  check(
    "CRITICAL → false",
    isStatus({ severity: "CRITICAL", message: "x" }) === false,
  );

  // ── Blok 2: planSignalEnabled membaca env ──
  console.log("\n🔹 Blok 2: saklar planSignalEnabled");
  const saved = process.env.NEXUS_PLAN_SIGNAL;
  delete process.env.NEXUS_PLAN_SIGNAL;
  check("unset → ON (default)", PlanningPhase.planSignalEnabled() === true);
  process.env.NEXUS_PLAN_SIGNAL = "1";
  check("=1 → ON", PlanningPhase.planSignalEnabled() === true);
  process.env.NEXUS_PLAN_SIGNAL = "0";
  check("=0 → OFF (escape hatch)", PlanningPhase.planSignalEnabled() === false);
  if (saved === undefined) delete process.env.NEXUS_PLAN_SIGNAL;
  else process.env.NEXUS_PLAN_SIGNAL = saved;

  // ── Blok 3: alur run() — ON vs OFF ──
  console.log("\n🔹 Blok 3: jumlah task ON vs OFF (default = ON)");
  const planON = await runWith(undefined); // default ON
  const descON = planON.tasks.map((t) => t.description);
  check(
    "ON: 5 findings → 2 task (drop 2 status-only)",
    planON.tasks.length === 2,
  );
  check(
    "ON: INFO actionable TETAP ada",
    descON.some((d) => d.includes("Model domain tipis")),
  );
  check(
    "ON: WARNING tetap ada",
    descON.some((d) => d.includes("belum menjelaskan")),
  );
  check(
    "ON: ringkasan coverage DIBUANG",
    !descON.some((d) => d.includes("didokumentasikan")),
  );
  check(
    "ON: blueprint-lolos SUCCESS DIBUANG",
    !descON.some((d) => d.includes("Blueprint lolos")),
  );

  const planOFF = await runWith("0"); // legacy byte-identik
  const descOFF = planOFF.tasks.map((t) => t.description);
  check(
    "OFF: 4 task (hanya 'Audit completed' disaring — persis lama)",
    planOFF.tasks.length === 4,
  );
  check(
    "OFF: ringkasan coverage ADA kembali (byte-identik)",
    descOFF.some((d) => d.includes("didokumentasikan")),
  );
  check(
    "OFF: blueprint-lolos SUCCESS ADA kembali",
    descOFF.some((d) => d.includes("Blueprint lolos")),
  );
  check(
    "OFF: INFO actionable tetap ada (tak berubah antar flag)",
    descOFF.some((d) => d.includes("Model domain tipis")),
  );

  // ── Blok 4: kontrak sumber (gerbang benar-benar di balik flag) ──
  console.log("\n🔹 Blok 4: kontrak sumber");
  const src = await fs.readFile(
    path.join(
      __dirname,
      "..",
      "..",
      "agent",
      "core",
      "phases",
      "PlanningPhase.js",
    ),
    "utf8",
  );
  check(
    "gerbang: signalOn && isStatusOnlyFinding(f)",
    src.includes("signalOn && isStatusOnlyFinding(f)"),
  );
  check(
    'flag kanonik !== "0" (default ON)',
    /process\.env\.NEXUS_PLAN_SIGNAL\s*!==\s*"0"/.test(src),
  );
  check(
    "planSignalEnabled() diambil SEBELUM loop (sekali, bukan per-item)",
    src.includes("const signalOn = planSignalEnabled();"),
  );

  console.log(
    `\n${fail === 0 ? "✅" : "❌"} PlanningPhase: ${pass} lulus, ${fail} gagal`,
  );
  if (fail > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("💥 PlanningPhase.test crash:", err);
  process.exitCode = 1;
});
