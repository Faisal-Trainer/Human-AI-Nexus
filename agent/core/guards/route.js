/**
 * 🧩 Route (web.php) guards + gate validators — deterministik, tanpa LLM.
 * ctx pipeline: { code, existingLivewire } dengan host { rootPath, log }.
 */

const fs = require("fs");
const path = require("path");
const fg = require("fast-glob");
const {
  parseLaravelRoutes,
  analyzeControllerAuth,
  inspectLaravelRouteCollection,
} = require("../../tools/lib/php-analyzer");
const { normalizeAccessControl } = require("../blueprintHints");

/**
 * Full-page components need an HTML shell: inject
 * #[\Livewire\Attributes\Layout('layouts.app')] when the app layout exists
 * and the component has no Layout attribute yet. Idempotent, best-effort.
 */
function ensureFullPageLayout(className, host = {}) {
  try {
    const rootPath = host.rootPath;
    if (!rootPath) return;
    const layoutExists = fs.existsSync(
      path.join(rootPath, "resources", "views", "layouts", "app.blade.php"),
    );
    if (!layoutExists) return;
    const file = path.join(rootPath, "app", "Livewire", `${className}.php`);
    if (!fs.existsSync(file)) return;
    const src = fs.readFileSync(file, "utf8");
    if (/Attributes\\Layout|\#\[\s*Layout/i.test(src)) return; // already set
    const patched = src.replace(
      /^(\s*(?:final\s+|abstract\s+)?class\s+[A-Za-z0-9_]+)/m,
      "#[\\Livewire\\Attributes\\Layout('layouts.app')]\n$1",
    );
    if (patched !== src) fs.writeFileSync(file, patched);
  } catch {
    /* layout injection is best-effort — never block route generation */
  }
}

/**
 * Deterministic heal: rewrite routes that render Livewire Blade rawly —
 * `Route::get('/x', fn() { return view('livewire.x'); })` bypasses the
 * component class entirely, so render() never runs and every view variable
 * is undefined at runtime (HTTP 500). Rewritten to Livewire full-page
 * component routes: `Route::get('/x', \App\Livewire\X::class)` (Livewire 4
 * invokable-route form — Route::view does NOT resolve page components).
 * Runs on POST-processed output so stale global-cache generations (which
 * were prompted with the old anti-pattern) are healed instead of trusted.
 */
const healLivewireRoutes = {
  id: "livewire-route-heal",
  fields: ["code"],
  run(ctx, host = {}) {
    const existingLivewire = ctx.existingLivewire || [];
    let code = ctx.code;
    const byKebab = new Map(existingLivewire.map((c) => [c.kebab, c]));
    let healed = 0;

    const toFullPage = (routePath, kebab) => {
      const comp = byKebab.get(kebab);
      if (!comp) return null; // unknown class — hard gate will reject below
      if (routePath.includes("{") || routePath.includes(":")) return null; // full-page routes can't bind params
      healed++;
      ensureFullPageLayout(comp.className, host);
      return `Route::get('${routePath}', \\${comp.fullClass}::class)`;
    };

    // A) closure form: Route::get('/p', function () { return view('livewire.x'); })
    // NOTE: trailing \) consumes the OUTER Route::get(...) paren so the
    // replacement (which already closes Route::get) stays balanced.
    code = code.replace(
      /Route::get\(\s*(['"])((?:(?!\1).)*)\1\s*,\s*(?:function\s*\([^)]*\)|fn\s*\([^)]*\))\s*\{\s*(?:return\s+)?view\(\s*(['"])livewire\.([a-z0-9_-]+)\3\s*\)\s*;?\s*\}\s*\)/gi,
      (m, q1, routePath, q3, kebab) => toFullPage(routePath, kebab) || m,
    );

    // B) arrow form: Route::get('/p', fn() => view('livewire.x'))
    code = code.replace(
      /Route::get\(\s*(['"])((?:(?!\1).)*)\1\s*,\s*fn\s*\([^)]*\)\s*=>\s*view\(\s*(['"])livewire\.([a-z0-9_-]+)\3\s*\)\s*\)/gi,
      (m, q1, routePath, q3, kebab) => toFullPage(routePath, kebab) || m,
    );

    // C) Route::view('/p', 'livewire.x') string-view form → component class
    code = code.replace(
      /Route::view\(\s*(['"])((?:(?!\1).)*)\1\s*,\s*(['"])livewire\.([a-z0-9_-]+)\3\s*\)/gi,
      (m, q1, routePath, q3, kebab) => toFullPage(routePath, kebab) || m,
    );

    // D) LEGACY heal output Route::view('/p', \App\Livewire\X::class) → Route::get.
    //    Livewire 4 full-page komponen hanya di-resolve lewat route invokable
    //    (HandlesPageComponents::__invoke); Route::view melimpahkan class string ke
    //    view finder → "View [App\Livewire\X] not found" (HTTP 500) — temuan
    //    metrics harness 2026-10-14 pada url-shortener-app.
    const byClass = new Map(existingLivewire.map((c) => [c.className, c]));
    code = code.replace(
      /Route::view\(\s*(['"])((?:(?!\1).)*)\1\s*,\s*\\?App\\Livewire\\([A-Za-z0-9_]+)::class/gi,
      (m, q1, routePath, cls) => {
        const comp = byClass.get(cls);
        if (!comp) return m; // unknown class — hard gate rejects below
        if (routePath.includes("{") || routePath.includes(":")) return m;
        healed++;
        ensureFullPageLayout(comp.className, host);
        return `Route::get('${routePath}', \\${comp.fullClass}::class`;
      },
    );

    ctx.code = code;
    if (healed > 0 && host.log) {
      host.log(
        `      🩹 Repaired ${healed} Livewire route(s): raw view('livewire.*') → Route::get(Component::class)`,
        "warning",
      );
    }
    return {
      ctx,
      changed: healed > 0,
      notes: healed > 0 ? [`healed ${healed} Livewire route(s)`] : [],
    };
  },
};

/**
 * HARD GATE detector: true if route code still renders Livewire templates
 * rawly (class bypass) or uses Route::view with a Class::class the Livewire 4
 * view finder cannot resolve as a page component.
 */
function hasRawLivewireViewRoutes(code) {
  return (
    /view\(\s*['"]livewire\./i.test(code) ||
    /Route::view\(\s*(['"])(?:(?!\1).)*\1\s*,\s*\\?[A-Za-z][A-Za-z0-9_\\]*::class/i.test(
      code,
    )
  );
}

/**
 * Gate: true when a view() call points at a Blade file that does not exist
 * on disk (welcome is always allowed).
 */
function hasNonExistentViews(code, rootPath) {
  const viewMatches = code.match(/view\(\s*['"]([^'"]+)['"]\s*(\)|,)/g);
  if (!viewMatches) return false;
  const viewsDir = path.join(rootPath, "resources", "views");
  for (const m of viewMatches) {
    const match = m.match(/view\(\s*['"]([^'"]+)['"]/);
    if (!match) continue;
    const vName = match[1];
    if (vName === "welcome") continue;
    const vPath = path.join(
      viewsDir,
      `${vName.replace(/\./g, path.sep)}.blade.php`,
    );
    if (!fs.existsSync(vPath)) {
      return true; // Found a view() call to a non-existent view file!
    }
  }
  return false;
}

/**
 * HARD GATE: routes pointing at a Controller class that was never generated
 * crash Laravel at boot with "Invalid route action" (todo-app-realtime case),
 * killing migrate + route:list + the whole project. Returns the short class
 * names referenced in the code but missing on disk.
 */
function findPhantomControllers(code, existingControllers) {
  const known = new Set(
    (existingControllers || []).map((fq) => fq.split("\\").pop()),
  );
  const refs = new Set();
  const patterns = [
    /([A-Za-z0-9_\\]*Controller)::class/g,
    /['"]([A-Za-z0-9_\\]+Controller)(?:@[A-Za-z0-9_]+)?['"]/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) {
      const short = m[1].split("\\").pop();
      if (short && !known.has(short)) refs.add(short);
    }
  }
  return [...refs];
}

/**
 * Counterpart of findPhantomControllers for Livewire full-page routes:
 * `Route::get('/x', \App\Livewire\X::class)` where app/Livewire/X.php was
 * never generated (blueprint listed 5 components, only 3 got forged —
 * url-shortener-app 2026-10-31) crashes boot with the SAME
 * "Invalid route action" fatal, deadlock-dead: migrate, route:list and serve
 * all boot the router, so every downstream heal step fails too. Returns the
 * short component names referenced but missing from the roster.
 */
function findPhantomLivewireComponents(code, existingLivewire) {
  const known = new Set(
    (existingLivewire || [])
      .map((c) => (typeof c === "string" ? c : c.className))
      .filter(Boolean),
  );
  const refs = new Set();
  for (const m of code.matchAll(/App\\Livewire\\([A-Za-z0-9_]+)/g)) {
    const short = m[1];
    if (short === "Component") continue;
    if (!known.has(short)) refs.add(short);
  }
  return [...refs];
}

/**
 * Runtime fatal class found on url-shortener-app 2026-10-31: the engine
 * hardcodes `auth:sanctum` for API groups while laravel/sanctum is NOT a
 * template dependency — every API request died with
 * "Auth guard [sanctum] is not defined". Downgrade to the `auth` middleware
 * (default web guard, always defined) unless the package is really installed.
 */
function sanctumInstalled(rootPath) {
  try {
    return fs.existsSync(path.join(rootPath, "vendor", "laravel", "sanctum"));
  } catch {
    return false;
  }
}

function downgradeSanctumMiddleware(code, rootPath) {
  if (!code || !code.includes("auth:sanctum")) return code;
  if (sanctumInstalled(rootPath)) return code;
  return code
    .replace(/'auth:sanctum'/g, "'auth'")
    .replace(/"auth:sanctum"/g, '"auth"');
}

/**
 * Deterministic heal (url-shortener-app 2026-11-01): the LLM emits Livewire v2
 * legacy namespace `App\Http\Livewire\X` in routes/web.php `use` statements and
 * inline `::class` refs, but Livewire 4 stores page components in `App\Livewire\X`.
 * The router resolves the stale FQN → class not found → "Invalid route action"
 * boot fatal that deadlocks migrate:fresh / route:list / serve. Rewrite every
 * `App\Http\Livewire` occurrence to `App\Livewire`. Namespace-only: if the class
 * is genuinely absent from app/Livewire, findPhantomLivewireComponents + the
 * generation gate still handle it. Idempotent.
 */
function fixLivewireNamespace(code) {
  if (!code || !code.includes("App\\Http\\Livewire")) return code;
  return code.replace(/App\\Http\\Livewire/g, "App\\Livewire");
}

const livewireNamespaceHeal = {
  id: "livewire-namespace-heal",
  fields: ["code"],
  run(ctx, host = {}) {
    const out = fixLivewireNamespace(ctx.code);
    const changed = out !== ctx.code;
    ctx.code = out;
    return {
      ctx,
      changed,
      notes: changed ? ["App\\Http\\Livewire -> App\\Livewire"] : [],
    };
  },
};

const authSanctumFallback = {
  id: "auth-sanctum-fallback",
  fields: ["code"],
  run(ctx, host = {}) {
    const out = downgradeSanctumMiddleware(ctx.code, host.rootPath || "");
    const changed = out !== ctx.code;
    ctx.code = out;
    return {
      ctx,
      changed,
      notes: changed
        ? ["auth:sanctum -> auth (laravel/sanctum not installed)"]
        : [],
    };
  },
};

/**
 * FIX #13 — Gate orphaned Breeze auth tests (pilot url-shortener-app 2026-11-01).
 * Template selalu membawa scaffolding Breeze (routes/auth.php + tests/Feature/Auth/*
 * + ProfileTest) TETAPI project yang tidak men-wire auth (web.php tidak
 * `require .../auth.php`) membuat semua route auth tidak terdaftar -> GET /login
 * 302 (stub app), /register & password.* 404 -> 23 Feature test gagal. Engine
 * Skipping Breeze per desain, jadi test hantu harus di-gate supaya tdd_green jujur
 * (app code tetap utuh; regen re-copy template mengembalikan test). Deterministik.
 */
function isAuthScaffolded(rootPath) {
  try {
    for (const rf of ["routes/web.php", "bootstrap/app.php"]) {
      const p = path.join(rootPath, rf);
      if (
        fs.existsSync(p) &&
        /require[^;]*routes[\/\\]+auth\.php/i.test(fs.readFileSync(p, "utf8"))
      ) {
        return true;
      }
    }
  } catch {
    /* fail-safe: treat as not-scaffolded only on read error */
  }
  return false;
}

function gateAuthTests(rootPath) {
  if (isAuthScaffolded(rootPath)) return 0;
  let removed = 0;
  try {
    const authDir = path.join(rootPath, "tests", "Feature", "Auth");
    if (fs.existsSync(authDir)) {
      fs.rmSync(authDir, { recursive: true, force: true });
      removed++;
    }
    const profileTest = path.join(
      rootPath,
      "tests",
      "Feature",
      "ProfileTest.php",
    );
    if (fs.existsSync(profileTest)) {
      fs.rmSync(profileTest, { force: true });
      removed++;
    }
  } catch {
    /* best-effort gate — never block the pipeline */
  }
  return removed;
}

const authTestGate = {
  id: "auth-test-gate",
  fields: ["rootPath"],
  run(ctx, host = {}) {
    const rootPath = ctx.rootPath || host.rootPath || "";
    const gated = rootPath ? gateAuthTests(rootPath) : 0;
    return {
      ctx,
      changed: gated > 0,
      notes: gated > 0 ? [`gated ${gated} orphaned auth test path(s)`] : [],
    };
  },
};

/**
 * FIX #17 — RefreshDatabase for DB-backed home test (pilot url-shortener-app,
 * regen #10 2026-11-01). Contoh test bawaan (`tests/Feature/ExampleTest.php`)
 * GET '/' tanpa trait RefreshDatabase -> sqlite :memory: tanpa migrasi. Begitu
 * welcome.blade.php memuat komponen Livewire yang menyentuh DB di mount()
 * (mis. ShortUrl::find(null)), test gugur: "no such table: short_urls" — walau
 * app sehat (serve asli HOME 200). Guard ini menyuntikkan trait + import secara
 * deterministik HANYA saat home memang mount <livewire:...>. Idempoten.
 */
function ensureExampleTestRefreshDatabase(rootPath) {
  try {
    const welcome = path.join(
      rootPath,
      "resources",
      "views",
      "welcome.blade.php",
    );
    if (!fs.existsSync(welcome)) return false;
    if (!/<livewire[:\s]/i.test(fs.readFileSync(welcome, "utf8"))) return false;
    const testFile = path.join(rootPath, "tests", "Feature", "ExampleTest.php");
    if (!fs.existsSync(testFile)) return false;
    const src = fs.readFileSync(testFile, "utf8");
    // Sudah aktif (bukan komentar)? Jangan sentuh — idempoten.
    const activeRe =
      /^\s*(?:use\s+Illuminate\\Foundation\\Testing\\RefreshDatabase;|class\s+\w+[^{]*\{[^}]*?\buse\s+[^;]*RefreshDatabase[^;]*;)/ms;
    if (
      activeRe.test(src.replace(/\/\/\s*use[^\n]*RefreshDatabase[^\n]*/g, ""))
    )
      return false;
    let out = src;
    if (!/^use Illuminate\\Foundation\\Testing\\RefreshDatabase;/m.test(out)) {
      // Sisipkan import setelah statement `use ...;` terakhir (bukan `namespace;`).
      out = out.replace(
        /(^use [^\n]+;\s*\n)(?!(?:[ \t]*\n)*use )/m,
        `$1use Illuminate\\Foundation\\Testing\\RefreshDatabase;\n`,
      );
    }
    // Gunakan trait di body class: `class ExampleTest extends TestCase\n{` -> `{\n    use RefreshDatabase;`
    out = out.replace(
      /(class\s+\w+\s+extends\s+[\w\\]+\s*(?:implements\s+[\w\\,\s]+)?\s*\{)/m,
      "$1\n    use \\Illuminate\\Foundation\\Testing\\RefreshDatabase;\n",
    );
    if (out === src) return false;
    fs.writeFileSync(testFile, out, "utf8");
    return true;
  } catch {
    /* best-effort — never block the pipeline */
    return false;
  }
}

/**
 * FIX#59 — /dashboard yang hanya alias view('welcome') membuat halaman
 * dashboard tidak pernah menampilkan datanya sendiri (UX: "dashboard tidak
 * memperlihatkan data"). Bila dashboard.blade.php NYATA ada di disk dan
 * route /dashboard masih closure alias welcome -> ganti menjadi
 * view('dashboard'). Full-page Livewire komponen *-dashboard dipilih bila ada.
 * Pure terhadap isi kode; keberadaan berkas lewat opsi views/livewire.
 * Idempoten: setelah rewrite pola closure-alias tidak lagi cocok.
 */
function healDashboardRoute(code, opts = {}) {
  const views = Array.isArray(opts.views) ? opts.views : [];
  const livewire = Array.isArray(opts.livewire) ? opts.livewire : [];
  if (
    typeof code !== "string" ||
    !/Route::get\(\s*['"]\/dashboard['"]/.test(code)
  )
    return { code, changed: false };
  // sudah menunjuk view/kelas non-welcome -> aman (lazy melewati `;` body closure)
  const stmt = code.match(
    /Route::get\(\s*['"]\/dashboard['"](?:.(?!->name\('dashboard'\);))*.*?->name\('dashboard'\);/s,
  );
  if (!stmt) return { code, changed: false };
  if (!/return\s+view\(\s*['"]welcome['"]\s*\)/.test(stmt[0]))
    return { code, changed: false };
  const dashView = views.some(
    (v) => /^dashboard(\.blade)?(\.php)?$/i.test(v) || v === "dashboard",
  );
  const dashComp = livewire.find((c) =>
    /(^|-)dashboard($|-)/i.test(c.kebab || c.name || String(c)),
  );
  let replacement = null;
  if (dashComp) {
    const cls = (
      dashComp.className ||
      dashComp.name ||
      String(dashComp)
    ).replace(/^\//, "");
    replacement = `Route::get('/dashboard', \\App\\Livewire\\${cls}::class)->name('dashboard');`;
  } else if (dashView) {
    replacement = `Route::get('/dashboard', function () {\n    return view('dashboard');\n})->name('dashboard');`;
  }
  if (!replacement) return { code, changed: false };
  const out = code.replace(stmt[0], replacement);
  return { code: out, changed: out !== code };
}

const dashboardRouteHeal = {
  id: "route-dashboard-view-heal",
  fields: ["code", "views", "livewire"],
  run(ctx, host = {}) {
    const r = healDashboardRoute(ctx.code, ctx);
    if (!r.changed) return { ctx, changed: false };
    ctx.code = r.code;
    if (host.log)
      host.log(
        "      🩹 [FIX#59] /dashboard diarahkan ke view dashboard nyata",
        "warning",
      );
    return {
      ctx,
      changed: true,
      notes: ["/dashboard alias welcome -> view('dashboard')"],
    };
  },
};

// ── AUDIT#60 (QA-F/GA) — redirect engine /{shortCode} ════════════════
// Catch-all satu-segmen ber-param (`Route::get('/{shortCode}', ...)`) yang
// dihasilkan generator HANYA `return view('welcome')` — fitur INTI URL
// shortener (link pendek -> tujuan asli) mati total; audit eksternal P0.
// `rtRedirectLine` (FIX#31) hanya membuat route semacam ini bila HILANG,
// tidak menyembuhkan yang salah isi. Guard:Resolve model lewat kolom slug
// (nama param -> snake_case, unik-berbasis-tipe) dari blueprint.schema, kolom
// target regex url|href|link|destination|target (selalu BUKAN kolom slug itu
// sendiri), kolom counter integer (clicks/hits/visits/views) -> increment.
// Idempoten: closure berisi `\App\Models\` tidak disapu ulang oleh regex.
function loadBlueprintSchema(rootPath) {
  try {
    const p = path.join(rootPath || "", "NEXUS_BLUEPRINT.json");
    if (!fs.existsSync(p)) return null;
    const bp = JSON.parse(fs.readFileSync(p, "utf8"));
    return bp && bp.schema && typeof bp.schema === "object" ? bp.schema : null;
  } catch (_) {
    return null;
  }
}

function healCatchAllRedirect(code, opts = {}) {
  if (typeof code !== "string" || !/Route::(?:get|any)\(\s*['"]\/\{/.test(code))
    return { code, changed: false, note: "" };
  let schema = opts.schema;
  if (!schema && opts.projectPath)
    schema = loadBlueprintSchema(opts.projectPath);
  if (!schema) return { code, changed: false, note: "" };
  const NL = String.fromCharCode(10);
  let healed = null;
  const re =
    /Route::get\(\s*['"]\/\{(\w+)\}\s*['"]\s*,\s*function\s*\(\)\s*\{\s*return\s+view\(\s*['"]welcome['"]\s*\)\s*;?\s*\}\s*\)\s*(?:(?!->name\().)*->name\(['"]([^'"]+)['"]\);/g;
  const stmts = [...code.matchAll(re)];
  if (!stmts.length) return { code, changed: false, note: "" };
  let out = code;
  for (const st of stmts) {
    const param = st[1];
    // tempered dot (?:(?!->name\().)* berhenti persis di '->name(' pertama
    // setelah closure welcome -> grup 2 = nama rute, juga bila ada modifier
    // (mis. ->middleware([...])) di antaranya.
    const name = st[2];
    const col = param.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    let mdl = null;
    let target = null;
    let counter = null;
    for (const mName of Object.keys(schema)) {
      const cols = schema[mName] || {};
      const colNames = Object.keys(cols);
      if (!colNames.includes(col)) continue;
      const baseType = String(cols[col] || "")
        .split(":")[0]
        .toLowerCase();
      if (!/^(string|text)$/.test(baseType)) continue;
      const urlCol = colNames.find(
        (c) =>
          c !== col &&
          /url|href|link|destination|target/i.test(c) &&
          /^(string|text)$/.test(
            String(cols[c] || "")
              .split(":")[0]
              .toLowerCase(),
          ),
      );
      if (!urlCol) continue;
      mdl = mName;
      target = urlCol;
      counter =
        colNames.find(
          (c) =>
            /clicks|hits|visits|views/i.test(c) &&
            /^integer$/.test(
              String(cols[c] || "")
                .split(":")[0]
                .toLowerCase(),
            ),
        ) || null;
      break;
    }
    if (!mdl) continue;
    const D = String.fromCharCode(36); // `$` literal — hindari jebakan template-literal JS
    const line =
      `Route::get('/{${param}}', function (string ${D}${param}) {` +
      NL +
      `    ${D}row = \\App\\Models\\${mdl}::where('${col}', ${D}${param})->first();` +
      NL +
      `    if (${D}row && ${D}row->${target}) {` +
      (counter
        ? NL +
          `        ${D}row->increment('${counter}'); // [NEXUS] redirect engine — klik tercatat` +
          NL +
          `        return redirect()->away((string) ${D}row->${target});`
        : NL +
          `        return redirect()->away((string) ${D}row->${target});`) +
      NL +
      `    }` +
      NL +
      `    return abort(404);` +
      NL +
      `})->name('${name}');`;
    out = out.replace(st[0], line);
    healed = `${mdl}:${col}->${target}${counter ? " +clicks" : ""}`;
  }
  return { code: out, changed: healed !== null, note: healed || "" };
}

const catchAllRedirectHeal = {
  id: "route-catch-all-redirect-engine",
  fields: ["code", "schema", "projectPath"],
  run(ctx, host = {}) {
    const r = healCatchAllRedirect(ctx.code, ctx);
    if (!r.changed) return { ctx, changed: false };
    ctx.code = r.code;
    if (host.log)
      host.log(
        `      🩹 [AUDIT#60] catch-all /{param} -> redirect engine nyata (${r.note})`,
        "warning",
      );
    return { ctx, changed: true, notes: [`redirect engine: ${r.note}`] };
  },
};

/**
 * FIX #24 - catch-all route ordering. `Route::get('/{shortCode}', ...)` is a
 * single-segment wildcard that matches ANY top-level path (/login, /about,
 * /totally-fake). Laravel resolves routes in registration order, so when the
 * generator emits the catch-all BEFORE the named routes, it swallows them and
 * every page renders the same view (the "home = about = login" defect). The
 * canonical Laravel rule is "put the wildcard last". Pure + idempotent: locate
 * each top-level `Route::` statement with a brace/string-aware scanner, move
 * any single-segment catch-all to the end, and no-op when already last.
 */
function moveCatchAllRoutesLast(content) {
  if (typeof content !== "string" || !content.includes("Route::"))
    return content;
  const stmts = [];
  const re = /Route::/g;
  let m;
  while ((m = re.exec(content))) {
    const start = m.index;
    let i = start;
    let depth = 0;
    let inStr = null;
    let esc = false;
    let end = -1;
    for (; i < content.length; i++) {
      const c = content[i];
      if (esc) {
        esc = false;
        continue;
      }
      if (inStr) {
        if (c === "\\") esc = true;
        else if (c === inStr) inStr = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        inStr = c;
        continue;
      }
      if (c === "(" || c === "{" || c === "[") depth++;
      else if (c === ")" || c === "}" || c === "]") depth--;
      else if (c === ";" && depth === 0) {
        end = i + 1;
        break;
      }
    }
    if (end === -1) continue;
    stmts.push({ start, end, text: content.slice(start, end) });
    re.lastIndex = end;
  }
  const isCatchAll = (t) =>
    /^Route::(?:get|view|any|match)\(\s*(['"])\/\{[A-Za-z_][A-Za-z0-9_]*\??\}\1/.test(
      t,
    );
  const catchAll = stmts.filter((s) => isCatchAll(s.text));
  if (!catchAll.length) return content;
  const lastCatchEnd = Math.max(...catchAll.map((s) => s.end));
  const anyOtherAfter = stmts
    .filter((s) => !isCatchAll(s.text))
    .some((s) => s.start >= lastCatchEnd);
  if (!anyOtherAfter) return content;
  let out = content;
  [...catchAll]
    .sort((a, b) => b.start - a.start)
    .forEach((s) => {
      out = out.slice(0, s.start) + out.slice(s.end);
    });
  out = out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  const block = catchAll.map((s) => s.text.trim()).join("\n\n");
  return (
    out +
    "\n\n// [NEXUS route-order guard] catch-all moved last so it no longer shadows named routes\n" +
    block +
    "\n"
  );
}

// FIX #24 guard object — reuses the pure `moveCatchAllRoutesLast` transform so
// the pre-heal loop can call it through the same ctx { code } contract as the
// other route guards (fixLivewireNamespace, downgradeSanctumMiddleware).
const routeOrderGuard = {
  id: "route-catch-all-last",
  fields: ["code"],
  run(ctx) {
    const out = moveCatchAllRoutesLast(ctx.code);
    const changed = out !== ctx.code;
    ctx.code = out;
    return {
      ctx,
      changed,
      notes: changed
        ? ["moved catch-all /{param} route to end of web.php"]
        : [],
    };
  },
};

// ── FIX #31 — blueprint route completeness ─────────────────────────────────
// regen #14: LLM menulis web.php HANYA dengan fallback `/` + `/login` dan
// menghapus 5 route blueprint (/dashboard, /short-urls, /short-urls/create,
// /short-urls/{id}, /{shortCode}) — semua gate lama (syntax/phantom/view) lolos
// karena file valid, cuma tidak lengkap. Akibat: halaman ber-param jatuh ke
// view yang sama (keluhan user #3). Guard murni: bandingkan path wajib blueprint
// dengan Route yang terdaftar, tambahkan yang hilang memakai komponen Livewire
// terdiscover (invokable full-page) atau closure view('welcome'). Route redirect
// ber-param (/{shortCode}) selalu ditaruh PALING AKHIR (FIX#24 tetap penjaga
// urutan untuk generasi cache-hit). Idempoten: path yang sudah ada tidak
// ditambahkan lagi.
function rtPathToName(p) {
  return String(p)
    .replace(/^\/+|\/+$/g, "")
    .replace(/[{}]/g, "")
    .replace(/[^A-Za-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .toLowerCase();
}

function rtRedirectLine(p, name, opts) {
  const schema = opts.schema || {};
  const param = (p.match(/\{(\w+)\}/) || [])[1] || "code";
  const col = param.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  let mdl = null;
  for (const mName of Object.keys(schema)) {
    if (new RegExp("\\b" + col + "\\b").test(JSON.stringify(schema[mName]))) {
      mdl = mName;
      break;
    }
  }
  if (!mdl && Array.isArray(opts.models) && opts.models.length)
    mdl = opts.models.find((m) => m !== "User") || opts.models[0];
  if (!mdl)
    return (
      "Route::get('" +
      p +
      "', function (string $" +
      param +
      ") {" +
      String.fromCharCode(10) +
      "    return abort(404);" +
      String.fromCharCode(10) +
      "})->name('" +
      name +
      "');"
    );
  const sStr = JSON.stringify(schema[mdl] || {});
  const tM = sStr.match(/([a-z_]*url[a-z_]*|[a-z_]*destination[a-z_]*)/i);
  const target = tM ? tM[1] : col;
  const NL = String.fromCharCode(10);
  return (
    "Route::get('" +
    p +
    "', function (string $" +
    param +
    ") {" +
    NL +
    "    $row = \\App\\Models\\" +
    mdl +
    "::where('" +
    col +
    "', $" +
    param +
    ")->first();" +
    NL +
    "    return $row ? redirect()->to($row->" +
    target +
    " ?? (string) $row->" +
    col +
    ") : abort(404);" +
    NL +
    "})->name('" +
    name +
    "');"
  );
}

function ensureBlueprintRoutes(code, routesList, opts = {}) {
  if (typeof code !== "string" || !Array.isArray(routesList))
    return { code, added: [] };
  const NL = String.fromCharCode(10);
  const components = Array.isArray(opts.components) ? opts.components : [];
  const kebabList = components.map((c) => c.kebab);
  const classNameOf = (kebab) =>
    (components.find((c) => c.kebab === kebab) || {}).className || null;
  const pick = (segs, hints) => {
    for (const h of hints) {
      for (const kebab of kebabList) {
        if (!kebab.includes(h)) continue;
        if (segs.some((s) => kebab.includes(s))) return kebab;
      }
    }
    for (const kebab of kebabList)
      if (segs.some((s) => kebab.includes(s))) return kebab;
    return null;
  };
  const collectExisting = (src) =>
    new Set(
      [...src.matchAll(/Route::(?:get|match|any)\(\s*['"]([^'"]+)['"]/g)].map(
        (m) => m[1],
      ),
    );
  let existing = collectExisting(code);
  const staticLines = [];
  const redirectLines = [];
  const added = [];
  for (const entry of routesList) {
    const raw = typeof entry === "string" ? entry : (entry && entry.path) || "";
    const p = String(raw).startsWith("/") ? String(raw) : "/" + String(raw);
    if (p === "/" || existing.has(p)) continue;
    const name = rtPathToName(p) || "nexus-page";
    const isParam = p.includes("{");
    const segs = p
      .replace(/\{[^{}]*\}/g, "")
      .split("/")
      .filter(Boolean);
    let line;
    if (!isParam) {
      const kebab = pick(segs, ["create", "form", "detail", "table", "list"]);
      const cls = kebab ? classNameOf(kebab) : null;
      line = cls
        ? "Route::get('" +
          p +
          "', \\App\\Livewire\\" +
          cls +
          "::class)->name('" +
          name +
          "');"
        : "Route::get('" +
          p +
          "', function () {" +
          NL +
          "    return view('welcome');" +
          NL +
          "})->name('" +
          name +
          "');";
      staticLines.push(line);
    } else if (segs.length === 0) {
      redirectLines.push(rtRedirectLine(p, name, opts));
    } else {
      line =
        "Route::get('" +
        p +
        "', function () {" +
        NL +
        "    return view('welcome');" +
        NL +
        "})->name('" +
        name +
        "');";
      staticLines.push(line);
    }
    added.push(p);
    existing.add(p);
  }
  if (!staticLines.length && !redirectLines.length) return { code, added: [] };
  // Sisipkan route statis PALING AKHIR tetapi sebelum blok catch-all/redirect
  // (komentar penanda FIX#24 atau Route::get('/{...} yang tersisa di ekor file).
  if (staticLines.length) {
    const catchRe = new RegExp(
      "(//[^" +
        "\\r" +
        "\\n" +
        "]*catch-all[^" +
        "\\r" +
        "\\n" +
        "]*" +
        "\\r?" +
        "\\n)?[ \\t]*Route::(?:get|match|any)\\(\\s*['\"]\\/\\{",
    );
    const cm = code.match(catchRe);
    const ins = staticLines.join(NL) + NL;
    if (cm && cm.index !== undefined) {
      code = code.slice(0, cm.index) + ins + code.slice(cm.index);
    } else {
      code = code.trimEnd() + NL + ins;
    }
  }
  for (const line of redirectLines) {
    if (!code.includes(line)) code = code.trimEnd() + NL + line + NL;
  }
  return { code, added };
}

/**
 * Hapus statement `Route::...;` di routes/web.php yang mereferensikan model
 * `\?App\Models\<Model>` yang tidak ada di disk (mis. bocoran template
 * `ShortUrl` di project e-commerce). Fail-open bila direktori app/Models tak ada.
 */
function stripPhantomModelRoutes(code, rootPath) {
  if (typeof code !== "string" || !rootPath) return { code, removed: [] };
  const modelsDir = path.join(rootPath, "app", "Models");
  if (!fs.existsSync(modelsDir)) return { code, removed: [] };
  let existingModels;
  try {
    existingModels = new Set(
      fs
        .readdirSync(modelsDir)
        .filter((f) => f.endsWith(".php"))
        .map((f) => f.replace(/\.php$/, "")),
    );
  } catch {
    return { code, removed: [] };
  }
  const removed = [];
  const out = code.replace(
    /^[ \t]*Route::[^\n;]*\\?App\\Models\\([A-Z]\w*)[^\n;]*;\r?\n?/gm,
    (stmt, modelName) => {
      if (existingModels.has(modelName)) return stmt;
      removed.push(modelName);
      return "";
    },
  );
  return { code: out, removed };
}

const routePhantomModel = {
  id: "route-phantom-model",
  fields: ["code", "projectPath"],
  run(ctx, host = {}) {
    const res = stripPhantomModelRoutes(ctx.code, ctx.projectPath);
    if (!res.removed.length) return { ctx, changed: false };
    ctx.code = res.code;
    if (host.log) {
      host.log(
        `      🩹 Stripped route(s) referencing missing model(s): ${res.removed.join(", ")}`,
        "warning",
      );
    }
    return {
      ctx,
      changed: true,
      notes: [`stripped phantom model route(s): ${res.removed.join(", ")}`],
    };
  },
};

/**
 * Pertahankan route Breeze (`profile.edit/update/destroy` + `require __DIR__.'/auth.php';`)
 * bila `ProfileController.php` dan `routes/auth.php` ada di disk, serta hapus stub
 * `Route::get('/login', ... redirect('/'))` yang menimpa login Breeze. Idempoten.
 */
function ensureBreezeAuthRoutes(code, rootPath) {
  if (typeof code !== "string" || !rootPath) return { code, changed: false, notes: [] };
  const profileCtrl = path.join(
    rootPath,
    "app",
    "Http",
    "Controllers",
    "ProfileController.php",
  );
  const authRoutes = path.join(rootPath, "routes", "auth.php");
  if (!fs.existsSync(profileCtrl) || !fs.existsSync(authRoutes)) {
    return { code, changed: false, notes: [] };
  }

  let out = code;
  const notes = [];
  const NL = "\n";

  // Hapus stub /login redirect('/') yang menimpa auth.php
  const loginStubRe =
    /^[ \t]*Route::get\(\s*['"]\/login['"]\s*,\s*function\s*\(\)\s*\{\s*return\s+redirect\(\s*['"]\/['"]\s*\)\s*;?\s*\}\s*\)(?:->name\(['"]login['"]\))?;\r?\n?/gm;
  if (loginStubRe.test(out)) {
    out = out.replace(loginStubRe, "");
    notes.push("removed conflicting /login redirect stub");
  }

  // Pastikan import ProfileController + grup route profile.* ada bila belum terdaftar
  if (!/['"]profile\.edit['"]/.test(out)) {
    if (!/use\s+App\\Http\\Controllers\\ProfileController\s*;/.test(out)) {
      out = out.replace(
        /(<\?php[^\n]*\n)/,
        `$1use App\\Http\\Controllers\\ProfileController;${NL}`,
      );
    }
    const profileBlock = [
      "Route::middleware('auth')->group(function () {",
      "    Route::get('/profile', [ProfileController::class, 'edit'])->name('profile.edit');",
      "    Route::patch('/profile', [ProfileController::class, 'update'])->name('profile.update');",
      "    Route::delete('/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');",
      "});",
      "",
    ].join(NL);
    const catchRe =
      /(?:\r?\n)?[ \t]*Route::(?:get|match|any)\(\s*['"]\/\{/;
    const cm = out.match(catchRe);
    out =
      cm && cm.index !== undefined
        ? out.slice(0, cm.index) + NL + profileBlock + out.slice(cm.index)
        : out.trimEnd() + NL + NL + profileBlock;
    notes.push("restored Breeze profile.* routes");
  }

  // Pastikan require __DIR__.'/auth.php'; ada
  if (!/auth\.php/.test(out)) {
    const authLine = "require __DIR__.'/auth.php';";
    const catchRe =
      /(?:\r?\n)?[ \t]*Route::(?:get|match|any)\(\s*['"]\/\{/;
    const cm = out.match(catchRe);
    out =
      cm && cm.index !== undefined
        ? out.slice(0, cm.index) + NL + authLine + NL + out.slice(cm.index)
        : out.trimEnd() + NL + NL + authLine + NL;
    notes.push("restored require auth.php");
  }

  return { code: out, changed: out !== code, notes };
}

const routeBreezeAuth = {
  id: "route-breeze-auth",
  fields: ["code", "projectPath"],
  run(ctx, host = {}) {
    const res = ensureBreezeAuthRoutes(ctx.code, ctx.projectPath);
    if (!res.changed) return { ctx, changed: false };
    ctx.code = res.code;
    if (host.log) {
      host.log(
        `      🩹 [route-breeze-auth] ${res.notes.join(", ")}`,
        "warning",
      );
    }
    return { ctx, changed: true, notes: res.notes };
  },
};

// ── Hierarchy-Aware Route & Controller Authorization Analysis (Phase 2.3) ───

function _loadControllersIndex(projectPath, controllersMap) {
  const byClass = new Map();
  const addSource = (src) => {
    if (typeof src !== "string" || !src.trim()) return;
    const analysis = analyzeControllerAuth(src);
    if (analysis.className) {
      byClass.set(analysis.className, analysis);
    }
  };

  if (controllersMap instanceof Map) {
    for (const src of controllersMap.values()) addSource(src);
  } else if (controllersMap && typeof controllersMap === "object") {
    for (const src of Object.values(controllersMap)) addSource(src);
  }

  if (projectPath && fs.existsSync(path.join(projectPath, "app", "Http", "Controllers"))) {
    const normRoot = path.resolve(projectPath).replace(/\\/g, "/");
    const files = fg.sync("app/Http/Controllers/**/*.php", {
      cwd: normRoot,
      ignore: ["**/vendor/**"],
    });
    for (const rel of files) {
      try {
        addSource(fs.readFileSync(path.join(projectPath, rel), "utf8"));
      } catch (_) {}
    }
  }
  return byClass;
}

/**
 * Analisis rute admin sadar-hierarki (parent Route::prefix/group, controller __construct,
 * HasMiddleware, Policy/authorize, dan opsional live `php artisan route:list --json`).
 * Aktif HANYA jika `access_control.has_admin_panel === true`.
 */
function analyzeAdminRouteProtection({
  routeCode,
  blueprint,
  projectPath = null,
  controllersMap = null,
  runArtisan = false,
} = {}) {
  const { accessControl } = normalizeAccessControl(blueprint || {});
  if (!blueprint || !accessControl.has_admin_panel) {
    return {
      active: false,
      adminPrefix: "",
      adminRoles: [],
      checkedRoutes: [],
      findings: [],
    };
  }

  const adminPrefix =
    (accessControl.admin_prefix || "/admin").replace(/\/+$/, "") || "/admin";
  const adminRoles = Object.values(accessControl.roles || {})
    .filter((r) => r && r.access && r.access.admin_panel === true)
    .map((r) => r.role)
    .filter(Boolean);
  const effectiveAdminRoles = adminRoles.length ? adminRoles : ["admin"];
  const allowedRoleSet = new Set(effectiveAdminRoles.map((r) => r.toLowerCase()));

  const controllersByClass = _loadControllersIndex(projectPath, controllersMap);
  const parsedRoutes = parseLaravelRoutes(routeCode || "");

  // Optional Laravel route collection verification
  const liveRoutes = inspectLaravelRouteCollection(projectPath, { runArtisan });
  const liveMwByUri = new Map();
  if (Array.isArray(liveRoutes)) {
    for (const lr of liveRoutes) {
      const uri = "/" + String(lr.uri || "").replace(/^\/+/, "");
      const mws = Array.isArray(lr.middleware)
        ? lr.middleware
        : String(lr.middleware || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      liveMwByUri.set(uri, mws);
    }
  }

  const checkedRoutes = [];
  const findings = [];

  for (const r of parsedRoutes) {
    const isAdminRoute =
      r.fullPath === adminPrefix || r.fullPath.startsWith(adminPrefix + "/");
    if (!isAdminRoute) continue;

    const ctrlAnalysis = r.controller
      ? controllersByClass.get(r.controller)
      : null;
    const ctrlMw = ctrlAnalysis
      ? ctrlAnalysis.middlewaresForMethod(r.action)
      : [];
    const methodMeta =
      ctrlAnalysis && r.action && r.action !== "*"
        ? ctrlAnalysis.methodAuth[r.action]
        : null;
    const allMethodsAuthorized =
      ctrlAnalysis &&
      r.action === "*" &&
      Object.keys(ctrlAnalysis.methodAuth).length > 0 &&
      Object.values(ctrlAnalysis.methodAuth).every(
        (m) => m.hasAuthorize || m.hasRoleCheck,
      );
    const liveMw = liveMwByUri.get(r.fullPath) || [];

    const combinedMw = [...new Set([...r.middleware, ...ctrlMw, ...liveMw])];
    const hasAuth = combinedMw.some((m) => /^auth(?::|$)/i.test(m));
    const roleMwEntries = combinedMw.filter((m) =>
      /^(?:role|roles|can|permission|admin|EnsureRole|RoleMiddleware)/i.test(m) ||
      /RoleMiddleware/i.test(m),
    );
    const hasRoleOrPolicy =
      roleMwEntries.length > 0 ||
      Boolean(methodMeta && (methodMeta.hasAuthorize || methodMeta.hasRoleCheck)) ||
      allMethodsAuthorized;

    // Check if an explicit role: middleware grants access to a non-admin role (e.g. customer)
    const badRoles = [];
    for (const rm of roleMwEntries) {
      const m = /^roles?:(.+)$/i.exec(rm);
      if (m) {
        const listed = m[1].split(/[,|]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
        for (const lr of listed) {
          if (!allowedRoleSet.has(lr)) badRoles.push(lr);
        }
      }
    }

    checkedRoutes.push({
      ...r,
      combinedMiddleware: combinedMw,
      hasAuth,
      hasRoleOrPolicy,
      badRoles,
    });

    if (!hasAuth) {
      findings.push({
        kind: "missing-admin-auth",
        severity: "CRITICAL",
        route: r.fullPath,
        line: r.line,
        statementStart: r.statementStart,
        statementEnd: r.statementEnd,
        message: `Route admin '${r.fullPath}' tidak terlindungi middleware 'auth'`,
      });
    } else if (!hasRoleOrPolicy) {
      findings.push({
        kind: "missing-admin-role-middleware",
        severity: "CRITICAL",
        route: r.fullPath,
        line: r.line,
        statementStart: r.statementStart,
        statementEnd: r.statementEnd,
        message: `Route admin '${r.fullPath}' hanya memiliki 'auth' tanpa pemeriksaan role/permission/Policy (diharapkan role:${effectiveAdminRoles.join(",")})`,
      });
    } else if (badRoles.length > 0) {
      findings.push({
        kind: "unauthorized-role-on-admin-route",
        severity: "CRITICAL",
        route: r.fullPath,
        line: r.line,
        statementStart: r.statementStart,
        statementEnd: r.statementEnd,
        message: `Route admin '${r.fullPath}' mengizinkan role non-admin (${badRoles.join(",")}) menurut Blueprint`,
      });
    }
  }

  return {
    active: true,
    adminPrefix,
    adminRoles: effectiveAdminRoles,
    checkedRoutes,
    findings,
  };
}

/**
 * Guard 2.3: Hierarchy-Aware Route & Controller Authorization Guard.
 * Hanya aktif saat `blueprint.access_control.has_admin_panel === true`.
 * Tidak menghasilkan false-positive jika proteksi diwariskan dari parent group atau controller.
 */
const hierarchyRouteAuthGuard = {
  id: "hierarchy-route-auth",
  fields: ["code", "blueprint", "projectPath", "controllers"],
  run(ctx = {}, host = {}) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    if (!ctx.blueprint) {
      return { ctx, changed: false, notes: [] };
    }

    const analysis = analyzeAdminRouteProtection({
      routeCode: ctx.code,
      blueprint: ctx.blueprint,
      projectPath: ctx.projectPath || host.rootPath || null,
      controllersMap: ctx.controllers || null,
    });

    if (!analysis.active || analysis.findings.length === 0) {
      return { ctx, changed: false, notes: [] };
    }

    const roleSpec = `role:${analysis.adminRoles.join(",")}`;
    const prefixSeg = analysis.adminPrefix.replace(/^\/+/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let code = ctx.code;
    const notes = [];

    // 1. Heal Route::prefix('admin') without middleware or with only ['auth']
    const barePrefixRe = new RegExp(
      `(Route::prefix\\(\\s*['"]\\/?${prefixSeg}['"]\\s*\\))(?![^;{]*->middleware\\s*\\()`,
      "gi",
    );
    const afterBare = code.replace(
      barePrefixRe,
      `$1->middleware(['auth', '${roleSpec}'])`,
    );
    if (afterBare !== code) {
      code = afterBare;
      notes.push(`added ['auth', '${roleSpec}'] to Route::prefix('${analysis.adminPrefix}')`);
    }

    // Upgrade Route::prefix('admin')->middleware('auth') / ['auth'] when missing role:
    const authOnlyPrefixRe = new RegExp(
      `(Route::prefix\\(\\s*['"]\\/?${prefixSeg}['"]\\s*\\)[^{;]*?->middleware\\(\\s*)(\\[\\s*['"]auth['"]\\s*\\]|['"]auth['"])(\\s*\\))`,
      "gi",
    );
    const afterUpgrade = code.replace(
      authOnlyPrefixRe,
      `$1['auth', '${roleSpec}']$3`,
    );
    if (afterUpgrade !== code) {
      code = afterUpgrade;
      notes.push(`upgraded Route::prefix('${analysis.adminPrefix}') auth-only middleware to ['auth', '${roleSpec}']`);
    }

    // 2. Re-analyze; if standalone admin routes still lack protection, patch their statements directly
    const recheck = analyzeAdminRouteProtection({
      routeCode: code,
      blueprint: ctx.blueprint,
      projectPath: ctx.projectPath || host.rootPath || null,
      controllersMap: ctx.controllers || null,
    });
    if (recheck.findings.length > 0) {
      // Patch bottom-up by offset so earlier indices stay valid
      const sorted = [...recheck.findings]
        .filter((f) => typeof f.statementStart === "number" && typeof f.statementEnd === "number")
        .sort((a, b) => b.statementStart - a.statementStart);
      for (const f of sorted) {
        const stmt = code.slice(f.statementStart, f.statementEnd);
        if (f.kind === "missing-admin-role-middleware" && /->middleware\s*\(/.test(stmt)) {
          const upgradedStmt = stmt.replace(
            /(->middleware\(\s*)(\[\s*['"]auth['"]\s*\]|['"]auth['"])(\s*\))/,
            `$1['auth', '${roleSpec}']$3`,
          );
          if (upgradedStmt !== stmt) {
            code = code.slice(0, f.statementStart) + upgradedStmt + code.slice(f.statementEnd);
            notes.push(`upgraded '${f.route}' middleware to include '${roleSpec}'`);
          }
        } else if (f.kind === "missing-admin-auth" && !/->middleware\s*\(/.test(stmt) && stmt.endsWith(";")) {
          const patchedStmt = stmt.slice(0, -1) + `->middleware(['auth', '${roleSpec}']);`;
          code = code.slice(0, f.statementStart) + patchedStmt + code.slice(f.statementEnd);
          notes.push(`protected admin route '${f.route}' with ['auth', '${roleSpec}']`);
        }
      }
    }

    if (code === ctx.code) {
      return { ctx, changed: false, notes: [] };
    }
    ctx.code = code;
    if (host.log && notes.length) {
      host.log(`      🛡️ [hierarchy-route-auth] ${notes.join(", ")}`, "info");
    }
    return { ctx, changed: true, notes };
  },
};

module.exports = {
  healLivewireRoutes,
  hasRawLivewireViewRoutes,
  hasNonExistentViews,
  findPhantomControllers,
  findPhantomLivewireComponents,
  ensureFullPageLayout,
  authSanctumFallback,
  downgradeSanctumMiddleware,
  fixLivewireNamespace,
  livewireNamespaceHeal,
  isAuthScaffolded,
  gateAuthTests,
  authTestGate,
  ensureExampleTestRefreshDatabase,
  moveCatchAllRoutesLast,
  routeOrderGuard,
  ensureBlueprintRoutes,
  healDashboardRoute,
  dashboardRouteHeal,
  healCatchAllRedirect,
  catchAllRedirectHeal,
  stripPhantomModelRoutes,
  routePhantomModel,
  ensureBreezeAuthRoutes,
  routeBreezeAuth,
  analyzeAdminRouteProtection,
  hierarchyRouteAuthGuard,
};
