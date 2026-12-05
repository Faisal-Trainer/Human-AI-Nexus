const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const ledger = require("../lib/ledgerBucket");
const { detectPackageLeakage } = require("../../core/guards/security");

/**
 * Cyber Security Scanner — v0.3 (deterministik, terukur).
 *
 * Kenapa dirombak: v0.1 punya dua check yang menghasilkan sampah —
 *   (a) `.env` ada di root ⇒ CRITAL. Itu false-positive permanen: `.env` LOKAL itu
 *       normal (Laravel/Node selalu punya); yang berbahaya adalah `.env` TERTAMPUNG
 *       di git. Jadi kini cek `.gitignore` dulu.
 *   (b) regex secret menyapu `.env` dan contoh/placeholder ⇒ setiap project dengan
 *       `.env` pasti kena flag, dan `token: 'csrf'` ikut kena. Kini nilai harus
 *       tampak-nyata-rahasia (panjang ≥ 8, bukan placeholder/env-ref) dan file
 *       `.env`/`*.example`/`config()` dikecualikan.
 * Semua temuan kini agregat per checktype → ditulis ke ledger gaps/cyber supaya
 * bot "ingat" gap lintas run (rekonsiliasi per project via lib/ledgerBucket).
 *
 * v0.3 (dipertebal): tiga checktype deterministik baru —
 *   · private-key-file — file materi kunci privat (header `-----BEGIN … PRIVATE KEY`),
 *     dilaporkan HANYA bila tak tercakup .gitignore (kunci lokal-only tak dituduh);
 *     berbasis ISI sehingga nyaris nol false-positive (`.key` aset biasa tak kena).
 *   · weak-password-hash — `md5()`/`sha1()` yang argumennya menyebut password/secret.
 *   · dangerous-exec — `eval/shell_exec/passthru/proc_open/pcntl_exec` di kode sumber
 *     (node_modules/vendor sudah disaring). Semua tanpa LLM & tanpa eksekusi.
 */

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const CYBER_DIR_REL = path.join("memory", "operational", "gaps", "cyber");
const LEDGER_JSONL_REL = path.join(CYBER_DIR_REL, "ledger.jsonl");
const LEDGER_MD_REL = path.join(CYBER_DIR_REL, "gaps.md");

const IGNORES = [
  "node_modules/**",
  "vendor/**",
  "tests/sandboxes/**",
  "tests/*-training/**",
  ".git/**",
  "**/*.min.js",
];

// Kunci assignment yang berpotensi rahasia + nilai ter-quote panjang ≥ 8.
const SECRET_ASSIGN_RE =
  /(password|passwd|pwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|client[_-]?secret)\s*[:=]\s*['"]([^'"\n]{8,})['"]/gi;

// Nilai yang BUKAN rahasia sungguhan (placeholder / contoh / env-ref).
const PLACEHOLDER_RE =
  /^(your|xxx+|<|\{\{|changeme|changeme|placeholder|example|sample|dummy|test|null|true|false|todo)/i;

/** Nilai hasil capture terlihat seperti rahasia asli? */
function looksLikeSecret(value) {
  if (!value || value.length < 8) return false;
  if (PLACEHOLDER_RE.test(value)) return false;
  // env-ref / config yang di-interpolasi dalam string, bukan literal rahasia.
  if (/\$\{?\w+\}?|%(\w)%|\{\{ *\w|process\.env|env\(|config\(/.test(value))
    return false;
  return true;
}

/** Cari file sumber yang memuat assignment rahasia hardcoded (bukan .env/example). */
async function findHardcodedSecrets(targetPath, normalizedTarget) {
  const files = fg.sync("**/*.{js,php,py}", {
    cwd: normalizedTarget,
    ignore: IGNORES,
  });
  const hits = [];
  for (const file of files) {
    let content;
    try {
      content = await fs.readFile(path.join(targetPath, file), "utf8");
    } catch (_) {
      continue;
    }
    SECRET_ASSIGN_RE.lastIndex = 0;
    let m;
    let found = false;
    while ((m = SECRET_ASSIGN_RE.exec(content))) {
      if (looksLikeSecret(m[2])) {
        found = true;
        break;
      }
    }
    if (found) hits.push(file);
  }
  return hits;
}

/** Apakah `.gitignore` mengecualikan `.env`? */
async function isEnvGitignored(targetPath) {
  try {
    const gi = await fs.readFile(path.join(targetPath, ".gitignore"), "utf8");
    return /(^|\n)\s*\.env(\b|\*|\.|\s)/i.test(gi) || /(^|\n)\*\.env/i.test(gi);
  } catch (_) {
    return false;
  }
}

// ─────────────── v0.3: checktype keamanan deterministik tambahan ───────────────

// Kandidat file materi kunci (baru dibuka bila isinya berheader PRIVATE KEY).
const KEY_CANDIDATE_GLOBS = [
  "**/*.pem",
  "**/*.key",
  "**/*.p12",
  "**/*.pfx",
  "**/*.ppk",
  "**/id_rsa",
  "**/id_ed25519",
  "**/id_ecdsa",
];
const PRIVATE_KEY_RE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/i;

// md5()/sha1() yang argumennya menyebut password/secret/token ⇒ hash lemah.
const WEAK_HASH_RE =
  /\b(?:md5|sha1)\s*\([^)]*(?:pass(?:word)?|pwd|secret|token)[^)]*\)/i;

// Panggilan eksekusi berbahaya di kode sumber (bukan builtin `exec`/`system` yang
// mudah false-positive; node_modules/vendor sudah disaring IGNORES).
const DANGEROUS_EXEC_RE =
  /\b(?:eval|shell_exec|passthru|proc_open|pcntl_exec)\s*\(/i;

/** Baca `.gitignore` (best-effort; string kosong bila tiada). */
async function readGitignore(targetPath) {
  try {
    return await fs.readFile(path.join(targetPath, ".gitignore"), "utf8");
  } catch (_) {
    return "";
  }
}

/** Cocokkan path relatif ke pola .gitignore (best-effort, tanpa lib gitignore). */
function gitignoreCovers(giText, relPath) {
  if (!giText) return false;
  const rel = relPath.replace(/\\/g, "/");
  const base = path.posix.basename(rel);
  for (const raw of giText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const pat = line.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!pat) continue;
    if (pat.startsWith("*.")) {
      if (base.endsWith(pat.slice(1))) return true;
    } else if (
      base === pat ||
      rel === pat ||
      rel.endsWith("/" + pat) ||
      ("/" + rel).includes("/" + pat + "/")
    ) {
      return true;
    }
  }
  return false;
}

/** File materi kunci privat (header PRIVATE KEY) yang TIDAK ter-gitignore. */
async function findPrivateKeyFiles(targetPath, normalizedTarget) {
  const gi = await readGitignore(targetPath);
  let files = [];
  try {
    files = fg.sync(KEY_CANDIDATE_GLOBS, {
      cwd: normalizedTarget,
      ignore: IGNORES,
      dot: true,
    });
  } catch (_) {
    return [];
  }
  const hits = [];
  for (const rel of files) {
    if (gitignoreCovers(gi, rel)) continue; // lokal-only → tak dianggap bocor ke repo
    let content = "";
    try {
      content = await fs.readFile(path.join(targetPath, rel), "utf8");
    } catch (_) {
      continue;
    }
    if (PRIVATE_KEY_RE.test(content)) hits.push(rel);
  }
  return hits;
}

/** md5/sha1 atas password ⇒ true. */
function isWeakPasswordHash(content) {
  return WEAK_HASH_RE.test(String(content || ""));
}

/** File sumber yang memakai panggilan eksekusi berbahaya. */
async function findDangerousExec(targetPath, normalizedTarget) {
  let files = [];
  try {
    files = fg.sync("**/*.{js,php,py}", {
      cwd: normalizedTarget,
      ignore: IGNORES,
    });
  } catch (_) {
    return [];
  }
  const hits = [];
  for (const rel of files) {
    let content = "";
    try {
      content = await fs.readFile(path.join(targetPath, rel), "utf8");
    } catch (_) {
      continue;
    }
    if (DANGEROUS_EXEC_RE.test(content)) hits.push(rel);
  }
  return hits;
}

/**
 * @param {string} targetPath project yang diaudit.
 * @param {{root?:string}} [options] root bucket (default repo root; TDD kirim tmp).
 */
async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const at = new Date().toISOString();
  const project = path.basename(targetPath.replace(/[\\/]+$/, ""));
  const normalizedTarget = targetPath.replace(/\\/g, "/");
  const gaps = [];

  const envExists = await fs.pathExists(path.join(targetPath, ".env"));
  const envIgnored = envExists ? await isEnvGitignored(targetPath) : false;

  // 1. .env ADA tapi TIDAK di-gitignore ⇒ risiko tertampung ke repo publik.
  if (envExists && !envIgnored) {
    gaps.push({
      kind: "env-exposed",
      label: ".env tidak di-gitignore",
      severity: "CRITICAL",
      files: [".env"],
      reason:
        "Berkas .env berisi kredensial (API key, password DB). Karena tidak dikecualikan .gitignore, ia bisa ikut ter-commit ke repository publik.",
      suggestion:
        "Tambahkan `.env` ke .gitignore, dan pastikan tidak pernah ter-commit (git rm --cached .env bila sudah telanjur).",
    });
  }

  // 2. APP_DEBUG=true ⇒ stack trace membocorkan detail internal.
  if (envExists) {
    try {
      const envTxt = await fs.readFile(path.join(targetPath, ".env"), "utf8");
      if (/^\s*APP_DEBUG\s*=\s*true\s*$/im.test(envTxt)) {
        gaps.push({
          kind: "app-debug-true",
          label: "APP_DEBUG=true",
          severity: "WARNING",
          files: [".env"],
          reason:
            "Mode debug menampilkan stack trace & konfigurasi ke pengguna akhir — membocorkan jalur file, query, dan secret.",
          suggestion: "Set APP_DEBUG=false untuk lingkungan produksi.",
        });
      }
    } catch (_) {
      /* .env tak terbaca — lewati */
    }
  }

  // 3. Rahasia hardcoded di kode sumber (nullable setelah penyaringan).
  const secretFiles = await findHardcodedSecrets(targetPath, normalizedTarget);
  if (secretFiles.length) {
    gaps.push({
      kind: "hardcoded-secret",
      label: "Kredensial hardcoded di sumber",
      severity: "CRITICAL",
      files: secretFiles,
      evidence: `${secretFiles.length} file`,
      reason:
        "Assignment password/secret/api_key/token dengan nilai literal panjang terdeteksi di kode sumber. Nilai yang ikut ter-commit tidak dapat ditarik kembali.",
      suggestion:
        "Pindahkan ke environment variable (.env) dan rujuk via env()/process.env; rotasi secret yang sempat ter-commit.",
    });
  }

  // 4. Materi kunci privat ter-commit (header PRIVATE KEY, tak ter-gitignore).
  const keyFiles = await findPrivateKeyFiles(targetPath, normalizedTarget);
  if (keyFiles.length) {
    gaps.push({
      kind: "private-key-file",
      label: "File kunci privat ikut tersimpan",
      severity: "CRITICAL",
      files: keyFiles,
      evidence: `${keyFiles.length} file`,
      reason:
        "Berkas berisi header `-----BEGIN … PRIVATE KEY-----` ditemukan dan tidak dikecualikan .gitignore — bahan kunci yang bocor tak bisa ditarik kembali dari riwayat git.",
      suggestion:
        "Keluarkan dari repo (`git rm --cached`), masukkan ke .gitignore/vault, lalu rotasi kunci tersebut.",
    });
  }

  // 5. Hash password lemah (md5/sha1 atas password/secret).
  const weakHashFiles = [];
  for (const rel of await fg.sync("**/*.{js,php,py}", {
    cwd: normalizedTarget,
    ignore: IGNORES,
  })) {
    let content = "";
    try {
      content = await fs.readFile(path.join(targetPath, rel), "utf8");
    } catch (_) {
      continue;
    }
    if (isWeakPasswordHash(content)) weakHashFiles.push(rel);
  }
  if (weakHashFiles.length) {
    gaps.push({
      kind: "weak-password-hash",
      label: "md5/sha1 dipakai untuk password/secret",
      severity: "WARNING",
      files: weakHashFiles,
      evidence: `${weakHashFiles.length} file`,
      reason:
        "md5()/sha1() bukan fungsi turunan password yang aman (rentan tabrakan & terlalu cepat) — gunakan bcrypt/argon2.",
      suggestion:
        "Ganti dengan `Hash::make()` (Laravel) / bcrypt / argon2; jangan hash password dengan md5/sha1.",
    });
  }

  // 6. Panggilan eksekusi berbahaya di kode sumber.
  const execFiles = await findDangerousExec(targetPath, normalizedTarget);
  if (execFiles.length) {
    gaps.push({
      kind: "dangerous-exec",
      label: "Panggilan eksekusi berbahaya",
      severity: "WARNING",
      files: execFiles,
      evidence: `${execFiles.length} file`,
      reason:
        "eval/shell_exec/passthru/proc_open/pcntl_exec pada kode sumber adalah permukaan injeksi perintah/kode bila menyentuh input pengguna.",
      suggestion:
        "Hindari eksekusi dinamis; bila terpaksa, whitelist argumen & jangan pernah menyisipkan input pengguna mentah.",
    });
  }

  // 7. Kebocoran package terlarang (Spatie Permission, Filament, Breeze, Jetstream).
  const pkgLeaks = detectPackageLeakage(targetPath);
  if (pkgLeaks.length) {
    const leakFiles = [...new Set(pkgLeaks.map((l) => l.file))];
    const pkgs = [...new Set(pkgLeaks.map((l) => l.pkg))];
    gaps.push({
      kind: "forbidden-package-leakage",
      label: "Kebocoran package terlarang (Spatie/Filament/Breeze/Jetstream)",
      severity: "CRITICAL",
      files: leakFiles,
      evidence: `${pkgs.join(", ")} (${pkgLeaks.length} titik)`,
      reason:
        "NEXUS menegakkan Auth & Admin MVC berbasis Laravel Core tanpa spatie/laravel-permission, filament/filament, laravel/breeze, atau laravel/jetstream.",
      suggestion:
        "Hapus dependency/import/stub package tersebut dan gunakan RoleClass + Policy + Blade MVC native.",
    });
  }

  // Tulis ledger + render view (gagal-diam; bucket tak boleh mematikan audit).
  let bucketInfo = "";
  try {
    await ledger.reconcileLedger({
      root,
      dirRel: CYBER_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: CYBER_DIR_REL,
      title: "Cyber Security Gap Ledger",
      notes:
        "Checktype keamanan (env-exposed, app-debug-true, hardcoded-secret, private-key-file, weak-password-hash, dangerous-exec) yang masih terbuka, digrup lintas project.",
    });
    bucketInfo = path.join(CYBER_DIR_REL, "gaps.md");
  } catch (_) {
    /* bucket corrupt → tetap kembalikan findings */
  }

  // Findings dari gaps (satu baris per checktype) + pointer ke ledger.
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
      message: `Ledger keamanan: ${gaps.length} checktype terbuka · detail di ${bucketInfo} (atau \`nexus gaps\`).`,
      file: bucketInfo,
    });
  }
  if (!findings.length) {
    findings.push({
      severity: "SUCCESS",
      message:
        "Tidak ada isu keamanan statis terdeteksi (env terlindungi, tanpa secret/kunci privat/hash lemah/exec berbahaya).",
      file: project,
    });
  }
  return findings.slice(0, 10);
}

module.exports = {
  scan,
  // Pipeline Scanner LLM (Tahap 2): manifest `llm:true` + id rulebook ini.
  getRulebookId: () => "security",
  looksLikeSecret,
  isEnvGitignored,
  findHardcodedSecrets,
  SECRET_ASSIGN_RE,
  findPrivateKeyFiles,
  gitignoreCovers,
  isWeakPasswordHash,
  findDangerousExec,
  PRIVATE_KEY_RE,
  WEAK_HASH_RE,
  DANGEROUS_EXEC_RE,
  REPO_ROOT,
  CYBER_DIR_REL,
  LEDGER_JSONL_REL,
  LEDGER_MD_REL,
};
