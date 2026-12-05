/**
 * 🧪 TDD: GuardForgeDatasetExtractor + wiring target guard-forge (FIX#41)
 *
 * Offline penuh: tmp dir, tidak menyentuh memory/datasets maupun logs nyata.
 * Regresi sumber (grep) untuk wiring ModelTrainer/main.js agar aditif.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const GFE = require("../../agent/tools/GuardForgeDatasetExtractor");

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failures++;
    console.error(`  ❌ ${name}${extra ? " -> " + extra : ""}`);
  }
}

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "nexus-forge-"));
}
function writeJsonl(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

async function main() {
  console.log("🚀 FIX#41 — GuardForgeDatasetExtractor...");
  const dir = mkTmp();
  const dsDir = path.join(dir, "memory", "datasets");
  const telDir = path.join(dir, "logs", "guard-telemetry");

  // sumber 1: guard-fixes.jsonl (promosi Aliran 2 — diuji terpisah)
  writeJsonl(path.join(dsDir, "guard-fixes.jsonl"), [
    {
      instruction: "I1",
      input: "bad1",
      output: "good1",
      source: "guard-fix",
      guard: "g-a",
      key: "k1",
    },
    {
      instruction: "I1",
      input: "bad1",
      output: "good1",
      source: "guard-fix",
      guard: "g-a",
      key: "k1",
    }, // duplikat -> harus dedup
  ]);
  // sumber 2: proposals.jsonl campuran outcome
  const cand = {
    id: "x-rule-hfp1",
    detect_regex: "foo\\\\d+",
    positive_samples: ["foo42"],
    negative_samples: ["bar"],
    description: "demo",
  };
  writeJsonl(path.join(telDir, "proposals.jsonl"), [
    {
      kind: "propose",
      outcome: "accepted",
      candidate: cand,
      clusterGuard: "g-a",
      pipeline: "p",
      clusterFingerprint: "fp1",
      promptDigest: "pd1",
      recurrence: 3,
    },
    {
      kind: "propose",
      outcome: "needs-review",
      candidate: { ...cand, id: "y-rule" },
      clusterFingerprint: "fp2",
    },
    {
      kind: "propose",
      outcome: "rejected",
      candidate: cand,
      clusterFingerprint: "fp3",
    },
    { kind: "propose", outcome: "skipped", clusterFingerprint: "fp4" },
    { kind: "adopt", applied: false },
  ]);

  const gfe = new GFE(dir);
  const r1 = await gfe.extract();
  check(
    "komposisi: 1 guard-fix (dedup) + 2 proposal lolos (accepted+needs-review)",
    r1.records === 3 && r1.fromGuardFixes === 1 && r1.fromProposals === 2,
    JSON.stringify(r1),
  );
  const rows = fs
    .readFileSync(r1.datasetPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  check(
    "format Alpaca: semua record punya instruction/input/output",
    rows.every(
      (r) =>
        typeof r.instruction === "string" &&
        typeof r.input === "string" &&
        typeof r.output === "string",
    ),
  );
  check(
    "rejected/skipped/adopt TIDAK menjadi completion",
    !rows.some(
      (r) => /fp3|fp4/.test(String(r.input)) || r.outcome === "rejected",
    ),
  );
  check(
    "completion descriptor = JSON valid dengan detect_regex ter-compile",
    rows
      .filter((r) => r.source === "harness-proposal")
      .every((r) => {
        try {
          const d = JSON.parse(r.output);
          new RegExp(d.detect_regex, d.detect_flags || "m");
          return !!d.id;
        } catch {
          return false;
        }
      }),
  );

  const r2 = await gfe.extract();
  check(
    "idempoten: extract ulang -> jumlah sama (tulisan ulang dari nol)",
    r2.records === r1.records,
  );

  // fail-soft: repo kosong sama sekali
  const empty = mkTmp();
  const r3 = await new GFE(empty).extract();
  check(
    "fail-soft: tanpa sumber -> 0 record, file tetap terbentuk",
    r3.records === 0 && fs.existsSync(r3.datasetPath),
  );

  // refreshGuardFixes menjalankan GuardPairsExtractor lebih dulu (integrasi)
  const dir4 = mkTmp();
  writeJsonl(path.join(dir4, "logs", "guard-telemetry", "pairs.jsonl"), [
    {
      ts: "t",
      project: "p",
      pipeline: "pp",
      guard: "gg",
      before: "X",
      after: "Y",
    },
  ]);
  const r4 = await new GFE(dir4).extract({ refreshGuardFixes: true });
  check(
    "refreshGuardFixes: pairs -> guard-fixes -> komposisi 1 record",
    r4.records === 1 && r4.fromGuardFixes === 1 && r4.refreshedFrom === 1,
    JSON.stringify(r4),
  );

  // ── Regresi wiring (sumber, aditif) ────────────────────────────────────
  console.log("\n🚀 FIX#41 — wiring train --target guard-forge...");
  const mt = fs.readFileSync(
    path.join(__dirname, "../../agent/core/ModelTrainer.js"),
    "utf8",
  );
  check(
    "ModelTrainer mengenal options.target",
    /const target = options\.target \|\| null;/.test(mt),
  );
  check(
    "ModelTrainer punya extractGuardForgeDataset + cabang dataset",
    /async extractGuardForgeDataset\(\)/.test(mt) &&
      /target === "guard-forge"\s*\?\s*await this\.extractGuardForgeDataset\(\)/.test(
        mt,
      ),
  );
  check(
    "default output & adapter tag guard-forge tanpa sentuh jalur lama",
    /nexus-guard-forge\.gguf/.test(mt) &&
      /nexus-guard-forge-lora/.test(mt) &&
      /nexus-1-coder\.gguf/.test(mt),
  );
  const mj = fs.readFileSync(
    path.join(__dirname, "../../agent/main.js"),
    "utf8",
  );
  check(
    "main.js mem-parse --target utk train",
    /args\.includes\("--target"\)/.test(mj),
  );
  check(
    "main.js punya case guard-forge-dataset",
    /case "guard-forge-dataset"/.test(mj),
  );
  const cli = fs.readFileSync(path.join(__dirname, "../../cli.js"), "utf8");
  check(
    "cli.js mendaftarkan guard-forge-dataset",
    cli.includes('"guard-forge-dataset"'),
  );

  if (failures > 0) {
    console.error(`\n❌ GuardForgeDataset fixtures: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\n✅ GuardForgeDataset fixtures: all checks passed");
}

main().catch((e) => {
  console.error(`\n❌ crash: ${e && e.stack}`);
  process.exit(1);
});
