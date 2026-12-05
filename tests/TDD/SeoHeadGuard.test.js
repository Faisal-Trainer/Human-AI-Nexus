/**
 * 🧪 TDD Fixtures: agent/core/guards/seo — guard seo-head-dynamic.
 *
 * Menegakkan "SOP orang baru" sebagai Guard (bukan dokumen): tiap layout yang
 * Nexus generate wajib membuka <head> dengan SEO dinamis penuh (title/description/
 * keywords/robots/canonical/OG/Twitter/csrf + kantung structured_data), bersistem
 * @yield, TANPA PII yang di-hardcode. Kontrak: detect → fix → idempoten, dan
 * non-destruktif (tag yang sudah ada tidak diduplikasi/ditimpa).
 *
 * Semua operasi di atas string + tmp telemetry dir. Tidak menyentuh disk nyata.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const Guards = require("../../agent/core/guards");
const GuardRunner = Guards.GuardRunner;
const {
  seoHeadDynamic,
  ensureSeoHead,
  SEO_ELEMENTS,
  MARKER,
} = require("../../agent/core/guards/seo");

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

// ── 1. Kontrak guard + ekspor ───────────────────────────────────────────────
check(
  "guard diekspor index.js sebagai SEO_HEAD",
  Guards.SEO_HEAD === seoHeadDynamic,
);
check("guard punya id", seoHeadDynamic.id === "seo-head-dynamic");
check(
  "guard fields = ['html']",
  Array.isArray(seoHeadDynamic.fields) && seoHeadDynamic.fields[0] === "html",
);
check(
  "SEO_ELEMENTS non-empty & unik",
  SEO_ELEMENTS.length > 0 &&
    new Set(SEO_ELEMENTS.map((e) => e.key)).size === SEO_ELEMENTS.length,
);
check(
  "guard tidak menyebut nama/identitas orang",
  !/faisal|bukittinggi|linkedin|schema\.org|application\/ld\+json/i.test(
    JSON.stringify(SEO_ELEMENTS),
  ),
);

// ── 2. Fix: head kosong SEO → semua tag dinamis disuntik ────────────────────
(function injectsAllMissing() {
  const html =
    "<html><head>\n  @livewireStyles\n</head><body>{{ \$slot }}</body></html>";
  const r = ensureSeoHead(html);
  check("fix: changed === true", r.changed === true);
  check(
    "fix: semua elemen dilaporkan ditambah",
    r.added.length === SEO_ELEMENTS.length,
  );
  check(
    "fix: title dinamis @yield ada",
    /<title>@yield\('title', config\('app\.name'\)\)<\/title>/.test(r.html),
  );
  check(
    "fix: canonical url()->current() ada",
    /rel="canonical" href="@yield\('canonical', url\(\)->current\(\)\)"/.test(
      r.html,
    ),
  );
  check(
    "fix: OG title/desc/url/og:type ada",
    /property="og:title"/.test(r.html) &&
      /property="og:description"/.test(r.html) &&
      /property="og:url"/.test(r.html) &&
      /property="og:type"/.test(r.html),
  );
  check("fix: twitter:card ada", /name="twitter:card"/.test(r.html));
  check(
    "fix: csrf-token ada",
    /name="csrf-token" content="{{ csrf_token\(\) }}"/.test(r.html),
  );
  check(
    "fix: kantung structured_data ada",
    /@yield\('structured_data'\)/.test(r.html),
  );
  check("fix: ditandai dengan komentar MARKER", r.html.includes(MARKER));
  check(
    "fix: konten body utuh tak berubah",
    /\{\{ \$slot \}\}/.test(r.html) && /@livewireStyles/.test(r.html),
  );
  check(
    "fix: injeksi sebelum </head>, hanya satu </head>",
    (r.html.match(/<\/head>/gi) || []).length === 1,
  );
})();

// ── 3. Idempoten: panggil kedua = no-op ─────────────────────────────────────
(function idempotent() {
  const html = "<html><head></head><body>x</body></html>";
  const a = ensureSeoHead(html);
  const b = ensureSeoHead(a.html);
  check(
    "idempoten: changed false pada panggilan kedua",
    b.changed === false && b.added.length === 0,
  );
  check("idempoten: html stabil (tidak dobel suntik)", b.html === a.html);
})();

// ── 4. Non-destruktif: tag yang sudah ada tidak diduplikasi ─────────────────
(function preservesExisting() {
  const html =
    "<html><head>\n" +
    "  <title>Halaman Saya</title>\n" +
    '  <meta name="description" content="sudah ada">\n' +
    '  <meta property="og:title" content="OG sudah ada">\n' +
    "</head><body>y</body></html>";
  const r = ensureSeoHead(html);
  check(
    "non-destruktif: title asli dipertahankan",
    /<title>Halaman Saya<\/title>/.test(r.html),
  );
  check(
    "non-destruktif: title tidak diduplikasi",
    (r.html.match(/<title/gi) || []).length === 1,
  );
  check(
    "non-destruktif: description asli dipertahankan",
    /content="sudah ada"/.test(r.html),
  );
  check(
    "non-destruktif: description tidak diduplikasi",
    (r.html.match(/name="description"/gi) || []).length === 1,
  );
  check(
    "non-destruktif: og:title tidak diduplikasi",
    (r.html.match(/property="og:title"/gi) || []).length === 1,
  );
  check(
    "non-destruktif: hanya sisanya yang ditambah",
    r.added.includes("canonical") &&
      !r.added.includes("title") &&
      !r.added.includes("description") &&
      !r.added.includes("og:title"),
  );
})();

// ── 5. Tidak ada </head> → tak pernah mengubah ──────────────────────────────
(function noHead() {
  const html = "<div>partial blade, bukan layout</div>";
  const r = ensureSeoHead(html);
  check("no-head: changed false", r.changed === false);
  check("no-head: html tak berubah", r.html === html);
  const empty = ensureSeoHead("");
  check(
    "no-head: string kosong aman",
    empty.changed === false && empty.html === "",
  );
})();

// ── 6. Guard.run + GuardRunner telemetry (tmp dir) ──────────────────────────
(function guardRun() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-seo-guard-"));
  const runner = new GuardRunner({
    telemetryDir: tmp,
    getProject: () => "fixture",
  });
  const html = "<html><head></head><body>z</body></html>";
  const r1 = runner.run("SEO_HEAD", [seoHeadDynamic], { html }, {});
  check(
    "run: fired pada head kosong SEO",
    r1.report[0].fired === true && r1.ctx.html.includes("<title>"),
  );
  const r2 = runner.run(
    "SEO_HEAD",
    [seoHeadDynamic],
    { html: r1.ctx.html },
    {},
  );
  check(
    "run: idempoten via runner (fired false)",
    r2.report[0].fired === false && r2.ctx.html === r1.ctx.html,
  );
  check(
    "run: ctx non-string html tak meledak",
    (() => {
      try {
        return seoHeadDynamic.run({ html: null }, {}).changed === false;
      } catch {
        return false;
      }
    })(),
  );
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* tmp cleanup best-effort */
  }
})();

if (failures > 0) {
  console.error(`\n❌ SeoHeadGuard fixtures: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  "\n✅ SeoHeadGuard fixtures: all checks passed (guard SEO head dinamis)",
);
