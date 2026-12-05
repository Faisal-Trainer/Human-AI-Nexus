/**
 * 🧪 TDD: ScannerDatasetExtractor wiring ke KnowledgePhase (Aliran 1 flywheel).
 *
 * Kontrak (OFFLINE, tmp dir — tak menyentuh memory/ nyata):
 *   1. extract(scanner) menggabungkan resolved-gap bucket → sampel ber-key stabil.
 *   2. extractAll() menghasilkan entri per scanner roster.
 *   3. idempoten: extract ulang → jumlah baris sama (dedup per key).
 *   4. KnowledgePhase HARUS memanggil extractAll() (auto tiap regen), fail-soft.
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const ScannerDatasetExtractor = require("../../agent/tools/ScannerDatasetExtractor");
const { SCANNER_RESOLVED_REL, SCANNER_IDS } = ScannerDatasetExtractor;

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("  ✅ " + name);
  else {
    failures++;
    console.log("  ❌ " + name + (extra ? " :: " + extra : ""));
  }
}

(async () => {
  console.log("🚀 ScannerDatasetExtractor — extract() resolved-gap (tmp)...");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-sde-"));
  const sid = "seo-analyzer";
  const resolvedRel = SCANNER_RESOLVED_REL[sid];
  const resolvedFile = path.join(root, resolvedRel);
  await fs.ensureDir(path.dirname(resolvedFile));
  const rows = [
    {
      topic: "title",
      kind: "missing-meta",
      project: "p1",
      resolvedBy: "R1",
      at: "t1",
    },
    {
      topic: "title",
      kind: "missing-meta",
      project: "p1",
      resolvedBy: "R1",
      at: "t1",
    }, // duplikat
    {
      topic: "alt",
      kind: "thin-content",
      project: "p1",
      resolvedBy: "R2",
      at: "t2",
    },
    { noTopic: true }, // ditolak
  ];
  await fs.writeFile(
    resolvedFile,
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );

  const ex = new ScannerDatasetExtractor(root);
  const r1 = await ex.extract(sid);
  check(
    "resolved-gap dedup -> 2 record unik",
    r1.records === 2,
    JSON.stringify(r1),
  );
  check("bySource resolved-gap = 2", r1.bySource["resolved-gap"] === 2);
  check(
    "dataset path scanner-<id>.jsonl",
    await fs.pathExists(ex.datasetPath(sid)),
  );

  // idempoten
  const before = await fs.readFile(ex.datasetPath(sid), "utf8");
  const r2 = await ex.extract(sid);
  const after = await fs.readFile(ex.datasetPath(sid), "utf8");
  check(
    "extract() idempoten (run ke-2 sama)",
    r2.records === r1.records && before === after,
  );

  console.log("\n🚀 ScannerDatasetExtractor — extractAll() roster...");
  const all = await ex.extractAll();
  check(
    "extractAll punya semua scanner roster",
    SCANNER_IDS.every((id) => all[id]),
    JSON.stringify(Object.keys(all)),
  );
  check(
    "hanya seo-analyzer terisi (2), lainnya 0",
    all[sid].records === 2 && all["ux-engineer"].records === 0,
  );

  // fail-silent: root tanpa sumber
  const empty = await new ScannerDatasetExtractor(
    path.join(root, "tidak-ada"),
  ).extract(sid);
  check("tanpa sumber -> 0 record, tanpa crash", empty.records === 0);

  fs.removeSync(root);

  console.log(
    "\n🚀 KnowledgePhase — call-site extractAll (auto tiap regen)...",
  );
  const kp = await fs.readFile(
    path.join(
      __dirname,
      "..",
      "..",
      "agent",
      "core",
      "phases",
      "KnowledgePhase.js",
    ),
    "utf8",
  );
  check(
    "KnowledgePhase require ScannerDatasetExtractor",
    kp.includes("ScannerDatasetExtractor"),
  );
  check("KnowledgePhase memanggil extractAll()", kp.includes("extractAll()"));
  check(
    "dibungkus try/catch fail-soft",
    /extractAll\(\)[\s\S]{0,600}catch\s*\(e\)/.test(kp),
  );

  // REGRESI anchor: extractor WAJIB no-arg (pakai REPO_ROOT module, sama
  // dengan tempat GuardRunner menulis pairs.jsonl). Meneruskan
  // this.engine.rootPath = salah — saat regen rootPath = sandbox sehingga
  // dataset mengalir ke folder sementara & flywheel repo tak pernah tumbuh.
  check(
    "GuardPairsExtractor dikonstruksi no-arg (anchor repo, bukan sandbox)",
    /new GuardPairsExtractor\(\s*\)/.test(kp) &&
      !/new GuardPairsExtractor\(this\.engine\.rootPath\)/.test(kp),
  );
  check(
    "ScannerDatasetExtractor dikonstruksi no-arg (anchor repo, bukan sandbox)",
    /new ScannerDatasetExtractor\(\s*\)/.test(kp) &&
      !/new ScannerDatasetExtractor\(this\.engine\.rootPath\)/.test(kp),
  );

  if (failures > 0) {
    console.error(`\n❌ ScannerDatasetWire: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\n✅ ScannerDatasetWire: all checks passed");
})().catch((e) => {
  console.error("FATAL:", e.message);
  process.exit(1);
});
