const fs = require("fs-extra");
const path = require("path");

/**
 * lib/gapBucket.js — mekanik BERSAMA untuk "gap bucket" operasional.
 *
 * Kenapa ada modul ini: docs-coverage-scanner dan qa-page-health-scanner sama-sama
 * butuh bucket yang (a) direkonsiliasi PER PROJECT supaya gap yang sudah tertutup
 * hilang dari daftar (bukan append-only menumpuk selamanya), (b) mengarsipkan yang
 * ditutup ke `resolved.jsonl`, dan (c) digrup-kan lintas project untuk prioritas.
 * Kalau logika ini ditulis dua kali, "rumus kedua" pasti menyimpang — jadi dia
 * dipusatkan di sini. PROSA view (kalimat Markdown) sengaja TIDAK di sini karena
 * tiap domain punya bacaan sendiri; yang dibagi hanya mekaniknya.
 *
 * Semua fungsi gagal-diam ( baca rusak → array kosong ) supaya audit tidak pernah
 * mati gara-gara bucket korup.
 */

/** Parse string JSONL → array objek (baris rusak dibuang). */
function parseJsonl(raw) {
  return String(raw || "")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);
}

/** Baca file JSONL → array objek (file hilang/rusak → []). */
async function readJsonl(filePath) {
  try {
    return parseJsonl(await fs.readFile(filePath, "utf8"));
  } catch (_) {
    return [];
  }
}

/** Tulis array objek → file JSONL (pasti ada folder-nya; baris terakhir bernl). */
async function writeJsonl(filePath, rows) {
  await fs.ensureDir(path.dirname(filePath));
  const body = rows.map((r) => JSON.stringify(r)).join("\n");
  await fs.writeFile(filePath, body.length ? body + "\n" : "", "utf8");
}

/**
 * Rekonsiliasi baris milik SATU project dalam bucket.
 * @param {object} cfg
 * @param {string} cfg.root        folder dasar (repo root atau temp dir saat TDD).
 * @param {string} cfg.bucketRel   path relatif file JSONL mesin.
 * @param {string} cfg.resolvedRel path relatif file arsip.
 * @param {string} cfg.project     nama project yang sedang discan.
 * @param {any[]}  cfg.gaps        gap hasil scan kali ini.
 * @param {any[]}  cfg.closed      nama artefak yang kini sudah terdokumentasi (opsional, utk riwayat).
 * @param {string} cfg.at          timestamp ISO run ini.
 * @param {(rowOrGap)=>string} cfg.keyOf  kunci unik (topic|kind). Harus bekerja untuk gap & row.
 * @param {(gap, prior, ctx)=>object} cfg.makeRow  bangun baris mesin dari gap + baris lama (bila ada).
 * @param {(key, at, project, closed)=>object} [cfg.makeResolved] bangun baris arsip dari kunci yang hilang.
 * @returns {Promise<{added:number, resolved:number}>}
 */
async function reconcile(cfg) {
  const {
    root,
    bucketRel,
    resolvedRel,
    project,
    gaps,
    closed,
    at,
    keyOf,
    makeRow,
    makeResolved,
  } = cfg;
  const bucketPath = path.join(root, bucketRel);
  const rows = await readJsonl(bucketPath);

  const priorOf = new Map(); // key -> baris lama milik project ini
  const keep = []; // baris project lain (tidak boleh tersentuh)
  for (const r of rows) {
    if (r.project === project) priorOf.set(keyOf(r), r);
    else keep.push(r);
  }

  const mine = [];
  for (const g of gaps) {
    const key = keyOf(g);
    const prior = priorOf.get(key);
    priorOf.delete(key);
    mine.push(makeRow(g, prior, { at, project, closed }));
  }

  // Sisa priorOf = gap project ini yang tidak lagi muncul → sudah tertutup → arsip.
  const closedRows = [];
  for (const key of [...priorOf.keys()]) {
    closedRows.push(
      makeResolved
        ? makeResolved(key, at, project, closed)
        : { at, project, key },
    );
  }

  await writeJsonl(bucketPath, [...keep, ...mine]);

  if (closedRows.length) {
    const rpath = path.join(root, resolvedRel);
    const existing = await readJsonl(rpath);
    const keepOld = existing.filter(
      (o) =>
        !(
          o.project === project && closedRows.some((c) => keyOf(c) === keyOf(o))
        ),
    );
    await writeJsonl(rpath, [...keepOld, ...closedRows]);
  }

  return { added: mine.length, resolved: closedRows.length };
}

/**
 * Grup-kan entri bucket per kunci (mis. topic|kind), akumulasikan project yang
 * membutuhkan + rentang waktu. Dipakai render view kedua scanner. Tidak mengurut.
 * @param {any[]} entries
 * @param {{keyOf:(e)=>string, projectOf?:(e)=>string, atOf?:(e)=>string, seenOf?:(e)=>string}} opts
 * @returns {Array<{key:string, entries:any[], projects:Set<string>, first:string, last:string}>}
 */
function groupEntries(entries, opts) {
  const {
    keyOf,
    projectOf = (e) => e.project,
    atOf = (e) => e.at,
    seenOf = (e) => e.lastSeen || e.at,
  } = opts;
  const byKey = new Map();
  for (const e of entries) {
    const k = keyOf(e);
    if (!byKey.has(k))
      byKey.set(k, {
        key: k,
        entries: [],
        projects: new Set(),
        first: atOf(e),
        last: seenOf(e),
      });
    const g = byKey.get(k);
    g.entries.push(e);
    const p = projectOf(e);
    if (p) g.projects.add(p);
    const a = atOf(e);
    if (a && (!g.first || a < g.first)) g.first = a;
    const s = seenOf(e);
    if (s && s > g.last) g.last = s;
  }
  return [...byKey.values()];
}

/** Urutkan grup: paling banyak project dulu, lalu tie-break pembanding `cmp(a,b)`. */
function sortGroupsByPriority(groups, cmp) {
  return [...groups].sort(
    (a, b) =>
      b.projects.size - a.projects.size ||
      (cmp ? cmp(a, b) : a.key.localeCompare(b.key)),
  );
}

module.exports = {
  parseJsonl,
  readJsonl,
  writeJsonl,
  reconcile,
  groupEntries,
  sortGroupsByPriority,
};
