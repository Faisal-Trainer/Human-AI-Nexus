/**
 * 🧪 TDD Tests: Prioritas 1 — Isolasi Sandbox & Audit Read-Only
 *
 * Memverifikasi:
 *  1. snapshotInventory + diffInventories mendeteksi perubahan & membuktikan nol mutasi.
 *  2. AuditPhase / NexusEngine.audit(target, { readOnly: true, outputDir }) tidak menulis
 *     ke proyek target (hash inventaris sebelum & sesudah identik), sementara laporan
 *     tetap tertulis ke outputDir terisolasi.
 *  3. resolveIsolatedOutputDir menolak outputDir yang berada di dalam targetPath pada mode readOnly.
 *  4. SandboxProjectSetup.setupProject({ readOnly: true }) tidak mengubah proyek target.
 *  5. SandboxProjectSetup.setupProject write-mode menampilkan daftar path (create/modify/delete)
 *     dan membatalkan penulisan jika konfirmasi ditolak (nol mutasi).
 *  6. SandboxProjectSetup.setupProject dengan isolated/outputDir menulis ke direktori terpisah,
 *     tidak menimpa proyek yang sudah ada di sandboxesDir.
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const {
  snapshotInventory,
  diffInventories,
  resolveIsolatedOutputDir,
  planWriteOperations,
  formatWritePlan,
  confirmWritePlan,
} = require("../../agent/core/sandbox/SandboxIsolation");
const NexusEngine = require("../../agent/core/NexusEngine");
const SandboxProjectSetup = require("./SandboxProjectSetup");

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

async function createSampleProject(dir) {
  await fs.ensureDir(path.join(dir, "app", "Models"));
  await fs.ensureDir(path.join(dir, "routes"));
  await fs.writeFile(path.join(dir, "README.md"), "# Sample App\n", "utf8");
  await fs.writeFile(path.join(dir, "LICENSE"), "MIT\n", "utf8");
  await fs.writeFile(
    path.join(dir, "routes", "web.php"),
    "<?php\n// sample route\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "app", "Models", "User.php"),
    "<?php\nnamespace App\\Models;\nclass User {}\n",
    "utf8",
  );
}

async function main() {
  const tmpBase = await fs.mkdtemp(
    path.join(os.tmpdir(), "nexus-sandbox-isolation-"),
  );

  try {
    console.log("\n🧪 Testing SandboxIsolation & Read-Only Audit...\n");

    // ── 1. snapshotInventory + diffInventories ───────────────────────────────
    const snapDir = path.join(tmpBase, "snap-proj");
    await createSampleProject(snapDir);
    const snapA = await snapshotInventory(snapDir);
    const snapB = await snapshotInventory(snapDir);
    const diffSame = diffInventories(snapA, snapB);
    check("snapshotInventory: fileCount === 4", snapA.fileCount === 4);
    check("diffInventories: identik sebelum mutasi", diffSame.intact === true);

    await fs.writeFile(path.join(snapDir, "README.md"), "# Mutated\n", "utf8");
    const snapC = await snapshotInventory(snapDir);
    const diffChanged = diffInventories(snapA, snapC);
    check(
      "diffInventories: mendeteksi file yang diubah",
      diffChanged.intact === false &&
        diffChanged.modified.includes("README.md"),
    );

    // ── 2. resolveIsolatedOutputDir guard pada readOnly ──────────────────────
    let threwInside = false;
    try {
      resolveIsolatedOutputDir({
        targetPath: snapDir,
        outputDir: path.join(snapDir, "reports"),
        readOnly: true,
      });
    } catch (_) {
      threwInside = true;
    }
    check(
      "resolveIsolatedOutputDir: menolak outputDir di dalam targetPath saat readOnly",
      threwInside,
    );

    const autoOut = resolveIsolatedOutputDir({
      targetPath: snapDir,
      projectName: "demo-app",
      readOnly: true,
    });
    check(
      "resolveIsolatedOutputDir: mengembalikan path temp terisolasi saat readOnly",
      Boolean(autoOut) && !autoOut.startsWith(snapDir),
    );

    // ── 3. AuditPhase / NexusEngine.audit read-only zero-mutation proof ──────
    const auditTarget = path.join(tmpBase, "audit-target");
    const auditOut = path.join(tmpBase, "audit-output");
    await createSampleProject(auditTarget);

    const beforeAuditSnap = await snapshotInventory(auditTarget);
    const engine = new NexusEngine({
      rootPath: auditTarget,
      preloadModel: false,
      readOnly: true,
      outputDir: auditOut,
    });
    const report = await engine.audit(auditTarget, {
      mode: "efficient",
      readOnly: true,
      outputDir: auditOut,
    });
    const afterAuditSnap = await snapshotInventory(auditTarget);
    const auditDiff = diffInventories(beforeAuditSnap, afterAuditSnap);

    check(
      "NexusEngine.audit(readOnly): hash inventaris target sebelum & sesudah IDENTIK (0 mutasi)",
      auditDiff.intact === true &&
        auditDiff.added.length === 0 &&
        auditDiff.modified.length === 0 &&
        auditDiff.removed.length === 0,
    );
    if (!auditDiff.intact) console.error("    auditDiff:", JSON.stringify(auditDiff));
    check(
      "NexusEngine.audit(readOnly): report.readOnly === true & outputDir sesuai",
      report.readOnly === true && report.outputDir === path.resolve(auditOut),
    );
    const outFiles = await fs.readdir(auditOut);
    check(
      "NexusEngine.audit(readOnly): menulis ringkasan audit ke outputDir terisolasi",
      outFiles.some((f) => f.startsWith("audit_SUMMARY_") && f.endsWith(".json")),
    );

    // ── 4. SandboxProjectSetup.setupProject read-only mode ───────────────────
    const sandboxesDir = path.join(tmpBase, "sandboxes");
    const existingProj = path.join(sandboxesDir, "existing-app");
    const setupAuditOut = path.join(tmpBase, "setup-audit-out");
    await createSampleProject(existingProj);

    const beforeSetupAudit = await snapshotInventory(existingProj);
    const setupRO = new SandboxProjectSetup(tmpBase, sandboxesDir, {
      sectionLabel: "TEST-RO",
      mode: "efficient",
      readOnly: true,
      outputDir: setupAuditOut,
    });
    const roRes = await setupRO.setupProject("existing-app", null);
    const afterSetupAudit = await snapshotInventory(existingProj);
    const roDiff = diffInventories(beforeSetupAudit, afterSetupAudit);

    check(
      "SandboxProjectSetup(readOnly): proyek target tidak tersentuh (hash identik)",
      roRes.mode === "read-only" && roDiff.intact === true,
    );
    check(
      "SandboxProjectSetup(readOnly): laporan tertulis di outputDir terisolasi",
      await fs.pathExists(setupAuditOut),
    );

    // ── 5. Write-mode preview & confirmation gate (abort when declined) ──────
    const plan = await planWriteOperations({
      targetPath: existingProj,
      targetExists: true,
    });
    const formatted = formatWritePlan(plan);
    check(
      "planWriteOperations: mencantumkan path delete/modify/create",
      plan.delete.includes(existingProj) &&
        plan.modify.some((p) => p.endsWith(".env")) &&
        plan.create.some((p) => p.endsWith("README.md")) &&
        formatted.includes("AKAN DIHAPUS"),
    );

    let capturedPlan = null;
    const setupAbort = new SandboxProjectSetup(tmpBase, sandboxesDir, {
      sectionLabel: "TEST-ABORT",
      confirmWrite: async (p) => {
        capturedPlan = p;
        return false; // User menolak konfirmasi
      },
    });
    const beforeAbort = await snapshotInventory(existingProj);
    const abortRes = await setupAbort.setupProject("existing-app", null);
    const afterAbort = await snapshotInventory(existingProj);
    const abortDiff = diffInventories(beforeAbort, afterAbort);

    check(
      "SandboxProjectSetup(write declined): dibatalkan & proyek target tetap utuh",
      abortRes.mode === "aborted" &&
        capturedPlan !== null &&
        abortDiff.intact === true,
    );

    // Non-interactive without --yes must also abort safely
    const nonInteractiveConfirm = await confirmWritePlan(plan, {
      autoConfirm: false,
      logger: () => {},
    });
    check(
      "confirmWritePlan: non-interaktif tanpa autoConfirm menolak secara aman",
      nonInteractiveConfirm.confirmed === false,
    );

    // ── 6. Isolated outputDir separation ─────────────────────────────────────
    const isolatedOutBase = path.join(tmpBase, "isolated-runs");
    const setupIso = new SandboxProjectSetup(tmpBase, sandboxesDir, {
      sectionLabel: "TEST-ISO",
      isolated: true,
      outputDir: isolatedOutBase,
      confirmWrite: async (p) => {
        // Pastikan targetPath di plan mengarah ke isolatedOutBase, bukan sandboxesDir
        return p.targetPath.startsWith(path.resolve(isolatedOutBase));
      },
    });
    // Uji bahwa confirmWrite menerima targetPath terisolasi & tidak menyentuh existingProj
    let isoPlanTarget = null;
    const setupIsoCheck = new SandboxProjectSetup(tmpBase, sandboxesDir, {
      sectionLabel: "TEST-ISO",
      isolated: true,
      outputDir: isolatedOutBase,
      confirmWrite: async (p) => {
        isoPlanTarget = p.targetPath;
        return false;
      },
    });
    await setupIsoCheck.setupProject("existing-app", null);
    check(
      "SandboxProjectSetup(isolated + outputDir): targetPath diarahkan ke direktori eksplisit terpisah",
      Boolean(isoPlanTarget) &&
        isoPlanTarget === path.join(path.resolve(isolatedOutBase), "existing-app") &&
        isoPlanTarget !== existingProj,
    );
    void setupIso;
  } finally {
    await fs.remove(tmpBase).catch(() => {});
  }

  console.log(
    `\n📊 SandboxIsolation.test.js: ${failures === 0 ? "ALL PASSED" : `${failures} FAILED`}`,
  );
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ Fatal error in SandboxIsolation.test.js:", err);
  process.exit(1);
});
