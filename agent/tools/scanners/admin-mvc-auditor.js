"use strict";

const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const ledger = require("../lib/ledgerBucket");
const { normalizeAccessControl } = require("../../core/blueprintHints");
const { detectPackageLeakage } = require("../../core/guards/security");
const { analyzeAdminRouteProtection } = require("../../core/guards/route");
const { isSafeBladeUnescapedExpr } = require("../../core/guards/web-quality");
const {
  analyzeControllerAuth,
  extractFormRequestFields,
} = require("../lib/php-analyzer");

/**
 * 🛡️ Admin MVC Auditor Scanner (Phase 3 — Filament-Style UX Parity & Security Audit)
 *
 * Strictly scoped to `blueprint.access_control.has_admin_panel === true`.
 * Projects with `has_admin_panel: false` yield 0 admin findings (0% FP guarantee).
 *
 * Deterministik, AST/token-aware & Blade-aware, nol-LLM, nol-mutasi.
 */

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const GAP_DIR_REL = path.join("memory", "operational", "gaps", "admin-mvc");
const LEDGER_JSONL_REL = path.join(GAP_DIR_REL, "ledger.jsonl");
const LEDGER_MD_REL = path.join(GAP_DIR_REL, "gaps.md");

const IGNORES = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/.git/**",
  "**/tests/**",
];

async function resolveBlueprint(targetPath, root, options = {}) {
  if (options.blueprint && typeof options.blueprint === "object") {
    return options.blueprint;
  }
  const localBp = path.join(targetPath, "NEXUS_BLUEPRINT.json");
  if (await fs.pathExists(localBp)) {
    try {
      return await fs.readJson(localBp);
    } catch (_) {}
  }
  const project =
    options.project ||
    path.basename(String(targetPath || "").replace(/[\\/]+$/, ""));
  const cacheBp = path.join(
    root,
    "memory",
    "operational",
    "blueprints",
    `${project}.json`,
  );
  if (await fs.pathExists(cacheBp)) {
    try {
      return await fs.readJson(cacheBp);
    } catch (_) {}
  }
  return null;
}

function extractRouteNames(routeFilesMap) {
  const names = new Set(["login", "logout", "register", "home"]);
  for (const content of routeFilesMap.values()) {
    for (const m of content.matchAll(/->name\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      names.add(m[1]);
    }
    for (const m of content.matchAll(/Route::(?:resource|apiResource)\(\s*['"]([^'"]+)['"]/g)) {
      const res = m[1].replace(/^\/+|\/+$/g, "").replace(/\//g, ".");
      for (const act of ["index", "create", "store", "show", "edit", "update", "destroy"]) {
        names.add(`${res}.${act}`);
        names.add(`admin.${res}.${act}`);
      }
    }
  }
  return names;
}

function isAdminBladePath(rel) {
  const norm = String(rel || "").replace(/\\/g, "/");
  return (
    /(?:^|\/)admin(?:\/|\.|-)/i.test(norm) ||
    /layouts\/admin/i.test(norm)
  );
}

function isIndexTableView(rel, html) {
  const norm = String(rel || "").replace(/\\/g, "/");
  return (
    /(?:index|table|list)\.blade\.php$/i.test(norm) ||
    /<table\b[\s\S]*@(?:foreach|forelse)\b/i.test(html)
  );
}

function isFormView(rel, html) {
  const norm = String(rel || "").replace(/\\/g, "/");
  if (/(?:create|edit|_form|form)\.blade\.php$/i.test(norm)) return true;
  return /<form\b[^>]*method\s*=\s*["'](?:post|put|patch)["']/i.test(html);
}

function isDashboardView(rel) {
  return /(?:admin\/dashboard|admin-dashboard|admin\/index)\.blade\.php$/i.test(
    String(rel || "").replace(/\\/g, "/"),
  );
}

/**
 * Pure deterministic analysis of a Laravel project for Phase 2 & 3 compliance.
 * @returns {Promise<{active: boolean, hasAdminPanel: boolean, findings: Array}>}
 */
async function analyzeAdminMvc(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const bp = await resolveBlueprint(targetPath, root, options);
  if (!bp) {
    return { active: false, hasAdminPanel: false, findings: [] };
  }
  const { accessControl } = normalizeAccessControl(bp);
  if (accessControl.has_admin_panel !== true) {
    return { active: false, hasAdminPanel: false, findings: [] };
  }

  const findings = [];
  const normTarget = path.resolve(targetPath).replace(/\\/g, "/");

  const readGlob = async (pattern) => {
    const map = new Map();
    const files = fg.sync(pattern, { cwd: normTarget, ignore: IGNORES });
    for (const rel of files) {
      try {
        map.set(rel, await fs.readFile(path.join(targetPath, rel), "utf8"));
      } catch (_) {}
    }
    return map;
  };

  const [routeFiles, controllerFiles, requestFiles, modelFiles, bladeFiles] =
    await Promise.all([
      readGlob("routes/**/*.php"),
      readGlob("app/Http/Controllers/**/*.php"),
      readGlob("app/Http/Requests/**/*.php"),
      readGlob("app/Models/**/*.php"),
      readGlob("resources/views/**/*.blade.php"),
    ]);

  // 1. Anti-Package-Leakage (Phase 2.1)
  const pkgLeaks = detectPackageLeakage(targetPath);
  for (const leak of pkgLeaks) {
    findings.push({
      kind: "forbidden-package-leakage",
      severity: "CRITICAL",
      file: leak.file,
      message: leak.detail,
      rationale: `Package '${leak.pkg}' dilarang oleh kebijakan NEXUS Native Security.`,
      recommendation: `Hapus '${leak.pkg}' dan gunakan Laravel Core Auth/RoleClass/Blade MVC.`,
    });
  }

  // 2. Auth MVC & Role Redirect (Phase 2.2)
  for (const [rel, code] of controllerFiles.entries()) {
    if (/\bAuth::attempt\s*\(/.test(code)) {
      if (!/session\(\)->regenerate\(\)/.test(code)) {
        findings.push({
          kind: "auth-missing-regenerate",
          severity: "WARNING",
          file: rel,
          message: `Auth controller ${rel} memanggil Auth::attempt() tanpa $request->session()->regenerate()`,
          rationale: "Tanpa regenerasi session pasca-login, aplikasi rentan session fixation.",
          recommendation: "Tambahkan `$request->session()->regenerate();` setelah `Auth::attempt()`.",
        });
      }
      if (
        !/canAccessAdminPanel|NEXUS-ROLE-REDIRECT|admin_panel|role\s*===|in_array\s*\([^)]*role/i.test(
          code,
        ) &&
        /redirect\([^)]*['"]\/dashboard['"]/.test(code)
      ) {
        findings.push({
          kind: "auth-missing-role-redirect",
          severity: "WARNING",
          file: rel,
          message: `Auth controller ${rel} melakukan redirect statis tanpa memeriksa RoleClass access.admin_panel`,
          rationale: "User admin/staff harus diarahkan ke admin_prefix/dashboard, sedangkan non-admin ke /dashboard.",
          recommendation: "Arahkan user dengan `access.admin_panel: true` ke admin dashboard dan role lainnya ke `/dashboard`.",
        });
      }
    }
  }

  // 3. Hierarchy-Aware Route & Controller Authorization (Phase 2.3)
  const webPhp = routeFiles.get("routes/web.php") || "";
  const routeAnalysis = analyzeAdminRouteProtection({
    routeCode: webPhp,
    blueprint: bp,
    projectPath: targetPath,
    controllersMap: controllerFiles,
    runArtisan: options.runArtisan === true,
  });
  for (const rf of routeAnalysis.findings) {
    findings.push({
      kind: rf.kind,
      severity: rf.severity,
      file: "routes/web.php",
      line: rf.line,
      message: rf.message,
      rationale: "Rute admin di bawah admin_prefix wajib terlindungi oleh auth + role/permission/Policy sesuai Blueprint.",
      recommendation: `Tambahkan middleware ['auth', 'role:${routeAnalysis.adminRoles.join(",")}'] atau Policy/authorize().`,
    });
  }

  // Build controller & FormRequest indexes for contextual rules
  const formRequestFieldsMap = new Map();
  for (const [rel, code] of requestFiles.entries()) {
    const cls = path.basename(rel, ".php");
    formRequestFieldsMap.set(cls, extractFormRequestFields(code));
  }

  const allValidatedFields = new Set();
  const controllerMetaList = [];
  for (const [rel, code] of controllerFiles.entries()) {
    const analysis = analyzeControllerAuth(code);
    controllerMetaList.push({ rel, code, analysis });
    for (const m of Object.values(analysis.methodAuth || {})) {
      for (const f of m.validatesFields || []) allValidatedFields.add(f);
      if (m.formRequest && formRequestFieldsMap.has(m.formRequest)) {
        for (const f of formRequestFieldsMap.get(m.formRequest)) {
          allValidatedFields.add(f);
        }
      }
    }
  }

  // 4. Security & Role Audit on Controllers & Models (Phase 3.4)
  const adminRouteControllers = new Set(
    routeAnalysis.checkedRoutes.map((r) => r.controller).filter(Boolean),
  );
  for (const { rel, code, analysis } of controllerMetaList) {
    const isAdminCtrl =
      /(?:^|\/)Admin(?:\/|$)/i.test(rel) ||
      (analysis.className && adminRouteControllers.has(analysis.className));

    for (const [mName, meta] of Object.entries(analysis.methodAuth || {})) {
      if (meta.hasMassAssignRisk) {
        findings.push({
          kind: "admin-mass-assignment",
          severity: "CRITICAL",
          file: rel,
          message: `Mass assignment berisiko ($request->all()) di ${rel}::${mName}()`,
          rationale: "Mengoper $request->all() langsung ke create()/update() memungkinkan pengubahan field terlarang.",
          recommendation: "Ganti dengan `$request->validated()` atau `$request->only([...])`.",
        });
      }
    }

    if (isAdminCtrl) {
      const ctorHasAuth = analysis.constructorMiddleware.some((cm) =>
        /role|can|permission|auth/i.test(cm.middleware),
      );
      const mutatingMethods = ["store", "update", "destroy"].filter(
        (m) => analysis.methodAuth[m],
      );
      for (const mm of mutatingMethods) {
        const mInfo = analysis.methodAuth[mm];
        const routeProtectsThis = routeAnalysis.checkedRoutes.some(
          (r) =>
            r.controller === analysis.className &&
            (r.action === mm || r.action === "*") &&
            r.hasRoleOrPolicy,
        );
        if (!ctorHasAuth && !mInfo.hasAuthorize && !mInfo.hasRoleCheck && !routeProtectsThis) {
          findings.push({
            kind: "admin-controller-missing-auth",
            severity: "CRITICAL",
            file: rel,
            message: `Controller admin ${rel}::${mm}() tidak memiliki authorize()/Policy/role middleware`,
            rationale: "Aksi mutasi admin wajib diverifikasi lewat Policy/authorize() atau role middleware.",
            recommendation: "Tambahkan `$this->authorize(...)` atau middleware `role:` pada constructor/route.",
          });
        }
      }

      // Contextual pagination & with() check against admin index view
      if (/\bindex\s*\(/.test(code)) {
        const usesAllOrGet =
          /::(?:all|get)\s*\(/.test(code) || /->get\s*\(\s*\)/.test(code);
        const usesPaginate = /->(?:paginate|simplePaginate)\s*\(/.test(code);
        const usesSmallLimit = /->(?:take|limit)\s*\(\s*[1-9]\b/.test(code);
        if (usesAllOrGet && !usesPaginate && !usesSmallLimit) {
          const matchingViews = [...bladeFiles.entries()].filter(
            ([vRel, vHtml]) => isAdminBladePath(vRel) && isIndexTableView(vRel, vHtml),
          );
          if (matchingViews.some(([, vHtml]) => !/->links\s*\(/.test(vHtml))) {
            findings.push({
              kind: "admin-missing-pagination",
              severity: "WARNING",
              file: rel,
              message: `Controller ${rel}::index() mengambil seluruh koleksi tanpa paginate() dan view tabel admin tanpa ->links()`,
              rationale: "Koleksi besar di admin wajib dipaginasi agar performa dan UX tabel tetap terjaga.",
              recommendation: "Gunakan `->paginate(15)` di controller dan `{{ $items->links() }}` di Blade.",
            });
          }
        }
      }
    }
  }

  for (const [rel, code] of modelFiles.entries()) {
    if (
      /extends\s+(?:Model|Authenticatable)\b/.test(code) &&
      !/\$fillable\b/.test(code) &&
      !/\$guarded\b/.test(code)
    ) {
      findings.push({
        kind: "admin-mass-assignment",
        severity: "WARNING",
        file: rel,
        message: `Model ${rel} tidak mendefinisikan $fillable atau $guarded`,
        rationale: "Model Eloquent sebaiknya secara eksplisit membatasi kolom mass-assignment melalui `$fillable`.",
        recommendation: "Definisikan `protected $fillable = [...]` sesuai kolom yang boleh diisi user.",
      });
    }
  }

  // 5. Blade-Aware Contextual Rules & Filament UX Parity (Phase 3.2 & 3.3)
  const knownRoutes = extractRouteNames(routeFiles);
  const adminViews = [...bladeFiles.entries()].filter(([rel]) =>
    isAdminBladePath(rel),
  );

  // Shell check on admin layout
  const adminLayout = adminViews.find(([rel]) =>
    /(?:layouts\/admin|admin\/layout)/i.test(rel.replace(/\\/g, "/")),
  ) || [...bladeFiles.entries()].find(([rel]) =>
    /layouts\/app\.blade\.php$/i.test(rel.replace(/\\/g, "/")),
  );

  if (adminViews.length > 0 && adminLayout) {
    const [layoutRel, layoutHtml] = adminLayout;
    const missingShellParts = [];
    if (!/<aside\b|\bsidebar\b/i.test(layoutHtml)) missingShellParts.push("sidebar");
    if (!/<header\b|<nav\b|\btopbar\b/i.test(layoutHtml)) missingShellParts.push("topbar");
    if (!/breadcrumb/i.test(layoutHtml)) missingShellParts.push("breadcrumbs");
    if (!/request\(\)->routeIs\s*\(/i.test(layoutHtml)) missingShellParts.push("active-state (request()->routeIs)");
    if (missingShellParts.length > 0) {
      findings.push({
        kind: "admin-shell-incomplete",
        severity: "WARNING",
        file: layoutRel,
        message: `Admin shell ${layoutRel} belum lengkap: tidak ada ${missingShellParts.join(", ")}`,
        rationale: "Standar UX admin ala Filament memerlukan shell konsisten (sidebar, topbar, breadcrumbs, active-state).",
        recommendation: `Lengkapi ${missingShellParts.join(", ")} di ${layoutRel}.`,
      });
    }
  }

  for (const [rel, html] of adminViews) {
    // 5a. Dead route(...) check
    if (routeFiles.size > 0) {
      for (const m of html.matchAll(/\broute\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g)) {
        const rName = m[1];
        if (!knownRoutes.has(rName)) {
          findings.push({
            kind: "admin-dead-route-link",
            severity: "CRITICAL",
            file: rel,
            message: `Admin view ${rel} memanggil route('${rName}') yang tidak terdaftar di routes/`,
            rationale: "Link route() yang mati menyebabkan RouteNotFoundException saat halaman dibuka.",
            recommendation: `Daftarkan route '${rName}' di routes/web.php atau perbaiki namanya di ${rel}.`,
          });
        }
      }
    }

    // 5b. Unescaped {!! ... !!} contextual XSS check
    const htmlWithoutLdJson = html.replace(
      /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi,
      "",
    );
    for (const m of htmlWithoutLdJson.matchAll(/\{!!\s*([\s\S]*?)\s*!!\}/g)) {
      if (!isSafeBladeUnescapedExpr(m[1])) {
        findings.push({
          kind: "admin-unsafe-unescaped-blade",
          severity: "CRITICAL",
          file: rel,
          message: `Output Blade mentah berisiko XSS {!! ${m[1].trim()} !!} di ${rel}`,
          rationale: "Output HTML yang tidak disanitasi membuka celah XSS di panel admin.",
          recommendation: "Ganti `{!! ... !!}` dengan `{{ ... }}` atau sanitasi eksplisit (mis. `nl2br(e(...))`).",
        });
        break;
      }
    }

    // 5c. Contextual eager loading check: $row->relation->field without with() in controllers
    const accessesRelation =
      /\$(?!request\b|errors\b|loop\b|slot\b|paginator\b|this\b|app\b|auth\b)[a-zA-Z_][a-zA-Z0-9_]*->[a-zA-Z_][a-zA-Z0-9_]*->[a-zA-Z_][a-zA-Z0-9_]*/.test(
        html,
      );
    if (
      accessesRelation &&
      controllerMetaList.length > 0 &&
      !controllerMetaList.some(({ code }) => /(?:::|->)(?:with|load)\s*\(/.test(code))
    ) {
      findings.push({
        kind: "admin-missing-eager-load",
        severity: "WARNING",
        file: rel,
        message: `Admin view ${rel} mengakses relasi bersarang tanpa ->with() di controller (risiko N+1 query)`,
        rationale: "Akses relasi di Blade tabel/detail tanpa eager loading memicu N+1 query.",
        recommendation: "Tambahkan `->with([...])` pada query controller terkait.",
      });
    }

    // 5d. Dashboard KPI check
    if (isDashboardView(rel)) {
      const hasKpi = /(?:kpi|stats|total|count|summary|metric)/i.test(html);
      const hasRecent = /(?:recent|latest|terbaru|<table\b|@forelse)/i.test(html);
      if (!hasKpi || !hasRecent) {
        findings.push({
          kind: "admin-dashboard-missing-kpi",
          severity: "WARNING",
          file: rel,
          message: `Admin dashboard ${rel} belum memuat kartu KPI & ringkasan data terbaru`,
          rationale: "Dashboard admin ala Filament menampilkan KPI/stats cards dan ringkasan aktivitas terbaru.",
          recommendation: "Tambahkan kartu statistik KPI dan daftar/tabel record terbaru.",
        });
      }
    }

    // 5e. Resource Table UX Parity & @forelse..@empty
    if (isIndexTableView(rel, html) && !isDashboardView(rel)) {
      if (/<table\b/i.test(html) && /@foreach\b/i.test(html) && !/@forelse\b[\s\S]*@empty\b/i.test(html)) {
        findings.push({
          kind: "admin-table-missing-forelse-empty",
          severity: "WARNING",
          file: rel,
          message: `Tabel resource ${rel} memakai @foreach tanpa @forelse ... @empty`,
          rationale: "Tabel resource wajib menangani kondisi kosong dengan empty state + CTA.",
          recommendation: "Ganti `@foreach` dengan `@forelse ... @empty` dan tombol CTA buat data baru.",
        });
      }
      const missingTableUx = [];
      if (!/(?:search|filter|cari|wire:model[^"]*search|name=["'](?:search|q|status)["'])/i.test(html)) {
        missingTableUx.push("search/filter");
      }
      if (!/(?:badge|rounded-full|status)/i.test(html)) {
        missingTableUx.push("status badge");
      }
      if (!/(?:confirm\(|wire:confirm)/i.test(html)) {
        missingTableUx.push("delete confirmation");
      }
      if (!/->links\s*\(/.test(html)) {
        missingTableUx.push("pagination links()");
      }
      if (missingTableUx.length > 0) {
        findings.push({
          kind: "admin-table-missing-ux",
          severity: "WARNING",
          file: rel,
          message: `Tabel admin ${rel} kurang elemen UX parity: ${missingTableUx.join(", ")}`,
          rationale: "Resource table ala Filament menyediakan search/filter, status badge, aksi dengan konfirmasi, pagination, dan empty-state CTA.",
          recommendation: `Tambahkan ${missingTableUx.join(", ")} di ${rel}.`,
        });
      }
    }

    // 5f. Form View Contextual Rules (old, @csrf, @method, contextual @error, UX parity)
    if (isFormView(rel, html)) {
      for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const attrs = fm[1];
        const body = fm[2];
        const methodMatch = /\bmethod\s*=\s*["']([^"']+)["']/i.exec(attrs);
        const method = methodMatch ? methodMatch[1].trim().toUpperCase() : "GET";
        if (method === "GET") continue;

        if (["PUT", "PATCH", "DELETE"].includes(method) && !/@method\s*\(/i.test(body)) {
          findings.push({
            kind: "admin-form-missing-method",
            severity: "CRITICAL",
            file: rel,
            message: `Form ${rel} memakai method="${method}" tanpa method="POST" + @method('${method}')`,
            rationale: "Browser HTML hanya mendukung GET/POST; spoofing method Laravel wajib memakai @method().",
            recommendation: `Ubah menjadi method="POST" dan tambahkan @method('${method}').`,
          });
        }
        if (!/@csrf\b/i.test(body) && !/name=["']_token["']/i.test(body)) {
          findings.push({
            kind: "admin-form-missing-csrf",
            severity: "CRITICAL",
            file: rel,
            message: `Form non-GET di ${rel} tidak memiliki @csrf`,
            rationale: "Form tanpa @csrf gagal dengan HTTP 419 dan rentan CSRF.",
            recommendation: "Tambahkan directive `@csrf` di dalam `<form>`.",
          });
        }

        // old() check on non-hidden/password/file/submit/Livewire inputs
        let missingOld = false;
        let missingLabel = false;
        const missingErrors = [];
        for (const inp of body.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
          const tag = inp[1].toLowerCase();
          const inAttrs = inp[2];
          if (/\btype\s*=\s*["'](?:hidden|password|file|submit|button|reset|checkbox|radio)["']/i.test(inAttrs)) {
            continue;
          }
          const nameMatch = /\bname\s*=\s*["']([a-zA-Z0-9_]+)["']/i.exec(inAttrs);
          const field = nameMatch ? nameMatch[1] : null;
          if (!field || field === "_token" || field === "_method") continue;

          if (
            tag === "input" &&
            !/\bwire:model/i.test(inAttrs) &&
            !/\bold\s*\(/i.test(inAttrs)
          ) {
            missingOld = true;
          }

          // Contextual @error: ONLY if field has a validation rule in Controller/FormRequest
          if (
            allValidatedFields.has(field) &&
            !new RegExp(`@error\\s*\\(\\s*['"]${field}['"]\\s*\\)`, "i").test(body)
          ) {
            missingErrors.push(field);
          }

          // Label check
          const idMatch = /\bid\s*=\s*["']([^"']+)["']/i.exec(inAttrs);
          const hasLabel =
            (idMatch && new RegExp(`<label\\b[^>]*for\\s*=\\s*["']${idMatch[1]}["']`, "i").test(body)) ||
            /<label\b/i.test(body) ||
            /\baria-label\s*=/i.test(inAttrs);
          if (!hasLabel) missingLabel = true;
        }

        if (missingOld) {
          findings.push({
            kind: "admin-form-missing-old",
            severity: "WARNING",
            file: rel,
            message: `Input form di ${rel} belum mempertahankan nilai dengan old()`,
            rationale: "Input form non-sensitif perlu `old('field')` agar data tidak hilang saat validasi gagal.",
            recommendation: "Gunakan `value=\"{{ old('field', $model->field ?? '') }}\"` pada input.",
          });
        }
        if (missingErrors.length > 0) {
          findings.push({
            kind: "admin-form-missing-error",
            severity: "WARNING",
            file: rel,
            message: `Field tervalidasi (${missingErrors.join(", ")}) di ${rel} belum memiliki @error()`,
            rationale: "Field yang divalidasi di Controller/FormRequest harus menampilkan feedback `@error('field')`.",
            recommendation: `Tambahkan blok \`@error('${missingErrors[0]}') ... @enderror\`.`,
          });
        }

        const missingFormUx = [];
        if (!/(?:rounded-|shadow|card|bg-white)/i.test(html)) missingFormUx.push("section card");
        if (!/\bgrid\b/i.test(html)) missingFormUx.push("grid responsif");
        if (missingLabel) missingFormUx.push("label per input");
        if (!/type\s*=\s*["']submit["']/i.test(body) || !/(?:Batal|Cancel)/i.test(html)) {
          missingFormUx.push("tombol Simpan/Batal");
        }
        if (missingFormUx.length > 0) {
          findings.push({
            kind: "admin-form-missing-ux",
            severity: "WARNING",
            file: rel,
            message: `Form admin ${rel} kurang elemen UX parity: ${missingFormUx.join(", ")}`,
            rationale: "Form admin ala Filament membutuhkan section card, grid responsif, label input, dan aksi Simpan/Batal.",
            recommendation: `Lengkapi ${missingFormUx.join(", ")} pada form ${rel}.`,
          });
        }
      }
    }
  }

  return { active: true, hasAdminPanel: true, findings };
}

/**
 * Scanner entrypoint sesuai kontrak NEXUS: scan(targetPath, options) -> findings[]
 */
async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const at = new Date().toISOString();
  const project =
    options.project ||
    path.basename(String(targetPath || "").replace(/[\\/]+$/, ""));

  const analysis = await analyzeAdminMvc(targetPath, { ...options, root, project });
  if (!analysis.active) {
    return [
      {
        severity: "INFO",
        message: `has_admin_panel=false — aturan admin MVC dilewati untuk "${project}" (0 temuan).`,
        file: project,
      },
    ];
  }

  const gaps = analysis.findings.map((f) => ({
    kind: f.kind,
    label: f.kind,
    severity: f.severity,
    files: [f.file || project],
    evidence: f.message,
    reason: f.rationale,
    suggestion: f.recommendation,
  }));

  try {
    await ledger.reconcileLedger({
      root,
      dirRel: GAP_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: GAP_DIR_REL,
      title: "Admin Blade MVC Gap Ledger",
      notes: "Temuan kontekstual admin panel Blade MVC (aktif hanya bila has_admin_panel: true).",
    });
  } catch (_) {}

  if (!analysis.findings.length) {
    return [
      {
        severity: "SUCCESS",
        message: `Admin Blade MVC & RoleClass "${project}" lolos seluruh audit kontekstual.`,
        file: project,
      },
    ];
  }

  return options.allFindings === true
    ? analysis.findings
    : analysis.findings.slice(0, 10);
}

module.exports = {
  scan,
  analyzeAdminMvc,
  REPO_ROOT,
  GAP_DIR_REL,
  LEDGER_JSONL_REL,
  LEDGER_MD_REL,
};
