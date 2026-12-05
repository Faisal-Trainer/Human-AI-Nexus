const crypto = require("crypto");

/**
 * lib/rulebook.js — JEMBATAN "guard-as-rule" pipeline Scanner LLM (Tahap 1: seo).
 *
 * Konsep: aturan deterministik scanner/guard diekstrak jadi (a) teks aturan yang
 * menjadi SYSTEM PROMPT LLM, dan (b) validator deterministik yang menjadi GERBANG
 * final — temuan LLM yang tidak lolos fakta di file TIDAK masuk cache.
 * Guard tetap hakim (konvensi Bot vs Guard); LLM hanya generator advisory.
 *
 * Kontrak entri: { id, rules: string[], validators: fn[] }
 *   validator(finding, ctx) -> { ok: true } | { ok: false, reason }
 *   ctx = { files: Set<string>, contents: Map<string,string>, scanner, rulebookId }
 *
 * Aturan ditulis sebagai konstanta teks DI SINI (tidak mengubah kontrak guard);
 * validator memakai ulang fungsi scanner yang sudah ada (lazy-require) supaya
 * gerbang dan regex scanner tidak pernah bisa divergen (satu sumber kebenaran).
 */

// ── helpers ────────────────────────────────────────────────────────────────

/**
 * Hash stabil atas daftar aturan: di-sort leksikografis dulu sehingga urutan
 * deklarasi tidak mengubah hash, tapi perubahan SATU aturan mengubah hash
 * (cache miss → regen, pola sama dengan _readmeHash blueprint).
 */
function rulesHash(rules) {
  const sorted = [...rules].sort();
  return crypto.createHash("md5").update(JSON.stringify(sorted)).digest("hex");
}

/** normalization path kunci peta konten: forward-slash, tanpa ./ di depan. */
function normRel(p) {
  return String(p || "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
}

// ── rulebook SEO (pilot) ───────────────────────────────────────────────────
// Sumber aturan: header comment + konstanta seo-analyzer.js dan guards/seo.js.
const SEO_RULES = [
  "Hanya nilai file yang benar-benar memuat elemen <head> (regex <head[\\s>]; <header> bukan head). Partial/komponen tanpa <head> TIDAK BOLEH punya temuan apa pun.",
  "Dokumen <head> tanpa <title> = defek severity WARNING (kind: missing-title).",
  "Lebih dari satu <h1> pada satu dokumen = WARNING (kind: multiple-h1).",
  '<meta name="robots" content="...noindex..."> pada halaman publik = WARNING (kind: bad-noindex).',
  "href .html/.php relatif yang file targetnya tidak ada di disk = WARNING (kind: broken-internal-link).",
  "Meta description / canonical / og:* belum lengkap = INFO, diagregasi (kind: seo-head-incomplete).",
  "Judul statis ideal 30-65 karakter; deskripsi statis 70-180. Di luar rentang = INFO (kind: meta-length).",
  "Teks dinamis Blade {{ }} TIDAK BOLEH dinilai berdasarkan panjang literalnya — lewati cek panjang.",
  "JSON-LD (structured data) TIDAK diwajibkan — jangan buat temuan hanya karena JSON-LD absent.",
  "robots.txt ada tapi sitemap.xml tidak (dan ada dokumen SEO) = INFO (kind: missing-sitemap).",
  "Temuan wajib memakai kind dari daftar di atas dan menunjuk file yang benar-benar ada di daftar file yang diberikan. Jangan mengarang file atau masalah.",
  "Jangan mengulang masalah yang sudah ditemukan pemeriksaan deterministik — tambahkan hanya defek nyata yang terlewat.",
];

// Kind yang diizinkan untuk keluarga seo (hard gate — di luar ini ditolak).
const SEO_KINDS = new Set([
  "missing-title",
  "multiple-h1",
  "bad-noindex",
  "broken-internal-link",
  "seo-head-incomplete",
  "meta-length",
  "missing-sitemap",
]);

/** v1: file temuan harus nyata ada di set file yang dipindai. */
function seoValidatorFileExists(finding, ctx) {
  const f = normRel(finding.file);
  if (!f || f === "system" || f === "project") return { ok: true };
  if (!ctx.files.has(f)) {
    return {
      ok: false,
      reason: `file "${f}" tidak ada di daftar file yang dipindai (halusinasi)`,
    };
  }
  return { ok: true };
}

/** v2: temuan harus berbasis fakta deterministik di konten file. */
function seoValidatorGrounded(finding, ctx) {
  const kind = String(finding.kind || "");
  if (!SEO_KINDS.has(kind)) {
    return {
      ok: false,
      reason: `kind "${kind}" tidak ada di roster checktype SEO`,
    };
  }
  const f = normRel(finding.file);
  const content = ctx.contents.get(f);
  if (content == null || !ctx.seo) return { ok: true }; // agregat project-level → lolos
  const S = ctx.seo;
  const isDoc = S.isSeoDoc(content);
  switch (kind) {
    case "missing-title":
      if (!isDoc)
        return {
          ok: false,
          reason: `${f}: bukan dokumen <head> — partial tidak dinilai`,
        };
      if (S.hasTitle(content))
        return { ok: false, reason: `${f}: <title> ternyata ADA` };
      return { ok: true };
    case "multiple-h1":
      if (!isDoc) return { ok: false, reason: `${f}: bukan dokumen <head>` };
      if (S.countH1(content) <= 1)
        return { ok: false, reason: `${f}: <h1> tidak lebih dari satu` };
      return { ok: true };
    case "bad-noindex":
      if (!S.hasBadNoindex(content))
        return {
          ok: false,
          reason: `${f}: tidak ditemukan meta robots noindex`,
        };
      return { ok: true };
    case "seo-head-incomplete": {
      if (!isDoc) return { ok: false, reason: `${f}: bukan dokumen <head>` };
      const complete =
        S.hasMetaDescription(content) &&
        S.hasCanonical(content) &&
        S.hasOpenGraph(content);
      if (complete)
        return {
          ok: false,
          reason: `${f}: head desc+canonical+OG sudah lengkap`,
        };
      return { ok: true };
    }
    case "meta-length": {
      if (!isDoc) return { ok: false, reason: `${f}: bukan dokumen <head>` };
      const t = S.titleLengthIssue(content);
      const d = S.descLengthIssue(content);
      if (t !== "short" && t !== "long" && d !== "short" && d !== "long") {
        return {
          ok: false,
          reason: `${f}: panjang judul/deskripsi dalam rentang ideal (atau dinamis)`,
        };
      }
      return { ok: true };
    }
    default:
      // broken-internal-link & missing-sitemap: fakta butuh disk-walk — lolos
      // selama file-nya nyata (v1) dan kind terdaftar.
      return { ok: true };
  }
}

/** v1 generik: file temuan harus nyata ada di set file yang dipindai. */
function fileExistsValidator(finding, ctx) {
  const f = normRel(finding.file);
  if (!f || f === "system" || f === "project") return { ok: true };
  if (!ctx.files.has(f)) {
    return {
      ok: false,
      reason: `file "${f}" tidak ada di daftar file yang dipindai (halusinasi)`,
    };
  }
  return { ok: true };
}

// ── rulebook UX (Tahap 2) ──────────────────────────────────────────────────
const UX_RULES = [
  "Nilai hanya file VIEW (.html/.blade.php/.jsx/.tsx/.vue); warna hardcoded & link/label hanya dipersoalkan di view, BUKAN di .css/.scss.",
  "Warna HEX/RGB literal di markup view = INFO (kind: hardcoded-color).",
  'href="#" placeholder = WARNING (kind: empty-link).',
  "<img> tanpa atribut alt = WARNING (kind: img-missing-alt).",
  "Kontrol form (input/select/textarea non-hidden) tanpa id maupun aria-label = WARNING (kind: input-missing-label); komponen Blade dengan $attributes TIDAK dituduh.",
  'Teks tautan generik ("click here"/"selengkapnya"/"here") = INFO (kind: generic-link-text).',
  "<html> ADA tapi tanpa atribut lang = WARNING (kind: html-missing-lang); halaman tanpa <html> tidak dituduh.",
  "Halaman tanpa <meta viewport> = INFO (kind: no-viewport).",
  "Temuan wajib memakai kind dari daftar di atas dan menunjuk file yang benar-benar ada. Jangan mengarang file atau masalah.",
  "Jangan mengulang masalah yang sudah ditemukan pemeriksaan deterministik — tambahkan hanya defek nyata yang terlewat.",
];
const UX_KINDS = new Set([
  "hardcoded-color",
  "empty-link",
  "img-missing-alt",
  "no-viewport",
  "html-missing-lang",
  "input-missing-label",
  "generic-link-text",
  "mixed-neutral-palette",
  "inconsistent-accent-color",
]);

function uxValidatorGrounded(finding, ctx) {
  const kind = String(finding.kind || "").toLowerCase();
  if (!UX_KINDS.has(kind)) {
    return { ok: false, reason: `kind "${kind}" tidak ada di roster UX` };
  }
  const f = normRel(finding.file);
  const content = ctx.contents.get(f);
  const U = ctx.ux;
  if (content == null || !U) return { ok: true };
  const ok = { ok: true };
  const reject = (r) => ({ ok: false, reason: `${f}: ${r}` });
  switch (kind) {
    case "hardcoded-color":
      return U.isViewFile(f) && U.COLOR_RE.test(content)
        ? ok
        : reject("bukan view atau tak ada warna literal");
    case "empty-link":
      return U.isViewFile(f) && U.EMPTY_LINK_RE.test(content)
        ? ok
        : reject('tidak ditemukan href="#"');
    case "img-missing-alt":
      return U.isViewFile(f) && U.hasImgMissingAlt(content)
        ? ok
        : reject("semua <img> sudah ber-alt");
    case "input-missing-label":
      return U.isViewFile(f) && U.countUnlabeledControls(content) > 0
        ? ok
        : reject("tak ada kontrol tanpa label");
    case "generic-link-text":
      return U.isViewFile(f) && U.hasGenericLinkText(content)
        ? ok
        : reject("tak ada teks tautan generik");
    case "html-missing-lang":
      return U.hasHtmlMissingLang(content)
        ? ok
        : reject("<html> tak ada atau sudah ber-lang");
    case "no-viewport":
      return U.VIEWPORT_RE.test(content)
        ? reject("<meta viewport> sudah ada")
        : ok;
    default:
      return ok;
  }
}

// ── rulebook SECURITY (Tahap 2) ────────────────────────────────────────────
const SEC_RULES = [
  "Hanya nilai file sumber (.js/.php/.py) — LLM TIDAK menilai .env/.pem/key (sudah ditangani pemeriksaan deterministik).",
  "Assignment password/secret/api_key/token dengan nilai literal ter-quote, panjang >= 8, BUKAN placeholder/env-ref/config()/{{ }} = CRITICAL (kind: hardcoded-secret).",
  "md5()/sha1() yang argumennya menyebut password/secret/token = WARNING (kind: weak-password-hash).",
  "eval/shell_exec/passthru/proc_open/pcntl_exec( di kode sumber = WARNING (kind: dangerous-exec).",
  "APP_DEBUG=true pada .env = WARNING (kind: app-debug-true).",
  "Header `-----BEGIN ... PRIVATE KEY-----` di file yang tak ter-gitignore = CRITICAL (kind: private-key-file).",
  ".env ada tapi tidak di-gitignore = CRITICAL (kind: env-exposed).",
  "Jangan klaim secret/secret palsu: placeholder (your/changeme/example/xxx/dummy/test) BUKAN rahasia.",
  "Temuan wajib memakai kind dari daftar di atas dan menunjuk file yang benar-benar ada. Jangan mengarang file atau masalah.",
];
const SEC_KINDS = new Set([
  "env-exposed",
  "app-debug-true",
  "hardcoded-secret",
  "private-key-file",
  "weak-password-hash",
  "dangerous-exec",
]);

function secValidatorGrounded(finding, ctx) {
  const kind = String(finding.kind || "").toLowerCase();
  if (!SEC_KINDS.has(kind)) {
    return { ok: false, reason: `kind "${kind}" tidak ada di roster security` };
  }
  const f = normRel(finding.file);
  const content = ctx.contents.get(f);
  const S = ctx.security;
  if (content == null || !S) return { ok: true };
  const ok = { ok: true };
  const reject = (r) => ({ ok: false, reason: `${f}: ${r}` });
  switch (kind) {
    case "hardcoded-secret": {
      const re = S.SECRET_ASSIGN_RE;
      re.lastIndex = 0; // reset regex global agar stateless (hindari bug lastIndex)
      let m;
      let found = false;
      while ((m = re.exec(content))) {
        if (S.looksLikeSecret(m[2])) {
          found = true;
          break;
        }
      }
      return found
        ? ok
        : reject("tak ada assignment secret nyata (hanya placeholder/env-ref)");
    }
    case "weak-password-hash":
      return S.isWeakPasswordHash(content)
        ? ok
        : reject("tak ada md5/sha1 atas password");
    case "dangerous-exec":
      return S.DANGEROUS_EXEC_RE.test(content)
        ? ok
        : reject("tak ada panggilan eksekusi berbahaya");
    case "app-debug-true":
      return /^\s*APP_DEBUG\s*=\s*true\s*$/im.test(content)
        ? ok
        : reject("APP_DEBUG bukan true");
    case "private-key-file":
      return S.PRIVATE_KEY_RE.test(content)
        ? ok
        : reject("tak ada header PRIVATE KEY");
    default:
      // env-exposed: fakta gitignore tak terlihat dari peta konten → lolos bila file ada.
      return ok;
  }
}

/** Validator roster-only: kind harus ada di daftar; file tidak wajib (advisory). */
function makeRosterValidator(KINDS, label) {
  return (finding) => {
    const kind = String(finding.kind || "").toLowerCase();
    if (!KINDS.has(kind)) {
      return {
        ok: false,
        reason: `kind "${kind}" tidak ada di roster ${label}`,
      };
    }
    return { ok: true };
  };
}

// ── rulebook DOCS-COVERAGE (Tahap 2) ───────────────────────────────────────
const DOCS_RULES = [
  "Sebut artefak yang NYATA dibangun di kode (app/Models, app/Livewire, app/Http/Controllers, app/Console) tetapi BELUM dijelaskan di README/docs.",
  "kind wajib salah satu: model | livewire | controller | command.",
  "file wajib path relatif artefak kode yang benar-benar ada di daftar file yang diberikan — jangan mengarang nama/file.",
  "Nama kerangka (Kernel, Handler, Middleware, Provider, Factory, Livewire base) BUKAN artefak domain → jangan dilaporkan.",
  "Fokus pada artefak domain yang belum didokumentasikan; jangan mengulang artefak yang sudah tercatat deterministik.",
];
const DOCS_KINDS = new Set(["model", "livewire", "controller", "command"]);

// ── rulebook QA-PAGE-HEALTH (Tahap 2, advisory — gejala runtime) ───────────
const QA_RULES = [
  "Gejala kesehatan halaman: error runtime dari log aplikasi & kegagalan probe halaman (HTTP 5xx/blank).",
  "kind wajib: runtime-error | page-probe-fail.",
  "file dapat berupa URL halaman atau path view — temuan bersifat ADVISORY (tidak diverifikasi terhadap konten statis).",
  "Jangan mengarang stack trace; jelaskan gejala + rute/VIEW terdampak bila Known.",
  "Prioritaskan halaman dengan error nyata; jangan laporkan halaman yang sehat.",
];
const QA_KINDS = new Set(["runtime-error", "page-probe-fail"]);

// ── rulebook TESTING-E2E (Tahap 2 — sebagian grounded) ─────────────────────
const TESTING_RULES = [
  "Evaluasi kerangka & mutu uji project. kind wajib salah satu: test-failure, no-test-harness, orphan-tests, empty-tests, controller-untested, hollow-test, no-ci, stale-test.",
  "hollow-test (test tanpa assertion) = WARNING: file test yang benar-benar ada dan tidak memuat assertion.",
  "controller-untested = controller tanpa test padanan; sebut file controllernya.",
  "no-ci = belum ada workflow CI (.github/workflows); files `.github/workflows`.",
  "stale-test = test memanggil route() yang tidak terdaftar di routes/.",
  "Jangan mengarang kegagalan test; test-failure hanya bila suite benar-benar gagal (gejala runtime, advisory).",
];
const TESTING_KINDS = new Set([
  "test-failure",
  "no-test-harness",
  "orphan-tests",
  "empty-tests",
  "controller-untested",
  "hollow-test",
  "no-ci",
  "stale-test",
]);

/** hollow-test harus nyata: file konten ada & TIDAK mengandung token assertion. */
function testingHollowValidator(finding, ctx) {
  const kind = String(finding.kind || "").toLowerCase();
  if (kind !== "hollow-test") return { ok: true };
  const f = normRel(finding.file);
  const content = ctx.contents && ctx.contents.get(f);
  const T = ctx.testing;
  if (content == null || !T || !T.ASSERT_TOKEN) return { ok: true };
  return T.ASSERT_TOKEN.test(content)
    ? { ok: false, reason: `${f}: sudah memuat assertion (bukan hollow)` }
    : { ok: true };
}

const RULEBOOKS = {
  seo: {
    id: "seo",
    scannerId: "seo-analyzer",
    rules: SEO_RULES,
    validators: [seoValidatorFileExists, seoValidatorGrounded],
    // lazy: rulebook dipakai main process & scanner; hindari require-time cycle.
    getScanner: () => require("../scanners/seo-analyzer.js"),
  },
  ux: {
    id: "ux",
    scannerId: "ux-engineer",
    rules: UX_RULES,
    validators: [fileExistsValidator, uxValidatorGrounded],
    getScanner: () => require("../scanners/ux-engineer.js"),
  },
  security: {
    id: "security",
    scannerId: "cyber-security",
    rules: SEC_RULES,
    validators: [fileExistsValidator, secValidatorGrounded],
    getScanner: () => require("../scanners/cyber-security.js"),
  },
  docs: {
    id: "docs",
    scannerId: "docs-coverage-scanner",
    rules: DOCS_RULES,
    validators: [fileExistsValidator, makeRosterValidator(DOCS_KINDS, "docs")],
    getScanner: () => require("../scanners/docs-coverage-scanner.js"),
  },
  qa: {
    id: "qa",
    scannerId: "qa-page-health-scanner",
    rules: QA_RULES,
    // advisory: gejala runtime/URL tak bisa diverifikasi statis → hanya roster.
    validators: [makeRosterValidator(QA_KINDS, "qa")],
    getScanner: () => require("../scanners/qa-page-health-scanner.js"),
  },
  testing: {
    id: "testing",
    scannerId: "testing-e2e-scanner",
    rules: TESTING_RULES,
    validators: [
      makeRosterValidator(TESTING_KINDS, "testing"),
      testingHollowValidator,
    ],
    getScanner: () => require("../scanners/testing-e2e-scanner.js"),
  },
};

function getRulebook(id) {
  const rb = RULEBOOKS[String(id || "").trim()];
  if (!rb) throw new Error(`Rulebook "${id}" tidak terdaftar`);
  return rb;
}

/**
 * Jalankan gerbang deterministik atas satu temuan LLM.
 * @returns {{ ok: boolean, reason?: string }}
 */
function validateFinding(rulebookId, finding, ctxFiles, ctxContents) {
  const rb = getRulebook(rulebookId);
  const ctx = {
    files:
      ctxFiles instanceof Set ? ctxFiles : new Set([...ctxFiles].map(normRel)),
    contents: ctxContents,
    scanner: null,
    rulebookId: rb.id,
  };
  try {
    const mod = rb.getScanner();
    ctx.scanner = mod;
    ctx[rb.id] = mod; // seo/ux/security → validator membaca ctx[rb.id]
  } catch (_) {
    /* scanner hilang → validator berbasis konten jadi no-op (fail-open gerbang lunak) */
  }
  for (const v of rb.validators) {
    const res = v(finding, ctx);
    if (res && res.ok === false) return res;
  }
  return { ok: true };
}

module.exports = {
  getRulebook,
  validateFinding,
  rulesHash,
  normRel,
  SEO_KINDS,
  UX_KINDS,
  SEC_KINDS,
  DOCS_KINDS,
  QA_KINDS,
  TESTING_KINDS,
  RULEBOOK_IDS: Object.keys(RULEBOOKS),
};
