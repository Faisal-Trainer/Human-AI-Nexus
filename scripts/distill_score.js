#!/usr/bin/env node
// scripts/distill_score.js
// 📊 Harness pengukuran efektivitas `nexus distill`.
// Usage:
//   node scripts/distill_score.js           → ukur kondisi HUB saat ini
//   node scripts/distill_score.js --run     → jalankan seluruh pipeline Distiller dulu, lalu ukur
// Exit code 0 = semua gate lolos, 1 = ada gate yang gagal (untuk loop perbaikan).

const fs = require("fs-extra");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DISTILLED = path.join(ROOT, "memory", "distilled");
const MEMORY = path.join(ROOT, "memory");

const GEN_ARTIFACTS = new Set([
  "index.md",
  "nexus_hub_index.md",
  "nexus_neural_map.md",
  "index_neural_map.md",
  "nexus_semantic_index.json",
]);

const VALID_RACKS = new Set([
  "core",
  "laravel",
  "frontend",
  "api",
  "database",
  "security",
  "tdd",
  "devops",
  "performance",
  "planning",
  "audit",
  "academics",
  "ui-ux",
  "vcs",
  "other",
  "short_term",
]);

async function main(runPipeline) {
  if (runPipeline) {
    console.log("🚀 Running full Distiller pipeline before scoring...\n");
    const Distiller = require("../agent/core/Distiller");
    const distiller = new Distiller(DISTILLED);
    const t0 = Date.now();
    await distiller.run();
    console.log(
      `\n⏱️ Pipeline finished in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`,
    );
  }

  const fg = require("fast-glob");
  const files = fg.sync("**/*.{md,MD}", {
    cwd: DISTILLED.replace(/\\/g, "/"),
    onlyFiles: true,
  });

  let tagged = 0;
  let withMdLink = 0;
  let ghostLinks = 0;
  let totalLinks = 0;
  let selfLinks = 0;
  let rootLooseFiles = 0;
  let invalidRackFiles = 0;
  let relatedBlocks = 0;
  const selfLinkExamples = [];

  // C2 — dua gerbang baru hasil audit manual HUB:
  //   (a) 1 nama dokumen tidak boleh duduk di >1 rak (duplikat lintas-rak),
  //   (b) tidak boleh ada ekor link bertumpuk warisan linker lama
  //       ("](..)/NEXUS_X.md)") — penanda korupsi target-link.
  const nameToRacks = new Map();
  let stackTails = 0;
  const STACK_RE = new RegExp(
    "(\\[[^\\]\\n]*\\]\\([^()\\n]*?\\.(?:md|MD)\\))((?:/[^()\\n\\s\\]]{2,}\\.)+(?:md|MD)\\))",
    "g",
  );

  for (const f of files) {
    const full = path.join(DISTILLED, f);
    const content = await fs.readFile(full, "utf8");
    const dir = path.dirname(f);

    if (dir === ".") rootLooseFiles++;
    else if (!VALID_RACKS.has(dir.split("/")[0])) invalidRackFiles++;

    if (dir !== ".") {
      const base = path
        .basename(f)
        .replace(/\.(md|MD)$/, "")
        .toLowerCase();
      const rack = dir.split("/")[0];
      if (!nameToRacks.has(base)) nameToRacks.set(base, new Set());
      nameToRacks.get(base).add(rack);
    }
    let stm;
    STACK_RE.lastIndex = 0;
    while ((stm = STACK_RE.exec(content)) !== null) stackTails++;

    if (/METADATA \(NEXUS SEMANTIC TAGS\)/.test(content)) tagged++;
    if (content.includes("<!-- NEXUS_RELATED_START -->")) relatedBlocks++;

    const linkRe = /\[[^\]]*\]\(([^)]+?\.md)\)/gi;
    let m;
    let hasLink = false;
    while ((m = linkRe.exec(content)) !== null) {
      hasLink = true;
      totalLinks++;
      const target = path.normalize(path.join(path.dirname(full), m[1]));
      // Self-link sejati = target resolve ke file yang SAMA (path penuh, case-insensitive).
      // File beda-rack yang kebetulan senama BUKAN self-link.
      if (target.toLowerCase() === path.normalize(full).toLowerCase()) {
        selfLinks++;
        if (selfLinkExamples.length < 6)
          selfLinkExamples.push(`${f} → ${m[1]}`);
      } else if (!(await fs.pathExists(target))) ghostLinks++;
    }
    if (hasLink) withMdLink++;
  }

  const total = files.length;
  const pct = (n) => (total ? (100 * n) / total : 0);
  const dupNames = [...nameToRacks.values()].filter((s) => s.size > 1).length;

  // --- Graph edges (GraphEngine dengan dukungan md-link) ---
  const GraphEngine = require("../agent/core/GraphEngine");
  const graph = new GraphEngine();
  const entries = files.map((f) => ({
    file: path.join("distilled", f),
    fullPath: path.join(DISTILLED, f),
    source: "local",
  }));
  await graph.buildGraph(entries);
  const gStats = graph.getStats();

  // --- Neural map freshness + ghost nodes ---
  const mapPath = path.join(MEMORY, "INDEX_NEURAL_MAP.md");
  let mapFresh = false,
    mapNodes = 0,
    mapConns = 0;
  if (await fs.pathExists(mapPath)) {
    const mapContent = await fs.readFile(mapPath, "utf8");
    const st = await fs.stat(mapPath);
    let newestMtime = 0;
    for (const f of files) {
      const s = await fs.stat(path.join(DISTILLED, f));
      if (s.mtimeMs > newestMtime) newestMtime = s.mtimeMs;
    }
    mapFresh = st.mtimeMs >= newestMtime - 5000;
    const statsM = mapContent.match(/(\d+) Nodes \| (\d+) Connections/);
    if (statsM) {
      mapNodes = +statsM[1];
      mapConns = +statsM[2];
    }
  }

  // --- Semantic index pollution (artefak generated ikut di-index) ---
  const SemanticEngine = require("../agent/core/SemanticEngine");
  const sem = new SemanticEngine(MEMORY);
  sem.forceTfIdf = true;
  const scanned = sem.scanAllKnowledgeFiles();
  const polluted = scanned.filter((e) =>
    GEN_ARTIFACTS.has(path.basename(e.file).toLowerCase()),
  );

  // --- link_cache (engine menulis di memory/short_term/cache karena memoryPath=root memory) ---
  const cacheOk =
    (await fs.pathExists(
      path.join(MEMORY, "short_term", "cache", "link_cache.json"),
    )) ||
    (await fs.pathExists(
      path.join(DISTILLED, "short_term", "cache", "link_cache.json"),
    ));

  // ============================== REPORT ==============================
  console.log("════════════════════════════════════════════════");
  console.log("📊 NEXUS DISTILL EFFECTIVENESS SCORE");
  console.log("════════════════════════════════════════════════");
  const rows = [
    ["Total file HUB", total, ""],
    [
      "Tagging coverage",
      `${pct(tagged).toFixed(1)}% (${tagged}/${total})`,
      "gate ≥ 95%",
    ],
    [
      "File punya link .md",
      `${pct(withMdLink).toFixed(1)}% (${withMdLink}/${total})`,
      "gate ≥ 80%",
    ],
    ["Blok Related Knowledge", relatedBlocks, "idempoten"],
    ["Self-links", selfLinks, "gate = 0"],
    [
      "Ghost links (target hilang)",
      totalLinks
        ? `${((100 * ghostLinks) / totalLinks).toFixed(1)}% (${ghostLinks}/${totalLinks})`
        : "0",
      "gate ≤ 5%",
    ],
    ["File di luar rack valid", invalidRackFiles + rootLooseFiles, "gate = 0"],
    ["Nama duplikat lintas-rak", dupNames, "gate = 0"],
    ["Ekor link bertumpuk", stackTails, "gate = 0"],
    ["GraphEngine edges", gStats.totalEdges, "gate > 100"],
    [
      "Neural map",
      mapFresh
        ? `FRESH (${mapNodes}N/${mapConns}C)`
        : `STALE (${mapNodes}N/${mapConns}C)`,
      "gate fresh",
    ],
    ["Search-index pollution", polluted.length, "gate = 0"],
    ["link_cache.json", cacheOk ? "ADA" : "HILANG", "gate ada"],
  ];
  for (const [k, v, g] of rows) {
    console.log(`  ${k.padEnd(34)} ${String(v).padEnd(22)} ${g}`);
  }

  const gates = [
    ["Tagging ≥95%", pct(tagged) >= 95],
    ["Link coverage ≥80%", pct(withMdLink) >= 80],
    ["Self-links = 0", selfLinks === 0],
    ["Ghost links ≤5%", totalLinks === 0 || ghostLinks / totalLinks <= 0.05],
    ["Rack hygiene = 0", invalidRackFiles + rootLooseFiles === 0],
    ["No cross-rack duplicate names", dupNames === 0],
    ["No stacked link tails", stackTails === 0],
    ["Graph edges > 100", gStats.totalEdges > 100],
    ["Neural map fresh", mapFresh],
    ["No index pollution", polluted.length === 0],
    ["link_cache ada", cacheOk],
  ];

  console.log("\n──────── GATES ────────");
  let failed = 0;
  for (const [name, ok] of gates) {
    console.log(`  ${ok ? "✅" : "❌"} ${name}`);
    if (!ok) failed++;
  }
  const score = Math.round((100 * (gates.length - failed)) / gates.length);
  console.log(
    `\n🏆 SCORE: ${score}/100 — ${failed === 0 ? "SEMPURNA ✅" : `${failed} gate gagal`}`,
  );
  if (polluted.length) {
    console.log("   Polluted entries:", polluted.map((p) => p.file).join(", "));
  }
  if (selfLinkExamples.length) {
    console.log("   Self-link locations:");
    selfLinkExamples.forEach((s) => console.log("     • " + s));
  }
  process.exit(failed === 0 ? 0 : 1);
}

main(process.argv.includes("--run")).catch((e) => {
  console.error("❌ Harness error:", e);
  process.exit(2);
});
