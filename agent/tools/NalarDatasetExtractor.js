const fs = require("fs-extra");
const path = require("path");

/**
 * NalarDatasetExtractor — knalpot nalar yang selama ini terbuang → sampel berlabel.
 *
 * Membaca envelope ReasoningResult di `memory/operational/reasoning/*.json`
 * (sumber: `RC.persistEnvelope`) dan memancarkan sampel Alpaca-format untuk
 * melatih model GENERASI (base), BUKAN adapter scanner. KUNCI KEAMANAN MUTU:
 * sebuah envelope blueprint ADA hanya bila `wrapBlueprintAsResult` memanggilnya
 * DI JALUR SUKES (guard deterministik lolos) — jadi "existence = verified".
 * Ini pola karantina-sebelum-percaya yang sama dengan flywheel scanner: yang
 * masuk dataset hanyalah yang sudah terbukti, bukan output mentah model
 * (yang bisa halusinasi → melarang mode-collapse melatih model pada sampah).
 *
 * Yang DILEWATI (bukan sampel):
 *   - envelope `*.attempts` trail (status blocked/partial) — bukti kegagalan;
 *   - envelope tanpa `nalar` (tak ada penalaran model utk dipelajari);
 *   - envelope non-blueprint (artifact_type ≠ "blueprint").
 *
 * Murni & idempoten: `key = task_id|fingerprint(nalar)` stabil → ekstrak ulang
 * kapan saja tanpa baris ganda. Semua baca gagal-diam.
 */

const REPO_ROOT = path.join(__dirname, "..", "..");
const ENVELOPE_REL = path.join("memory", "operational", "reasoning");

const clip = (s, n) => {
  const t = String(s == null ? "" : s).trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
};

/** Ringkasan artifact deterministik (bukan JSON mentah) untuk sisi `output`. */
function summarizeArtifact(artifact) {
  if (!artifact || typeof artifact !== "object") return "";
  const parts = [];
  if (artifact.project_name) parts.push(`Proyek: ${artifact.project_name}`);
  const models = Array.isArray(artifact.models)
    ? artifact.models
    : artifact.models && typeof artifact.models === "object"
      ? Object.keys(artifact.models)
      : [];
  if (models.length) {
    const names = models
      .map((m) => (typeof m === "string" ? m : m && (m.name || m.model)))
      .filter(Boolean);
    if (names.length) parts.push(`Model domain: ${names.join(", ")}`);
  }
  const schema = artifact.schema;
  if (schema && typeof schema === "object") {
    const perModel = Object.entries(schema)
      .filter(([, cols]) => cols && typeof cols === "object")
      .map(([m, cols]) => `${m}(${Object.keys(cols).length})`);
    if (perModel.length) parts.push(`Kolom per model: ${perModel.join(", ")}`);
  }
  return parts.join(". ");
}

/**
 * Envelope → sampel latihan (null bila tak memenuhi gerbang mutu).
 * Diekspor untuk TDD (teruji tanpa I/O).
 * @param {object} envelope
 * @param {{fingerprint:(o:any)=>string}} [fp] injeksi fingerprints (default RC)
 */
function envelopeToSample(envelope, fp) {
  if (!envelope || typeof envelope !== "object") return null;
  if (envelope.artifact_type !== "blueprint") return null;
  // Trail upaya (`*.attempts`) = bukti kegagalan — jangan pernah jadi sampel.
  const tid = String(envelope.task_id || "");
  if (tid.endsWith(".attempts")) return null;
  const nalar = envelope.nalar;
  const nalarText = Array.isArray(nalar) ? nalar.join("\n") : nalar;
  if (!nalarText || !String(nalarText).trim()) return null;

  const fingerprint =
    fp && fp.fingerprint
      ? fp.fingerprint
      : require("../core/reasoning/ReasoningContract").fingerprint;

  const goal =
    envelope.problem_summary ||
    `Blueprint ${envelope.artifact?.project_name || tid}`;
  const instruction =
    `[NALAR DESAIN] ${clip(goal, 300)}\n` +
    "Jelaskan nalar desain di balik blueprint ini, lalu rangkum hasil yang " +
    "TERVALIDASI (lolos guard deterministik) sebagai acuan scaffolding.";
  const output =
    summarizeArtifact(envelope.artifact) || `Blueprint ${tid} tervalidasi.`;

  return {
    instruction,
    input: clip(nalarText, 1200),
    output,
    task_type: "explain_design_reasoning",
    source: "nalar-gen",
    key: `ng|${tid}|${fingerprint({ tid, nalar: String(nalarText) })}`,
    project: (envelope.artifact && envelope.artifact.project_name) || tid,
    first_attempt: Number(envelope._attempts) <= 1,
  };
}

class NalarDatasetExtractor {
  constructor(rootPath = REPO_ROOT) {
    this.rootPath = rootPath;
    this.envelopeDir = path.join(rootPath, ENVELOPE_REL);
  }

  async extractAll() {
    const RC = require("../core/reasoning/ReasoningContract");
    const samples = [];
    let files = [];
    try {
      files = await fs.readdir(this.envelopeDir);
    } catch {
      return { samples, records: 0, bySource: {} }; // folder belum ada → kosong
    }
    for (const f of files.filter((x) => x.endsWith(".json"))) {
      let env;
      try {
        env = await fs.readJson(path.join(this.envelopeDir, f));
      } catch {
        continue; // envelope korup → lewati
      }
      const s = envelopeToSample(env, { fingerprint: RC.fingerprint });
      if (s) samples.push(s);
    }
    // Dedup stabil per key (idempoten walau extractAll dipanggil berulang).
    const seen = new Set();
    const unique = [];
    for (const s of samples) {
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      unique.push(s);
    }
    const bySource = {};
    for (const s of unique) bySource[s.source] = (bySource[s.source] || 0) + 1;
    return { samples: unique, records: unique.length, bySource };
  }
}

module.exports = NalarDatasetExtractor;
module.exports.ENVELOPE_REL = ENVELOPE_REL;
module.exports.envelopeToSample = envelopeToSample;
module.exports.summarizeArtifact = summarizeArtifact;
