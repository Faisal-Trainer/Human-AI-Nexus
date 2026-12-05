/**
 * 🧪 TDD Fixtures: testing-e2e-scanner — auditor posture pengujian (bot Office).
 *
 * Dijamin tes ini (semua offline & deterministik; TIDAK menjalankan test):
 *   1. `controllerBaseName` membuang folder/.php/akhiran "Controller".
 *   2. `ASSERT_TOKEN` mengenali assertion nyata & menolak kerangka kosong.
 *   3. `collectTestFiles` menemukan file test pada project palsu.
 *   4. Project tanpa apa pun → temuan CRITICAL (nol harness, nol test).
 *   5. Harness + test hampa + controller tak tersentuh → WARNING assertion & coverage.
 *   6. Project sehat (harness, test berisi, controller terlindungi, CI ada) → SUCCESS.
 *   7. Terdaftar di manifest sebagai bot (read_files + write_memory_bucket), roster aktif = 7.
 *   8. Menulis ledger gaps/testing (rekonsiliasi per project) + merender view; gap
 *      yang hilang antar-run dipindah ke resolved.jsonl.
 *
 * Penulis hanya menyentuh temp dir — tiap scan dikirim options.root ke tmp agar
 * bucket TIDAK pernah mengotori repo nyata.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const T = require("../../agent/tools/scanners/testing-e2e-scanner");
const {
  scan,
  controllerBaseName,
  collectTestFiles,
  detectHarness,
  ASSERT_TOKEN,
} = T;

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const w = (p, c) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
};

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-test-e2e-"));

  console.log("\n— 1. controllerBaseName —");
  check(
    "ProfileController → Profile",
    controllerBaseName("app/Http/Controllers/ProfileController.php") ===
      "Profile",
  );
  check(
    "UserController → User",
    controllerBaseName("app/Http/Controllers/UserController.php") === "User",
  );
  check(
    "Controller (basa) → string kosong",
    controllerBaseName("app/Http/Controllers/Controller.php") === "",
  );

  console.log("\n— 2. ASSERT_TOKEN —");
  check(
    "mengenali $this->assertStatus(200)",
    ASSERT_TOKEN.test("$this->assertStatus(200);"),
  );
  check("mengenali expect(...)", ASSERT_TOKEN.test("expect(x).toBe(1)"));
  check(
    "menolak kerangka tanpa assertion",
    !ASSERT_TOKEN.test("public function test_bare() { // TODO }"),
  );

  console.log("\n— 3. collectTestFiles —");
  const p3 = path.join(tmp, "probe-collect");
  w(path.join(p3, "tests/Feature/UserTest.php"), "<?php class UserTest {}\n");
  w(path.join(p3, "src/app.test.js"), "it('x',()=>{});\n");
  const found = await collectTestFiles(p3.replace(/\\/g, "/"));
  check(
    "menemukan *.Test.php dan *.test.js",
    found.some((f) => f.endsWith("UserTest.php")) &&
      found.some((f) => f.endsWith("app.test.js")),
    JSON.stringify(found),
  );

  console.log("\n— 4. project kosong → CRITICAL —");
  const p4 = path.join(tmp, "probe-empty");
  fs.mkdirSync(p4, { recursive: true });
  const f4 = await scan(p4, { root: tmp });
  check(
    "temuan pertama CRITICAL tanpa harness/test",
    f4.some((f) => f.severity === "CRITICAL"),
    JSON.stringify(f4.map((f) => f.severity)),
  );

  console.log("\n— 5. harness + test hampa + controller —");
  const p5 = path.join(tmp, "probe-hollow");
  w(
    path.join(p5, "composer.json"),
    JSON.stringify({ "require-dev": { "phpunit/phpunit": "^11" } }),
  );
  w(
    path.join(p5, "tests/Feature/BareTest.php"),
    "<?php\nclass BareTest {\n  public function test_bare() { // TODO }\n}\n",
  );
  w(
    path.join(p5, "app/Http/Controllers/FooController.php"),
    "<?php\nclass FooController {}\n",
  );
  const f5 = await scan(p5, { root: tmp });
  const msgs5 = f5.map((f) => f.message).join(" | ");
  check(
    "WARNING test tanpa assertion",
    f5.some(
      (f) =>
        f.severity === "WARNING" &&
        /assertion/i.test(f.message) &&
        /BareTest/.test(f.message),
    ),
    msgs5,
  );
  check(
    "WARNING controller belum tersentuh test",
    f5.some((f) => /controller/i.test(f.message) && /Foo/.test(f.message)),
    msgs5,
  );
  check(
    "bukan CRITICAL (harness ada)",
    !f5.some((f) => f.severity === "CRITICAL"),
    msgs5,
  );

  console.log("\n— 6. project sehat → SUCCESS —");
  const p6 = path.join(tmp, "probe-healthy");
  w(
    path.join(p6, "composer.json"),
    JSON.stringify({ "require-dev": { "phpunit/phpunit": "^11" } }),
  );
  w(
    path.join(p6, "tests/Feature/UserTest.php"),
    "<?php\nclass UserTest {\n  public function test_index() { $r=$this->get('/user'); $r->assertStatus(200); }\n}\n// UserController\n",
  );
  w(
    path.join(p6, "app/Http/Controllers/UserController.php"),
    "<?php\nclass UserController {}\n",
  );
  w(
    path.join(p6, ".github/workflows/ci.yml"),
    "name: ci\non: push\njobs: t: { runs-on: ubuntu-latest }\n",
  );
  const harness6 = await detectHarness(p6, p6.replace(/\\/g, "/"));
  check("harness phpunit terdeteksi", harness6.has("phpunit"));
  const f6 = await scan(p6, { root: tmp });
  check(
    "tepat satu temuan SUCCESS",
    f6.length === 1 && f6[0].severity === "SUCCESS",
    JSON.stringify(f6.map((f) => f.severity)),
  );

  console.log("\n— 7. registrasi manifest + roster 7 bot —");
  const man = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "../../agent/tools/scanners/manifest.json"),
      "utf8",
    ),
  );
  const entry = man.scanners.find((s) => s.name === "testing-e2e-scanner");
  check(
    "testing-e2e-scanner terdaftar",
    !!entry && entry.entrypoint === "testing-e2e-scanner.js",
  );
  check(
    "izin read_files + write_memory_bucket (v0.2 menulis ledger)",
    !!entry &&
      entry.permissions.includes("read_files") &&
      entry.permissions.includes("write_memory_bucket"),
    JSON.stringify(entry && entry.permissions),
  );
  check(
    "roster aktif = 9 bot",
    man.scanners.length === 9,
    `dapat ${man.scanners.length}: ${man.scanners.map((s) => s.name).join(", ")}`,
  );

  console.log("\n— 8. ledger gaps/testing + rekonsiliasi per project —");
  const readJsonl = (p) =>
    fs.existsSync(p)
      ? fs
          .readFileSync(p, "utf8")
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch (_) {
              return null;
            }
          })
          .filter(Boolean)
      : [];
  const cb = path.join(tmp, "cb");
  const ledRel = path.join("memory", "operational", "gaps", "testing");
  const cp = path.join(tmp, "closure-proj");
  w(
    path.join(cp, "composer.json"),
    JSON.stringify({ "require-dev": { "phpunit/phpunit": "^11" } }),
  );
  w(
    path.join(cp, "tests/Feature/BareTest.php"),
    "<?php\nclass BareTest {\n  public function test_bare() { // TODO }\n}\n",
  );
  await scan(cp, { root: cb });
  const led1 = readJsonl(path.join(cb, ledRel, "ledger.jsonl"));
  check(
    "ledger.jsonl ditulis ke root bucket",
    fs.existsSync(path.join(cb, ledRel, "ledger.jsonl")),
  );
  check(
    "baris hollow-test utk project closure-proj tercatat",
    led1.some((e) => e.project === "closure-proj" && e.kind === "hollow-test"),
    JSON.stringify(led1.map((e) => e.kind)),
  );
  const viewPath = path.join(cb, ledRel, "gaps.md");
  check(
    "view gaps.md dirender memuat checktype",
    fs.existsSync(viewPath) &&
      fs.readFileSync(viewPath, "utf8").includes("hollow-test"),
  );

  // Run kedua: test diisi assertion → hollow-test tak muncul lagi → harus diarsip.
  w(
    path.join(cp, "tests/Feature/BareTest.php"),
    "<?php\nclass BareTest {\n  public function test_ok() { $this->assertStatus(200); }\n}\n",
  );
  await scan(cp, { root: cb });
  const led2 = readJsonl(path.join(cb, ledRel, "ledger.jsonl"));
  const res2 = readJsonl(path.join(cb, ledRel, "resolved.jsonl"));
  check(
    "hollow-test hilang dari ledger aktif",
    !led2.some((e) => e.project === "closure-proj" && e.kind === "hollow-test"),
    JSON.stringify(led2.map((e) => e.kind)),
  );
  check(
    "hollow-test dipindah ke resolved.jsonl",
    res2.some((e) => e.project === "closure-proj" && e.kind === "hollow-test"),
    JSON.stringify(res2.map((e) => e.kind)),
  );

  console.log("\n— 9. Functional: stale-test + parser output + guard runner —");
  const {
    collectDefinedRouteNames,
    findStaleTestRoutes,
    parseTestOutput,
    runTestsIfEnabled,
  } = T;
  const p9 = path.join(tmp, "probe-stale");
  w(
    path.join(p9, "routes/web.php"),
    "<?php\nuse App\\Http\\Controllers\\TokenController;\nRoute::get('/t',[TokenController::class,'index'])->name('tokens.index');\n",
  );
  w(
    path.join(p9, "tests/Feature/TokenTest.php"),
    "<?php\nclass TokenTest { public function t(){ $this->get(route('tokens.index')); $this->post(route('gone.away')); } }\n",
  );
  const defined9 = await collectDefinedRouteNames(p9.replace(/\\/g, "/"));
  check(
    "nama rute terdaftar tertangkap",
    defined9.has("tokens.index"),
    JSON.stringify([...defined9]),
  );
  const stale9 = await findStaleTestRoutes(
    p9,
    ["tests/Feature/TokenTest.php"],
    defined9,
  );
  check(
    "stale: hanya route nonterdaftar ('gone.away') dilaporkan",
    stale9.length === 1 &&
      stale9[0].names.includes("gone.away") &&
      !stale9[0].names.includes("tokens.index"),
    JSON.stringify(stale9),
  );
  check(
    "guard: tanpa rute terdefinisi → tidak menuduh (hindari false-positive)",
    (await findStaleTestRoutes(p9, ["tests/Feature/TokenTest.php"], new Set()))
      .length === 0,
  );
  const phpFail = parseTestOutput(
    "OK but...\nTests: 10, Assertions: 20, Failures: 2",
  );
  check(
    "parser phpunit: tangkap Failures: 2",
    phpFail.failed && phpFail.failures === 2,
    JSON.stringify(phpFail),
  );
  check(
    "parser pest: baris FAIL → failed",
    parseTestOutput("FAIL  Tests\\\\Feature\\\\FooTest\n  ✕ it adds").failed,
  );
  const clean = parseTestOutput("\nOK (10 tests)\n");
  check("parser bersih → failed false", !clean.failed, JSON.stringify(clean));
  check(
    "parser error fatal → errored",
    parseTestOutput("FATAL ERROR: Cannot find module 'x'").errored,
  );

  delete process.env.NEXUS_QA_TEST;
  check(
    "runner default MATI (flag off → [])",
    (await runTestsIfEnabled(p9, new Set(["phpunit"]))).length === 0,
  );
  process.env.NEXUS_QA_TEST = "1";
  check(
    "runner TOLAK target read-only tests/sandboxes",
    (await runTestsIfEnabled("C:/x/tests/sandboxes/foo", new Set(["phpunit"])))
      .length === 0,
  );
  delete process.env.NEXUS_QA_TEST;

  console.log("");
  if (failures) {
    console.error(`❌ TestingE2E Test FAILED (${failures} check gagal)`);
    process.exit(1);
  }
  console.log("✅ TestingE2E Test Passed!");
})();
