const fs = require("fs-extra");
const path = require("path");

/**
 * lib/auditSectionTargets.js — SATU pembaca murni pemetaan `--section N` menjadi
 * daftar target sandbox untuk `nexus audit --section N`.
 *
 * Mengikuti pola `blueprint --all --section` (main.js): section merujuk katalog
 * sandbox (tests/TDD/sandbox-projects-catalog.js, section 1-10, tiap section =
 * daftar nama project). Project di-audit dari `tests/sandboxes/<nama>`; yang
 * belum punya sandbox (belum `nexus sandbox`) di-SKIP + dicatat, BUKAN hard
 * error — resume-friendly. Fungsi ini murni (tanpa engine/LLM) supaya bisa
 * dikunci TDD tanpa menjalankan audit sungguhan.
 *
 * @param {Record<string,{label?:string,projects?:string[]}>} catalog
 * @param {number|string} section  nomor section (1-10)
 * @param {string} sandboxesDir    absolut path tests/sandboxes
 * @returns {Promise<{error?:string, section?:string, label?:string,
 *   existing?:Array<{name:string,dir:string}>, missing?:string[]}>}
 */
async function resolveSectionTargets(catalog, section, sandboxesDir) {
  const id = String(section);
  const sec = catalog && catalog[id];
  if (!sec) {
    return { error: `Section ${id} tidak ada di katalog (1-10).` };
  }
  const projects = Array.isArray(sec.projects) ? sec.projects : [];
  const existing = [];
  const missing = [];
  for (const name of projects) {
    const dir = path.join(sandboxesDir, name);
    if (await fs.pathExists(dir)) existing.push({ name, dir });
    else missing.push(name);
  }
  return {
    section: id,
    label: sec.label || `Section ${id}`,
    existing,
    missing,
  };
}

module.exports = { resolveSectionTargets };
