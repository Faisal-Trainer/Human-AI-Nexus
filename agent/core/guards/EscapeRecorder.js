/**
 * 🚪 EscapeRecorder — merekam cacat yang LOLOS dari guard mana pun (FIX#42).
 *
 * Mengapa perlu: `pairs.jsonl` hanya berisi cacat yang SUDAH diperbaiki sebuah
 * guard (field `guard` = nama guard penuntas). Karena itu setiap defect-cluster
 * di korpus harness di-keyed dengan nama guard yang SUDAH ADA di manifest —
 * `propose` selalu berujung `id-collision`, dan `probe` menandai redundant
 * (`caughtByExisting` menemukan guard yang sudah menangani). Aliran lama hanya
 * bisa MENGAUDIT guard yang ada, bukan MENEMUKAN guard baru.
 *
 * Modul ini menutup lubang itu: mencatat cacat yang tertangkap HANYA di lapisan
 * verifikasi (migrate/route/runtime/test gagal) — yaitu yang tidak ada satu pun
 * guard yang mencegahnya. Barisnya ditulis ke `escapes.jsonl` dengan namespace
 * guard `escape:<kind>` yang BUKAN id manifest, sehingga cluster-nya lolos
 * tabrakan id dan lolos vonis redundant.
 *
 * Kontrak jujur: sebuah escape HANYA direkam bila tersedia **artefak KODE nyata**
 * (`before`). Guard hasil adopsi jalan di GuardRunner terhadap ctx kode — jadi
 * descriptor yang mendeteksi TEXT error (bukan sumber) tidak akan pernah fire di
 * produksi. Karena itu `extractArtifact()` mengubah pesan error artisan/log jadi
 * ISI FILE bersalah; tanpa file yang terbaca, record DILEWATI (bukan ditulis
 * setengah benar).
 *
 * MURNI-I/O + fail-soft: tak pernah melempar; kegagalan fs didiamkan (pola
 * GuardPairsExtractor/GuardRunner). Default root = REPO_ROOT modul (BUKAN
 * engine.rootPath sandbox — pelajaran `dsfix`).
 */

const fs = require("fs");
const path = require("path");

const TELEMETRY_REL = path.join("logs", "guard-telemetry");
const ESCAPES_FILE = "escapes.jsonl";
const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const MAX_ARTIFACT = 16000; // per-side truncation, sama dengan GuardRunner

/**
 * Cari path file proyek (.php / .blade.php) di dalam teks error, lalu baca
 * isinya. Mengembalikan { relPath, content } ATAU null bila tak ada/terbaca.
 * Toleran Windows (`C:\...\app\X.php`) & unix (`/app/Http/X.php`,
 * `database/migrations/2026_...php`). Path direlatifkan ke root supaya isi file
 * yang dipakai sebagai artefak selalu dari sandbox ini, bukan vendor.
 */
function extractArtifact(rootPath, text) {
  const s = String(text || "");
  if (!s) return null;
  // Satu token path ending .php / .blade.php; kelompok karakter path umum.
  const re =
    /(?:[a-zA-Z]:)?[\\/][\w.~\-\\/[:space:]]*?\.blade\.php|(?:[a-zA-Z]:)?[\\/][\w.~\-\\/[:space:]]*?\.php|[\w\-./\\]+\.blade\.php|[\w\-./\\]+\.php/g;
  const seen = new Set();
  const m = s.match(re) || [];
  for (const raw of m) {
    let cand = String(raw).trim();
    if (!cand || seen.has(cand)) continue;
    seen.add(cand);
    // Normalisasi pemisah ke pemisah OS, buang prefix drive absolut bila perlu.
    const norm = cand.replace(/[\\/]/g, path.sep);
    // Coba absolut dulu, lalu relatif terhadap root.
    const abs = path.isAbsolute(norm)
      ? norm
      : path.resolve(rootPath || REPO_ROOT, norm.replace(/^[\\/]+/, ""));
    const candidates = [abs];
    // Bentuk repo-relatif: buang bagian sebelum folder khas proyek.
    for (const marker of ["app", "database", "resources", "routes", "tests"]) {
      const idx = norm.lastIndexOf(path.sep + marker + path.sep);
      if (idx > -1) {
        candidates.push(
          path.resolve(rootPath || REPO_ROOT, norm.slice(idx + 1)),
        );
        break;
      }
    }
    for (const p of candidates) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          const content = fs.readFileSync(p, "utf8");
          if (content && content.trim()) {
            return {
              relPath: path
                .relative(rootPath || REPO_ROOT, p)
                .replace(/\\/g, "/"),
              content: content.slice(0, MAX_ARTIFACT),
            };
          }
        }
      } catch {
        /* coba kandidat berikutnya */
      }
    }
  }
  return null;
}

class EscapeRecorder {
  /**
   * @param {{rootPath?:string, telemetryDir?:string, getProject?:()=>string,
   *          harnessDigest?:()=>string|null, log?:(m:string)=>void}} [opts]
   */
  constructor(opts = {}) {
    this.rootPath = opts.rootPath || REPO_ROOT;
    this.telemetryDir =
      opts.telemetryDir || path.join(this.rootPath, TELEMETRY_REL);
    this.getProject = opts.getProject || (() => "unknown");
    this.harnessDigestFn =
      typeof opts.harnessDigest === "function"
        ? opts.harnessDigest
        : () => opts.harnessDigest || null;
    this.log = opts.log || (() => {});
  }

  escapesFile() {
    return path.join(this.telemetryDir, ESCAPES_FILE);
  }

  /** Gerbang: `NEXUS_HARNESS_ESCAPES=0` mematikan pencatatan (default ON). */
  static isEnabled() {
    return process.env.NEXUS_HARNESS_ESCAPES !== "0";
  }

  /**
   * Rekam satu escape. `artifactText` = pesan error mentah; dipetakan ke ISI
   * FILE bersalah lewat extractArtifact. Tanpa file terbaca → dilewati (jujur).
   * @param {{kind:string, artifactText:string, project?:string, pipeline?:string}} rec
   * @returns {boolean} true bila satu baris ditulis
   */
  record(rec = {}) {
    if (!EscapeRecorder.isEnabled()) return false;
    const kind = String(rec.kind || "")
      .trim()
      .toLowerCase();
    if (!kind) return false;
    const found = extractArtifact(this.rootPath, rec.artifactText);
    if (!found || !found.content) return false; // tak ada artefak kode -> skip
    try {
      fs.mkdirSync(this.telemetryDir, { recursive: true });
      const entry = {
        ts: new Date().toISOString(),
        project: String(rec.project || this.getProject()),
        pipeline: String(rec.pipeline || "verification"),
        kind,
        guard: `escape:${kind}`,
        file: found.relPath,
        // before = artefak rusak (kode nyata); after sengaja kosong —
        // TIDAK ada guard yang memperbaikinya, itulah definisi escape.
        before: found.content,
        after: "",
        error: String(rec.artifactText || "").slice(0, 500),
        harnessDigest: (() => {
          try {
            return this.harnessDigestFn();
          } catch {
            return null;
          }
        })(),
      };
      fs.appendFileSync(this.escapesFile(), JSON.stringify(entry) + "\n");
      this.log(
        `   🚪 escape tercatat: ${kind} @ ${found.relPath} (belum terjadwal guard)`,
      );
      return true;
    } catch {
      return false; // pencatatan best-effort, jangan pernah sentuh build
    }
  }
}

module.exports = EscapeRecorder;
module.exports.EscapeRecorder = EscapeRecorder;
module.exports.extractArtifact = extractArtifact;
module.exports.TELEMETRY_REL = TELEMETRY_REL;
module.exports.ESCAPES_FILE = ESCAPES_FILE;
module.exports.REPO_ROOT = REPO_ROOT;
