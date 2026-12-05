/**
 * 🧪 TDD Fixtures: HarnessLoop — loop refinement Propose-Probe-Compose
 * (adaptasi google-research/harness2 ke NEXUS).
 *
 * Cakupan (rencana "Harness Refinement Loop" Fase 1):
 *   (1) EvidenceStore: dedup defect by fingerprint, filter, toleransi BOM/baris
 *       korup, artefak bentuk string & bentuk objek snapshot;
 *   (2) CounterfactualProbe: aritmetika coverage/falsePositive/redundancy,
 *       verdict needs-review tanpa negative_samples, regex rusak -> reject,
 *       bebas statefulness flag 'g', guard fatal tak menghentikan probe;
 *   (3) HarnessManifest: digest stabil, berubah saat saklar env berbeda,
 *       snapshot idempoten, diff antar-versi;
 *   (4) GuardRunner: harnessDigest tercatat di run harian + pairs (best-effort);
 *   (5) HarnessLoop.status/probeDescriptor end-to-end di telemetry tmp;
 *   (6) GuardProposer: task whitelisted (PAGAR 1) + validasi deterministik +
 *       prompt budget-aware;
 *   (7) CounterfactualProbe: residual fix (idempotensi kandidat);
 *   (8) HarnessComposer: render guard lolos kontrak detect/fix/idempoten +
 *       sisip manifest;
 *   (9) compose HANYA mengeluarkan `candidate`; adopt dry-run tanpa mutation;
 *  (10) gerbang opt-in: tanpa NEXUS_HARNESS_LLM=1 NOL panggilan model.
 *
 * Semuanya OFFLINE: hanya tmp dir + string. Tidak menyentuh logs/ nyata,
 * memory/ nyata, LLM, maupun sandbox.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const EvidenceStore = require("../../agent/core/harness/EvidenceStore");
const HarnessManifest = require("../../agent/core/harness/HarnessManifest");
const {
  probe,
  compileDescriptor,
  applyFix,
} = require("../../agent/core/harness/CounterfactualProbe");
const GuardProposer = require("../../agent/core/harness/GuardProposer");
const HarnessComposer = require("../../agent/core/harness/HarnessComposer");
const { renderGuardModule, insertManifestEntry } = HarnessComposer;
const HarnessLoop = require("../../agent/core/harness");
const GuardRunner = require("../../agent/core/guards/GuardRunner");

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${extra ? " -> " + extra : ""}`);
  }
}

/** Daftar semua file di bawah `dir` (rekursif) — untuk bukti "tidak menulis apa pun". */
function listFiles(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(listFiles(p));
    else out.push(p);
  }
  return out;
}

function mkTmp(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `nexus-harness-${label}-`));
}

const PAIR = (over = {}) => ({
  ts: "2026-11-01T00:00:00.000Z",
  project: "demo-app",
  pipeline: "model-generation",
  guard: "model-fillable-lock",
  before: "<?php\nclass A {\n  // line7 missing import\n}\n",
  after: "<?php\nclass A {\n  use B;\n}\n",
  ...over,
});

function writePairs(dir, rows) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "pairs.jsonl"),
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
}

// ── 1. EvidenceStore ────────────────────────────────────────────────────────
(function evidenceStore() {
  console.log("🚀 EvidenceStore — dedup, filter, toleransi rusak...");
  const dir = mkTmp("ev");

  // file hilang -> korpus kosong, bukan lemparan
  const empty = new EvidenceStore({ telemetryDir: dir });
  check("pairs.jsonl belum ada -> korpus kosong", empty.corpus().length === 0);

  // dua catatan defect SAMA (angka/path beda) -> satu cluster hits=2
  writePairs(dir, [
    PAIR({ ts: "2026-11-01T00:00:00.000Z" }),
    PAIR({
      ts: "2026-11-02T00:00:00.000Z",
      before: "<?php\nclass A {\n  // line42 missing import\n}\n",
    }),
  ]);
  const store = new EvidenceStore({ telemetryDir: dir });
  const corpus = store.corpus();
  check(
    "defect setara -> 1 cluster fingerprint",
    corpus.length === 1,
    JSON.stringify(corpus.map((c) => c.fingerprint)),
  );
  check(
    "cluster menghitung hits berulang",
    corpus[0] && corpus[0].hits === 2,
    String(corpus[0] && corpus[0].hits),
  );

  // before === after (no-op) bukan kontras, dibuang
  writePairs(dir, [PAIR({ after: null })]);
  fs.appendFileSync(
    path.join(dir, "pairs.jsonl"),
    JSON.stringify(PAIR({ after: null })) + "\n" + "BARIS-RUSAK-JSON\n",
  );
  const same = new EvidenceStore({ telemetryDir: dir });
  check(
    "baris korup + before===after dilewati (gagal-diam)",
    same.corpus().length === 0,
    String(same.corpus().length),
  );

  // BOM PowerShell di awal file tidak boleh menggagalkan seluruh baca
  const dirBom = mkTmp("bom");
  fs.mkdirSync(dirBom, { recursive: true });
  fs.writeFileSync(
    path.join(dirBom, "pairs.jsonl"),
    "\uFEFF" + JSON.stringify(PAIR()) + "\n",
  );
  const bom = new EvidenceStore({ telemetryDir: dirBom });
  check("BOM di-strip, baris pertama tetap terbaca", bom.corpus().length === 1);

  // artefak bentuk snapshot objek {code: "..."} diravikan jadi teks
  const dirObj = mkTmp("obj");
  writePairs(dirObj, [
    PAIR({
      before: JSON.stringify({ code: "Auth::check()" }),
      after: JSON.stringify({ code: "use X;\nAuth::check()" }),
    }),
  ]);
  const objs = new EvidenceStore({ telemetryDir: dirObj });
  const rec = objs.contrasts()[0];
  check(
    "artefak bentuk objek snapshot diravikan ke teks",
    rec && rec.before === "Auth::check()",
    rec && JSON.stringify(rec.before),
  );

  // filter project/pipeline/guard
  writePairs(dirObj, [
    PAIR({ project: "lain" }),
    PAIR({ guard: "route-catch-all-last" }),
  ]);
  const f = new EvidenceStore({ telemetryDir: dirObj });
  check(
    "filter guard=route-catch-all-last hanya cluster itu",
    f
      .corpus({ guard: "route-catch-all-last" })
      .every((c) => c.guard === "route-catch-all-last") &&
      f.corpus({ guard: "route-catch-all-last" }).length === 1,
    JSON.stringify(
      f.corpus({ guard: "route-catch-all-last" }).map((c) => c.guard),
    ),
  );
  check(
    "filter project tak dikenal -> kosong",
    f.corpus({ project: "tidak-ada" }).length === 0,
  );

  // fireRates + topFiring dari telemetry harian
  fs.writeFileSync(
    path.join(dirObj, "guard-telemetry-2026-11-01.json"),
    JSON.stringify({
      totals: {
        "model-generation/model-fillable-lock": {
          runs: 10,
          fired: 4,
          skipped: 0,
        },
      },
    }),
  );
  const rates = f.fireRates();
  check(
    "fireRates menjumlah totals harian",
    rates["model-generation/model-fillable-lock"] &&
      rates["model-generation/model-fillable-lock"].runs === 10,
    JSON.stringify(rates),
  );
  check("topFiring terurut fired desc", f.topFiring(3)[0].fired === 4);
})();

// ── 2. CounterfactualProbe ──────────────────────────────────────────────────
(function counterfactualProbe() {
  console.log("\n🚀 CounterfactualProbe — aritmetika skor & verdict...");
  const corpus = [
    {
      before: "Auth::check();",
      after: "use Auth;\nAuth::check();",
      fingerprint: "a",
      guard: "facade-imports",
    },
    {
      before: "Str::random();",
      after: "use Str;\nStr::random();",
      fingerprint: "b",
      guard: "facade-imports",
    },
    {
      before: "clean code",
      after: "clean code fixed",
      fingerprint: "c",
      guard: "other",
    },
  ];
  const cand = {
    id: "facade-needle",
    detect_regex: "\\b(?:Auth|DB|Str)::",
    positive_samples: ["Auth::check();"],
    negative_samples: ["\\Auth::check();", "clean code fixed"],
  };

  const sc = probe(cand, corpus, []);
  check(
    "coverage = jumlah before yang tertangkap",
    sc.coverage === 2,
    String(sc.coverage),
  );
  check(
    "falsePositive = artefak 'after' yang masih tertangkap",
    sc.falsePositive === 2,
    String(sc.falsePositive),
  );
  check(
    "netValue memakai bobot (fp 2x)",
    sc.netValue === 2 - 2 * 2,
    String(sc.netValue),
  );
  check(
    "fp === coverage (lazim utk guard tambal) -> needs-review, bukan buang",
    sc.verdict === "needs-review",
    sc.verdict,
  );

  // fp > coverage -> kandidat lebih sering salah tuduh daripada menangkap defect
  const noisy = probe(
    {
      id: "berisik",
      detect_regex: "use Auth",
      positive_samples: ["use Auth;"],
      negative_samples: ["x"],
    },
    [
      { before: "Auth::x()", after: "use Auth;\nAuth::x()", fingerprint: "1" },
      { before: "bersih", after: "use Auth; // sudah benar", fingerprint: "2" },
    ],
    [],
  );
  check(
    "fp > coverage -> reject",
    noisy.falsePositive > noisy.coverage && noisy.verdict === "reject",
    JSON.stringify({
      cov: noisy.coverage,
      fp: noisy.falsePositive,
      v: noisy.verdict,
    }),
  );

  // kandidat bersih: pattern tidak ada di sisi 'after' + negative teruji
  const clean = probe(
    {
      ...cand,
      detect_regex: "line\\d+ missing import",
      positive_samples: ["line7 missing import"],
      negative_samples: ["sudah benar"],
    },
    [
      {
        before: "line7 missing import",
        after: "sudah benar",
        fingerprint: "z",
      },
    ],
    [],
  );
  check(
    "kandidat bersih -> suggest",
    clean.verdict === "suggest",
    JSON.stringify(clean),
  );

  // tanpa negative_samples -> tidak bisa membuktikan FP -> needs-review (atap keras)
  const noNeg = probe(
    { ...cand, negative_samples: [] },
    [{ before: "Auth::x()", after: "sudah beres", fingerprint: "n" }],
    [],
  );
  check(
    "negative_samples kosong -> needs-review (FP tak terbukti) walau angka bersih",
    noNeg.coverage === 1 &&
      noNeg.falsePositive === 0 &&
      noNeg.verdict === "needs-review",
    JSON.stringify({
      cov: noNeg.coverage,
      fp: noNeg.falsePositive,
      v: noNeg.verdict,
      r: noNeg.reasons,
    }),
  );

  // regex tidak valid -> reject tanpa melempar
  const bad = probe(
    {
      id: "rusak",
      detect_regex: "([unclosed",
      positive_samples: ["x"],
      negative_samples: ["y"],
    },
    corpus,
    [],
  );
  check(
    "regex tidak ter-compile -> compiled:false + reject",
    bad.compiled === false && bad.verdict === "reject",
  );
  check(
    "compileDescriptor menolak pola rusak",
    compileDescriptor({ detect_regex: "([" }) === null,
  );
  check("compileDescriptor menolak non-string", compileDescriptor({}) === null);

  // statefulness: pola sama diuji dua kali -> hasil identik (flag 'g' dibuang)
  const gflag = probe(
    {
      id: "g",
      detect_regex: "Auth",
      detect_flags: "gm",
      positive_samples: ["Auth"],
      negative_samples: ["x"],
    },
    [
      { before: "Auth a", after: "b", fingerprint: "1" },
      { before: "Auth c", after: "d", fingerprint: "2" },
    ],
    [],
  );
  check(
    "flag 'g' dinormalkan -> tidak stateful",
    gflag.coverage === 2,
    String(gflag.coverage),
  );

  // redundancy: guard yang sudah ada menangkap sebelum -> tidak ada nilai baru
  const existing = [
    {
      id: "facade-imports",
      fields: ["code"],
      run: (ctx) => ({ ctx, changed: /Auth::/.test(ctx.code) }),
    },
  ];
  const red = probe(
    {
      id: "duplikat",
      detect_regex: "Auth::",
      positive_samples: ["Auth::x"],
      negative_samples: ["x"],
    },
    [
      {
        before: "Auth::x();",
        after: "use Auth;\nAuth::x();",
        fingerprint: "r",
      },
    ],
    existing,
  );
  check(
    "redundancy == coverage -> reject (sudah tertangani)",
    red.redundancy === 1 && red.verdict === "reject",
    JSON.stringify({ red: red.redundancy, v: red.verdict }),
  );

  // guard fatal tidak menghentikan probe
  const boom = [
    {
      id: "meledak",
      run: () => {
        throw new Error("boom");
      },
    },
    existing[0],
  ];
  const withBoom = probe(
    {
      id: "duplikat2",
      detect_regex: "Auth::",
      positive_samples: ["Auth::x"],
      negative_samples: ["x"],
    },
    [{ before: "Auth::x();", after: "bersih", fingerprint: "r" }],
    boom,
  );
  check(
    "guard fatal tidak menghentikan probe",
    withBoom.redundancy === 1,
    String(withBoom.redundancy),
  );

  // klaim diri kandidat tidak terbukti -> needs-review
  const lying = probe(
    {
      id: "bohong",
      detect_regex: "ZZZ",
      positive_samples: ["Auth"],
      negative_samples: ["tak ada"],
    },
    corpus,
    [],
  );
  check(
    "positive_sample tidak match -> reject/needs-review",
    lying.verdict !== "suggest",
    lying.verdict,
  );
})();

// ── 3. HarnessManifest ──────────────────────────────────────────────────────
(function harnessManifest() {
  console.log("\n🚀 HarnessManifest — digest kanonik + snapshot idempoten...");
  const root = mkTmp("man");
  fs.mkdirSync(path.join(root, "agent/core/guards"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ version: "9.9.9-test" }),
  );
  const manifestPath = path.join(root, "agent/core/guards/guard-manifest.json");
  const write = (guards) =>
    fs.writeFileSync(manifestPath, JSON.stringify({ guards }, null, 2));

  write([
    { id: "b-guard", kind: "guard", pipeline: "P1", enabled: true },
    { id: "a-guard", kind: "guard", pipeline: "P1", enabled: true },
  ]);
  const s1 = HarnessManifest.state({ rootPath: root, env: {} });
  const s2 = HarnessManifest.state({ rootPath: root, env: {} });
  check(
    "digest stabil untuk manifest sama",
    s1.digest === s2.digest,
    `${s1.digest} vs ${s2.digest}`,
  );
  check("digest8 = 8 hex pertama", s1.digest8 === s1.digest.slice(0, 8));
  check(
    "kanonik: urutan file tidak memengaruhi digest",
    s1.guards[0].id === "a-guard",
  );

  // saklar env -> keadaan harness (dan digest) berubah
  const s3 = HarnessManifest.state({
    rootPath: root,
    env: { NEXUS_GUARD_A_GUARD: "0" },
  });
  check("toggle env mengubah digest", s3.digest !== s1.digest);
  check(
    "enabled efektif mengikuti env override",
    s3.guards.find((g) => g.id === "a-guard").enabled === false,
  );

  // guard baru di manifest -> digest berubah (dasar adopsi terukur)
  write([
    ...[{ id: "b-guard", kind: "guard", pipeline: "P1", enabled: true }],
    { id: "baru", kind: "guard", pipeline: "P1", enabled: true },
  ]);
  const s4 = HarnessManifest.state({ rootPath: root, env: {} });
  check("guard baru mengubah digest", s4.digest !== s1.digest);

  // snapshot idempoten
  const dir = path.join(root, "telemetry");
  const first = HarnessManifest.snapshot({
    rootPath: root,
    telemetryDir: dir,
    env: {},
  });
  const second = HarnessManifest.snapshot({
    rootPath: root,
    telemetryDir: dir,
    env: {},
  });
  check(
    "snapshot menulis sekali",
    first.written === true && second.written === false,
  );
  check(
    "nama file harness-<digest8>.json",
    path.basename(first.path) === `harness-${s4.digest8}.json`,
    path.basename(first.path),
  );

  // manifest hilang -> keadaan kosong, tidak melempar
  fs.rmSync(manifestPath, { force: true });
  const s5 = HarnessManifest.state({ rootPath: root, env: {} });
  check(
    "manifest hilang -> guards kosong + source 'empty'",
    s5.guards.length === 0 && s5.source === "empty",
  );

  // diff antar versi
  write([{ id: "x", kind: "guard", pipeline: "P", enabled: true }]);
  const A = HarnessManifest.state({ rootPath: root, env: {} });
  write([
    { id: "x", kind: "guard", pipeline: "P", enabled: false },
    { id: "y", kind: "guard", pipeline: "P", enabled: true },
  ]);
  const B = HarnessManifest.state({ rootPath: root, env: {} });
  const d = HarnessManifest.diff(A, B);
  check(
    "diff melaporkan added/toggled",
    d.added.includes("y") && d.toggled.includes("x") && d.same === false,
    JSON.stringify(d),
  );
})();

// ── 4. GuardRunner mencatat harnessDigest (titik sambung) ───────────────────
(async function guardRunnerWiring() {
  console.log("\n🚀 GuardRunner — harnessDigest di run harian + pairs...");
  const dir = mkTmp("runner");
  const runner = new GuardRunner({
    telemetryDir: dir,
    getProject: () => "demo",
  });
  const guard = {
    id: "probe-wiring-guard",
    fields: ["code"],
    run(ctx) {
      if (/TODO/.test(ctx.code))
        return {
          ctx: { ...ctx, code: ctx.code.replace("TODO", "DONE") },
          changed: true,
          notes: ["diganti"],
        };
      return { ctx, changed: false };
    },
  };
  const { report } = runner.run("TEST_PIPELINE", [guard], { code: "x TODO" });
  check("guard tetap berfungsi (fired)", report[0].fired === true);

  const daily = fs.readdirSync(dir).find((f) => /^guard-telemetry-/.test(f));
  const doc = JSON.parse(fs.readFileSync(path.join(dir, daily), "utf8"));
  check(
    "rekaman run membawa harnessDigest",
    typeof doc.harnessDigest === "string" && doc.harnessDigest.length === 8,
    String(doc.harnessDigest),
  );
  check(
    "run record ikut membawa harnessDigest",
    typeof doc.runs[0].harnessDigest === "string",
  );

  const pairs = fs
    .readFileSync(path.join(dir, "pairs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  check(
    "pasangan kontras membawa harnessDigest",
    pairs[0] && typeof pairs[0].harnessDigest === "string",
  );

  // snapshot harness ikut dibuat best-effort di direktori telemetri yang sama
  check(
    "snapshot harness-<digest8>.json ikut ditulis",
    fs.readdirSync(dir).some((f) => /^harness-[0-9a-f]{8}\.json$/.test(f)),
    fs.readdirSync(dir).join(","),
  );

  // guard yang idempoten: run kedua tidak menambah pasangan
  const before = fs
    .readFileSync(path.join(dir, "pairs.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean).length;
  runner.run("TEST_PIPELINE", [guard], { code: "x DONE" });
  const after = fs
    .readFileSync(path.join(dir, "pairs.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean).length;
  check(
    "run kedua (bersih) tidak menulis pasangan baru",
    before === after,
    `${before} -> ${after}`,
  );
})();

// ── 5. HarnessLoop end-to-end (status + probe) ──────────────────────────────
(function harnessLoop() {
  console.log(
    "\n🚀 HarnessLoop — status & probeDescriptor di telemetry tmp...",
  );
  const dir = mkTmp("loop");
  writePairs(dir, [
    PAIR(),
    PAIR({
      ts: "2026-11-03T00:00:00.000Z",
      before: "<?php\nclass A {\n  // line9 missing import\n}\n",
    }),
  ]);
  const loop = new HarnessLoop({ telemetryDir: dir, log: () => {} });

  const st = loop.status();
  check(
    "status.uniqueDefects terhitung",
    st.uniqueDefects === 1,
    String(st.uniqueDefects),
  );
  check(
    "status.contrastRecords menjumlah hits",
    st.contrastRecords === 2,
    String(st.contrastRecords),
  );
  check(
    "status.defectsPerGuard per guard",
    st.defectsPerGuard[0] &&
      st.defectsPerGuard[0].guard === "model-fillable-lock",
  );
  check(
    "status membawa harnessDigest aktif",
    typeof st.harnessDigest === "string" && st.harnessDigest.length === 8,
  );
  check("status.proposals 0 saat belum ada", st.proposals === 0);

  const { scorecard, corpusSize } = loop.probeDescriptor({
    id: "needle",
    detect_regex: "missing import",
    positive_samples: ["line7 missing import"],
    negative_samples: ["sudah diperbaiki"],
  });
  check(
    "probeDescriptor memakai artefak kontras nyata (bukan cluster)",
    corpusSize === 2 && scorecard.coverage === 2,
    JSON.stringify({ corpusSize, cov: scorecard.coverage }),
  );
  check(
    "appendProposal menulis proposals.jsonl",
    loop.appendProposal({ id: "needle", outcome: "suggest" }) === true,
  );
  check("readProposals membacanya kembali", loop.readProposals().length === 1);

  // descriptor tanpa detect_regex -> pesan jelas, bukan crash senyap
  const badFile = path.join(dir, "bad-descriptor.json");
  fs.writeFileSync(badFile, JSON.stringify({ id: "tanpa-pola" }));
  let threw = false;
  try {
    loop.readDescriptor(badFile);
  } catch {
    threw = true;
  }
  check("descriptor tanpa detect_regex ditolak", threw === true);
  check(
    "exampleDescriptor punya negative_samples",
    Array.isArray(HarnessLoop.exampleDescriptor().negative_samples),
  );
})();

// ── 6. GuardProposer: whitelist task + validasi deterministik ──────────────
(function proposerContract() {
  console.log(
    "\n🚀 GuardProposer — whitelist task (PAGAR 1) + validasi descriptor...",
  );
  const liSrc = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "core", "LocalIntelligence.js"),
    "utf8",
  );
  const allowed =
    /const ALLOWED_TASKS = Object\.freeze\(\[([\s\S]*?)\]\);/.exec(liSrc);
  const builder =
    /const BUILDER_TASKS = Object\.freeze\(\[([\s\S]*?)\]\);/.exec(liSrc);
  check(
    "propose_guard_rule ada di whitelist task",
    !!allowed && /"propose_guard_rule"/.test(allowed[1] || ""),
  );
  check(
    "propose_guard_rule BUKAN builder task (tier reviewer)",
    !!builder && !/propose_guard_rule/.test(builder[1] || ""),
  );
  const schema = /guardRule:\s*\{[\s\S]*?required:\s*\[([^\]]*)\]/.exec(liSrc);
  check(
    "preset schema guardRule required = inti semantik saja",
    !!schema &&
      ["id", "detect_regex", "positive_samples", "negative_samples"].every(
        (k) => (schema[1] || "").includes(`"${k}"`),
      ),
    schema && schema[1],
  );

  const good = {
    id: "needle-import",
    detect_regex: "line\\d+ missing import",
    fix_regex: "// line\\d+ missing import",
    fix_replacement: "use B;",
    positive_samples: ["// line7 missing import"],
    negative_samples: ["use B;"],
  };
  const ok = GuardProposer.validateDescriptor(good, ["model-fillable-lock"]);
  check(
    "descriptor jujur lolos validasi",
    ok.ok === true && ok.normalizedId === "needle-import",
    ok.errors.join("; "),
  );
  check(
    "normalizeId -> kebab-case",
    GuardProposer.normalizeId("Needle Import!!") === "needle-import",
  );
  check(
    "id rangkap dengan manifest ditolak",
    GuardProposer.validateDescriptor({ ...good, id: "model-fillable-lock" }, [
      "model-fillable-lock",
    ]).errors.some((e) => /sudah ada di manifest/.test(e)),
  );
  check(
    "detect_regex tak ter-compile ditolak",
    GuardProposer.validateDescriptor(
      { ...good, detect_regex: "([" },
      [],
    ).errors.some((e) => /compile/.test(e)),
  );
  check(
    "positive_sample tak benar-benar match ditolak",
    GuardProposer.validateDescriptor(
      { ...good, positive_samples: ["tidak relevan"] },
      [],
    ).errors.some((e) => /positive_sample tidak match/.test(e)),
  );
  check(
    "negative_sample ikut tertangkap ditolak",
    GuardProposer.validateDescriptor(
      { ...good, negative_samples: ["// line9 missing import"] },
      [],
    ).errors.some((e) => /negative_sample ikut tertangkap/.test(e)),
  );
  check(
    "negative_samples kosong ditolak",
    GuardProposer.validateDescriptor(
      { ...good, negative_samples: [] },
      [],
    ).errors.some((e) => /negative_samples kosong/.test(e)),
  );
})();

// ── 7. GuardProposer: prompt budget-aware ───────────────────────────────────
(function proposerBudget() {
  console.log("\n🚀 GuardProposer — prompt dipangkas sebelum dikirim...");
  const p = new GuardProposer({ log: () => {} });
  const cluster = {
    fingerprint: "fp-big",
    guard: "model-fillable-lock",
    pipeline: "model-generation",
    project: "demo-app",
    hits: 9,
    samples: Array.from({ length: 5 }, (_, i) => ({
      before: `${"B".repeat(4000)}\nline${i} missing import\n`,
      after: `${"A".repeat(4000)}\nuse B;\n`,
      hits: i + 1,
    })),
  };
  const prompt = p.buildPrompt(cluster, {});
  check(
    "prompt cluster gemuk <= budget",
    prompt.length <= p.budget,
    `${prompt.length} vs ${p.budget}`,
  );
  check(
    "prompt tetap memuat cluster + kontrak + roster",
    prompt.includes("DEFECT CLUSTER") &&
      prompt.includes("GUARD CONTRACT") &&
      prompt.includes("EXISTING GUARD IDS"),
  );
  check(
    "prompt memuat pasangan before/after nyata",
    prompt.includes("BEFORE (rusak)") &&
      prompt.includes("AFTER (sudah diperbaiki)"),
  );
  const plan = p.plan({ k: 3, clusters: [cluster, cluster, cluster] });
  check(
    "plan() deterministik: 3 cluster, semuanya dalam budget",
    plan.length === 3 && plan.every((x) => x.withinBudget === true),
    JSON.stringify(plan.map((x) => x.promptChars)),
  );
})();

// ── 8. CounterfactualProbe: idempotensi lewat residual fix ─────────────────
(function probeIdempotency() {
  console.log("\n🚀 CounterfactualProbe — residual fix (idempotensi)...");
  const records = [
    {
      before: "<?php\nclass A {\n  // line7 missing import\n}\n",
      after: "<?php\nclass A {\n  use B;\n}\n",
      fingerprint: "f1",
    },
  ];
  const goodFix = {
    id: "fix-bagus",
    detect_regex: "line\\d+ missing import",
    fix_regex: "// line\\d+ missing import",
    fix_replacement: "use B;",
    positive_samples: ["// line7 missing import"],
    negative_samples: ["use B;"],
  };
  const g = probe(goodFix, records, []);
  check(
    "fix menghapus pola -> residual 0 & verdict tetap suggest",
    g.hasFix === true && g.residual === 0 && g.verdict === "suggest",
    JSON.stringify({ hasFix: g.hasFix, r: g.residual, v: g.verdict }),
  );

  const lazyFix = {
    ...goodFix,
    id: "fix-setengah",
    fix_regex: "class",
    fix_replacement: "final class",
  };
  const l = probe(lazyFix, records, []);
  check(
    "fix tak menghapus pola -> reject (tidak idempoten)",
    l.residual === 1 && l.verdict === "reject",
    JSON.stringify({ r: l.residual, v: l.verdict }),
  );

  check(
    "applyFix detector murni (tanpa fix) -> null",
    applyFix({ detect_regex: "x" }, "x") === null,
  );
  check(
    "applyFix menerapkan replacement",
    applyFix(goodFix, "// line7 missing import") === "use B;",
  );
  check(
    "compileDescriptor tersedia utk sumber rusak",
    compileDescriptor({ detect_regex: "([" }) === null,
  );
})();

// ── 9. HarnessComposer: render guard + sisip manifest ──────────────────────
const NEEDLE = {
  id: "needle-import",
  domain: "php",
  file: "generated/needle-import.js",
  pipeline: "model-generation",
  description: "Tangkap komentar 'missing import' yang tertinggal.",
  detect_regex: "line\\d+ missing import",
  fix_regex: "// line\\d+ missing import",
  fix_replacement: "use B;",
  rationale:
    "cluster kontras model-fillable-lock: komentar placeholder tak pernah hilang",
  positive_samples: ["<?php\nclass A {\n  // line7 missing import\n}\n"],
  negative_samples: ["<?php\nclass A {\n  use B;\n}\n"],
};

(function composerRender() {
  console.log(
    "\n🚀 HarnessComposer — render guard lolos kontrak + manifest...",
  );
  const root = mkTmp("render");

  // Guard hasil render harus BISA dijalankan dan menaiki kontrak GuardRunner.
  const guardFile = path.join(root, "needle-import.js");
  fs.writeFileSync(
    guardFile,
    renderGuardModule(NEEDLE, { evidenceRef: "probe:deadbeef:cov=1" }),
  );
  const loaded = Object.values(require(guardFile))[0];
  check(
    "guard render punya bentuk { id, run() }",
    !!loaded &&
      loaded.id === "needle-import" &&
      typeof loaded.run === "function",
  );
  const ctx = { code: NEEDLE.positive_samples[0] };
  const first = loaded.run(ctx, {});
  check(
    "detect + fix: changed true dan pola hilang",
    first.changed === true &&
      !new RegExp(NEEDLE.detect_regex, "m").test(ctx.code),
    ctx.code,
  );
  const second = loaded.run(ctx, {});
  check(
    "idempoten: panggilan kedua = no-op",
    second.changed === false && second.notes.length === 0,
    JSON.stringify(second.notes),
  );
  const negCtx = { code: NEEDLE.negative_samples[0] };
  check(
    "negative sample tak disentuh",
    loaded.run(negCtx, {}).changed === false &&
      negCtx.code === NEEDLE.negative_samples[0],
  );

  // Detector murni (tanpa fix) tidak boleh pernah mengaku memperbaiki.
  const detOnly = { ...NEEDLE, id: "det-only" };
  delete detOnly.fix_regex;
  delete detOnly.fix_replacement;
  const detFile = path.join(root, "det-only.js");
  fs.writeFileSync(detFile, renderGuardModule(detOnly, {}));
  const detCtx = { code: NEEDLE.positive_samples[0] };
  const det = Object.values(require(detFile))[0].run(detCtx, {});
  check(
    "detector murni: melapor tapi changed false",
    det.changed === false &&
      det.notes.length > 0 &&
      detCtx.code === NEEDLE.positive_samples[0],
    JSON.stringify(det),
  );

  // Sumber regex dengan backslash tidak boleh butuh escaping ganda (jebakan lama).
  const bs = {
    id: "backslash-safe",
    detect_regex: "\\d+\\s+%",
    fix_regex: "\\s+%",
    fix_replacement: "",
    positive_samples: ["selesai 50 %"],
    negative_samples: ["selesai 50%"],
  };
  const bsFile = path.join(root, "backslash-safe.js");
  fs.writeFileSync(bsFile, renderGuardModule(bs, {}));
  const bsCtx = { code: "selesai 50 %" };
  Object.values(require(bsFile))[0].run(bsCtx, {});
  check(
    "backslash pada regex utuh tanpa escaping ganda",
    bsCtx.code === "selesai 50",
    bsCtx.code,
  );

  // Manifest: sisip entri tetap JSON valid; format tak dikenal -> ditolak.
  const manDir = path.join(root, "agent", "core", "guards");
  fs.mkdirSync(manDir, { recursive: true });
  const manFile = path.join(manDir, "guard-manifest.json");
  fs.writeFileSync(
    manFile,
    JSON.stringify(
      {
        guards: [
          {
            id: "a",
            domain: "php",
            file: "php.js",
            pipeline: "P",
            kind: "guard",
            enabled: true,
            description: "d",
          },
        ],
      },
      null,
      2,
    ),
  );
  insertManifestEntry(manFile, {
    id: "needle-import",
    domain: "php",
    file: "generated/needle-import.js",
    pipeline: "model-generation",
    kind: "guard",
    enabled: true,
    description: NEEDLE.description,
  });
  const parsed = JSON.parse(fs.readFileSync(manFile, "utf8"));
  check(
    "insertManifestEntry: entri bertambah & manifest tetap valid JSON",
    parsed.guards.length === 2 && parsed.guards[1].id === "needle-import",
  );
  const brokenFile = path.join(root, "manifest-rusak.json");
  fs.writeFileSync(brokenFile, '{"guards":[{"id":"a"}');
  let manThrew = false;
  const beforeBroken = fs.readFileSync(brokenFile, "utf8");
  try {
    insertManifestEntry(brokenFile, { id: "b" });
  } catch {
    manThrew = true;
  }
  check(
    "manifest format tak dikenal -> ditolak sebelum menulis",
    manThrew === true && fs.readFileSync(brokenFile, "utf8") === beforeBroken,
  );
})();

// ── 10. Compose + adopt (human-gated) ──────────────────────────────────────
(function composeAdopt() {
  console.log(
    "\n🚀 HarnessComposer — compose candidate + adopt human-gated...",
  );
  const root = mkTmp("adopt");
  const suggest = {
    verdict: "suggest",
    coverage: 3,
    falsePositive: 0,
    redundancy: 0,
    residual: 0,
    hasFix: true,
    netValue: 3,
    reasons: [],
  };
  const recAccepted = {
    ts: "2026-11-05T00:00:00.000Z",
    kind: "propose",
    clusterFingerprint: "fp-a",
    outcome: "accepted",
    candidate: NEEDLE,
    scorecard: suggest,
  };
  const recDup = {
    ts: "2026-11-05T00:00:01.000Z",
    kind: "propose",
    clusterFingerprint: "fp-old",
    outcome: "accepted",
    candidate: { ...NEEDLE, id: "model-fillable-lock" },
    scorecard: suggest,
  };
  const recOlder = {
    ts: "2026-11-01T00:00:00.000Z",
    kind: "propose",
    clusterFingerprint: "fp-a",
    outcome: "rejected",
    candidate: NEEDLE,
    scorecard: { ...suggest, verdict: "reject", netValue: -2 },
  };
  const composer = new HarnessComposer({
    rootPath: root,
    log: () => {},
    readProposals: () => [recOlder, recAccepted, recDup],
  });

  const out = composer.compose({ k: 2 });
  check(
    "compose: record terbaru per cluster yang dipakai (yang lama diabaikan)",
    out.doc.candidates.length === 2 &&
      out.doc.candidates[0].id === "needle-import" &&
      out.doc.rejected.length === 0,
    JSON.stringify({
      cand: out.doc.candidates.map((c) => c.id),
      rej: out.doc.rejected.map((r) => r.id),
    }),
  );
  check(
    "compose: kandidat SELALU status candidate (bukan verified)",
    out.doc.candidates[0].status === "candidate",
  );
  check(
    "compose: dokumen proposal tertulis + bukti evidenceRef",
    !!out.docPath &&
      fs.existsSync(out.docPath) &&
      /probe:/.test(out.doc.candidates[0].evidenceRef || ""),
  );
  const lessonPath = path.join(
    root,
    "memory",
    "operational",
    "harness-lessons",
    "needle-import.md",
  );
  check(
    "lesson di-cap candidate oleh ExperienceRecorder",
    fs.existsSync(lessonPath) &&
      /reasoning-status:\s*candidate/.test(fs.readFileSync(lessonPath, "utf8")),
  );
  check(
    "stub staging ter-render",
    fs.existsSync(
      path.join(
        root,
        "memory",
        "operational",
        "guard-staging",
        "needle-import.js",
      ),
    ),
  );

  const snapshot = listFiles(root).length;
  const dry = composer.adopt("needle-import", {});
  check(
    "adopt default = DRY-RUN: tidak ada mutation sama sekali",
    dry.dryRun === true && listFiles(root).length === snapshot,
    `${snapshot} -> ${listFiles(root).length}`,
  );
  check(
    "DRY-RUN tidak menaikkan lesson ke verified",
    /reasoning-status:\s*candidate/.test(fs.readFileSync(lessonPath, "utf8")),
  );
  check(
    "checklist dry-run menyebut bump roster TDD sbg langkah manual",
    (dry.checklist || []).some((c) => /GuardRegistry\.test\.js/.test(c)),
  );

  const dup = composer.adopt("model-fillable-lock", { apply: true });
  check(
    "id yang sudah ada di manifest -> blocker, tak menulis",
    dup.ok === false &&
      (dup.blockers || []).some((b) => /sudah terdaftar/.test(b)) &&
      listFiles(root).length === snapshot,
    JSON.stringify(dup.blockers),
  );

  const detOnlyRec = {
    ts: "2026-11-06T00:00:00.000Z",
    kind: "propose",
    clusterFingerprint: "fp-det",
    outcome: "accepted",
    candidate: (() => {
      const d = { ...NEEDLE, id: "hanya-detektor" };
      delete d.fix_regex;
      return d;
    })(),
    scorecard: { ...suggest, hasFix: false },
  };
  const det = new HarnessComposer({
    rootPath: root,
    log: () => {},
    readProposals: () => [detOnlyRec],
  }).adopt("hanya-detektor", { apply: true });
  check(
    "kandidat tanpa fix_regex belum layak adopsi",
    det.ok === false &&
      (det.blockers || []).some((b) => /fix_regex/.test(b)) &&
      listFiles(root).length === snapshot,
    JSON.stringify(det.blockers),
  );

  const notIdempotent = {
    ts: "2026-11-06T00:00:01.000Z",
    kind: "propose",
    clusterFingerprint: "fp-res",
    outcome: "accepted",
    candidate: NEEDLE,
    scorecard: { ...suggest, residual: 2 },
  };
  const res = new HarnessComposer({
    rootPath: root,
    log: () => {},
    readProposals: () => [notIdempotent],
  }).adopt("needle-import", { apply: true });
  check(
    "skor residual > 0 ditolak adopsi (guard menyala terus)",
    res.ok === false &&
      (res.blockers || []).some((b) => /idempoten/.test(b)) &&
      listFiles(root).length === snapshot,
    JSON.stringify(res.blockers),
  );

  // APPLY nyata — semuanya di tmp root, manifest tmp disiapkan lebih dulu.
  const manDir = path.join(root, "agent", "core", "guards");
  fs.mkdirSync(manDir, { recursive: true });
  fs.writeFileSync(
    path.join(manDir, "guard-manifest.json"),
    JSON.stringify({ guards: [] }, null, 2),
  );
  const applied = composer.adopt("needle-import", { apply: true });
  check(
    "adopt --apply menulis guard + manifest + test scaffold + lesson",
    applied.ok === true &&
      applied.written.length === 4 &&
      fs.existsSync(path.join(manDir, "generated", "needle-import.js")) &&
      fs.existsSync(
        path.join(root, "tests", "TDD", "needle-import.generated.test.js"),
      ),
    JSON.stringify(applied.written || applied.blockers),
  );
  check(
    "lesson ter-promote candidate -> verified dengan evidenceRef Probe",
    applied.lessonPromoted === true &&
      /reasoning-status:\s*verified/.test(
        fs.readFileSync(lessonPath, "utf8"),
      ) &&
      /probe:/.test(applied.evidenceRef || ""),
    JSON.stringify({
      lessonPromoted: applied.lessonPromoted,
      evidenceRef: applied.evidenceRef,
      lesson: fs.readFileSync(lessonPath, "utf8").slice(0, 200),
    }),
  );
  const scaffold = fs.readFileSync(
    path.join(root, "tests", "TDD", "needle-import.generated.test.js"),
    "utf8",
  );
  check(
    "scaffold test punya check() + exit(1) (runner menemukan *.test.js)",
    /function check\(/.test(scaffold) && /process\.exit\(1\)/.test(scaffold),
  );
  check(
    "manifest tmp setelah apply memuat entri baru",
    JSON.parse(
      fs.readFileSync(path.join(manDir, "guard-manifest.json"), "utf8"),
    ).guards.some((g) => g.id === "needle-import"),
  );
  check(
    "kandidat tak ada di proposals -> ok false, bukan crash",
    composer.adopt("tidak-ada", {}).ok === false,
  );
})();

// ── 11. Gerbang opt-in LLM (regresi nol panggilan) ─────────────────────
async function optInGate() {
  console.log(
    "\n🚀 HarnessLoop — gerbang NEXUS_HARNESS_LLM + proposeCluster...",
  );
  const dir = mkTmp("gate");
  writePairs(dir, [
    PAIR(),
    PAIR({
      ts: "2026-11-02T00:00:00.000Z",
      before: "<?php\nclass A {\n  // line9 missing import\n}\n",
    }),
  ]);
  const loop = new HarnessLoop({ telemetryDir: dir, log: () => {} });
  let calls = 0;
  const counting = {
    generate: async () => {
      calls++;
      return null; // model netral: circuit breaker OPEN / VRAM / timeout
    },
  };
  const saved = process.env.NEXUS_HARNESS_LLM;
  delete process.env.NEXUS_HARNESS_LLM;
  const off = await loop.propose({ k: 1, llm: counting });
  check(
    "gate OFF -> dry-run, NOL panggilan LLM",
    off.gated === false && calls === 0 && off.plan.length === 1,
    JSON.stringify({ gated: off.gated, calls, plan: off.plan.length }),
  );
  check(
    "gate OFF tidak menulis proposals.jsonl",
    loop.readProposals().length === 0,
  );

  process.env.NEXUS_HARNESS_LLM = "1";
  try {
    const on = await loop.propose({ k: 1, llm: counting });
    const rows = loop.readProposals();
    check(
      "gate ON -> 1 panggilan model + record tersimpan",
      on.gated === true && calls === 1 && rows.length === 1,
      JSON.stringify({ calls, rows: rows.length }),
    );
    check(
      "model netral -> outcome skipped (loop tetap jalan)",
      rows[0] && rows[0].outcome === "skipped",
    );
    check(
      "record proposal membawa harnessDigest + promptDigest",
      rows[0] &&
        typeof rows[0].harnessDigest === "string" &&
        rows[0].harnessDigest.length === 8 &&
        typeof rows[0].promptDigest === "string",
      JSON.stringify({ h: rows[0] && rows[0].harnessDigest }),
    );
  } finally {
    if (saved === undefined) delete process.env.NEXUS_HARNESS_LLM;
    else process.env.NEXUS_HARNESS_LLM = saved;
  }

  // proposeCluster langsung dengan stub LLM: bentuk output valid -> accepted.
  const cluster = {
    fingerprint: "fp1",
    guard: "model-fillable-lock",
    pipeline: "model-generation",
    project: "demo-app",
    hits: 2,
    samples: [{ before: PAIR().before, after: PAIR().after, hits: 2 }],
  };
  const p = new GuardProposer({ log: () => {} });
  let seenTask = null;
  p.llm = {
    generate: async (prompt, task) => {
      seenTask = task;
      return JSON.stringify({
        id: "needle-import",
        detect_regex: "line\\d+ missing import",
        fix_regex: "// line\\d+ missing import",
        fix_replacement: "use B;",
        positive_samples: ["// line7 missing import"],
        negative_samples: ["use B;"],
      });
    },
  };
  const rec = await p.proposeCluster(cluster, {
    records: [
      { before: PAIR().before, after: PAIR().after, fingerprint: "fp1" },
    ],
    existingGuards: [],
  });
  check(
    "task yang dikirim = propose_guard_rule",
    seenTask === "propose_guard_rule",
    String(seenTask),
  );
  check(
    "kandidat jujur -> accepted + scorecard suggest",
    rec.outcome === "accepted" && rec.scorecard.verdict === "suggest",
    JSON.stringify({
      o: rec.outcome,
      v: rec.scorecard && rec.scorecard.verdict,
    }),
  );

  p.llm = { generate: async () => "bukan json" };
  const recBad = await p.proposeCluster(cluster, { records: [] });
  check(
    "output non-JSON -> rejected, loop tidak crash",
    recBad.outcome === "rejected",
    recBad.reason,
  );

  p.llm = { generate: async () => null };
  const recNull = await p.proposeCluster(cluster, { records: [] });
  check(
    "model netral (null) -> skipped, bukan exception",
    recNull.outcome === "skipped",
    recNull.reason,
  );

  // 🔧 FIX#39 — output terpotong/invalid DIABADIKAN ke record (dataset guard-forge).
  check(
    "FIX#39 rejected-parse membawa rawSnippet isi output mentah",
    typeof recBad.rawSnippet === "string" &&
      recBad.rawSnippet.includes("bukan json"),
    String(recBad.rawSnippet),
  );
  check(
    "FIX#39 skipped tanpa leftover -> TIDAK ada rawSnippet (kompatibel lama)",
    recNull.rawSnippet === undefined,
  );
  p.llm = {
    generate: async () => null,
    _lastInvalidJson: '{"id": "terpotong',
  };
  const recLeft = await p.proposeCluster(cluster, { records: [] });
  check(
    "FIX#39 skipped + leftover -> rawSnippet terclip",
    recLeft.outcome === "skipped" &&
      typeof recLeft.rawSnippet === "string" &&
      recLeft.rawSnippet.includes("terpotong") &&
      recLeft.rawSnippet.length <= 640,
    String(recLeft.rawSnippet),
  );

  // Regresi sisi producer: LocalIntelligence.validateOutput menyimpan lalu
  // menolkan _lastInvalidJson (sinergis dgn klip konsumen di atas).
  const LI = require("../../agent/core/LocalIntelligence");
  const badOut = LI.validateOutput('{"id": "x", ', "propose_guard_rule", {
    expectJson: true,
  });
  check(
    "FIX#39 validateOutput invalid -> null + _lastInvalidJson terisi (pasca-trim)",
    badOut === null && LI._lastInvalidJson === '{"id": "x",',
  );
  const goodOut = LI.validateOutput('{"id": "x"}', "propose_guard_rule", {
    expectJson: true,
  });
  check(
    "FIX#39 validateOutput valid -> text + _lastInvalidJson dinolkan",
    goodOut === '{"id": "x"}' && LI._lastInvalidJson === null,
  );
}

// ── 12. FIX#40 — anti tabrakan id: codes validator + rename deterministik ──
async function fix40Gate() {
  console.log(
    "\n🚀 HarnessLoop — FIX#40 id-collision (codes + rename + prompt)...",
  );
  const { validateDescriptor } = GuardProposer;
  const existing = ["model-fillable-lock"];
  const clean = {
    id: "model-fillable-lock",
    detect_regex: "line\\d+ missing import",
    positive_samples: ["line42 missing import"],
    negative_samples: ["use B;"],
  };
  const v1 = validateDescriptor(clean, existing);
  check(
    "FIX#40 tabrakan tunggal -> codes=[id-collision] (bukan parse string)",
    v1.ok === false && v1.codes.length === 1 && v1.codes[0] === "id-collision",
    JSON.stringify(v1.codes),
  );
  const v2 = validateDescriptor(
    { ...clean, positive_samples: ["tidak relevan"] },
    existing,
  );
  check(
    "FIX#40 tabrakan + sample cacat -> codes >1 (rename TIDAK boleh disalahpakai)",
    !v2.ok && v2.codes.length > 1 && v2.codes.includes("positive-unmatched"),
    JSON.stringify(v2.codes),
  );

  // proposeCluster dgn id hasil-tiru-menabrak tapi konten jujur -> rename,
  // kandidat tetap dinilai Probe (bukan langsung rejected).
  const cluster = {
    fingerprint: "ab12cd34",
    guard: "model-fillable-lock",
    pipeline: "model-generation",
    hits: 5,
    project: "demo-app",
    samples: [],
  };
  const p = new GuardProposer({ log: () => {} });
  p.llm = { generate: async () => JSON.stringify(clean) };
  const rec = await p.proposeCluster(cluster, {
    records: [
      { before: PAIR().before, after: PAIR().after, fingerprint: "ab12cd34" },
    ],
    existingGuards: [],
  });
  check(
    "FIX#40 rename deterministik -h<fp6> terjadi + tercatat idRenamedFrom",
    rec.idRenamedFrom === "model-fillable-lock" &&
      rec.candidate &&
      rec.candidate.id === "model-fillable-lock-hab12cd",
    JSON.stringify({
      o: rec.outcome,
      id: rec.candidate && rec.candidate.id,
      r: rec.reason,
    }),
  );
  check(
    "FIX#40 kandidat jujur pasca-rename tidak rejected",
    rec.outcome !== "rejected",
    String(rec.reason || rec.outcome),
  );

  const pr = p.buildPrompt(cluster);
  check(
    "FIX#40 prompt melarang meniru id roster/cluster (brand-new)",
    /brand-new/.test(pr) && /do NOT copy/.test(pr),
  );
}

const ALL_ASYNC = [optInGate(), fix40Gate()];
Promise.all(ALL_ASYNC)
  .then(() => {
    if (failures > 0) {
      console.error(`\n❌ HarnessLoop fixtures: ${failures} failure(s)`);
      process.exit(1);
    }
    console.log(
      "\n✅ HarnessLoop fixtures: all checks passed (evidence + probe + manifest + runner + loop + propose + compose + adopt + gate)",
    );
  })
  .catch((err) => {
    console.error(`\n❌ HarnessLoop fixtures crash: ${err && err.stack}`);
    process.exit(1);
  });
