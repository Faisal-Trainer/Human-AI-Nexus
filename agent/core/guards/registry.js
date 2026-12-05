/**
 * 🛡️ Guard registry — pembaca `guard-manifest.json` + resolusi saklar ON/OFF
 * per-fungsi + accumulator "notable" (guard yang fired/dimatikan) untuk jembatan
 * nalar. Pola sumber-kebenaran sama seperti agent/tools/scanners/manifest.json.
 *
 * Kontrak toggle: kunci env `NEXUS_GUARD_<ID>` dengan <ID> = id guard di-uppercase
 * dan non-alfanumerik -> `_`. Nilai "0" = mati, "1" = nyala paksa, tak-set = ikut
 * default manifest (enabled:true). Jadi TANPA env var apa pun semuanya ON dan
 * perilaku identik persis seperti sebelum registry ini ada (byte-identik).
 *
 * MURNI/bermurah: hanya baca file sekali (cache) + lookup peta. `observe` menyimpan
 * SETU per guard-id (dedupe; fired lebih diutamakan daripada skipped) agar jembatan
 * nalar cukup membaca `notable()` sekali di akhir run — tak peduli guard jalannya
 * lewat runner fase mana pun (ImplementationPhase ATAU NexusEngine).
 */

const fs = require("fs");
const path = require("path");

const MANIFEST_FILE = path.join(__dirname, "guard-manifest.json");

let _cache = null; // { byId: Map<id, entry>, order: string[] }

/** Muat + normalkan manifest. Fail-soft: hilang/corrupt -> peta kosong (semua ON). */
function load() {
  if (_cache) return _cache;
  const byId = new Map();
  const order = [];
  try {
    const doc = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"));
    const list = Array.isArray(doc && doc.guards) ? doc.guards : [];
    for (const g of list) {
      if (!g || typeof g.id !== "string") continue;
      byId.set(g.id, g);
      order.push(g.id);
    }
  } catch {
    /* manifest tak terbaca -> default aman: semua guard ON, tak ada gate */
  }
  _cache = { byId, order };
  return _cache;
}

/** Kunci env kanonik untuk sebuah id guard. */
function keyFor(id) {
  return (
    "NEXUS_GUARD_" +
    String(id)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "_")
  );
}

/** ON/OFF efektif sebuah guard: env override menang, lalu default manifest, lalu ON. */
function isEnabled(id) {
  const v = process.env[keyFor(id)];
  if (v === "0") return false;
  if (v === "1") return true;
  const g = load().byId.get(id);
  if (g && g.enabled === false) return false;
  return true;
}

/** Metadata guard (id/domain/file/pipeline/kind/description) atau null. */
function meta(id) {
  return load().byId.get(id) || null;
}

/** Domain guard (untuk label nalar/telemetri) — default 'guard'. */
function domainOf(id) {
  const g = load().byId.get(id);
  return (g && g.domain) || "guard";
}

/** Daftar entri manifest sesuai urutan (untuk telemetri/HUD). */
function list() {
  const { byId, order } = load();
  return order.map((id) => byId.get(id));
}

// ── accumulator "notable": guard yang menyala (fired) atau dimatikan (skipped) ──

/** @type {Map<string, {id:string,domain:string,fired:boolean,skipped:boolean,notes:string[]}>} */
const _notable = new Map();

/**
 * Rekam satu peristiwa guard untuk jembatan nalar. Dedupe per id: begitu sebuah id
 * tercatat 'fired', peristiwa 'skipped' berikutnya tak menimpanya (yang aktif &
 * bekerja lebih layak dinarasikan daripada yang baru dilewati).
 */
function observe({ id, fired = false, skipped = false, notes = [] } = {}) {
  if (!id) return;
  const prev = _notable.get(id);
  const rec = {
    id,
    domain: domainOf(id),
    fired: !!fired,
    skipped: !!skipped,
    notes: Array.isArray(notes) ? notes.slice(0, 3) : [],
  };
  if (prev && prev.fired && !rec.fired) return; // jangan turunkan fired -> skipped
  _notable.set(id, rec);
}

/** Salinan event notable (urutan kemunculan pertama). */
function notable() {
  return [..._notable.values()];
}

/** Bersihkan accumulator — dipanggil engine di awal tiap run agar tak bocor lintas-run. */
function resetNotable() {
  _notable.clear();
}

module.exports = {
  load,
  keyFor,
  isEnabled,
  meta,
  domainOf,
  list,
  observe,
  notable,
  resetNotable,
};
