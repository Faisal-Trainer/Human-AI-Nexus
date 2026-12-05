const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const ledger = require("../lib/ledgerBucket");

/**
 * Testing/E2E Scanner — v0.2 (bot Office, domain: kualitas uji)
 *
 * Auditor STATIS posture pengujian + lapisan **perilaku** sebuah project. Angka
 * TERUKUR dari isi project (framework, jumlah file test, controller tanpa test,
 * test tanpa assertion, test menunjuk route hilang, ada/tidaknya CI). Eksekusi
 * suite uji NYATA hanya bila operator menyetel `NEXUS_QA_TEST=1` (default mati,
 * menolak target read-only `tests/sandboxes`) — meniru pola probe L3 QA. Tanpa LLM.
 * v0.2: temuan kini agregat per checktype → ditulis ke ledger gaps/testing
 * (rekonsiliasi per project via lib/ledgerBucket) supaya bot "ingat" gap lintas
 * run — suatu hari jadi bahan LoRA sendiri (arah: base + adapter per scanner).
 *
 * Kontrak: scan(targetPath, options?) -> findings[]. options.root menggeser
 * lokasi bucket (dipakai TDD supaya tak mengotori repo nyata).
 */

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const TESTING_DIR_REL = path.join("memory", "operational", "gaps", "testing");
const LEDGER_JSONL_REL = path.join(TESTING_DIR_REL, "ledger.jsonl");
const LEDGER_MD_REL = path.join(TESTING_DIR_REL, "gaps.md");

const IGNORES = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/.git/**",
  "**/storage/**",
  "**/public/build/**",
  "**/dist/**",
  "tests/sandboxes/**",
];

// Pola file test: Laravel (PHPUnit/Pest) + JS/TS (Jest/Vitest/Playwright/Cypress).
const TEST_GLOBS = [
  "tests/**/*Test.php",
  "tests/**/Pest.php",
  "tests/Feature/**/*.php",
  "tests/Unit/**/*.php",
  "**/*.test.js",
  "**/*.spec.js",
  "**/*.test.ts",
  "**/*.spec.ts",
  "e2e/**/*.spec.ts",
  "cypress/**/*.{js,ts}",
];

// Token assertion — kehadiran salah satunya menandakan test "berisi", bukan kerangka kosong.
const ASSERT_TOKEN =
  /assert|->assert[A-Z]|\bexpect\s*\(|\.to(?:Be|Equal|Throw|Contain|Match)\b|should\.|->should|->assertStatus|->assertOk/i;

const MAX_FILES_TO_READ = 300;

/** Nama dasar controller: buang folder/.php dan akhiran "Controller". */
function controllerBaseName(relPath) {
  const base = path.posix.basename(relPath, ".php");
  return base.replace(/Controller$/i, "");
}

/** Deteksi framework uji dari composer.json + package.json + phpunit.xml. */
async function detectHarness(targetPath, normalizedTarget) {
  const harness = new Set();
  const composerPath = path.join(targetPath, "composer.json");
  if (await fs.pathExists(composerPath)) {
    try {
      const cj = await fs.readJson(composerPath);
      const dev = cj["require-dev"] || {};
      if (dev["phpunit/phpunit"]) harness.add("phpunit");
      if (dev["pestphp/pest"]) harness.add("pest");
    } catch (_) {
      /* composer.json rusak — abaikan */
    }
  }
  if (
    (await fg("phpunit.xml", { cwd: normalizedTarget, dot: true })).length ||
    (await fg("phpunit.xml.dist", { cwd: normalizedTarget, dot: true })).length
  ) {
    harness.add("phpunit");
  }
  const pkgPath = path.join(targetPath, "package.json");
  if (await fs.pathExists(pkgPath)) {
    try {
      const pj = await fs.readJson(pkgPath);
      const all = { ...(pj.dependencies || {}), ...(pj.devDependencies || {}) };
      if (all["jest"]) harness.add("jest");
      if (all["vitest"]) harness.add("vitest");
      if (all["@playwright/test"] || all["playwright"])
        harness.add("playwright");
      if (all["cypress"]) harness.add("cypress");
      if (all["@testing-library/react"] || all["@testing-library/vue"])
        harness.add("testing-library");
    } catch (_) {
      /* package.json rusak — abaikan */
    }
  }
  return harness;
}

/** Kumpulkan path (relatif) semua file test yang terdeteksi. */
async function collectTestFiles(normalizedTarget) {
  const set = new Set();
  for (const g of TEST_GLOBS) {
    try {
      const hits = await fg(g, { cwd: normalizedTarget, ignore: IGNORES });
      hits.forEach((f) => set.add(f));
    } catch (_) {
      /* pola tak cocok — lanjut */
    }
  }
  return [...set];
}

/** Controller yang tidak punya test yang menyebut namanya. */
async function findUntestedControllers(
  targetPath,
  normalizedTarget,
  testFiles,
) {
  const controllers = await fg("app/Http/Controllers/**/*.php", {
    cwd: normalizedTarget,
    ignore: IGNORES,
  });
  if (controllers.length === 0) return { total: 0, untested: [] };

  // Gabungkan isi semua file test sekali saja untuk pencarian nama controller.
  let corpus = "";
  for (const tf of testFiles.slice(0, MAX_FILES_TO_READ)) {
    try {
      corpus += await fs.readFile(path.join(targetPath, tf), "utf8");
    } catch (_) {
      /* file tak terbaca — lewati */
    }
  }
  const untested = [];
  for (const c of controllers) {
    const cls = path.posix.basename(c, ".php");
    const base = controllerBaseName(c);
    const covered =
      corpus.includes(cls) ||
      (base && new RegExp(`\\b${base}\\b`).test(corpus));
    if (!covered) untested.push({ file: c, base: base || cls });
  }
  return { total: controllers.length, untested };
}

/** File test yang tidak mengandung satu pun assertion (kerangka kosong). */
async function findHollowTests(targetPath, testFiles) {
  const hollow = [];
  for (const tf of testFiles.slice(0, MAX_FILES_TO_READ)) {
    let content = "";
    try {
      content = await fs.readFile(path.join(targetPath, tf), "utf8");
    } catch (_) {
      continue;
    }
    if (!ASSERT_TOKEN.test(content)) hollow.push(tf);
  }
  return hollow;
}

/** Ada/tidaknya gerbang CI. */
async function detectCI(normalizedTarget) {
  const workflows = await fg(".github/workflows/*.{yml,yaml}", {
    cwd: normalizedTarget,
    dot: true,
  });
  const others = await fg(
    ".gitlab-ci.yml,Jenkinsfile,azure-pipelines.yml,bitbucket-pipelines.yml",
    { cwd: normalizedTarget, dot: true },
  );
  return {
    present: workflows.length + others.length > 0,
    files: [...workflows, ...others],
  };
}

/* ─────────────── Functional (lapisan perilaku, naik dari postur) ─────────────── */

/** Nama rute terdefinisi (name eksplisit + turunan resource) dari routes/*.php. */
async function collectDefinedRouteNames(normalizedTarget) {
  const names = new Set();
  let files = [];
  try {
    files = await fg("routes/*.php", { cwd: normalizedTarget });
  } catch (_) {
    return names;
  }
  for (const rel of files) {
    let src = "";
    try {
      src = await fs.readFile(path.join(normalizedTarget, rel), "utf8");
    } catch (_) {
      continue;
    }
    for (const m of src.matchAll(/->name\(\s*['"]([^'"]+)['"]/g))
      names.add(m[1]);
    for (const m of src.matchAll(
      /Route::(resource|apiResource)\(\s*['"]([^'"]+)['"]/g,
    )) {
      const base = m[2].replace(/\//g, ".");
      ["index", "create", "store", "show", "edit", "update", "destroy"].forEach(
        (a) => names.add(`${base}.${a}`),
      );
    }
  }
  return names;
}

/** Test yang memanggil `route('x')` tak terdaftar → akan RouteNotDefined. */
async function findStaleTestRoutes(targetPath, testFiles, defined) {
  if (!defined || defined.size === 0) return []; // tak ada rute termuat → jangan tuduh
  const hits = [];
  for (const tf of testFiles.slice(0, MAX_FILES_TO_READ)) {
    let src = "";
    try {
      src = await fs.readFile(path.join(targetPath, tf), "utf8");
    } catch (_) {
      continue;
    }
    const missing = new Set();
    for (const m of src.matchAll(/(?<![\w$:>-])route\(\s*['"]([^'"]+)['"]/g))
      if (!defined.has(m[1])) missing.add(m[1]);
    if (missing.size) hits.push({ file: tf, names: [...missing] });
  }
  return hits;
}

/** Parser output runner uji (phpunit/pest/jest/vitest) → {failed, failures, failedNames, errored}. */
function parseTestOutput(text) {
  const t = String(text || "");
  let failures = 0;
  const m = t.match(/Tests?:\s*\d+[^\n]*?,\s*Failures?:\s*(\d+)/i);
  if (m) failures = parseInt(m[1], 10);
  const pestFail = /\bFAIL(\b|\s|:)/.test(t);
  const jestFail = /Tests?:\s*\d+ failed/i.test(t);
  const errored =
    /\b(FATAL ERROR|Cannot find module|SyntaxError|Uncaught Exception|Process exited)\b/i.test(
      t,
    );
  const failed = failures > 0 || pestFail || jestFail || errored;
  const failedNames = [...t.matchAll(/(?:FAIL|✕|×|⨯)\s+([^\n\r]+)/g)]
    .map((x) => x[1].trim())
    .filter(Boolean)
    .slice(0, 8);
  return { failed, failures, failedNames, errored };
}

/** Perintah uji berdasar harness + artefak yang ada. */
async function detectTestCommand(harness, targetPath) {
  const has = (f) => fs.pathExists(path.join(targetPath, f));
  if (await has("vendor/bin/pest")) return { cmd: "vendor/bin/pest", args: [] };
  if (await has("vendor/bin/phpunit"))
    return { cmd: "vendor/bin/phpunit", args: [] };
  if (harness.has("phpunit") && (await has("artisan")))
    return { cmd: "php", args: ["artisan", "test"] };
  if (await has("package.json")) {
    if (harness.has("vitest")) return { cmd: "npx", args: ["vitest", "run"] };
    if (harness.has("jest")) return { cmd: "npx", args: ["jest", "--ci"] };
    if (harness.has("playwright"))
      return { cmd: "npx", args: ["playwright", "test"] };
  }
  return null;
}

/**
 * (OPT-IN, NEXUS_QA_TEST=1) Jalankan suite uji sekali, tandai kegagalan NYATA.
 * Guard: default MATI; TOLAK target di bawah tests/sandboxes (read-only);
 * best-effort — PHP/node tak ada → [] (bukan error). Mirip pola probePages L3.
 */
async function runTestsIfEnabled(targetPath, harness) {
  if (process.env.NEXUS_QA_TEST !== "1") return [];
  if (/(^|[\\/])tests[\\/]sandboxes[\\/]/.test(targetPath)) return [];
  const spec = await detectTestCommand(harness, targetPath);
  if (!spec) return [];
  const { spawnSync } = require("child_process");
  let out = "";
  try {
    const r = spawnSync(spec.cmd, spec.args, {
      cwd: targetPath,
      encoding: "utf8",
      timeout: parseInt(process.env.NEXUS_QA_TEST_TIMEOUT || "60000", 10),
      windowsHide: true,
      shell: false,
      maxBuffer: 8 * 1024 * 1024,
    });
    out = (r.stdout || "") + "\n" + (r.stderr || "");
  } catch (_) {
    return [];
  }
  const p = parseTestOutput(out);
  if (!p.failed) return [];
  return [
    {
      kind: "test-failure",
      label: "Test gagal (dijalankan)",
      severity: "CRITICAL",
      files: p.failedNames.length ? p.failedNames : ["(lihat output uji)"],
      evidence: `failures=${p.failures}${p.errored ? " · ada error fatal" : ""}`,
      reason: "Suite uji dijalankan dan menghasilkan kegagalan nyata.",
      suggestion:
        "Perbaiki penyebab gagal (lihat nama test di ledger), lalu audit ulang.",
    },
  ];
}

async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const at = new Date().toISOString();
  const project = path.basename(targetPath.replace(/[\\/]+$/, ""));
  const normalizedTarget = targetPath.replace(/\\/g, "/");

  const harness = await detectHarness(targetPath, normalizedTarget);
  const testFiles = await collectTestFiles(normalizedTarget);
  const { total: ctrlTotal, untested } = await findUntestedControllers(
    targetPath,
    normalizedTarget,
    testFiles,
  );
  const hollow = await findHollowTests(targetPath, testFiles);
  const ci = await detectCI(normalizedTarget);
  const definedRouteNames = await collectDefinedRouteNames(normalizedTarget);
  const stale = await findStaleTestRoutes(
    targetPath,
    testFiles,
    definedRouteNames,
  );
  const testFailures = await runTestsIfEnabled(targetPath, harness);

  // Kumpulkan gap teragregasi per checktype (satu baris per jenis masalah).
  const gaps = [];

  // 1. Posture dasar: tanpa harness / test yatim / runner kosong.
  if (harness.size === 0 && testFiles.length === 0) {
    gaps.push({
      kind: "no-test-harness",
      label: "Tanpa kerangka uji",
      severity: "CRITICAL",
      files: ["composer.json"],
      message:
        "Project tidak punya kerangka uji terdeteksi (tanpa PHPUnit/Pest/Jest/Vitest/Playwright/Cypress) dan nol file test.",
      reason:
        "Tanpa test, setiap perubahan — termasuk perbaikan dari scanner lain — tidak bisa diverifikasi dan mudah regresi.",
      suggestion:
        "Pasang satu framework uji (mis. `composer require --dev pestphp/pest` untuk Laravel, atau `vitest` untuk JS), buat folder tests/, lalu tulis ≥1 test sebagai fondasi.",
    });
  } else if (harness.size === 0 && testFiles.length > 0) {
    gaps.push({
      kind: "orphan-tests",
      label: "Test yatim tanpa runner",
      severity: "WARNING",
      files: testFiles,
      message: `Ada ${testFiles.length} file test tapi tidak ada framework uji yang terdaftar di composer.json/package.json.`,
      reason:
        "File test tanpa runner yang terdaftar tidak akan pernah dieksekusi — kemungkinan test yatim.",
      suggestion:
        "Daftarkan dev-dependency framework yang dipakai test tersebut lalu jalankan sekali untuk memastikan ia benar-benar jalan.",
    });
  } else if (testFiles.length === 0) {
    gaps.push({
      kind: "empty-tests",
      label: "Runner ada, test nol",
      severity: "WARNING",
      files: ["tests/"],
      message: `Framework uji (${[...harness].join(", ")}) terpasang, tapi nol file test ditemukan.`,
      reason: "Kerangka ada namun kosong — proteksi regresi praktisnya nol.",
      suggestion:
        "Tambahkan minimal satu Feature/Unit test untuk jalur paling kritis (auth, CRUD utama).",
    });
  }

  // 2. Controller tanpa test (coverage gap).
  if (ctrlTotal > 0 && untested.length > 0) {
    const shown = untested.slice(0, 8);
    gaps.push({
      kind: "controller-untested",
      label: "Controller tanpa test",
      severity: untested.length === ctrlTotal ? "WARNING" : "INFO",
      files: untested.map((u) => u.file),
      message:
        `${untested.length}/${ctrlTotal} controller belum tersentuh test: ` +
        shown.map((u) => u.base || u.file).join(", ") +
        (untested.length > 8 ? ", …" : ""),
      reason:
        "Controller adalah titik masuk HTTP; tanpa test, kontrak route/validasinya tidak dijamin.",
      suggestion:
        "Tulis Feature test per controller (assert status + payload) mulai dari yang paling banyak dipakai.",
    });
  }

  // 3. Test kerangka kosong (tanpa assertion).
  if (hollow.length > 0) {
    const shown = hollow.slice(0, 8);
    gaps.push({
      kind: "hollow-test",
      label: "Test tanpa assertion",
      severity: "WARNING",
      files: hollow,
      message:
        `${hollow.length} file test tidak memuat satu pun assertion: ` +
        shown.join(", ") +
        (hollow.length > 8 ? ", …" : ""),
      reason:
        "Test tanpa assertion selalu lulus (green yang palsu) dan tidak menangkap regresi.",
      suggestion:
        "Isi tiap test dengan assert terhadap hasil (status, jumlah baris, nilai kolom), atau hapus bila memang bukan test.",
    });
  }

  // 4. Belum ada gerbang CI.
  if (!ci.present) {
    gaps.push({
      kind: "no-ci",
      label: "Tanpa gerbang CI",
      severity: "INFO",
      files: [".github/workflows"],
      message:
        "Belum ada konfigurasi CI (.github/workflows, gitlab-ci, Jenkins, dll).",
      reason:
        "Test hanya berguna bila dijalankan otomatis; tanpa CI, pemeriksaan mudah terlewat.",
      suggestion:
        "Tambahkan workflow CI yang menjalankan suite uji pada setiap push/PR.",
    });
  }

  // 5. Test menunjuk route yang tak terdaftar (stale) — deterministik, selalu-on.
  if (stale.length) {
    const missingNames = [...new Set(stale.flatMap((s) => s.names))];
    gaps.push({
      kind: "stale-test",
      label: "Test menunjuk route hilang",
      severity: "WARNING",
      files: stale.map((s) => s.file),
      evidence: missingNames.slice(0, 8).join(", "),
      message:
        `${stale.length} file test memanggil route() yang tak terdaftar: ` +
        missingNames.slice(0, 6).join(", ") +
        (missingNames.length > 6 ? ", …" : ""),
      reason:
        "Test memanggil `route('nama')` yang tidak ada di routes/ → RouteNotDefinedException saat test jalan (rute berganti nama/hapus, test tak ikut diperbarui).",
      suggestion:
        "Daftarkan route-nya atau betulkan nama di test; hapus test yang menguji fitur yang sudah dihapus.",
    });
  }

  // 6. Test gagal NYATA dari eksekusi suite (hanya bila NEXUS_QA_TEST=1).
  for (const tf of testFailures) {
    gaps.push({
      ...tf,
      message:
        `Suite uji (dijalankan) menghasilkan kegagalan — ${tf.evidence}: ` +
        tf.files.slice(0, 6).join(", "),
    });
  }

  // Tulis ledger + render view (gagal-diam).
  let bucketInfo = "";
  try {
    await ledger.reconcileLedger({
      root,
      dirRel: TESTING_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: TESTING_DIR_REL,
      title: "Testing/E2E Gap Ledger",
      notes:
        "Checktype kualitas uji & perilaku (no-test-harness, orphan-tests, empty-tests, controller-untested, hollow-test, no-ci, stale-test, test-failure) yang masih terbuka, digrup lintas project.",
    });
    bucketInfo = path.join(TESTING_DIR_REL, "gaps.md");
  } catch (_) {
    /* bucket corrupt → tetap kembalikan findings */
  }

  // Findings dari gaps + pointer ledger.
  const findings = gaps.map((g) => ({
    severity: g.severity,
    message: g.message,
    file: g.files[0],
    rationale: g.reason,
    recommendation: g.suggestion,
  }));
  if (gaps.length && bucketInfo) {
    findings.push({
      severity: "INFO",
      message: `Ledger uji: ${gaps.length} checktype terbuka · detail di ${bucketInfo} (atau \`nexus gaps\`).`,
      file: bucketInfo,
    });
  }
  if (!findings.length) {
    findings.push({
      severity: "SUCCESS",
      message: `Posture uji sehat: harness ${[...harness].join(", ")}, ${testFiles.length} file test, ${ctrlTotal - untested.length}/${ctrlTotal} controller terlindungi, CI aktif.`,
      file: "tests/",
    });
  }
  return findings.slice(0, 10);
}

module.exports = {
  scan,
  // Pipeline Scanner LLM (Tahap 2): manifest `llm:true` + id rulebook ini.
  getRulebookId: () => "testing",
  controllerBaseName,
  detectHarness,
  collectTestFiles,
  findUntestedControllers,
  findHollowTests,
  detectCI,
  ASSERT_TOKEN,
  collectDefinedRouteNames,
  findStaleTestRoutes,
  parseTestOutput,
  detectTestCommand,
  runTestsIfEnabled,
  REPO_ROOT,
  TESTING_DIR_REL,
  LEDGER_JSONL_REL,
  LEDGER_MD_REL,
};
