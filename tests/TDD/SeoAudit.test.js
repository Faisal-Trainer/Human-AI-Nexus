/**
 * 🧪 TDD Fixtures: seo-analyzer — bot pemeriksa #6 dengan ledger gap.
 *
 * Dijamin tes ini (offline & deterministik; scan selalu pakai options.root → tmp):
 *   1. helper presence-check: isSeoDoc menyingkirkan <header>, mendeteksi <head>;
 *      countH1, hasBadNoindex, hasTitle/Desc/Canonical/OG/StructuredData;
 *      titleLengthIssue/descLengthIssue hanya menilai teks STATIS (skip `{{ }}`).
 *   2. brokenInternalLinks hanya menandai href literal ber-ekstensi yang tak ada.
 *   3. seo.scan halaman cacat → missing-title + multiple-h1 + bad-noindex +
 *      broken-internal-link + seo-head-incomplete + missing-sitemap; ledger ditulis.
 *   4. proyek SEO rapi → SUCCESS (satu baris).
 *   5. SEED anti-FP di laravel-fresh-template → nol WARNING/CRITICAL, kinds ⊆
 *      {seo-head-incomplete, missing-sitemap} (paling banyak 2 INFO benar).
 *   6. manifest: seo-analyzer terdaftar read_files + write_memory_bucket; roster = 7.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const SEO = require("../../agent/tools/scanners/seo-analyzer");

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

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-seo-"));

  console.log("\n— 1. helper presence-check (stateless) —");
  check("<head> = dokumen SEO", SEO.isSeoDoc("<head><title>x</title></head>"));
  check(
    "<head ...> = dokumen SEO",
    SEO.isSeoDoc('<head class="a"><title>x</title></head>'),
  );
  check(
    "<header> BUKAN dokumen SEO",
    !SEO.isSeoDoc("<header>navbar</header>"),
    "false-positive <header>",
  );
  check(
    "extractTitle mengambil teks",
    SEO.extractTitle("<title> Halo </title>") === "Halo",
  );
  check("hasTitle true", SEO.hasTitle("<head><title>a</title></head>"));
  check("hasTitle false", !SEO.hasTitle("<head></head>"));
  check("countH1 dua", SEO.countH1("<h1>a</h1><h1>b</h1>") === 2);
  check("countH1 nol", SEO.countH1("<h2>a</h2>") === 0);
  check(
    "hasBadNoindex tangkap noindex",
    SEO.hasBadNoindex('<meta name="robots" content="noindex, follow">'),
  );
  check(
    "hasBadNoindex tak tuduh index",
    !SEO.hasBadNoindex('<meta name="robots" content="index, follow">'),
  );
  check(
    "hasMetaDescription",
    SEO.hasMetaDescription('<meta name="description" content="x">'),
  );
  check(
    "hasCanonical",
    SEO.hasCanonical('<link rel="canonical" href="https://e.com/">'),
  );
  check(
    "hasOpenGraph",
    SEO.hasOpenGraph('<meta property="og:title" content="x">'),
  );
  check(
    "hasStructuredData",
    SEO.hasStructuredData('<script type="application/ld+json">{}</script>'),
  );

  console.log("\n— 1b. titleLengthIssue/descLengthIssue: statis vs dinamis —");
  check(
    "title dinamis ({{ }}) → dynamic",
    SEO.titleLengthIssue("<title>{{ config('app.name') }}</title>") ===
      "dynamic",
  );
  check(
    "title statis pendek → short",
    SEO.titleLengthIssue("<title>Hi</title>") === "short",
  );
  check(
    "title statis ideal → ok",
    SEO.titleLengthIssue("<title>Panduan Laravel Untuk Pemula 2026</title>") ===
      "ok",
  );
  check(
    "desc statis pendek → short",
    SEO.descLengthIssue('<meta name="description" content="pendek">') ===
      "short",
  );
  check(
    "desc statis ideal → ok",
    SEO.descLengthIssue(
      '<meta name="description" content="deskripsi yang cukup panjang berada di rentang tujuh puluh sampai seratus delapan puluh karakter aman">',
    ) === "ok",
  );

  console.log("\n— 2. brokenInternalLinks konservatif —");
  const bad = SEO.brokenInternalLinks(
    '<a href="./ghost.html">g</a><a href="/ok">o</a><a href="https://x/y.html">e</a>',
    tmp,
    fs.existsSync,
  );
  check(
    "hanya ./ghost.html dicurigai",
    bad.length === 1 && bad[0] === "./ghost.html",
    JSON.stringify(bad),
  );

  console.log("\n— 3. scan halaman cacat → defek + advisory —");
  const badDir = path.join(tmp, "proj-bad");
  w(
    path.join(badDir, "page.html"),
    '<html><head><meta name="robots" content="noindex"><a href="./ghost.html">l</a></head>' +
      "<body><h1>Satu</h1><h1>Dua</h1></body></html>",
  );
  w(path.join(badDir, "robots.txt"), "User-agent: *\n"); // robots ada, sitemap tidak
  const bucketBad = path.join(tmp, "b1");
  const f3 = await SEO.scan(badDir, { root: bucketBad });
  const kinds3 = readJsonl(path.join(bucketBad, SEO.LEDGER_JSONL_REL)).map(
    (r) => r.kind,
  );
  for (const want of [
    "missing-title",
    "multiple-h1",
    "bad-noindex",
    "broken-internal-link",
    "seo-head-incomplete",
    "missing-sitemap",
  ])
    check(
      `ledger memuat ${want}`,
      kinds3.includes(want),
      JSON.stringify(kinds3),
    );
  check(
    "defek ber-severity WARNING",
    f3.some((f) => f.severity === "WARNING"),
    JSON.stringify(f3.map((f) => f.severity)),
  );

  console.log("\n— 4. proyek SEO rapi → SUCCESS —");
  const goodDir = path.join(tmp, "proj-good");
  w(
    path.join(goodDir, "index.html"),
    "<html><head><title>Panduan Laravel Untuk Pemula 2026</title>" +
      '<meta name="description" content="deskripsi yang cukup panjang berada di rentang tujuh puluh sampai seratus delapan puluh karakter aman">' +
      '<link rel="canonical" href="https://e.com/"><meta property="og:title" content="x">' +
      '<script type="application/ld+json">{}</script></head>' +
      '<body><h1>Hanya Satu</h1><a href="./other.html">ok</a></body></html>',
  );
  w(
    path.join(goodDir, "other.html"),
    "<p>fragmen tanpa head, bukan dokumen</p>",
  );
  w(path.join(goodDir, "robots.txt"), "User-agent: *\n");
  w(path.join(goodDir, "sitemap.xml"), "<urlset></urlset>");
  const bucketGood = path.join(tmp, "b2");
  const f4 = await SEO.scan(goodDir, { root: bucketGood });
  check(
    "hanya satu SUCCESS",
    f4.length === 1 && f4[0].severity === "SUCCESS",
    JSON.stringify(f4.map((f) => f.message)),
  );

  console.log(
    "\n— 4b. head lengkap TANPA JSON-LD → bukan seo-head-incomplete (anti-noise) —",
  );
  const richNoLdDir = path.join(tmp, "proj-rich-no-ld");
  w(
    path.join(richNoLdDir, "index.html"),
    "<html><head><title>Panduan Laravel Untuk Pemula 2026</title>" +
      '<meta name="description" content="deskripsi yang cukup panjang berada di rentang tujuh puluh sampai seratus delapan puluh karakter aman">' +
      '<link rel="canonical" href="https://e.com/"><meta property="og:title" content="x">' +
      "</head><body><h1>Hanya Satu</h1></body></html>",
  );
  w(path.join(richNoLdDir, "robots.txt"), "User-agent: *\n");
  w(path.join(richNoLdDir, "sitemap.xml"), "<urlset></urlset>");
  const bucketRich = path.join(tmp, "b1b");
  await SEO.scan(richNoLdDir, { root: bucketRich });
  const kindsRich = readJsonl(path.join(bucketRich, SEO.LEDGER_JSONL_REL)).map(
    (r) => r.kind,
  );
  check(
    "desc+canonical+OG lengkap → TANPA seo-head-incomplete (JSON-LD opsional)",
    !kindsRich.includes("seo-head-incomplete"),
    JSON.stringify(kindsRich),
  );

  console.log("\n— 5. SEED anti-FP di laravel-fresh-template —");
  const tpl = path.join(
    __dirname,
    "..",
    "..",
    "tests",
    "sandboxes",
    "laravel-fresh-template",
  );
  const bucketSeed = path.join(tmp, "b3");
  const f5 = await SEO.scan(tpl, { root: bucketSeed });
  const kinds5 = readJsonl(path.join(bucketSeed, SEO.LEDGER_JSONL_REL)).map(
    (r) => r.kind,
  );
  check(
    "nol WARNING/CRITICAL",
    f5.every((f) => f.severity === "SUCCESS" || f.severity === "INFO"),
    JSON.stringify(f5.map((f) => f.severity)),
  );
  check(
    "kinds hanya advisory (⊆ seo-head-incomplete,missing-sitemap)",
    kinds5.every((k) => ["seo-head-incomplete", "missing-sitemap"].includes(k)),
    JSON.stringify(kinds5),
  );
  check("≤2 INFO (nol noise)", kinds5.length <= 2, JSON.stringify(kinds5));

  console.log("\n— 6. registrasi manifest + roster 7 —");
  const man = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "../../agent/tools/scanners/manifest.json"),
      "utf8",
    ),
  );
  const e = man.scanners.find((s) => s.name === "seo-analyzer");
  check(
    "seo-analyzer terdaftar + write_memory_bucket",
    !!e &&
      e.entrypoint === "seo-analyzer.js" &&
      e.permissions.includes("read_files") &&
      e.permissions.includes("write_memory_bucket"),
    JSON.stringify(e && e.permissions),
  );
  check(
    "roster aktif = 9",
    man.scanners.length === 9,
    `${man.scanners.length}`,
  );

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "🎉 SeoAudit LULUS" : `💥 ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
