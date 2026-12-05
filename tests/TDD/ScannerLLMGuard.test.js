/**
 * 🧪 TDD Fixtures: pipeline Scanner LLM — guard-as-rule → LLM → gerbang guard →
 * cache berkelompok (Tahap 1 pilot: seo-analyzer).
 *
 * Semua deterministik dan OFFLINE: LLM di-stub (tidak sentuh model), cache &
 * karantina ditulis ke temp dir via deps.repoRoot — memory/cache/scanners asli
 * tidak pernah disentuh. Scanner nyata (seo-analyzer) hanya dipakai sebagai
 * sumber validator faktual lewat rulebook.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const rulebook = require("../../agent/tools/lib/rulebook");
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

// ── fixture ────────────────────────────────────────────────────────────────
const DOC = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><h1>Satu</h1></body></html>`; // dokumen <head> TANPA title (fakta: missing-title valid)
const PARTIAL = `<header><h1>Partial</h1></header>`; // BUKAN dokumen head (label <header>)

function stubLLM(responses) {
  const state = { calls: 0 };
  const llm = {
    state,
    checkAvailability: async () => true,
    async generate() {
      const i = Math.min(state.calls, responses.length - 1);
      state.calls++;
      const r = responses[i];
      if (r instanceof Error) throw r;
      return typeof r === "string" ? r : JSON.stringify(r);
    },
    disposeSharedContext: async () => {},
  };
  return llm;
}

function mkRunner(llm, tmp) {
  const engine = { log: () => {}, rootPath: tmp };
  return new ScannerLLMRunner(engine, { llm, repoRoot: tmp });
}

const contentsOf = (map) => new Map(Object.entries(map));

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-sllm-"));

  // ── 1. Rulebook: hash stabil & sensitif perubahan aturan ──
  console.log("\n— 1. rulebook rulesHash —");
  const rb = rulebook.getRulebook("seo");
  const h1 = rulebook.rulesHash(rb.rules);
  const h2 = rulebook.rulesHash([...rb.rules].reverse());
  const h3 = rulebook.rulesHash([...rb.rules, "Aturan baru yang belum ada."]);
  check("hash stabil terhadap urutan aturan", h1 === h2);
  check("hash berubah bila satu aturan berubah", h1 !== h3);
  check(
    "getRulebook id tak terdaftar melempar",
    (() => {
      try {
        rulebook.getRulebook("nope");
        return false;
      } catch {
        return true;
      }
    })(),
  );
  check(
    "validateFinding menolak klaim title pada file yang punya title",
    rulebook.validateFinding(
      "seo",
      { kind: "missing-title", file: "a.blade.php" },
      new Set(["a.blade.php"]),
      contentsOf({
        "a.blade.php": "<html><head><title>Ada</title></head></html>",
      }),
    ).ok === false,
  );
  check(
    "validateFinding menolak file halusinasi",
    rulebook.validateFinding(
      "seo",
      { kind: "missing-title", file: "hantu.html" },
      new Set(["a.blade.php"]),
      contentsOf({ "a.blade.php": DOC }),
    ).ok === false,
  );

  // ── 2. Cache: miss → generate → tulis; run sama → HIT; konten berubah → miss ──
  console.log("\n— 2. cache berkelompok per scanner —");
  const good = {
    findings: [
      {
        kind: "missing-title",
        severity: "WARNING",
        file: "pages/home.html",
        message: "Dokumen head tanpa title",
        rationale: "Tidak ada <title>.",
        recommendation: "Tambah <title>.",
      },
    ],
  };
  const llm = stubLLM([good, good, good]);
  const runner = mkRunner(llm, tmp);
  const r1 = await runner.enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC, "partials/nav.html": PARTIAL }),
  );
  check(
    "run-1 miss → 1 temuan lolos gerbang",
    r1.stats.hits === 0 && r1.findings.length === 1,
    JSON.stringify(r1.stats),
  );
  check("run-1 panggil LLM satu kali", llm.state.calls === 1);
  const dirGen = path.join(tmp, "memory", "cache", "scanners", "seo-analyzer");
  const filesGen = fs.existsSync(dirGen) ? fs.readdirSync(dirGen) : [];
  check(
    "cache tertulis di kelompok memory/cache/scanners/<scanner>/",
    filesGen.length === 1 && /^[0-9a-f]{32}\.json$/.test(filesGen[0]),
    JSON.stringify(filesGen),
  );
  const doc = JSON.parse(
    fs.readFileSync(path.join(dirGen, filesGen[0]), "utf8"),
  );
  check(
    "isi cache: scannerId, rulebookId, rulesHash, contentHash, findings",
    doc.scannerId === "seo-analyzer" &&
      doc.rulebookId === "seo" &&
      doc.contentHash === filesGen[0].replace(".json", "") &&
      Array.isArray(doc.findings),
    JSON.stringify(Object.keys(doc)),
  );

  const r2 = await runner.enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC, "partials/nav.html": PARTIAL }),
  );
  check(
    "run-2 konten sama → HIT tanpa LLM",
    r2.stats.hits === 1 && llm.state.calls === 1 && r2.findings.length === 1,
    JSON.stringify(r2.stats),
  );

  const r3 = await runner.enhance(
    "seo-analyzer",
    "seo",
    contentsOf({
      "pages/home.html": DOC + "<title>X</title>",
      "partials/nav.html": PARTIAL,
    }),
  );
  check(
    "run-3 konten berubah → miss (LLM dipanggil lagi)",
    r3.stats.hits === 0 && llm.state.calls === 2,
  );

  // ── 3. Gerbang guard sebelum tulis cache + karantina ──
  console.log("\n— 3. gerbang guard & karantina —");
  // Konten unik per blok test → cache key berbeda → tidak saling HIT.
  const DOC3 = DOC.replace("</head>", "<!--t3--></head>");
  const llmBad = stubLLM([
    {
      findings: [
        {
          kind: "missing-title",
          severity: "WARNING",
          file: "ghost.html",
          message: "karangan",
        },
        {
          kind: "kind-halusian",
          severity: "WARNING",
          file: "pages/home.html",
          message: "di luar roster",
        },
        {
          kind: "multiple-h1",
          severity: "WARNING",
          file: "pages/home.html",
          message: "fakta salah: h1 cuma satu",
        },
        {
          kind: "missing-title",
          severity: "WARNING",
          file: "pages/home.html",
          message: "defek nyata",
        },
      ],
    },
  ]);
  const runnerBad = mkRunner(llmBad, tmp);
  const dirBad = path.join(tmp, "memory", "cache", "scanners", "seo-analyzer");
  const beforeBad = fs.readdirSync(dirBad).length;
  const rb4 = await runnerBad.enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC3, "partials/nav.html": PARTIAL }),
  );
  check(
    "hanya temuan faktual yang lolos (1 dari 4)",
    rb4.findings.length === 1 && rb4.findings[0].kind === "missing-title",
    JSON.stringify(rb4.findings),
  );
  check(
    "temuan ditolak tercatat di stats",
    rb4.stats.rejected === 3,
    JSON.stringify(rb4.stats),
  );
  check(
    "cache baru = tepat 1 file baru berisi hanya temuan lolos",
    fs.readdirSync(dirBad).length === beforeBad + 1,
  );
  const newFile = fs
    .readdirSync(dirBad)
    .map((f) => path.join(dirBad, f))
    .filter((p) => !filesGen.includes(path.basename(p)))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  const docNew = JSON.parse(fs.readFileSync(newFile, "utf8"));
  check(
    "file cache baru tidak memuat temuan yang ditolak",
    docNew.findings.length === 1 &&
      docNew.findings[0].file === "pages/home.html",
    JSON.stringify(docNew.findings),
  );
  const rejFile = path.join(tmp, "logs", "scanner-llm-rejects.json");
  const rej = fs.existsSync(rejFile)
    ? JSON.parse(fs.readFileSync(rejFile, "utf8"))
    : null;
  check(
    "karantina logs/scanner-llm-rejects.json berisi 3 penolakan beralasan",
    !!rej &&
      Array.isArray(rej["seo-analyzer"]) &&
      rej["seo-analyzer"][0].rejected.length === 3 &&
      !!rej["seo-analyzer"][0].rejected[0].rejectReason,
  );

  // Urutan gerbang SEBELUM tulis cache — cek dari sumber (pola BlueprintQuality).
  const src = fs.readFileSync(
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
  const gateAt = src.indexOf("rulebook.validateFinding");
  const writeAt = src.indexOf("await fs.writeJson(");
  check(
    "gerbang guard dievaluasi sebelum tulis cache",
    gateAt > 0 && writeAt > gateAt && src.includes("scanner-llm-rejects"),
    JSON.stringify({ gateAt, writeAt }),
  );

  // ── 4. Fallback: LLM mati/throw → [] tanpa cache baru, tanpa throw ──
  console.log("\n— 4. fallback —");
  const DOC4 = DOC.replace("</head>", "<!--t4--></head>");
  const dirBefore4 = fs.readdirSync(dirBad).length;
  const llmDown = {
    checkAvailability: async () => false,
    generate: async () => "{}",
    disposeSharedContext: async () => {},
  };
  const r4 = await mkRunner(llmDown, tmp).enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC4 }),
  );
  check(
    "model tidak available → [] tanpa throw",
    Array.isArray(r4.findings) && r4.findings.length === 0,
  );
  const llmBoom = stubLLM([new Error("circuit open")]);
  const r5 = await mkRunner(llmBoom, tmp).enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "pages/home.html": DOC4 + "<!--b-->" }),
  );
  check(
    "generate melempar → [] tanpa throw",
    r5.findings.length === 0 && r5.stats.generated === 0,
  );
  check(
    "fallback TIDAK menulis cache",
    fs.readdirSync(dirBad).length === dirBefore4,
  );

  // ── 5. De-dup terhadap temuan deterministik & antar-temuan LLM ──
  console.log("\n— 5. de-dup —");
  const DOC5 = DOC.replace("</head>", "<!--t5--></head>");
  const DOC5C = DOC5.replace(
    "</head>",
    '<meta name="robots" content="noindex"></head>',
  ); // fakta noindex NYATA di c.html → temuan harus lolos gerbang
  const llmDup = stubLLM([
    {
      findings: [
        {
          kind: "missing-title",
          severity: "WARNING",
          file: "a.html",
          message: "sudah dilaporkan regex",
        },
        {
          kind: "missing-title",
          severity: "WARNING",
          file: "b.html",
          message: "kind sama, file lain",
        },
        {
          kind: "bad-noindex",
          severity: "WARNING",
          file: "c.html",
          message: "baru",
        },
      ],
    },
  ]);
  const r6 = await mkRunner(llmDup, tmp).enhance(
    "seo-analyzer",
    "seo",
    contentsOf({ "a.html": DOC5, "b.html": DOC5, "c.html": DOC5C }),
    {
      baseFindings: [
        {
          severity: "WARNING",
          message:
            "Dokumen <head> tanpa <title> (kind: missing-title) — 2 file.",
          file: "a.html",
        },
      ],
    },
  );
  check(
    "kind yang sudah dilaporkan regex & duplikat LLM disaring",
    r6.findings.length === 1 && r6.findings[0].kind === "bad-noindex",
    JSON.stringify(r6.findings),
  );

  // ── 6. Gerbang opt-in + roster (sumber; regresi nol) ──
  console.log("\n— 6. opt-in gate & registrasi —");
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
    "tahap LLM hanya jalan bila NEXUS_SCANNER_LLM=1",
    auditSrc.includes('process.env.NEXUS_SCANNER_LLM === "1"'),
  );
  check(
    "seo-analyzer ekspor getRulebookId → seo",
    require("../../agent/tools/scanners/seo-analyzer.js").getRulebookId() ===
      "seo",
  );
  check(
    "ux-engineer ekspor getRulebookId → ux",
    require("../../agent/tools/scanners/ux-engineer.js").getRulebookId() ===
      "ux",
  );
  check(
    "cyber-security ekspor getRulebookId → security",
    require("../../agent/tools/scanners/cyber-security.js").getRulebookId() ===
      "security",
  );
  check(
    "docs-coverage-scanner ekspor getRulebookId → docs",
    require("../../agent/tools/scanners/docs-coverage-scanner.js").getRulebookId() ===
      "docs",
  );
  check(
    "qa-page-health-scanner ekspor getRulebookId → qa",
    require("../../agent/tools/scanners/qa-page-health-scanner.js").getRulebookId() ===
      "qa",
  );
  check(
    "testing-e2e-scanner ekspor getRulebookId → testing",
    require("../../agent/tools/scanners/testing-e2e-scanner.js").getRulebookId() ===
      "testing",
  );
  const man = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "agent",
        "tools",
        "scanners",
        "manifest.json",
      ),
      "utf8",
    ),
  );
  const e = man.scanners.find((s) => s.name === "seo-analyzer");
  check(
    "manifest: llm:true + permissions + llm_ledger_dir terdaftar",
    !!e &&
      e.llm === true &&
      e.permissions.includes("read_cache_scanner") &&
      e.permissions.includes("read_files") &&
      e.permissions.includes("write_memory_bucket") &&
      e.llm_ledger_dir === "memory/operational/gaps/seo",
    JSON.stringify(e),
  );
  check(
    "roster opt-in = 6 (semua kecuali blueprint-scanner) — permissions benar",
    man.scanners.filter((s) => s.llm === true).length === 6 &&
      [
        "seo-analyzer",
        "ux-engineer",
        "cyber-security",
        "testing-e2e-scanner",
        "docs-coverage-scanner",
        "qa-page-health-scanner",
      ].every((n) => {
        const x = man.scanners.find((s) => s.name === n);
        return (
          x && x.llm === true && x.permissions.includes("read_cache_scanner")
        );
      }) &&
      !man.scanners.find((s) => s.name === "blueprint-scanner").llm,
    JSON.stringify(
      man.scanners.filter((s) => s.llm === true).map((s) => s.name),
    ),
  );
  check(
    "routing ledger: seo/ux/security punya llm_ledger_dir; docs/qa/testing TANPA (jaga bespoke bucket)",
    ["seo-analyzer", "ux-engineer", "cyber-security"].every(
      (n) => !!man.scanners.find((s) => s.name === n).llm_ledger_dir,
    ) &&
      [
        "testing-e2e-scanner",
        "docs-coverage-scanner",
        "qa-page-health-scanner",
      ].every((n) => !man.scanners.find((s) => s.name === n).llm_ledger_dir),
    JSON.stringify(
      man.scanners
        .filter((s) => s.llm === true)
        .map((s) => [s.name, s.llm_ledger_dir || null]),
    ),
  );
  check(
    "manifest: glob & ledger dir ux + security benar",
    man.scanners.find((s) => s.name === "ux-engineer").llm_ledger_dir ===
      "memory/operational/gaps/ux" &&
      man.scanners.find((s) => s.name === "cyber-security").llm_ledger_dir ===
        "memory/operational/gaps/cyber" &&
      /js,php,py/.test(
        man.scanners.find((s) => s.name === "cyber-security").llm_glob,
      ),
  );

  // ── 7. Gerbang UX berbasis fakta (validator reuse helper scanner) ──
  console.log("\n— 7. gerbang UX grounded —");
  const uxPass = new Set(["page.blade.php"]);
  const uxContents = contentsOf({
    "page.blade.php": `<div style="color:#ff0000"><img src="a.png"><a href="#">click here</a></div>`,
  });
  check(
    "UX: hardcoded-color lolos bila warna nyata ada",
    rulebook.validateFinding(
      "ux",
      { kind: "hardcoded-color", file: "page.blade.php" },
      uxPass,
      uxContents,
    ).ok === true,
  );
  check(
    "UX: img-missing-alt lolos (fakta: img tanpa alt)",
    rulebook.validateFinding(
      "ux",
      { kind: "img-missing-alt", file: "page.blade.php" },
      uxPass,
      uxContents,
    ).ok === true,
  );
  const uxNoColor = contentsOf({ "clean.blade.php": "<div>bersih</div>" });
  check(
    "UX: hardcoded-color DITOLAK bila tak ada warna (gerbang fakta)",
    rulebook.validateFinding(
      "ux",
      { kind: "hardcoded-color", file: "clean.blade.php" },
      new Set(["clean.blade.php"]),
      uxNoColor,
    ).ok === false,
  );
  check(
    "UX: kind di luar roster DITOLAK",
    rulebook.validateFinding(
      "ux",
      { kind: "missing-title", file: "clean.blade.php" },
      new Set(["clean.blade.php"]),
      uxNoColor,
    ).ok === false,
  );
  check(
    "UX: file halusinasi DITOLAK",
    rulebook.validateFinding(
      "ux",
      { kind: "hardcoded-color", file: "hantu.jsx" },
      uxPass,
      uxContents,
    ).ok === false,
  );

  // ── 8. Gerbang SECURITY berbasis fakta (secret nyata vs placeholder) ──
  console.log("\n— 8. gerbang security grounded —");
  const secReal = contentsOf({
    "app.php": `<?php $apiKey = "AKIAiosfj10932409fdsa"; $h = md5($password); eval($x); ?>`,
  });
  check(
    "SEC: hardcoded-secret lolos (secret nyata)",
    rulebook.validateFinding(
      "security",
      { kind: "hardcoded-secret", file: "app.php" },
      new Set(["app.php"]),
      secReal,
    ).ok === true,
  );
  check(
    "SEC: weak-password-hash lolos (md5 atas password)",
    rulebook.validateFinding(
      "security",
      { kind: "weak-password-hash", file: "app.php" },
      new Set(["app.php"]),
      secReal,
    ).ok === true,
  );
  check(
    "SEC: dangerous-exec lolos (eval)",
    rulebook.validateFinding(
      "security",
      { kind: "dangerous-exec", file: "app.php" },
      new Set(["app.php"]),
      secReal,
    ).ok === true,
  );
  const secPlaceholder = contentsOf({
    "cfg.php": `<?php $db_password = "your-password-here"; $token = env('APP_TOKEN'); ?>`,
  });
  check(
    "SEC: hardcoded-secret DITOLAK untuk placeholder/env-ref (nol false-positive)",
    rulebook.validateFinding(
      "security",
      { kind: "hardcoded-secret", file: "cfg.php" },
      new Set(["cfg.php"]),
      secPlaceholder,
    ).ok === false,
  );
  check(
    "SEC: weak-password-hash DITOLAK bila tak ada md5/sha1 password",
    rulebook.validateFinding(
      "security",
      { kind: "weak-password-hash", file: "cfg.php" },
      new Set(["cfg.php"]),
      secPlaceholder,
    ).ok === false,
  );
  check(
    "SEC: file tak ada di glob sumber (mis .env) DITOLAK gerbang existence",
    rulebook.validateFinding(
      "security",
      { kind: "env-exposed", file: ".env" },
      new Set(["cfg.php"]),
      secPlaceholder,
    ).ok === false,
  );

  // ── 9. Gerbang DOCS grounded (existence + roster kind) ──
  console.log("\n— 9. gerbang docs grounded —");
  const docsFiles = new Set([
    "app/Models/Order.php",
    "app/Http/Controllers/OrderController.php",
  ]);
  const docsContents = contentsOf({
    "app/Models/Order.php": "<?php class Order extends Model {}",
    "app/Http/Controllers/OrderController.php":
      "<?php class OrderController extends Controller {}",
  });
  check(
    "DOCS: kind model + file nyata lolos",
    rulebook.validateFinding(
      "docs",
      { kind: "model", file: "app/Models/Order.php" },
      docsFiles,
      docsContents,
    ).ok === true,
  );
  check(
    "DOCS: kind di luar roster DITOLAK",
    rulebook.validateFinding(
      "docs",
      { kind: "missing-title", file: "app/Models/Order.php" },
      docsFiles,
      docsContents,
    ).ok === false,
  );
  check(
    "DOCS: file halusinasi DITOLAK (gerbang existence)",
    rulebook.validateFinding(
      "docs",
      { kind: "controller", file: "app/Http/Controllers/GhostController.php" },
      docsFiles,
      docsContents,
    ).ok === false,
  );

  // ── 10. Gerbang QA advisory (roster-only — file berupa URL, tak di-cek existence) ──
  console.log("\n— 10. gerbang qa advisory —");
  const qaFiles = new Set(["resources/views/dashboard.blade.php"]);
  const qaContents = contentsOf({
    "resources/views/dashboard.blade.php": "<div></div>",
  });
  check(
    "QA: runtime-error lolos meski file=URL (advisory, tanpa existence)",
    rulebook.validateFinding(
      "qa",
      { kind: "runtime-error", file: "/dashboard" },
      qaFiles,
      qaContents,
    ).ok === true,
  );
  check(
    "QA: kind di luar roster DITOLAK",
    rulebook.validateFinding(
      "qa",
      { kind: "missing-title", file: "/dashboard" },
      qaFiles,
      qaContents,
    ).ok === false,
  );

  // ── 11. Gerbang TESTING sebagian-grounded (hollow-test via ASSERT_TOKEN) ──
  console.log("\n— 11. gerbang testing grounded —");
  const testFiles = new Set([
    "tests/Feature/HollowTest.php",
    "tests/Feature/RealTest.php",
  ]);
  const testContents = contentsOf({
    "tests/Feature/HollowTest.php":
      "<?php class HollowTest extends TestCase { public function test_x() {} }",
    "tests/Feature/RealTest.php":
      "<?php class RealTest extends TestCase { public function test_y() { $this->assertTrue(true); } }",
  });
  check(
    "TESTING: hollow-test DITOLAK bila file sudah punya assertion",
    rulebook.validateFinding(
      "testing",
      { kind: "hollow-test", file: "tests/Feature/RealTest.php" },
      testFiles,
      testContents,
    ).ok === false,
  );
  check(
    "TESTING: hollow-test lolos bila file benar-benar kosong assertion",
    rulebook.validateFinding(
      "testing",
      { kind: "hollow-test", file: "tests/Feature/HollowTest.php" },
      testFiles,
      testContents,
    ).ok === true,
  );
  check(
    "TESTING: no-ci lolos (project-level, tanpa existence)",
    rulebook.validateFinding(
      "testing",
      { kind: "no-ci", file: "" },
      testFiles,
      testContents,
    ).ok === true,
  );
  check(
    "TESTING: kind di luar roster DITOLAK",
    rulebook.validateFinding(
      "testing",
      { kind: "missing-title", file: "" },
      testFiles,
      testContents,
    ).ok === false,
  );

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "✅ SEMUA LULUS" : `❌ ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
