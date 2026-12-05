/**
 * 🧪 TDD: GuardPairsExtractor — jembatan pairs.jsonl → memory/datasets/guard-fixes.jsonl.
 *
 * Kontrak (semua OFFLINE, tmp dir, tak menyentuh logs/ atau memory/ nyata):
 *   1. baris {guard,before,after} valid → sampel Alpaca ber-`source=guard-fix` + key stabil.
 *   2. before/after kosong atau identik → dilewati (bukan perbaikan nyata).
 *   3. dedup stabil: pasangan sama → satu baris (idempoten walau extract() dipanggil ulang).
 *   4. file pairs belum ada → dataset kosong, tanpa crash (fail-silent).
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const GuardPairsExtractor = require("../../agent/tools/GuardPairsExtractor");
const { pairToSample } = GuardPairsExtractor;

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("  ✅ " + name);
  else {
    failures++;
    console.log("  ❌ " + name + (extra ? " :: " + extra : ""));
  }
}

(async () => {
  console.log("🚀 GuardPairsExtractor — pairToSample (pure)...");
  const good = pairToSample({
    guard: "livewire-route-heal",
    pipeline: "route-generation",
    project: "url-shortener-app",
    ts: "2026-11-02T00:00:00.000Z",
    before: "Route::get('/x', 'App\\Http\\Livewire\\X');",
    after: "Route::get('/x', 'App\\Livewire\\X');",
  });
  check(
    "sampel valid punya source=guard-fix",
    good && good.source === "guard-fix",
  );
  check(
    "key stabil berprefiks gf|<guard>|",
    good && good.key.startsWith("gf|livewire-route-heal|"),
  );
  check(
    "input/output terisi before/after",
    good &&
      good.input.includes("Http\\Livewire") &&
      good.output.includes("App\\Livewire\\X"),
  );
  check("task_type write_code", good && good.task_type === "write_code");
  // deterministik: panggil dua kali → key sama
  const again = pairToSample({
    guard: "livewire-route-heal",
    pipeline: "route-generation",
    project: "url-shortener-app",
    before: "Route::get('/x', 'App\\Http\\Livewire\\X');",
    after: "Route::get('/x', 'App\\Livewire\\X');",
  });
  check("key deterministik (before/after sama)", good.key === again.key);
  // ditolak: before==after, kosong
  check(
    "before==after -> null",
    pairToSample({ guard: "g", before: "A", after: "A" }) === null,
  );
  check(
    "before kosong -> null",
    pairToSample({ guard: "g", before: "", after: "B" }) === null,
  );

  console.log("\n🚀 GuardPairsExtractor — extract() (tmp dir, idempoten)...");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-gpe-"));
  const pairsDir = path.join(root, "logs", "guard-telemetry");
  await fs.ensureDir(pairsDir);
  const rows = [
    {
      guard: "a",
      pipeline: "p",
      project: "x",
      before: "OLD",
      after: "NEW",
      ts: "t1",
    },
    {
      guard: "a",
      pipeline: "p",
      project: "x",
      before: "OLD",
      after: "NEW",
      ts: "t2",
    }, // duplikat
    {
      guard: "b",
      pipeline: "p",
      project: "x",
      before: "X1",
      after: "X2",
      ts: "t3",
    },
    {
      guard: "c",
      pipeline: "p",
      project: "x",
      before: "same",
      after: "same",
      ts: "t4",
    }, // ditolak
  ];
  await fs.writeFile(
    pairsDir + "/pairs.jsonl",
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );

  const ex = new GuardPairsExtractor(root);
  const r1 = await ex.extract();
  check(
    "extract: 3 scanned valid -> 2 unik (dedup)",
    r1.records === 2,
    JSON.stringify(r1),
  );
  const file = ex.datasetPath();
  check(
    "dataset ditulis di memory/datasets/guard-fixes.jsonl",
    await fs.pathExists(file),
  );
  const lines = (await fs.readFile(file, "utf8")).trim().split("\n");
  check("jumlah baris file == records", lines.length === r1.records);

  // idempoten: extract ulang → jumlah sama
  const r2 = await ex.extract();
  check("extract() idempoten (run ke-2 sama)", r2.records === r1.records);

  // fail-silent: root tanpa pairs.jsonl
  const empty = await new GuardPairsExtractor(
    path.join(root, "tidak-ada"),
  ).extract();
  check("tanpa pairs.jsonl -> 0 record, tanpa crash", empty.records === 0);

  fs.removeSync(root);

  if (failures > 0) {
    console.error(`\n❌ GuardPairsExtractor: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\n✅ GuardPairsExtractor: all checks passed");
})();
