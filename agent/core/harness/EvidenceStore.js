/**
 * 🔍 EvidenceStore — bahan bakar loop Propose-Probe-Compose (adaptasi Harness²).
 *
 * Harness² menyebutnya *behavioral contrast*: pasangan "eksekusi gagal vs
 * eksekusi benar" yang jadi dasar mengukur efek sebuah edit harness. Di NEXUS
 * kontras itu SUDAH dipancarkan tiap guard menyala — `GuardRunner._appendPair`
 * menulis `{ts, project, pipeline, guard, before, after}` ke
 * logs/guard-telemetry/pairs.jsonl. Modul ini hanya membaca + menormalkan,
 * TIDAK menulis apa pun ( murni-baca, nol efek samping ke pipeline).
 *
 * Kontrak keluaran (`corpus()`): Cluster[] dengan
 *   { fingerprint, guard, pipeline, project, hits, samples[] }
 * fingerprint dipakai lewat `ExperienceRecorder.lessonFingerprint` supaya defect
 * yang sama dari run berbeda (timestamp/path/alamat memori beda) dihitung SATU
 * defect — sifat yang sama yang dipakai lifecycle lesson candidate->verified.
 *
 * Semua gagal-diam: file hilang / baris korup / BOM PowerShell -> baris
 * dilewati, tidak melempar (pola GuardPairsExtractor + GuardRunner).
 */

const fs = require("fs");
const path = require("path");

const ExperienceRecorder = require("../learning/ExperienceRecorder");

const TELEMETRY_REL = path.join("logs", "guard-telemetry");
const PAIRS_FILE = "pairs.jsonl";
// FIX#42 — aliran escape: cacat yang lolos guard mana pun (hanya tertangkap di
// verifikasi), ditulis EscapeRecorder dengan namespace guard `escape:<kind>`.
const ESCAPES_FILE = "escapes.jsonl";
const REPO_ROOT = path.join(__dirname, "..", "..", "..");

// Cap default korpus: cukup besar untuk pola, cukup kecil untuk muat sekali
// baca di RAM (pairs.jsonl nyata sudah >1 MB).
const DEFAULT_LIMIT = 400;

/**
 * Tandai diff before->after sebagai signature stabil (urutan baris diabaikan,
 * baris identik dibuang). Dipakai sebagai `error` bagi lessonFingerprint, yang
 * menormalisasi angka/path sehingga defect setara menghasilkan fingerprint sama.
 */
function diffSignature(before, after) {
  const b = String(before || "").split(/\r?\n/);
  const a = String(after || "").split(/\r?\n/);
  let head = 0;
  while (head < b.length && head < a.length && b[head] === a[head]) head++;
  let tail = 0;
  while (
    tail < b.length - head &&
    tail < a.length - head &&
    b[b.length - 1 - tail] === a[a.length - 1 - tail]
  ) {
    tail++;
  }
  const norm = (lines) =>
    lines
      .slice(head, lines.length - tail)
      .map((l) => l.trim())
      .filter(Boolean)
      .sort()
      .join("\n");
  return `-${norm(b)}\n+${norm(a)}`.slice(0, 2000);
}

/**
 * pairs.jsonl menyimpan artefak sebagai string (jalur `GuardRunner.record`)
 * ATAU hasil JSON.stringify snapshot `{field: teks}` (jalur `run`). Ravikan
 * keduanya jadi teks artefak tunggal supaya Probe bisa menguji satu bentuk.
 */
function artifactText(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") {
    const s = v.trim();
    if (!s.startsWith("{")) return v;
    try {
      return artifactText(JSON.parse(v));
    } catch {
      return v;
    }
  }
  if (typeof v === "object") {
    return Object.values(v)
      .filter((x) => typeof x === "string")
      .join("\n");
  }
  return String(v);
}

/** Baca .jsonl secara toleran (BOM + baris rusak). Return array objek. */
function readJsonlTolerant(file) {
  // BOM di-strip eksplisit (\uFEFF) — PowerShell pernah menulis file UTF-8-BOM
  // dan JSON.parse baris pertama gagal kalau tidak dibuang.
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return []; // file belum ada -> korpus kosong, bukan error (gagal-diam)
  }
  const rows = [];
  for (const line of raw.replace(/^\uFEFF/, "").split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      const parsed = JSON.parse(t);
      if (parsed && typeof parsed === "object") rows.push(parsed);
    } catch {
      /* baris korup dilewati — jangan pernah menjatuhkan loop */
    }
  }
  return rows;
}

class EvidenceStore {
  /**
   * @param {object} [opts]
   * @param {string} [opts.rootPath]    root repo (untuk path relatif lain)
   * @param {string} [opts.telemetryDir] override direktori telemetri (tmp saat tes)
   */
  constructor(opts = {}) {
    this.rootPath = opts.rootPath || REPO_ROOT;
    this.telemetryDir =
      opts.telemetryDir || path.join(this.rootPath, TELEMETRY_REL);
  }

  pairsFile() {
    return path.join(this.telemetryDir, PAIRS_FILE);
  }

  escapesFile() {
    return path.join(this.telemetryDir, ESCAPES_FILE);
  }

  /**
   * Kontras mentah ternormalisasi, dedup by konten (guard+before+after).
   * @param {{project?:string,pipeline?:string,guard?:string,since?:string,limit?:number}} [filter]
   * @returns {Array<{ts,project,pipeline,guard,before,after,signature,fingerprint,hits:number}>}
   */
  contrasts(filter = {}) {
    const { project, pipeline, guard, since, limit = DEFAULT_LIMIT } = filter;
    const rows = readJsonlTolerant(this.pairsFile());
    const byKey = new Map();
    for (const r of rows) {
      const before = artifactText(r.before);
      const after = artifactText(r.after);
      if (!before || !after || before === after) continue; // hanya perbaikan nyata
      const g = String(r.guard || "unknown");
      const p = String(r.pipeline || "unknown");
      const prj = String(r.project || "unknown");
      if (project && prj !== project) continue;
      if (pipeline && p !== pipeline) continue;
      if (guard && g !== guard) continue;
      if (since && String(r.ts || "") < since) continue;
      const signature = diffSignature(before, after);
      const fingerprint = ExperienceRecorder.lessonFingerprint({
        project: prj,
        category: g,
        error: signature,
      });
      const key = `${fingerprint}\u0000${before}\u0000${after}`;
      const prev = byKey.get(key);
      if (prev) {
        prev.hits++;
        prev.lastTs = r.ts || prev.lastTs;
        continue;
      }
      byKey.set(key, {
        ts: r.ts || null,
        lastTs: r.ts || null,
        project: prj,
        pipeline: p,
        guard: g,
        before,
        after,
        signature,
        fingerprint,
        hits: 1,
      });
    }
    // FIX#42 — tambah aliran ESCAPE (cacat yang tak ada guard-nya). after kosong
    // secara desain: TIDAK ada perbaikan guard, itulah yang membedakan dari pairs.
    // Konsekuensinya di CounterfactualProbe: hitsAfter=false ⇒ fp tak naik; dan
    // caughtByExisting(before) tak menemukan guard ⇒ red=0 ⇒ kandidat baru layak.
    for (const r of readJsonlTolerant(this.escapesFile())) {
      const before = artifactText(r.before);
      if (!before) continue;
      const kind = String(r.kind || "")
        .trim()
        .toLowerCase();
      if (!kind) continue;
      const g = String(r.guard || `escape:${kind}`);
      const p = String(r.pipeline || "verification");
      const prj = String(r.project || "unknown");
      if (project && prj !== project) continue;
      if (pipeline && p !== pipeline) continue;
      if (guard && g !== guard) continue;
      if (since && String(r.ts || "") < since) continue;
      const signature = diffSignature(before, "");
      const fingerprint = ExperienceRecorder.lessonFingerprint({
        project: prj,
        category: g,
        error: signature,
      });
      const key = `${fingerprint}\u0000${before}\u0000`;
      const prev = byKey.get(key);
      if (prev) {
        prev.hits++;
        prev.lastTs = r.ts || prev.lastTs;
        continue;
      }
      byKey.set(key, {
        ts: r.ts || null,
        lastTs: r.ts || null,
        project: prj,
        pipeline: p,
        guard: g,
        before,
        after: "",
        signature,
        fingerprint,
        isEscape: true,
        escapeKind: kind,
        hits: 1,
      });
    }
    // Terbaru dulu: cluster yang masih terjadi hari ini lebih layak di-Propose.
    // Snapshot SETELAH loop escape — kalau diambil sebelum, baris escape tak ikut.
    const unique = [...byKey.values()];
    unique.sort((a, b) =>
      String(b.lastTs || "").localeCompare(String(a.lastTs || "")),
    );
    return unique.slice(0, limit);
  }

  /**
   * Korpus untuk Probe/Propose: kontras di-grup per fingerprint sehingga
   * `hits` = berapa kali defect yang sama muncul (frekuensi berulang).
   * @param {object} [filter] sama dengan contrasts()
   * @returns {Array<{fingerprint,guard,pipeline,project,hits,samples}>}
   */
  corpus(filter = {}) {
    const clusters = new Map();
    for (const c of this.contrasts(filter)) {
      const cur = clusters.get(c.fingerprint) || {
        fingerprint: c.fingerprint,
        guard: c.guard,
        pipeline: c.pipeline,
        project: c.project,
        hits: 0,
        samples: [],
      };
      cur.hits += c.hits;
      cur.samples.push(c);
      clusters.set(c.fingerprint, cur);
    }
    return [...clusters.values()].sort((a, b) => b.hits - a.hits);
  }

  /**
   * Ringkasan fire-rate dari telemetry harian (totals `pipeline/guard`), untuk
   * `harness status`. Fail-soft: direktori kosong -> {}.
   */
  fireRates() {
    const out = {};
    let files = [];
    try {
      files = fs
        .readdirSync(this.telemetryDir)
        .filter((f) => /^guard-telemetry-\d{4}-\d{2}-\d{2}\.json$/.test(f));
    } catch {
      return out;
    }
    for (const f of files.sort()) {
      let doc;
      try {
        doc = JSON.parse(
          fs.readFileSync(path.join(this.telemetryDir, f), "utf8"),
        );
      } catch {
        continue;
      }
      for (const [key, val] of Object.entries((doc && doc.totals) || {})) {
        const acc = out[key] || { runs: 0, fired: 0, skipped: 0 };
        acc.runs += Number(val.runs) || 0;
        acc.fired += Number(val.fired) || 0;
        acc.skipped += Number(val.skipped) || 0;
        out[key] = acc;
      }
    }
    return out;
  }

  /** Guard dengan fire-rate tertinggi (untuk prioritas Propose + HUD). */
  topFiring(limit = 8) {
    return Object.entries(this.fireRates())
      .map(([key, v]) => ({
        key,
        runs: v.runs,
        fired: v.fired,
        rate: v.runs ? Number((v.fired / v.runs).toFixed(3)) : 0,
      }))
      .sort((a, b) => b.fired - a.fired)
      .slice(0, limit);
  }
}

module.exports = EvidenceStore;
module.exports.EvidenceStore = EvidenceStore;
module.exports.TELEMETRY_REL = TELEMETRY_REL;
module.exports.PAIRS_FILE = PAIRS_FILE;
module.exports.ESCAPES_FILE = ESCAPES_FILE;
module.exports.DEFAULT_LIMIT = DEFAULT_LIMIT;
module.exports.diffSignature = diffSignature;
module.exports.artifactText = artifactText;
module.exports.readJsonlTolerant = readJsonlTolerant;
