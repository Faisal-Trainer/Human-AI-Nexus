/**
 * 🌐 Web Quality Baseline Guards — deterministik, tanpa LLM.
 *
 * Mengawal standar minimum kualitas website untuk aplikasi Laravel & Livewire:
 *   1.  responsiveViewportGuard       : Meta viewport di <head> & pembungkus responsive overflow-x-auto untuk tabel.
 *   2.  buttonInteractiveGuard        : Interaksi mikro hover, transition, active scale, & cursor-pointer pada tombol/CTA.
 *   3.  crudFormHygieneGuard          : @csrf pada form POST, container flash feedback session, & konfirmasi delete.
 *   4.  livewireActionLoadingGuard    : wire:loading.attr="disabled" & feedback visual saat request async berlangsung.
 *   5.  schemaDatabaseRulesGuard      : Konvensi migration Laravel (timestamps, foreignId->constrained()->cascadeOnDelete())
 *                                      serta proteksi mass-assignment model ($fillable/$guarded) & casts.
 *   6.  routeCliSafetyGuard           : Naming kanonik route RESTful & standar exit code Command::SUCCESS di CLI Artisan.
 *   7.  imageA11yPerformanceGuard     : Atribut alt wajib pada <img> + loading="lazy" decoding="async" untuk Core Web Vitals.
 *   8.  externalLinksSecurityGuard    : rel="noopener noreferrer" pada link target="_blank" + favicon meta links di <head>.
 *   9.  alpineLivewireUxGuard         : Anti-flicker [x-cloak] styling, wire:offline alert, & tabel empty state.
 *   10. formA11yErrorFeedbackGuard    : Autocomplete atribut pada form input & @error inline validation message feedback.
 *   11. securityOwaspHardeningGuard   : Sanitasi Blade unescaped {!! !!} -> {{ }} & cegah mass-assignment $request->all().
 *   12. livewirePaginationTailwindGuard: Enforce $paginationTheme = 'tailwind' saat komponen memakai WithPagination.
 *   13. backendImageWebpConvertGuard  : Otomatis konversi upload gambar (JPG/PNG) ke format WebP di backend Controller/Livewire.
 *
 * Kontrak:
 *   { id, fields: ['html'|'code'|'content'], run(ctx, host) -> { ctx, changed, notes } }
 *   detect   : periksa apakah aturan sudah terpenuhi (changed=false bila bersih).
 *   fix      : perbaiki in-place tanpa efek samping.
 *   idempoten: pemanggilan kedua menghasilkan no-op (changed=false).
 */

const {
  analyzeControllerAuth,
  extractFormRequestFields,
} = require("../../tools/lib/php-analyzer");

// Ekspresi Blade {!! ... !!} yang aman / helper resmi (jangan diblok/diubah)
const SAFE_UNESCAPED_BLADE_RE =
  /^\s*(?:\$(?:slot|__env|csrf_token)\b|csrf_field\s*\(|method_field\s*\(|nl2br\s*\(\s*e\s*\(|(?:clean|Purifier::clean|strip_tags|e)\s*\(|\$[a-zA-Z0-9_]+->links\s*\()/i;

function isSafeBladeUnescapedExpr(expr) {
  return SAFE_UNESCAPED_BLADE_RE.test(String(expr || ""));
}

function resolveValidatedFieldsSet(ctx) {
  if (!ctx || typeof ctx !== "object") return null;
  if (ctx.validatedFields instanceof Set) return ctx.validatedFields;
  if (Array.isArray(ctx.validatedFields)) {
    return new Set(ctx.validatedFields.map((f) => String(f)));
  }
  const fields = new Set();
  let hasSource = false;
  if (typeof ctx.controllerCode === "string" && ctx.controllerCode.trim()) {
    hasSource = true;
    const info = analyzeControllerAuth(ctx.controllerCode);
    for (const m of Object.values(info.methodAuth || {})) {
      for (const f of m.validatesFields || []) fields.add(f);
    }
  }
  if (typeof ctx.formRequestCode === "string" && ctx.formRequestCode.trim()) {
    hasSource = true;
    for (const f of extractFormRequestFields(ctx.formRequestCode)) {
      fields.add(f);
    }
  }
  return hasSource ? fields : null;
}

// ── 1. Responsive Viewport & Table Guard ───────────────────────────────────────
const responsiveViewportGuard = {
  id: "responsive-viewport",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    // (a) Pastikan <meta name="viewport"> ada di dalam dokumen ber-<head>
    if (/<head[\s>]/i.test(html) && !/<meta\s+name=["']viewport["']/i.test(html)) {
      const metaTag = '    <meta name="viewport" content="width=device-width, initial-scale=1">\n';
      if (/<head>/i.test(html)) {
        html = html.replace(/<head>/i, `<head>\n${metaTag}`);
      } else {
        html = html.replace(/<head([^>]*)>/i, `<head$1>\n${metaTag}`);
      }
      changed = true;
      notes.push("injected meta viewport for mobile responsiveness");
    }

    // (b) Bungkus tabel yang belum terbungkus overflow-x-auto
    const tableRegex = /<table[\s\S]*?<\/table>/gi;
    html = html.replace(tableRegex, (tableHtml, offset, fullStr) => {
      const prefix = typeof fullStr === "string" ? fullStr.slice(Math.max(0, offset - 150), offset) : "";
      if (/overflow-x-auto[^>]*>\s*$/i.test(prefix)) {
        return tableHtml;
      }
      changed = true;
      notes.push("wrapped table with overflow-x-auto container");
      return `<div class="overflow-x-auto">\n    ${tableHtml}\n</div>`;
    });

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 2. Button Interactive & Hover Animation Guard ────────────────────────────
const buttonInteractiveGuard = {
  id: "button-interactive-hover",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    // Deteksi tag <button ...>
    html = html.replace(/<button\b([^>]*)>/gi, (fullTag, attrs) => {
      let newAttrs = attrs;
      let tagChanged = false;

      const classMatch = attrs.match(/\bclass=["']([^"']*)["']/i);
      let classes = classMatch ? classMatch[1] : "";

      const additions = [];
      if (!/\bhover:/.test(classes)) {
        additions.push("hover:opacity-90");
      }
      if (!/\btransition\b/.test(classes)) {
        additions.push("transition duration-150 ease-in-out");
      }
      if (!/\bactive:/.test(classes)) {
        additions.push("active:scale-[0.98]");
      }
      if (!/\bcursor-/.test(classes)) {
        additions.push("cursor-pointer");
      }
      if (
        (/\bdisabled\b/.test(attrs) || /wire:loading\.attr/.test(attrs)) &&
        !/\bdisabled:/.test(classes)
      ) {
        additions.push("disabled:opacity-50 disabled:cursor-not-allowed");
      }

      if (additions.length > 0) {
        tagChanged = true;
        const extraCls = additions.join(" ");
        if (classMatch) {
          const updatedCls = (classes ? classes.trim() + " " : "") + extraCls;
          newAttrs = newAttrs.replace(
            classMatch[0],
            `class="${updatedCls.trim()}"`
          );
        } else {
          newAttrs += ` class="${extraCls}"`;
        }
      }

      if (tagChanged) {
        changed = true;
        notes.push("enhanced button with hover/transition/active states");
        return `<button${newAttrs}>`;
      }
      return fullTag;
    });

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 3. CRUD Form Hygiene & Safety Guard ───────────────────────────────────────
const crudFormHygieneGuard = {
  id: "crud-form-hygiene",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    // (a) Form POST non-Livewire wajib memiliki @csrf
    html = html.replace(
      /(<form\b[^>]*method=["']post["'][^>]*>)([\s\S]*?)(<\/form>)/gi,
      (fullMatch, openTag, body, closeTag) => {
        if (
          /@csrf\b/i.test(body) ||
          /name=["']_token["']/i.test(body) ||
          /wire:submit/i.test(openTag)
        ) {
          return fullMatch;
        }
        changed = true;
        notes.push("injected @csrf into POST form");
        return `${openTag}\n    @csrf${body}${closeTag}`;
      }
    );

    // (b) Konfirmasi delete pada aksi wire:click delete/destroy
    html = html.replace(
      /<button\b([^>]*wire:click=["'](?:delete|destroy)\w*\(?[^"'>]*\)?["'][^>]*)>/gi,
      (fullMatch, attrs) => {
        if (/wire:confirm\b/i.test(attrs) || /onclick=["'].*confirm/i.test(attrs)) {
          return fullMatch;
        }
        changed = true;
        notes.push("added wire:confirm safety confirmation to delete action");
        return `<button${attrs} wire:confirm="Are you sure you want to delete this record?">`;
      }
    );

    // (c) Flash feedback message container pada view ber-form atau CRUD table
    const hasFormOrTable =
      /<form\b/i.test(html) ||
      /wire:submit/i.test(html) ||
      /<table\b/i.test(html);
    const hasSessionFeedback =
      /session\s*\(\s*['"](?:success|status|message)['"]\s*\)/i.test(html) ||
      /session\(\)->has\(/i.test(html);

    if (hasFormOrTable && !hasSessionFeedback) {
      const flashSnippet =
        `@if (session()->has('success'))\n` +
        `    <div class="mb-4 p-4 text-sm text-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 dark:text-emerald-300 rounded-lg border border-emerald-200 dark:border-emerald-800" role="alert">\n` +
        `        {{ session('success') }}\n` +
        `    </div>\n` +
        `@endif\n`;

      if (/<form\b/i.test(html)) {
        html = html.replace(/<form\b/i, `${flashSnippet}<form`);
        changed = true;
        notes.push("injected session success flash message alert before form");
      } else if (/<table\b/i.test(html)) {
        html = html.replace(/<table\b/i, `${flashSnippet}<table`);
        changed = true;
        notes.push("injected session success flash message alert before table");
      }
    }

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 4. Livewire Async Action Loading State Guard ──────────────────────────────
const livewireActionLoadingGuard = {
  id: "livewire-action-loading",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    const isLivewireView =
      /wire:(?:model|click|submit)/i.test(html) ||
      /@livewire/i.test(html);

    if (isLivewireView) {
      html = html.replace(
        /<button\b([^>]*?(?:type=["']submit["']|wire:click=["'](?:save|store|update)\w*\(?[^"'>]*\)?["'])[^>]*)>/gi,
        (fullMatch, attrs) => {
          if (/wire:loading/i.test(attrs)) {
            return fullMatch;
          }
          changed = true;
          notes.push("added wire:loading.attr='disabled' and loading opacity to submit button");
          return `<button${attrs} wire:loading.attr="disabled" wire:loading.class="opacity-75 cursor-wait">`;
        }
      );
    }

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 5. Schema & Database Conventions Guard ────────────────────────────────────
const schemaDatabaseRulesGuard = {
  id: "schema-database-rules",
  fields: ["code", "content"],
  run(ctx) {
    const key = ctx.code !== undefined ? "code" : "content";
    if (!ctx || typeof ctx[key] !== "string" || !ctx[key].trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let src = ctx[key];
    let changed = false;
    const notes = [];

    // (a) Foreign key di migration
    const rawFkRegex = /\$table->unsignedBigInteger\(\s*['"]([a-z0-9_]+_id)['"]\s*\);/gi;
    if (rawFkRegex.test(src)) {
      src = src.replace(rawFkRegex, (m, col) => {
        return `$table->foreignId('${col}')->constrained()->cascadeOnDelete();`;
      });
      changed = true;
      notes.push("converted raw unsignedBigInteger FK to constrained foreignId");
    }

    // (b) Timestamps di migration
    if (
      /Schema::create\s*\(/i.test(src) &&
      /\$table->id\s*\(\s*\)/i.test(src) &&
      !/\$table->timestamps\s*\(\s*\)/i.test(src)
    ) {
      src = src.replace(/(\n\s*\}\s*\);\s*(?:\}\s*)?$)/, "\n            $table->timestamps();$1");
      changed = true;
      notes.push("ensured $table->timestamps() exists in migration table schema");
    }

    // (c) Model Eloquent mass-assignment
    if (
      /class\s+\w+\s+extends\s+Model\b/i.test(src) &&
      !/protected\s+\$(?:fillable|guarded)\b/i.test(src)
    ) {
      src = src.replace(
        /(class\s+\w+\s+extends\s+Model\s*\{)/i,
        `$1\n    protected $guarded = [];\n`
      );
      changed = true;
      notes.push("defined protected $guarded = [] for Eloquent mass-assignment protection");
    }

    // (d) Password cast
    if (
      /class\s+\w+\s+extends\s+(?:Model|Authenticatable)\b/i.test(src) &&
      /password/i.test(src) &&
      /protected\s+function\s+casts\s*\(\s*\)/i.test(src) &&
      !/['"]password['"]\s*=>\s*['"]hashed['"]/i.test(src)
    ) {
      src = src.replace(
        /(return\s*\[)([\s\S]*?)(\];)/,
        `$1$2    'password' => 'hashed',\n        $3`
      );
      changed = true;
      notes.push("added 'password' => 'hashed' cast to model casts method");
    }

    ctx[key] = src;
    return { ctx, changed, notes };
  },
};

// ── 6. Route & Artisan CLI Safety Guard ───────────────────────────────────────
const routeCliSafetyGuard = {
  id: "route-cli-safety",
  fields: ["code", "content"],
  run(ctx) {
    const key = ctx.code !== undefined ? "code" : "content";
    if (!ctx || typeof ctx[key] !== "string" || !ctx[key].trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let src = ctx[key];
    let changed = false;
    const notes = [];

    // (a) Route RESTful naming
    const routeRegex = /Route::(get|post|put|patch|delete)\(\s*['"]\/([a-z0-9_-]+)['"]\s*,\s*([^)]+)\)(?!->name)/gi;
    if (routeRegex.test(src)) {
      src = src.replace(routeRegex, (fullMatch, verb, endpoint, action) => {
        let suffix = "index";
        const v = verb.toLowerCase();
        if (v === "post") suffix = "store";
        else if (v === "delete") suffix = "destroy";
        else if (v === "put" || v === "patch") suffix = "update";

        const routeName = `${endpoint.replace(/[-_]/g, ".")}.${suffix}`;
        changed = true;
        notes.push(`named unnamed route /${endpoint} as ${routeName}`);
        return `Route::${verb}('/${endpoint}', ${action})->name('${routeName}')`;
      });
    }

    // (b) Artisan Command handle return code
    if (
      /class\s+\w+\s+extends\s+Command\b/i.test(src) &&
      /public\s+function\s+handle\s*\([^)]*\)\s*\{/i.test(src) &&
      !/return\s+(?:\\?[a-zA-Z0-9_\\]*Command::(?:SUCCESS|FAILURE)|0|1)\s*;/i.test(src)
    ) {
      src = src.replace(
        /(public\s+function\s+handle\s*\([^)]*\)\s*\{[\s\S]*?)(\n\s*\}\s*(?:\n\s*\})?$)/,
        `$1\n        return \\Illuminate\\Console\\Command::SUCCESS;$2`
      );
      changed = true;
      notes.push("ensured Artisan command handle returns Command::SUCCESS exit code");
    }

    ctx[key] = src;
    return { ctx, changed, notes };
  },
};

// ── 7. Image A11y & Core Web Vitals Guard ─────────────────────────────────────
const imageA11yPerformanceGuard = {
  id: "image-a11y-performance",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    html = html.replace(/<img\b([^>]*)>/gi, (fullTag, attrs) => {
      let newAttrs = attrs;
      let tagChanged = false;

      // (a) Pastikan ada atribut alt
      if (!/\balt=["']/i.test(attrs)) {
        newAttrs += ' alt=""';
        tagChanged = true;
        notes.push("injected fallback alt attribute on <img>");
      }

      // (b) Pastikan ada loading="lazy"
      if (!/\bloading=["']/i.test(attrs)) {
        newAttrs += ' loading="lazy"';
        tagChanged = true;
        notes.push("injected loading='lazy' for LCP performance");
      }

      // (c) Pastikan ada decoding="async"
      if (!/\bdecoding=["']/i.test(attrs)) {
        newAttrs += ' decoding="async"';
        tagChanged = true;
        notes.push("injected decoding='async' on <img>");
      }

      if (tagChanged) {
        changed = true;
        return `<img${newAttrs}>`;
      }
      return fullTag;
    });

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 8. External Links Security & Favicon Guard ────────────────────────────────
const externalLinksSecurityGuard = {
  id: "external-links-security",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    // (a) rel="noopener noreferrer" pada target="_blank"
    html = html.replace(/<a\b([^>]*target=["']_blank["'][^>]*)>/gi, (fullTag, attrs) => {
      if (!/\brel=["']/i.test(attrs)) {
        changed = true;
        notes.push("injected rel='noopener noreferrer' on external blank target link");
        return `<a${attrs} rel="noopener noreferrer">`;
      } else if (!/noopener/i.test(attrs)) {
        changed = true;
        notes.push("added noopener noreferrer to existing rel attribute");
        const updated = attrs.replace(/\brel=["']([^"']*)["']/i, 'rel="$1 noopener noreferrer"');
        return `<a${updated}>`;
      }
      return fullTag;
    });

    // (b) Favicon di dalam <head>
    if (/<head[\s>]/i.test(html) && !/<link\s+[^>]*rel=["'](?:shortcut\s+)?icon["']/i.test(html)) {
      const favTag = '    <link rel="icon" type="image/x-icon" href="/favicon.ico">\n';
      if (/<head>/i.test(html)) {
        html = html.replace(/<head>/i, `<head>\n${favTag}`);
      } else {
        html = html.replace(/<head([^>]*)>/i, `<head$1>\n${favTag}`);
      }
      changed = true;
      notes.push("injected favicon meta link to prevent 404 logs");
    }

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 9. Alpine Cloak, Livewire Offline & Empty State Guard ────────────────────
const alpineLivewireUxGuard = {
  id: "alpine-livewire-ux",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    // (a) Alpine x-cloak style injection
    if (/\b(?:x-cloak|x-data)\b/i.test(html) && !/\[x-cloak\]/i.test(html)) {
      const cloakStyle = '<style>[x-cloak] { display: none !important; }</style>\n';
      if (/<\/head>/i.test(html)) {
        html = html.replace(/<\/head>/i, `    ${cloakStyle}</head>`);
      } else {
        html = cloakStyle + html;
      }
      changed = true;
      notes.push("injected [x-cloak] CSS rule to prevent FOUC");
    }

    // (b) Livewire offline connection alert
    const isLivewireView = /wire:(?:click|submit|model)/i.test(html);
    if (isLivewireView && !/wire:offline\b/i.test(html)) {
      const offlineAlert =
        '\n<div wire:offline class="fixed bottom-4 right-4 bg-red-600 text-white px-4 py-2 rounded-lg shadow-lg z-50 text-sm flex items-center gap-2" role="alert">\n' +
        '    <span>⚠️ Koneksi internet terputus. Mencoba menghubungkan kembali...</span>\n' +
        '</div>\n';

      // Sisipkan sebelum closing tag </div> terakhir
      const lastDivIdx = html.lastIndexOf("</div>");
      if (lastDivIdx !== -1) {
        html = html.slice(0, lastDivIdx) + offlineAlert + html.slice(lastDivIdx);
        changed = true;
        notes.push("injected wire:offline connection recovery alert");
      }
    }

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 10. Form A11y, Autocomplete & Error Feedback Guard ────────────────────────
const formA11yErrorFeedbackGuard = {
  id: "form-a11y-error-feedback",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let html = ctx.html;
    let changed = false;
    const notes = [];

    // (a) Autocomplete pada input email/password/tel/name
    html = html.replace(/<input\b([^>]*)>/gi, (fullTag, attrs) => {
      let newAttrs = attrs;
      let tagChanged = false;

      if (/type=["']email["']/i.test(attrs) && !/\bautocomplete=["']/i.test(attrs)) {
        newAttrs += ' autocomplete="email"';
        tagChanged = true;
      } else if (/type=["']password["']/i.test(attrs) && !/\bautocomplete=["']/i.test(attrs)) {
        newAttrs += ' autocomplete="current-password"';
        tagChanged = true;
      } else if (/type=["']tel["']/i.test(attrs) && !/\bautocomplete=["']/i.test(attrs)) {
        newAttrs += ' autocomplete="tel"';
        tagChanged = true;
      }

      if (tagChanged) {
        changed = true;
        notes.push("added smart autocomplete attribute to input");
        return `<input${newAttrs}>`;
      }
      return fullTag;
    });

    // (b) Inline validation error feedback (@error('field'))
    // Kontekstual: bila validatedFields / controllerCode / formRequestCode tersedia,
    // hanya suntikkan @error untuk field yang memang memiliki aturan validasi.
    const validatedSet = resolveValidatedFieldsSet(ctx);
    const fieldRegex = /<input\b[^>]*(?:name=["']([a-zA-Z0-9_]+)["']|wire:model(?:\.[a-z]+)?=["']([a-zA-Z0-9_]+)["'])[^>]*>/gi;
    html = html.replace(fieldRegex, (fullMatch, nameField, modelField) => {
      const field = nameField || modelField;
      if (!field || field === "_token" || field === "_method") return fullMatch;
      if (validatedSet && !validatedSet.has(field)) return fullMatch;

      const errorPattern = new RegExp(`@error\\s*\\(\\s*['"]${field}['"]\\s*\\)`, "i");
      if (!errorPattern.test(html)) {
        changed = true;
        notes.push(`injected @error validation feedback for '${field}'`);
        const errorSnippet = `\n@error('${field}')\n    <p class="text-xs text-red-500 mt-1">{{ $message }}</p>\n@enderror`;
        return `${fullMatch}${errorSnippet}`;
      }
      return fullMatch;
    });

    ctx.html = html;
    return { ctx, changed, notes };
  },
};

// ── 11. OWASP Security & Mass-Assignment Guard ────────────────────────────────
const securityOwaspHardeningGuard = {
  id: "security-owasp-hardening",
  fields: ["html", "code", "content"],
  run(ctx) {
    let changed = false;
    const notes = [];

    // (a) Blade raw XSS sanitasi: ganti {!! $var !!} menjadi {{ $var }} jika bukan helper/token aman
    if (ctx.html && typeof ctx.html === "string") {
      let html = ctx.html;
      const rawBladeRegex = /\{!!\s*([\s\S]*?)\s*!!\}/g;
      html = html.replace(rawBladeRegex, (match, expr) => {
        if (isSafeBladeUnescapedExpr(expr)) {
          return match;
        }
        // Hanya auto-konversi ekspresi variabel sederhana ($var / $obj->prop) agar
        // helper kompleks atau tag script JSON-LD tidak rusak.
        if (!/^\$[a-zA-Z0-9_]+(?:->[a-zA-Z0-9_]+)*$/.test(expr.trim())) {
          return match;
        }
        changed = true;
        notes.push(`sanitized raw Blade unescaped output {!! ${expr.trim()} !!} to safe {{ ${expr.trim()} }}`);
        return `{{ ${expr.trim()} }}`;
      });
      ctx.html = html;
    }

    // (b) Controller mass-assignment: ubah Model::create($request->all()) ke $request->validated()
    const codeKey = ctx.code !== undefined ? "code" : ctx.content !== undefined ? "content" : null;
    if (codeKey && typeof ctx[codeKey] === "string") {
      let code = ctx[codeKey];
      const massAssignRegex = /(\b[A-Z]\w*::(?:create|update)\s*\(\s*)\$request->all\(\s*\)(\s*\))/g;
      if (massAssignRegex.test(code)) {
        code = code.replace(massAssignRegex, "$1$request->validated()$2");
        changed = true;
        notes.push("converted unsafe $request->all() to $request->validated()");
      }
      const instanceUpdateRegex = /(->update\s*\(\s*)\$request->all\(\s*\)(\s*\))/g;
      if (instanceUpdateRegex.test(code)) {
        code = code.replace(instanceUpdateRegex, "$1$request->validated()$2");
        changed = true;
        notes.push("converted unsafe model instance ->update($request->all()) to ->update($request->validated())");
      }
      ctx[codeKey] = code;
    }

    return { ctx, changed, notes };
  },
};

// ── 12. Livewire Pagination Tailwind Theme Guard ──────────────────────────────
const livewirePaginationTailwindGuard = {
  id: "livewire-pagination-tailwind",
  fields: ["code", "content"],
  run(ctx) {
    const key = ctx.code !== undefined ? "code" : "content";
    if (!ctx || typeof ctx[key] !== "string" || !ctx[key].trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let src = ctx[key];
    let changed = false;
    const notes = [];

    // Deteksi penggunaan trait WithPagination di kelas Livewire
    if (
      /use\s+WithPagination\b/i.test(src) &&
      !/\$paginationTheme\b/i.test(src)
    ) {
      src = src.replace(
        /(use\s+WithPagination\s*;)/i,
        `$1\n\n    protected string $paginationTheme = 'tailwind';`
      );
      changed = true;
      notes.push("configured $paginationTheme = 'tailwind' on Livewire component");
    }

    ctx[key] = src;
    return { ctx, changed, notes };
  },
};

// ── 13. Backend Image WebP Conversion Guard ───────────────────────────────────
const backendImageWebpConvertGuard = {
  id: "backend-image-webp-convert",
  fields: ["code", "content"],
  run(ctx) {
    const key = ctx.code !== undefined ? "code" : "content";
    if (!ctx || typeof ctx[key] !== "string" || !ctx[key].trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let src = ctx[key];
    let changed = false;
    const notes = [];

    // Cek apakah file PHP menangani upload gambar
    const handlesImageUpload =
      /(?:->file\(['"][^'"]*(?:image|photo|avatar|logo|cover|thumb)[^'"]*['"]\)|->store\(['"][^'"]*(?:images?|photos?|avatars?|uploads?)[^'"]*['"]\)|->storeAs\(|\$this->(?:image|photo|avatar)->store)/i.test(src);

    if (handlesImageUpload) {
      // 1. Suntikkan helper convertToWebp jika belum ada di class
      if (!/function\s+convertToWebp\b/i.test(src)) {
        const helperMethod =
          `\n    /**\n` +
          `     * Convert uploaded image (JPG/PNG) to WebP format for optimal performance.\n` +
          `     */\n` +
          `    protected function convertToWebp($file, string $directory = 'uploads'): string\n` +
          `    {\n` +
          `        $extension = strtolower($file->getClientOriginalExtension());\n` +
          `        $filename = pathinfo($file->hashName(), PATHINFO_FILENAME) . '.webp';\n` +
          `        $destinationPath = storage_path('app/public/' . $directory);\n` +
          `\n` +
          `        if (!file_exists($destinationPath)) {\n` +
          `            mkdir($destinationPath, 0755, true);\n` +
          `        }\n` +
          `\n` +
          `        $fullPath = $destinationPath . '/' . $filename;\n` +
          `\n` +
          `        if (in_array($extension, ['jpg', 'jpeg', 'png', 'webp'])) {\n` +
          `            $imageContent = file_get_contents($file->getRealPath());\n` +
          `            $image = @imagecreatefromstring($imageContent);\n` +
          `            if ($image !== false) {\n` +
          `                imagepalettetotruecolor($image);\n` +
          `                imagealphablending($image, true);\n` +
          `                imagesavealpha($image, true);\n` +
          `                imagewebp($image, $fullPath, 85);\n` +
          `                imagedestroy($image);\n` +
          `                return $directory . '/' . $filename;\n` +
          `            }\n` +
          `        }\n` +
          `\n` +
          `        return $file->store($directory, 'public');\n` +
          `    }\n`;

        // Sisipkan sebelum closing bracket kelas PHP
        const lastBraceIdx = src.lastIndexOf("}");
        if (lastBraceIdx !== -1) {
          src = src.slice(0, lastBraceIdx) + helperMethod + src.slice(lastBraceIdx);
          changed = true;
          notes.push("injected convertToWebp helper method into controller/component");
        }
      }

      // 2. Hubungkan pemanggilan store ke convertToWebp
      // (a) $request->file('image')->store('directory') -> $this->convertToWebp($request->file('image'), 'directory')
      const reqStoreRegex = /\$request->file\(\s*['"]([a-z0-9_-]*(?:image|photo|avatar|logo|cover|thumb)[a-z0-9_-]*)['"]\s*\)->store\(\s*['"]([^'"]*)['"](?:,\s*['"][^'"]*['"])?\)/gi;
      if (reqStoreRegex.test(src)) {
        src = src.replace(reqStoreRegex, (m, field, dir) => {
          return `$this->convertToWebp($request->file('${field}'), '${dir}')`;
        });
        changed = true;
        notes.push("routed controller $request->file()->store() through convertToWebp()");
      }

      // (b) Livewire $this->image->store('directory') -> $this->convertToWebp($this->image, 'directory')
      const lwStoreRegex = /\$this->([a-z0-9_-]*(?:image|photo|avatar|logo|cover|thumb)[a-z0-9_-]*)->store\(\s*['"]([^'"]*)['"](?:,\s*['"][^'"]*['"])?\)/gi;
      if (lwStoreRegex.test(src)) {
        src = src.replace(lwStoreRegex, (m, prop, dir) => {
          return `$this->convertToWebp($this->${prop}, '${dir}')`;
        });
        changed = true;
        notes.push("routed Livewire $this->image->store() through convertToWebp()");
      }
    }

    ctx[key] = src;
    return { ctx, changed, notes };
  },
};

const webQualityGuards = [
  responsiveViewportGuard,
  buttonInteractiveGuard,
  crudFormHygieneGuard,
  livewireActionLoadingGuard,
  schemaDatabaseRulesGuard,
  routeCliSafetyGuard,
  imageA11yPerformanceGuard,
  externalLinksSecurityGuard,
  alpineLivewireUxGuard,
  formA11yErrorFeedbackGuard,
  securityOwaspHardeningGuard,
  livewirePaginationTailwindGuard,
  backendImageWebpConvertGuard,
];

module.exports = {
  webQualityGuards,
  responsiveViewportGuard,
  buttonInteractiveGuard,
  crudFormHygieneGuard,
  livewireActionLoadingGuard,
  schemaDatabaseRulesGuard,
  routeCliSafetyGuard,
  imageA11yPerformanceGuard,
  externalLinksSecurityGuard,
  alpineLivewireUxGuard,
  formA11yErrorFeedbackGuard,
  securityOwaspHardeningGuard,
  livewirePaginationTailwindGuard,
  backendImageWebpConvertGuard,
  isSafeBladeUnescapedExpr,
  resolveValidatedFieldsSet,
};
