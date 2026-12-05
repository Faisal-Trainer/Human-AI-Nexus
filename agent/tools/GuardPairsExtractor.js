const fs = require("fs-extra");
const path = require("path");
const crypto = require("crypto");

/**
 * 🔩 GuardPairsExtractor — menjembatani Aliran 2 flywheel LoRA "perbaikan guard".
 *
 * Loop `--regenerate` (siklus bangun/verifikasi) memancarkan pasangan
 * rusak→terperbaiki ke logs/guard-telemetry/pairs.jsonl tiap guard menyala
 * (ditulis GuardRunner.record). Selama ini fuel itu numpuk di logs/ dan TIDAK
 * pernah dipromosikan ke memory/datasets/ — jadi folder dataset tak bertambah
 * tiap loop walau datanya ada.
 *
 * Extractor ini membaca pairs.jsonl dan mematerialisasi
 * `memory/datasets/guard-fixes.jsonl` (format Alpaca + provenance `source` +
 * `key` dedup stabil), sehingga:
 *   - dataset tumbuh dari loop regen (bahan latihan model perbaikan guard), dan
 *   - idempoten: extract() dipanggil kapan saja → baris ganda tak pernah muncul.
 *
 * Semua baca gagal-diam: file belum ada / baris korup → dilewati (pola gapBucket).
 */

const GUARD_PAIRS_REL = path.join("logs", "guard-telemetry", "pairs.jsonl");
const DATASETS_REL = path.join("memory", "datasets");
const OUT_FILE = "guard-fixes.jsonl";
const REPO_ROOT = path.join(__dirname, "..", "..");

// Kapasi ukuran fragmen agar record tetap masuk akal utk training (chars).
const MAX_SNIPPET = 6000;

async function readJsonl(file) {
  try {
    const raw = await fs.readFile(file, "utf8");
    return raw
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** pairs.jsonl baris {ts,project,pipeline,guard,before,after} → sampel Alpaca. */
function pairToSample(row) {
  const guard = String(row.guard || "unknown");
  const pipeline = String(row.pipeline || "unknown");
  const project = String(row.project || "unknown");
  const before = String(row.before || "");
  const after = String(row.after || "");
  if (!before || !after || before === after) return null; // hanya perbaikan nyata
  const key = crypto
    .createHash("md5")
    .update(guard + "\u0000" + before + "\u0000" + after)
    .digest("hex")
    .slice(0, 16);
  return {
    instruction:
      `[GUARD ${guard} @ ${pipeline}] Fragmen berikut mengandung masalah yang ` +
      "diperbaiki guard secara deterministik. Tuliskan versi yang sudah " +
      "diperbaiki (setara output guard).",
    input: before.slice(0, MAX_SNIPPET),
    output: after.slice(0, MAX_SNIPPET),
    task_type: "write_code",
    source: "guard-fix",
    guard,
    pipeline,
    project,
    at: row.ts || null,
    key: `gf|${guard}|${key}`,
  };
}

class GuardPairsExtractor {
  constructor(rootPath = REPO_ROOT) {
    this.rootPath = rootPath;
  }

  datasetPath() {
    return path.join(this.rootPath, DATASETS_REL, OUT_FILE);
  }

  /**
   * Ekstrak idempoten guard-fix dataset.
   * @returns {Promise<{datasetPath:string, records:number, scanned:number}>}
   */
  async extract() {
    const pairsFile = path.join(this.rootPath, GUARD_PAIRS_REL);
    const rows = await readJsonl(pairsFile);
    const seen = new Set();
    const unique = [];
    for (const r of rows) {
      const s = pairToSample(r);
      if (!s) continue;
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      unique.push(s);
    }
    const out = this.datasetPath();
    await fs.ensureDir(path.dirname(out));
    const lines = unique.map((s) => JSON.stringify(s)).join("\n");
    await fs.writeFile(out, lines ? lines + "\n" : "");
    return { datasetPath: out, records: unique.length, scanned: rows.length };
  }
}

module.exports = GuardPairsExtractor;
module.exports.GUARD_PAIRS_REL = GUARD_PAIRS_REL;
module.exports.OUT_FILE = OUT_FILE;
module.exports.pairToSample = pairToSample;
