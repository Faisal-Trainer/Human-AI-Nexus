/**
 * 🧪 TDD Fixtures: Researcher — agen penyerap ilmu (bot #7, non-scanner).
 *
 * Offline & deterministik; semua tulis ke temp (root), fetch di-mock (tanpa jaringan):
 *   1. slugify + normalizeHtml (buang script/style, heading→md, decode entitas).
 *   2. toArticleMarkdown memuat marker **Origin**; saveArticle menulis
 *      memory/raw/artikel-<slug>.md (prefiks 'artikel' = keyword distillAcademics).
 *   3. ingestLocal menyerap .md/.txt dari folder sumber (tidak menulis balik).
 *   4. INTEGRASI: artikel → Distiller.distillAcademics() (root temp) menghasilkan
 *      file academics yang memuat Origin (dedupe) — tanpa model/LLM.
 *   5. fetchUrl menolak skema non-http(s); researchUrl (mock) menyimpan artikel.
 *   6. researchTopic tanpa NEXUS_SEARCH_API → [] + pesan (pencarian default OFF).
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const Researcher = require("../../agent/core/Researcher");

let failures = 0;
async function check(name, cond, extra) {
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-research-"));
  const r = new Researcher(tmp);

  console.log("\n— 1. slugify + normalizeHtml —");
  await check(
    "slugify menormalisasi judul",
    r.slugify("  Halo Dunia! 2026 ") === "halo-dunia-2026",
    r.slugify("  Halo Dunia! 2026 "),
  );
  const nh = r.normalizeHtml(
    "<html><head><title>Uji &amp; Tes</title><style>.a{color:red}</style>" +
      "<script>var x=1;</script></head><body><h1>Judul</h1><p>Isi penting.</p></body></html>",
  );
  await check("title di-decode", nh.title === "Uji & Tes", nh.title);
  await check("heading→markdown", /^#\s+Judul/m.test(nh.body), nh.body);
  await check("script dibuang", !/var x=1/.test(nh.body));
  await check("style dibuang", !/color:red/.test(nh.body));
  await check("isi dipertahankan", /Isi penting\./.test(nh.body));

  console.log("\n— 2. markdown + saveArticle —");
  const md = r.toArticleMarkdown({
    title: "Panduan",
    body: "isi",
    origin: "lokal/panduan.md",
  });
  await check(
    "memuat marker **Origin**",
    /\*\*Origin\*\*: `lokal\/panduan\.md`/.test(md),
    md,
  );
  const savedPath = await r.saveArticle({ title: "Panduan Baru", body: "isi" });
  await check(
    "nama file ber-prefiks artikel-",
    path.basename(savedPath) === "artikel-panduan-baru.md",
    path.basename(savedPath),
  );
  await check(
    "tersimpan di memory/raw/",
    fs.existsSync(path.join(tmp, "memory", "raw", "artikel-panduan-baru.md")),
  );

  console.log("\n— 3. ingestLocal folder sumber —");
  const src = path.join(tmp, "sumber-artikel");
  w(path.join(src, "a.md"), "# Artikel Satu\n\ninsight: ini penting.\n");
  w(path.join(src, "b.txt"), "Artikel Dua\nrecommendation: lakukan X.");
  const ingested = await r.ingestLocal(src);
  await check(
    "2 artikel ter-ingest",
    ingested.length === 2,
    JSON.stringify(ingested),
  );
  await check(
    "lahir di raw sebagai artikel-*",
    ingested.every((p) => path.basename(p).startsWith("artikel-")) &&
      ingested.every((p) => p.includes(path.join("memory", "raw"))),
    JSON.stringify(ingested),
  );

  console.log("\n— 4. INTEGRASI distillAcademics (root temp, tanpa LLM) —");
  await r.runDistill();
  const acadDir = path.join(tmp, "memory", "distilled", "academics");
  const acadFiles = fs.existsSync(acadDir) ? fs.readdirSync(acadDir) : [];
  const anyOrigin =
    acadFiles.length > 0 &&
    acadFiles.some((f) => {
      const c = fs.readFileSync(path.join(acadDir, f), "utf8");
      return /\*\*Origin\*\*:/.test(c) && /artikel-/.test(c);
    });
  await check(
    "distill menghasilkan academics ber-Origin",
    anyOrigin,
    JSON.stringify(acadFiles),
  );

  console.log("\n— 5. fetchUrl scheme + researchUrl (mock) —");
  let schemeRejected = false;
  try {
    await r.fetchUrl("ftp://example.com/x");
  } catch (_) {
    schemeRejected = true;
  }
  await check("skema non-http(s) ditolak", schemeRejected);

  r.fetchUrl = async () =>
    "<html><head><title>Judul Fetch</title></head><body><h1>Isi</h1><p>A &amp; B</p></body></html>";
  const fetchedPath = await r.researchUrl("https://x.test/a");
  await check(
    "researchUrl menyimpan artikel",
    path.basename(fetchedPath) === "artikel-judul-fetch.md" &&
      fs.existsSync(fetchedPath),
    path.basename(fetchedPath),
  );
  const fetchedBody = fs.readFileSync(fetchedPath, "utf8");
  await check(
    "entitas di-decode saat fetch",
    /A & B/.test(fetchedBody) && !/&amp;/.test(fetchedBody),
    fetchedBody,
  );

  console.log("\n— 6. researchTopic default OFF —");
  delete process.env.NEXUS_SEARCH_API;
  const noRes = await r.researchTopic("topik bebas");
  await check(
    "tanpa env → array kosong",
    Array.isArray(noRes) && noRes.length === 0,
    JSON.stringify(noRes),
  );

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "🎉 Researcher LULUS" : `💥 ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
