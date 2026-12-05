/**
 * 🧪 TDD Fixtures: qa-page-health-scanner — auditor mutu halaman.
 *
 * Dijamin tes ini (semua offline & deterministik; TIDAK menyalakan server):
 *   1. `normalizeMessage` menstabilkan pesan (buang path/angka) → sidik-jari kokoh.
 *   2. `extractAppLocation` mengambil file:line APLIKASI (bukan vendor) & merelatifkan.
 *   3. `parseLaravelLog` memisahkan level masalah dari INFO/DEBUG, menghitung jumlah,
 *      memetakan CRITICAL/WARNING, menangkap kelas exception.
 *   4. `analyzeRoutes` mengekstrak nama rute (incl. resource), class@method, Route::view.
 *   5. `scan()` end-to-end ke sebuah project palsu → bucket qa.jsonl berisi kinds yang
 *      diharapkan; repo asli TIDAK tersentuh; L3 mati secara default (tanpa page-probe).
 *   6. Rekonsiliasi: gejala yang hilang pada run kedua keluar dari bucket & masuk
 *      resolved.jsonl; `at` pertama dipertahankan.
 *   7. `renderQaView` menghasilkan bacaan yang jelas + status sehat saat kosong.
 *   8. Terdaftar di manifest dengan izin write_memory_bucket.
 *
 * Penulis hanya menyentuh temp dir.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const Q = require("../../agent/tools/scanners/qa-page-health-scanner");
const {
  normalizeMessage,
  extractAppLocation,
  parseLaravelLog,
  analyzeRoutes,
  reconcileQa,
  renderQaView,
  scan,
  QA_JSONL_REL,
  QA_MD_REL,
  RESOLVED_REL,
  REPO_ROOT,
} = Q;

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-qa-"));

  console.log("\n— 1. normalizeMessage: sidik-jari stabil —");
  const n1 = normalizeMessage(
    "require(C:\\proj\\routes\\api.php): Failed to open stream 42",
  );
  const n2 = normalizeMessage(
    "require(C:\\other\\routes\\api.php): Failed to open stream 77",
  );
  check(
    "path absolut & angka dinormalkan → dua bug sama bertemu",
    n1 === n2 && n1.includes("<path>") && !/\d/.test(n1),
    `${n1} || ${n2}`,
  );

  console.log("\n— 2. extractAppLocation: vendor dibuang, app direlatifkan —");
  const loc = extractAppLocation(
    "Error at C:/proj/app/Http/Controllers/Bar.php:42 [#0 C:/proj/vendor/x.php(1): y]",
    "C:/proj",
  );
  check(
    "frame aplikasi (bukan vendor) diambil & direlatifkan",
    loc === "app/Http/Controllers/Bar.php:42",
    String(loc),
  );
  check(
    "hanya vendor → tidak ada lokasi aplikasi",
    extractAppLocation("at C:/proj/vendor/y.php(9)", "C:/proj") === null,
  );

  console.log("\n— 3. parseLaravelLog: level & agregasi —");
  const log = [
    '[2026-10-20 10:00:00] local.ERROR: Class "App\\Models\\Foo" not found {"exception":"[object] (Error(code: 0): Class not found at C:/proj/app/Foo.php:42)"}',
    "[stacktrace]",
    "#0 C:/proj/vendor/l.php(1): m",
    "[2026-10-20 10:00:01] local.INFO: Server running on 127.0.0.1:8000",
    "[2026-10-20 10:00:02] local.WARNING: Deprecated: strpos(): Passing null at C:/proj/app/Legacy.php:10",
  ].join("\n");
  const aggs = parseLaravelLog(log, "C:/proj");
  check(
    "INFO diabaikan, ERROR+WARNING dihitung",
    aggs.length === 2,
    JSON.stringify(aggs.map((a) => a.level)),
  );
  const err = aggs.find((a) => a.level === "ERROR");
  check(
    "ERROR → CRITICAL + kelas exception + lokasi",
    err &&
      err.severity === "CRITICAL" &&
      err.exceptionClass === "Error" &&
      err.location === "app/Foo.php:42",
    JSON.stringify(err),
  );
  const warn = aggs.find((a) => a.level === "WARNING");
  check("WARNING → severity WARNING", warn && warn.severity === "WARNING");

  console.log("\n— 4. analyzeRoutes: nama, class\@method, Route::view —");
  const rp = path.join(tmp, "routes");
  w(
    path.join(rp, "web.php"),
    `<?php\nuse App\\Http\\Controllers\\TokenController;\nRoute::get('/tokens',[TokenController::class,'index'])->name('tokens.index');\nRoute::get('/x','HomeController@list');\nRoute::view('/about','pages.about');\nRoute::resource('posts', App\\Http\\Controllers\\PostController::class);\n`,
  );
  const rt = await analyzeRoutes(tmp.replace(/\\/g, "/"));
  check(
    "name eksplisit + turunan resource tertangkap",
    rt.names.has("tokens.index") && rt.names.has("posts.store"),
    JSON.stringify([...rt.names]),
  );
  check(
    "dua bentuk class@method diekstrak",
    rt.actions.some(
      (a) => a.cls === "TokenController" && a.method === "index",
    ) &&
      rt.actions.some((a) => a.cls === "HomeController" && a.method === "list"),
    JSON.stringify(rt.actions),
  );
  check(
    "Route::view target tertangkap",
    rt.views.some((v) => v.template === "pages.about"),
    JSON.stringify(rt.views),
  );

  console.log(
    "\n— 5. scan() end-to-end ke project palsu (bucket di temp root) —",
  );
  const root2 = path.join(tmp, "hub");
  const proj = path.join(root2, "probe-app");
  const P = (rel, c) => w(path.join(proj, rel), c);
  P(
    "app/Http/Controllers/TokenController.php",
    "<?php\nclass TokenController extends Controller { public function index(){} public function store(){} }",
  );
  P(
    "app/Http/Controllers/DebugThing.php",
    "<?php\nclass DebugThing { public function go(){ dd($this->x); } }",
  );
  P(
    "app/Http/Controllers/EnvThing.php",
    "<?php\nclass EnvThing { public function k(){ return env('APP_KEY'); } }",
  );
  P(
    "app/Livewire/DashBox.php",
    "<?php\nclass DashBox extends Component { public $count = 0; public function refresh(){} public function render(){ return view('livewire.dash-box'); } }",
  );
  P(
    "resources/views/welcome.blade.php",
    `<div>@include('sections.hero') {{ route('nope') }} {{ route('tokens.index') }} <livewire:ghost /></div>`,
  );
  // Anti-FP: `$request->route('token')` = aksesor parameter rute Breeze, BUKAN helper
  // route() global → tidak boleh memicu undefined-route untuk topic 'token'.
  P(
    "resources/views/auth/reset-password.blade.php",
    `<form method="POST" action="{{ route('tokens.index') }}">@csrf<input type="hidden" name="token" value="{{ $request->route('token') }}"></form>`,
  );
  P(
    "resources/views/livewire/dash-box.blade.php",
    `<button wire:click="go">x</button><input wire:model="count">`,
  );
  P(
    "routes/web.php",
    `<?php\nuse App\\Http\\Controllers\\TokenController;\nRoute::get('/tokens',[TokenController::class,'index'])->name('tokens.index');\nRoute::get('/zz','Ghost@boot');\nRoute::view('/about','pages.about');\n`,
  );
  P(
    "storage/logs/laravel.log",
    '[2026-10-20 10:00:00] local.ERROR: Class "App\\Models\\Foo" not found {"exception":"[object] (Error(code: 0): not found at ' +
      proj.replace(/\\/g, "/") +
      '/app/Foo.php:42)"}',
  );
  // gejala baru hasil penebalan: csrf / method-form / view controller hilang
  P(
    "resources/views/create.blade.php",
    `<form method="post" action="/tokens"><input name="u"></form>`,
  );
  P(
    "resources/views/edit.blade.php",
    `<form method="delete" action="/tokens/1"><button>x</button></form>`,
  );
  P(
    "app/Http/Controllers/PageController.php",
    "<?php\nclass PageController { public function show(){ return view('pages.missing'); } }",
  );

  const realQa = path.join(REPO_ROOT, QA_JSONL_REL);
  const realBefore = fs.existsSync(realQa)
    ? fs.readFileSync(realQa, "utf8")
    : null;

  const f1 = await scan(proj, { root: root2 });
  const rows1 = fs
    .readFileSync(path.join(root2, QA_JSONL_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const kinds = new Set(rows1.map((r) => r.kind));
  for (const want of [
    "runtime-error",
    "route-method-missing",
    "missing-view",
    "undefined-route",
    "wire-missing",
    "debug-leftover",
    "env-in-code",
    "missing-component",
    "form-missing-csrf",
    "form-method-broken",
    "controller-view-missing",
  ])
    check(`gejala '${want}' terdeteksi`, kinds.has(want), [...kinds].join(","));
  check(
    "->route('token') BUKAN rute global (anti-FP reset-password Breeze)",
    !rows1.some((r) => r.kind === "undefined-route" && r.topic === "token"),
    JSON.stringify(
      rows1.filter((r) => r.kind === "undefined-route").map((r) => r.topic),
    ),
  );
  check(
    "L3 mati secara default (tak ada page-probe-fail)",
    !kinds.has("page-probe-fail"),
  );
  check(
    "temuan audit dibatasi (ringkas, tak membanjiri)",
    f1.length > 0 && f1.length <= 10,
    String(f1.length),
  );
  check(
    "temuan menyebut qa.md & cara membuka bucket",
    f1.some(
      (f) =>
        (f.recommendation || "").includes("nexus qa-gaps") ||
        (f.message || "").includes("qa.md"),
    ),
  );
  check(
    "bucket repo asli TIDAK tersentuh scan temp",
    (fs.existsSync(realQa) ? fs.readFileSync(realQa, "utf8") : null) ===
      realBefore,
  );

  console.log(
    "\n— 5b. recency: entri log basi → STALE/INFO; entri baru → tetap CRITICAL —",
  );
  // Baseline build = mtime terbaru sumber project. Dikunci ke 2026-01-01 lewat
  // utimesSync supaya tes deterministik (tak ikut jam nyata).
  const rootR = path.join(tmp, "hub-recency");
  const projR = path.join(rootR, "recency-app");
  const PR = (rel, c) => w(path.join(projR, rel), c);
  PR(
    "app/Http/Controllers/WidgetController.php",
    "<?php\nclass WidgetController {}",
  );
  const baseT = new Date("2026-01-01T00:00:00");
  fs.utimesSync(
    path.join(projR, "app/Http/Controllers/WidgetController.php"),
    baseT,
    baseT,
  );
  const pj = projR.replace(/\\/g, "/");
  PR(
    "storage/logs/laravel.log",
    '[2025-12-01 09:00:00] local.ERROR: Class "App\\Models\\Ghost" not found {"exception":"[object] (Error(code: 0): not found at ' +
      pj +
      '/app/Ghost.php:1)"}\n' +
      '[2026-06-01 09:00:00] local.ERROR: Class "App\\Models\\Fresh" not found {"exception":"[object] (Error(code: 0): not found at ' +
      pj +
      '/app/Fresh.php:2)"}',
  );
  await scan(projR, { root: rootR });
  const rowsR = fs
    .readFileSync(path.join(rootR, QA_JSONL_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const staleRow = rowsR.find(
    (r) => r.kind === "runtime-error" && r.topic.includes("Ghost"),
  );
  const freshRow = rowsR.find(
    (r) => r.kind === "runtime-error" && r.topic.includes("Fresh"),
  );
  check(
    "entri log lebih tua dari build → severity INFO + penanda stale",
    !!staleRow && staleRow.severity === "INFO" && staleRow.stale === true,
    JSON.stringify(staleRow),
  );
  check(
    "entri log lebih baru dari build → tetap CRITICAL, tanpa penanda",
    !!freshRow && freshRow.severity === "CRITICAL" && freshRow.stale === false,
    JSON.stringify(freshRow),
  );

  console.log("\n— 6. rekonsiliasi: gejala hilang → keluar bucket + riwayat —");
  // Tulis ulang welcome.blade supaya tak lagi memanggil route('nope') & <livewire:ghost>.
  P(
    "resources/views/welcome.blade.php",
    `<div>@include('sections.hero') {{ route('tokens.index') }}</div>`,
  );
  const at2 = "2026-10-25T00:00:00.000Z";
  const remaining = rows1
    .filter(
      (r) => r.kind !== "undefined-route" && r.kind !== "missing-component",
    )
    .map((r) => ({
      topic: r.topic,
      kind: r.kind,
      severity: r.severity,
      codeFile: r.codeFile,
      detail: r.code,
    }));
  const rec2 = await reconcileQa("probe-app", remaining, at2, root2);
  const rows2 = fs
    .readFileSync(path.join(root2, QA_JSONL_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  check(
    "undefined-route & missing-component tidak lagi ada di bucket",
    !rows2.some(
      (r) => r.kind === "undefined-route" || r.kind === "missing-component",
    ),
    rows2.map((r) => r.kind).join(","),
  );
  check(
    "keduanya tercatat sebagai resolved",
    rec2.resolved === 2,
    JSON.stringify(rec2),
  );
  const resolved = fs
    .readFileSync(path.join(root2, RESOLVED_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  check(
    "resolved.jsonl menyimpan yang tertutup",
    resolved.some((r) => r.kind === "undefined-route") &&
      resolved.some((r) => r.kind === "missing-component"),
  );

  console.log("\n— 7. renderQaView: bacaan + status sehat —");
  await renderQaView(root2);
  const md = fs.readFileSync(path.join(root2, QA_MD_REL), "utf8");
  check(
    "header menunjuk file mesin yang benar (qa.jsonl)",
    md.includes("`qa.jsonl`") && md.includes("QA Page-Health Bucket"),
  );
  check(
    "menyatakan ditimpa tiap audit (tanpa centangan manual)",
    md.includes("ditimpa tiap audit") && !md.includes("- [ ]"),
  );
  check(
    "tabel prioritas punya kolom Berat & Project",
    md.includes("| Gejala | Jenis | Berat | Project |"),
  );
  fs.writeFileSync(path.join(root2, QA_JSONL_REL), "");
  await renderQaView(root2);
  const mdClean = fs.readFileSync(path.join(root2, QA_MD_REL), "utf8");
  check(
    "bucket kosong → melapor sehat",
    mdClean.includes("Status: sehat") && !mdClean.includes("| Gejala |"),
  );

  console.log("\n— 8. registrasi manifest —");
  const man = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "agent", "tools", "scanners", "manifest.json"),
      "utf8",
    ),
  );
  const entry = man.scanners.find((s) => s.name === "qa-page-health-scanner");
  check(
    "scanner terdaftar dengan izin write_memory_bucket",
    !!entry && entry.permissions.includes("write_memory_bucket"),
    JSON.stringify(entry),
  );

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(
    failures === 0
      ? "\n✅ QaPageHealth Test Passed!\n"
      : `\n❌ QaPageHealth: ${failures} kegagalan\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
