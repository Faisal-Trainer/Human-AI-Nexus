#!/usr/bin/env node
/**
 * TDD — R5plus: Thought Note vault (ReasoningNote).
 * Menegakkan: render deterministik dari envelope nyata (bukan karangan), field
 * kosong dilewati bukan [object Object], trail gagal tampil sebagai tabel bukti,
 * wiring engine fail-soft (vault mati → pipeline jalan), dan laporan --md/--vault
 * hanya memproyeksikan (render di RN, script tetap I/O).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const RN = require("../../agent/core/reasoning/ReasoningNote");

let passed = 0;
const ok = (cond, msg) => {
  if (!cond) throw new Error(`❌ ${msg}`);
  passed++;
  console.log(`  ✅ ${msg}`);
};

const src = (f) => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");

console.log(
  "\n== [1] renderNote — envelope bentuk kontrak nyata (objek, bukan string) ==",
);
const envelope = {
  task_id: "demo-app",
  problem_summary: "Buat demo app Laravel 12",
  hypotheses: [
    {
      id: "hyp-001",
      statement: "Blueprint lolos guard deterministik",
      evidence: ["blueprint:demo-app", "blueprint_score:95"],
      status: "supported",
    },
  ],
  information_gaps: [],
  strategies: [
    {
      id: "strategy-001",
      description: "generate-blueprint + schema-guard",
      expected_outcome: "json tervalidasi",
      risk: "low",
    },
  ],
  selected_strategy: "strategy-001",
  verification_plan: ["validator.validate(blueprint)"],
  _attempts: 2,
  _savedAt: "2026-10-28T15:00:00.000Z",
};
const md = RN.renderNote({ envelope, projectName: "demo-app" });
ok(md.includes("# 🧠 Thought: demo-app"), "judul note ada");
ok(
  md.includes("hyp-001") &&
    md.includes("Blueprint lolos guard") &&
    md.includes("supported"),
  "hipotesis dirender sebagai field objek (bukan [object Object])",
);
ok(
  !md.includes("[object Object]"),
  "TIDAK ADA kebocoran [object Object] di note mana pun",
);
ok(
  md.includes("DIPILIH") && md.includes("strategy-001"),
  "strategi terpilih ditandai",
);
ok(md.includes("validator.validate"), "rencana verifikasi tampil");
ok(
  !md.includes("## Information Gaps"),
  "bagian kosong DILEWATI (field absent ≠ dikarang)",
);
ok(
  md.includes("attempts: 2") && md.includes("2026-10-28T15:00:00.000Z"),
  "frontmatter membawa attempts + savedAt envelope (deterministik, bukan Date.now)",
);
ok(
  md.includes("memory/operational/reasoning/demo-app.json"),
  "note menunjuk sumber kebenaran JSON",
);
ok(
  md === RN.renderNote({ envelope }),
  "render deterministik — tanpa projectName pun hasil identik (fallback task_id)",
);
ok(
  RN.renderNote({
    envelope: { ...envelope, _savedAt: undefined },
    savedAt: "2026-10-29T00:00:00Z",
  }).includes("saved-at: 2026-10-29T00:00:00Z"),
  "saved-at fallback ke input savedAt saat envelope belum ditulis ke disk",
);
ok(
  RN.renderNote({ envelope: { ...envelope, _savedAt: undefined } }).includes(
    "saved-at: ?",
  ),
  "tanpa keduanya → '?' (jujur, bukan waktu karangan)",
);
ok(
  RN.renderNote({ envelope }).includes("bukan rantai penalaran model"),
  "jujur: tanpa nalar, hipotesis/strategi dilabeli ringkasan otomatis",
);
ok(
  RN.renderNote({
    envelope: {
      ...envelope,
      nalar: "Curiga route tidak absolute; kupaksa prefix / tiap rute",
    },
  }).includes("Nalar (penalaran model"),
  "B: nalar model asli dirender saat tersedia",
);
ok(
  RN.renderNote({ envelope: { ...envelope, nalar: "x" } }).includes(
    "bukan rantai penalaran model",
  ) === false,
  'saat nalar ada, catatan "ringkasan otomatis" hilang (tidak dobel)',
);

console.log("\n== [2] trail kegagalan ikut terbaca ==");
const trail = {
  task_id: "demo-app.attempts",
  status: "partial",
  failure_summary: "1 percobaan gagal sebelum hasil akhir",
  criteria: [
    {
      name: "attempt1:no_slot_leaks (token <<...>> masih ada)",
      passed: false,
      evidence_ref: "3911cee7317f",
    },
    { name: "attempt1:valid_json", passed: true, evidence_ref: "aa2" },
  ],
};
const md2 = RN.renderNote({ envelope, trail, projectName: "demo-app" });
ok(
  md2.includes("Jejak Percobaan Gagal"),
  "bagian trail muncul saat ada kriteria",
);
ok(
  md2.includes("3911cee7317f") && md2.includes("❌") && md2.includes("✅"),
  "tabel bukti per kriteria (fingerprint + lulus/gagal)",
);

console.log("\n== [3] renderBenchNote ==");
const BM = require("../../agent/core/reasoning/BenchMetrics");
const recs = [
  {
    project: "a",
    attempt: 1,
    outcome: "pass",
    seconds: 10,
    promptChars: 100,
    rssMB: 900,
    ts: 1,
  },
  {
    project: "b",
    attempt: 1,
    outcome: "gate_fail",
    seconds: 10,
    promptChars: 100,
    rssMB: 900,
    ts: 2,
  },
  {
    project: "b",
    attempt: 2,
    outcome: "pass",
    seconds: 30,
    promptChars: 100,
    rssMB: 950,
    ts: 3,
  },
];
const mm = BM.computeMetrics(recs);
const bmd = RN.renderBenchNote({
  metrics: mm,
  decision: BM.decideB6(mm),
  set: { easy: ["a"], hard: ["b"], names: ["a", "b"] },
  generatedAt: "X",
});
ok(
  bmd.includes("M1 first-attempt rate") && bmd.includes("50.0%"),
  "M1 dirender dlm persen",
);
ok(
  bmd.includes("Keputusan B6") && bmd.includes("mixed"),
  "verdict B6 + alasan terbaca",
);
ok(bmd.includes("| a | 1 | pass | 10 |"), "tabel per-run ada");
ok(
  RN.renderBenchNote({ metrics: BM.computeMetrics([]) }) === null,
  "tanpa data → null (lap kosong bukan nol)",
);

console.log("\n== [3b] Think Stream — thinkLine + appendThink ==");
const at = new Date("2026-10-29T05:06:07Z");
ok(
  RN.thinkLine({
    at,
    event: "attempt-start",
    attempt: 1,
    maxAttempts: 3,
    promptChars: 10526,
  }).includes("attempt 1/3 dimulai (prompt 10526 char)"),
  "attempt-start merender nomor + budget prompt",
);
ok(
  RN.thinkLine({
    at,
    event: "gate-fail",
    attempt: 1,
    detail: "no_slot_leaks: token <<...>> masih ada",
  }).includes("GAGAL"),
  "gate-fail menandai kegagalan + detail error (bahan retry)",
);
ok(
  RN.thinkLine({ at, event: "accepted", score: 92 }).includes(
    "DITERIMA (skor 92)",
  ),
  "accepted membawa skor akhir",
);
ok(
  RN.thinkLine({ at, event: "accepted", score: 88, keptBetter: true }).includes(
    "kept-better",
  ),
  "kept-better jujur di stream",
);
ok(
  RN.thinkLine({ at, event: "event-asing-x", detail: "apa pun" }).includes(
    "event-asing-x",
  ),
  "event tak dikenal tetap terender (default aman, bukan hilang)",
);
const passLine = RN.thinkLine({ at: "?", event: "pass", attempt: 2 });
ok(
  passLine === RN.thinkLine({ at: "?", event: "pass", attempt: 2 }),
  "deterministik untuk input sama",
);
ok(
  RN.thinkLine({ at, event: "exception", attempt: 1, detail: "x".repeat(400) })
    .length < 260,
  "detail panjang di-clip — stream tidak membengkak",
);
ok(
  RN.thinkLine({
    at,
    event: "gate-fail",
    attempt: 2,
    detail: "no_slot_leaks",
    fp: "abcdef123456789",
    criteria: ["no_slot_leaks", "routes_absolute"],
  }).includes("fp abcdef123456") &&
    RN.thinkLine({
      at,
      event: "gate-fail",
      attempt: 2,
      detail: "x",
      fp: "abcdef123456789",
      criteria: ["no_slot_leaks", "routes_absolute"],
    }).includes("perbaiki: no_slot_leaks, routes_absolute"),
  "gate-fail kini bawa WHY: fingerprint + kriteria gagal",
);
ok(
  RN.thinkLine({
    at,
    event: "no-progress",
    attempt: 3,
    fp: "deadbeefcafe",
  }).includes("fp deadbeefcafe"),
  "no-progress menunjuk fingerprint kembar",
);
ok(
  RN.thinkLine({
    at,
    event: "attempt-start",
    attempt: 2,
    maxAttempts: 3,
    promptChars: 110,
    repair: "no_slot_leaks (token bocor)",
  }).includes("bawa perbaikan: no_slot_leaks"),
  "attempt-start saat retry menyingkap apa yang diperbaiki",
);
ok(
  RN.thinkLine({
    at,
    event: "rejected",
    score: 61,
    threshold: 75,
    dims: { structure: 20, richness: 12, clean: 4 },
  }).includes("61 < 75") &&
    RN.thinkLine({
      at,
      event: "rejected",
      score: 61,
      threshold: 75,
      dims: { structure: 20 },
    }).includes("(structure 20)"),
  "rejected bawa ambang + rincian dimensi",
);
ok(
  RN.thinkLine({ at, event: "accepted", score: 98, threshold: 75 }).includes(
    "≥ ambang 75 (+23)",
  ),
  "accepted bawa margin terhadap ambang",
);
const tdir = fs.mkdtempSync(path.join(require("os").tmpdir(), "nexus-think-"));
ok(
  RN.appendThink({
    dir: tdir,
    project: "demo",
    line: RN.thinkLine({
      at,
      event: "attempt-start",
      attempt: 1,
      maxAttempts: 3,
      promptChars: 10,
    }),
  }) === true,
  "appendThink event pertama return true",
);
RN.appendThink({
  dir: tdir,
  project: "demo",
  line: RN.thinkLine({ at, event: "pass", attempt: 1 }),
});
const tbuf = fs.readFileSync(path.join(tdir, "demo.thinking.md"), "utf8");
ok(
  tbuf.includes("# ⏳ Think stream: demo") &&
    tbuf.split("Think stream").length === 3,
  "header otomatis ditulis SEKALI pada event pertama",
);
ok(
  tbuf.includes("attempt 1/3 dimulai") && tbuf.includes("LULUS gerbang"),
  "dua baris event terappend berurutan",
);
ok(
  RN.appendThink({
    dir: path.join(tdir, "\u0000haram"),
    project: "demo",
    line: "x",
  }) === false,
  "dir tak bisa dibuat → false (fail-soft, tanpa melempar)",
);
ok(
  RN.appendThink({ dir: tdir, project: "demo" }) === false,
  "argumen tidak lengkap → false",
);
// runStamp: format YYYYMMDD-HHMMSS deterministik (nama file per-run)
ok(
  RN.runStamp(new Date(2026, 9, 29, 16, 5, 24)) === "20261029-160524",
  "runStamp → YYYYMMDD-HHMMSS (bisa direproduksi test)",
);
// appendThink ber-stempel → file `<project>__<stamp>.thinking.md` (bukan menimpa)
ok(
  RN.appendThink({
    dir: tdir,
    project: "demo",
    stamp: "20261029-160524",
    line: RN.thinkLine({ at, event: "pass", attempt: 1 }),
  }) === true,
  "appendThink ber-stempel return true",
);
const sbuf = fs.readFileSync(
  path.join(tdir, "demo__20261029-160524.thinking.md"),
  "utf8",
);
ok(
  sbuf.includes("# ⏳ Think stream: demo") && sbuf.includes("LULUS gerbang"),
  "stream ber-stempel memakai header & menulis barisnya sendiri",
);
// dua stamp = dua file berbeda → run lama TAK tertimpa run baru
ok(
  RN.appendThink({
    dir: tdir,
    project: "demo",
    stamp: "20261030-090000",
    line: RN.thinkLine({ at, event: "pass", attempt: 2 }),
  }) === true &&
    fs.existsSync(path.join(tdir, "demo__20261029-160524.thinking.md")) &&
    fs.existsSync(path.join(tdir, "demo__20261030-090000.thinking.md")),
  "stempel beda → file terpisah (tiap run tersimpan, tak saling menimpa)",
);
fs.rmSync(tdir, { recursive: true, force: true });

console.log("\n== [4] kontrak sumber: engine + laporan ==");
const engine = src("agent/core/NexusEngine.js").replace(/\/\/[^\n]*/g, "");
ok(
  /RN = require\("\.\/reasoning\/ReasoningNote"\)/.test(engine),
  "engine memuat ReasoningNote",
);
ok(
  engine.includes("RN.renderNote({") &&
    engine.includes("saveRewrite(") &&
    engine.includes('"Reasoning/Thoughts"'),
  "engine render + kirim thought note ke subfolder vault Reasoning/Thoughts",
);
ok(
  /"Reasoning",\s*"Streams"/.test(engine),
  "think stream diarahkan ke subfolder terpisah Reasoning/Streams (rapi)",
);
ok(
  engine.includes("catch (eNote)"),
  "kirim vault dibungkus fail-soft — pipeline tidak boleh mati karena vault",
);
ok(
  (
    engine.match(/if \(saved && this\.obsidianBridge\?\.isActive\?\.\(\)\)/g) ||
    []
  ).length === 1,
  "gerbang note: hanya saat envelope tersimpan DAN vault aktif",
);
const rep = src("scripts/r5_report.js").replace(/\/\/[^\n]*/g, "");
assert.ok(
  /require\(['"]\.\.\/agent\/core\/reasoning\/ReasoningNote['"]\)/.test(rep) &&
    rep.includes("RN.renderBenchNote({"),
  "laporan memakai renderer (formula/render tunggal)",
);
ok(
  !/firstAttemptRate\s*[:=]\s*[\w.]+\s*\//.test(rep),
  "script tidak menghitung rate sendiri",
);
ok(
  rep.includes('"Reasoning/Bench"') || rep.includes("'Reasoning/Bench'"),
  "laporan bench session ditulis ke subfolder terpisah Reasoning/Bench (rapi)",
);
ok(
  engine.includes("const thinkOn = r2RC.isEnabled()"),
  "think stream digerbangi isEnabled() (escape hatch 0 = mati total)",
);
ok(
  !/= think\(/.test(engine) && !/const \w+ = think\(/.test(engine),
  "return think() tidak pernah dibaca keputusan loop — murni efek samping observasi",
);
const thinkEvents = [
  "attempt-start",
  "empty",
  "gate-fail",
  "no-progress",
  "pass",
  "exception",
  "exhausted",
  "rejected",
  "accepted",
];
ok(
  thinkEvents.every((e) => engine.includes(`think("${e}"`)),
  "sembilan jenis event think() hadir di engine",
);
ok(
  (engine.match(/think\("no-progress"/g) || []).length === 2,
  "no-progress tercatat di DUA jalur (gate identik & exception identik)",
);
ok(
  engine.includes("appendThink"),
  "engine memakai writer stream (bukan formula tulis sendiri)",
);
ok(
  engine.includes("const r2RunStamp = r2RN.runStamp()") &&
    engine.includes("stamp: r2RunStamp"),
  "engine menetapkan stempel per-run & meneruskannya ke stream (tiap run file baru)",
);
ok(
  /NEXUS_THOUGHT_\$\{projectName\}__\$\{r2RunStamp\}/.test(engine),
  "Thought Note dinamai ber-stempel per-run → project sama di-run ulang tak menimpa",
);
ok(
  engine.includes("criteria: failedCrits") && engine.includes("fp: np.fp"),
  "gate-fail engine mengirim fingerprint + kriteria gagal (WHY ter-ground)",
);
ok(
  engine.includes("threshold: MIN_BLUEPRINT_SCORE"),
  "keputusan akhir engine mengirim ambang sehingga margin terbaca",
);

console.log("\n== [5] B — nalar model: prompt, sanitizer, skema, wiring ==");
const RC = require("../../agent/core/reasoning/ReasoningContract");
ok(
  RN.buildNalarPrompt("demo-app", "buat todo app").includes("demo-app") &&
    RN.buildNalarPrompt("demo-app").includes("JANGAN output JSON"),
  "buildNalarPrompt minta teks & tegaskan bukan JSON (deterministik)",
);
ok(
  RN.sanitizeNalar("  saya curiga route tidak absolute  ") ===
    "saya curiga route tidak absolute",
  "sanitizeNalar rapikan whitespace",
);
ok(
  RN.sanitizeNalar('```json\n{"a":1}\n```') === null,
  "model balas JSON dalam pagar → null (tidak menyamar jadi pikiran)",
);
ok(RN.sanitizeNalar('{"a":1}') === null, "model balas JSON mentah → null");
ok(RN.sanitizeNalar("pendek") === null, "<8 char → null");
ok(RN.sanitizeNalar("x".repeat(700)).length <= 601, "kepanjangan di-clip ≤600");
ok(
  RC.validateContract("reasoningResult", {
    task_id: "t",
    problem_summary: "p",
    strategies: [{ id: "s", description: "d" }],
    selected_strategy: "s",
    nalar: "teks asli",
  }).valid === true,
  "skema reasoningResult menerima nalar string",
);
ok(
  RC.validateContract("reasoningResult", {
    task_id: "t",
    problem_summary: "p",
    strategies: [{ id: "s", description: "d" }],
    selected_strategy: "s",
    nalar: 123,
  }).valid === false,
  "nalar non-string ditolak skema",
);
ok(
  engine.includes("RC.isNalarEnabled()") &&
    engine.includes("buildNalarPrompt") &&
    engine.includes("sanitizeNalar"),
  "engine menggerbangi nalar lewat helper RC.isNalarEnabled + pakai producer RN",
);
ok(
  engine.indexOf("envelope.nalar = cleanNalar") > 0 &&
    engine.indexOf("envelope.nalar = cleanNalar") <
      engine.indexOf("RC.persistEnvelope(envelope)"),
  "nalar diset SEBELUM persistEnvelope (ikut ke JSON & note)",
);

// Bug NYATA yang ditemukan run live: task 'reasoning_nalar' tidak terdaftar di
// whitelist LocalIntelligence → Boundary Violation → B mati senyap. Dikunci di sini.
const liSrc = src("agent/core/LocalIntelligence.js");
const allowedBlock = liSrc.slice(
  liSrc.indexOf("ALLOWED_TASKS"),
  liSrc.indexOf("BUILDER_TASKS"),
);
const builderBlock = liSrc.slice(
  liSrc.indexOf("BUILDER_TASKS"),
  liSrc.indexOf("REVIEWER_TASKS"),
);
ok(
  /['"]reasoning_nalar['"]/.test(allowedBlock) &&
    !/['"]reasoning_nalar['"]/.test(builderBlock),
  "reasoning_nalar terdaftar di ALLOWED_TASKS & BUKAN BUILDER_TASK (bebas-grammar)",
);

console.log(`\n🎉 ReasoningNote — ${passed} checks lulus semua.`);
process.exit(0);
