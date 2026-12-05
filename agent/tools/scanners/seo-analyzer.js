const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const ledger = require("../lib/ledgerBucket");

/**
 * SEO Analyzer — v0.1 (deterministik, terukur) — bot pemeriksa #6.
 *
 * Pola sama persis dengan cyber-security/ux-engineer: presence-check regex TANPA
 * flag /g (stateless) supaya deterministik; agregat per checktype → ledger
 * `memory/operational/gaps/seo/`; `scan(target, {root})` agar TDD menulis ke temp.
 *
 * Anti-noise (dipelajari dari `laravel-fresh-template`):
 *   · Check head (title/desc/canonical/og/h1/noindex) HANYA pada "SEO document",
 *     yaitu file yang benar-benar memuat elemen `<head>` — regex `<head[\s>]`
 *     sengaja mengecualikan `<header>` (elemen layout Breeze) supaya partial tidak
 *     dituduh halaman tanpa judul.
 *   · Panjang judul/deskripsi hanya dinilai bila teksnya STATIS (tanpa echo Blade
 *     `{{ }}`) — kalau dinamis, panjang literal tidak bermakna → dilewati.
 *   · Defek nyata → WARNING (missing-title, multiple-h1, bad-noindex, broken-link);
 *     praktik-baik-yang-belum-dipasang → diagregasi jadi 1 baris INFO
 *     (seo-head-incomplete) + 1 baris INFO (missing-sitemap), bukan WARNING beruntun.
 *
 * L3 probe HTTP (status/redirect/https/ukuran-aset) opt-in lewat
 * `NEXUS_SEO_PROBE=1` + `options.probeUrl` (butuh server hidup) — dimatikan default,
 * analog `NEXUS_QA_TEST=1` pada qa-page-health.
 */

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const SEO_DIR_REL = path.join("memory", "operational", "gaps", "seo");
const LEDGER_JSONL_REL = path.join(SEO_DIR_REL, "ledger.jsonl");
const LEDGER_MD_REL = path.join(SEO_DIR_REL, "gaps.md");

const IGNORES = [
  "node_modules/**",
  "vendor/**",
  "tests/sandboxes/**",
  "tests/*-training/**",
  ".git/**",
  "**/*.min.js",
  "**/*.min.css",
];

// Presence-check: TANPA /g (stateless) kecuali yang butuh exec-loop.
const HEAD_OPEN_RE = /<head[\s>]/i; // <head> / <head ...> tapi BUKAN <header>
const TITLE_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const DESC_RE = /<meta\s+name=["']description["'][^>]*>/i;
const DESC_CONTENT_RE =
  /<meta\s+name=["']description["'][^>]*content=["']([^"']*)["']/i;
const CANONICAL_RE = /<link\s+[^>]*rel=["']canonical["']/i;
const OG_RE = /<meta\s+property=["']og:[^"']+["']/i;
const LDJSON_RE = /<script\s+[^>]*type=["']application\/ld\+json["']/i;
const NOINDEX_RE =
  /<meta\s+name=["']robots["'][^>]*content=["'][^"']*\bnoindex\b[^"']*["']/i;
const H1_RE = /<h1[\s>]/gi; // exec-loop (di-reset)
const BLADE_ECHO_RE = /\{\{/; // judul/desc dinamis → jangan nilai panjang literal
const REL_LINK_RE = /href\s*=\s*["']([^"'#]+?\.(?:html|php))["']/gi; // exec-loop

/** File ini dokumen SEO (punya elemen `<head>` asli, bukan `<header>`)? */
function isSeoDoc(content) {
  return HEAD_OPEN_RE.test(String(content || ""));
}

/** Teks dalam <title> (string kosong bila tidak ada). */
function extractTitle(content) {
  const m = TITLE_RE.exec(String(content || ""));
  return m ? m[1].trim() : "";
}

function hasTitle(content) {
  return TITLE_RE.test(String(content || ""));
}

function hasMetaDescription(content) {
  return DESC_RE.test(String(content || ""));
}

function hasCanonical(content) {
  return CANONICAL_RE.test(String(content || ""));
}

function hasOpenGraph(content) {
  return OG_RE.test(String(content || ""));
}

function hasStructuredData(content) {
  return LDJSON_RE.test(String(content || ""));
}

/** Meta robots berisi noindex (memblokir indeks — biasanya tak sengaja di halaman publik). */
function hasBadNoindex(content) {
  return NOINDEX_RE.test(String(content || ""));
}

/** Cacah elemen <h1>. */
function countH1(content) {
  H1_RE.lastIndex = 0;
  let n = 0;
  while (H1_RE.exec(String(content || "")) !== null) n++;
  return n;
}

/**
 * Panjang judul bermasalah? Hanya untuk teks STATIS (tanpa `{{ }}`).
 * @returns {"ok"|"dynamic"|"short"|"long"}
 */
function titleLengthIssue(content) {
  const t = extractTitle(content);
  if (!t || BLADE_ECHO_RE.test(content)) return t ? "dynamic" : "ok";
  if (t.length < 30) return "short";
  if (t.length > 65) return "long";
  return "ok";
}

/**
 * Panjang deskripsi bermasalah? Hanya untuk teks STATIS.
 * @returns {"ok"|"dynamic"|"short"|"long"}
 */
function descLengthIssue(content) {
  const m = DESC_CONTENT_RE.exec(String(content || ""));
  if (!m) return "ok";
  const d = m[1].trim();
  if (!d || BLADE_ECHO_RE.test(content)) return d ? "dynamic" : "ok";
  if (d.length < 70) return "short";
  if (d.length > 180) return "long";
  return "ok";
}

/**
 * Tautan internal yang mengarah ke file .html/.php relatif yang tidak ada di disk.
 * Konservatif: hanya href literal ber-ekstensi, skip URL/anchor/asset()/cdn.
 * @returns {string[]} target yang mencurigakan
 */
function brokenInternalLinks(content, baseDir, existsSync) {
  const out = [];
  REL_LINK_RE.lastIndex = 0;
  let m;
  while ((m = REL_LINK_RE.exec(String(content || "")))) {
    const href = m[1];
    if (/^(?:https?:|\/\/|\/|\{\{|@|\$)/.test(href)) continue; // absolut/blade/route
    const resolved = path.resolve(baseDir, href);
    if (!existsSync(resolved)) out.push(href);
  }
  return out;
}

/** Cari keberadaan file infra SEO (robots.txt / sitemap.xml) di root atau public/. */
async function findInfraFile(targetPath, name) {
  const candidates = [
    path.join(targetPath, name),
    path.join(targetPath, "public", name),
  ];
  for (const c of candidates) {
    try {
      if (await fs.pathExists(c)) return true;
    } catch (_) {
      /* abaikan */
    }
  }
  return false;
}

/**
 * L3 probe HTTP — OPT-IN, berat & butuh server hidup. Dipanggil hanya bila
 * `process.env.NEXUS_SEO_PROBE === "1"` dan `options.probeUrl` tersedia.
 * @returns {Promise<object|null>}
 */
async function probeHttp(probeUrl) {
  if (!probeUrl || process.env.NEXUS_SEO_PROBE !== "1") return null;
  const http = require("http");
  const https = require("https");
  return new Promise((resolve) => {
    const mod = /^https:/i.test(probeUrl) ? https : http;
    const req = mod.get(probeUrl, { family: 4, timeout: 5000 }, (res) => {
      let bytes = 0;
      res.on("data", (c) => (bytes += c.length));
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          redirects:
            (res.req && res.req.res ? 0 : 0) +
            (res.statusCode >= 300 && res.statusCode < 400 ? 1 : 0),
          bytes,
          secure: /^https:/i.test(probeUrl),
        }),
      );
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

/**
 * @param {string} targetPath
 * @param {{root?:string, probeUrl?:string}} [options]
 */
async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const at = new Date().toISOString();
  const project = path.basename(targetPath.replace(/[\\/]+$/, ""));
  const normalizedTarget = targetPath.replace(/\\/g, "/");

  const files = fg.sync("**/*.{html,htm,blade.php}", {
    cwd: normalizedTarget,
    ignore: IGNORES,
    onlyFiles: true,
  });

  const missingTitleFiles = [];
  const multiH1Files = [];
  const noindexFiles = [];
  const thinHeadFiles = []; // belum punya desc/canonical/og/ld+json lengkap
  const lengthIssueFiles = []; // judul/desc statis di luar rentang ideal
  const brokenLinkFiles = [];
  let docCount = 0;

  for (const file of files) {
    let content;
    try {
      content = await fs.readFile(path.join(targetPath, file), "utf8");
    } catch (_) {
      continue;
    }
    if (!isSeoDoc(content)) continue; // partial/komponen → lewat
    docCount++;

    if (!hasTitle(content)) missingTitleFiles.push(file);
    if (countH1(content) > 1) multiH1Files.push(file);
    if (hasBadNoindex(content)) noindexFiles.push(file);

    // Structured-data (JSON-LD) SENGAJA tidak di sini: guard SEO hanya menyisihkan
    // slot @yield('structured_data') per-halaman, memaksanya membuat SETIAP head
    // dicap "belum lengkap" (noise lintas semua project). Yang wajib = desc+canonical+OG.
    const incomplete =
      !hasMetaDescription(content) ||
      !hasCanonical(content) ||
      !hasOpenGraph(content);
    if (incomplete) thinHeadFiles.push(file);

    if (
      titleLengthIssue(content) === "short" ||
      titleLengthIssue(content) === "long" ||
      descLengthIssue(content) === "short" ||
      descLengthIssue(content) === "long"
    )
      lengthIssueFiles.push(file);

    const broken = brokenInternalLinks(
      content,
      path.join(targetPath, path.dirname(file)),
      fs.existsSync,
    );
    if (broken.length) brokenLinkFiles.push({ file, broken });
  }

  const hasInfra = await findInfraFile(targetPath, "robots.txt");
  const hasSitemap = await findInfraFile(targetPath, "sitemap.xml");

  const gaps = [];
  // — Defek nyata (WARNING) —
  if (missingTitleFiles.length)
    gaps.push({
      kind: "missing-title",
      label: "Dokumen <head> tanpa <title>",
      severity: "WARNING",
      files: missingTitleFiles,
      reason:
        "Tanpa <title>, mesin pencari tidak punya judul halaman dan tab/pranala tampil kosong — dampak langsung pada klik-through.",
      suggestion:
        "Tambah <title> deskriptif (Laravel Blade: <title>{{ $title ?? config('app.name') }}</title>).",
    });
  if (multiH1Files.length)
    gaps.push({
      kind: "multiple-h1",
      label: "Lebih dari satu <h1>",
      severity: "WARNING",
      files: multiH1Files,
      reason:
        "Sebelumnya lebih dari satu <h1> mengaburkan hierarki heading bagi perayap & teknologi bantu (WCAG 1.3.1).",
      suggestion:
        "Pertahankan satu <h1> per halaman; turunkan yang lain ke <h2>/<h3>.",
    });
  if (noindexFiles.length)
    gaps.push({
      kind: "bad-noindex",
      label: "Meta robots noindex pada halaman",
      severity: "WARNING",
      files: noindexFiles,
      reason:
        "noindex melarang halaman terindeks; kerap tertinggal dari staging dan diam-diam menghilangkan halaman dari hasil pencarian.",
      suggestion:
        "Hapus <meta name=robots content=noindex> pada halaman yang seharusnya publik.",
    });
  if (brokenLinkFiles.length)
    gaps.push({
      kind: "broken-internal-link",
      label: "Pranala internal mengarah file tak ada",
      severity: "WARNING",
      files: brokenLinkFiles.map((b) => b.file),
      evidence: brokenLinkFiles
        .slice(0, 5)
        .map((b) => `${b.file} → ${b.broken.join(", ")}`)
        .join(" | "),
      reason:
        "href .html/.php relatif ke berkas yang tidak ada di disk menimbulkan 404 dan merayap-macet bagi search engine.",
      suggestion: "Perbaiki target tautan atau gunakan route/asset() Laravel.",
    });

  // — Praktik baik yang belum dipasang (INFO, diagregasi) —
  if (thinHeadFiles.length)
    gaps.push({
      kind: "seo-head-incomplete",
      label: "Tag SEO head belum lengkap",
      severity: "INFO",
      files: thinHeadFiles,
      reason:
        "Beberapa dokumen <head> belum memasang meta description / canonical / OpenGraph secara penuh; menambahnya memperbaiki snippet & pra-tampilan berbagi.",
      suggestion:
        "Lengkapi <meta name=description>, <link rel=canonical>, dan meta og:*; tambahkan JSON-LD (structured data) bila relevan.",
    });
  if (lengthIssueFiles.length)
    gaps.push({
      kind: "meta-length",
      label: "Judul/deskripsi di luar panjang ideal",
      severity: "INFO",
      files: lengthIssueFiles,
      reason:
        "Judul ideal ~30–65 karakter dan deskripsi ~70–180; di luar itu terpotong di hasil pencarian (menurunkan CTR).",
      suggestion: "Ringkas judul/deskripsi ke rentang ideal.",
    });
  if (docCount && hasInfra && !hasSitemap)
    gaps.push({
      kind: "missing-sitemap",
      label: "Tanpa sitemap.xml",
      severity: "INFO",
      files: [],
      evidence: "robots.txt ada, sitemap.xml tidak",
      reason:
        "Sitemap membantu perayap menemukan seluruh URL; absennya memperlambat indeksisasi halaman baru.",
      suggestion:
        "Hasilkan sitemap.xml (mis. spatie/laravel-sitemap) dan daftarkan di robots.txt.",
    });

  // — L3 opt-in (butuh server hidup) —
  const probe = await probeHttp(options.probeUrl);
  if (probe && (probe.status >= 400 || probe.redirects > 2 || !probe.secure)) {
    gaps.push({
      kind: "live-probe-issue",
      label: "Masalah hasil probe HTTP",
      severity: "WARNING",
      files: [String(options.probeUrl)],
      evidence: JSON.stringify(probe),
      reason:
        "Probe langsung menemukan status HTTP buruk / redirect panjang / tanpa HTTPS yang menghambat indeks.",
      suggestion: "Perbaiki status/redirect chain dan jalankan di atas HTTPS.",
    });
  }

  let bucketInfo = "";
  try {
    await ledger.reconcileLedger({
      root,
      dirRel: SEO_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: SEO_DIR_REL,
      title: "SEO Gap Ledger",
      notes:
        "Checktype SEO (missing-title, multiple-h1, bad-noindex, broken-internal-link, seo-head-incomplete, meta-length, missing-sitemap) yang masih terbuka, digrup lintas project.",
    });
    bucketInfo = path.join(SEO_DIR_REL, "gaps.md");
  } catch (_) {
    /* bucket tak pernah mematikan audit */
  }

  const findings = gaps.map((g) => ({
    severity: g.severity,
    message: `${g.label} — ${g.files.length} file (${project}).`,
    file: g.files[0] || "system",
    rationale: g.reason,
    recommendation: g.suggestion,
  }));
  if (gaps.length && bucketInfo) {
    findings.push({
      severity: "INFO",
      message: `Ledger SEO: ${gaps.length} checktype terbuka · detail di ${bucketInfo} (atau \`nexus gaps\`).`,
      file: bucketInfo,
    });
  }
  if (!findings.length) {
    findings.push({
      severity: "SUCCESS",
      message: "Tidak ada isu SEO statis terdeteksi.",
      file: project,
    });
  }
  return findings.slice(0, 10);
}

module.exports = {
  scan,
  // Pipeline Scanner LLM (Tahap 1 pilot): manifest `llm:true` + id rulebook ini
  // mengaktifkan tahap enhance di AuditPhase (guard-as-rule → LLM → gate → cache).
  getRulebookId: () => "seo",
  isSeoDoc,
  extractTitle,
  hasTitle,
  hasMetaDescription,
  hasCanonical,
  hasOpenGraph,
  hasStructuredData,
  hasBadNoindex,
  countH1,
  titleLengthIssue,
  descLengthIssue,
  brokenInternalLinks,
  findInfraFile,
  probeHttp,
  HEAD_OPEN_RE,
  NOINDEX_RE,
  REPO_ROOT,
  SEO_DIR_REL,
  LEDGER_JSONL_REL,
  LEDGER_MD_REL,
};
