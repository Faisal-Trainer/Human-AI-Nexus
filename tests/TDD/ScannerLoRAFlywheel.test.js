/**
 * 🧪 TDD Fixtures: TAHAP 3 — flywheel LoRA per-scanner.
 *
 * Menjaga tiga kontrak deterministik (semua OFFLINE, tanpa Python/model):
 *   1. ScannerLLMRunner memancarkan pasangan latihan 'konten→temuan lolos'
 *      (hanya GENERATE run; HIT dan run nol-lolos tidak menulis; mati via env).
 *   2. ScannerDatasetExtractor menggabungkan pairs + resolved-gap dengan
 *      provenance `source` + dedup stabil (idempoten).
 *   3. ModelTrainer punya SATU planner penamaan per-scanner (resolveScanTrainPlan)
 *      + provenance `generated_code` di DatasetExtractor umum + registrasi CLI.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const ScannerLLMRunner = require("../../agent/core/phases/ScannerLLMRunner");
const ScannerDatasetExtractor = require("../../agent/tools/ScannerDatasetExtractor");
const ModelTrainer = require("../../agent/core/ModelTrainer");

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

const DOC = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><h1>Satu</h1></body></html>`;
const contentsOf = (map) => new Map(Object.entries(map));

function stubLLM(response) {
  const state = { calls: 0 };
  return {
    state,
    checkAvailability: async () => true,
    async generate() {
      state.calls++;
      return JSON.stringify(response);
    },
    disposeSharedContext: async () => {},
  };
}

const mkRunner = (llm, tmp) =>
  new ScannerLLMRunner(
    { log: () => {}, rootPath: tmp },
    { llm, repoRoot: tmp },
  );

const readJsonl = (file) =>
  fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l))
    : [];

const GOOD = {
  findings: [
    {
      kind: "missing-title",
      severity: "WARNING",
      file: "pages/home.html",
      message: "Dokumen head tanpa title",
    },
  ],
};

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-flywheel-"));

  // ── 1. Runner memancarkan pasangan latihan (hanya GENERATE + lolos) ──
  console.log("\n— 1. capture pasangan di ScannerLLMRunner —");
  const pairsFile = path.join(
    tmp,
    "memory",
    "datasets",
    "scanners",
    "seo-analyzer.jsonl",
  );
  const llmA = stubLLM(GOOD);
  const runnerA = mkRunner(llmA, tmp);
  const cA = contentsOf({ "pages/home.html": DOC });
  await runnerA.enhance("seo-analyzer", "seo", cA);
  const p1 = readJsonl(pairsFile);
  check(
    "generate lolos → 1 pasangan berlabel source=scanner-llm",
    p1.length === 1 && p1[0].source === "scanner-llm",
    JSON.stringify(p1.map((r) => r && r.source)),
  );
  check(
    "pasangan: instruction memuat rules+prompt, output = findings lolos, key = contentHash",
    p1[0] &&
      p1[0].instruction.includes("Aturan pemeriksaan (rulebook seo):") &&
      p1[0].instruction.includes("[SCANNER=seo-analyzer]") &&
      JSON.parse(p1[0].output).findings.length === 1 &&
      p1[0].task_type === "review_code_quality" &&
      /^[0-9a-f]{32}$/.test(p1[0].key) &&
      p1[0].scannerId === "seo-analyzer" &&
      !!p1[0].rulesHash,
  );
  await runnerA.enhance("seo-analyzer", "seo", cA); // konten sama → cache HIT
  check(
    "cache HIT tidak menduplikasi pasangan",
    readJsonl(pairsFile).length === 1 && llmA.state.calls === 1,
  );

  // Run dengan SATU-SATUNYA temuan ditolak gerbang → passed=0 → tanpa pasangan.
  const llmB = stubLLM({
    findings: [
      {
        kind: "missing-title",
        severity: "WARNING",
        file: "hantu.html",
        message: "halusinasi",
      },
    ],
  });
  const DOC_B = DOC.replace("</head>", "<!--fw-b--></head>");
  await mkRunner(llmB, tmp).enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC_B }),
  );
  check(
    "run nol-lolos (semua ditolak) → tidak ada pasangan baru",
    readJsonl(pairsFile).length === 1,
  );

  // Switch mati → tidak menulis pasangan walau generate lolos.
  process.env.NEXUS_LLM_TRAIN_PAIRS = "0";
  const DOC_C = DOC.replace("</head>", "<!--fw-c--></head>");
  await mkRunner(stubLLM(GOOD), tmp).enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC_C }),
  );
  delete process.env.NEXUS_LLM_TRAIN_PAIRS;
  check(
    "NEXUS_LLM_TRAIN_PAIRS=0 → flywheel capture dimatikan",
    readJsonl(pairsFile).length === 1,
  );

  // ── 2. ScannerDatasetExtractor: gabung + provenance + idempoten ──
  console.log("\n— 2. ScannerDatasetExtractor —");
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-sde-"));
  fs.mkdirSync(path.join(root2, "memory", "datasets", "scanners"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(root2, "memory", "operational", "gaps", "seo"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(root2, "memory", "datasets", "scanners", "seo-analyzer.jsonl"),
    JSON.stringify({
      instruction: "i1",
      output: "o1",
      task_type: "review_code_quality",
      source: "scanner-llm",
      key: "k-llm-1",
    }) + "\n",
  );
  fs.writeFileSync(
    path.join(root2, "memory", "operational", "gaps", "seo", "resolved.jsonl"),
    JSON.stringify({
      at: "2026-10-27T00:00:00.000Z",
      project: "demo",
      topic: "pages/home.html",
      kind: "missing-title",
      resolvedBy: "title ditambahkan",
    }) + "\n",
  );
  const sde = new ScannerDatasetExtractor(root2);
  const r2a = await sde.extract("seo-analyzer");
  check(
    "dataset gabungan: 2 record, provenance scanner-llm + resolved-gap",
    r2a.records === 2 &&
      r2a.bySource["scanner-llm"] === 1 &&
      r2a.bySource["resolved-gap"] === 1,
    JSON.stringify(r2a),
  );
  const recs2 = readJsonl(r2a.datasetPath);
  check(
    "resolved-gap → pasangan 'temuan→perbaikan terverifikasi' + key stabil",
    recs2.some(
      (r) =>
        r.source === "resolved-gap" &&
        r.instruction.includes('Temuan "missing-title"') &&
        r.instruction.includes("TERPERBAIKI") &&
        r.output === "title ditambahkan" &&
        r.key ===
          "rg|demo|pages/home.html|missing-title|2026-10-27T00:00:00.000Z",
    ),
  );
  check(
    "semua record membawa scannerId (satu file = satu adapter)",
    recs2.every((r) => r.scannerId === "seo-analyzer"),
  );
  const r2b = await sde.extract("seo-analyzer");
  check(
    "ekstraksi ulang idempoten (tetap 2 record)",
    r2b.records === 2,
    JSON.stringify(r2b),
  );
  const unknownThrew = await sde
    .extract("blueprint-scanner")
    .then(() => false)
    .catch(() => true);
  check("scanner tak dikenal → melempar", unknownThrew);
  check(
    "roster extractor = 6 scanner LLM",
    ScannerDatasetExtractor.SCANNER_IDS.length === 6 &&
      !ScannerDatasetExtractor.SCANNER_IDS.includes("blueprint-scanner"),
    JSON.stringify(ScannerDatasetExtractor.SCANNER_IDS),
  );

  // ── 3. ModelTrainer: planner per-scanner (pure) + wiring train() ──
  console.log("\n— 3. ModelTrainer scan-train plan —");
  const trainer = new ModelTrainer(tmp);
  const plan = trainer.resolveScanTrainPlan({
    scannerId: "seo-analyzer",
    rank: 8,
    epochs: 2,
  });
  check(
    "plan: dataset/adapter/output bernama per-scanner",
    plan.datasetPath ===
      path.join(tmp, "memory", "datasets", "scanner-seo-analyzer.jsonl") &&
      plan.adapterPath ===
        path.join(tmp, "models", "adapters", "nexus-seo-analyzer-lora-r8-e2") &&
      plan.outputName === "nexus-seo-analyzer.gguf" &&
      plan.rank === 8 &&
      plan.epochs === 2,
    JSON.stringify(plan),
  );
  check(
    "plan menolak scanner di luar roster / tanpa scannerId",
    (() => {
      try {
        trainer.resolveScanTrainPlan({ scannerId: "blueprint-scanner" });
        return false;
      } catch {
        return true;
      }
    })() &&
      (() => {
        try {
          trainer.resolveScanTrainPlan({});
          return false;
        } catch {
          return true;
        }
      })(),
  );
  const mtSrc = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "core", "ModelTrainer.js"),
    "utf8",
  );
  check(
    "train() memakai jalur dataset per-scanner saat scannerId ada",
    mtSrc.includes("extractScannerDataset(scannerId)") &&
      mtSrc.includes("nexus-${scannerId}-lora") &&
      mtSrc.includes("nexus-${scannerId}.gguf"),
  );

  // ── 4. Provenance DatasetExtractor umum + registrasi CLI ──
  console.log("\n— 4. provenance & CLI —");
  const root4 = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-de-"));
  fs.mkdirSync(path.join(root4, "memory", "cache", "generated_code"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(root4, "memory", "cache", "generated_code", "x.json"),
    JSON.stringify({ prompt: "P", output: "O", taskType: "write_code" }),
  );
  const DatasetExtractor = require("../../agent/tools/DatasetExtractor");
  await new DatasetExtractor(root4).extract();
  const deRecs = readJsonl(
    path.join(root4, "memory", "datasets", "nexus-sft-dataset.jsonl"),
  );
  check(
    "DatasetExtractor umum menulis source=generated_code",
    deRecs.length === 1 && deRecs[0].source === "generated_code",
    JSON.stringify(deRecs),
  );
  const mainSrc = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "main.js"),
    "utf8",
  );
  check(
    'CLI: case "scan-dataset" + "scan-train" + help terdaftar',
    mainSrc.includes('case "scan-dataset"') &&
      mainSrc.includes('case "scan-train"') &&
      mainSrc.includes("nexus scan-train --scanner") &&
      mainSrc.includes("nexus scan-dataset --scanner"),
  );
  const runnerSrc = fs.readFileSync(
    path.join(
      __dirname,
      "..",
      "..",
      "agent",
      "core",
      "phases",
      "ScannerLLMRunner.js",
    ),
    "utf8",
  );
  const appendAt = runnerSrc.indexOf("_appendTrainPair");
  const writeJsonAt = runnerSrc.indexOf("await fs.writeJson(");
  check(
    "capture pasangan terjadi SETELAH tulis cache (karantina tak pernah jadi sampel)",
    appendAt > 0 &&
      writeJsonAt > 0 &&
      runnerSrc.includes("NEXUS_LLM_TRAIN_PAIRS"),
    JSON.stringify({ appendAt, writeJsonAt }),
  );
  check(
    "module.exports TRAIN_REL tersedia",
    typeof ScannerLLMRunner.TRAIN_REL === "string" &&
      ScannerLLMRunner.TRAIN_REL.includes("datasets"),
  );

  // ── 5. Sumber C: guard-nalar ter-filter per domain-scanner ──
  console.log("\n— 5. ScannerDatasetExtractor sumber C (guard-nalar) —");
  const root5 = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-guardnalar-"));
  fs.mkdirSync(path.join(root5, "logs", "guard-telemetry"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(root5, "logs", "guard-telemetry", "pairs.jsonl"),
    [
      // Domain seo → pemetaan ke seo-analyzer, ada nalar → IKUT.
      JSON.stringify({
        source: "guard-nalar",
        domain: "seo",
        guard: "seo-title",
        tag: "ON",
        nalar: "Guard title menjaga head dokumen.",
        rule: "Setiap halaman wajib punya <title>.",
        key: "seo-title|t1",
      }),
      // Domain route → BUKAN domain scanner ini → DILEWATI.
      JSON.stringify({
        source: "guard-nalar",
        domain: "route",
        guard: "route-naming",
        nalar: "penjelasan route",
        key: "route-naming|t1",
      }),
      // source bukan guard-nalar → DILEWATI walau domain cocok.
      JSON.stringify({
        source: "lain",
        domain: "seo",
        nalar: "x",
        key: "k",
      }),
      // Domain cocok tapi TANPA nalar → DILEWATI.
      JSON.stringify({ source: "guard-nalar", domain: "seo", guard: "g" }),
    ].join("\n") + "\n",
  );
  const sde5 = new ScannerDatasetExtractor(root5);
  const r5seo = await sde5.extract("seo-analyzer");
  check(
    "sumber C: hanya baris guard-nalar domain-scanner (1 record, bukan route/lain/tanpa-nalar)",
    r5seo.records === 1 &&
      r5seo.bySource["guard-nalar"] === 1 &&
      (() => {
        const recs = readJsonl(r5seo.datasetPath);
        return (
          recs.length === 1 &&
          recs[0].source === "guard-nalar" &&
          recs[0].input === "Guard title menjaga head dokumen." &&
          recs[0].output === "Setiap halaman wajib punya <title>." &&
          recs[0].key === "gn|seo-title|seo-title|t1"
        );
      })(),
    JSON.stringify(r5seo),
  );
  const r5ux = await sde5.extract("ux-engineer");
  check(
    "scanner tanpa pemetaan guard-domain → sumber C nol (tak berubah)",
    r5ux.records === 0,
    JSON.stringify(r5ux),
  );
  check(
    "guardDomainForScanner: seo→'seo', lainnya null",
    ScannerDatasetExtractor.guardDomainForScanner("seo-analyzer") === "seo" &&
      ScannerDatasetExtractor.guardDomainForScanner("ux-engineer") === null,
  );

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(root2, { recursive: true, force: true });
  fs.rmSync(root4, { recursive: true, force: true });
  fs.rmSync(root5, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "✅ SEMUA LULUS" : `❌ ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
