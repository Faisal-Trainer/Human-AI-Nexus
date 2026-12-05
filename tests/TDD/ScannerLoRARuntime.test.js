/**
 * 🧪 TDD Fixtures: TAHAP 4 — muat adapter GGUF per-scanner saat runtime.
 *
 * Kontrak yang dijaga (semua OFFLINE — model nyata TIDAK PERNAH dimuat):
 *   1. ScannerLLMRunner menukar model resident via llm.setModelOverride(path)
 *      HANYA saat: NEXUS_SCANNER_MODEL=1, file nexus-<id>.gguf ada, jalur cache
 *      MISS, dan stub/llm menyediakan method tsb.
 *   2. Fail-soft: swap gagal → tetap generate dengan base model; dispose()
 *      memulihkan base HANYA bila pernah terswap sukses.
 *   3. LocalIntelligence.setModelOverride: terserial di _queue, fail-soft bila
 *      file hilang (tanpa menyentuh node-llama-cpp saat file tak ada).
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const ScannerLLMRunner = require("../../agent/core/phases/ScannerLLMRunner");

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

function stubLLM({ swapOk = true, throwSwap = false } = {}) {
  const state = { calls: 0, swaps: [] };
  return {
    state,
    checkAvailability: async () => true,
    async setModelOverride(p) {
      state.swaps.push(p);
      if (throwSwap) throw new Error("device lost");
      return p === null ? true : swapOk;
    },
    async generate() {
      state.calls++;
      return JSON.stringify(GOOD);
    },
    disposeSharedContext: async () => {},
  };
}

const mkRunner = (llm, tmp) =>
  new ScannerLLMRunner(
    { log: () => {}, rootPath: tmp },
    { llm, repoRoot: tmp, modelsRoot: tmp },
  );

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-runtimelora-"));
  const modelsDir = path.join(tmp, "models");
  fs.mkdirSync(modelsDir, { recursive: true });
  const adapterFile = path.join(modelsDir, "nexus-seo-analyzer.gguf");

  const prevEnv = process.env.NEXUS_SCANNER_MODEL;

  // ── 1. Opt-in gate: env mati → tak pernah menyentuh setModelOverride ──
  console.log("\n— 1. gerbang opt-in —");
  delete process.env.NEXUS_SCANNER_MODEL;
  fs.writeFileSync(adapterFile, "GGUF-fake");
  {
    const llm = stubLLM();
    const r = await mkRunner(llm, tmp).enhance(
      "seo-analyzer",
      "seo",
      contentsOf({ "pages/home.html": DOC.replace("</head>", "<!--rt1-->") }),
    );
    check(
      "NEXUS_SCANNER_MODEL mati → tanpa swap (regresi nol)",
      llm.state.swaps.length === 0 && r.stats.model === undefined,
    );
  }

  // ── 2. env ON + file ada → swap tepat satu kali sebelum generate ──
  console.log("\n— 2. swap saat MISS —");
  process.env.NEXUS_SCANNER_MODEL = "1";
  {
    const llm = stubLLM();
    const runner = mkRunner(llm, tmp);
    const c = contentsOf({
      "pages/home.html": DOC.replace("</head>", "<!--rt2-->"),
    });
    const r1 = await runner.enhance("seo-analyzer", "seo", c);
    check(
      "file adapter ada → setModelOverride dipanggil dengan path GGUF scanner",
      llm.state.swaps.length === 1 &&
        llm.state.swaps[0] === adapterFile &&
        r1.stats.model === "nexus-seo-analyzer.gguf" &&
        llm.state.calls === 1,
      JSON.stringify({ swaps: llm.state.swaps, model: r1.stats.model }),
    );
    const r2 = await runner.enhance("seo-analyzer", "seo", c); // cache HIT
    check(
      "cache HIT → TANPA swap & tanpa generate (reload mahal tak pernah percuma)",
      llm.state.swaps.length === 1 &&
        llm.state.calls === 1 &&
        r2.stats.hits === 1,
    );
    await runner.dispose();
    check(
      "dispose() memulihkan base model setelah terswap",
      llm.state.swaps.length === 2 &&
        llm.state.swaps[1] === null &&
        runner._swapped === false,
      JSON.stringify(llm.state.swaps),
    );
  }

  // ── 3. env ON tapi file adapter TIDAK ada → tanpa swap ──
  console.log("\n— 3. adapter belum dilatih —");
  {
    const llm = stubLLM();
    await mkRunner(llm, tmp).enhance(
      "ux-engineer",
      "ux",
      contentsOf({
        "page.blade.php": `<div style="color:#f00"><img src="a.png"></div>`,
      }),
    );
    check(
      "nexus-ux-engineer.gguf tak ada → nol swap, generate tetap jalan",
      llm.state.swaps.length === 0 && llm.state.calls === 1,
    );
  }

  // ── 4. Fail-soft: swap mengembalikan false / melempar ──
  console.log("\n— 4. fail-soft —");
  {
    const llm = stubLLM({ swapOk: false });
    const runner = mkRunner(llm, tmp);
    const r = await runner.enhance(
      "seo-analyzer",
      "seo",
      contentsOf({ "pages/home.html": DOC.replace("</head>", "<!--rt4-->") }),
    );
    check(
      "swap gagal (false) → generate lanjut, stats.model=base(fallback)",
      r.findings.length === 1 &&
        r.stats.model === "base(fallback)" &&
        llm.state.calls === 1 &&
        runner._swapped === false,
    );
    await runner.dispose();
    check(
      "tidak pernah terswap sukses → dispose tak memanggil restore",
      llm.state.swaps.length === 1, // hanya swap gagal tadi
    );
  }
  {
    const llm = stubLLM({ throwSwap: true });
    const r = await mkRunner(llm, tmp).enhance(
      "seo-analyzer",
      "seo",
      contentsOf({ "pages/home.html": DOC.replace("</head>", "<!--rt4b-->") }),
    );
    check(
      "setModelOverride melempar → enhance gagal anggun ([]) tanpa crash",
      Array.isArray(r.findings) && r.findings.length === 0,
    );
  }

  // ── 5. Kontrak sumber LocalIntelligence (tanpa memuat model) ──
  console.log("\n— 5. LocalIntelligence.setModelOverride —");
  const liSrc = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "core", "LocalIntelligence.js"),
    "utf8",
  );
  check(
    "swap terserial di _queue + detaching context SEBELUM release model + jejak _loadedModelPath",
    liSrc.includes("async setModelOverride(modelPathOrNull)") &&
      liSrc.includes("return this._enqueue(async () => {") &&
      liSrc.indexOf("await this.disposeSharedContext(); // detach") <
        liSrc.indexOf("this.model.release();") &&
      (liSrc.match(/_loadedModelPath = this\.modelPath/g) || []).length >= 2,
  );
  check(
    "fail-soft file hilang + pemulihan base di catch + _loadedModelPath di konstruktor",
    liSrc.includes("if (modelPathOrNull && !fs.existsSync(target))") &&
      liSrc.includes("memulihkan base model") &&
      liSrc.includes("this._loadedModelPath = null;"),
  );
  // Perilaku offline sungguhan: file tak ada → false TANPA sentuh node-llama-cpp.
  const li = require("../../agent/core/LocalIntelligence");
  const missTarget = path.join(tmp, "models", "nexus-tidak-ada.gguf");
  const ok = await li.setModelOverride(missTarget);
  check(
    "setModelOverride(file tak ada) → false, tanpa throw, tanpa init llama",
    ok === false && li.model === null,
    `model=${li.model}`,
  );
  check(
    "scannerModelFile menunjuk models/nexus-<id>.gguf",
    mkRunner(stubLLM(), tmp).scannerModelFile("seo-analyzer") ===
      path.join(tmp, "models", "nexus-seo-analyzer.gguf"),
  );

  // ── 6. Wiring AuditPhase + .env.example ──
  console.log("\n— 6. telemetri & dokumentasi env —");
  const auditSrc = fs.readFileSync(
    path.join(
      __dirname,
      "..",
      "..",
      "agent",
      "core",
      "phases",
      "AuditPhase.js",
    ),
    "utf8",
  );
  check(
    "telemetri guard mencatat model yang dipakai (model=<basename|fallback>)",
    auditSrc.includes("model=${res.stats.model}"),
  );
  const envEx = fs.readFileSync(
    path.join(__dirname, "..", "..", "config", ".env.example"),
    "utf8",
  );
  check(
    ".env.example mendokumentasikan NEXUS_SCANNER_MODEL (default 0)",
    /^NEXUS_SCANNER_MODEL=0/m.test(envEx),
  );

  if (prevEnv === undefined) delete process.env.NEXUS_SCANNER_MODEL;
  else process.env.NEXUS_SCANNER_MODEL = prevEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "✅ SEMUA LULUS" : `❌ ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
