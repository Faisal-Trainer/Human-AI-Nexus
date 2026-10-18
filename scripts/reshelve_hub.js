#!/usr/bin/env node
// scripts/reshelve_hub.js
// 🗂️  Re-shelve HUB: tegakkan "1 dokumen = 1 rak".
//
// Masalah (hasil audit manual): dokumen yang sama (basename identik) dituang ke
// banyak rak sekaligus — 240 grup, 286 salinan redundant — dan tiap salinan makin
// berbeda karena linker lama menumpuk ekor link. Selain itu ada file .MD vs .md
// campur aduk.
//
// Yang dilakukan:
//   1. Kelompokkan file by basename (case-insensitive, tanpa ekstensi).
//   2. Untuk grup >1 salinan: pilih KANONIK = salinan yang rak-nya cocok domain
//      isinya (pakai domainVocab SemanticEngine, sama dengan rack_audit.js);
//      kalau tidak ada yang cocok → ambil yang isinya paling lengkap (terbesar).
//   3. Salinan non-kanonik DIPINDAH ke backup (reversible), bukan dihapus paksa.
//   4. (opsional --lowercase) dinormalkan ekstensi .MD → .md dengan menimpa
//      target link-nya Sekaligus. DEFAULT MATI karena berisiko pada 3453 link.
//
// Default DRY-RUN (tidak menulis). Pakai --apply untuk mengeksekusi.
//   node scripts/reshelve_hub.js            → lihat rencana
//   node scripts/reshelve_hub.js --apply    → eksekusi (salinan → backup)
const fs = require("fs");
const path = require("path");
const SemanticEngine = require("../agent/core/SemanticEngine");

const ROOT = path.resolve(__dirname, "..", "memory", "distilled");
const APPLY = process.argv.includes("--apply");
const BACKUP = path.resolve(
  __dirname,
  "..",
  "memory",
  "short_term",
  "reshelve_backup",
);

const eng = new SemanticEngine(path.resolve(__dirname, "..", "memory"));
const vocab = eng.domainVocab;

// --restore: kembalikan SEMUA file dari backup ke posisi asalnya (relatif),
// lalu kosongkan folder backup. Dipakai kalau keputusan re-shelve ingin dibatalkan.
if (process.argv.includes("--restore")) {
  if (!fs.existsSync(BACKUP)) {
    console.log("Tidak ada backup di", BACKUP);
    process.exit(0);
  }
  let restored = 0;
  (function w(d, rel) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) w(p, rel.concat(e.name));
      else {
        const dest = path.join(ROOT, ...rel, e.name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.renameSync(p, dest);
        restored++;
      }
    }
  })(BACKUP, []);
  fs.rmSync(BACKUP, { recursive: true, force: true });
  console.log(`✔ ${restored} file dikembalikan dari backup.`);
  process.exit(0);
}

// rack → domain yang diharapkan (null = netral, tidak dijadikan penentu kanonik)
const RACK_DOMAIN = {
  laravel: "laravel",
  api: "api",
  database: "database",
  security: "security",
  tdd: "tdd",
  vcs: "vcs",
  performance: "performance",
  "ui-ux": "ui-ux",
  frontend: "ui-ux",
  devops: "vcs",
  core: null,
  planning: null,
  audit: null,
  academics: null,
  other: null,
};

const sanitize = (c) =>
  c
    .replace(/<!--\s*NEXUS_RELATED_START[\s\S]*?NEXUS_RELATED_END\s*-->/gi, "")
    .replace(/\*\*METADATA \(NEXUS SEMANTIC TAGS\)\*\*[^\n]*/gi, "")
    .replace(/\]\(([^)]+)\)/g, "]()")
    .toLowerCase();

function bestDomain(content) {
  const scores = {};
  for (const [dm, kws] of Object.entries(vocab))
    scores[dm] = kws.filter((kw) => content.includes(kw)).length;
  return Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
}

// kumpulkan semua file
const files = [];
(function w(d, rel) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      if (e.name !== "short_term") w(p, rel.concat(e.name));
    } else if (/\.(md|MD)$/.test(e.name) && rel.length) {
      files.push({
        rack: rel[0].toLowerCase(),
        name: e.name,
        key: e.name.replace(/\.(md|MD)$/, "").toLowerCase(),
        abs: p,
        rel: rel.concat(e.name).join("/"),
      });
    }
  }
})(ROOT, []);

const byKey = {};
for (const f of files) (byKey[f.key] = byKey[f.key] || []).push(f);

const toRemove = [];
const decisions = [];
for (const [key, arr] of Object.entries(byKey)) {
  if (arr.length < 2) continue;
  // FIX ordering — NEXUS_DISTILLATION_* adalah artefak OUTPUT yang generator
  // (distillAcademics) tulis SELALU ke rack academics/. Salinan di rak domain
  // (performance/, frontend/, ...) adalah sisa shelve lama yang sudah ditambal
  // (Distiller.shelve skip prefix ini). Kalau re-shelve memilih rak domain jako
  // kanonik (rackFit cocok domain), salinan academics akan DIBUANG lalu
  // DIBUAT ULANG oleh distill berikutnya → duplikat lintas-rak balik lagi tiap
  // run. Jadi untuk artefak ini, academics/ selalu kanonik.
  const isArtifact = /^nexus_distillation_/.test(key);
  // skor tiap salinan
  const scored = arr.map((f) => {
    const content = sanitize(fs.readFileSync(f.abs, "utf8"));
    const [bd, bs] = bestDomain(content);
    const expected = RACK_DOMAIN[f.rack];
    const rackFit = expected && bd === expected && bs >= 3;
    const artifactFit = isArtifact && f.rack === "academics";
    const size = fs.statSync(f.abs).size;
    return { f, rackFit, artifactFit, size, bd, bs };
  });
  // kanonik: artefak→academics dulu, lalu rackFit, lalu ukuran terbesar
  scored.sort(
    (a, b) =>
      (b.artifactFit ? 1 : 0) - (a.artifactFit ? 1 : 0) ||
      (b.rackFit ? 1 : 0) - (a.rackFit ? 1 : 0) ||
      b.size - a.size,
  );
  const keep = scored[0];
  const drop = scored.slice(1);
  decisions.push({
    key,
    kept: `${keep.f.rack}/${keep.f.name}${keep.artifactFit ? " ✓artefak" : keep.rackFit ? " ✓rack" : " (terbesar)"}`,
    dropped: drop.map((d) => `${d.f.rack}/${d.f.name}`),
  });
  for (const d of drop) toRemove.push(d.f);
}

// laporan
console.log("══════════ RE-SHELVE HUB ══════════");
console.log(`Mode            : ${APPLY ? "APPLY" : "DRY-RUN (tidak menulis)"}`);
console.log(`Total file      : ${files.length}`);
console.log(`Grup duplikat   : ${decisions.length}`);
console.log(`Salinan dibuang : ${toRemove.length}`);
console.log(`Backup ke       : ${path.relative(process.cwd(), BACKUP)}`);
console.log("\nContoh keputusan (20 pertama):");
for (const d of decisions.slice(0, 20)) {
  console.log(`  ${d.key.slice(0, 38).padEnd(40)} SIMPAN ${d.kept}`);
  console.log(`      buang → ${d.dropped.join(", ")}`);
}

if (!APPLY) {
  console.log("\n(dry-run) Tambahkan --apply untuk mengeksekusi.");
  return;
}

// eksekusi: pindah ke backup, pertahankan struktur rel untuk restore
fs.mkdirSync(BACKUP, { recursive: true });
let moved = 0;
for (const f of toRemove) {
  const dest = path.join(BACKUP, f.rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(f.abs, dest);
  moved++;
}
console.log(`\n✔ ${moved} salinan redundant dipindah ke backup.`);
console.log("  Restore dengan: node scripts/reshelve_hub.js --restore");
