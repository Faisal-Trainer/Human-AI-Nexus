// tests/TDD/setup_dynamic_section.js
// 🔇 Matikan log spam promosi dotenv/dotenvx agar terminal bersih
process.env.DOTENV_CONFIG_QUIET = "true";
process.env.DOTENVX_QUIET = "true";
process.env.DOTENV_QUIET = "true";

// NEXUS DYNAMIC SANDBOX PIPELINE
// Menangani SEMUA section (1-10) secara dinamis dari 100-projects-data.js.
// v3.0: Menggunakan SandboxProjectSetup shared module + Laravel murni dari composer
// v3.7: Satu jalur untuk Section 1-10 — menggantikan phase1_testing.js,
//       setup_section2.js, setup_section3.js (sudah dihapus). Fitur --project
//       dan --post-audit diport dari phase1_testing.js agar tidak ada yang hilang.
// Entri project boleh string (tags section) atau {name, tags} (override per project).
//
// Penggunaan:
//   bun tests/TDD/setup_dynamic_section.js 3
//   bun tests/TDD/setup_dynamic_section.js 1 --project url-shortener-app
//   bun tests/TDD/setup_dynamic_section.js 3 --post-audit --regenerate

const fs = require("fs-extra");
const path = require("path");
const NexusEngine = require("../../agent/core/NexusEngine");
const EvolutionPiper = require("../../agent/core/EvolutionPiper");
const SandboxProjectSetup = require("./SandboxProjectSetup");
const ResourceMonitor = require("../../agent/core/ResourceMonitor");

const SANDBOXES_DIR = path.join(__dirname, "..", "sandboxes");
const ROOT_PATH = path.join(__dirname, "..", "..");

const projectsData = require("./100-projects-data.js");

// Argumen posisi = nomor section (argumen pertama yang bukan flag).
const rawArgs = process.argv.slice(2);
const sectionArg = rawArgs.find((a) => !a.startsWith("--"));
const pIdx = rawArgs.indexOf("--project");
const onlyName = pIdx >= 0 ? rawArgs[pIdx + 1] : null;
const runPostAudit = rawArgs.includes("--post-audit");
const runPreheal = rawArgs.includes("--preheal");
const runReadOnly = rawArgs.includes("--read-only");

if (!sectionArg || !projectsData[sectionArg]) {
  console.error(
    `\u274c Harap berikan argumen section yang valid (1-${Object.keys(projectsData).length}).`,
  );
  process.exit(1);
}

const sectionConfig = projectsData[sectionArg];

// Normalisasi entri: string -> {name, tags: tags section}; objek -> pakai
// tags-nya bila ada, sisanya jatuh ke tags section.
const sectionProjects = (sectionConfig.projects || []).map((p) =>
  typeof p === "string"
    ? { name: p, tags: sectionConfig.tags }
    : { name: p.name, tags: p.tags || sectionConfig.tags },
);

async function runSection() {
  // Filter single-project (--project <nama>) bila diberikan.
  const projects = onlyName
    ? sectionProjects.filter((p) => p.name === onlyName)
    : sectionProjects;
  if (onlyName && projects.length === 0) {
    console.error(
      `\u274c Project '${onlyName}' tidak ada di Section ${sectionArg}. Opsi: ${sectionProjects
        .map((p) => p.name)
        .join(", ")}`,
    );
    process.exit(1);
  }

  console.log("\n╔══════════════════════════════════════════════════════╗");
  console.log(`║  🚀 NEXUS — ${sectionConfig.title} `);
  console.log(
    `║  ${projects.length} Projects | Fresh Laravel | Autonomous Pipeline`,
  );
  console.log("╚══════════════════════════════════════════════════════╝\n");
  if (onlyName)
    console.log(`\x1b[33m🎯 MODE SINGLE-PROJECT: hanya '${onlyName}'\x1b[0m\n`);

  const setup = new SandboxProjectSetup(ROOT_PATH, SANDBOXES_DIR, {
    sectionLabel: `SECTION ${sectionArg}`,
    mode: sectionConfig.mode,
  });

  // Pastikan template Laravel murni sudah ada (tidak diperlukan pada mode read-only)
  if (!runReadOnly) {
    const templateReady = await setup.ensureTemplate();
    if (!templateReady) {
      console.error(
        "❌ Template Laravel murni tidak tersedia. Tidak bisa melanjutkan.",
      );
      process.exit(1);
    }
  }

  const piper = new EvolutionPiper(ROOT_PATH);
  const resourceMonitor = new ResourceMonitor(); // FIX #7 — Active stress monitoring
  const total = projects.length;
  let success = 0,
    failed = 0;
  const startTime = Date.now();

  for (let i = 0; i < total; i++) {
    const project = projects[i];
    const projectName = project.name;
    const elapsed = Math.round((Date.now() - startTime) / 1000);
    const eta = i > 0 ? Math.round((elapsed / i) * (total - i)) : "?";
    const pct = Math.round(((i + 1) / total) * 100);
    const bar =
      "█".repeat(Math.floor(pct / 5)) + "░".repeat(20 - Math.floor(pct / 5));

    // FIX #7 — Resource stress check sebelum setiap project
    let stressDelay = 0;
    try {
      const stress = await resourceMonitor.checkStress();
      if (stress.recommendation === "PAUSE") {
        console.log(
          `\n⛔ [PAUSE] RAM=${stress.metrics.mem_usage_pct}% CPU=${stress.metrics.cpu_usage_pct}% — Menunggu 30 detik...`,
        );
        await new Promise((r) => setTimeout(r, 30000));
      } else if (stress.recommendation === "THROTTLE") {
        stressDelay = 10; // Extra cooldown
        console.log(
          `\n⚠️  [THROTTLE] RAM=${stress.metrics.mem_usage_pct}% CPU=${stress.metrics.cpu_usage_pct}% — Extra cooldown ${stressDelay}s`,
        );
      }
    } catch (_) {
      /* Non-fatal: continue if monitoring fails */
    }

    console.log(
      `\n\x1b[35m[${bar}] ${pct}% | ✅ ${success} ❌ ${failed} | Project ${i + 1}/${total}: ${projectName} | ETA: ${eta}s\x1b[0m`,
    );

    try {
      if (runPreheal) {
        const targetPath = path.join(SANDBOXES_DIR, projectName);
        if (await fs.pathExists(targetPath)) {
          const engine = new NexusEngine({ rootPath: targetPath, preloadModel: false });
          const fixes = await engine.executionPhase._deterministicPreHeal(targetPath);
          console.log(`   🛡️ [Pre-Heal] ${projectName}: ${fixes} perbaikan diterapkan.`);
          success++;
        } else {
          console.log(`   ⏭️ [Pre-Heal] ${projectName}: direktori sandbox belum ada, dilewati.`);
        }
      } else {
        await setup.setupProject(project, piper, {
          mode: sectionConfig.mode,
          sectionDescription: sectionConfig.title,
        });
        success++;
      }
    } catch (err) {
      console.error(
        `\n\x1b[31m❌ GAGAL [${projectName}]: ${err.message}\x1b[0m`,
      );
      failed++;
      // Log to error file
      const logFile = path.join(ROOT_PATH, "logs", "sandbox-errors.log");
      await fs.ensureDir(path.dirname(logFile));
      await fs.appendFile(
        logFile,
        `[${new Date().toISOString()}] [Section ${sectionArg}] [${projectName}] ${err.message}\n`,
      );
    }

    // FIX #7 — Extra stress delay jika THROTTLE
    if (stressDelay > 0) {
      await new Promise((r) => setTimeout(r, stressDelay * 1000));
    }
  }

  const totalElapsed = Math.round((Date.now() - startTime) / 1000);
  console.log(`\n${"=".repeat(56)}`);
  console.log(
    `📊 SECTION ${sectionArg} SELESAI: ${success} berhasil, ${failed} gagal`,
  );
  console.log(`⏱  Total waktu: ${totalElapsed}s`);
  console.log(`${"=".repeat(56)}\n`);

  // ── POST-GENERATION AUDIT EXTREME (diport dari phase1_testing.js, opt-in)
  if (runPostAudit && success > 0) {
    console.log(
      `\n🔍 Memulai POST-GENERATION AUDIT EXTREME untuk ${success} Web App...\n`,
    );
    for (const project of projects) {
      const targetPath = path.join(SANDBOXES_DIR, project.name);
      if (!(await fs.pathExists(targetPath))) continue;
      try {
        console.log(
          `   🕵️‍♂️ Mengaudit [${project.name}] dengan 6 Spesialis AI...`,
        );
        const auditEngine = new NexusEngine({ rootPath: targetPath });
        await auditEngine.audit(targetPath, { mode: "learning" });
        console.log(
          `      ✅ Laporan audit ekstensif tersimpan di dalam folder nexus/docs/memory/raw/`,
        );
      } catch (e) {
        console.log(`      ⚠️ Gagal mengaudit ${project.name}: ${e.message}`);
      }
    }
  } else {
    console.log(
      `\n⚡ Skipping POST-GENERATION AUDIT to optimize execution time (run with --post-audit to enable).\n`,
    );
  }

  if (failed > 0) process.exit(1);
  process.exit(0);
}

runSection().catch((err) => {
  console.error(`❌ Fatal error di setup_dynamic_section.js:`, err);
  process.exit(1);
});
