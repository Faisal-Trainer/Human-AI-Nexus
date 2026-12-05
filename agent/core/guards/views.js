/**
 * 🎨 View guards (theme, navigasi, dark-variant, SEO per halaman) — deterministik,
 * tanpa LLM. Ditujakan untuk HTML entry-point (welcome.blade.php, layouts/*) dan
 * blade komponen Livewire. Semua pure + idempoten: boleh dijalankan dua kali
 * (generation-time reconcile + ExecutionPhase pre-heal) tanpa efek berantai.
 *
 * FIX #18 theme-bootstrap  : class-based dark mode + toggle yang benar-benar works
 * FIX #19 nav-links        : menu navigasi + logo/judul yang bisa diklik ke home
 * FIX #20 dark-variants    : pasangan `dark:` untuk utilitas light-only
 * FIX #21 page-seo-sections: @section SEO dinamis per halaman
 * FIX #49 placeholder-livewire : `<livewire:kebab-name>` → button wire:click
 * FIX #50 crud-ui-polish   : card container, row hover, th padding, action pill,
 *                            tbody divide, empty-state td
 */

// ── FIX #18 — theme bootstrap ───────────────────────────────────────────────
// Tailwind v4 memakai `prefers-color-scheme` sebagai variant dark DEFAULT.
// Tanpa `@custom-variant dark (&:where(.dark, .dark *))`, menambah class `dark`
// ke <html> (hasil toggle) tidak mengubah apa pun — inilah "switch mati" yang
// dilaporkan user. Script pre-paint mencegah FOUC (flash of light content).
const THEME_SCRIPT = `<script>
        // NEXUS theme bootstrap (injected by theme-bootstrap guard): class-based
        // dark mode + toggle, applied before first paint to avoid a flash.
        (function () {
            function apply(dark) {
                document.documentElement.classList.toggle('dark', dark);
                try { localStorage.setItem('nexus-theme', dark ? 'dark' : 'light'); } catch (e) {}
                document.dispatchEvent(new CustomEvent('nexus:theme', { detail: { dark: dark } }));
            }
            var stored = null;
            try { stored = localStorage.getItem('nexus-theme'); } catch (e) {}
            apply(stored ? stored === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches);
            window.nexusToggleTheme = function () {
                apply(!document.documentElement.classList.contains('dark'));
            };
        })();
    </script>`;

const CUSTOM_VARIANT =
  '<style type="text/tailwindcss">\n        @custom-variant dark (&:where(.dark, .dark *));\n    </style>';

const THEME_TOGGLE_BUTTON = `<button type="button" onclick="window.nexusToggleTheme()" aria-label="Toggle light and dark mode" title="Toggle theme"
                    class="inline-flex items-center justify-center w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors">
                    <svg class="w-4 h-4 hidden dark:block" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"/></svg>
                    <svg class="w-4 h-4 block dark:hidden" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/></svg>
                </button>`;

/**
 * Pure, idempoten: pastikan sebuah halaman entry-point punya (a) variant dark
 * class-based, (b) script theme pre-paint + `window.nexusToggleTheme`, dan
 * (c) tombol toggle di header bila header ada. Hanya bagian yang hilang yang
 * disuntik — halaman yang sudah lengkap tidak berubah sama sekali.
 */
function ensureThemeBootstrap(html) {
  if (typeof html !== "string" || !/<\/head>/i.test(html))
    return { html, changed: false, added: [] };
  let out = html;
  const added = [];

  // Variant class-based hanya diperlukan Play CDN; di jalur Vite ia hidup di
  // resources/css/app.css (guard css-dark-variant). Jangan suntik lewat HTML
  // saat @vite aktif agar tak ada gaya yatim yang langsung dibuang blok #33.
  if (!/@custom-variant\s+dark/.test(out) && !/@vite\s*\(/i.test(out)) {
    out = out.replace(/<\/head>/i, `    ${CUSTOM_VARIANT}\n  </head>`);
    added.push("custom-variant");
  }
  if (!/nexusToggleTheme/.test(out)) {
    out = out.replace(/<\/head>/i, `    ${THEME_SCRIPT}\n  </head>`);
    added.push("theme-script");
  }
  // Tombol toggle: hanya bila ada <header> dan belum ada switch tema.
  if (
    /<header[\s>]/i.test(out) &&
    !/nexusToggleTheme\(/.test(out) &&
    added.includes("theme-script")
  ) {
    out = out.replace(
      /(<header[^>]*>)/i,
      `$1\n            <div class="flex justify-end px-4 py-2">${THEME_TOGGLE_BUTTON}</div>`,
    );
    added.push("toggle-button");
  }

  // FIX #33 — satu mesin Tailwind = VITE (keputusan arsitektur user). Play CDN
  // bersifat runtime dan menimpa CSS build; `dark:`-nya berbasis media-query
  // sehingga toggle `.dark` jadi tidak konsisten antar halaman (home vs login).
  // Aturan deterministik: bila `@vite(...)` hadir, BUANG blok Play CDN — tag
  // <script>@tailwindcss/browser + <style type="text/tailwindcss"> miliknya.
  // Class-based dark dipindah ke resources/css/app.css (guard css-dark-variant)
  // lalu aset di-rebuild paksa oleh ExecutionPhase agar CSS hasil build ikut.
  if (/@vite\s*\(/i.test(out) && /@tailwindcss\/browser/i.test(out)) {
    const before = out;
    out = out.replace(
      /[ \t]*<script[^>]*@tailwindcss\/browser[^>]*>[\s\S]*?<\/script>\s*\n?/gi,
      "",
    );
    out = out.replace(
      /[ \t]*<style[^>]*text\/tailwindcss[^>]*>[\s\S]*?<\/style>\s*\n?/gi,
      "",
    );
    if (out !== before) added.push("single-tailwind-engine-vite");
  }

  if (!added.length) return { html, changed: false, added: [] };
  return { html: out, changed: true, added };
}

const themeBootstrap = {
  id: "theme-bootstrap",
  fields: ["html"],
  run(ctx, host = {}) {
    const r = ensureThemeBootstrap(ctx.html);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return {
      ctx,
      changed: true,
      notes: [`theme bootstrap: ${r.added.join(", ")}`],
    };
  },
};

// ── FIX #19 — navigasi + logo yang bisa diklik ──────────────────────────────
const NAV_MARKER = "NEXUS nav links";

/**
 * Pure, idempoten: (a) bungkus blok logo/judul pertama di header dengan
 * `<a href="/">` bila belum berupa tautan, (b) suntik menu navigasi dari daftar
 * route (`[{path,label}]`, default Home) ke header. Header tanpa menu adalah
 * penyebab "tidak ada navbar untuk perpindahan halaman".
 */
function ensureNavLinks(html, routes, navRoutes) {
  // navRoutes (opsional, dari blueprint) digabung setelah routes eksplisit —
  // menu navigasi akhirnya mencerminkan halaman nyata proyek, bukan Home saja.
  const merged = [...new Set([...(routes || []), ...(navRoutes || [])])];
  if (typeof html !== "string" || !/<header[\s>]/i.test(html))
    return { html, changed: false, notes: [] };
  let out = html;
  const notes = [];
  const links = (
    Array.isArray(merged) && merged.length
      ? merged
      : [{ path: "/", label: "Home" }]
  ).slice(0, 6);

  // (a) Logo/judul -> tautan home. Prefer elemen JUDUL (h1/h2) karena pengguna
  // menunjuk "judul maupun logo"; kalau header tanpa heading, fallback ke
  // div/span ber-class brand/logo/title/font-*. Bungkus dengan <a href="/">
  // bila belum berupa tautan.
  const headerMatch = out.match(/(<header[^>]*>)([\s\S]*?)(<\/header>)/i);
  if (headerMatch && !/<a\s+[^>]*href=["']\/?["']/i.test(headerMatch[2])) {
    const inner = headerMatch[2];
    const headingRe = /<(h1|h2)(\s[^>]*)?>([\s\S]*?)<\/\1>/i;
    const brandRe =
      /<(h1|h2|span|div)([^>]*class="[^"]*(?:font-(?:bold|extrabold|black)|text-2xl|text-xl|brand|logo|title)[^"]*"[^>]*)>([\s\S]*?)<\/\1>/i;
    const tm = inner.match(headingRe) || inner.match(brandRe);
    if (tm && !/<a\s/i.test(tm[3] || "")) {
      const attrs = tm[2] || "";
      const wrapped = `<a href="/" class="inline-flex items-center gap-3 hover:opacity-90 transition-opacity"><${tm[1]}${attrs}>${tm[3]}</${tm[1]}></a>`;
      out =
        out.slice(0, headerMatch.index + headerMatch[1].length) +
        inner.replace(tm[0], wrapped) +
        out.slice(headerMatch.index + headerMatch[1].length + inner.length);
      notes.push("logo linked to home");
    }
  }

  // (b) Menu navigasi — jangan suntik bila header sudah punya >=1 tautan.
  const newHeader = out.match(/(<header[^>]*>)([\s\S]*?)(<\/header>)/i);
  if (newHeader) {
    const anchorCount = (newHeader[2].match(/<a\s/gi) || []).length;
    const hasMenu = /<nav[\s>]|<ul[^>]*class="[^"]*(?:nav|menu|space-x)/i.test(
      newHeader[2],
    );
    if (!hasMenu && anchorCount <= 1) {
      const items = links
        .map(
          (l) =>
            `<li><a href="${l.path}" class="text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">${l.label}</a></li>`,
        )
        .join("\n                        ");
      // FIX #45 — nav yang disuntik jatuh TEPAT SEBELUM </header>, yaitu di
      // LUAR kontainer `max-w-7xl mx-auto` header (yang sudah ditutup lebih
      // dulu). Tanpa wrapper centering, link nempel ke tepi kiri viewport dan
      // tak sejajar logo/header (keluhan "navbarnya di samping"). Bungkus nav
      // dengan kontainer lebar yang sama dengan baris header utama.
      const menu = `{{-- ${NAV_MARKER} (injected by nav-links guard) --}}\n        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-3"><nav class="flex items-center gap-1"><ul class="flex items-center gap-4">${items}</ul></nav></div>`;
      out = out.replace(newHeader[3], `    ${menu}\n        ${newHeader[3]}`);
      notes.push(`nav menu (${links.length} link(s))`);
    }
  }

  if (!notes.length) return { html, changed: false, notes: [] };
  return { html: out, changed: true, notes };
}

const navLinks = {
  id: "nav-links",
  fields: ["html", "routes"],
  run(ctx) {
    const r = ensureNavLinks(ctx.html, ctx.routes, ctx.navRoutes);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX #20 — pasangan dark: untuk utilitas light-only ──────────────────────
// Komponen hasil-generasi sering memakai palet light saja (`bg-white`,
// `text-gray-700`), sehingga kartu/tabel tetap putih saat halaman dark. Peta
// ini deterministik dan hanya menambah variant yang BELUM ada (idempoten).
const DARK_PAIRS = [
  ["bg-white", "dark:bg-slate-800"],
  ["bg-gray-50", "dark:bg-slate-900"],
  ["bg-gray-100", "dark:bg-slate-800"],
  ["bg-gray-200", "dark:bg-slate-700"],
  ["bg-slate-50", "dark:bg-slate-900"],
  ["bg-slate-100", "dark:bg-slate-800"],
  ["text-gray-900", "dark:text-slate-100"],
  ["text-gray-800", "dark:text-slate-100"],
  ["text-gray-700", "dark:text-slate-300"],
  ["text-gray-600", "dark:text-slate-300"],
  ["text-gray-500", "dark:text-slate-400"],
  ["text-gray-400", "dark:text-slate-500"],
  ["text-slate-900", "dark:text-slate-100"],
  ["text-slate-800", "dark:text-slate-100"],
  ["text-slate-700", "dark:text-slate-300"],
  ["text-slate-600", "dark:text-slate-300"],
  ["border-gray-200", "dark:border-slate-700"],
  ["border-gray-300", "dark:border-slate-600"],
  ["border-slate-200", "dark:border-slate-700"],
  ["divide-gray-200", "dark:divide-slate-700"],
  ["hover:bg-gray-100", "dark:hover:bg-slate-700"],
  ["hover:bg-gray-50", "dark:hover:bg-slate-800"],
  ["placeholder-gray-500", "dark:placeholder-slate-400"],
];

/**
 * Pure, idempoten: untuk tiap class-attribute, tambahkan pasangan `dark:` dari
 * utilitas light-only yang belum punya variant dark pada family yang sama.
 * Token ber-modifier (`hover:bg-white`) ikut dipetakan lewat DARK_PAIRS.
 */
function ensureDarkVariants(bladeCode) {
  if (typeof bladeCode !== "string" || !/class="[^"]*"/.test(bladeCode))
    return bladeCode;
  return bladeCode.replace(/class="([^"]*)"/g, (_m, list) => {
    const tokens = list.split(/\s+/).filter(Boolean);
    const tokenSet = new Set(tokens);
    const prefix = (t) => t.slice(0, t.lastIndexOf("-") + 1);
    const out = [];
    for (const tok of tokens) {
      out.push(tok);
      const pair = DARK_PAIRS.find(([light]) => light === tok);
      if (!pair) continue;
      const dark = pair[1];
      // Family ini sudah punya variant dark (shade sama atau beda) -> jangan
      // tumpuk (`bg-white dark:bg-slate-900` jangan dapat -800 juga).
      if (tokenSet.has(dark)) continue;
      const hasFamily = [...tokenSet].some(
        (t) => t !== dark && /^dark:/.test(t) && prefix(t) === prefix(dark),
      );
      if (hasFamily) continue;
      // Sisipkan tepat SETELAH token light pasangannya -> classlist terbaca
      // natural (`bg-white dark:bg-slate-800`) dan tetap idempoten.
      out.push(dark);
    }
    return `class="${out.join(" ")}"`;
  });
}

const darkVariants = {
  id: "blade-dark-variants",
  fields: ["html", "viewCode"],
  run(ctx) {
    const target = typeof ctx.html === "string" ? "html" : "viewCode";
    const src = ctx[target];
    const next = ensureDarkVariants(src);
    if (next === src) return { ctx, changed: false };
    ctx[target] = next;
    return {
      ctx,
      changed: true,
      notes: ["added dark: variants to light-only utilities"],
    };
  },
};

// ── FIX #21 — SEO dinamis per halaman ───────────────────────────────────────
const SEO_SECTION_MARKER = "NEXUS page SEO";

/**
 * Kantong yang dibaca layout (seo-head-dynamic) adalah @yield. Halaman harus
 * menyuplai @section, kalau tidak semua halaman berbagi metadata identik.
 * Pure + idempoten: section yang sudah ada tidak disentuh, dan title statis
 * diganti `@yield('title', …)` supaya layout bisa meng-override.
 */
function ensurePageSeoSections(html, meta = {}) {
  if (typeof html !== "string" || !/<\/head>/i.test(html))
    return { html, changed: false, notes: [] };
  const title = meta.title || "Home";
  const description =
    meta.description ||
    `${title} — ${meta.siteName || "application"} page. Laravel Livewire Tailwind stack.`;
  let out = html;
  const notes = [];

  // FIX#52 — inventaris section per-kantong. injeksi sekarang PER SECTION
  // (bukan blok penuh): begitu satu section ada di mana pun di file, guard
  // tidak menyuntik duplikat (bug lama: `twitter_title`/`robots` hilang ->
  // blok utuh tersuntik ulang -> `@section('title')` dobel + quote rusak).
  const want = [
    ["title", `@section('title', '${escSingle(title)}')`],
    [
      "meta_description",
      `@section('meta_description', '${escSingle(description)}')`,
    ],
    ["og_title", `@section('og_title', '${escSingle(title)}')`],
    [
      "og_description",
      `@section('og_description', '${escSingle(description)}')`,
    ],
    ["og_type", `@section('og_type', '${meta.ogType || "website"}')`],
    ["canonical", "@section('canonical', url()->current())"],
    [
      "robots",
      `@section('robots', '${escSingle(meta.robots || "index, follow")}')`,
    ],
    ["twitter_title", `@section('twitter_title', '${escSingle(title)}')`],
    [
      "twitter_description",
      `@section('twitter_description', '${escSingle(description)}')`,
    ],
    [
      "twitter_card",
      `@section('twitter_card', '${meta.image ? "summary_large_image" : "summary"}')`,
    ],
  ];
  if (meta.keywords)
    want.push([
      "meta_keywords",
      `@section('meta_keywords', '${escSingle(meta.keywords)}')`,
    ]);
  if (meta.image) {
    want.push([
      "og_image",
      `@section('og_image', asset('${escSingle(meta.image)}'))`,
    ]);
    want.push([
      "twitter_image",
      `@section('twitter_image', asset('${escSingle(meta.image)}'))`,
    ]);
  }

  // Upgrade path dulu: blok generik lama (fallback guard "… page. … stack.")
  // dinaikkan ke description blueprint. Pola ini hanya pernah dihasilkan
  // guard sendiri, jadi section buatan user/tpl tidak pernah disentuh.
  if (meta.description) {
    const genericRe =
      /@section\('(meta_description|og_description)',\s*'[^']*\bpage\.\s+[^']*stack\.'\)/g;
    const upgraded = out.replace(
      genericRe,
      (_m, sec) => `@section('${sec}', '${escSingle(description)}')`,
    );
    if (upgraded !== out) {
      out = upgraded;
      notes.push("SEO description upgraded from generic template");
    }
  }

  const missingLines = want
    .filter(([name]) => !new RegExp(`@section\\('${name}'`).test(out))
    .map(([, line]) => line);

  // FIX#56 — halaman STANDALONE (welcome generasi: punya <head> sendiri, tanpa
  // @extends) tidak punya layout yang consume @section — meta tag tidak pernah
  // ter-render meski guard "sudah menyuntik". Untuk halaman tipe ini, tag
  // literal <meta> disuntik tepat SEBELUM </head>; blok @section mati dibuang.
  const standalone = !/@extends\(/.test(out);
  if (standalone) {
    // Buang blok @section lama hasil guard ini (inert di halaman standalone).
    const cleaned = out.replace(
      new RegExp(
        `\\n?\\{\\{-- ${SEO_SECTION_MARKER} \\(injected by page-seo-sections guard\\) --\\}\\}\\n(?:@section\\([^\\n]*\\n)*`,
        "g",
      ),
      "\n",
    );
    if (cleaned !== out) {
      out = cleaned;
      notes.push("inert @section block removed (standalone)");
    }
    const attrExists = (re) => re.test(out);
    const tags = [];
    const push = (re, tag) => {
      if (!attrExists(re)) tags.push(tag);
    };
    const q = (s) =>
      String(s)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;");
    push(
      /<meta name="description"/i,
      `<meta name="description" content="${q(description)}">`,
    );
    if (meta.keywords)
      push(
        /<meta name="keywords"/i,
        `<meta name="keywords" content="${q(meta.keywords)}">`,
      );
    push(
      /<meta name="robots"/i,
      `<meta name="robots" content="${q(meta.robots || "index, follow")}">`,
    );
    push(
      /<meta property="og:title"/i,
      `<meta property="og:title" content="${q(title)}">`,
    );
    push(
      /<meta property="og:description"/i,
      `<meta property="og:description" content="${q(description)}">`,
    );
    push(
      /<meta property="og:type"/i,
      `<meta property="og:type" content="${q(meta.ogType || "website")}">`,
    );
    push(
      /<link rel="canonical"/i,
      `<link rel="canonical" href="{{ url()->current() }}">`,
    );
    push(
      /<meta name="twitter:card"/i,
      `<meta name="twitter:card" content="${meta.image ? "summary_large_image" : "summary"}">`,
    );
    push(
      /<meta name="twitter:title"/i,
      `<meta name="twitter:title" content="${q(title)}">`,
    );
    push(
      /<meta name="twitter:description"/i,
      `<meta name="twitter:description" content="${q(description)}">`,
    );
    if (meta.image) {
      push(
        /<meta property="og:image"/i,
        `<meta property="og:image" content="{{ asset('${q(meta.image)}') }}">`,
      );
      push(
        /<meta name="twitter:image"/i,
        `<meta name="twitter:image" content="{{ asset('${q(meta.image)}') }}">`,
      );
    }
    if (tags.length || notes.length) {
      if (tags.length) {
        const block =
          `    {{-- ${SEO_SECTION_MARKER} tags (injected by page-seo-sections guard; standalone page) --}}\n    ` +
          tags.join("\n    ") +
          "\n";
        out = out.replace(/[ \t]*<\/head>/i, `${block}</head>`);
        notes.push(`${tags.length} literal meta tag(s) (standalone)`);
      }
      // Title statis juga harus dikonversi SEBELUM return — kalau tidak,
      // pass berikutnya baru menyentuhnya dan idempotensi pecah.
      if (/<title>(?!@)[^<]*<\/title>/i.test(out)) {
        out = out.replace(
          /<title>(?!@)[^<]*<\/title>/i,
          `<title>@yield('title', '${escSingle(title)}')</title>`,
        );
        notes.push("dynamic title tag");
      }
      return { html: out, changed: true, notes };
    }
    // Standalone tanpa tag baru: title statis tetap didinamiskan.
    if (/<title>(?!@)[^<]*<\/title>/i.test(out)) {
      out = out.replace(
        /<title>(?!@)[^<]*<\/title>/i,
        `<title>@yield('title', '${escSingle(title)}')</title>`,
      );
      notes.push("dynamic title tag");
      return { html: out, changed: true, notes };
    }
    if (notes.length) return { html: out, changed: true, notes };
    return { html, changed: false, notes: [] };
  }

  if (missingLines.length && !standalone) {
    // Suntik hanya section yang hilang, TEPAT SETELAH </head>, dengan marker
    // agar upgrade pass berikutnya bisa mengenali blok ini sebagai milik guard.
    const block =
      `{{-- ${SEO_SECTION_MARKER} (injected by page-seo-sections guard) --}}\n` +
      missingLines.join("\n") +
      "\n";
    out = out.replace(/<\/head>/i, `</head>\n${block}`);
    notes.push(`${missingLines.length} SEO section(s)`);
  }

  // <title> statis -> dinamis, hanya untuk halaman standalone (punya </head>).
  if (/<title>(?!@)[^<]*<\/title>/i.test(out)) {
    out = out.replace(
      /<title>(?!@)[^<]*<\/title>/i,
      `<title>@yield('title', '${escSingle(title)}')</title>`,
    );
    notes.push("dynamic title tag");
  }

  if (!notes.length) return { html, changed: false, notes: [] };
  return { html: out, changed: true, notes };
}

function escSingle(s) {
  return String(s)
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\r?\n/g, " ");
}

const pageSeoSections = {
  id: "page-seo-sections",
  fields: ["html", "meta"],
  run(ctx) {
    const r = ensurePageSeoSections(ctx.html, ctx.meta || {});
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX #26 — Bootstrap → Tailwind class translation ────────────────────────
// The LLM sprinkles Bootstrap class names (`card`, `btn btn-primary`,
// `form-input`, `form-label`) into Livewire partials. Tailwind defines none of
// them, so those elements render unstyled (the "Save button / form looks broken"
// complaint). This is a deterministic, token-exact translate: a Bootstrap token
// is swapped for its Tailwind equivalent, but any utility in the SAME family
// (matching prefix) that the author already wrote wins — so `card p-4`
// keeps `p-4`, not `p-4 p-5`. Pure + idempotent (translated tokens are gone,
// so a second pass is a no-op). Also hardens tables for small screens by
// wrapping a bare `<table>` so horizontal overflow scrolls instead of clipping
// (the "not responsive" complaint).
const BOOTSTRAP_CLASS_MAP = [
  ["card", "rounded-xl border border-gray-200 bg-white p-5 shadow-sm"],
  [
    "btn",
    "inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition-colors focus:outline-none",
  ],
  ["btn-primary", "bg-indigo-600 text-white hover:bg-indigo-700"],
  ["btn-secondary", "bg-gray-200 text-gray-800 hover:bg-gray-300"],
  ["btn-danger", "bg-red-600 text-white hover:bg-red-700"],
  ["btn-success", "bg-green-600 text-white hover:bg-green-700"],
  [
    "form-input",
    "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500",
  ],
  [
    "form-control",
    "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500",
  ],
  [
    "form-select",
    "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500",
  ],
  ["form-label", "mb-1 block text-sm font-medium text-gray-700"],
  ["form-text", "mt-1 text-sm text-gray-500"],
  ["alert", "rounded-md border px-4 py-3 text-sm"],
  ["alert-danger", "border-red-200 bg-red-50 text-red-700"],
  ["alert-success", "border-green-200 bg-green-50 text-green-700"],
  // FIX #46 — LLM menaruh kelas badge Bootstrap (`badge badge-sm bg-green-500
  // text-white`) di kartu detail. Tailwind tak mengenal `badge`, jadi angka
  // clicks tampil mentah dan menimpa judul (keluhan "ga ada UI"). Petakan ke
  // pill Tailwind; warna (bg-*/text-*) karya penulis tetap menang via
  // deteksi konflik keluarga di ensureBootstrapClasses.
  ["badge", "inline-flex items-center rounded-full px-2 py-1 font-medium"],
  ["badge-sm", "px-2 py-0.5 text-xs"],
  ["badge-pill", "rounded-full"],
];

function ensureBootstrapClasses(bladeCode) {
  if (typeof bladeCode !== "string" || !/class="[^"]*"/.test(bladeCode))
    return bladeCode;
  const map = new Map(BOOTSTRAP_CLASS_MAP);
  let out = bladeCode.replace(/class="([^"]*)"/g, (_m, list) => {
    const tokens = list.split(/\s+/).filter(Boolean);
    const result = [];
    for (const tok of tokens) {
      if (!map.has(tok)) {
        result.push(tok);
        continue;
      }
      const repl = map.get(tok).split(/\s+/);
      const have = new Set(tokens);
      for (const rc of repl) {
        // Author already wrote a utility in this family -> keep theirs.
        const fam = rc.slice(0, rc.lastIndexOf("-") + 1);
        let conflict = false;
        for (const h of have) {
          if (h === rc) continue;
          if (h.startsWith(rc) || (fam && h.startsWith(fam) && h !== rc)) {
            conflict = true;
            break;
          }
        }
        if (!conflict && !result.includes(rc)) result.push(rc);
      }
    }
    return `class="${result.join(" ")}"`;
  });

  // Responsive table: a `<table>` not already inside an `overflow-x-auto`
  // wrapper gets one, so wide tables scroll on phones instead of overflowing.
  if (/<table[\s>]/i.test(out) && !/overflow-x-auto/.test(out)) {
    out = out.replace(
      /([ \t]*)(<table[\s>][\s\S]*?<\/table>)/i,
      (_m, ind, tbl) =>
        `${ind}<div class="overflow-x-auto">\n${ind}  ${tbl}\n${ind}</div>`,
    );
  }
  // FIX #38 — perkuat tabel DATA Livewire yang di-LLM kotak ke kartu selebar
  // ponsel. Bukti regen #19 (serve): kolom "Link Analytics Table" bertumpuk jadi
  // kubangan tak terbaca krn (a) wrapper kartu `max-w-md` (~448px) utk tabel 5
  // kolom, (b) `table-fixed` memaksa kolom sempit sama rata sehingga URL/judul
  // panjang luber menimpa tetangga, (c) `sm:overflow-x-hidden` MENG-CLIP alih-alih
  // scroll. Deterministik + idempoten: lebarkan kontainer, kolom ikut isi dengan
  // lantai min-width, overflow tetap scroll di semua breakpoint.
  out = hardenTableLayout(out);
  // FIX #47 — perluas kartu ber-grid multi-kolom yang dikunci selebar ponsel.
  out = widenNarrowGrid(out);
  return out;
}

// FIX #38 — pure, idempotent data-table layout hardening (dipanggil di atas).
// Hanya menyentuh view yang punya <table>; tanpa tabel -> no-op mutlak.
function hardenTableLayout(out) {
  if (!/<table[\s>]/i.test(out)) return out;
  // (c) jangan pernah clip tabel horizontal — scroll, di breakpoint mana pun.
  out = out.replace(/\s+(?:sm:|md:|lg:)?overflow-x-hidden\b/g, "");
  // (a) tabel data tak boleh dikurung kartu selebar ponsel.
  out = out.replace(/\bmax-w-(?:xs|sm|md|lg)\b/g, "max-w-full");
  // (b) kolom fixed tanpa lebar eksplisit membuat sel panjang saling menimpa;
  //     biarkan kolom mengikuti isi + beri min-width agar wrapper scroll bekerja.
  out = out.replace(/\btable-fixed\b/g, "table-auto min-w-full");
  return out;
}

// FIX #47 — pure, idempotent. Bukti regen #23 (serve): kartu `short-urls-detail`
// memakai `max-w-md` (448px) yang membungkus `grid ... md:grid-cols-2 lg:grid-cols-3`.
// Tiap kolom jadi ~90px sehingga tombol `rounded-full` kolaps jadi lingkaran dan
// teks saling menimpa ("ga ada UI"). Aturan aman & sempit: HANYA bila view punya
// grid >=2 kolom (form biasa tak kena), lebarkan pembungkus `max-w-(xs|sm|md|lg)`
// -> `max-w-4xl` agar kartu bernapas. Tanpa grid multi-kolom -> no-op mutlak.
function widenNarrowGrid(out) {
  if (typeof out !== "string") return out;
  const hasMultiColGrid =
    /(?:^|[\s:"])grid-cols-[2-9]\b|(?:^|[\s"])(?:sm|md|lg|xl):grid-cols-[2-9]\b/.test(
      out,
    );
  if (!hasMultiColGrid) return out;
  return out.replace(/\bmax-w-(?:xs|sm|md|lg)\b/g, "max-w-4xl");
}

const bootstrapClasses = {
  id: "bootstrap-classes",
  fields: ["html", "viewCode"],
  run(ctx) {
    const target =
      typeof ctx.html === "string" && /class="[^"]*"/.test(ctx.html)
        ? "html"
        : "viewCode";
    const src = ctx[target];
    if (typeof src !== "string") return { ctx, changed: false };
    const next = ensureBootstrapClasses(src);
    if (next === src) return { ctx, changed: false };
    ctx[target] = next;
    return {
      ctx,
      changed: true,
      notes: ["translated Bootstrap classes to Tailwind"],
    };
  },
};

// ── FIX #32 — Tailwind v4 CSS entry: class-based dark variant ───────────────
// app.css cukup `@import "tailwindcss"` hasil template. Default variant `dark:`
// di v4 = `@media (prefers-color-scheme)` — menambah class `.dark` ke <html>
// (hasil toggle) TIDAK mengubah apa pun di CSS hasil build Vite. Selama bug ini
// hanya terjadi di mesin build, tapi begitu pipeline beralih ke @vite penuh
// (tanpa CDN) toggle mati lagi — guard murah, idempoten, schema-independent.
function ensureCssDarkVariant(css) {
  if (typeof css !== "string" || !/@import\s+["']tailwindcss["']/.test(css))
    return css;
  if (/@custom-variant\s+dark/.test(css)) return css;
  return css.replace(
    /(@import\s+["']tailwindcss["'];?)/,
    "$1\n\n/* NEXUS: class-based dark mode (toggle) + Figtree display font — injected by css-dark-variant guard */\n@custom-variant dark (&:where(.dark, .dark *));\n@theme {\n    --font-sans: 'Figtree', ui-sans-serif, system-ui, sans-serif;\n}",
  );
}

const DESIGN_TOKENS_MARKER = "/* NEXUS: design-tokens */";

/**
 * Pure, idempoten: suntikkan CSS custom properties dari blueprint.ui_design_system
 * (:root light + .dark terpisah + semantic tokens) ke resources/css/app.css.
 */
function ensureDesignTokensCss(css, designSystem) {
  if (typeof css !== "string") return css;
  if (css.includes(DESIGN_TOKENS_MARKER)) return css;

  const Designer = require("../../tools/Designer");
  const designer = new Designer();
  const ds = designSystem && typeof designSystem === "object" ? designSystem : {};
  const normalized = designer.validateAndNormalizePalette(
    ds.color_palette,
    ds.industry || "B2B_SAAS",
  );
  const light = normalized.palette;
  const dark =
    ds.dark_palette && typeof ds.dark_palette === "object"
      ? { ...normalized.dark, ...ds.dark_palette }
      : normalized.dark;
  const sem =
    ds.semantic_colors && typeof ds.semantic_colors === "object"
      ? { ...normalized.semantic, ...ds.semantic_colors }
      : normalized.semantic;

  const block = [
    "",
    DESIGN_TOKENS_MARKER,
    ":root {",
    `    --nexus-primary: ${light.primary};`,
    `    --nexus-secondary: ${light.secondary};`,
    `    --nexus-accent: ${light.accent};`,
    `    --nexus-bg: ${light.background};`,
    `    --nexus-surface: ${light.surface};`,
    `    --nexus-fg: ${light.foreground};`,
    `    --nexus-muted: ${light.muted};`,
    `    --nexus-success: ${sem.success};`,
    `    --nexus-warning: ${sem.warning};`,
    `    --nexus-danger: ${sem.danger};`,
    `    --nexus-info: ${sem.info};`,
    "}",
    ".dark {",
    `    --nexus-primary: ${dark.primary};`,
    `    --nexus-secondary: ${dark.secondary};`,
    `    --nexus-accent: ${dark.accent};`,
    `    --nexus-bg: ${dark.background};`,
    `    --nexus-surface: ${dark.surface};`,
    `    --nexus-fg: ${dark.foreground};`,
    `    --nexus-muted: ${dark.muted};`,
    "}",
  ].join("\n");

  return `${css.trimEnd()}\n${block}\n`;
}

const cssDarkVariant = {
  id: "css-dark-variant",
  fields: ["css"],
  run(ctx) {
    if (typeof ctx.css !== "string") return { ctx, changed: false };
    const next = ensureCssDarkVariant(ctx.css);
    if (next === ctx.css) return { ctx, changed: false };
    ctx.css = next;
    return {
      ctx,
      changed: true,
      notes: ["@custom-variant dark injected (class-based dark mode)"],
    };
  },
};

// ── FIX #34 — Blade directives di dalam <!-- --> HTML comment ───────────────
// Blade men-compile directive (mis. @vite) MESKIPUN berada di dalam komentar
// HTML `<!-- ... -->` (hanya `{{-- --}}` yang diabaikan). Sebuah komentar yang
// menyebut "@vite" sebagai teks -> di-compile jadi Vite::__invoke() tanpa arg ->
// "Too few arguments" 500 (bukti regen #16: welcome 500 dari komentar FIX#33).
// Guard ini menggandakan `@` ( -> `@@vite` ) untuk tiap token `@kata` di dalam
// blok komentar sehingga Blade merender teks `@vite` secara literal. Idempoten:
// `@@` tidak di-match lagi.
function ensureHtmlCommentBladeSafe(html) {
  if (typeof html !== "string" || html.indexOf("<!--") === -1) return html;
  return html.replace(/<!--[\s\S]*?-->/g, (comment) =>
    comment.replace(/(^|[^@\\])@([a-zA-Z_][\w-]*)/g, "$1@@$2"),
  );
}

const htmlCommentBladeSafe = {
  id: "html-comment-blade-safe",
  fields: ["html"],
  run(ctx) {
    if (typeof ctx.html !== "string") return { ctx, changed: false };
    const next = ensureHtmlCommentBladeSafe(ctx.html);
    if (next === ctx.html) return { ctx, changed: false };
    ctx.html = next;
    return {
      ctx,
      changed: true,
      notes: ["Blade directives escaped inside HTML comment (compile-safe)"],
    };
  },
};

// ── FIX #49 — Placeholder Livewire component resolver ──────────────────────
// Local LLM (qwen2.5-coder) sering menyalin template docs Livewire apa adanya:
// `<livewire:kebab-name wire:click="deleteShortUrl(5)" />` atau
// `@livewire('component-name', [...])`. Livewire mencoba resolve sebagai class
// nyata → ComponentNotFoundException (500 di /short-urls). Deterministic:
// (a) bila tag membawa `wire:click`/`wire:submit`, ubah menjadi <button> dengan
// Tailwind action-pill + atribut wire: yang sama; (b) selain itu strip tag.
// Idempoten: setelah transform, pola `kebab-name`/`component-name`/dst hilang.
const PLACEHOLDER_NAMES =
  "kebab-name|component-name|placeholder-name|placeholder|my-component|new-component|your-component";
const LIVWIRE_PLACEHOLDER_TAG = new RegExp(
  `<livewire:\\s*((?:${PLACEHOLDER_NAMES}))((?:[^>"]|"[^"]*")*?)(?:\\s*\\/?)>` +
    `(?:\\s*<\\/livewire:\\s*\\1\\s*>)?`,
  "gi",
);
const LIVWIRE_PLACEHOLDER_DIRECTIVE = new RegExp(
  `@livewire\\s*\\(\\s*['"](?:${PLACEHOLDER_NAMES})['"][^)]*\\)`,
  "gi",
);

function deriveActionLabel(expr) {
  const m = String(expr).match(/([A-Za-z][A-Za-z0-9]*)/);
  if (!m) return "Action";
  const word = m[1]
    .replace(/([A-Z])/g, " $1")
    .trim()
    .split(/\s+/)[0];
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function resolvePlaceholderLivewire(html) {
  if (typeof html !== "string") return { html, changed: false, notes: [] };
  let out = html;
  const notes = [];
  out = out.replace(LIVWIRE_PLACEHOLDER_TAG, (_m, _name, attrs = "") => {
    const wireClick = (attrs.match(/wire:click="([^"]*)"/i) || [])[1];
    const wireSubmit = (attrs.match(/wire:submit(?:\.\w+)?="([^"]*)"/i) ||
      [])[1];
    if (wireClick) {
      const label = deriveActionLabel(wireClick);
      notes.push(`placeholder → wire:click button (${wireClick})`);
      return `<button type="button" wire:click="${wireClick}" class="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-900/40 dark:text-red-300 dark:hover:bg-red-900/60 transition-colors whitespace-nowrap">{{ __('${label}') }}</button>`;
    }
    if (wireSubmit) {
      notes.push(`placeholder → wire:submit button (${wireSubmit})`);
      return `<button type="submit" class="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">{{ __('Submit') }}</button>`;
    }
    notes.push("placeholder stripped (no action attached)");
    return "";
  });
  const before = out;
  out = out.replace(LIVWIRE_PLACEHOLDER_DIRECTIVE, "");
  if (out !== before) notes.push("@livewire('placeholder') stripped");
  if (!notes.length) return { html, changed: false, notes: [] };
  return { html: out, changed: true, notes };
}

const placeholderLivewire = {
  id: "livewire-placeholder-resolver",
  fields: ["html", "viewCode"],
  run(ctx) {
    const target =
      typeof ctx.html === "string" &&
      /<livewire[:\s]|@livewire\s*\(/i.test(ctx.html)
        ? "html"
        : "viewCode";
    const src = ctx[target];
    if (typeof src !== "string") return { ctx, changed: false };
    const r = resolvePlaceholderLivewire(src);
    if (!r.changed) return { ctx, changed: false };
    ctx[target] = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX #50 — CRUD UI polish (card, hover, th padding, action pill, divide) ─
// View tabel Livewire hasil generasi default terlihat "mentah": baris tanpa
// hover, <th> tanpa padding/typography, tombol aksi masih text-link biru polos,
// <tbody> tanpa divide-y (border-b manual), empty-state pakai <th colspan> yang
// salah semantik, card wrapper kotak (`shadow rounded p-4`). Guard ini melakukan
// upgrade deterministik ke standar UI Tailwind yang readable tanpa LLM:
//   (a) card container → rounded-xl border + shadow-sm + p-5
//   (b) <tbody> tanpa divide → divide-y divide-slate-100 dark:divide-slate-700
//   (c) <tr class="border-b ..."> tanpa hover → tambah hover + transition
//   (d) <th scope="col"> tanpa class → padding + uppercase tracking
//   (e) <thead> tanpa border-b → border bawah tipis
//   (f) text-link biru di sel aksi → pill button (indigo)
//   (g) <th colspan class="text-center"> empty-state → <td colspan> + italic
// Semua cek-before-write, idempoten (pass kedua = no-op). Tidak menyentuh view
// tanpa tabel (form-only / detail card-only) untuk false-positive minimal.
function polishCrudUi(html) {
  if (typeof html !== "string") return { html, changed: false, notes: [] };
  if (!/<table[\s>]/i.test(html)) return { html, changed: false, notes: [] };
  let out = html;
  const notes = [];
  let cur;

  // (a) card container upgrade — pola khas: shadow + bg-white + rounded (bare) + p-4
  cur = out.replace(
    /class="([^"]*?)\bshadow\b([^"]*?)\bbg-white\b([^"]*?)\brounded\b(?![a-z-])([^"]*?)\bp-4\b([^"]*?)"/g,
    (_m, a, b, c, d, e) => {
      if (/rounded-(?:xl|lg|2xl|md|sm)\b/.test(_m)) return _m;
      notes.push("card container → rounded-xl + border + shadow-sm");
      return `class="${a}shadow-sm${b}bg-white${c}rounded-xl${d}p-5${e} border border-slate-200 dark:border-slate-700"`;
    },
  );
  if (cur !== out) out = cur;

  // (b) tbody divide-y (hanya bila belum punya divide-*)
  cur = out.replace(
    /<tbody(?![^>]*\bdivide-)([^>]*)>/g,
    (_m, attrs) =>
      `<tbody class="divide-y divide-slate-100 dark:divide-slate-700"${attrs}>`,
  );
  if (cur !== out) {
    out = cur;
    notes.push("tbody divide-y added");
  }

  // (c) tr hover — hanya bila baris sudah punya border-b/t/border-x (data row)
  cur = out.replace(
    /<tr([^>]*?)class="([^"]*)"([^>]*)>/g,
    (_m, pre, cls, post) => {
      if (/\bhover:/.test(cls)) return _m;
      if (!/\bborder-[btxy]\b|\bborder\b(?![-a-z])/.test(cls)) return _m;
      return `<tr${pre}class="${cls} hover:bg-slate-50 dark:hover:bg-slate-700\/50 transition-colors"${post}>`;
    },
  );
  if (cur !== out) {
    out = cur;
    notes.push("table row hover state added");
  }

  // (d) <th scope="col"> tanpa class → padding + uppercase
  cur = out.replace(
    /<th(\s+scope="[^"]*")(?![^>]*\bclass=)([^>]*)>/g,
    (_m, scope, rest) =>
      `<th${scope} class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-slate-400"${rest}>`,
  );
  if (cur !== out) {
    out = cur;
    notes.push("bare <th> → padding + uppercase");
  }

  // (e) <thead> tanpa border-b → border bawah tipis
  cur = out.replace(
    /<thead([^>]*?)class="([^"]*)"([^>]*)>/g,
    (_m, pre, cls, post) => {
      if (/\bborder-b\b/.test(cls)) return _m;
      return `<thead${pre}class="${cls} border-b border-slate-200 dark:border-slate-700"${post}>`;
    },
  );
  if (cur !== out) {
    out = cur;
    notes.push("thead border-b added");
  }

  // (f) action-cell text-link biru → pill button. Konteks: <a> dengan mr-* atau
  // gap-* (menandakan dia bagian grup aksi) ATAU target="_blank" (link keluar
  // resource). Regex sadar-kutip: `"..."` di-consume sebagai satu unit agar `>`
  // di dalam Blade expression (`{{ $x->prop }}`) tidak memecah match.
  cur = out.replace(
    /<a((?:[^>"]|"[^"]*")*?)class="([^"]*?)\b(?:text-blue-500|text-indigo-500|text-sky-500|underline)\b([^"]*?)"((?:[^>"]|"[^"]*")*?)>/g,
    (_m, pre, clsA, clsB, post) => {
      const full = `${clsA} ${clsB}`;
      // hanya di grup aksi (mr/gap) ATAU href ke resource luar (target=_blank)
      if (!/\b(?:mr|me|gap)-/.test(full) && !/target="_blank"/.test(_m))
        return _m;
      const stripped = full
        .replace(
          /\b(?:text-blue-500|text-indigo-500|text-sky-500|hover:text-[a-z]+-\d+|underline|mr-\d|me-\d|gap-\d)\b/g,
          "",
        )
        .replace(/\s+/g, " ")
        .trim();
      return `<a${pre}class="${stripped ? stripped + " " : ""}inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-900\/40 dark:text-indigo-300 dark:hover:bg-indigo-900\/60 transition-colors whitespace-nowrap"${post}>`;
    },
  );
  if (cur !== out) {
    out = cur;
    notes.push("action link → indigo pill button");
  }

  // (g) empty-state <th colspan="N" class="text-center">…</th> → <td> + italic
  cur = out.replace(
    /<th[^>]*\bcolspan="(\d+)"[^>]*\bclass="([^"]*)"[^>]*>([\s\S]*?)<\/th>/g,
    (m, span, cls, inner) => {
      if (!/text-center/.test(cls)) return m;
      return `<td colspan="${span}" class="px-4 py-8 text-center text-sm text-gray-500 dark:text-slate-400 italic">${inner}</td>`;
    },
  );
  if (cur !== out) {
    out = cur;
    notes.push("empty-state <th> → styled <td>");
  }

  if (out === html) return { html, changed: false, notes: [] };
  return { html: out, changed: true, notes };
}

const crudUiPolish = {
  id: "crud-ui-polish",
  fields: ["html", "viewCode"],
  run(ctx) {
    const target =
      typeof ctx.html === "string" && /<table[\s>]/i.test(ctx.html)
        ? "html"
        : "viewCode";
    const src = ctx[target];
    if (typeof src !== "string") return { ctx, changed: false };
    const r = polishCrudUi(src);
    if (!r.changed) return { ctx, changed: false };
    ctx[target] = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// FIX#53 — "kegunaan tiap page kurang jelas": kartu modul Livewire hanya
// menampilkan nama komponen (heading ALL CAPS) tanpa penjelasan fungsinya.
// Guard ini menyuntik satu baris tujuan (subtitle) di bawah heading kartu yang
// memegang tag komponen <livewire:kebab-name /> — kalimat dipilih dari
// sufiks jenis (table/form/detail) dan nama entitas yang disingularisasi.
// Idempoten lewat marker `nexus:module-purpose`; hanya berjalan pada halaman
// penuh (tidak masuk COMPONENT_SAFE, jadi partial Livewire dilewati phase).
const PURPOSE_MARKER = "nexus:module-purpose";
const PURPOSE_KINDS = new Set([
  "table",
  "index",
  "form",
  "create",
  "detail",
  "show",
]);
const PURPOSE_ACRONYMS = { url: "URL", api: "API", seo: "SEO", id: "ID" };

function purposeSingular(word) {
  const w = word.toLowerCase();
  if (/ies$/.test(w) && w.length > 3) return w.slice(0, -3) + "y";
  if (/(ses|xes|zes|ches|shes)$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
  return w;
}

function purposeEntity(kebab, singular) {
  const parts = String(kebab).split("-").filter(Boolean);
  const kind = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";
  const words = PURPOSE_KINDS.has(kind) ? parts.slice(0, -1) : parts;
  const list = words.map((w, i) =>
    singular && i === words.length - 1 ? purposeSingular(w) : w,
  );
  const human = list
    .map(
      (w) =>
        PURPOSE_ACRONYMS[w.toLowerCase()] || w[0].toUpperCase() + w.slice(1),
    )
    .join(" ");
  return human || "data";
}

function purposeSentence(kebab) {
  const parts = String(kebab).split("-").filter(Boolean);
  const kind = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";
  const one = purposeEntity(kebab, true);
  if (kind === "table" || kind === "index")
    return `Browse and manage every ${one} record \u2014 edit or delete right from this table.`;
  if (kind === "form" || kind === "create")
    return `Add new ${one} records \u2014 the form saves each entry straight to the database.`;
  if (kind === "detail" || kind === "show")
    return `Inspect a single ${one} record with all of its fields.`;
  return `Live ${one} module wired to the database.`;
}

function ensureModulePurpose(html) {
  if (!/<livewire:[\w-]+|&lt;livewire:[\w-]+/.test(html))
    return { html, changed: false, notes: "" };
  const names = [];
  // Kartu modul: elemen <h2> yang diikuti (<=700 karakter) oleh tag komponen
  // `</livewire:NAME` (atau bentuk escape `&lt;livewire:NAME`). Lookahead
  // menahan match agar tidak pernah menyeberang ke kartu berikutnya.
  const cardRe =
    /(<h2\b[^>]*>[^<]*<\/h2>)([\s\S]{0,700}?)(?=<livewire:([\w-]+)|&lt;livewire:([\w-]+))/g;
  const out = html.replace(cardRe, (whole, h2, mid, g3, g4) => {
    const name = g3 || g4;
    if (!name || mid.includes(PURPOSE_MARKER)) return whole;
    names.push(name);
    const line = purposeSentence(name);
    // Heading dibungkus kolom flex agar subtitle jatuh tepat di bawahnya,
    // bukan menyamping di baris header kartu.
    return (
      `<div class="flex flex-col gap-0.5">${h2}` +
      `<p class="text-xs text-slate-500 dark:text-slate-400">${line}</p>` +
      `{{-- ${PURPOSE_MARKER} --}}</div>${mid}`
    );
  });
  if (!names.length) return { html, changed: false, notes: "" };
  return {
    html: out,
    changed: true,
    notes: `module purpose lines: ${[...new Set(names)].join(", ")}`,
  };
}

const modulePurposeLines = {
  id: "module-purpose-lines",
  fields: ["html"],
  run(ctx) {
    if (typeof ctx.html !== "string") return { ctx, changed: false };
    const r = ensureModulePurpose(ctx.html);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// FIX#54 — regen #28 membuktikan LLM bisa meng-haluinasikan target @include
// (`layouts.nav` padahal view yang ada `layouts.navigation`) — 500 di SEMUA
// halaman karena partial dirender lewat layout. Guard ini memvalidasi setiap
// `@include/@extends('a.b')` terhadap indeks view nyata (ctx.views):
// sufiks sinonim ditulis ulang; target tak dikenal dibuang jadi komentar
// Blade. Idempoten: directive yang sudah diperbaiki tidak match lagi.
const INCLUDE_REPAIR_MARKER = "nexus:include-repair";
const INCLUDE_SYNONYMS = { nav: "navigation", header: "navigation" };

function ensureIncludeTargets(html, viewNames) {
  const set = new Set(Array.isArray(viewNames) ? viewNames : []);
  if (!set.size) return { html, changed: false, notes: "" };
  if (!/@(?:include|extends)\s*\(\s*'[\w.\-]+'/.test(html))
    return { html, changed: false, notes: "" };
  const fixes = [];
  const out = html.replace(
    /@(include|extends)(\s*\(\s*)'([\w.\-]+)'([^\n)]*\)?)/g,
    (whole, dir, open, view, rest) => {
      if (set.has(view)) return whole;
      const parts = view.split(".");
      const syn = INCLUDE_SYNONYMS[parts[parts.length - 1]];
      if (syn) {
        const cand = [...parts.slice(0, -1), syn].join(".");
        if (set.has(cand)) {
          fixes.push(`${view}->${cand}`);
          return `@${dir}${open}'${cand}'${rest}`;
        }
      }
      fixes.push(`${view}->removed`);
      return `{{-- ${INCLUDE_REPAIR_MARKER} ${dir}('${view}'): view not found --}}`;
    },
  );
  if (!fixes.length) return { html, changed: false, notes: "" };
  return {
    html: out,
    changed: true,
    notes: `include targets repaired: ${fixes.join(", ")}`,
  };
}

const includeTargetRepair = {
  id: "include-target-repair",
  fields: ["html", "views"],
  run(ctx) {
    if (typeof ctx.html !== "string") return { ctx, changed: false };
    const r = ensureIncludeTargets(ctx.html, ctx.views);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// FIX#54b — navigasi hasil regen memakai `{{ Auth::user()->name }}` TANPA
// pembungkus @auth; dirender untuk guest = "Attempt to read property name on
// null" -> 500 di semua halaman yang pakai layout. Guard ini membuat setiap
// pembacaan user login null-safe (`?->`), selaras filosofi nullSafeViewReads
// di sisi Livewire. Guest cukup melihat slot kosong, bukan error page.
function ensureAuthUserNullSafe(html) {
  if (typeof html !== "string") return { html, changed: false, notes: "" };
  let hits = 0;
  const out = html.replace(
    /((?:Auth::user|auth\(\)->user)\(\))->(?!\?)/g,
    (_m, head) => {
      hits++;
      return `${head}?->`;
    },
  );
  if (!hits) return { html, changed: false, notes: "" };
  return {
    html: out,
    changed: true,
    notes: `auth-user reads null-safe x${hits}`,
  };
}

const authUserNullSafe = {
  id: "auth-user-nullsafe",
  fields: ["html", "viewCode"],
  run(ctx) {
    const r = ensureAuthUserNullSafe(ctx.html);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// FIX#54c — regen #28 menghapus grup route profile namun navigation.blade.php
// warisan Breeze masih memanggil route('profile.edit') -> "Route [..] not
// defined" = 500. Guard ini membungkus `route('NAME')` tanpa-argumen dengan
// `Route::has()` agar nama yang hilang jatuh ke '#' (degradasi tautan, bukan
// crash). Idempoten: pemanggilan yang sudah dibungkus `? route(...)` dilewati.
function ensureRouteFallback(html) {
  if (typeof html !== "string" || !/\broute\(\s*'[\w.\-]+'\s*\)/.test(html))
    return { html, changed: false, notes: "" };
  const hits = [];
  const out = html.replace(
    /\broute\(\s*'([\w.\-]+)'\s*\)/g,
    (m, name, offset) => {
      // sudah ada dalam bentuk fallback -> lewati (cek dua karakter sebelum)
      if (html.slice(Math.max(0, offset - 2), offset) === "? ") return m;
      hits.push(name);
      return `Route::has('${name}') ? route('${name}') : '#'`;
    },
  );
  if (!hits.length) return { html, changed: false, notes: "" };
  return {
    html: out,
    changed: true,
    notes: `route() guarded x${hits.length}: ${[...new Set(hits)].join(", ")}`,
  };
}

const routeMissingFallback = {
  id: "route-missing-fallback",
  fields: ["html"],
  run(ctx) {
    const r = ensureRouteFallback(ctx.html);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX#58 — kartu form CREATE paling atas di halaman entry ─────────────
// UX user (regen #28): visitor pertama harus bisa LANGSUNG membuat short URL;
// kartu tabel yang panjang mendorong form ke bawah. Guard mempartisi blok
// `<!-- Livewire Component: x -->` (stable — urutan asli dipertahankan dalam
// tiap grup) lalu menaruh kartu form/create lebih dulu. Deteksi form: nama
// komponen cocok pola form/create/new ATAU partial-nya (disk, via projectPath)
// memuat <form / wire:submit / wire:model. Idempoten: marker `nexus:form-first`
// di dalam wrapper menandai reorder sudah diterapkan — guard tidak menyentuh
// kartu bernama form bila marker sudah ada (proteksi false-positive reorder2).
const FORM_CARD_RE = /(^|-)(form|create|new)($|-)/i;
function createFormFirst(html, ctx = {}) {
  if (
    typeof html !== "string" ||
    !/<!-- Livewire Component: [\w.-]+ -->/.test(html)
  )
    return { html, changed: false, notes: "" };
  const fs = require("fs");
  const path = require("path");
  const blockRe =
    /([ \t]*)<!-- Livewire Component: ([\w.-]+) -->[\s\S]*?(?=\n[ \t]*<!-- Livewire Component: [\w.-]+ -->|\n[ \t]*<\/div>\s*\n[ \t]*<\/section>)/g;
  const blocks = [];
  let bm;
  while ((bm = blockRe.exec(html))) {
    blocks.push({ ind: bm[1], name: bm[2], text: bm[0] });
  }
  if (blocks.length < 2) return { html, changed: false, notes: "" };
  const isForm = (name) => {
    if (FORM_CARD_RE.test(name)) return true;
    if (!ctx.projectPath) return false;
    try {
      const p = path.join(
        ctx.projectPath,
        "resources",
        "views",
        "livewire",
        `${name}.blade.php`,
      );
      if (!fs.existsSync(p)) return false;
      const v = fs.readFileSync(p, "utf8");
      return /<form\b|wire:submit|wire:model/i.test(v);
    } catch (_) {
      return false;
    }
  };
  // hanya gerbang bila ADA kartu form non-pertama (else no-op stabil)
  const firstForm = blocks.findIndex((b) => isForm(b.name));
  if (firstForm <= 0) return { html, changed: false, notes: "" };
  if (/nexus:form-first/.test(html)) return { html, changed: false, notes: "" };
  const forms = blocks.filter((b) => isForm(b.name));
  const others = blocks.filter((b) => !isForm(b.name));
  const reordered = [...forms, ...others];
  let out = html;
  // replace satu per satu dari akhir supaya offset blok sebelumnya tidak geser;
  // tiap kartu form diberi marker `nexus:form-first` agar pass kedua no-op.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const at = out.indexOf(blocks[i].text);
    if (at === -1) continue;
    let repl = reordered[i].text;
    if (isForm(reordered[i].name) && !repl.includes("nexus:form-first")) {
      repl = repl.replace(/\s*$/, " {{-- nexus:form-first --}}");
    }
    out = out.slice(0, at) + repl + out.slice(at + blocks[i].text.length);
  }
  if (out === html) return { html, changed: false, notes: "" };
  return {
    html: out,
    changed: true,
    notes: `form card(s) [${forms.map((f) => f.name).join(", ")}] moved first`,
  };
}

const createFormFirstGuard = {
  id: "create-form-first",
  fields: ["html", "projectPath"],
  run(ctx) {
    const r = createFormFirst(ctx.html, ctx);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX#59 — ringkasan data pada halaman dashboard ────────────────────────
// dashboard.blade.php warisan Breeze hanya berisi "You're logged in!" — user/
// admin buta terhadap data tersimpan. Guard menyuntik section kartu ringkasan:
// satu kartu per model blueprint (label + total baris + 3 field pertama
// record terbaru), dibaca lewat @php blok self-contained (tidak bergantung
// controller/route). Kolom dari blueprint.schema via ctx.models, UUID id &
// token tidak ditampilkan. Idempoten via marker `nexus:dashboard-cards`.
const DASH_MARKER = "nexus:dashboard-cards";
function escAttr59(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function labelize59(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ");
}
function dashboardSummaryCards(html, ctx = {}) {
  if (typeof html !== "string") return { html, changed: false, notes: "" };
  if (html.includes(DASH_MARKER)) return { html, changed: false, notes: "" };
  const models = Array.isArray(ctx.models) ? ctx.models : [];
  if (!models.length) return { html, changed: false, notes: "" };
  // gerbang: (a) berkas dashboard nyata via relPath — SANGAT disengaja, tidak
  // pernah cocok untuk welcome yang cuma punya link nav "Dashboard"; atau
  // (b) shell Breeze hampir kosong (x-app-layout tanpa komponen embed) —
  // pola "You're logged in!" yang jadi keluhan user/admin regen #28.
  const isDashPage = /(^|\/)dashboard[\w.-]*\.blade\.php$/i.test(
    ctx.relPath || "",
  );
  const sparseContent =
    /<x-app-layout\b/i.test(html) &&
    !/<livewire:|@livewire\(/.test(html) &&
    html.replace(/\s+/g, " ").length < 400;
  if (!isDashPage && !sparseContent) return { html, changed: false, notes: "" };
  const listPhp = models
    .map(
      (m) =>
        `        ['key' => '${m.name}', 'class' => '\\App\\Models\\${m.name}', 'label' => '${escAttr59(labelize59(m.name))}'],`,
    )
    .join("\n");
  const chips = models
    .map(
      (m) =>
        `            <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700/60 p-5">\n                <div class="flex items-center justify-between">\n                    <h3 class="font-bold text-slate-800 dark:text-slate-100 text-sm tracking-tight">${escAttr59(labelize59(m.name) + "s")}</h3>\n                    <span class=\"text-xs font-mono px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400\">{{ $stats['${m.name}']['total'] }}</span>\n                </div>\n                @php($recent = collect($stats['${m.name}']['rows']))\n                @forelse($recent as $row)\n                    <div class=\"mt-3 border-t border-slate-100 dark:border-slate-700/60 pt-2 text-xs text-slate-600 dark:text-slate-300\">\n                        @foreach($row as $k => $v)\n                            <span class=\"inline-block mr-2\"><span class=\"font-semibold\">{{ $k }}:</span> {{ $v !== null ? (strlen((string) $v) > 40 ? substr((string) $v, 0, 37).'…' : $v) : '—' }}@if(!$loop->last)<span class=\"text-slate-300 dark:text-slate-600\"> •</span>@endif</span>\n                        @endforeach\n                    </div>\n                @empty\n                    <p class=\"mt-3 text-xs italic text-slate-400\">Belum ada data tersimpan.</p>\n                @endforelse\n            </div>`,
    )
    .join("\n");
  const section = `        {{-- ${DASH_MARKER} (injected by dashboard-summary-cards guard) --}}\n        @php\n            $stats = [];\n            foreach ([\n${listPhp}\n            ] as $m) {\n                $model = $m['class'];\n                $total = $model::count();\n                $rows = $model::latest()->take(3)->get()->map(function ($r) {\n                    $out = [];\n                    foreach ((array) $r->only($r->getFillable()) as $k => $v) {\n                        if (preg_match('/^(id|.*_token|password.*|deleted_at)$/i', $k)) continue;\n                        if ($v instanceof \\DateTimeInterface) $v = $v->format('d M Y');\n                        $out[$k] = $v;\n                        if (count($out) >= 3) break;\n                    }\n                    return $out;\n                });\n                $stats[$m['key']] = ['total' => $total, 'rows' => $rows];\n            }\n        @endphp\n        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-4">\n            <div>\n                <h2 class="text-xl font-bold text-slate-900 dark:text-slate-100">Data Ringkasan</h2>\n                <p class="text-xs text-slate-500 dark:text-slate-400">Total {{ array_sum(array_column($stats, 'total')) }} record tersimpan di database — 3 terbaru per tabel.</p>\n            </div>\n            <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">\n${chips}\n            </div>\n        </section>\n`;
  let out;
  // anchor 1: buka-tag <main ...> -> section jadi anak PERTAMA (paling atas);
  // anchor 2: tanpa main, sisip sebelum penutup </x-app-layout>/</body>;
  // anchor 3: fallback — tempel di awal dokumen.
  const mainOpen = html.match(/[ \t]*<main\b[^>]*>\r?\n/);
  const closeTag = html.match(/\n[ \t]*<\/(?:x-app-layout|body)>/);
  if (mainOpen) {
    const at = html.indexOf(mainOpen[0]) + mainOpen[0].length;
    out = html.slice(0, at) + "\n" + section + html.slice(at);
  } else if (closeTag) {
    const at = html.indexOf(closeTag[0]);
    out = html.slice(0, at) + "\n" + section + html.slice(at);
  } else {
    out = section + html;
  }
  return {
    html: out,
    changed: true,
    notes: `dashboard cards (${models.length} model)`,
  };
}

const dashboardSummaryGuard = {
  id: "dashboard-summary-cards",
  fields: ["html", "models", "relPath"],
  run(ctx) {
    const r = dashboardSummaryCards(ctx.html, ctx);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── AUDIT#64 — chrome layout di DALAM partial komponen ─────────────────
// partial Livewire (resources/views/livewire/*) memuat `@include
// ('layouts.navigation')` = navbar KEDUA di tengah kartu (avatar kosong +
// hamburger di atas tabel) — hierarki visual rusak (audit eksternal P1).
// Layout sudah menyediakan chrome-nya; komponen tidak boleh menyisipkan
// duplikatnya. Deterministik + idempoten (setelah dibuang, tak ada yang
// cocok pass kedua). Hanya api `layouts.*`; layout itu sendiri tak kena
// (disaring via relPath).
function stripComponentLayoutIncludes(html, ctx = {}) {
  const rel = String((ctx && ctx.relPath) || "").replace(/\\/g, "/");
  const hasInclude = /@include\(\s*['"]layouts\.[\w.]+['"]\s*\)/.test(html || "");
  const hasExtends = /@extends\(\s*['"]layouts\.[\w.]+['"]\s*\)/.test(html || "");
  if (
    typeof html !== "string" ||
    !/resources\/views\/livewire\//.test(rel) ||
    (!hasInclude && !hasExtends)
  )
    return { html, changed: false, notes: "" };
  const hits = [
    ...html.matchAll(/@(?:include|extends)\(\s*['"](layouts\.[\w.]+)['"]\s*\)/g),
  ].map((m) => m[1]);
  let out = html.replace(
    /[ \t]*@include\(\s*['"]layouts\.[\w.]+['"]\s*\)\s*;?[ \t]*\r?\n?/g,
    "",
  );
  if (hasExtends) {
    out = out
      .replace(/[ \t]*@extends\(\s*['"]layouts\.[\w.]+['"]\s*\)\s*;?[ \t]*\r?\n?/g, "")
      .replace(/[ \t]*@section\(\s*['"]content['"]\s*\)[ \t]*\r?\n?/g, "")
      .replace(/[ \t]*@(?:endsection|stop)[ \t]*\r?\n?/g, "");
  }
  return {
    html: out,
    changed: out !== html,
    notes: `removed layout include/extends [${[...new Set(hits)].join(", ")}] from component partial`,
  };
}

const componentLayoutIncludeGuard = {
  id: "component-layout-include-strip",
  fields: ["html", "relPath"],
  run(ctx) {
    const r = stripComponentLayoutIncludes(ctx.html, ctx);
    if (!r.changed) return { ctx, changed: false };
    ctx.html = r.html;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ---------- blade-layout-hygiene ----------
/**
 * Bersihkan isu layout Blade yang sering di-hallusinasi LLM:
 * 1. Naked @custom-variant dark (...); di luar <style> → strip (render raw text)
 * 2. HTML <slot></slot> atau <slot/> → {{ $slot }} (sintaks Blade component)
 */
function ensureBladeLayoutHygiene(html) {
  if (!html || typeof html !== "string") return html;
  let out = html;
  let touched = false;

  // 1. Strip naked @custom-variant lines yang bukan di dalam <style> block
  // Baris-baris ini ter-render sebagai raw text di browser.
  // Tangani juga jika dibungkus @if(file_exists(public_path('build/manifest.json'))) hallucination.
  const cvBefore = out;
  out = out.replace(
    /(?:<!--[^\r\n]*-->\s*)?@if\s*\([^\r\n]*manifest\.json[^\r\n]*\)\s*@custom-variant[^\r\n;]+;?\s*@endif\r?\n?/gi,
    "",
  );
  out = out.replace(/^[ \t]*@custom-variant[^\r\n;]+;?[ \t]*\r?$/gm, "");
  // Bersihkan empty @if(file_exists(...manifest.json...)) @endif yang tertinggal
  out = out.replace(
    /(?:<!--[^\r\n]*-->\s*)?@if\s*\([^\r\n]*manifest\.json[^\r\n]*\)\s*@endif\r?\n?/gi,
    "",
  );
  if (out !== cvBefore) touched = true;

  // 2. Replace <slot></slot> atau <slot /> dengan {{ $slot }}
  const slotBefore = out;
  out = out.replace(/<slot\s*(?:\/>|>\s*<\/slot>)/gi, "{{ $slot }}");
  if (out !== slotBefore) touched = true;

  return touched ? out : html;
}

const bladeLayoutHygiene = {
  id: "blade-layout-hygiene",
  fields: ["html"],
  run(ctx) {
    if (!ctx?.html) return { ctx, changed: false };
    const out = ensureBladeLayoutHygiene(ctx.html);
    if (out === ctx.html) return { ctx, changed: false };
    ctx.html = out;
    return {
      ctx,
      changed: true,
      notes: ["blade layout hygiene: stripped naked @custom-variant / fixed <slot> syntax"],
    };
  },
};
// Roster yang dipakai phase: urutan = comment-safe -> placeholder-resolver ->
// theme -> nav -> dark -> seo -> bootstrap -> module-purpose -> crud-ui-polish.
// comment-safe paling awal (blok komentar harus sudah escape sebelum guard lain
// menyuntik markup); placeholder-resolver kedua (sehingga button hasil
// substitusi ikut dapat dark: variants + bootstrap translation); nav sebelum
// dark (tautan baru langsung dapat variant dark); bootstrap sebelum polish
// (class Bootstrap harus sudah jadi Tailwind sebelum pill di-upgrade);
// crud-ui-polish PALING AKHIR (bergantung pada class Tailwind final).
const viewGuards = [
  htmlCommentBladeSafe,
  bladeLayoutHygiene,
  placeholderLivewire,
  themeBootstrap,
  navLinks,
  darkVariants,
  pageSeoSections,
  bootstrapClasses,
  includeTargetRepair,
  authUserNullSafe,
  routeMissingFallback,
  createFormFirstGuard,
  dashboardSummaryGuard,
  componentLayoutIncludeGuard,
  modulePurposeLines,
  crudUiPolish,
];

module.exports = {
  bladeLayoutHygiene,
  ensureBladeLayoutHygiene,
  viewGuards,
  ensureModulePurpose,
  ensureIncludeTargets,
  ensureAuthUserNullSafe,
  ensureRouteFallback,
  createFormFirst,
  createFormFirstGuard,
  stripComponentLayoutIncludes,
  componentLayoutIncludeGuard,
  dashboardSummaryCards,
  dashboardSummaryGuard,
  DASH_MARKER,
  htmlCommentBladeSafe,
  ensureHtmlCommentBladeSafe,
  placeholderLivewire,
  resolvePlaceholderLivewire,
  themeBootstrap,
  navLinks,
  darkVariants,
  pageSeoSections,
  bootstrapClasses,
  cssDarkVariant,
  crudUiPolish,
  polishCrudUi,
  ensureThemeBootstrap,
  ensureNavLinks,
  ensureDarkVariants,
  ensurePageSeoSections,
  ensureBootstrapClasses,
  hardenTableLayout,
  widenNarrowGrid,
  ensureCssDarkVariant,
  ensureDesignTokensCss,
  DESIGN_TOKENS_MARKER,
  DARK_PAIRS,
  BOOTSTRAP_CLASS_MAP,
  THEME_SCRIPT,
  CUSTOM_VARIANT,
  NAV_MARKER,
  SEO_SECTION_MARKER,
};
