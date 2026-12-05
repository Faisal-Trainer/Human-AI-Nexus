// tests/TDD/sandbox-master-runner.js
// 🔇 Matikan log spam promosi dotenv/dotenvx agar terminal bersih
process.env.DOTENV_CONFIG_QUIET = "true";
process.env.DOTENVX_QUIET = "true";
process.env.DOTENV_QUIET = "true";

// NEXUS SANDBOX MASTER RUNNER
// Menjalankan seluruh 10 section secara otomatis dan berurutan.
// Semua section memakai SATU runner dinamis (setup_dynamic_section.js);
// daftar project hidup di 100-projects-data.js.
// Penggunaan:
//   bun tests/TDD/sandbox-master-runner.js             — semua section
//   bun tests/TDD/sandbox-master-runner.js --section 1 — hanya section 1
//   bun tests/TDD/sandbox-master-runner.js --section 2 — hanya section 2
//   bun tests/TDD/sandbox-master-runner.js --section 3 — hanya section 3
//   bun tests/TDD/sandbox-master-runner.js --distill   — distill setelah semua selesai
//   bun tests/TDD/sandbox-master-runner.js --max-minutes 60 — hentikan paksa setelah 60 menit
//   bun tests/TDD/sandbox-master-runner.js --section 1 --project url-shortener-app — satu project saja
//   bun tests/TDD/sandbox-master-runner.js --section 3 --post-audit — audit 6 spesialis setelah generate

const { spawn, execSync } = require("child_process");
const path = require("path");
const NexusEngine = require("../../agent/core/NexusEngine");

const TDD_DIR = __dirname;
const ROOT_PATH = path.join(__dirname, "..", "..");

// ── Nexus Office heartbeat (aditif, gagal-diam — tidak pernah menjatuhkan pipeline)
async function officeHeartbeat(payload) {
  try {
    const fs = require("fs-extra");
    const dir = path.join(ROOT_PATH, "logs", "office");
    await fs.ensureDir(dir);
    await fs.writeJson(
      path.join(dir, "runner_status.json"),
      {
        ...payload,
        pid: process.pid,
        at: new Date().toISOString(),
      },
      { spaces: 2 },
    );
  } catch (_) {
    /* telemetry saja — abaikan error */
  }
}

const SECTIONS = [
  {
    id: 1,
    file: "setup_dynamic_section.js",
    args: ["1"],
    label: "Section 1 — Fundamental CRUD & Auth (10 projects)",
  },
  {
    id: 2,
    file: "setup_dynamic_section.js",
    args: ["2"],
    label: "Section 2 — Dashboard & Admin Panel (10 projects)",
  },
  {
    id: 3,
    file: "setup_dynamic_section.js",
    args: ["3"],
    label: "Section 3 — Security & Realtime (10 projects)",
  },
  {
    id: 4,
    file: "setup_dynamic_section.js",
    args: ["4"],
    label: "Section 4 — Realtime & Livewire Intensive (10 projects)",
  },
  {
    id: 5,
    file: "setup_dynamic_section.js",
    args: ["5"],
    label: "Section 5 — SaaS-Oriented Projects (10 projects)",
  },
  {
    id: 6,
    file: "setup_dynamic_section.js",
    args: ["6"],
    label: "Section 6 — E-Commerce Systems (10 projects)",
  },
  {
    id: 7,
    file: "setup_dynamic_section.js",
    args: ["7"],
    label: "Section 7 — Advanced Livewire Components (10 projects)",
  },
  {
    id: 8,
    file: "setup_dynamic_section.js",
    args: ["8"],
    label: "Section 8 — API & Integration Heavy (10 projects)",
  },
  {
    id: 9,
    file: "setup_dynamic_section.js",
    args: ["9"],
    label: "Section 9 — Enterprise-Level Architectures (10 projects)",
  },
  {
    id: 10,
    file: "setup_dynamic_section.js",
    args: ["10"],
    label: "Section 10 — Expert-Level TALL Stack Challenges (10 projects)",
  },
];

// ── Parse args
const args = process.argv.slice(2);
const sectionArg = args.includes("--section")
  ? parseInt(args[args.indexOf("--section") + 1])
  : null;
const doDistill = args.includes("--distill");
const maxMinutes = args.includes("--max-minutes")
  ? parseInt(args[args.indexOf("--max-minutes") + 1])
  : null;
// Flag force-regen: diteruskan ke anak section agar SandboxProjectSetup
// (yang membaca process.argv anak) menyetel forceRegen. Tanpa ini, anak
// tidak pernah melihat --regenerate karena master hanya spawn filePath+args.
const regenPass =
  args.includes("--regenerate") ||
  args.includes("--regen") ||
  args.includes("--force")
    ? ["--regenerate"]
    : [];

// Flag runner-level yang harus diteruskan ke anak section:
//   --project <nama> : hanya jalankan satu project (wajib bersama --section,
//                      kalau tidak, project yang sama tak ada di 10 section)
//   --post-audit     : audit 6 spesialis setelah generate
const projectIdx = args.indexOf("--project");
const requestedProject =
  projectIdx >= 0 && args[projectIdx + 1] ? args[projectIdx + 1] : null;
if (requestedProject && !sectionArg) {
  console.error(
    "\x1b[31m\n\u274c --project butuh --section N (project hanya dicari di satu section).\x1b[0m",
  );
  console.error(
    "   Contoh: nexus sandbox --section 1 --project url-shortener-app",
  );
  process.exit(1);
}
const projectPass = requestedProject ? ["--project", requestedProject] : [];
const postAuditPass = args.includes("--post-audit") ? ["--post-audit"] : [];
const prehealPass = args.includes("--preheal") ? ["--preheal"] : [];
const readOnlyPass = args.includes("--read-only") ? ["--read-only"] : [];
const isolatedPass = args.includes("--isolated") ? ["--isolated"] : [];
const yesPass =
  args.includes("--yes") || args.includes("-y") ? ["--yes"] : [];
const outDirIdx = args.indexOf("--output-dir");
const outputDirPass =
  outDirIdx >= 0 && args[outDirIdx + 1]
    ? ["--output-dir", args[outDirIdx + 1]]
    : [];

// ── Run a section script as a child process
// deadline (ms epoch) opsional — jika tercapai, child tree di-kill paksa.
// resolve('capped') jika deadline menembak, resolve('ok') jika selesai normal.
function runSection(section, deadline) {
  return new Promise((resolve, reject) => {
    if (deadline && Date.now() >= deadline) {
      console.log(
        `\n\x1b[33m⏰ Deadline ${maxMinutes} menit sudah tercapai — Section ${section.id} dilewati.\x1b[0m`,
      );
      resolve("capped");
      return;
    }

    const filePath = path.join(TDD_DIR, section.file);
    console.log(`\n${"═".repeat(60)}`);
    console.log(`🚀 Section ${section.id}: ${section.label}`);
    console.log(`${"═".repeat(60)}`);

    const childArgs = [
      filePath,
      ...(section.args || []),
      ...regenPass,
      ...projectPass,
      ...postAuditPass,
      ...prehealPass,
      ...readOnlyPass,
      ...isolatedPass,
      ...yesPass,
      ...outputDirPass,
    ];
    let command = "bun";
    let spawnArgs = childArgs;
    let shellOpt = false;

    if (process.platform === "win32") {
      command = `bun ${childArgs.map((a) => `"${a}"`).join(" ")}`;
      spawnArgs = [];
      shellOpt = true;
    }

    const child = spawn(command, spawnArgs, {
      stdio: "inherit",
      shell: shellOpt,
    });

    // ── Hard deadline killer (--max-minutes): bunuh seluruh child tree saat waktu habis
    let capped = false;
    let killTimer = null;
    if (deadline) {
      killTimer = setTimeout(() => {
        capped = true;
        console.error(
          `\n\x1b[33m⏰ MAX ${maxMinutes} MENIT TERCAPAI — menghentikan Section ${section.id} paksa...\x1b[0m`,
        );
        console.error(
          `   Project yang sudah selesai tetap tersimpan & sudah ter-harvest.`,
        );
        try {
          if (process.platform === "win32") {
            execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
          } else {
            child.kill("SIGTERM");
            setTimeout(() => child.kill("SIGKILL"), 5000).unref();
          }
        } catch (killErr) {
          console.error(`   ⚠️ Kill gagal: ${killErr.message}`);
        }
      }, deadline - Date.now());
    }

    child.on("exit", (code) => {
      if (killTimer) clearTimeout(killTimer);
      if (capped) {
        resolve("capped");
      } else if (code === 0) {
        resolve("ok");
      } else {
        reject(new Error(`Section ${section.id} exited with code ${code}`));
      }
    });

    child.on("error", (err) => {
      if (killTimer) clearTimeout(killTimer);
      reject(err);
    });
  });
}

function ask(question) {
  const readline = require("readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((res) => {
    rl.question(question, (answer) => {
      rl.close();
      res(answer);
    });
  });
}

async function main() {
  const startTime = Date.now();

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║   🤖 NEXUS SANDBOX MASTER RUNNER                         ║");
  console.log("║   100 Sandboxes | 10 Sections | Full Autonomous Pipeline ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`   Started at: ${new Date().toLocaleString()}\n`);

  // Pilih section yang akan dijalankan
  const sectionsToRun = sectionArg
    ? SECTIONS.filter((s) => s.id === sectionArg)
    : SECTIONS;

  if (sectionsToRun.length === 0) {
    console.error(`❌ Section ${sectionArg} tidak ditemukan. Pilih 1-10.`);
    process.exit(1);
  }

  const results = { success: [], failed: [], capped: [] };
  const deadline = maxMinutes ? startTime + maxMinutes * 60 * 1000 : null;
  if (deadline) {
    console.log(
      `\x1b[33m⏳ HARD LIMIT aktif: pipeline akan dihentikan maksimal pada ${new Date(deadline).toLocaleString()} (${maxMinutes} menit).\x1b[0m`,
    );
  }

  const elapsedMin = (ms) => Math.round((ms / 60000) * 10) / 10;
  await officeHeartbeat({
    phase: "run-start",
    sections: sectionsToRun.map((s) => s.id),
    maxMinutes: maxMinutes || null,
  });

  for (const section of sectionsToRun) {
    await officeHeartbeat({
      phase: "section-start",
      sectionId: section.id,
      label: section.label,
    });
    try {
      const status = await runSection(section, deadline);
      if (status === "capped") {
        results.capped.push(section.label);
        await officeHeartbeat({
          phase: "section-capped",
          sectionId: section.id,
          label: section.label,
          elapsedMin: elapsedMin(Date.now() - startTime),
        });
        console.log(
          `\n\x1b[33m⏠ Section ${section.id} dihentikan oleh batas waktu — sisa project tidak dilanjutkan.\x1b[0m`,
        );
        break;
      }
      results.success.push(section.label);
      await officeHeartbeat({
        phase: "section-done",
        sectionId: section.id,
        label: section.label,
        elapsedMin: elapsedMin(Date.now() - startTime),
      });
    } catch (err) {
      console.error(`\x1b[31m\n❌ GAGAL: ${section.label}\x1b[0m`);
      console.error(`   Reason: ${err.message}`);
      results.failed.push(section.label);
      await officeHeartbeat({
        phase: "section-failed",
        sectionId: section.id,
        label: section.label,
        error: err.message,
      });
    }
  }

  await officeHeartbeat({
    phase: "run-finished",
    success: results.success.length,
    failed: results.failed.length,
    capped: results.capped.length,
    elapsedMin: elapsedMin(Date.now() - startTime),
  });

  // ── Distill knowledge ke HUB kalau flag --distill aktif
  if (doDistill) {
    const fs = require("fs-extra");
    const hubPath = path.join(ROOT_PATH, "memory", "distilled");
    const existingFiles = await fs.readdir(hubPath).catch(() => []);

    if (existingFiles.length > 0) {
      console.log(
        `\n\x1b[33m⚠️  Knowledge HUB saat ini berisi ${existingFiles.length} file.\x1b[0m`,
      );
      console.log(`   Flag --distill akan MENIMPA sebagian file tersebut.\n`);

      if (!args.includes("--yes") && !args.includes("-y")) {
        const confirm = await ask("Lanjutkan distill ke HUB? (y/n): ");
        if (confirm.toLowerCase() !== "y") {
          console.log("🚫 Distill dibatalkan.");
          process.exit(0);
        }
      }
    }

    console.log(`\n${"═".repeat(60)}`);
    console.log(`🧠 Menjalankan Distilasi Knowledge ke HUB...`);
    console.log(`${"═".repeat(60)}`);
    try {
      const engine = new NexusEngine({ rootPath: ROOT_PATH });
      await engine.distill();
      console.log(
        `✅ Distilasi selesai. Wisdom tersimpan di memory/distilled/`,
      );
    } catch (e) {
      console.error(`❌ Distilasi gagal: ${e.message}`);
    }
  }

  // ── Final Report
  const elapsed = ((Date.now() - startTime) / 1000 / 60).toFixed(1);

  console.log(`\n${"═".repeat(60)}`);
  console.log(`📊 MASTER RUNNER — LAPORAN AKHIR`);
  console.log(`${"═".repeat(60)}`);
  console.log(`   ✅ Berhasil : ${results.success.length} section`);
  results.success.forEach((l) => console.log(`      • ${l}`));
  if (results.failed.length > 0) {
    console.log(`   ❌ Gagal   : ${results.failed.length} section`);
    results.failed.forEach((l) => console.log(`      • ${l}`));
  }
  if (results.capped.length > 0) {
    console.log(
      `   ⏰ Terpotong (max ${maxMinutes} mnt): ${results.capped.length} section`,
    );
    results.capped.forEach((l) => console.log(`      • ${l}`));
    console.log(
      `   💡 Jalankan ulang section tsb untuk melanjutkan project sisanya.`,
    );
  }
  console.log(`   ⏱️  Total waktu: ${elapsed} menit`);
  console.log(`${"═".repeat(60)}\n`);

  if (results.failed.length > 0) process.exit(1);
  // Capped = bukan kegagalan, dianggap sukses parsial
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ Fatal error:", err);
  process.exit(1);
});
