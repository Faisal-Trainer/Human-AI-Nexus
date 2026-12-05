const fs = require("fs-extra");
const path = require("path");
const os = require("os");
const assert = require("assert");
const Machinist = require("../../agent/core/Machinist");

/**
 * 🧪 TDD Test Case: Machinist core validation + Themed-Forge & Prune.
 *
 * Konsolidasi scanner: `forge --themed` menghasilkan SATU scanner per tema
 * (rak HUB), bukan satu per dokumen → scanner sedikit & tiap scanner fokus satu
 * tema. `prune-scanners` mengarsipkan scanner yatim (sumber hilang / non-themed).
 * Semua uji memakai direktori sementara — HUB & scanner asli tidak tersentuh.
 */

const SEC_DOC =
  "# Security\n\n## \u{1F6E0} Actionable Steps:\n" +
  "- Use prepared statements to block sql injection\n" +
  "- strengthen password hashing with bcrypt\n" +
  "- Rotate encryption keys to limit ciphertext exposure\n";
const API_DOC =
  "# Api\n\n## \u{1F6E0} Actionable Steps:\n" +
  "- Apply rate limiting throttle on public endpoints\n" +
  "- Return pagination metadata for large collections\n";

async function testMachinistBasics() {
  console.log("🧪 Running Machinist.test.js...");
  const machinist = new Machinist(process.cwd());

  if (!machinist) throw new Error("Machinist failed to initialize");
  if (machinist.rootPath !== process.cwd())
    throw new Error("Machinist root path mismatch");

  console.log("✅ Machinist Basics Test Passed!\n");
}

async function testThemedForgeAndPrune() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nxmachinist-"));
  try {
    await fs.outputFile(
      path.join(root, "memory/distilled/security/a.md"),
      SEC_DOC,
    );
    await fs.outputFile(path.join(root, "memory/distilled/api/b.md"), API_DOC);
    const m = new Machinist(root);

    // ── DRY-RUN: tidak menulis file, hanya merencanakan per tema ──
    const dry = await m.autoForgeThemed({ dryRun: true, minRules: 1 });
    assert.strictEqual(dry.themes, 2, "dua rak = dua tema");
    const dryNames = dry.forged.map((f) => f.name).sort();
    assert.deepStrictEqual(
      dryNames,
      ["ApiThemedScanner", "SecurityThemedScanner"],
      "satu scanner per tema",
    );
    const scannersDir = path.join(root, "agent/tools/scanners");
    assert.ok(
      !fs.existsSync(path.join(scannersDir, "security-themed-scanner.js")),
      "dry-run tidak menulis scanner",
    );

    // ── APPLY: satu scanner per tema + tercatat di manifest ──
    const r = await m.autoForgeThemed({ minRules: 1 });
    assert.strictEqual(r.forged.length, 2, "dua scanner ditempa");
    const secFile = path.join(scannersDir, "security-themed-scanner.js");
    const apiFile = path.join(scannersDir, "api-themed-scanner.js");
    assert.ok(fs.existsSync(secFile), "scanner security ada");
    assert.ok(fs.existsSync(apiFile), "scanner api ada");
    const secSrc = await fs.readFile(secFile, "utf8");
    assert.ok(/Source Theme:\s*security/.test(secSrc), "scanner bertema");
    const man = await fs.readJson(path.join(scannersDir, "manifest.json"));
    const entrypoints = man.scanners.map((s) => s.entrypoint).sort();
    assert.deepStrictEqual(
      entrypoints,
      ["api-themed-scanner.js", "security-themed-scanner.js"],
      "manifest berisi kedua scanner bertema",
    );

    // ── IDEMPOTEN: rerun melewati yang sudah ada (tanpa duplikasi) ──
    const r2 = await m.autoForgeThemed({ minRules: 1 });
    assert.strictEqual(r2.forged.length, 0, "rerun tidak menempat ulang");
    assert.strictEqual(r2.already.length, 2, "keduanya terdeteksi sudah ada");

    // ── PRUNE (per-default dry-run): arsipkan yatim + non-themed, NOL write ──
    await fs.outputFile(
      path.join(scannersDir, "ghost-wisdom-scanner.js"),
      "/* Source Wisdom: gone-doc.md */\nmodule.exports={scan:async()=>[]};\n",
    );
    const dryPrune = await m.pruneOrphanScanners({ includeNonThemed: true });
    const ghostStill = fs.existsSync(
      path.join(scannersDir, "ghost-wisdom-scanner.js"),
    );
    assert.ok(ghostStill, "dry-run prune tidak menghapus file");

    // ── PRUNE (apply): ghost (Source Wisdom hilang) → arsip; bertema → aman ──
    const applied = await m.pruneOrphanScanners({ dryRun: false });
    assert.ok(
      applied.orphans.some((o) => o.name === "ghost-wisdom-scanner"),
      "ghost dianggap yatim (doc sumber hilang)",
    );
    assert.ok(
      !applied.orphans.some((o) => o.name === "security-themed-scanner"),
      "scanner bertema TIDAK yatim (rak masih ada)",
    );
    assert.ok(
      applied.archived.includes("ghost-wisdom-scanner.js"),
      "ghost diarsipkan",
    );
    assert.ok(
      !fs.existsSync(path.join(scannersDir, "ghost-wisdom-scanner.js")),
      "ghost tidak lagi di folder scanner",
    );
    assert.ok(
      fs.existsSync(path.join(scannersDir, "archived/ghost-wisdom-scanner.js")),
      "ghost ada di arsip",
    );

    console.log("✅ Machinist Themed-Forge & Prune Test Passed!\n");
  } finally {
    await fs.remove(root);
  }
}

async function testReforgeThemed() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nxreforge-"));
  try {
    await fs.outputFile(
      path.join(root, "memory/distilled/security/a.md"),
      SEC_DOC,
    );
    await fs.outputFile(
      path.join(root, "memory/distilled/security/b.md"),
      "# B\n\n## \u{1F6E0} Actionable Steps:\n- Rotate encryption keys to limit ciphertext exposure\n",
    );
    const scannersDir = path.join(root, "agent/tools/scanners");
    await fs.ensureDir(scannersDir);
    // Dua scanner per-doc SATU rak (akan merger) + satu manual (tak tersentuh).
    const stub = (wis) =>
      `/*\n * x - forged\n * Source Wisdom: ${wis}\n */\nmodule.exports={scan:async()=>[]};\n`;
    await fs.outputFile(
      path.join(scannersDir, "security-wisdom-scanner.js"),
      stub("a.md"),
    );
    await fs.outputFile(
      path.join(scannersDir, "security-b-scanner.js"),
      stub("b.md"),
    );
    await fs.outputFile(
      path.join(scannersDir, "keep-manual.js"),
      "module.exports={scan:async()=>[]};\n",
    );
    const m = new Machinist(root);

    // ── DRY-RUN (default): tidak ada yang berubah ──
    const dry = await m.reforgeThemed({ minRules: 3 }); // dryRun default true
    assert.strictEqual(dry.dryRun, true, "reforge default dry-run");
    assert.strictEqual(dry.existingCount, 3, "tiga scanner existing terhitung");
    assert.ok(
      fs.existsSync(path.join(scannersDir, "security-wisdom-scanner.js")),
      "dry-run tidak menghapus scanner per-doc",
    );
    assert.ok(
      !fs.existsSync(path.join(scannersDir, "security-themed-scanner.js")),
      "dry-run tidak menulis scanner bertema",
    );
    assert.strictEqual(
      dry.afterCount,
      2,
      "proyeksi: 3 → 2 (2 per-doc merger jadi 1)",
    );

    // ── APPLY: merger 2 per-doc → 1 themed, arsipkan, manual tetap ──
    const r = await m.reforgeThemed({ dryRun: false, minRules: 3 });
    assert.strictEqual(r.forged.length, 1, "satu scanner bertema ditulis");
    assert.strictEqual(r.forged[0].name, "SecurityThemedScanner");
    assert.ok(
      fs.existsSync(path.join(scannersDir, "security-themed-scanner.js")),
      "security-themed-scanner.js ada",
    );
    assert.ok(
      !fs.existsSync(path.join(scannersDir, "security-wisdom-scanner.js")),
      "per-doc a diarsipkan",
    );
    assert.ok(
      !fs.existsSync(path.join(scannersDir, "security-b-scanner.js")),
      "per-doc b diarsipkan",
    );
    assert.ok(
      fs.existsSync(
        path.join(scannersDir, "archived/security-wisdom-scanner.js"),
      ),
      "arsip berisi per-doc a",
    );
    assert.ok(
      fs.existsSync(path.join(scannersDir, "keep-manual.js")),
      "scanner manual tak disentuh",
    );
    const after = (await fs.readdirSync(scannersDir)).filter((f) =>
      f.endsWith(".js"),
    );
    assert.strictEqual(after.length, 2, "jumlah scanner TIDAK bertambah (3→2)");
    assert.ok(r.archived.length === 2, "dua per-doc terarsip");

    // ── IDEMPOTEN: rerun tidak menambah (theme sudah ada; per-doc tak ada lagi) ──
    const r2 = await m.reforgeThemed({ dryRun: false, minRules: 3 });
    const after2 = (await fs.readdirSync(scannersDir)).filter((f) =>
      f.endsWith(".js"),
    );
    assert.strictEqual(after2.length, 2, "rerun tetap 2 scanner");
    assert.strictEqual(r2.archived.length, 0, "tidak ada lagi yang diarsipkan");

    console.log("✅ Machinist Re-Forge (per-rak) Test Passed!\n");
  } finally {
    await fs.remove(root);
  }
}

(async () => {
  try {
    await testMachinistBasics();
    await testThemedForgeAndPrune();
    await testReforgeThemed();
    console.log("🎉 All Machinist tests passed.\n");
  } catch (err) {
    console.error("❌ Machinist Test Failed:", err.message);
    process.exit(1);
  }
})();
