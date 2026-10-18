#!/usr/bin/env node
// scripts/rack_audit.js
// 🗂️  Cek apakah ISI file di memory/distilled sesuai dengan RACK tempatnya duduk,
// memakai domainVocab milik SemanticEngine (sumber kebenaran yang sama dengan shelve()).
// Dipakai sebagai pre-flight `nexus forge --auto` untuk memastikan wisdom terklasifikasi benar.
//
// Usage:
//   node scripts/rack_audit.js          → ringkasan + daftar kandidat salah rack
//   node scripts/rack_audit.js --strict → exit 1 jika ada file domain-lain dominan (margin>=5)
// Sanitasi: blok METADATA + Related Knowledge + target link dibuang agar tag/link lama
// tidak "menggema" dan mencemari skor domain.

const fs = require("fs");
const path = require("path");
const SemanticEngine = require("../agent/core/SemanticEngine");

const ROOT = path.resolve(__dirname, "..", "memory", "distilled");
const eng = new SemanticEngine(path.resolve(__dirname, "..", "memory"));
const vocab = eng.domainVocab;

// rack → domain vocab yang wajar diharapkan (null = rack netral, tidak dinilai)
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

function sanitize(c) {
  c = c
    .replace(/<!--\s*NEXUS_RELATED_START[\s\S]*?NEXUS_RELATED_END\s*-->/gi, "")
    .replace(/\*\*METADATA \(NEXUS SEMANTIC TAGS\)\*\*[^\n]*/gi, "");
  return c.replace(/\]\(([^)]+)\)/g, "]()").toLowerCase();
}

const rows = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      if (e.name !== "short_term") walk(p);
    } else if (/\.(md|MD)$/.test(e.name)) {
      rows.push(p.slice(ROOT.length + 1));
    }
  }
})(ROOT);

let rated = 0,
  ok = 0,
  weak = 0;
const misfits = [];
const perRack = {};

for (const rel of rows) {
  const rack = rel.split(path.sep)[0];
  const domain = RACK_DOMAIN[rack];
  if (domain === undefined) continue; // rack tak dikenal
  if (!domain) continue; // rack netral → tidak dinilai
  rated++;
  const content = sanitize(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  const scores = {};
  for (const [dm, kws] of Object.entries(vocab))
    scores[dm] = kws.filter((kw) => content.includes(kw)).length;
  const rackScore = scores[domain] || 0;
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  perRack[rack] = perRack[rack] || { n: 0, ok: 0, bad: 0 };
  perRack[rack].n++;
  if (rackScore >= 3) {
    ok++;
    perRack[rack].ok++;
  } else {
    weak++;
    if (best[0] !== domain && best[1] - rackScore >= 5) {
      perRack[rack].bad++;
      misfits.push({
        rel,
        domain,
        rackScore,
        bestDomain: best[0],
        bestScore: best[1],
        margin: best[1] - rackScore,
      });
    }
  }
}

misfits.sort((a, b) => b.margin - a.margin);
const strict = process.argv.includes("--strict");

// C2 — indikator hygiene struktural: duplikat lintas-rak + ekor link bertumpuk.
const nameToRacks = new Map();
let stackTails = 0;
const STACK_RE = new RegExp(
  "(\\[[^\\]\\n]*\\]\\([^()\\n]*?\\.(?:md|MD)\\))((?:/[^()\\n\\s\\]]{2,}\\.)+(?:md|MD)\\))",
  "g",
);
for (const rel of rows) {
  const rack = rel.split(path.sep)[0].toLowerCase();
  const base = path
    .basename(rel)
    .replace(/\.(md|MD)$/, "")
    .toLowerCase();
  if (!nameToRacks.has(base)) nameToRacks.set(base, new Set());
  nameToRacks.get(base).add(rack);
  STACK_RE.lastIndex = 0;
  const c = fs.readFileSync(path.join(ROOT, rel), "utf8");
  while (STACK_RE.exec(c) !== null) stackTails++;
}
const dupNames = [...nameToRacks.values()].filter((s) => s.size > 1).length;

console.log("══════════ RACK AUDIT ══════════");
console.log(`File md di distilled          : ${rows.length}`);
console.log(`Dinilai (rack ber-domain)     : ${rated}`);
console.log(
  `  sesuai isi (skor rack ≥ 3)  : ${ok} (${((100 * ok) / rated).toFixed(1)}%)`,
);
console.log(`  lemah/ambigu/multi-domain   : ${weak}`);
console.log(
  `  kandidat salah rack          : ${misfits.length} (${((100 * misfits.length) / rated).toFixed(1)}%)`,
);
console.log(`Salinan duplikat lintas-rak   : ${dupNames}  (gate strict = 0)`);
console.log(`Ekor link bertumpuk          : ${stackTails}  (gate strict = 0)`);
console.log("\nPer rack:");
for (const [r, s] of Object.entries(perRack)) {
  if (!s.n) continue;
  console.log(
    `  ${r.padEnd(12)} total=${String(s.n).padEnd(5)} sesuai=${String(s.ok).padEnd(5)} kandidat-salah=${s.bad}`,
  );
}
if (misfits.length) {
  console.log("\nKandidat salah rack (domain lain dominan, margin ≥5):");
  misfits
    .slice(0, 30)
    .forEach((m) =>
      console.log(
        `  • ${m.rel}  [${m.domain}=${m.rackScore} vs ${m.bestDomain}=${m.bestScore}]`,
      ),
    );
}

process.exit(
  strict && (misfits.length > 0 || dupNames > 0 || stackTails > 0) ? 1 : 0,
);
