// tests/TDD/R5Benchmark.test.js
// R5 Roadmap — BenchMetrics (4 metrik + aturan B6 + set 15 project) + hook telemetri.
// Fungsi hitung dipanggil SEBAGAI PRODUKSI (tidak ada formula kedua di helper —
// pelajaran blok `blocks()` R3). Bagian berdisk pakai filePath temp (opsi injeksi).

const fs = require("fs");
const os = require("os");
const path = require("path");

const BM = require("../../agent/core/reasoning/BenchMetrics");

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

const O = BM.OUTCOMES;
const rec = (project, attempt, outcome, extra = {}) => ({
  project,
  attempt,
  outcome,
  seconds: 100,
  promptChars: 500,
  rssMB: 3000,
  ts: attempt * 1000, // chronology dalam project
  ...extra,
});

async function main() {
  console.log("🧪 R5 BenchMetrics — metrik, B6, set, hook...\n");

  // 1. computeMetrics — matriks roll-up
  console.log("🔹 Blok 1: computeMetrics");
  const empty = BM.computeMetrics([]);
  check(
    "tanpa data → semua null (tri-state, bukan 0)",
    empty.runs === 0 &&
      empty.firstAttemptRate === null &&
      empty.escalationRate === null &&
      empty.peakRssMB === null,
  );
  check(
    "tanpa data → perRun kosong",
    Array.isArray(empty.perRun) && empty.perRun.length === 0,
  );

  const m1 = BM.computeMetrics([rec("p1", 1, O.PASS)]);
  check(
    "1 run lulus attempt-1 → M1=1, M2=0, M3=0",
    m1.firstAttemptRate === 1 &&
      m1.avgRepairPerRun === 0 &&
      m1.escalationRate === 0,
  );
  check(
    "M4 meneruskan max detik & rss",
    m1.maxAttemptSeconds === 100 && m1.peakRssMB === 3000,
  );

  const m2 = BM.computeMetrics([
    rec("a", 1, O.PASS),
    rec("b", 1, O.GATE_FAIL, { ts: 2000 }),
    rec("b", 2, O.PASS, { ts: 3000, seconds: 50 }),
    rec("c", 1, O.EXCEPTION, { ts: 4000 }),
    rec("c", 2, O.FALLBACK_NO_PROGRESS, { ts: 5000 }),
  ]);
  check(
    "M1 = 1 dari 3 first-attempt-pass",
    Math.abs(m2.firstAttemptRate - 1 / 3) < 1e-9,
  );
  check("M2 = (0+1+1)/3", Math.abs(m2.avgRepairPerRun - 2 / 3) < 1e-9);
  check("M3 = 1 eskalasi dari 3", Math.abs(m2.escalationRate - 1 / 3) < 1e-9);
  check(
    "success rate 2/3 (fallback BUKAN sukses)",
    Math.abs(m2.successRate - 2 / 3) < 1e-9,
  );
  const bRun = m2.perRun.find((r) => r.project === "b");
  check(
    "roll-up attempts = max nomor",
    bRun.attempts === 2 && bRun.final === O.PASS,
  );
  const cRun = m2.perRun.find((r) => r.project === "c");
  check(
    "final = catatan chronologis TERAKHIR (fallback menang atas exception)",
    cRun.final === O.FALLBACK_NO_PROGRESS,
  );
  check(
    "porsi detik repair dari attempt>1 (b:50 + c:100 dari total 450)",
    Math.abs(m2.repairSecondsShare - 150 / 450) < 1e-9,
  );

  const m3 = BM.computeMetrics([
    rec("x", 1, O.GATE_FAIL),
    rec("x", 2, O.ACCEPTED),
  ]);
  check(
    "accepted (edge lolos hilir tanpa gerbang) = sukses, bukan first-attempt",
    m3.successRate === 1 && m3.firstAttemptRate === 0,
  );
  const recs = [
    rec("x", 1, O.GATE_FAIL, { ts: 1 }),
    rec("x", 2, O.REJECTED, { ts: 2 }),
  ];
  check("rejected = eskalasi", BM.computeMetrics(recs).escalationRate === 1);
  const junk = BM.computeMetrics([
    null,
    { project: 1 },
    { attempt: 1 },
    rec("ok", 1, O.PASS),
  ]);
  check("catatan rusak dilewati senyap", junk.runs === 1);

  // 2. decideB6 — aturan R0.3
  console.log("\n🔹 Blok 2: decideB6");
  check(
    "tanpa data → insufficient-data",
    BM.decideB6(BM.computeMetrics([])).verdict === "insufficient-data",
  );
  const good = {
    runs: 15,
    firstAttemptRate: 0.8,
    avgRepairPerRun: 0.2,
    escalationRate: 0,
    peakRssMB: 5200,
  };
  const keep = BM.decideB6(good);
  check(
    "M1≥70% ∧ M2≤0.5 ∧ RAM≤6.5GB → keep_infinity",
    keep.verdict === "keep_infinity" && keep.reasons.length >= 2,
  );
  const bad = {
    runs: 15,
    firstAttemptRate: 0.4,
    avgRepairPerRun: 1.2,
    escalationRate: 0.2,
    peakRssMB: 7000,
  };
  const capd = BM.decideB6(bad);
  check(
    "M1<70% ∧ M2>0.5 → cap_12 (limit sementara R0.3)",
    capd.verdict === "cap_12" && capd.reasons.join(" ").includes("12"),
  );
  const mixed = {
    runs: 15,
    firstAttemptRate: 0.6,
    avgRepairPerRun: 0.3,
    escalationRate: 0.05,
    peakRssMB: 5000,
  };
  check(
    "satu sinyal saja → mixed (jangan paksa angka)",
    BM.decideB6(mixed).verdict === "mixed",
  );
  const ramHeavy = {
    runs: 15,
    firstAttemptRate: 0.9,
    avgRepairPerRun: 0.1,
    escalationRate: 0,
    peakRssMB: 7000,
  };
  check(
    "RAM jebol kap → BUKAN keep (keputusan buta hardware ditolak)",
    BM.decideB6(ramHeavy).verdict === "mixed",
  );
  check(
    "THRESHOLDS beku (satu sumber angka)",
    Object.isFrozen(BM.THRESHOLDS) && BM.THRESHOLDS.b6ProvisionalCap === 12,
  );

  // 3. selectR5Set — 10 mudah §4–10 + 5 susah §1–3, deterministik
  console.log("\n🔹 Blok 3: selectR5Set");
  const catalog = {};
  for (let s = 1; s <= 10; s++)
    catalog[String(s)] = {
      projects: Array.from({ length: 10 }, (_, i) => `s${s}p${i}`),
    };
  const noFail = BM.selectR5Set({ catalog, failedNames: [] });
  check(
    "total 15 (10 easy + 5 hard)",
    noFail.names.length === 15 &&
      noFail.easy.length === 10 &&
      noFail.hard.length === 5,
  );
  check(
    "hard hanya dari §1–3",
    noFail.hard.every((p) => /^s[123]p/.test(p)),
  );
  check(
    "easy hanya dari §4–10",
    noFail.easy.every((p) => /^s([4-9]|10)p/.test(p)),
  );
  check(
    "easy merata antar section (round-robin, bukan 10 dari s4)",
    new Set(noFail.easy.map((p) => p.slice(0, p.indexOf("p")))).size >= 4,
  );
  check(
    "deterministik — panggilan dua kali SAMA persis",
    JSON.stringify(BM.selectR5Set({ catalog, failedNames: [] })) ===
      JSON.stringify(noFail),
  );
  const withFail = BM.selectR5Set({
    catalog,
    failedNames: ["s1p0", "s2p3", "s9p9"],
  });
  check(
    "failed §1–3 diprioritaskan masuk hard",
    withFail.hard.includes("s1p0") && withFail.hard.includes("s2p3"),
  );
  check(
    "failed §4–10 DIKECUALIKAN dari easy",
    !withFail.easy.includes("s9p9") && withFail.easy.length === 10,
  );
  const small = BM.selectR5Set({
    catalog: { 1: { projects: ["only-one"] } },
    failedNames: [],
  });
  check(
    "katalog kecil → hasil kecil, tanpa crash",
    small.hard.length === 1 && small.easy.length === 0,
  );

  // 4. appendAttempt / readAttempts — roundtrip berdisk (fail-soft)
  console.log("\n🔹 Blok 4: NDJSON roundtrip");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-r5-"));
  const fp = path.join(dir, "sub", "attempts.jsonl");
  check(
    "append membuat folder + baris",
    BM.appendAttempt(rec("p", 1, O.PASS), { filePath: fp }) === true,
  );
  BM.appendAttempt(rec("p", 2, O.GATE_FAIL), { filePath: fp });
  fs.appendFileSync(fp, "BARIS RUSAK {{{\n", "utf8");
  const back = BM.readAttempts({ filePath: fp });
  check(
    "readAttempts parse semua baris valid",
    back.length === 2 && back[0].project === "p",
  );
  check(
    "baris rusak dilewati (pola tailNdjson)",
    back.every((r) => r && typeof r.project === "string"),
  );
  check(
    "read file absen → [] (bukan throw)",
    BM.readAttempts({ filePath: path.join(dir, "tidak-ada.jsonl") }).length ===
      0,
  );
  const bomFp = path.join(dir, "bom.jsonl");
  fs.writeFileSync(
    bomFp,
    "\uFEFF" + JSON.stringify(rec("z", 1, O.PASS)) + "\n",
    "utf8",
  );
  check(
    "BOM PS5 di-strip — baris pertama tak hilang",
    BM.readAttempts({ filePath: bomFp }).length === 1,
  );
  fs.rmSync(dir, { recursive: true, force: true });

  // 5. Gerbang dua flag
  console.log("\n🔹 Blok 5: gerbang flag");
  const prevR = process.env.NEXUS_REASONING,
    prevB = process.env.NEXUS_BENCH;
  process.env.NEXUS_REASONING = "1";
  process.env.NEXUS_BENCH = "0";
  check("REASONING ON + BENCH OFF → mati", BM.isBenchEnabled() === false);
  process.env.NEXUS_REASONING = "0";
  process.env.NEXUS_BENCH = "1";
  check("BENCH ON + REASONING OFF → mati", BM.isBenchEnabled() === false);
  process.env.NEXUS_REASONING = "1";
  process.env.NEXUS_BENCH = "1";
  check("dua-duanya ON → hidup", BM.isBenchEnabled() === true);
  if (prevR === undefined) delete process.env.NEXUS_REASONING;
  else process.env.NEXUS_REASONING = prevR;
  if (prevB === undefined) delete process.env.NEXUS_BENCH;
  else process.env.NEXUS_BENCH = prevB;

  // 6. Kontrak sumber — hook NexusEngine + satu formula di report
  console.log("\n🔹 Blok 6: kontrak sumber");
  const engSrc = fs.readFileSync(
    require.resolve("../../agent/core/NexusEngine.js"),
    "utf8",
  );
  check(
    "benchNote digerbangi isBenchEnabled()",
    /const benchOn = r2BM\.isBenchEnabled\(\);/.test(engSrc) &&
      /if \(!benchOn\) return;/.test(engSrc),
  );
  const outcomes = [
    "EMPTY",
    "GATE_FAIL",
    "PASS",
    "EXCEPTION",
    "FALLBACK_NO_PROGRESS",
    "FALLBACK_EXHAUSTED",
    "REJECTED",
    "ACCEPTED",
  ];
  check(
    "semua 8 outcome punya titik rekaman",
    outcomes.every((o) => engSrc.includes(`r2BM.OUTCOMES.${o}`)),
  );
  check(
    "outcome BUKAN string literal lepas di engine (satu sumber OUTCOMES)",
    !/benchNote\(\s*["']/.test(engSrc),
  );
  check(
    "rekaman TIDAK mengubah keputusan loop (benchNote murni append)",
    (engSrc.match(/benchNote\(/g) || []).length ===
      outcomes.length + 1 /* def */ &&
      !/if \(bench/.test(
        engSrc.replace(/if \(!benchOn\) return;|if \(!benchGatePassed\)/g, ""),
      ),
  );
  const repSrc = fs.readFileSync(
    require.resolve("../../scripts/r5_report.js"),
    "utf8",
  );
  check(
    "report mengimpor BM — tanpa formula kedua (0 aritmetika rate lokal)",
    /require\(['"]\.\.\/agent\/core\/reasoning\/BenchMetrics['"]\)/.test(
      repSrc,
    ) &&
      !/firstAttemptRate\s*[:=]/.test(
        repSrc.replace(/m\.firstAttemptRate/g, ""),
      ),
  );
  check(
    "rekaman engine fail-soft (appendAttempt internal catch)",
    /catch \{\s*\n\s*return false;/.test(
      fs.readFileSync(
        require.resolve("../../agent/core/reasoning/BenchMetrics.js"),
        "utf8",
      ),
    ),
  );

  console.log(`\n📊 R5Benchmark: ${pass} lulus, ${fail} gagal`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("💥 Test crash:", e);
  process.exitCode = 1;
});
