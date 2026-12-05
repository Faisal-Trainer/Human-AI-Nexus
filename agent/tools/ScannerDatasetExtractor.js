const fs = require("fs-extra");
const path = require("path");

/**
 * 🧬 ScannerDatasetExtractor — Tahap 3 flywheel LoRA per-scanner.
 *
 * Menggabungkan DUA sumber bahan latihan khusus SATU scanner menjadi dataset
 * Alpaca-format `memory/datasets/scanner-<id>.jsonl` (satu file = satu adapter):
 *   A. source "scanner-llm"  : pasangan konten→temuan lolos gerbang yang ditulis
 *      ScannerLLMRunner ke memory/datasets/scanners/<id>.jsonl.
 *   B. source "resolved-gap" : pasangan 'temuan → perbaikan terverifikasi' dari
 *      arsip resolved.jsonl bucket gap scanner tsb (pola 2bbfc7b0 Step 1 —
 *      scanner memancarkan sampel dari pekerjaannya sendiri, bukan cuma guard).
 *
 * Setiap record membawa `source` (provenance) + `key` (dedup stabil), supaya
 * dataset bisa diekstrak ulang kapan saja tanpa baris ganda (idempoten).
 * Semua baca gagal-diam: file/bucket belum ada → sumber itu dilewati.
 */

const PAIRS_REL = path.join("memory", "datasets", "scanners");
const DATASETS_REL = path.join("memory", "datasets");
const REPO_ROOT = path.join(__dirname, "..", "..");

// Bucket resolved per scanner (bukan blueprint-scanner — di luar roster LLM).
const SCANNER_RESOLVED_REL = {
  "seo-analyzer": path.join(
    "memory",
    "operational",
    "gaps",
    "seo",
    "resolved.jsonl",
  ),
  "ux-engineer": path.join(
    "memory",
    "operational",
    "gaps",
    "ux",
    "resolved.jsonl",
  ),
  "cyber-security": path.join(
    "memory",
    "operational",
    "gaps",
    "cyber",
    "resolved.jsonl",
  ),
  "testing-e2e-scanner": path.join(
    "memory",
    "operational",
    "gaps",
    "testing",
    "resolved.jsonl",
  ),
  "qa-page-health-scanner": path.join(
    "memory",
    "operational",
    "gaps",
    "qa",
    "resolved.jsonl",
  ),
  "docs-coverage-scanner": path.join(
    "memory",
    "operational",
    "gaps",
    "doc",
    "resolved.jsonl",
  ),
};

const SCANNER_IDS = Object.keys(SCANNER_RESOLVED_REL);

// Sumber C: pasangan guard-nalar (narasi nalar guard) yang ditulis ke
// logs/guard-telemetry/pairs.jsonl oleh NexusEngine._narrateGuardNalar (di balik
// NEXUS_GUARD_NALAR, default OFF). Guard didaftarkan per-DOMAIN (livewire/route/
// schema/seo/...), bukan per-scanner; hanya domain yang punya padanan scanner
// yang ikut mengisi dataset scanner itu (sisanya tetap jadi pasangan umum).
const GUARD_PAIRS_REL = path.join("logs", "guard-telemetry", "pairs.jsonl");
const SCANNER_GUARD_DOMAIN = { "seo-analyzer": "seo" };

/** domain guard yang memetakan ke scannerId (null bila tak ada). */
function guardDomainForScanner(scannerId) {
  return SCANNER_GUARD_DOMAIN[scannerId] || null;
}

async function readJsonl(file) {
  // Gagal-diam: tidak ada / korup → array kosong (pola gapBucket).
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

/** Baris resolved bucket → pasangan latihan 'temuan → perbaikan terverifikasi'. */
function resolvedToSample(row) {
  const kind = String(row.kind || "gap");
  const topic = String(row.topic || "project");
  const project = String(row.project || "unknown");
  const resolvedBy = String(
    row.resolvedBy || "perbaikan terverifikasi audit berikutnya",
  );
  return {
    instruction:
      `[SCANNER DATASET] Temuan "${kind}" pada "${topic}" (project: ${project}) ` +
      "sudah dinyatakan TERPERBAIKI oleh audit berikutnya. Jelaskan perbaikan " +
      "yang terverifikasi tersebut menurut aturan rulebook, lalu sebutkan cara " +
      "mendeteksinya kembali.",
    output: resolvedBy,
    task_type: "review_code_quality",
    source: "resolved-gap",
    key: `rg|${project}|${topic}|${kind}|${row.at || ""}`,
    project,
    at: row.at || null,
  };
}

class ScannerDatasetExtractor {
  constructor(rootPath = REPO_ROOT) {
    this.rootPath = rootPath;
  }

  datasetPath(scannerId) {
    return path.join(this.rootPath, DATASETS_REL, `scanner-${scannerId}.jsonl`);
  }

  /**
   * Ekstrak (idempoten) dataset gabungan satu scanner.
   * @returns {Promise<{datasetPath:string, records:number, bySource:object}>}
   */
  async extract(scannerId) {
    if (!SCANNER_RESOLVED_REL[scannerId]) {
      throw new Error(
        `Scanner unknown: ${scannerId} — roster: ${SCANNER_IDS.join(", ")}`,
      );
    }
    const samples = [];

    // A. pasangan scanner-llm dari runner (sudah ber-key konten+rules).
    const pairsFile = path.join(this.rootPath, PAIRS_REL, `${scannerId}.jsonl`);
    for (const row of await readJsonl(pairsFile)) {
      if (row && row.instruction && row.output && row.key) samples.push(row);
    }

    // B. resolved-gap pairs dari arsip bucket scanner.
    const resolvedFile = path.join(
      this.rootPath,
      SCANNER_RESOLVED_REL[scannerId],
    );
    for (const row of await readJsonl(resolvedFile)) {
      if (row && row.topic && row.kind) samples.push(resolvedToSample(row));
    }

    // C. guard-nalar: hanya baris berlabel source==='guard-nalar' dgn domain
    // yang memetakan ke scanner ini. Tanpa pemetaan / tanpa file → nol (aman).
    const gDomain = guardDomainForScanner(scannerId);
    if (gDomain) {
      const guardPairs = path.join(this.rootPath, GUARD_PAIRS_REL);
      for (const row of await readJsonl(guardPairs)) {
        if (
          row &&
          row.source === "guard-nalar" &&
          row.domain === gDomain &&
          row.nalar
        ) {
          samples.push({
            instruction:
              `[GUARD ${row.tag || ""}] ${row.guard || gDomain} — ` +
              "jelaskan peran guard ini dan akibat bila menyala/mati, menurut nalar berikut.",
            input: String(row.nalar).slice(0, 1200),
            output: row.rule || `Guard ${row.guard || gDomain} (${gDomain}).`,
            task_type: "review_code_quality",
            source: "guard-nalar",
            key: `gn|${row.guard || gDomain}|${row.key || row.ts || ""}`,
          });
        }
      }
    }

    // Dedup stabil per key — sumber A & B tak pernah menghasilkan baris ganda
    // walau extract() dipanggil berulang (idempoten).
    const seen = new Set();
    const unique = [];
    for (const s of samples) {
      const k = String(s.key);
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push({ ...s, scannerId });
    }

    const bySource = {};
    for (const s of unique) {
      bySource[s.source || "unknown"] =
        (bySource[s.source || "unknown"] || 0) + 1;
    }

    const out = this.datasetPath(scannerId);
    await fs.ensureDir(path.dirname(out));
    const lines = unique.map((s) => JSON.stringify(s)).join("\n");
    await fs.writeFile(out, lines ? lines + "\n" : "");
    return { datasetPath: out, records: unique.length, bySource };
  }

  /** Ekstrak semua scanner roster; hasil per-id (untuk `--all`). */
  async extractAll() {
    const results = {};
    for (const id of SCANNER_IDS) {
      results[id] = await this.extract(id);
    }
    return results;
  }
}

module.exports = ScannerDatasetExtractor;
module.exports.SCANNER_IDS = SCANNER_IDS;
module.exports.SCANNER_RESOLVED_REL = SCANNER_RESOLVED_REL;
module.exports.PAIRS_REL = PAIRS_REL;
module.exports.GUARD_PAIRS_REL = GUARD_PAIRS_REL;
module.exports.SCANNER_GUARD_DOMAIN = SCANNER_GUARD_DOMAIN;
module.exports.guardDomainForScanner = guardDomainForScanner;
module.exports.resolvedToSample = resolvedToSample;
