const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const ledger = require("../lib/ledgerBucket");

/**
 * UX/UI Engineer Scanner — v0.2 (deterministik, terukur).
 *
 * Kenapa dirombak: v0.1 punya BUG regex stateful — `colorRegex`/`linkRegex` dibuat
 * dengan flag /g lalu dipakai `.test()` di dalam loop. Regex global menyimpan
 * `lastIndex`, sehingga `.test()` BOLAK-BALIK (true/false) antar file ⇒ hasil tidak
 * deterministik (banyak temuan hilang). Kini pola presence dibuat TANPA /g (.test
 * stateless) dan pencacahan tag memakai exec-loop yang di-reset.
 * Ditambah check a11y murah namun nyata: `<img>` tanpa `alt`, dan halaman tanpa
 * `<meta viewport>`. Semua agregat per checktype → ledger gaps/ux.
 *
 * v0.3 (dipertebal): tiga check a11y/UX deterministik baru —
 *   · html-missing-lang — tag `<html>` tanpa atribut `lang` (WCAG 3.1.1);
 *   · input-missing-label — `<input>/<select>/<textarea>` non-hidden yang tak punya
 *     `id` maupun `aria-label(lledby)` (kontrol tak berasosiasi label);
 *   · generic-link-text — teks tautan tak deskriptif ("click here"/"selengkapnya").
 *   Semua presence-check stateless (tanpa /g pada .test) agar deterministik.
 */

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const UX_DIR_REL = path.join("memory", "operational", "gaps", "ux");
const LEDGER_JSONL_REL = path.join(UX_DIR_REL, "ledger.jsonl");
const LEDGER_MD_REL = path.join(UX_DIR_REL, "gaps.md");

const IGNORES = [
  "node_modules/**",
  "vendor/**",
  "tests/sandboxes/**",
  "tests/*-training/**",
  ".git/**",
  "**/*.min.css",
];

const VIEW_EXT = [".html", ".blade.php", ".jsx", ".tsx", ".vue"];
const PAGE_EXT = [".html", ".blade.php"];

// Presence checks: TANPA flag /g supaya .test() stateless (perbaikan bug v0.1).
const COLOR_RE =
  /#[0-9a-f]{3,6}\b|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}/i;
const EMPTY_LINK_RE = /href\s*=\s*["']#["']/i;
const IMG_TAG_RE = /<img\b[^>]*>/gi;
const VIEWPORT_RE = /name\s*=\s*["']viewport["']/i;

// v0.3 — presence-check tambahan (stateless kecuali yang perlu exec-loop).
const HTML_TAG_RE = /<html\b([^>]*)>/i;
const LANG_ATTR_RE = /\blang\s*=/i;
const CONTROL_TAG_RE = /<(?:input|select|textarea)\b[^>]*>/gi;
const LABELED_ATTR_RE = /\bid\s*=|\baria-label(?:ledby)?\s*=/i;
const HIDDEN_INPUT_RE = /\btype\s*=\s*["']hidden["']/i;
// Definisi komponen Blade (mis. <x-input>) menyerahkan id/label ke call-site lewat
// kantong `$attributes` — bukan kontrol telanjang → jangan dituduh tanpa label.
const ATTR_BAG_RE = /\$attributes/;
const GENERIC_LINK_RE =
  />\s*(?:click here|read more|learn more|here|selengkapnya|klik di sini|lebih lanjut)\s*</i;

function isViewFile(file) {
  return VIEW_EXT.some((e) => file.endsWith(e));
}

/** Ada <img> tanpa atribut alt pada konten? */
function hasImgMissingAlt(content) {
  IMG_TAG_RE.lastIndex = 0;
  let m;
  while ((m = IMG_TAG_RE.exec(content))) {
    if (!/\balt\s*=/.test(m[0])) return true;
  }
  return false;
}

/** Tag `<html>` ADA tapi tanpa atribut lang? (halaman tanpa `<html>` tak dituduh) */
function hasHtmlMissingLang(content) {
  const m = HTML_TAG_RE.exec(String(content || ""));
  if (!m) return false;
  return !LANG_ATTR_RE.test(m[1] || "");
}

/** Cacah kontrol form (non-hidden) yang tak punya id maupun aria-label. */
function countUnlabeledControls(content) {
  CONTROL_TAG_RE.lastIndex = 0;
  let m;
  let n = 0;
  while ((m = CONTROL_TAG_RE.exec(String(content || "")))) {
    const tag = m[0];
    if (HIDDEN_INPUT_RE.test(tag)) continue;
    if (ATTR_BAG_RE.test(tag)) continue; // komponen meneruskan id/label via $attributes
    if (LABELED_ATTR_RE.test(tag)) continue;
    n++;
  }
  return n;
}

/** Ada teks tautan generik (non-deskriptif)? */
function hasGenericLinkText(content) {
  return GENERIC_LINK_RE.test(String(content || ""));
}

const COOL_NEUTRAL_RE = /\b(?:bg|text|border|divide|ring)-(?:slate|zinc|gray)-\d{2,3}\b/;
const WARM_NEUTRAL_RE = /\b(?:bg|text|border|divide|ring)-(?:stone|neutral)-\d{2,3}\b/;
const ACCENT_HUE_RE = /\b(?:bg|text|border|from|to|ring)-(indigo|violet|purple|blue|sky|cyan|teal|pink|rose|fuchsia|orange|lime)-\d{2,3}\b/g;

function detectNeutralTemperature(content) {
  const s = String(content || "");
  return {
    cool: COOL_NEUTRAL_RE.test(s),
    warm: WARM_NEUTRAL_RE.test(s),
  };
}

function collectAccentHues(content) {
  const hues = new Set();
  const s = String(content || "");
  ACCENT_HUE_RE.lastIndex = 0;
  let m;
  while ((m = ACCENT_HUE_RE.exec(s))) {
    hues.add(m[1]);
  }
  return hues;
}

/**
 * @param {string} targetPath
 * @param {{root?:string}} [options]
 */
async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const at = new Date().toISOString();
  const project = path.basename(targetPath.replace(/[\\/]+$/, ""));
  const normalizedTarget = targetPath.replace(/\\/g, "/");

  const files = fg.sync("**/*.{html,jsx,tsx,blade.php,vue,css,scss}", {
    cwd: normalizedTarget,
    ignore: IGNORES,
  });

  const colorFiles = [];
  const emptyLinkFiles = [];
  const imgAltFiles = [];
  const unlabeledFiles = [];
  const genericLinkFiles = [];
  const missingLangFiles = [];
  const pageFiles = [];
  const coolNeutralFiles = [];
  const warmNeutralFiles = [];
  const accentHues = new Set();
  const accentFiles = [];
  let anyViewport = false;

  for (const file of files) {
    let content;
    try {
      content = await fs.readFile(path.join(targetPath, file), "utf8");
    } catch (_) {
      continue;
    }

    // 1. Warna hardcoded hanya dipersoalkan di view (bukan .css/.scss yang sah mendefinisikan token).
    if (isViewFile(file) && COLOR_RE.test(content)) colorFiles.push(file);
    if (isViewFile(file)) {
      const temp = detectNeutralTemperature(content);
      if (temp.cool) coolNeutralFiles.push(file);
      if (temp.warm) warmNeutralFiles.push(file);
      const fileHues = collectAccentHues(content);
      if (fileHues.size > 0) {
        accentFiles.push(file);
        for (const h of fileHues) accentHues.add(h);
      }
    }
    // 2. Link kosong placeholder.
    if (isViewFile(file) && EMPTY_LINK_RE.test(content))
      emptyLinkFiles.push(file);
    // 3. <img> tanpa alt (a11y).
    if (isViewFile(file) && hasImgMissingAlt(content)) imgAltFiles.push(file);
    // 3b. Kontrol form tanpa id/aria-label (a11y).
    if (isViewFile(file) && countUnlabeledControls(content) > 0)
      unlabeledFiles.push(file);
    // 3c. Teks tautan generik (a11y/informative).
    if (isViewFile(file) && hasGenericLinkText(content))
      genericLinkFiles.push(file);
    // 4. viewport + lang (khusus halaman server-render).
    if (PAGE_EXT.some((e) => file.endsWith(e))) {
      pageFiles.push(file);
      if (VIEWPORT_RE.test(content)) anyViewport = true;
      if (hasHtmlMissingLang(content)) missingLangFiles.push(file);
    }
  }

  const gaps = [];
  if (colorFiles.length)
    gaps.push({
      kind: "hardcoded-color",
      label: "Warna hardcoded di view",
      severity: "INFO",
      files: colorFiles,
      reason:
        "Nilai HEX/RGB langsung di markup menyulitkan theming & inkonsisten; CSS variable/Tailwind class lebih mudah dirawat.",
      suggestion:
        "Ganti literal warna dengan CSS variable atau kelas utilitas (mis. Tailwind) agar konsisten.",
    });
  if (coolNeutralFiles.length && warmNeutralFiles.length)
    gaps.push({
      kind: "mixed-neutral-palette",
      label: "Campuran skala abu-abu hangat & dingin",
      severity: "INFO",
      files: Array.from(new Set([...coolNeutralFiles, ...warmNeutralFiles])),
      reason:
        "Mencampur netral dingin (slate/zinc/gray) dengan netral hangat (stone/neutral) membuat permukaan UI terlihat tidak seragam.",
      suggestion:
        "Pilih satu keluarga netral per proyek (mis. konsisten memakai slate atau stone).",
    });
  if (accentHues.size >= 3)
    gaps.push({
      kind: "inconsistent-accent-color",
      label: `Terlalu banyak warna aksen (${accentHues.size} hue)`,
      severity: "INFO",
      files: accentFiles,
      evidence: Array.from(accentHues).join(", "),
      reason:
        "Lebih dari dua warna aksen non-semantik mengaburkan hierarki visual dan melanggar konsistensi palet 60-30-10.",
      suggestion:
        "Kunci maksimal 1 warna aksen utama untuk CTA/highlight dan gunakan token --nexus-primary / --nexus-accent.",
    });
  if (emptyLinkFiles.length)
    gaps.push({
      kind: "empty-link",
      label: 'Link placeholder href="#"',
      severity: "WARNING",
      files: emptyLinkFiles,
      reason:
        'href="#" membuat navigasi mati & membingungkan pengguna/keyboard — biasanya stub yang belum disambungkan.',
      suggestion: "Arahkan ke tujuan nyata atau sembungkan elemen hingga siap.",
    });
  if (imgAltFiles.length)
    gaps.push({
      kind: "img-missing-alt",
      label: "<img> tanpa atribut alt",
      severity: "WARNING",
      files: imgAltFiles,
      reason:
        "Tanpa alt, screen reader tidak membacakan gambar (pelanggaran WCAG 1.1.1) dan layout rusak saat gambar gagal dimuat.",
      suggestion:
        'Tambahkan alt deskriptif (atau alt="" untuk gambar dekoratif).',
    });
  if (pageFiles.length && !anyViewport)
    gaps.push({
      kind: "no-viewport",
      label: "Halaman tanpa <meta viewport>",
      severity: "INFO",
      files: pageFiles.slice(0, 1),
      evidence: `${pageFiles.length} halaman`,
      reason:
        "Tanpa meta viewport layout mobile tidak responsif — teks & kontrol tampil zoomed-out di ponsel.",
      suggestion:
        'Tambahkan <meta name="viewport" content="width=device-width, initial-scale=1"> pada head.',
    });
  if (missingLangFiles.length)
    gaps.push({
      kind: "html-missing-lang",
      label: "<html> tanpa atribut lang",
      severity: "WARNING",
      files: missingLangFiles,
      reason:
        "Atribut lang pada <html> memberi tahu teknologi bantu bahasa halaman (WCAG 3.1.1); tanpa itu screen reader salah pengucapan & terjemahan.",
      suggestion:
        'Set bahasa dokumen, mis. <html lang="id"> (Laravel: lang="{{ app()->getLocale() }}").',
    });
  if (unlabeledFiles.length)
    gaps.push({
      kind: "input-missing-label",
      label: "Kontrol form tanpa label",
      severity: "WARNING",
      files: unlabeledFiles,
      reason:
        "<input>/<select>/<textarea> tanpa id (untuk <label for>) maupun aria-label tidak memiliki nama aksesibel — pengguna screen reader tak tahu isi field mana.",
      suggestion:
        'Pasangkan <label for="…"> ke id kontrol, atau tambahkan aria-label pada kontrolnya.',
    });
  if (genericLinkFiles.length)
    gaps.push({
      kind: "generic-link-text",
      label: "Teks tautan generik",
      severity: "INFO",
      files: genericLinkFiles,
      reason:
        'Tautan "click here"/"selengkapnya"/"here" tidak bermakna saat dibaca di luar konteks (daftar tautan/screen reader); teks sebaiknya menyebut tujuan.',
      suggestion:
        'Ganti dengan teks deskriptif (mis. "Lihat dokumentasi API"), bukan "klik di sini".',
    });

  let bucketInfo = "";
  try {
    await ledger.reconcileLedger({
      root,
      dirRel: UX_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: UX_DIR_REL,
      title: "UX/UI Gap Ledger",
      notes:
        "Checktype UX/a11y (hardcoded-color, empty-link, img-missing-alt, no-viewport, html-missing-lang, input-missing-label, generic-link-text) yang masih terbuka, digrup lintas project.",
    });
    bucketInfo = path.join(UX_DIR_REL, "gaps.md");
  } catch (_) {
    /* abaikan */
  }

  const findings = gaps.map((g) => ({
    severity: g.severity,
    message: `${g.label} — ${g.files.length} file (${project}).`,
    file: g.files[0],
    rationale: g.reason,
    recommendation: g.suggestion,
  }));
  if (gaps.length && bucketInfo) {
    findings.push({
      severity: "INFO",
      message: `Ledger UX: ${gaps.length} checktype terbuka · detail di ${bucketInfo} (atau \`nexus gaps\`).`,
      file: bucketInfo,
    });
  }
  if (!findings.length) {
    findings.push({
      severity: "SUCCESS",
      message: "Tidak ada isu UX/a11y statis terdeteksi.",
      file: project,
    });
  }
  return findings.slice(0, 10);
}

module.exports = {
  scan,
  // Pipeline Scanner LLM (Tahap 2): manifest `llm:true` + id rulebook ini.
  getRulebookId: () => "ux",
  hasImgMissingAlt,
  hasHtmlMissingLang,
  countUnlabeledControls,
  hasGenericLinkText,
  detectNeutralTemperature,
  collectAccentHues,
  isViewFile,
  COLOR_RE,
  EMPTY_LINK_RE,
  VIEWPORT_RE,
  GENERIC_LINK_RE,
  REPO_ROOT,
  UX_DIR_REL,
  LEDGER_JSONL_REL,
  LEDGER_MD_REL,
};
