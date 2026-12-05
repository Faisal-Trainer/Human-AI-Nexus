const fs = require("fs-extra");
const path = require("path");
const crypto = require("crypto");

/**
 * ⚒️ GuardForgeDatasetExtractor — bahan latih LoRA "guard-forge" (Tahap 3 loop).
 *
 * Keputusan arsitektur mengunci: loop Propose-Probe-Compose berjalan lebih dulu
 * dengan model lama; telemetrinya (proposals.jsonl) + hasil guard (pairs.jsonl
 * yang sudah dipromosikan GuardPairsExtractor ke guard-fixes.jsonl) menjadi
 * dataset berlabel untuk MELATIH model khusus yang usulan guard-nya bersih
 * (id baru, sample jujur, JSON tidak terpotong).
 *
 * Komposisi dataset akhir (Alpaca, kompatibel train_lora.py / ColabBundle):
 *   1. guard-fixes.jsonl seluruhnya (perbaikan deterministik rusak→benar);
 *   2. proposals.jsonl outcome accepted/needs-review -> output = descriptor
 *      JSON kandidat (completion yang LOLOS validator deterministik — label
 *      kualitas datang dari mesin, bukan optimisme model).
 * Rejected/skipped TIDAK masuk sebagai completion (bahan audit, bukan target).
 *
 * Idempoten: output ditulis ulang dari nol tiap extract (bukan append) + dedup
 * `key`. Fail-soft: sumber belum ada -> dataset tetap terbentuk dari yang ada.
 */

const DATASETS_REL = path.join("memory", "datasets");
const GUARD_FIXES_FILE = "guard-fixes.jsonl";
const OUT_FILE = "nexus-guard-forge-dataset.jsonl";
const PROPOSALS_REL = path.join("logs", "guard-telemetry", "proposals.jsonl");
const REPO_ROOT = path.join(__dirname, "..", "..");
const GOOD_OUTCOMES = new Set(["accepted", "needs-review"]);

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

function key(...parts) {
  return crypto
    .createHash("md5")
    .update(parts.join("\u0000"))
    .digest("hex")
    .slice(0, 16);
}

/** proposals record (accepted/needs-review + candidate) -> sampel Alpaca author-descriptor. */
function proposalToSample(row) {
  if (!GOOD_OUTCOMES.has(String(row.outcome || ""))) return null;
  const d = row.candidate;
  if (!d || typeof d !== "object" || !d.id || !d.detect_regex) return null;
  const pipeline = String(row.pipeline || d.pipeline || "unknown");
  const guard = String(row.clusterGuard || "unknown");
  const completion = JSON.stringify(
    {
      id: d.id,
      domain: d.domain || "livewire",
      file: d.file || "",
      pipeline,
      description: String(d.description || "").slice(0, 300),
      detect_regex: d.detect_regex,
      detect_flags: d.detect_flags || "m",
      positive_samples: Array.isArray(d.positive_samples)
        ? d.positive_samples.slice(0, 3)
        : [],
      negative_samples: Array.isArray(d.negative_samples)
        ? d.negative_samples.slice(0, 3)
        : [],
    },
    null,
    2,
  );
  return {
    instruction:
      `[GUARD FORGE @ ${pipeline}] Cluster defect (guard=${guard}, ` +
      `recurrence=${row.recurrence || 1}) butuh satu aturan guard deterministik. ` +
      "Tulis descriptor JSON: id HARUS baru (jangan tiru nama guard cluster/roster), " +
      "detect_regex harus membuktikan positif dan menolak negatifnya.",
    input: `clusterFingerprint=${row.clusterFingerprint || "-"} promptDigest=${row.promptDigest || "-"}`,
    output: completion,
    task_type: "write_code",
    source: "harness-proposal",
    outcome: row.outcome,
    key: key("prop", row.clusterFingerprint || "", completion),
  };
}

class GuardForgeDatasetExtractor {
  /**
   * Anchor default = REPO (module __dirname), BUKAN rootPath engine: sama seperti
   * pelajaran dsfix — saat regen rootPath menunjuk sandbox sementara, sementara
   * flywheel harus tumbuh di repo.
   */
  constructor(rootPath = REPO_ROOT) {
    this.rootPath = rootPath;
  }

  datasetPath() {
    return path.join(this.rootPath, DATASETS_REL, OUT_FILE);
  }

  /**
   * @param {{refreshGuardFixes?:boolean}} [opts] refresh=true menjalankan
   *        GuardPairsExtractor dulu agar dataset ikut telemetri paling baru.
   * @returns {Promise<{datasetPath:string, records:number, fromGuardFixes:number, fromProposals:number}>}
   */
  async extract(opts = {}) {
    let promoted = null;
    if (opts.refreshGuardFixes) {
      const GuardPairsExtractor = require("./GuardPairsExtractor");
      try {
        promoted = await new GuardPairsExtractor(this.rootPath).extract();
      } catch {
        /* fail-soft: pakai guard-fixes yang sudah ada di disk */
      }
    }

    const fixesFile = path.join(this.rootPath, DATASETS_REL, GUARD_FIXES_FILE);
    const fixes = await readJsonl(fixesFile);
    const proposals = await readJsonl(path.join(this.rootPath, PROPOSALS_REL));

    const seen = new Set();
    const out = [];
    for (const r of fixes) {
      if (!r || !r.instruction || !r.output) continue;
      const k =
        r.key ||
        key(
          "fix",
          String(r.guard || ""),
          String(r.input || ""),
          String(r.output || ""),
        );
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...r, key: k });
    }
    for (const p of proposals) {
      const s = proposalToSample(p);
      if (!s || seen.has(s.key)) continue;
      seen.add(s.key);
      out.push(s);
    }

    const file = this.datasetPath();
    await fs.ensureDir(path.dirname(file));
    const lines = out.map((s) => JSON.stringify(s)).join("\n");
    await fs.writeFile(file, lines ? lines + "\n" : "");

    const fromProposals = out.filter(
      (s) => s.source === "harness-proposal",
    ).length;
    return {
      datasetPath: file,
      records: out.length,
      fromGuardFixes: out.length - fromProposals,
      fromProposals,
      ...(promoted ? { refreshedFrom: promoted.records } : {}),
    };
  }
}

module.exports = GuardForgeDatasetExtractor;
module.exports.GuardForgeDatasetExtractor = GuardForgeDatasetExtractor;
module.exports.OUT_FILE = OUT_FILE;
module.exports.GUARD_FIXES_FILE = GUARD_FIXES_FILE;
module.exports.PROPOSALS_REL = PROPOSALS_REL;
module.exports.GOOD_OUTCOMES = GOOD_OUTCOMES;
