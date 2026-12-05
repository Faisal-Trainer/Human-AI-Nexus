/**
 * 🧩 SEO head guards — deterministik, tanpa LLM, non-destruktif.
 *
 * Kontrak guard (lihat guards/index.js + GuardRunner):
 *   { id, fields: ['html'], run(ctx, host) -> { ctx, changed, notes } }
 *   detect   : guard memutuskan sendiri ada/tidaknya pekerjaan (changed=false
 *              bila <head> sudah lengkap) — tanpa efek samping.
 *   fix      : menyuntik HANYA tag SEO dinamis yang belum ada, tepat sebelum
 *              </head>. Tag/teks yang sudah ada dibiarkan utuh (in-place).
 *   idempoten: panggilan kedua di atas hasil pertama = no-op.
 *
 * Filosofi (konvensi Guard vs Bot): ini BUKAN penasih SEO (bot `seo-analyzer`
 * yang menilai), melainkan invariante pembuatan — setiap layout yang Nexus
 * generate dijamin punya "pembuka" SEO dinamis (title/description/canonical/
 * OG/Twitter/robots/csrf) bersistem @yield sehingga tiap halaman bisa
 * menimpanya. Tidak ada JSON-LD/Structured Data di sini (kantung `@yield
 * ('structured_data')` disediakan bila diperlukan), dan TIDAK ADA data
 * identitas pribadi yang di-hardcode — semua default diambil dari config/app.
 */

// Ordered canonical SEO head. `re` mendeteksi keberadaan; `line` yang disuntik.
// Semuanya Blade dinamis (@yield / config / url()->current()) supaya reusable
// lintas proyek tanpa menyalin identitas siapa pun.
const SEO_ELEMENTS = [
  {
    key: "title",
    re: /<title[\s>]/i,
    line: "<title>@yield('title', config('app.name'))</title>",
  },
  {
    key: "description",
    re: /<meta\s+name=["']description["']/i,
    line: "<meta name=\"description\" content=\"@yield('meta_description', config('app.name'))\">",
  },
  {
    key: "keywords",
    re: /<meta\s+name=["']keywords["']/i,
    line: "<meta name=\"keywords\" content=\"@yield('meta_keywords', '')\">",
  },
  {
    key: "robots",
    re: /<meta\s+name=["']robots["']/i,
    line: "<meta name=\"robots\" content=\"@yield('robots', 'index, follow')\">",
  },
  {
    key: "canonical",
    re: /<link\s+[^>]*rel=["']canonical["']/i,
    line: '<link rel="canonical" href="@yield(\'canonical\', url()->current())">',
  },
  {
    key: "og:type",
    re: /<meta\s+property=["']og:type["']/i,
    line: "<meta property=\"og:type\" content=\"@yield('og_type', 'website')\">",
  },
  {
    key: "og:title",
    re: /<meta\s+property=["']og:title["']/i,
    line: "<meta property=\"og:title\" content=\"@yield('og_title', config('app.name'))\">",
  },
  {
    key: "og:description",
    re: /<meta\s+property=["']og:description["']/i,
    line: "<meta property=\"og:description\" content=\"@yield('og_description', config('app.name'))\">",
  },
  {
    key: "og:url",
    re: /<meta\s+property=["']og:url["']/i,
    line: '<meta property="og:url" content="@yield(\'og_url\', url()->current())">',
  },
  {
    key: "og:site_name",
    re: /<meta\s+property=["']og:site_name["']/i,
    line: '<meta property="og:site_name" content="{{ config(\'app.name\') }}">',
  },
  {
    key: "og:locale",
    re: /<meta\s+property=["']og:locale["']/i,
    line: "<meta property=\"og:locale\" content=\"@yield('og_locale', 'en_US')\">",
  },
  {
    key: "twitter:card",
    re: /<meta\s+name=["']twitter:card["']/i,
    line: "<meta name=\"twitter:card\" content=\"@yield('twitter_card', 'summary_large_image')\">",
  },
  {
    key: "twitter:title",
    re: /<meta\s+name=["']twitter:title["']/i,
    line: "<meta name=\"twitter:title\" content=\"@yield('twitter_title', config('app.name'))\">",
  },
  {
    key: "twitter:description",
    re: /<meta\s+name=["']twitter:description["']/i,
    line: "<meta name=\"twitter:description\" content=\"@yield('twitter_description', config('app.name'))\">",
  },
  {
    key: "csrf-token",
    re: /<meta\s+name=["']csrf-token["']/i,
    line: '<meta name="csrf-token" content="{{ csrf_token() }}">',
  },
  {
    key: "structured-data",
    re: /@yield\(\s*['"]structured_data['"]/i,
    line: "@yield('structured_data')",
  },
];

const MARKER = "NEXUS SEO dynamic head";

/**
 * Pure, idempotent: kembalikan { html, changed, added[] } dengan hanya tag SEO
 * yang hilang disuntik sebelum </head>. Bila tidak ada </head> sama sekali,
 * html dikembalikan utuh (changed=false) — guard ini tidak pernah membuat head.
 */
function ensureSeoHead(html) {
  if (typeof html !== "string" || html.length === 0)
    return { html, changed: false, added: [] };
  if (!/<\/head>/i.test(html)) return { html, changed: false, added: [] };
  const missing = SEO_ELEMENTS.filter((el) => !el.re.test(html));
  if (missing.length === 0) return { html, changed: false, added: [] };
  const block =
    `    {{-- ${MARKER} (injected by seo-head-dynamic guard) --}}\n` +
    missing.map((el) => `    ${el.line}`).join("\n") +
    "\n";
  const next = html.replace(/<\/head>/i, `${block}  </head>`);
  return { html: next, changed: true, added: missing.map((el) => el.key) };
}

const seoHeadDynamic = {
  id: "seo-head-dynamic",
  fields: ["html"],
  run(ctx, host = {}) {
    const result = ensureSeoHead(ctx.html);
    if (!result.changed) return { ctx, changed: false };
    ctx.html = result.html;
    if (host.log) {
      host.log(
        `      🩹 Injected ${result.added.length} dynamic SEO tag(s) into layout <head>: ${result.added.join(", ")}`,
        "warning",
      );
    }
    return {
      ctx,
      changed: true,
      notes: [`injected seo head: ${result.added.join(", ")}`],
    };
  },
};

module.exports = { seoHeadDynamic, ensureSeoHead, SEO_ELEMENTS, MARKER };
