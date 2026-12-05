"use strict";

const fs = require("fs");
const path = require("path");
const fg = require("fast-glob");
const { normalizeAccessControl } = require("../blueprintHints");
const {
  isSafeBladeUnescapedExpr,
  resolveValidatedFieldsSet,
} = require("./web-quality");

/**
 * 🛡️ Security & Native Auth Guards (Phase 2)
 *
 * 1. anti-package-leakage : Deteksi & mitigasi kebocoran spatie/laravel-permission,
 *                           filament/filament, laravel/breeze, laravel/jetstream
 *                           lintas composer.json, composer.lock, PHP, Blade, config.
 * 2. native-auth-mvc      : Menegakkan Auth MVC murni (Auth::attempt,
 *                           session()->regenerate(), @csrf, role-based redirect
 *                           berbasis Blueprint access_control, bebas stub Breeze).
 */

const FORBIDDEN_PACKAGES = Object.freeze([
  "spatie/laravel-permission",
  "filament/filament",
  "laravel/breeze",
  "laravel/jetstream",
]);

const PACKAGE_CHECKS = [
  {
    pkg: "spatie/laravel-permission",
    phpPatterns: [
      { re: /use\s+Spatie\\Permission\\[^\n;]+;/g, label: "Spatie\\Permission import" },
      { re: /\buse\s+HasRoles\b/g, label: "Spatie HasRoles trait" },
      { re: /\buse\s+HasPermissions\b/g, label: "Spatie HasPermissions trait" },
      { re: /->(?:assignRole|syncRoles|givePermissionTo|hasPermissionTo)\s*\(/g, label: "Spatie role/permission API call" },
    ],
    bladePatterns: [
      { re: /@(?:role|hasrole|unlessrole|hasanyrole|hasallroles)\s*\(/g, label: "Spatie Blade directive" },
    ],
    configFiles: ["config/permission.php"],
  },
  {
    pkg: "filament/filament",
    phpPatterns: [
      { re: /use\s+Filament\\[^\n;]+;/g, label: "Filament namespace import" },
      { re: /\bextends\s+(?:PanelProvider|Resource|ListRecords|CreateRecord|EditRecord|Page)\b/g, label: "Filament class inheritance" },
      { re: /\bFilament::/g, label: "Filament facade call" },
    ],
    bladePatterns: [
      { re: /<x-filament(?:::|-)/gi, label: "Filament Blade component" },
    ],
    configFiles: ["config/filament.php"],
  },
  {
    pkg: "laravel/breeze",
    phpPatterns: [
      { re: /use\s+App\\Http\\Controllers\\Auth\\AuthenticatedSessionController\b/g, label: "Breeze AuthenticatedSessionController" },
      { re: /use\s+App\\Http\\Controllers\\Auth\\RegisteredUserController\b/g, label: "Breeze RegisteredUserController" },
      { re: /require\s+__DIR__\s*\.\s*['"]\/auth\.php['"]/g, label: "Breeze routes/auth.php include" },
    ],
    bladePatterns: [
      { re: /You're logged in!/g, label: "Breeze default dashboard stub 'You're logged in!'" },
      { re: /<x-application-logo\b/gi, label: "Breeze x-application-logo component" },
      { re: /route\(\s*['"]profile\.edit['"]\s*\)/g, label: "Breeze profile.edit link" },
    ],
    configFiles: ["routes/auth.php"],
  },
  {
    pkg: "laravel/jetstream",
    phpPatterns: [
      { re: /use\s+Laravel\\Jetstream\\[^\n;]+;/g, label: "Laravel\\Jetstream import" },
      { re: /use\s+Laravel\\Fortify\\[^\n;]+;/g, label: "Laravel\\Fortify import" },
      { re: /\bJetstream::/g, label: "Jetstream facade call" },
      { re: /\buse\s+(?:HasProfilePhoto|TwoFactorAuthenticatable)\b/g, label: "Jetstream/Fortify trait" },
    ],
    bladePatterns: [
      { re: /<x-jet-[a-z0-9-]+/gi, label: "Jetstream x-jet-* Blade component" },
    ],
    configFiles: ["config/jetstream.php", "config/fortify.php"],
  },
];

/**
 * Deteksi kebocoran package terlarang secara komprehensif (deterministik, read-only).
 * Berlaku tegas: package terlarang tetap dilaporkan walau tercantum di composer.json.
 *
 * @param {string} targetPath
 * @param {{composerJson?: string, composerLock?: string, phpFiles?: Map<string,string>, bladeFiles?: Map<string,string>}} [options]
 * @returns {Array<{pkg: string, source: string, file: string, detail: string}>}
 */
function detectPackageLeakage(targetPath, options = {}) {
  const leaks = [];
  const root = targetPath ? path.resolve(targetPath) : null;

  // 1. Check composer.json (strictly report forbidden deps even when explicitly listed)
  let composerObj = null;
  if (typeof options.composerJson === "string") {
    try {
      composerObj = JSON.parse(options.composerJson);
    } catch (_) {}
  } else if (root && fs.existsSync(path.join(root, "composer.json"))) {
    try {
      composerObj = JSON.parse(
        fs.readFileSync(path.join(root, "composer.json"), "utf8"),
      );
    } catch (_) {}
  }
  if (composerObj && typeof composerObj === "object") {
    const allDeps = {
      ...(composerObj.require || {}),
      ...(composerObj["require-dev"] || {}),
    };
    for (const pkg of FORBIDDEN_PACKAGES) {
      if (Object.prototype.hasOwnProperty.call(allDeps, pkg)) {
        leaks.push({
          pkg,
          source: "composer.json",
          file: "composer.json",
          detail: `Package terlarang '${pkg}' (${allDeps[pkg]}) ditemukan di composer.json`,
        });
      }
    }
  }

  // 2. Check composer.lock
  let lockObj = null;
  if (typeof options.composerLock === "string") {
    try {
      lockObj = JSON.parse(options.composerLock);
    } catch (_) {}
  } else if (root && fs.existsSync(path.join(root, "composer.lock"))) {
    try {
      lockObj = JSON.parse(
        fs.readFileSync(path.join(root, "composer.lock"), "utf8"),
      );
    } catch (_) {}
  }
  if (lockObj && typeof lockObj === "object") {
    const locked = [
      ...(Array.isArray(lockObj.packages) ? lockObj.packages : []),
      ...(Array.isArray(lockObj["packages-dev"]) ? lockObj["packages-dev"] : []),
    ];
    const lockedNames = new Set(locked.map((p) => p && p.name).filter(Boolean));
    for (const pkg of FORBIDDEN_PACKAGES) {
      if (lockedNames.has(pkg)) {
        leaks.push({
          pkg,
          source: "composer.lock",
          file: "composer.lock",
          detail: `Package terlarang '${pkg}' terkunci di composer.lock`,
        });
      }
    }
  }

  // 3. Config & scaffolding files + app/Filament
  if (root) {
    for (const chk of PACKAGE_CHECKS) {
      for (const cf of chk.configFiles) {
        if (fs.existsSync(path.join(root, cf))) {
          leaks.push({
            pkg: chk.pkg,
            source: "config",
            file: cf,
            detail: `File konfigurasi/scaffolding '${cf}' milik ${chk.pkg} terdeteksi`,
          });
        }
      }
    }
    if (fs.existsSync(path.join(root, "app", "Filament"))) {
      leaks.push({
        pkg: "filament/filament",
        source: "directory",
        file: "app/Filament",
        detail: "Direktori app/Filament terdeteksi",
      });
    }
  }

  // 4. PHP source files
  const phpMap = new Map(options.phpFiles || []);
  if (root && phpMap.size === 0) {
    const normRoot = root.replace(/\\/g, "/");
    const files = fg.sync(["app/**/*.php", "routes/**/*.php", "config/**/*.php"], {
      cwd: normRoot,
      ignore: ["**/vendor/**"],
    });
    for (const rel of files) {
      try {
        phpMap.set(rel, fs.readFileSync(path.join(root, rel), "utf8"));
      } catch (_) {}
    }
  }
  for (const [rel, content] of phpMap.entries()) {
    for (const chk of PACKAGE_CHECKS) {
      for (const p of chk.phpPatterns) {
        p.re.lastIndex = 0;
        if (p.re.test(content)) {
          leaks.push({
            pkg: chk.pkg,
            source: "php",
            file: rel,
            detail: `${p.label} di ${rel}`,
          });
        }
      }
    }
  }

  // 5. Blade files (including orphan profile.edit check)
  const bladeMap = new Map(options.bladeFiles || []);
  if (root && bladeMap.size === 0) {
    const normRoot = root.replace(/\\/g, "/");
    const files = fg.sync("resources/views/**/*.blade.php", {
      cwd: normRoot,
      ignore: ["**/vendor/**"],
    });
    for (const rel of files) {
      try {
        bladeMap.set(rel, fs.readFileSync(path.join(root, rel), "utf8"));
      } catch (_) {}
    }
  }
  const hasProfileCtrl = root
    ? fs.existsSync(path.join(root, "app", "Http", "Controllers", "ProfileController.php"))
    : false;
  const webPhpContent = phpMap.get("routes/web.php") || "";
  const hasProfileRoute = /['"]profile\.edit['"]/.test(webPhpContent);

  for (const [rel, content] of bladeMap.entries()) {
    for (const chk of PACKAGE_CHECKS) {
      for (const p of chk.bladePatterns) {
        if (
          chk.pkg === "laravel/breeze" &&
          p.label.includes("profile.edit") &&
          hasProfileCtrl &&
          hasProfileRoute
        ) {
          continue; // valid native profile.edit route
        }
        p.re.lastIndex = 0;
        if (p.re.test(content)) {
          leaks.push({
            pkg: chk.pkg,
            source: "blade",
            file: rel,
            detail: `${p.label} di ${rel}`,
          });
        }
      }
    }
  }

  return leaks;
}

/**
 * Guard 2.1: Anti-Package-Leakage Guard.
 * Mendeteksi kebocoran package terlarang & menambal bagian yang aman (import Spatie/Filament/Jetstream,
 * composer.json entry bila string disediakan, dan stub Breeze "You're logged in!").
 * Idempoten pada pass ke-2.
 */
const antiPackageLeakageGuard = {
  id: "anti-package-leakage",
  fields: ["code", "html", "composerJson", "projectPath"],
  run(ctx = {}, host = {}) {
    let changed = false;
    const notes = [];
    const leaks = [];

    if (ctx.projectPath) {
      leaks.push(
        ...detectPackageLeakage(ctx.projectPath, {
          composerJson: ctx.composerJson,
          composerLock: ctx.composerLock,
        }),
      );
    }

    // 1. Patch PHP code (imports & Spatie traits)
    if (typeof ctx.code === "string" && ctx.code.trim()) {
      let code = ctx.code;
      const before = code;
      const phpMap = new Map([[ctx.relPath || "inline.php", code]]);
      leaks.push(...detectPackageLeakage(null, { phpFiles: phpMap }));

      const hadSpatieImport = /use\s+Spatie\\Permission\\[^\n;]+;\r?\n?/g.test(code);
      code = code
        .replace(/^[ \t]*use\s+Spatie\\Permission\\[^\n;]+;\r?\n?/gm, "")
        .replace(/^[ \t]*use\s+Filament\\[^\n;]+;\r?\n?/gm, "")
        .replace(/^[ \t]*use\s+Laravel\\(?:Jetstream|Fortify)\\[^\n;]+;\r?\n?/gm, "");

      if (hadSpatieImport || /Spatie/i.test(code)) {
        code = code.replace(
          /^[ \t]*use\s+HasRoles\s*;\r?\n?/gm,
          "    // NEXUS Native RoleClass: role stored on users.role\n",
        );
      }

      if (code !== before) {
        ctx.code = code;
        changed = true;
        notes.push("stripped forbidden package imports/traits from PHP code");
      }
    }

    // 2. Patch Blade HTML (strip Breeze stub text)
    if (typeof ctx.html === "string" && ctx.html.trim()) {
      let html = ctx.html;
      const before = html;
      const bladeMap = new Map([[ctx.relPath || "inline.blade.php", html]]);
      leaks.push(...detectPackageLeakage(null, { bladeFiles: bladeMap }));

      if (/You're logged in!/g.test(html)) {
        html = html.replace(/You're logged in!/g, "Welcome to your dashboard.");
      }

      if (html !== before) {
        ctx.html = html;
        changed = true;
        notes.push("replaced Breeze stub \"You're logged in!\"");
      }
    }

    // 3. Patch composerJson string if provided
    if (typeof ctx.composerJson === "string" && ctx.composerJson.trim()) {
      try {
        const parsed = JSON.parse(ctx.composerJson);
        let stripped = false;
        for (const section of ["require", "require-dev"]) {
          if (parsed[section] && typeof parsed[section] === "object") {
            for (const pkg of FORBIDDEN_PACKAGES) {
              if (Object.prototype.hasOwnProperty.call(parsed[section], pkg)) {
                leaks.push({
                  pkg,
                  source: "composer.json",
                  file: "composer.json",
                  detail: `Package terlarang '${pkg}' ditemukan di composer.json`,
                });
                if (ctx.stripComposer !== false) {
                  delete parsed[section][pkg];
                  stripped = true;
                }
              }
            }
          }
        }
        if (stripped) {
          ctx.composerJson = JSON.stringify(parsed, null, 2);
          changed = true;
          notes.push("removed forbidden packages from composer.json");
        }
      } catch (_) {}
    }

    ctx.packageLeaks = leaks;
    if (host.log && notes.length) {
      host.log(`      🛡️ [anti-package-leakage] ${notes.join(", ")}`, "info");
    }
    return { ctx, changed, notes };
  },
};

// ── 2. Native Auth MVC & Role Redirect Guard (Phase 2.2) ─────────────────────

function resolveAdminRedirectConfig(blueprint) {
  const { accessControl } = normalizeAccessControl(blueprint || {});
  const hasAdmin = Boolean(accessControl.has_admin_panel);
  const adminPrefix =
    hasAdmin && accessControl.admin_prefix
      ? accessControl.admin_prefix.replace(/\/+$/, "")
      : "/admin";
  const adminDash = `${adminPrefix}/dashboard`;
  const adminRoles = Object.values(accessControl.roles || {})
    .filter((r) => r && r.access && r.access.admin_panel === true)
    .map((r) => r.role)
    .filter(Boolean);
  return {
    hasAdmin,
    adminDash,
    adminRoles: adminRoles.length ? adminRoles : ["admin"],
  };
}

/**
 * Guard 2.2: Menegakkan Auth MVC murni & redirect pasca-login berbasis RoleClass.
 * Idempoten pada pass ke-2.
 */
const nativeAuthMvcGuard = {
  id: "native-auth-mvc",
  fields: ["code", "html", "blueprint"],
  run(ctx = {}, host = {}) {
    let changed = false;
    const notes = [];
    const { hasAdmin, adminDash, adminRoles } = resolveAdminRedirectConfig(
      ctx.blueprint,
    );

    if (typeof ctx.code === "string" && ctx.code.trim()) {
      let code = ctx.code;
      const before = code;

      const isAuthController =
        /\bAuth::attempt\s*\(/.test(code) ||
        /\bclass\s+(?:Auth|Login|AuthenticatedSession)Controller\b/.test(code);

      if (isAuthController && /\bAuth::attempt\s*\(/.test(code)) {
        // (a) Ensure $request->session()->regenerate() right after Auth::attempt
        if (!/session\(\)->regenerate\(\)/.test(code)) {
          code = code.replace(
            /(if\s*\(\s*Auth::attempt\((?:[^()]|\([^()]*\))*\)\s*\)\s*\{)/,
            "$1\n            $request->session()->regenerate();",
          );
          if (code !== before) {
            notes.push("added $request->session()->regenerate() after Auth::attempt");
          }
        }

        // (b) Ensure RoleClass post-login redirect when has_admin_panel: true
        if (
          hasAdmin &&
          !/NEXUS-ROLE-REDIRECT/.test(code) &&
          !/canAccessAdminPanel\s*\(/.test(code)
        ) {
          const rolesPhp = adminRoles.map((r) => `'${r}'`).join(", ");
          const roleRedirectSnippet =
            `// NEXUS-ROLE-REDIRECT\n` +
            `            if (in_array(Auth::user()->role ?? '', [${rolesPhp}], true)) {\n` +
            `                return redirect()->intended('${adminDash}');\n` +
            `            }\n` +
            `            return redirect()->intended('/dashboard');`;

          const redirectRe =
            /return\s+redirect\(\)(?:->intended\(\s*[^)]*\s*\)|\(\s*['"]\/dashboard['"]\s*\)|->route\(\s*['"]dashboard['"]\s*\))\s*;/;
          if (redirectRe.test(code)) {
            code = code.replace(redirectRe, roleRedirectSnippet);
            notes.push(`enforced RoleClass redirect (${adminRoles.join(",")} -> ${adminDash})`);
          }
        }
      }

      if (code !== before) {
        ctx.code = code;
        changed = true;
      }
    }

    if (typeof ctx.html === "string" && ctx.html.trim()) {
      let html = ctx.html;
      const before = html;

      // Auth POST form (login/register) must have @csrf
      html = html.replace(
        /(<form\b[^>]*method\s*=\s*["']post["'][^>]*action\s*=\s*["'][^"']*(?:login|register)[^"']*["'][^>]*>)([\s\S]*?)(<\/form>)/gi,
        (full, open, body, close) => {
          if (/@csrf\b/i.test(body) || /name=["']_token["']/i.test(body)) {
            return full;
          }
          notes.push("added @csrf to auth form");
          return `${open}\n    @csrf${body}${close}`;
        },
      );

      // Remove Breeze stub "You're logged in!"
      if (/You're logged in!/g.test(html)) {
        html = html.replace(/You're logged in!/g, "Welcome back.");
        notes.push("removed Breeze \"You're logged in!\" stub");
      }

      if (html !== before) {
        ctx.html = html;
        changed = true;
      }
    }

    if (host.log && notes.length) {
      host.log(`      🛡️ [native-auth-mvc] ${notes.join(", ")}`, "info");
    }
    return { ctx, changed, notes };
  },
};

// ── 3. Contextual Admin Blade MVC Guard (Phase 3.1 & 3.2) ─────────────────────

/**
 * Guard 3.1/3.2: Hanya aktif penuh bila `blueprint.access_control.has_admin_panel === true`
 * dan file merupakan view admin (`ctx.isAdminView === true` atau path memuat `admin`).
 * Proyek dengan `has_admin_panel: false` selalu no-op (`changed: false`).
 * Idempoten pada pass ke-2.
 */
const adminBladeMvcGuard = {
  id: "admin-blade-mvc",
  fields: ["html", "blueprint", "relPath", "isAdminView", "validatedFields"],
  run(ctx = {}, host = {}) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim() || !ctx.blueprint) {
      return { ctx, changed: false, notes: [] };
    }
    const { accessControl } = normalizeAccessControl(ctx.blueprint);
    if (accessControl.has_admin_panel !== true) {
      return { ctx, changed: false, notes: [] };
    }
    const rel = String(ctx.relPath || ctx.viewName || "").replace(/\\/g, "/");
    const isAdminScope =
      ctx.isAdminView === true ||
      /(?:^|\/)admin(?:\/|\.|-|$)/i.test(rel);
    if (!isAdminScope) {
      return { ctx, changed: false, notes: [] };
    }

    let html = ctx.html;
    const before = html;
    const notes = [];

    // 1. Non-GET forms: fix method="PUT|PATCH|DELETE" -> method="POST" + @method(...) and ensure @csrf
    html = html.replace(
      /(<form\b([^>]*)>)([\s\S]*?)(<\/form>)/gi,
      (full, openTag, attrs, body, closeTag) => {
        const methodMatch = /\bmethod\s*=\s*["']([^"']+)["']/i.exec(attrs);
        const rawMethod = methodMatch ? methodMatch[1].trim().toUpperCase() : "GET";
        if (rawMethod === "GET") return full;

        let newOpen = openTag;
        let newBody = body;

        if (["PUT", "PATCH", "DELETE"].includes(rawMethod)) {
          newOpen = openTag.replace(
            /\bmethod\s*=\s*["'][^"']+["']/i,
            'method="POST"',
          );
          if (!/@method\s*\(/i.test(newBody)) {
            newBody = `\n    @method('${rawMethod}')${newBody}`;
            notes.push(`fixed form method="${rawMethod}" to POST + @method('${rawMethod}')`);
          }
        }
        if (!/@csrf\b/i.test(newBody) && !/name=["']_token["']/i.test(newBody)) {
          newBody = `\n    @csrf${newBody}`;
          notes.push("injected @csrf in non-GET admin form");
        }

        // 2. Inject old('field') on non-hidden/password/file/submit inputs lacking value= & wire:model
        newBody = newBody.replace(
          /<input\b([^>]*)\bname\s*=\s*["']([a-zA-Z0-9_]+)["']([^>]*)>/gi,
          (inFull, pre, fieldName, post) => {
            if (fieldName === "_token" || fieldName === "_method") return inFull;
            const allAttrs = `${pre} ${post}`;
            if (/\btype\s*=\s*["'](?:hidden|password|file|submit|button|reset|checkbox|radio)["']/i.test(allAttrs)) {
              return inFull;
            }
            if (/\bwire:model/i.test(allAttrs) || /\bvalue\s*=/i.test(allAttrs) || /\bold\s*\(/i.test(allAttrs)) {
              return inFull;
            }
            notes.push(`added old('${fieldName}') to admin form input`);
            return `<input${pre}name="${fieldName}" value="{{ old('${fieldName}') }}"${post}>`;
          },
        );

        return `${newOpen}${newBody}${closeTag}`;
      },
    );

    // 3. Contextual @error('field') ONLY for fields validated by Controller/FormRequest
    const validatedSet = resolveValidatedFieldsSet(ctx);
    if (validatedSet && validatedSet.size > 0) {
      html = html.replace(
        /<(?:input|select|textarea)\b[^>]*\bname\s*=\s*["']([a-zA-Z0-9_]+)["'][^>]*>(?:<\/(?:select|textarea)>)?/gi,
        (fullMatch, field) => {
          if (!validatedSet.has(field)) return fullMatch;
          const errRe = new RegExp(`@error\\s*\\(\\s*['"]${field}['"]\\s*\\)`, "i");
          if (errRe.test(html)) return fullMatch;
          notes.push(`injected contextual @error('${field}')`);
          return `${fullMatch}\n@error('${field}')\n    <p class="text-xs text-red-600 mt-1">{{ $message }}</p>\n@enderror`;
        },
      );
    }

    // 4. Contextual XSS check: sanitize simple unescaped {!! $var !!} except safe helpers
    html = html.replace(/\{!!\s*([\s\S]*?)\s*!!\}/g, (match, expr) => {
      if (isSafeBladeUnescapedExpr(expr)) return match;
      const trimmed = expr.trim();
      if (!/^\$[a-zA-Z0-9_]+(?:->[a-zA-Z0-9_]+)*$/.test(trimmed)) return match;
      notes.push(`sanitized unsafe {!! ${trimmed} !!}`);
      return `{{ ${trimmed} }}`;
    });

    // 5. Simple resource table @foreach -> @forelse ... @empty (when single-level)
    html = html.replace(
      /(<tbody\b[^>]*>\s*)@foreach\s*\(([^)]+)\)([\s\S]*?)@endforeach(\s*<\/tbody>)/gi,
      (full, openTb, expr, body, closeTb) => {
        if (/@foreach\b|@forelse\b|@empty\b/i.test(body)) return full;
        notes.push("upgraded admin table @foreach to @forelse ... @empty");
        return `${openTb}@forelse(${expr})${body}@empty\n<tr><td colspan="100%" class="px-4 py-6 text-center text-sm text-slate-500">No records found.</td></tr>\n@endforelse${closeTb}`;
      },
    );

    if (html === before) {
      return { ctx, changed: false, notes: [] };
    }
    ctx.html = html;
    if (host.log && notes.length) {
      host.log(`      🛡️ [admin-blade-mvc] ${notes.join(", ")}`, "info");
    }
    return { ctx, changed: true, notes };
  },
};

module.exports = {
  FORBIDDEN_PACKAGES,
  PACKAGE_CHECKS,
  detectPackageLeakage,
  antiPackageLeakageGuard,
  nativeAuthMvcGuard,
  adminBladeMvcGuard,
  resolveAdminRedirectConfig,
};
