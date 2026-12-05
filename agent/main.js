// 🔇 Matikan log spam promosi dotenv/dotenvx agar terminal bersih
process.env.DOTENV_CONFIG_QUIET = "true";
process.env.DOTENVX_QUIET = "true";
process.env.DOTENV_QUIET = "true";

const NexusEngine = require("./core/NexusEngine");
// FIX #23 — Orchestrator dihapus dari main.js; NexusEngine sudah membuat instance internal
// Menggunakan engine.orchestrator jika perlu akses dari luar
const path = require("path");
const readline = require("readline");
const fs = require("fs-extra");
// 💡 plan P2: usulan entitas domain deterministik — rumus yang SAMA dengan
// prompt blueprintApp (agent/core/blueprintHints.js), ditulis ke seed README.
const {
  buildSandboxReadme,
  MIN_BLUEPRINT_SCORE,
} = require("./core/blueprintHints");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function ask(question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

// ── Nexus Office: helper CLI (parse port, menu TUI, health, browser, dashboard) ──

// Validasi --port dari argv (default 3001); exit(1) bila tidak valid.
function parseOfficePort(args) {
  const portIdx = args.indexOf("--port");
  const portRaw = portIdx !== -1 ? args[portIdx + 1] : undefined;
  const port = portRaw === undefined ? 3001 : parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error(
      `\x1b[31m❌ Port tidak valid: ${portRaw} (harus 1024-65535)\x1b[0m`,
    );
    rl.close();
    process.exit(1);
  }
  return port;
}

// Menu arrow-key tanpa dependency: readline.emitKeypressEvents + stdin raw.
// Resolve indeks pilihan (Enter). Ctrl+C → indeks terakhir (Exit) via opts.exitIndex.
function showOfficeMenu(items, { exitIndex = items.length - 1 } = {}) {
  return new Promise((resolve) => {
    const { stdin } = process;
    readline.emitKeypressEvents(stdin);
    if (stdin.isTTY) stdin.setRawMode(true);
    let sel = 0;
    const first = !stdin.listenerCount("keypress");
    const lineFor = (i) =>
      i === sel
        ? `  \x1b[7m> ${items[i]} \x1b[0m`
        : `  \x1b[90m  ${items[i]}\x1b[0m`;
    // Render = clear screen penuh + gambar ulang dari pojok kiri-atas.
    // Tidak bergantung posisi kursor relatif, jadi kebal terhadap output
    // asinkron yang menyela (log dotenv/engine) yang dulu bikin menu dobel.
    const render = () => {
      const body = [
        "\x1b[1m\x1b[36m🏢 Nexus Office — Choose Interface\x1b[0m",
        "\x1b[90m   (↑↓ pilih · Enter konfirmasi · Ctrl+C keluar)\x1b[0m",
        "",
        ...items.map((_, i) => lineFor(i)),
      ].join("\n");
      process.stdout.write("\x1b[2J\x1b[H" + body + "\n");
    };
    render();
    const onKey = (str, key) => {
      if (!key) return;
      if (key.name === "up" || (key.ctrl && key.name === "p")) {
        sel = (sel - 1 + items.length) % items.length;
        render();
      } else if (key.name === "down" || (key.ctrl && key.name === "n")) {
        sel = (sel + 1) % items.length;
        render();
      } else if (key.name === "return" || key.name === "enter") {
        done();
        resolve(sel);
      } else if (key.ctrl && key.name === "c") {
        done();
        resolve(exitIndex);
      }
    };
    const done = () => {
      stdin.removeListener("keypress", onKey);
      if (stdin.isTTY) stdin.setRawMode(false);
      if (first) stdin.pause();
    };
    stdin.on("keypress", onKey);
    if (first) stdin.resume();
  });
}

// Cek /api/health di port tertentu → kembalikan port bila server hidup.
async function officeHealthPort(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) return port;
  } catch (_) {
    /* tidak ada server di port ini */
  }
  return null;
}

// Buka URL di browser default (cross-platform, tanpa shell-injection: URL konstan lokal).
function openInBrowser(url) {
  const { spawn } = require("child_process");
  const cmd =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true }).unref();
}

// Terminal UI: dashboard live — poll /api/health + /api/state, render ulang,
// keluar lewat q / Ctrl+C.
async function runOfficeTerminalUi({ port, token }) {
  const { stdin } = process;
  readline.emitKeypressEvents(stdin);
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.resume();
  let quit = false;
  const onKey = (str, key) => {
    if (key && (key.name === "q" || (key.ctrl && key.name === "c")))
      quit = true;
  };
  stdin.on("keypress", onKey);

  const headers = token ? { "x-office-token": token } : {};
  const dot = (on, label) =>
    `${on ? "\x1b[32m●" : "\x1b[90m○"}\x1b[0m ${label}`;

  while (!quit) {
    let health = null;
    let state = null;
    try {
      health = await (
        await fetch(`http://127.0.0.1:${port}/api/health`, {
          signal: AbortSignal.timeout(2000),
        })
      ).json();
      const res = await fetch(`http://127.0.0.1:${port}/api/state`, {
        headers,
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) state = await res.json();
    } catch (_) {
      /* server belum siap / mati — tampilkan kosong, coba lagi */
    }
    const out = ["\x1b[2J\x1b[H"];
    out.push("\x1b[1m\x1b[36m🏢 NEXUS OFFICE — Terminal UI\x1b[0m\n");
    out.push(
      `   ${dot(!!health, `Server http://127.0.0.1:${port}`)}${health ? `  · v${health.version} · uptime ${health.uptimeSec}d` : ""}\n`,
    );
    if (state) {
      const hud = state.hud || {};
      out.push(
        `\n\x1b[1m Projects\x1b[0m  ${dot(state.runner?.alive, `Runner${state.runner?.pid ? ` (PID ${state.runner.pid})` : ""}`)}\n`,
      );
      out.push(
        `   working ${hud.working ?? 0} · done ${hud.done ?? 0} · failed ${hud.failed ?? 0} · idle ${hud.idle ?? 0} · total ${hud.totalProjects ?? 0}\n`,
      );
      if (state.activeProject?.project)
        out.push(
          `   \x1b[33m▶ aktif:\x1b[0m ${state.activeProject.project}${state.activeProject.phase ? ` (${state.activeProject.phase})` : ""}\n`,
        );
      out.push("\n\x1b[1m Kru (scanners)\x1b[0m\n");
      for (const s of state.scanners || []) {
        out.push(
          `   ${dot(s.active, s.id)}${s.activeOn ? ` \x1b[90m→ ${s.activeOn}\x1b[0m` : ""}${s.runsToday ? ` \x1b[90m(${s.runsToday}x hari ini)\x1b[0m` : ""}\n`,
        );
      }
      if (state.dlq?.count)
        out.push(`\n\x1b[31m💀 DLQ: ${state.dlq.count} task gagal\x1b[0m\n`);
    } else {
      out.push(
        "\n\x1b[90m   (state belum tersedia — token salah / server baru mulai)\x1b[0m\n",
      );
    }
    out.push("\n\x1b[90m   [q] keluar · refresh tiap 2 dtk\x1b[0m\n");
    process.stdout.write(out.join(""));
    // tunggu 2 dtk sambil tetap merespons tombol keluar
    for (let i = 0; i < 8 && !quit; i++)
      await new Promise((r) => setTimeout(r, 250));
  }
  stdin.removeListener("keypress", onKey);
  if (stdin.isTTY) stdin.setRawMode(false);
  stdin.pause();
  console.log("\x1b[0m👋 Terminal UI ditutup.\n");
}

/**
 * Main function to handle CLI arguments and execution
 */
async function main() {
  const args = process.argv.slice(2);

  // Startup contract check: pastikan manifest Guard & Scanner konsisten dgn runtime/UI.
  try {
    const { validateAllManifestContracts } = require("./core/ManifestContractValidator");
    const contractRes = validateAllManifestContracts({ loadModules: false });
    if (!contractRes.ok) {
      console.warn(
        `\x1b[33m⚠️ [ManifestContract] ${contractRes.summary.errorCount} masalah kontrak manifest terdeteksi:\x1b[0m`,
      );
      for (const e of contractRes.errors.slice(0, 5)) {
        console.warn(`   - ${e}`);
      }
      if (process.env.NEXUS_STRICT_MANIFEST === "1") {
        process.exit(1);
      }
    }
  } catch (_) {
    /* fail-soft saat startup jika dijalankan di luar repo root */
  }

  // Parse arguments
  const flags = {
    mode: args.includes("--mode")
      ? args[args.indexOf("--mode") + 1]
      : args.includes("-m")
        ? args[args.indexOf("-m") + 1]
        : null,
    root: args.includes("--root")
      ? args[args.indexOf("--root") + 1]
      : process.cwd(),
    target: args.includes("--target")
      ? args[args.indexOf("--target") + 1]
      : args.includes("-t")
        ? args[args.indexOf("-t") + 1]
        : args[1] && !args[1].startsWith("-")
          ? args[1]
          : null,
    yes: args.includes("--yes") || args.includes("-y"),
    // Force blueprint regeneration (bypass hot-reload/smart cache). Di-detect
    // dari beberapa alias supaya user tak perlu hapus file cache manual.
    regenerate:
      args.includes("--regenerate") ||
      args.includes("--regen") ||
      args.includes("--force"),
    command: args[0] && !args[0].startsWith("-") ? args[0] : "run",
  };

  const targetPath = flags.target
    ? path.resolve(flags.target)
    : path.resolve(flags.root);

  // FIX #23 — Hanya satu instance engine; gunakan engine.orchestrator jika perlu
  // VRAM guard: proses office dan loop harness hanya baca file (tanpa inferensi
  // wajib) — jangan warm-up model lokal agar VRAM kecil (Vega 8 2GB) bebas untuk
  // sandbox. `harness propose` tetap bisa memuat model lewat lazy-load generate().
  const engine = new NexusEngine({
    rootPath: path.resolve(flags.root),
    preloadModel: !["office", "harness"].includes(flags.command),
  });

  switch (flags.command) {
    case "run": {
      console.log(
        "\x1b[36m%s\x1b[0m",
        '🛡️ Nexus Orchestrator: "Selamat datang di Fase Audit."',
      );

      let mode = flags.mode || "learning";
      let allowSensitive = true;

      if (!flags.yes) {
        console.log("\n--- I/O DASAR NEXUS (CODER-FOCUSED) ---");
        console.log(
          "1. [Learning Mode] Saya developer baru/ingin belajar dari temuan tiap agent spesialis.",
        );
        console.log(
          "2. [Efficient Mode] Saya sudah senior/ingin laporan ringkas yang dikonsolidasi PM.",
        );

        const choice = await ask("\nPilih mode audit (1/2): ");
        mode = choice === "2" ? "efficient" : "learning";

        const allowSensitiveChoice = await ask(
          "Izinkan scan file sensitif (package.json, composer.json, .env)? (y/n): ",
        );
        allowSensitive = allowSensitiveChoice.toLowerCase() === "y";
      } else {
        console.log(
          `⚡ Mode Otomatis Aktif: Menggunakan mode "${mode}" dan mengizinkan scan file sensitif.`,
        );
      }

      // --- CORE I/O LOOP ---
      console.log("\n🧠 Inisialisasi Environment & Memory...");
      await engine.discoverSkills();
      await engine.readMemory();

      console.log("\n🏗️ [0.5/4] Memulai Fase Blueprint & Scaffolding...");
      if (flags.regenerate) {
        console.log(
          "   ⚡ --regenerate aktif: cache blueprint dilewati, blueprint dibuat ulang.",
        );
      }
      await engine.blueprintApp({
        mode,
        allowSensitive,
        forceRegen: flags.regenerate,
      });

      console.log(
        `\n🔍 [1/4] Memulai Fase Audit pada target: ${targetPath}...`,
      );
      const report = await engine.audit(targetPath, { mode, allowSensitive });

      let approved = false;
      let plan;

      while (!approved) {
        console.log("\n📅 [2/4] Menyusun Planning Pengembangan...");
        plan = await engine.plan(report);

        console.log("\n=========================================");
        console.log("📑 USULAN PENGEMBANGAN (PLANNING)");
        console.log("=========================================");
        plan.tasks.forEach((t) => {
          console.log(`\n📌 Task ${t.id}: ${t.description}`);
          console.log(`   💡 Saran Perbaikan: ${t.recommendation}`);
        });
        console.log("=========================================\n");

        if (flags.yes) {
          console.log(
            "⚡ Mode Otomatis Aktif: Planning disetujui oleh sistem.",
          );
          approved = true;
        } else {
          const response = await ask(
            "🧑‍💻 DEV APPROVAL: Apakah Anda menyetujui planning pengembangan ini? (y/n): ",
          );
          if (response.toLowerCase() === "y") {
            approved = true;
            console.log("✅ Planning disetujui. Melanjutkan eksekusi...");
          } else {
            console.log("❌ Planning ditolak oleh Dev.");
            const feedback = await ask(
              "Tolong berikan feedback/alasan penolakan untuk menyesuaikan planning: ",
            );
            console.log(
              "🔄 Memproses ulang planning berdasarkan feedback Dev...",
            );
            // Inject feedback to influence next planning loop
            report.findings.push({
              severity: "INFO",
              message: `USER FEEDBACK: ${feedback}`,
              rationale: "Feedback dari Developer untuk iterasi planning.",
              recommendation: "Sesuaikan rencana berdasarkan feedback ini.",
            });
          }
        }
      }

      console.log("\n🏗️ [2.5/4] Memulai Fase Implementasi (Generasi Kode)...");
      await engine.implement();

      console.log("\n🚀 [3/4] Memulai Fase Eksekusi Perubahan...");
      await engine.execute(plan);
      await engine.verify(plan);

      console.log(
        "\n🧹 [3.5/4] Memulai Fase Clean Code & Verifikasi Stabilitas...",
      );
      await engine.cleanCodeAndVerify(targetPath);

      console.log("\n📝 [4/4] Memulai Fase Dokumentasi (Laporan untuk Dev)...");
      const cycleID = `CYCLE-${Date.now()}`;
      await engine.record(cycleID);
      await engine.generateCycleSummary(cycleID);

      console.log("\n✅ SIKLUS SELESAI.");
      console.log(
        `Laporan perubahan & dokumentasi telah disimpan di memory/operational. Sangat disarankan untuk membaca file MD terkait.`,
      );

      rl.close();
      break;
    }
    case "audit": {
      // nexus audit [--section N] [--read-only] [--output-dir <path>]
      const auditReadOnly = args.includes("--read-only");
      const outDirIdx = args.indexOf("--output-dir");
      const auditOutputDir =
        outDirIdx !== -1 && args[outDirIdx + 1] ? args[outDirIdx + 1] : null;
      const auditSecIdx = args.indexOf("--section");
      if (auditSecIdx !== -1 && args[auditSecIdx + 1]) {
        const auditSection = args[auditSecIdx + 1];
        const catalog = require("../tests/TDD/sandbox-projects-catalog.js");
        const sandboxesDir = path.join(process.cwd(), "tests", "sandboxes");
        const {
          resolveSectionTargets,
        } = require("./tools/lib/auditSectionTargets");
        const res = await resolveSectionTargets(
          catalog,
          auditSection,
          sandboxesDir,
        );
        if (res.error) {
          console.log(`\x1b[31m❌ ${res.error}\x1b[0m`);
          rl.close();
          break;
        }
        console.log(
          "\x1b[36m%s\x1b[0m",
          `\n🔍 AUDIT SECTION ${res.section} — ${res.label}: ${res.existing.length} sandbox tersedia, ${res.missing.length} belum di-sandbox.`,
        );
        if (res.missing.length > 0) {
          console.log(
            `   ⏭️  Dilewati (belum ada sandbox — jalankan 'nexus sandbox --section ${res.section}' lebih dulu): ${res.missing.join(", ")}`,
          );
        }
        if (res.existing.length === 0) {
          console.log(
            `\x1b[33m⚠️ Tidak ada sandbox untuk diaudit di section ${res.section}.\x1b[0m`,
          );
          rl.close();
          break;
        }
        for (const t of res.existing) {
          console.log(
            `\n🔍 [audit${auditReadOnly ? ":read-only" : ""}] ${t.name} → ${t.dir}...`,
          );
          if (auditReadOnly || auditOutputDir) {
            await engine.audit(t.dir, {
              readOnly: auditReadOnly,
              outputDir: auditOutputDir
                ? path.join(auditOutputDir, t.name)
                : undefined,
            });
          } else {
            await engine.audit(t.dir);
          }
        }
        console.log(
          "\x1b[32m%s\x1b[0m",
          `\n✅ Selesai audit section ${res.section}: ${res.existing.length} project.`,
        );
        rl.close();
        break;
      }
      if (auditReadOnly || auditOutputDir) {
        await engine.audit(targetPath, {
          readOnly: auditReadOnly,
          outputDir: auditOutputDir || undefined,
        });
      } else {
        await engine.audit(targetPath);
      }
      rl.close();
      break;
    }
    case "skills": {
      const registry = await engine.discoverSkills();
      console.log("\n📚 Nexus Skill Registry:");
      Object.entries(registry).forEach(([cat, skills]) => {
        console.log(
          `- \x1b[33m${cat.toUpperCase()}\x1b[0m: ${skills.join(", ")}`,
        );
      });
      rl.close();
      break;
    }
    case "agents": {
      const agentRegistry = await engine.discoverAgents();
      console.log("\n🤖 Nexus Agent Registry:");
      Object.entries(agentRegistry).forEach(([cat, agents]) => {
        console.log(
          `- \x1b[35m${cat.toUpperCase()}\x1b[0m: ${agents.join(", ")}`,
        );
      });
      rl.close();
      break;
    }
    case "learn":
    case "harvest": {
      const sourcePath = flags.target;
      if (!sourcePath) {
        console.log(
          "Error: Path sumber proyek (source path) wajib disertakan.",
        );
        console.log("Usage: nexus harvest <path_to_project>");
      } else {
        await engine.harvest(path.resolve(sourcePath));
      }
      rl.close();
      break;
    }
    case "refactor": {
      await engine.massRefactor();
      rl.close();
      break;
    }
    case "update-skills": {
      await engine.massUpdateSkills();
      rl.close();
      break;
    }
    case "distill": {
      const officeBeat = require("./core/office/officeHeartbeat");
      const rack = args.includes("--rack")
        ? args[args.indexOf("--rack") + 1]
        : null;
      if (rack) engine.setRack(rack);
      await officeBeat("distill", "running", { rack: rack || "all" });
      try {
        await engine.distill();
        await officeBeat("distill", "done", { rack: rack || "all" });
      } catch (distillErr) {
        await officeBeat("distill", "failed", {
          rack: rack || "all",
          error: String(distillErr.message).slice(0, 200),
        });
        throw distillErr;
      }
      rl.close();
      break;
    }
    case "forge": {
      // PERILAKU BARU: `nexus forge` = KONSOLIDASI per-rak pada scanner yang SUDAH
      // ada (bukan membuat scanner baru). Default DRY-RUN; --apply mengesekusi.
      //   nexus forge                     → re-forge per-rak (dry-run)
      //   nexus forge --apply [--force]   → re-forge per-rak (tulis + arsip tergantikan)
      //   nexus forge <MachineName> <wisdom.md> → tempa satu scanner manual (langka)
      // Jalur lama pembuat scanner baru (--auto / --themed) DINONAKTIFKAN dari CLI;
      // fungsi autoForge/autoForgeThemed tetap ada di Machinist sebagai fallback.
      const officeBeat = require("./core/office/officeHeartbeat");
      const machineName = args[1];
      const wisdomPath = args[2];
      const isManual =
        machineName &&
        wisdomPath &&
        !machineName.startsWith("--") &&
        !wisdomPath.startsWith("--");
      if (isManual) {
        await officeBeat("forge", "running", { mode: "single", machineName });
        try {
          await engine.machinist.forge(machineName, path.resolve(wisdomPath));
          await officeBeat("forge", "done", { mode: "single", machineName });
        } catch (forgeErr) {
          await officeBeat("forge", "failed", {
            mode: "single",
            machineName,
            error: String(forgeErr.message).slice(0, 200),
          });
          throw forgeErr;
        }
      } else if (machineName === "--auto" || machineName === "--themed") {
        console.log(
          `⚠️  'nexus forge ${machineName}' (buat scanner BARU) sudah DINONAKTIFKAN.`,
        );
        console.log(
          "   `nexus forge` kini menempa ulang scanner yang SUDAH ADA per-rak.",
        );
        console.log("   Lihat: nexus forge            (dry-run)");
        console.log("        : nexus forge --apply     (eksekusi)");
      } else {
        const apply = args.includes("--apply");
        await officeBeat("forge", "running", { mode: "reforge" });
        try {
          await engine.machinist.reforgeThemed({
            dryRun: !apply,
            force: args.includes("--force"),
          });
          await officeBeat("forge", "done", { mode: "reforge" });
        } catch (forgeErr) {
          await officeBeat("forge", "failed", {
            mode: "reforge",
            error: String(forgeErr.message).slice(0, 200),
          });
          throw forgeErr;
        }
      }
      rl.close();
      break;
    }
    case "prune-scanners": {
      // nexus prune-scanners [--apply]
      // Default DRY-RUN: laporkan scanner hasil tempa yang yatim (sumber hilang);
      // scanner manual tanpa penanda selalu disimpan. --apply untuk mengarsipkan.
      try {
        await engine.machinist.pruneOrphanScanners({
          dryRun: !args.includes("--apply"),
        });
      } catch (e) {
        console.error(`❌ prune-scanners: ${e.message}`);
      }
      rl.close();
      break;
    }
    case "status": {
      await engine.getSystemStatus();
      rl.close();
      break;
    }
    case "sandbox": {
      // nexus sandbox [--section 1-10] [--distill] [--max-minutes 60]
      const { spawn: spawnChild } = require("child_process");
      const fs = require("fs-extra");
      const runnerPath = path.join(
        __dirname,
        "..",
        "tests",
        "TDD",
        "sandbox-master-runner.js",
      );
      const sandboxArgs = args.slice(1); // --section X, --distill, etc.

      if (!fs.existsSync(runnerPath)) {
        console.error(
          `\x1b[31m❌ Sandbox runner tidak ditemukan: ${runnerPath}\x1b[0m`,
        );
        console.error(
          `   Pastikan folder tests/TDD/ tersedia di instalasi Nexus.`,
        );
        rl.close();
        process.exit(1);
      }

      console.log(
        "\x1b[36m%s\x1b[0m",
        "🧪 Nexus Sandbox Master Runner: Starting...",
      );
      let spawnCommand = "bun";
      let sArgs = [runnerPath, ...sandboxArgs];
      let shellOpt = false;

      if (process.platform === "win32") {
        spawnCommand = `bun "${runnerPath}" ${sandboxArgs.map((a) => `"${a}"`).join(" ")}`;
        sArgs = [];
        shellOpt = true;
      }

      const sandboxProc = spawnChild(spawnCommand, sArgs, {
        stdio: "inherit",
        shell: shellOpt,
      });

      sandboxProc.on("error", (err) => {
        console.error(
          `\x1b[31m❌ Gagal menjalankan sandbox: ${err.message}\x1b[0m`,
        );
        rl.close();
        process.exit(1);
      });

      sandboxProc.on("exit", (code) => {
        rl.close();
        process.exit(code || 0);
      });
      return new Promise(() => {}); // Handled in exit callback
    }
    case "office": {
      // nexus office [--port 3001] [--background|--bg] | status | stop
      //   tanpa arg + TTY  : menu interaktif (Web UI / Terminal UI / background / Exit)
      //   foreground       : jalan di terminal (perilaku lama) + tulis office.pid
      //   --background     : spawn anak terdetached (terminal bebas), tulis office.pid
      //   status           : baca office.pid + token.json → alive/PID/URL/token
      //   stop             : bunuh proses via office.pid, hapus office.pid
      const OfficeServer = require("./core/office/OfficeServer");
      const { spawn, execFileSync } = require("child_process");
      const fsp = require("node:fs").promises;

      // Akar path = root repo (sama dgn ROOT_PATH OfficeServer), bukan cwd,
      // supaya office.pid / token.json / server.log ketempatan konsisten
      // walau dipanggil dari folder lain atau via anak terdetached.
      const repoRoot = path.resolve(__dirname, "..");
      const officeDir = path.join(repoRoot, "logs", "office");
      const officePidPath = path.join(officeDir, "office.pid");
      const officePortPath = path.join(officeDir, "office.port");
      const tokenFile = path.join(officeDir, "token.json");
      const serverLogPath = path.join(officeDir, "server.log");

      const isAlive = (pid) => {
        if (!pid || !Number.isInteger(pid)) return false;
        try {
          process.kill(pid, 0);
          return true;
        } catch (_) {
          return false;
        }
      };
      const readOfficePid = async () => {
        try {
          const raw = (await fsp.readFile(officePidPath, "utf8")).trim();
          return parseInt(raw, 10) || null;
        } catch (_) {
          return null;
        }
      };
      const readOfficePort = async () => {
        try {
          const raw = (await fsp.readFile(officePortPath, "utf8")).trim();
          return parseInt(raw, 10) || 3001;
        } catch (_) {
          return 3001;
        }
      };
      const readToken = async () => {
        try {
          const j = await fs.readJson(tokenFile);
          return j && j.token ? j.token : null;
        } catch (_) {
          return null;
        }
      };

      const sub = args[1] && !args[1].startsWith("-") ? args[1] : null;

      // ── nexus office status ──
      if (sub === "status") {
        const pid = await readOfficePid();
        const port = await readOfficePort();
        const alive = isAlive(pid);
        const token = await readToken();
        // Health-check lewat /api/health (tanpa token) utk uptime + konfirmasi hidup.
        let health = null;
        if (alive) {
          try {
            const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
              signal: AbortSignal.timeout(2000),
            });
            health = await res.json();
          } catch (_) {
            /* pid hidup tapi server belum siap / port beda */
          }
        }
        console.log("\n\x1b[36m🏢 Nexus Office status\x1b[0m");
        const running = alive && health;
        console.log(
          `   Status  : ${running ? "\x1b[32m● berjalan\x1b[0m" : alive ? "\x1b[33m● pid hidup, server tak terjawab\x1b[0m" : "\x1b[90m○ tidak berjalan\x1b[0m"}`,
        );
        console.log(`   PID     : ${pid || "-"}`);
        console.log(`   URL     : http://127.0.0.1:${port}`);
        if (health)
          console.log(
            `   Uptime  : ${health.uptimeSec ?? "?"} dtk · v${health.version ?? "?"}`,
          );
        if (token) console.log(`   Token   : ${token}`);
        rl.close();
        process.exit(running ? 0 : 1);
        break;
      }

      // ── nexus office stop ──
      if (sub === "stop") {
        const pid = await readOfficePid();
        if (!isAlive(pid)) {
          console.log("🏢 Nexus Office tidak berjalan.");
          await fsp.rm(officePidPath, { force: true }).catch(() => {});
          await fsp.rm(officePortPath, { force: true }).catch(() => {});
          rl.close();
          process.exit(0);
          break;
        }
        try {
          if (process.platform === "win32") {
            execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
              stdio: "ignore",
            });
          } else {
            process.kill(pid, "SIGTERM");
          }
          console.log(`🏢 Nexus Office dihentikan (PID ${pid}).`);
        } catch (err) {
          console.error(`\x1b[31m❌ Gagal menghentikan: ${err.message}\x1b[0m`);
        }
        await fsp.rm(officePidPath, { force: true }).catch(() => {});
        await fsp.rm(officePortPath, { force: true }).catch(() => {});
        rl.close();
        process.exit(0);
        break;
      }

      // ── parse --port & --background ──
      const port = parseOfficePort(args);

      // ── mode background: spawn anak terdetached tanpa --bg ──
      // (juga dipakai menu "Hide to Tray" / "Web UI" — server tetap hidup
      //  setelah proses CLI keluar)
      const runBackground = async () => {
        const existing = await readOfficePid();
        if (isAlive(existing)) {
          console.log(
            `\x1b[33m🏢 Nexus Office sudah berjalan (PID ${existing}).\x1b[0m`,
          );
          return { alreadyRunning: true, pid: existing };
        }
        await fsp.mkdir(officeDir, { recursive: true });
        const logHandle = await fsp.open(serverLogPath, "a");
        let child;
        try {
          child = spawn(
            process.execPath,
            [path.join(__dirname, "main.js"), "office", "--port", String(port)],
            {
              cwd: repoRoot,
              detached: true,
              stdio: ["ignore", logHandle.fd, logHandle.fd],
              windowsHide: true,
              shell: false,
            },
          );
        } finally {
          await logHandle.close().catch(() => {});
        }
        if (!child || !child.pid) {
          console.error(
            "\x1b[31m❌ Gagal menjalankan office di background.\x1b[0m",
          );
          rl.close();
          process.exit(1);
        }
        await fsp.writeFile(officePidPath, String(child.pid));
        await fsp.writeFile(officePortPath, String(port)).catch(() => {});
        child.unref();
        // Tunggu token muncul (ditulis anak saat ensureToken) maksimal ~5 dtk.
        let token = null;
        for (let i = 0; i < 20 && !token; i++) {
          await new Promise((r) => setTimeout(r, 250));
          token = await readToken();
        }
        console.log(
          "\n\x1b[36m🏢 Nexus Office dijalankan di background:\x1b[0m",
        );
        console.log(`   PID   : ${child.pid}`);
        console.log(`   URL   : http://127.0.0.1:${port}`);
        console.log(`   Token : ${token || "(lihat logs/office/token.json)"}`);
        console.log(`   Log   : ${serverLogPath}`);
        console.log("\x1b[90m   Hentikan dengan: nexus office stop\x1b[0m\n");
        return { token, pid: child.pid };
      };
      if (args.includes("--background") || args.includes("--bg")) {
        await runBackground();
        process.exit(0);
      }

      // ── menu interaktif: `nexus office` tanpa arg + stdin TTY ──
      // Tanpa TTY (pipe/script) → fallback perilaku foreground lama.
      if (!sub && !args.includes("--port") && process.stdin.isTTY) {
        rl.close(); // bebaskan stdin dari readline agar raw keypress bersih
        const choice = await showOfficeMenu([
          "Web UI (Open in Browser)",
          "Terminal UI (Interactive CLI)",
          "Hide to Tray (Background)",
          "Exit",
        ]);
        if (choice === 3) {
          process.exit(0);
        }
        if (choice === 2) {
          await runBackground();
          process.exit(0);
        }
        // Web UI & Terminal UI butuh server — pakai yang sudah hidup jika ada,
        // kalau belum spawn background (server tetap hidup setelah CLI keluar).
        if (!(await officeHealthPort(port))) await runBackground();
        const livePort = port;
        const url = `http://127.0.0.1:${livePort}`;
        if (choice === 0) {
          openInBrowser(url);
          console.log(`\x1b[32m🌐 Browser dibuka: ${url}\x1b[0m`);
          console.log("\x1b[90m   Hentikan dengan: nexus office stop\x1b[0m\n");
          process.exit(0);
        }
        const token = await readToken();
        await runOfficeTerminalUi({ port: livePort, token });
        process.exit(0);
      }

      // ── mode foreground (perilaku default) ──
      await fsp.mkdir(officeDir, { recursive: true });
      const office = new OfficeServer({ port });
      const { url, token } = await office.start();
      await fsp.writeFile(officePidPath, String(process.pid)).catch(() => {});
      await fsp.writeFile(officePortPath, String(office.port)).catch(() => {});
      console.log("\n\x1b[36m🏢 Nexus Office aktif:\x1b[0m");
      console.log(`   URL   : ${url}`);
      console.log(`   Token : ${token}`);
      console.log(
        "   (token tersimpan di logs/office/token.json — tempel di dialog Unlock browser)",
      );
      console.log("\x1b[90m   Tekan Ctrl+C untuk berhenti.\x1b[0m\n");
      rl.close();
      const shutdownOffice = async () => {
        await fsp.rm(officePidPath, { force: true }).catch(() => {});
        await fsp.rm(officePortPath, { force: true }).catch(() => {});
        await office.stop();
        process.exit(0);
      };
      process.on("SIGINT", shutdownOffice);
      process.on("SIGTERM", shutdownOffice);
      return new Promise(() => {}); // tahan proses server
    }
    case "errors":
    case "dlq": {
      // nexus dlq — tampilkan Dead Letter Queue (task gagal permanen)
      const fs = require("fs-extra");
      const dlqPath = path.join(
        path.resolve(flags.root),
        "logs",
        "dead_letter_queue.json",
      );
      if (!(await fs.pathExists(dlqPath))) {
        console.log("✅ Dead Letter Queue: kosong (file tidak ditemukan).");
      } else {
        const dlq = await fs.readJson(dlqPath).catch(() => []);
        if (dlq.length === 0) {
          console.log(
            "✅ Dead Letter Queue: kosong — tidak ada task yang gagal permanen.",
          );
        } else {
          console.log(
            `\n💀 Dead Letter Queue — ${dlq.length} task gagal permanen:\n`,
          );
          dlq.forEach((t, i) => {
            console.log(`  [${i + 1}] Task ID  : ${t.task_id}`);
            console.log(`       Agent    : ${t.error?.agent || "unknown"}`);
            console.log(`       Error    : ${t.error?.message || t.error}`);
            console.log(`       Waktu    : ${t.failed_at}`);
            console.log("");
          });
          console.log(`  Hapus DLQ: rm logs/dead_letter_queue.json`);
        }
      }
      rl.close();
      break;
    }
    case "ask":
    case "think": {
      const question = args.slice(1).join(" ");
      if (!question) {
        console.log("Usage: nexus think <your question>");
      } else {
        console.log(
          "\x1b[36m%s\x1b[0m",
          `🤔 Nexus is retrieving context and thinking about: "${question}"...`,
        );

        // 1. RAG Retrieval via Knowledge Graph & Vault
        let augmentedPrompt = question;
        try {
          if (!engine.semanticEngine.graphEngine.isBuilt) {
            await engine.semanticEngine.buildGraphOnly();
          }
          const graphResult = await engine.searchKnowledgeGraph(question, {
            maxHops: 1,
            maxNeighborsPerSeed: 3,
            maxTotalChars: 3000,
          });

          if (graphResult && graphResult.graphContextString) {
            const seedNames = (graphResult.seeds || [])
              .map((s) => `[[${s.title}]]`)
              .join(", ");
            const neighborNames = (graphResult.connectedNotes || [])
              .map((n) => `[[${n.node.title}]]`)
              .join(", ");
            console.log(
              `\x1b[33m📚 Knowledge Context Retrieved from Vault:\x1b[0m`,
            );
            if (seedNames) console.log(`   🎯 Focus Notes: ${seedNames}`);
            if (neighborNames)
              console.log(`   🔗 Connected  : ${neighborNames}`);
            console.log("");

            augmentedPrompt = `Anda adalah NEXUS AI Assistant. Jawab pertanyaan user berdasarkan konteks knowledge graph berikut jika relevan.\n\n${graphResult.graphContextString}\n\n---\nPertanyaan: ${question}\nJawaban:`;
          }
        } catch (ragErr) {
          console.warn(`⚠️ RAG retrieval skipped: ${ragErr.message}`);
        }

        // 2. Inference via Local AI (Vulkan GPU backend)
        const answer = await engine.localAI.generate(
          augmentedPrompt,
          "explain_error",
        );
        console.log("\n\x1b[32m%s\x1b[0m", "🤖 Answer:");
        console.log(answer || "No response from local AI.");
      }
      rl.close();
      break;
    }
    case "review": {
      const filePath = args[1];
      if (!filePath) {
        console.log("Usage: nexus review <file_path>");
      } else {
        const absolutePath = path.resolve(filePath);
        if (await fs.pathExists(absolutePath)) {
          const code = await fs.readFile(absolutePath, "utf8");
          console.log("\x1b[36m%s\x1b[0m", `🔍 Reviewing ${filePath}...`);
          const review = await engine.localAI.analyzeCode(code);
          console.log("\n\x1b[32m%s\x1b[0m", "📊 Code Review:");
          console.log(review || "No response from local AI.");
        } else {
          console.log(`Error: File ${filePath} not found.`);
        }
      }
      rl.close();
      break;
    }
    case "train": {
      // nexus train [--rank 16] [--epochs 3] [--base-model model.gguf] [--output name.gguf] [--cpu] [--target guard-forge]
      const ModelTrainer = require("./core/ModelTrainer");
      const trainer = new ModelTrainer(path.resolve(flags.root));

      const trainOptions = {
        baseModel: args.includes("--base-model")
          ? args[args.indexOf("--base-model") + 1]
          : undefined,
        // FIX#41 — sasaran dataset khusus; saat ini "guard-forge".
        target: args.includes("--target")
          ? args[args.indexOf("--target") + 1]
          : undefined,
        outputName: args.includes("--output")
          ? args[args.indexOf("--output") + 1]
          : undefined,
        rank: args.includes("--rank")
          ? parseInt(args[args.indexOf("--rank") + 1])
          : 16,
        epochs: args.includes("--epochs")
          ? parseInt(args[args.indexOf("--epochs") + 1])
          : 3,
        gpu: !args.includes("--cpu"),
      };

      await trainer.train(trainOptions);
      rl.close();
      break;
    }
    case "scan-dataset": {
      // nexus scan-dataset --scanner <id>|--all  → gabung pairs + resolved-gap
      const ScannerDatasetExtractor = require("./tools/ScannerDatasetExtractor");
      const extractor = new ScannerDatasetExtractor(
        path.resolve(__dirname, ".."),
      );
      const all = args.includes("--all");
      const sid = args.includes("--scanner")
        ? args[args.indexOf("--scanner") + 1]
        : null;
      if (!all && !sid) {
        console.log(
          `Usage: nexus scan-dataset --scanner <${ScannerDatasetExtractor.SCANNER_IDS.join("|")}>|--all`,
        );
        rl.close();
        break;
      }
      const results = all
        ? await extractor.extractAll()
        : { [sid]: await extractor.extract(sid) };
      for (const [id, res] of Object.entries(results)) {
        console.log(
          `🧬 ${id}: ${res.records} sampel → ${path.relative(process.cwd(), res.datasetPath).replace(/\\/g, "/")}` +
            (res.records
              ? ` (${Object.entries(res.bySource)
                  .map(([s, n]) => `${s}=${n}`)
                  .join(", ")})`
              : " — flywheel masih kosong, jalankan audit dengan NEXUS_SCANNER_LLM=1"),
        );
      }
      rl.close();
      break;
    }
    case "guard-dataset": {
      // nexus guard-dataset → promosikan pairs rusak→terperbaiki guard
      // (logs/guard-telemetry/pairs.jsonl) ke memory/datasets/guard-fixes.jsonl.
      // Idempoten; juga dijalankan otomatis di akhir KnowledgePhase tiap regen.
      const GuardPairsExtractor = require("./tools/GuardPairsExtractor");
      const gex = new GuardPairsExtractor(path.resolve(__dirname, ".."));
      const gres = await gex.extract();
      console.log(
        `🔩 guard-fixes: ${gres.records} sampel unik (dari ${gres.scanned} pasangan mentah) → ${path
          .relative(process.cwd(), gres.datasetPath)
          .replace(/\\/g, "/")}` +
          (gres.records
            ? ""
            : " — pairs.jsonl masih kosong; jalankan loop regenerate dulu"),
      );
      rl.close();
      break;
    }
    case "guard-forge-dataset": {
      // FIX#41 nexus guard-forge-dataset → komposisi dataset latih LoRA
      // guard-forge: guard-fixes.jsonl (boleh di-refresh dr pairs) + descriptor
      // proposals.jsonl yang lolos validator (accepted/needs-review).
      const GFE = require("./tools/GuardForgeDatasetExtractor");
      const gfe = new GFE(path.resolve(__dirname, ".."));
      const fres = await gfe.extract({
        refreshGuardFixes: args.includes("--refresh"),
      });
      console.log(
        `⚒️ guard-forge: ${fres.records} record (guard-fixes=${fres.fromGuardFixes}, proposals=${fres.fromProposals}) → ${path
          .relative(process.cwd(), fres.datasetPath)
          .replace(/\\/g, "/")}` +
          (fres.records
            ? ""
            : " — belum ada bahan; jalankan loop regen + harness propose"),
      );
      rl.close();
      break;
    }
    case "harness": {
      // nexus harness <status|probe|propose|compose|adopt> [args]
      // Loop refinement offline (adaptasi google-research/harness2): kontrast dari
      // logs/guard-telemetry -> Probe deterministik -> usulan LLM (opt-in) ->
      // compose -> adopsi human-gated. Tidak pernah menyentuh sandbox.
      const HarnessLoop = require("./core/harness");
      const HarnessManifest = require("./core/harness/HarnessManifest");
      const hFlag = (name) =>
        args.includes(name) ? args[args.indexOf(name) + 1] : null;
      const hFilter = {};
      for (const key of ["project", "pipeline", "guard", "since"]) {
        const v = hFlag(`--${key}`);
        if (v) hFilter[key] = v;
      }
      const hLimit = hFlag("--limit");
      if (hLimit) hFilter.limit = parseInt(hLimit, 10) || undefined;
      const loop = new HarnessLoop({ rootPath: path.resolve(flags.root) });
      const sub = args[1] && !args[1].startsWith("-") ? args[1] : "status";

      if (sub === "status") {
        const st = loop.status(hFilter);
        console.log(
          `\n🔁 harness v${st.harnessVersion} — digest ${st.harnessDigest}  ` +
            `(${st.guardCount} guard: ${st.enabledCount} ON / ${st.disabledCount} OFF)`,
        );
        console.log(
          `   korpus kontrast: ${st.contrastRecords} pasangan → ${st.uniqueDefects} defect unik` +
            ` | proposals tercatat: ${st.proposals}`,
        );
        const top = (st.defectsPerGuard || []).slice(0, 10);
        if (top.length) {
          console.log("   defect terbanyak per guard:");
          for (const d of top)
            console.log(`     ${String(d.hits).padStart(5)}  ${d.guard}`);
        }
        const firing = (st.topFiring || []).slice(0, 5);
        if (firing.length) {
          console.log("   fire-rate tertinggi (guard-telemetry harian):");
          for (const f of firing)
            console.log(
              `     ${String(f.fired).padStart(5)}  ${f.key}  (rate ${f.rate})`,
            );
        }
        if (!st.uniqueDefects) {
          console.log(
            "   korpus kosong — jalankan loop regenerate biasa dulu supaya pairs.jsonl terisi.",
          );
        }
      } else if (sub === "probe") {
        const file = args[2];
        if (!file || file === "--example") {
          const tmp = HarnessLoop.exampleDescriptor();
          if (!file) {
            console.log(
              "Usage: nexus harness probe <descriptor.json> [--pipeline X] [--limit N]\n" +
                "Descriptor contoh:\n" +
                JSON.stringify(tmp, null, 2),
            );
            rl.close();
            break;
          }
          console.log(JSON.stringify(tmp, null, 2));
        } else {
          let descriptor;
          try {
            descriptor = loop.readDescriptor(path.resolve(file));
          } catch (err) {
            console.error(`❌ descriptor ditolak: ${err.message}`);
            rl.close();
            process.exitCode = 1;
            break;
          }
          const { scorecard, corpusSize } = loop.probeDescriptor(
            descriptor,
            hFilter,
          );
          console.log(
            `\n🔬 probe "${descriptor.id}" atas ${corpusSize} kontras (harness ${HarnessManifest.digest8()})`,
          );
          loop.printScorecard(scorecard);
        }
      } else if (sub === "propose") {
        const res = await loop.propose({
          k: parseInt(hFlag("--k"), 10) || 2,
          filter: hFilter,
        });
        if (!res.gated) {
          console.log(
            "💡 NEXUS_HARNESS_LLM tidak diset -> dry-run (NOL panggilan model).\n" +
              "   Kandidat yang AKAN diusulkan (cluster kontrak teratas):",
          );
          for (const p of res.plan) {
            console.log(
              `     hits=${String(p.hits).padStart(4)}  ${p.guard}  ` +
                `prompt=${p.promptChars}ch ${p.withinBudget ? "✓" : "✗ over budget"}` +
                `  [${p.pipeline}]`,
            );
          }
          if (!res.plan.length)
            console.log("     (korpus kosong — tidak ada cluster)");
          console.log(
            "   Aktifkan dengan: NEXUS_HARNESS_LLM=1 nexus harness propose",
          );
        } else {
          console.log(
            `💡 ${res.records.length} cluster diproses → ${loop.proposalsFile().replace(/\\/g, "/")}`,
          );
        }
      } else if (sub === "compose") {
        const out = loop.compose({ k: parseInt(hFlag("--k"), 10) || 3 });
        console.log(
          `🧱 compose: ${out.accepted} kandidat (status candidate) + ` +
            `${out.rejected} ditolak → ${out.docPath ? path.relative(process.cwd(), out.docPath).replace(/\\/g, "/") : "(gagal tulis)"}`,
        );
        for (const c of out.doc.candidates) {
          console.log(
            `   • ${c.id} — adopt dengan: nexus harness adopt ${c.id}`,
          );
        }
      } else if (sub === "adopt") {
        const id = args[2];
        if (!id || id.startsWith("-")) {
          console.log(
            "Usage: nexus harness adopt <id> [--apply]  (default DRY-RUN)",
          );
          rl.close();
          break;
        }
        const res = loop.adopt(id, { apply: args.includes("--apply") });
        console.log(
          res.applied
            ? `✅ ${id} DIADOPSI (tulis nyata):\n` +
                res.written
                  .map((w) => `   → ${w.replace(/\\/g, "/")}`)
                  .join("\n")
            : res.dryRun
              ? `📋 DRY-RUN ${id} — tidak ada yang ditulis. Checklist adopsi:`
              : `⛔ ${id} ditolak:`,
        );
        for (const line of res.checklist || []) console.log(`   [ ] ${line}`);
        if (res.applied)
          console.log(
            res.lessonPromoted
              ? `   ✅ lesson candidate → verified (bukti: ${res.evidenceRef})`
              : "   ℹ️  lesson candidate tidak ditemukan/belum di-cap — adopsi guard tetap sah",
          );
        if (res.blockers && res.blockers.length) {
          console.log("   ⛔ blocker:");
          for (const b of res.blockers) console.log(`     - ${b}`);
          if (!res.applied) process.exitCode = 1;
        } else if (res.reason) {
          // kandidat tidak ada di proposals.jsonl -> sampaikan alasannya,
          // bukan header "ditolak" kosong yang membuat CLI terlihat rusak.
          console.log(`   ℹ️  ${res.reason}`);
          console.log(
            "   Jalankan lebih dulu: nexus harness propose lalu nexus harness compose",
          );
          process.exitCode = 1;
        }
        if (res.applied)
          console.log(
            "\n   ⚠️  Wajib: bump kunci count roster guard di tests/TDD/GuardRegistry.test.js" +
              " lalu jalankan bun tests/TDD/runner.js.",
          );
      } else {
        console.log(
          "Usage: nexus harness <status|probe|propose|compose|adopt>\n" +
            "  status                       digest harness + korpus kontrast\n" +
            "  probe <descriptor.json>      skor coverage/false-positive/redundancy\n" +
            "  propose [--k N]              usulan guard (opt-in NEXUS_HARNESS_LLM=1)\n" +
            "  compose [--k N]              proposal + stub staging + lesson candidate\n" +
            "  adopt <id> [--apply]         adopsi human-gated (default dry-run)",
        );
      }
      rl.close();
      break;
    }
    case "scan-train": {
      // nexus scan-train --scanner <id> [--rank 16] [--epochs 3] [--dry-run] [--cpu]
      const ModelTrainer2 = require("./core/ModelTrainer");
      const trainer2 = new ModelTrainer2(path.resolve(__dirname, ".."));
      const sid2 = args.includes("--scanner")
        ? args[args.indexOf("--scanner") + 1]
        : null;
      if (!sid2) {
        const { SCANNER_IDS } = require("./tools/ScannerDatasetExtractor");
        console.log(
          `Usage: nexus scan-train --scanner <${SCANNER_IDS.join("|")}> [--dry-run]`,
        );
        rl.close();
        break;
      }
      const plan = trainer2.resolveScanTrainPlan({
        scannerId: sid2,
        rank: args.includes("--rank")
          ? parseInt(args[args.indexOf("--rank") + 1])
          : 16,
        epochs: args.includes("--epochs")
          ? parseInt(args[args.indexOf("--epochs") + 1])
          : 3,
        baseModel: args.includes("--base-model")
          ? args[args.indexOf("--base-model") + 1]
          : undefined,
      });
      if (args.includes("--dry-run")) {
        console.log("🗒️  RENCANA SCAN-TRAIN (tidak ada yang dijalankan):");
        for (const [k, v] of Object.entries(plan)) {
          console.log(`   ${k.padEnd(12)}: ${v}`);
        }
        console.log(
          "   ⚠️ Train nyata butuh Python+Unsloth & waktu panjang di Vega 8 — pakai Colab (nexus dataset).",
        );
        rl.close();
        break;
      }
      await trainer2.train({
        ...plan,
        scannerId: sid2,
        gpu: !args.includes("--cpu"),
      });
      rl.close();
      break;
    }
    case "vault": {
      console.log("\x1b[36m%s\x1b[0m", "\n🏛️ NEXUS Obsidian Vault Status");
      console.log("==========================================");
      const vStats = await engine.obsidianBridge.getVaultStats();
      if (!vStats.connected) {
        console.log(
          "\x1b[33m%s\x1b[0m",
          `⚠️ Vault is not connected or path not found: ${vStats.vaultPath}`,
        );
        console.log("Pastikan konfigurasi .nexus-vault.json sudah sesuai.");
      } else {
        console.log(`📍 Vault Path    : ${vStats.vaultPath}`);
        console.log(`🔗 Connection    : \x1b[32mACTIVE / CONNECTED\x1b[0m`);
        console.log("\n📁 BLUEPRINT Folders:");
        console.log(
          `   ├─ 🆕 new/        : ${vStats.blueprints.new} blueprints`,
        );
        console.log(
          `   ├─ 📦 archive/    : ${vStats.blueprints.archive} historical versions`,
        );
        console.log(
          `   ├─ 🚀 100 project/: ${vStats.blueprints["100_project"]} active sandbox blueprints`,
        );
        console.log(
          `   └─ 🤖 3 qwen/     : ${vStats.blueprints["3_qwen"]} model dataset entries`,
        );
        console.log(
          `   📊 Total Files    : ${vStats.blueprints.total} blueprints`,
        );
        console.log("\n🧪 CUDA / Colab Training Dataset:");
        console.log(
          `   ├─ Samples Count  : ${vStats.dataset.samples} conversations`,
        );
        console.log(
          `   ├─ File Size      : ${(vStats.dataset.jsonlBytes / 1024).toFixed(1)} KB`,
        );
        console.log(
          `   └─ Colab Ready    : ${vStats.dataset.colabReady ? "\x1b[32mYES\x1b[0m" : "\x1b[33mNO (Belum ada data)\x1b[0m"}`,
        );
        console.log("\n🧠 Self-Correction Knowledge:");
        console.log(
          `   └─ Lessons Stored : ${vStats.lessonsCount} files in NEXUS Update/Lessons/`,
        );
      }
      console.log("==========================================\n");
      rl.close();
      break;
    }
    case "dataset": {
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n📊 NEXUS CUDA Training Dataset Analytics",
      );
      console.log("==========================================");
      const bpVault = engine.obsidianBridge.getBlueprintVaultPath();
      const jsonlPath = bpVault
        ? path.join(bpVault, "3 qwen", "colab_cuda_training_dataset.jsonl")
        : null;

      if (jsonlPath && (await fs.pathExists(jsonlPath))) {
        const content = await fs.readFile(jsonlPath, "utf8");
        const lines = content.split("\n").filter((l) => l.trim());
        const totalChars = content.length;
        const estTokens = Math.round(totalChars / 4);

        console.log(`📍 Dataset Path   : ${jsonlPath}`);
        console.log(
          `📦 Format         : JSONL (ChatML / OpenAI / LLaMA-3 Format)`,
        );
        console.log(
          `🎯 Target Platform: Google Colab + CUDA (Unsloth / Axolotl / LoRA)`,
        );
        console.log(`📝 Total Samples  : ${lines.length} conversations`);
        console.log(
          `🔤 Approx Tokens  : ~${estTokens.toLocaleString()} tokens`,
        );
        console.log(`💾 Disk Size      : ${(totalChars / 1024).toFixed(1)} KB`);
        console.log("\n🚀 Cara Training di Google Colab:");
        console.log(
          "   1. Buka file colab_cuda_training_dataset.jsonl di vault.",
        );
        console.log(
          "   2. Upload ke Google Colab runtime GPU (T4 / A100 / L4).",
        );
        console.log(
          "   3. Load dengan Unsloth: `FastLanguageModel.from_pretrained('Qwen/Qwen2.5-Coder-3B-Instruct')`.",
        );
      } else {
        console.log(
          "⚠️ Dataset belum terisi. Jalankan sandbox: `nexus sandbox` untuk generate data.",
        );
      }
      console.log("==========================================\n");
      rl.close();
      break;
    }
    case "colab": {
      // nexus colab [--general | --scanner <id> | --all] [--rank N] [--epochs E] [--base-model x.gguf]
      // Merakit BAHAN siap-Colab per target (dataset + recipe + notebook +
      // UPLOAD.md) lalu BERHENTI — training dieksekusi user di Colab (Vega 8
      // tak sanggup train). Aditif penuh: tak menyentuh train/scan-train.
      const ColabBundle = require("./tools/ColabBundle");
      const SDE = require("./tools/ScannerDatasetExtractor");
      const DatasetExtractor2 = require("./tools/DatasetExtractor");
      const ModelTrainer3 = require("./core/ModelTrainer");
      const cRoot = path.resolve(__dirname, "..");
      const bundle = new ColabBundle(cRoot);
      const trainer3 = new ModelTrainer3(cRoot);

      const cRank = args.includes("--rank")
        ? parseInt(args[args.indexOf("--rank") + 1])
        : undefined;
      const cEpochs = args.includes("--epochs")
        ? parseInt(args[args.indexOf("--epochs") + 1])
        : undefined;
      const cBase = args.includes("--base-model")
        ? args[args.indexOf("--base-model") + 1]
        : undefined;

      const targets = [];
      if (args.includes("--all")) {
        targets.push("general", ...SDE.SCANNER_IDS);
      } else {
        if (args.includes("--general")) targets.push("general");
        if (args.includes("--scanner")) {
          targets.push(args[args.indexOf("--scanner") + 1]);
        }
      }
      if (!targets.length) {
        console.log(
          `Usage: nexus colab --general | --scanner <${SDE.SCANNER_IDS.join("|")}> | --all [--rank N] [--epochs E] [--base-model x.gguf]`,
        );
        rl.close();
        break;
      }
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n📦 NEXUS COLAB BUNDLE — bahan siap-unggah (train di Colab, bukan lokal)",
      );
      for (const target of targets) {
        let datasetPath = null;
        let recipe = null;
        if (target === "general") {
          // DatasetExtractor (sudah menyertakan sumber nalar-gen saat flag ON)
          // menulis nexus-sft-dataset.jsonl — pakai ulang, jangan bikin formula.
          try {
            await new DatasetExtractor2(cRoot).extract();
          } catch (e) {
            console.warn(`   ⚠️ extract umum dilewati: ${e.message}`);
          }
          datasetPath = path.join(
            cRoot,
            "memory",
            "datasets",
            "nexus-sft-dataset.jsonl",
          );
          recipe = bundle.buildRecipe({
            target,
            baseModel: cBase,
            rank: cRank,
            epochs: cEpochs,
          });
        } else {
          const res = await new SDE(cRoot).extract(target);
          datasetPath = res.datasetPath;
          // SATU sumber kebenaran hyperparam: reuse resolveScanTrainPlan.
          const plan = trainer3.resolveScanTrainPlan({
            scannerId: target,
            rank: cRank || 16,
            epochs: cEpochs || 3,
            baseModel: cBase,
          });
          recipe = bundle.buildRecipe({
            target,
            baseModel: plan.baseModel,
            rank: plan.rank,
            epochs: plan.epochs,
          });
        }
        const out = await bundle.assemble({ target, datasetPath, recipe });
        console.log(
          `📦 colab/${target}: ${out.records} sampel → ${path
            .relative(process.cwd(), out.dir)
            .replace(/\\/g, "/")}` +
            (out.records
              ? ""
              : " — flywheel masih kosong (recipe+notebook tetap dibuat)"),
        );
      }
      console.log(
        "\n🧭 Buka folder → unggah .jsonl + jalankan train_nexus_lora.ipynb di Colab GPU → unduh GGUF → models/.\n",
      );
      rl.close();
      break;
    }
    case "blueprint": {
      const projectName = args[1];
      const bpVault = engine.obsidianBridge.getBlueprintVaultPath();

      // ── BATCH: nexus blueprint --all [--section N] [--regenerate]
      //            [--thin | --leaked | --below N | --only a,b]
      // Membuat blueprint untuk seluruh project di katalog sandbox
      // (tests/TDD/sandbox-projects-catalog.js, 100 project) SEBELUM sandbox
      // jalan, supaya `nexus sandbox` nanti langsung punya acuan arsitektur
      // dan bisa fokus generate code. Blueprint yang sudah ada (cache global
      // memory/operational/blueprints) di-skip → resume-friendly: kalau
      // proses berhenti di tengah, jalankan ulang perintah yang sama untuk
      // melanjutkan. --regenerate memaksa bangun ulang semua.
      if (args.includes("--all")) {
        // SUMBER data project (bukan katalog yang menormalkan jadi nama saja) —
        // supaya jobs ikut membawa tags/judul/description utk seed README yang
        // identik dengan STEP 5 sandbox → hash README cocok lintas jalur.
        const dynamic = require("../tests/TDD/100-projects-data.js");
        const secIdx = args.indexOf("--section");
        const onlySection =
          secIdx !== -1 && args[secIdx + 1] ? Number(args[secIdx + 1]) : null;
        if (secIdx !== -1 && (!onlySection || !dynamic[onlySection])) {
          console.log(
            `\x1b[31m❌ Section ${onlySection} tidak ada di katalog (1-10).\x1b[0m`,
          );
          rl.close();
          break;
        }
        const sandboxesDir = path.join(process.cwd(), "tests", "sandboxes");
        const jobs = [];
        for (const [sid, cfg] of Object.entries(dynamic)) {
          if (onlySection && Number(sid) !== onlySection) continue;
          const secTags = cfg.tags || [];
          const sectionDesc = cfg.title || `Section ${sid}`;
          const label = sectionDesc.replace(/^Section\s+\d+:\s*/i, "");
          for (const p of cfg.projects || []) {
            const name = typeof p === "string" ? p : p.name;
            const tags = p && p.tags ? p.tags : secTags;
            const description = p && p.description ? p.description : "";
            jobs.push({
              section: Number(sid),
              label,
              name,
              tags,
              sectionDesc,
              description,
            });
          }
        }
        console.log(
          "\x1b[36m%s\x1b[0m",
          `\n🏗️ BATCH BLUEPRINT — ${jobs.length} project` +
            (onlySection ? ` (section ${onlySection})` : "") +
            `. ${flags.regenerate ? "Force regenerate semua." : "Yang sudah ter-cache dilewati (resume)."}`,
        );
        // ✂️ P3 FILTER BIAYA — inference lokal mahal (±2,9 menit/project terukur
        // di Vega 8), jadi hanya project yang memang perlu yang dibayar:
        //   --only a,b   daftar nama eksplisit (selalu ikut, apapun isinya)
        //   --thin       hanya yang model domain-nya < MIN_DOMAIN_MODELS (P2)
        //   --shallow    hanya yang punya model berkolom < MIN_COLUMNS_PER_MODEL (kedalaman)
        //   --leaked     hanya yang masih menyimpan token SLOT `<<…>>`
        //   --below N    hanya yang skor harness-nya < N (dihitung in-process)
        // Tanpa flag apa pun perilaku lama tetap: semua project di daftar.
        const onlyIdxP3 = args.indexOf("--only");
        const onlyList =
          onlyIdxP3 !== -1 && args[onlyIdxP3 + 1]
            ? String(args[onlyIdxP3 + 1])
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
            : null;
        const belowIdx = args.indexOf("--below");
        const belowScore = belowIdx !== -1 ? Number(args[belowIdx + 1]) : null;
        if (belowIdx !== -1 && !(belowScore > 0)) {
          console.log(
            "\x1b[31m❌ --below butuh angka skor, contoh: --below 60.\x1b[0m",
          );
          rl.close();
          break;
        }
        const wantThin = args.includes("--thin");
        const wantShallow = args.includes("--shallow");
        const wantLeaked = args.includes("--leaked");
        let selected = jobs;
        if (
          onlyList ||
          wantThin ||
          wantShallow ||
          wantLeaked ||
          belowScore !== null
        ) {
          const { findPlaceholderLeaks } = require("./core/guards/blueprint");
          const { scoreBlueprint } = require("../scripts/blueprint_score.js");
          const {
            isThinBlueprint,
            isShallowBlueprint,
          } = require("./core/blueprintHints");
          const kept = [];
          const dropped = [];
          for (const job of jobs) {
            if (onlyList && !onlyList.includes(job.name)) continue;
            if (!onlyList) {
              const cPath = path.join(
                process.cwd(),
                "memory",
                "operational",
                "blueprints",
                `${job.name}.json`,
              );
              let cached = null;
              if (await fs.pathExists(cPath)) {
                try {
                  cached = await fs.readJson(cPath);
                } catch (_) {
                  cached = null;
                }
              }
              if (!cached) {
                // Belum ada cache: --leaked tidak relevan, sisanya memang perlu dibuat.
                if (wantLeaked) {
                  dropped.push(`${job.name} (bersih)`);
                  continue;
                }
                kept.push(job);
                continue;
              }
              if (wantThin && !isThinBlueprint(cached)) {
                dropped.push(`${job.name} (tidak tipis)`);
                continue;
              }
              if (wantShallow && !isShallowBlueprint(cached)) {
                dropped.push(`${job.name} (tidak dangkal)`);
                continue;
              }
              if (wantLeaked && !findPlaceholderLeaks(cached).length) {
                dropped.push(`${job.name} (tidak bocor)`);
                continue;
              }
              if (
                belowScore !== null &&
                scoreBlueprint(cached, job.name).total >= belowScore
              ) {
                dropped.push(`${job.name} (skor cukup)`);
                continue;
              }
            }
            kept.push(job);
          }
          selected = kept;
          const label = [
            onlyList ? `--only(${onlyList.length})` : null,
            wantThin ? "--thin" : null,
            wantShallow ? "--shallow" : null,
            wantLeaked ? "--leaked" : null,
            belowScore !== null ? `--below ${belowScore}` : null,
          ]
            .filter(Boolean)
            .join(" ");
          console.log(
            "\x1b[36m%s\x1b[0m",
            `✂️ Filter ${label}: ${selected.length}/${jobs.length} project dipilih` +
              (selected.length
                ? ` — estimasi ±${Math.round(selected.length * 4)} menit inference (226–268 detik/project terukur di Vega 8)`
                : ""),
          );
          if (dropped.length)
            console.log(
              "\x1b[90m   dilewati: " +
                dropped.slice(0, 12).join(", ") +
                (dropped.length > 12 ? ` +${dropped.length - 12}` : "") +
                `\x1b[0m`,
            );
          if (!selected.length) {
            console.log(
              "\x1b[33mTidak ada project yang cocok dengan filter — tidak ada inference dijalankan.\x1b[0m\n",
            );
            rl.close();
            break;
          }
        }
        console.log(
          "⏳ via model lokal — ini bisa lama. Ctrl+C kapan pun aman: hasil yang sudah jadi tidak hilang.\n",
        );
        let done = 0;
        let skipped = 0;
        let failed = 0;
        // 🛡️ Shape gate P0: blueprint cacat DITOLAK (tidak masuk cache). Ini
        // bukan "gagal teknis" — harus tampil sendiri di ringkasan supaya batch
        // resume-friendly tidak dianggap "sudah beres".
        let rejected = 0;
        // 📐 P4: skor mutu hasil batch (rata-rata di ringkasan) + pemisahan alasan
        // tolak, supaya "ditolak gerbang mutu" tidak tertukar dengan "cacat bentuk".
        const scores = [];
        let keptBetter = 0;
        let idx = 0;
        for (const job of selected) {
          idx++;
          const tag = `[${idx}/${selected.length}] ${job.name}`;
          try {
            const targetRoot = path.join(sandboxesDir, job.name);
            const readmePath = path.join(targetRoot, "README.md");
            // Seed README ringan bila belum ada — format mengikuti STEP 5
            // SandboxProjectSetup supaya blueprintApp mengenali penanda
            // "Generated by Nexus" dan domain context-nya konsisten.
            if (!(await fs.pathExists(readmePath))) {
              await fs.ensureDir(targetRoot);
              // Template TUNGGAL sama persis dgn STEP 5 SandboxProjectSetup, jadi
              // md5(README) yang mengunci cache blueprintApp identik antar jalur →
              // blueprint hasil --all langsung cache-HIT saat `nexus sandbox`.
              const readme = buildSandboxReadme({
                projectName: job.name,
                tags: job.tags || [],
                sectionDesc: job.sectionDesc || `Section ${job.section}`,
                description: job.description || "",
              });
              await fs.writeFile(readmePath, readme);
            }
            // Skip hemat: tanpa --regenerate, kalau cache global sudah ada
            // DAN NEXUS_BLUEPRINT.json lokal sudah ada → tidak panggil LLM.
            const cachePath = path.join(
              process.cwd(),
              "memory",
              "operational",
              "blueprints",
              `${job.name}.json`,
            );
            if (
              !flags.regenerate &&
              (await fs.pathExists(cachePath)) &&
              (await fs.pathExists(
                path.join(targetRoot, "NEXUS_BLUEPRINT.json"),
              ))
            ) {
              skipped++;
              console.log(`\x1b[90m   ⏭️  ${tag} — sudah ada (skip)\x1b[0m`);
              continue;
            }
            // Engine baru per project (pola sama dengan --regenerate di atas):
            // rootPath = folder sandbox, global cache tetap resolve ke repo.
            // PENTING: NexusEngine → Orchestrator mendaftarkan listener ke
            // EventBus singleton. Karena batch ini membuat >50 engine dalam satu
            // proses, listener "hantu" dari project lama akan menumpuk dan
            // memicu MaxListenersExceededWarning (+ memori bocor). Karena itu
            // orchestrator.engine dihancurkan (destroy) di finally tiap project.
            let bpEngine = null;
            try {
              bpEngine = new NexusEngine({
                rootPath: targetRoot,
                preloadModel: false,
              });
              const bpRes = await bpEngine.blueprintApp({
                mode: "learning",
                allowSensitive: true,
                forceRegen: flags.regenerate,
              });
              if (bpRes && bpRes.rejected) {
                rejected++;
                const why = String((bpRes.problems || []).join("; ")).slice(
                  0,
                  140,
                );
                const gate = bpRes.reason === "low-score" ? "quality" : "shape";
                console.log(
                  `\x1b[33m   ⛔ ${tag} — DITOLAK ${gate} gate: ${why}\x1b[0m`,
                );
              } else {
                done++;
                if (typeof bpRes?.score === "number") scores.push(bpRes.score);
                if (bpRes?.keptBetter) keptBetter++;
                console.log(
                  `\x1b[32m   ✅ ${tag} — blueprint dibuat${
                    typeof bpRes?.score === "number"
                      ? ` (skor ${bpRes.score}/100${
                          bpRes.keptBetter ? ", kept-better" : ""
                        })`
                      : ""
                  }\x1b[0m`,
                );
              }
            } finally {
              // Lepas semua listener EventBus yang didaftarkan orchestrator
              // engine ini supaya jumlah listener tidak bertambah lintas project.
              try {
                bpEngine?.orchestrator?.destroy?.();
              } catch (_) {}
            }
          } catch (err) {
            failed++;
            console.log(
              `\x1b[31m   ❌ ${tag} — ${String(err.message).slice(0, 120)}\x1b[0m`,
            );
          }
          // Cooldown singkat antar project biar RAM/CPU sempat napas
          await new Promise((r) => setTimeout(r, 1000));
        }
        console.log(
          "\x1b[36m%s\x1b[0m",
          `\n📊 Batch selesai: ${done} dibuat, ${skipped} dilewati (sudah ada), ${rejected} ditolak (gerbang bentuk/mutu), ${failed} gagal.`,
        );
        if (scores.length) {
          const avg = (
            scores.reduce((a, b) => a + b, 0) / scores.length
          ).toFixed(1);
          const min = Math.min(...scores);
          console.log(
            "\x1b[36m%s\x1b[0m",
            `📐 Rata-rata skor mutu batch ini: ${avg}/100 (terendah ${min}, ambang terima ${MIN_BLUEPRINT_SCORE})${
              keptBetter
                ? ` — ${keptBetter} hasil kept-better (mutu lama lebih baik, cache tidak dimundurkan)`
                : ""
            }.`,
          );
        }
        if (rejected > 0) {
          console.log(
            "⛔ Yang ditolak TIDAK ditulis ke cache — lihat logs/blueprint-rejects.json, lalu perbaiki prompt/README dan jalankan ulang dengan --regenerate.",
          );
        }
        console.log(
          "💡 Blueprint tersimpan: memory/operational/blueprints/<nama>.json + tests/sandboxes/<nama>/NEXUS_BLUEPRINT.json\n",
        );
        rl.close();
        break;
      }

      if (!projectName) {
        console.log(
          "\x1b[36m%s\x1b[0m",
          "\n📋 Available Blueprints in Vault (new/):",
        );
        if (bpVault) {
          const newDir = path.join(bpVault, "new");
          if (await fs.pathExists(newDir)) {
            const files = (await fs.readdir(newDir)).filter((f) =>
              f.endsWith(".json"),
            );
            if (files.length === 0) {
              console.log("   (Belum ada blueprint di folder new/)");
            } else {
              files.forEach((f) =>
                console.log(`   📄 ${f.replace(".json", "")}`),
              );
            }
          }
        }
        console.log(
          "\n💡 Untuk melihat detail arsitektur: nexus blueprint <nama_project>\n",
        );
      } else {
        // --regenerate: bangun ULANG blueprint JSON project ini (bypass semua
        // cache) lalu jatuh ke preview di bawah. Engine baru menunjuk ke folder
        // sandbox supaya blueprintApp membaca README & menulis NEXUS_BLUEPRINT.json
        // di project yang benar; getEngineRoot() tetap resolve ke repo (cache global).
        if (flags.regenerate) {
          const sandboxPath = path.join(
            process.cwd(),
            "tests",
            "sandboxes",
            projectName,
          );
          const targetRoot = (await fs.pathExists(sandboxPath))
            ? sandboxPath
            : path.resolve(process.cwd(), projectName);
          if (!(await fs.pathExists(path.join(targetRoot, "README.md")))) {
            console.log(
              `\x1b[31m❌ Project "${projectName}" tidak ditemukan (README.md tidak ada) di: ${targetRoot}\x1b[0m`,
            );
            console.log(
              `   Pastikan project sudah di-scaffold, atau jalankan: nexus sandbox --section N --project ${projectName}`,
            );
            rl.close();
            break;
          }
          console.log(
            `\x1b[36m🔄 Regenerating blueprint untuk "${projectName}" (force — semua cache dilewati)...\x1b[0m`,
          );
          const regenEngine = new NexusEngine({
            rootPath: targetRoot,
            preloadModel: false,
          });
          const regenRes = await regenEngine.blueprintApp({
            mode: "learning",
            allowSensitive: true,
            forceRegen: true,
          });
          if (regenRes && regenRes.rejected) {
            console.log(
              `\x1b[33m⛔ Blueprint DITOLAK oleh shape gate — tidak ditulis ke cache:\x1b[0m`,
            );
            (regenRes.problems || []).forEach((p) => console.log(`   • ${p}`));
            console.log(
              `   📥 Dikarantina di logs/blueprint-rejects.json. Perbaiki sumber generate (prompt/README), lalu ulangi dengan --regenerate.`,
            );
            rl.close();
            break;
          }
          console.log(
            `\x1b[32m✅ Blueprint dibuat ulang. Preview terbaru:\x1b[0m`,
          );
        }
        let bpFile = bpVault
          ? path.join(bpVault, "new", `${projectName}.json`)
          : null;
        if (!bpFile || !(await fs.pathExists(bpFile))) {
          bpFile = path.join(
            process.cwd(),
            "tests",
            "sandboxes",
            projectName,
            "NEXUS_BLUEPRINT.json",
          );
        }
        if (!bpFile || !(await fs.pathExists(bpFile))) {
          bpFile = path.join(
            process.cwd(),
            "memory",
            "operational",
            "blueprints",
            `${projectName}.json`,
          );
        }

        if (await fs.pathExists(bpFile)) {
          const bp = await fs.readJson(bpFile);
          console.log(
            "\x1b[36m%s\x1b[0m",
            `\n🏗️ Blueprint Preview: ${bp.project_name || projectName}`,
          );
          console.log("==========================================");
          console.log(`📦 Models         : ${(bp.models || []).join(", ")}`);
          console.log(
            `🗄️ Migrations      : ${(bp.migrations || []).join(", ")}`,
          );
          console.log(
            `⚡ Livewire UI    : ${(bp.livewire_components || []).join(", ")}`,
          );
          console.log(`🌐 Routes         : ${(bp.routes || []).join(", ")}`);
          console.log(`🌱 Seeders        : ${(bp.seeders || []).join(", ")}`);
          console.log(`🏭 Factories      : ${(bp.factories || []).join(", ")}`);
          if (bp.relationships && bp.relationships.length > 0) {
            console.log("🔗 Relationships  :");
            bp.relationships.forEach((r) =>
              console.log(`   - ${r.model} --[${r.type}]--> ${r.target}`),
            );
          }
          console.log("==========================================\n");
        } else {
          console.log(
            `❌ Blueprint untuk project "${projectName}" tidak ditemukan.`,
          );
        }
      }
      rl.close();
      break;
    }
    case "lessons": {
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n🧠 NEXUS Self-Correction Lessons & Wisdom",
      );
      console.log("==========================================");
      const lessonDir = engine.obsidianBridge.isActive()
        ? path.join(engine.obsidianBridge.getUpdateVaultPath(), "Lessons")
        : null;

      const localDir = engine.knowledgePath;
      const fg = require("fast-glob");

      const localLessons = await fg("**/NEXUS_LESSON_*.md", {
        cwd: localDir.replace(/\\/g, "/"),
        onlyFiles: true,
      });

      console.log(`📁 Local Memory Lessons   : ${localLessons.length} files`);
      localLessons
        .slice(0, 10)
        .forEach((f) => console.log(`   📄 ${path.basename(f)}`));

      if (lessonDir && (await fs.pathExists(lessonDir))) {
        const vaultLessons = (await fs.readdir(lessonDir)).filter((f) =>
          f.endsWith(".md"),
        );
        console.log(
          `\n🔗 Obsidian Vault Lessons: ${vaultLessons.length} files`,
        );
        vaultLessons.slice(0, 10).forEach((f) => console.log(`   📄 ${f}`));
      }
      console.log("==========================================\n");
      rl.close();
      break;
    }
    case "research": {
      // Bot Researcher (penyerap ilmu) → tulis artikel ke memory/raw/ lalu distil
      // via Distiller.distillAcademics(). Tidak menyentuh gap bucket.
      //   nexus research --ingest <folder>   serap artikel .md/.txt lokal
      //   nexus research --url <alamat> [--url ...]   fetch-by-URL (IPv4, tanpa key)
      //   nexus research --topic <topik>     cari via penyedia (butuh NEXUS_SEARCH_API)
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n\u{1F50D} NEXUS Researcher — menyerap ilmu dari artikel",
      );
      console.log("==========================================");
      const Researcher = require("./core/Researcher");
      const researcher = new Researcher(path.resolve(flags.root));
      const rIngest = args.includes("--ingest")
        ? args[args.indexOf("--ingest") + 1]
        : null;
      const rUrls = [];
      args.forEach((a, i) => {
        if (a === "--url" && args[i + 1]) rUrls.push(args[i + 1]);
      });
      const rTopic = args.includes("--topic")
        ? args[args.indexOf("--topic") + 1]
        : null;
      if (!rIngest && !rUrls.length && !rTopic) {
        console.log(
          "Pakai salah satu: --ingest <folder> | --url <alamat> [--url ...] | --topic <topik>.",
        );
        rl.close();
        break;
      }
      const rRep = await researcher.run({
        ingest: rIngest,
        urls: rUrls,
        topic: rTopic,
      });
      console.log(
        `Selesai: ${rRep.ingested.length} ingest · ${rRep.fetched.length} fetch · distilled=${rRep.distilled}`,
      );
      console.log("\n");
      rl.close();
      break;
    }
    case "gaps": {
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n\u{1FA79} NEXUS Gap Buckets \u{2014} semua keahlian (payung gaps/)",
      );
      console.log("==========================================");
      const gapLib = require("./tools/lib/gapBucket");
      const gapsRoot = path.join(
        __dirname,
        "..",
        "memory",
        "operational",
        "gaps",
      );
      if (!(await fs.pathExists(gapsRoot))) {
        console.log(
          "Belum ada gap bucket \u2014 folder memory/operational/gaps/ akan terisi otomatis saat audit sandbox berjalan.",
        );
        rl.close();
        break;
      }
      const domains = (await fs.readdir(gapsRoot, { withFileTypes: true }))
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
      if (domains.length === 0) {
        console.log("Folder gaps/ masih kosong.");
        rl.close();
        break;
      }
      let grand = 0;
      for (const dom of domains) {
        const dir = path.join(gapsRoot, dom);
        const files = await fs.readdir(dir);
        const bucketFile = files.find(
          (f) => f.endsWith(".jsonl") && f !== "resolved.jsonl",
        );
        const resolvedFile = files.includes("resolved.jsonl")
          ? "resolved.jsonl"
          : null;
        const mdFile = files.find((f) => f.endsWith(".md"));
        const entries = bucketFile
          ? await gapLib.readJsonl(path.join(dir, bucketFile))
          : [];
        const groups = gapLib.sortGroupsByPriority(
          gapLib.groupEntries(entries, {
            keyOf: (e) => `${e.topic}|${e.kind}`,
          }),
          (a, b) => a.key.localeCompare(b.key),
        );
        const resolvedCount = resolvedFile
          ? (await gapLib.readJsonl(path.join(dir, resolvedFile))).length
          : 0;
        grand += groups.length;
        const projectCount = new Set(entries.map((e) => e.project)).size;
        const badge = groups.length ? "\u{1F534}" : "\u{1F7E2}";
        console.log(
          `${badge} ${dom.padEnd(9)}: ${groups.length} gap terbuka \u00B7 ${projectCount} project \u00B7 ${resolvedCount} ditutup${mdFile ? `  (view: gaps/${dom}/${mdFile})` : ""}`,
        );
      }
      console.log("==========================================");
      console.log(`Total gap terbuka lintas keahlian : ${grand}`);
      console.log(
        "Detail tiap keahlian: buka view .md di memory/operational/gaps/<keahlian>/ (doc & qa juga punya \`nexus doc-gaps\` \u00B7 \`nexus qa-gaps\`).",
      );
      console.log("\n");
      rl.close();
      break;
    }
    case "doc-gaps": {
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n\u{1FAA3} NEXUS Doc/Materi Gap Bucket",
      );
      console.log("==========================================");
      const DOC = require("./tools/scanners/docs-coverage-scanner");
      const bucketPath = path.join(__dirname, "..", DOC.BUCKET_REL);
      if (!(await fs.pathExists(bucketPath))) {
        console.log(
          "Bucket kosong — belum ada materi/doc yang dibutuhkan. (terisi otomatis saat audit sandbox menemukan artefak tak terdokumentasi)",
        );
        rl.close();
        break;
      }
      const raw = await fs.readFile(bucketPath, "utf8");
      const entries = raw
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean);
      const byKey = new Map();
      for (const e of entries) {
        const k = `${e.topic}|${e.kind}`;
        if (!byKey.has(k))
          byKey.set(k, {
            topic: e.topic,
            kind: e.kind,
            projects: new Set(),
            last: e.lastSeen || e.at,
            code: null,
            codeFile: null,
            codeProject: null,
          });
        const g = byKey.get(k);
        g.projects.add(e.project);
        const seen = e.lastSeen || e.at;
        if (seen > g.last) g.last = seen;
        if (e.codeFile && !g.codeFile) {
          g.codeFile = e.codeFile;
          g.codeProject = e.project;
        }
        if (e.code && !g.code) g.code = e.code;
      }
      const groups = [...byKey.values()].sort(
        (a, b) =>
          b.projects.size - a.projects.size || a.topic.localeCompare(b.topic),
      );
      const byKind = {};
      groups.forEach((g) => (byKind[g.kind] = (byKind[g.kind] || 0) + 1));
      // Riwayat gap yang sudah ditutup (dipindah scanner saat audit berikutnya bersih).
      const resolvedPath = path.join(__dirname, "..", DOC.RESOLVED_REL);
      const resolvedCount = (await fs.pathExists(resolvedPath))
        ? (await fs.readFile(resolvedPath, "utf8"))
            .split(/\r?\n/)
            .filter((l) => l.trim()).length
        : 0;
      const { factsSentence } = DOC;
      console.log(`Total entri mentah     : ${entries.length}`);
      console.log(
        `Materi unik dibutuhkan : ${groups.length}  (${Object.entries(byKind)
          .map(([k, v]) => `${k}:${v}`)
          .join(", ")})`,
      );
      console.log(
        `Sudah ditutup          : ${resolvedCount}  (riwayat: gaps/doc/resolved.jsonl)`,
      );
      console.log("------------------------------------------");
      const limit = args.includes("--all") ? groups.length : 30;
      groups.slice(0, limit).forEach((g) => {
        console.log(
          `\u{1F4CC} ${g.topic}  [${g.kind}]  — dibutuhkan di ${g.projects.size} project: ${[
            ...g.projects,
          ]
            .slice(0, 6)
            .join(", ")}${g.projects.size > 6 ? ", \u2026" : ""}`,
        );
        // Baris detail: APA yang harus ditulis + DI MANA kodenya + kapan terakhir dicek.
        const what = factsSentence(g.kind, g.code);
        const where = g.codeFile ? `${g.codeProject}/${g.codeFile}` : null;
        const detail = [
          what ? `harus dijelaskan: ${what}` : null,
          where,
          `terakhir dicek ${String(g.last).slice(0, 10)}`,
        ]
          .filter(Boolean)
          .join("  |  ");
        console.log(`   └ ${detail}`);
      });
      if (groups.length > limit)
        console.log(`   \u2026 (+${groups.length - limit} lagi, pakai --all)`);
      console.log("==========================================");
      console.log(
        `\u{1F4C4} View Markdown : memory/operational/gaps/doc/gaps.md (auto-diperbarui tiap audit)`,
      );
      console.log(
        "\u27A1\uFE0F  Cara menutup: tulis penjelasan artefak itu di README/docs project (lihat baris `harus dijelaskan` di atas), atau buat wisdom-doc di memory/distilled/<rak>/ lalu `nexus forge`; setelah itu `nexus audit <project>` — gap hilang sendiri dari bucket.",
      );
      console.log("\n");
      rl.close();
      break;
    }
    case "qa-gaps": {
      console.log(
        "\x1b[36m%s\x1b[0m",
        "\n\u{1FA79} NEXUS QA Page-Health Bucket",
      );
      console.log("==========================================");
      const gapLib = require("./tools/lib/gapBucket");
      const QA = require("./tools/scanners/qa-page-health-scanner");
      const qaPath = path.join(__dirname, "..", QA.QA_JSONL_REL);
      if (!(await fs.pathExists(qaPath))) {
        console.log(
          "Bucket kosong — belum ada gejala halaman tercatat (terisi otomatis saat audit sandbox).",
        );
        rl.close();
        break;
      }
      const qaEntries = await gapLib.readJsonl(qaPath);
      const qaGroups = gapLib
        .sortGroupsByPriority(
          gapLib.groupEntries(qaEntries, {
            keyOf: (e) => `${e.topic}|${e.kind}`,
          }),
          (a, b) => a.key.localeCompare(b.key),
        )
        .map((g) => {
          const rep = g.entries[0];
          return {
            topic: rep.topic,
            kind: rep.kind,
            severity: g.entries.some((e) => e.severity === "CRITICAL")
              ? "CRITICAL"
              : rep.severity,
            projects: g.projects,
            last: g.last,
            detail: rep.code || "",
            file: rep.codeFile,
          };
        });
      const critCount = qaGroups.filter(
        (g) => g.severity === "CRITICAL",
      ).length;
      console.log(
        `Total gejala unik      : ${qaGroups.length}  (${critCount} kritis)`,
      );
      console.log(
        `Lintas project         : ${new Set(qaEntries.map((e) => e.project)).size} project`,
      );
      console.log("------------------------------------------");
      const qaLimit = args.includes("--all") ? qaGroups.length : 30;
      qaGroups.slice(0, qaLimit).forEach((g) => {
        const badge = g.severity === "CRITICAL" ? "\u{1F534}" : "\u{1F7E0}";
        console.log(
          `${badge} [${g.kind}] ${g.topic}  — ${g.projects.size} project: ${[
            ...g.projects,
          ]
            .slice(0, 5)
            .join(", ")}${g.projects.size > 5 ? ", \u2026" : ""}`,
        );
        const detail = [
          g.detail,
          g.file,
          `terakhir ${String(g.last).slice(0, 10)}`,
        ]
          .filter(Boolean)
          .join("  |  ");
        console.log(`   \u2514 ${detail}`);
      });
      if (qaGroups.length > qaLimit)
        console.log(
          `   \u2026 (+${qaGroups.length - qaLimit} lagi, pakai --all)`,
        );
      console.log("==========================================");
      console.log(
        "\u{1F4C4} View Markdown : memory/operational/gaps/qa/qa.md (auto-diperbarui tiap audit)",
      );
      console.log(
        "\u27A1\uFE0F  L3 (buka halaman sungguhan) opt-in: set NEXUS_QA_PROBE=1 lalu `nexus audit <project>`.",
      );
      console.log("\n");
      rl.close();
      break;
    }
    case "graph": {
      console.log("\x1b[36m%s\x1b[0m", "\n🌐 NEXUS Knowledge Graph & GraphRAG");
      console.log("==========================================");

      const forceRebuild = args.includes("--rebuild");
      const query = args
        .slice(1)
        .filter((a) => a !== "--rebuild")
        .join(" ")
        .trim();

      // Ensure graph is built (fast build without waiting for vector embeddings)
      if (forceRebuild || !engine.semanticEngine.graphEngine.isBuilt) {
        console.log(
          "⏳ Loading/Building knowledge graph from Obsidian Vault & Memory...",
        );
        await engine.semanticEngine.buildGraphOnly({ forceRebuild });
      }

      const graph = engine.semanticEngine.graphEngine;
      const stats = graph.getStats();

      if (!query) {
        console.log(
          `📊 Total Nodes (Notes) : \x1b[32m${stats.totalNodes}\x1b[0m`,
        );
        console.log(
          `🔗 Total Edges (Links) : \x1b[32m${stats.totalEdges}\x1b[0m (${stats.bidirectionalEdges} bidirectional)`,
        );
        console.log(
          `🏷️  Total Tags Indexed : \x1b[32m${stats.totalTags}\x1b[0m`,
        );
        console.log("\n🌟 Top Central Hubs (Highest Connected Notes):");
        stats.topHubs.slice(0, 8).forEach((hub, idx) => {
          console.log(
            `   ${idx + 1}. [[${hub.title}]] -> ${hub.totalDegree} connections (${hub.outlinks} out, ${hub.backlinks} back)`,
          );
        });
        console.log(
          "\n💡 Tip: Jalankan 'nexus graph <nama_note_atau_topik>' untuk visualisasi tree 1-hop/2-hop.",
        );
      } else {
        console.log(`🔍 Searching Graph & Wikilinks for: "${query}"...\n`);

        // Find direct node matches
        const directNodes = graph.findNodes(query);
        if (directNodes.length > 0) {
          console.log(`🎯 Found matching note: [[${directNodes[0].title}]]\n`);
          console.log(graph.visualizeTree(directNodes[0].id));
        }

        // Run GraphRAG traversal
        const seeds =
          directNodes.length > 0 ? directNodes.slice(0, 2) : [query];
        const graphResult = graph.traverse(seeds, {
          maxHops: 1,
          maxNeighborsPerSeed: 4,
        });

        if (graphResult.connectedNotes.length > 0) {
          console.log("\n--- Graph Context Injected for LLM (GraphRAG) ---");
          console.log(graphResult.graphContextString);
        } else if (directNodes.length === 0) {
          console.log(
            `⚠️ Tidak ditemukan note atau koneksi yang cocok dengan query "${query}".`,
          );
        }
      }
      console.log("==========================================\n");
      rl.close();
      break;
    }
    case "clear-cache":
    case "clear-chace":
    case "clear:cache":
    case "cache-clear": {
      const CacheManager = require("./tools/CacheManager");
      const cm = new CacheManager(path.resolve(__dirname, ".."));
      await cm.clearAndBackup();
      rl.close();
      break;
    }
    case "extract-dataset": {
      const DatasetExtractor = require("./tools/DatasetExtractor");
      const extractor = new DatasetExtractor(path.resolve(__dirname, ".."));
      await extractor.extract();
      rl.close();
      break;
    }
    case "retro-extract": {
      const RetroDatasetExtractor = require("./tools/RetroDatasetExtractor");
      const extractor = new RetroDatasetExtractor(
        path.resolve(__dirname, ".."),
      );
      await extractor.extract();
      rl.close();
      break;
    }
    case "help":
    default:
      console.log(`
\x1b[1m\x1b[36m🤖 Human-AI Nexus Core Engine — Daftar Perintah CLI\x1b[0m
\x1b[90mTip: Jalankan "nexus" tanpa argumen di terminal untuk menu interaktif (arrow-key).\x1b[0m

\x1b[1m\x1b[33m1. SIKLUS UTAMA\x1b[0m
  nexus run [target]          Jalankan siklus penuh: Audit → Plan → Build → Record
  nexus run --yes             Mode otomatis tanpa konfirmasi (CI/CD)
  nexus audit [target]        Pindai kesehatan & temuan kode project
  nexus audit --section <1-10>Pindai seluruh sandbox di section tertentu
  nexus status                Cek kesehatan sistem real-time (CPU, RAM, Agen)

\x1b[1m\x1b[33m2. SANDBOX & TESTING\x1b[0m
  nexus sandbox [--distill]   Jalankan seluruh 100 sandbox (--distill: otomatis ke HUB)
  nexus sandbox --section <1-10>              Jalankan section tertentu (1-10)
  nexus sandbox --section N --project <nama>  Jalankan SATU project spesifik di section
  nexus sandbox --regenerate                  Paksa buat ulang blueprint & siklus
  nexus sandbox --max-minutes <N>             Batas waktu eksekusi dalam menit
  nexus view [project] [--port <N>]           Jalankan 'npm run dev' + 'php artisan serve' di sandbox (tanpa nama → picker interaktif)

\x1b[1m\x1b[33m3. ARSITEKTUR & BLUEPRINT\x1b[0m
  nexus blueprint [project]   Preview arsitektur blueprint sebuah project
  nexus blueprint <p> --regenerate            Paksa buat ulang blueprint (bypass cache)
  nexus blueprint --all [--section N]         Batch blueprint untuk 100 project sandbox
                         [--thin|--leaked|--below N|--only a,b] Filter biaya batch P3

\x1b[1m\x1b[33m4. KNOWLEDGE & HUB\x1b[0m
  nexus learn <dir>           (alias: harvest) Serap dokumen ke Golden HUB
  nexus distill [--rack <rk>] Shelving → Linking → Standarisasi Knowledge HUB
  nexus forge [--apply]       Re-forge scanner per-rak (dry-run; --apply untuk simpan)
  nexus forge <name> <file>   Tempa satu scanner manual dari file wisdom
  nexus prune-scanners [--apply]              Arsipkan scanner hasil tempa yang yatim
  nexus refactor              Sinkronisasi massal Golden → HUB
  nexus update-skills         Sinkronisasi massal HUB → Agent Skills
  nexus research [--url <url>|--ingest <d>|--topic <t>] Serap artikel riset

\x1b[1m\x1b[33m5. AI ASSISTANT & MODEL\x1b[0m
  nexus ask <pertanyaan>      (alias: think) Tanya saran arsitektur ke AI lokal
  nexus review <file>         Review kode spesifik via AI lokal
  nexus train [--rank N] [--epochs N] [--base-model M] [--output O] [--cpu] [--target guard-forge]
                              Latih model LoRA dari dataset → GGUF
  nexus scan-dataset --scanner <id>|--all
                              Rakit dataset LoRA khusus scanner (pairs + resolved-gap)
  nexus guard-dataset         Rakit dataset LoRA perbaikan guard (guard-fixes.jsonl dari pairs telemetri)
  nexus guard-forge-dataset [--refresh]
                              Rakit dataset LoRA guard-forge (guard-fixes + descriptor proposals lolos validator)
  nexus scan-train --scanner <id> [--rank N] [--epochs N] [--dry-run] [--cpu]
                              Latih adapter LoRA + GGUF per-scanner (flywheel Tahap 3)
  nexus dataset               Analitik dataset fine-tuning CUDA/Colab di 3 qwen/
  nexus colab [--general|--scanner <id>|--all] [--rank N] [--epochs E] [--base-model M]
                              Rakit bahan siap-Colab (dataset+recipe+notebook GGUF) per target
  nexus extract-dataset       Ekstrak dataset percakapan dari memori agen
  nexus retro-extract         Ekstraksi dataset percakapan retroaktif
  nexus harness status        🔁 Loop refinement: digest harness + korpus kontrast guard
  nexus harness probe <f>     Uji satu descriptor guard terhadap telemetry nyata
                              [--example: cetak template descriptor]
  nexus harness propose [--k N]            Usulan guard oleh LLM lokal (opt-in NEXUS_HARNESS_LLM=1)
  nexus harness compose [--k N]            Proposal + stub staging + lesson ber-status candidate
  nexus harness adopt <id> [--apply]       Adopsi human-gated (default dry-run/checklist)

\x1b[1m\x1b[33m6. MONITOR & GAP TRACKER\x1b[0m
  nexus gaps                  Ringkasan SEMUA gap lintas keahlian (payung gaps/)
  nexus doc-gaps              Daftar kode yang belum ada dokumentasinya
  nexus qa-gaps               Daftar error runtime & komponen halaman hilang
  nexus errors                (alias: dlq) Lihat task yang gagal permanen
  nexus graph [query] [--rebuild]             Inspeksi Knowledge Graph (--rebuild: bangun ulang)
  nexus vault                 Status sinkronisasi Obsidian Vault & hitung blueprint
  nexus lessons               Catatan evaluasi & perbaikan mandiri (TDD)
  nexus skills | agents       Daftar kemampuan & agen yang terdaftar

\x1b[1m\x1b[33m7. NEXUS OFFICE (3D DASHBOARD)\x1b[0m
  nexus office [--port N] [--background]      Buka antarmuka Office (--background: daemon)
  nexus office status         Cek status & uptime server office
  nexus office stop           Hentikan server office

\x1b[1m\x1b[33m8. PENGELOLAAN SISTEM\x1b[0m
  nexus install [--target d]  Pasang Nexus External Brain ke proyek
  nexus update [--target d]   Sinkronkan prompt/workflow yang terpasang
  nexus clear-cache           Backup ke Vault & bersihkan cache lokal
  nexus uninstall             (alias: dell) Lepas Nexus Engine (dokumentasi aman)
  nexus help                  Tampilkan panduan perintah ini
      `);
      rl.close();
      break;
  }
}

// Export for library use
module.exports = NexusEngine;

// Run if called directly
if (require.main === module) {
  main()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
