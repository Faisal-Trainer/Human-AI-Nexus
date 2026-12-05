#!/usr/bin/env bun
// 🔇 Matikan log spam promosi dotenv/dotenvx agar terminal bersih
process.env.DOTENV_CONFIG_QUIET = "true";
process.env.DOTENVX_QUIET = "true";
process.env.DOTENV_QUIET = "true";

const fs = require("fs-extra");
const path = require("path");
const { spawn } = require("child_process");
const chalk = require("chalk");
const readline = require("readline");

// Load data katalog project untuk selector interaktif (tanpa ketik manual)
const projectsData = require("./tests/TDD/100-projects-data.js");

// ── Interactive Menu System (arrow-key, pattern Nexus Office) ───────

function showMenu(title, items) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    readline.emitKeypressEvents(stdin);
    if (stdin.isTTY) stdin.setRawMode(true);
    const selIdx = items
      .map((it, i) => (it.sep ? -1 : i))
      .filter((i) => i >= 0);
    if (!selIdx.length) {
      resolve(-1);
      return;
    }
    let cur = 0;
    const first = !stdin.listenerCount("keypress");

    const render = () => {
      const lines = [
        `\x1b[1m\x1b[36m${title}\x1b[0m`,
        `\x1b[90m   (↑↓ pilih · Enter konfirmasi · Esc keluar)\x1b[0m`,
        "",
      ];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.sep) {
          lines.push(`\n  \x1b[36m${it.label}\x1b[0m`);
          continue;
        }
        const isSel = selIdx[cur] === i;
        const icon = it.icon || " ";
        const desc = it.desc ? `  \x1b[90m${it.desc}\x1b[0m` : "";
        const sub = it.submenu ? " \x1b[90m›\x1b[0m" : "";
        if (isSel) {
          lines.push(`  \x1b[7m ❯ ${icon}  ${it.label} \x1b[0m${desc}${sub}`);
        } else {
          lines.push(`    ${icon}  \x1b[90m${it.label}\x1b[0m${desc}${sub}`);
        }
      }
      stdout.write("\x1b[2J\x1b[H" + lines.join("\n") + "\n");
    };
    render();

    const onKey = (_s, key) => {
      if (!key) return;
      if (key.name === "up" || (key.ctrl && key.name === "p")) {
        cur = (cur - 1 + selIdx.length) % selIdx.length;
        render();
      } else if (key.name === "down" || (key.ctrl && key.name === "n")) {
        cur = (cur + 1) % selIdx.length;
        render();
      } else if (key.name === "return") {
        cleanup();
        resolve(selIdx[cur]);
      } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
        cleanup();
        resolve(-1);
      }
    };
    const cleanup = () => {
      stdin.removeListener("keypress", onKey);
      if (stdin.isTTY) stdin.setRawMode(false);
      if (first) stdin.pause();
    };
    stdin.on("keypress", onKey);
    if (first) stdin.resume();
  });
}

function promptInput(question) {
  return new Promise((res) => {
    const rl2 = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl2.question(question, (a) => {
      rl2.close();
      res((a || "").trim());
    });
  });
}

// ── Interactive Pickers (Section & Project Selector tanpa ketik manual) ──

async function pickSection(promptTitle = "📂 Pilih Section (1-10)") {
  const items = Object.entries(projectsData).map(([num, data]) => ({
    icon: "📂",
    label: `${data.title} (${data.projects?.length || 10} projects)`,
    val: num,
  }));
  items.push({ icon: "←", label: "Kembali", back: true });

  const idx = await showMenu(promptTitle, items);
  if (idx === -1 || items[idx].back) return null;
  return items[idx].val;
}

async function pickProject(sectionNum, promptTitle) {
  const sec = projectsData[sectionNum];
  if (!sec || !sec.projects) return null;
  const items = sec.projects.map((p) => {
    const name = typeof p === "string" ? p : p.name;
    return {
      icon: "📁",
      label: name,
      val: name,
    };
  });
  items.push({ icon: "←", label: "Kembali", back: true });

  const idx = await showMenu(
    promptTitle || `📁 Pilih Project — ${sec.title}`,
    items,
  );
  if (idx === -1 || items[idx].back) return null;
  return items[idx].val;
}

function execEngine(cmdArgs) {
  return new Promise((resolve) => {
    const enginePath = path.join(__dirname, "agent", "main.js");
    let sc = "bun",
      sa = [enginePath, ...cmdArgs],
      sh = false;
    if (process.platform === "win32") {
      sc = `bun "${enginePath}" ${cmdArgs.map((a) => `"${a}"`).join(" ")}`;
      sa = [];
      sh = true;
    }
    const ch = spawn(sc, sa, { stdio: "inherit", shell: sh });
    ch.on("error", () => resolve(1));
    ch.on("exit", (code) => resolve(code || 0));
  });
}

// ── Menu Data (Kategori / Kelompok Bersih) ─────────────────────────

const MENU_MAIN = [
  {
    icon: "🚀",
    label: "1. Siklus Utama",
    desc: "Run, Audit, Status Sistem",
    submenu: "cycle",
  },
  {
    icon: "🧪",
    label: "2. Sandbox & Testing",
    desc: "100 Project, Section, Runner",
    submenu: "sandbox",
  },
  {
    icon: "🏗️",
    label: "3. Arsitektur & Blueprint",
    desc: "Preview, Batch, Regenerate",
    submenu: "blueprint",
  },
  {
    icon: "📚",
    label: "4. Knowledge & Hub",
    desc: "Harvest, Distill, Sync, Research",
    submenu: "knowledge",
  },
  {
    icon: "🤖",
    label: "5. AI Assistant & Model",
    desc: "Ask AI, Review, Train LoRA, Dataset",
    submenu: "ai",
  },
  {
    icon: "📊",
    label: "6. Monitor & Gap Tracker",
    desc: "Gaps, DLQ/Errors, Graph, Vault",
    submenu: "inspect",
  },
  {
    icon: "🏢",
    label: "7. Nexus Office",
    desc: "Dashboard 3D Mission Control",
    engine: ["office"],
  },
  {
    icon: "⚙️",
    label: "8. Pengelolaan Sistem",
    desc: "Install, Update, Cache, Uninstall",
    submenu: "manage",
  },
  { icon: "🚪", label: "Keluar", exit: true },
];

const SUBMENUS = {
  cycle: {
    title: "🚀 Siklus Utama — Pilih Aksi",
    items: [
      {
        icon: "🚀",
        label: "Jalankan Full Cycle (Audit → Plan → Build → Record)",
        engine: ["run"],
      },
      {
        icon: "⚡",
        label: "Jalankan Full Cycle (Auto-Approve / CI-CD)",
        engine: ["run", "--yes"],
      },
      {
        icon: "🔍",
        label: "Pindai Project Saat Ini (Audit)",
        engine: ["audit"],
      },
      {
        icon: "🎯",
        label: "Pindai Folder Tertentu (Audit Target)",
        prompt: "  Path folder project: ",
        cmdFn: (v) => ["audit", v],
      },
      {
        icon: "📋",
        label: "Cek Status & Kesehatan Sistem",
        engine: ["status"],
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
  sandbox: {
    title: "🧪 Sandbox & Testing — Pilih Aksi",
    items: [
      {
        icon: "🧪",
        label: "Jalankan semua (100 project sandbox)",
        engine: ["sandbox"],
      },
      {
        icon: "📂",
        label: "Jalankan section tertentu (Pilih dari daftar)",
        action: async () => {
          const s = await pickSection("📂 Pilih Section Sandbox (1-10)");
          if (!s) return;
          await execEngine(["sandbox", "--section", s]);
        },
      },
      {
        icon: "🎯",
        label: "Jalankan satu project spesifik (Pilih dari daftar)",
        action: async () => {
          const s = await pickSection(
            "📂 Pilih Section Sandbox Terlebih Dahulu",
          );
          if (!s) return;
          const p = await pickProject(s);
          if (!p) return;
          await execEngine(["sandbox", "--section", s, "--project", p]);
        },
      },
      {
        icon: "🔄",
        label: "Jalankan dengan Regenerate Blueprint",
        engine: ["sandbox", "--regenerate"],
      },
      {
        icon: "⏱️",
        label: "Batasi durasi maksimal (menit)",
        prompt: "  Batas waktu (menit): ",
        cmdFn: (v) => ["sandbox", "--max-minutes", v],
      },
      {
        icon: "🔍",
        label: "Jalankan audit section katalog (Pilih dari daftar)",
        action: async () => {
          const s = await pickSection("📂 Pilih Section Katalog untuk Diaudit");
          if (!s) return;
          await execEngine(["audit", "--section", s]);
        },
      },
      {
        icon: "🖥️",
        label: "Buka preview sandbox (npm run dev + php artisan serve)",
        action: async () => {
          const s = await pickSection("📂 Pilih Section Sandbox untuk Di-view");
          if (!s) return;
          const p = await pickProject(s);
          if (!p) return;
          await nexusView([p]);
        },
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
  blueprint: {
    title: "🏗️ Arsitektur & Blueprint — Pilih Aksi",
    items: [
      {
        icon: "📋",
        label: "Lihat blueprint project (Pilih dari daftar)",
        action: async () => {
          const s = await pickSection("📂 Pilih Section Project");
          if (!s) return;
          const p = await pickProject(s);
          if (!p) return;
          await execEngine(["blueprint", p]);
        },
      },
      {
        icon: "📦",
        label: "Buat blueprint batch (semua 100 project)",
        engine: ["blueprint", "--all"],
      },
      {
        icon: "📂",
        label: "Buat blueprint batch per section (Pilih dari daftar)",
        action: async () => {
          const s = await pickSection("📂 Pilih Section untuk Batch Blueprint");
          if (!s) return;
          await execEngine(["blueprint", "--all", "--section", s]);
        },
      },
      {
        icon: "🔄",
        label: "Regenerate blueprint project (bypass cache)",
        action: async () => {
          const s = await pickSection("📂 Pilih Section Project");
          if (!s) return;
          const p = await pickProject(s);
          if (!p) return;
          await execEngine(["blueprint", p, "--regenerate"]);
        },
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
  knowledge: {
    title: "📚 Knowledge & Hub — Pilih Aksi",
    items: [
      {
        icon: "📥",
        label: "Serap dokumen dari project lain (harvest)",
        prompt: "  Path folder sumber dokumen: ",
        cmdFn: (v) => ["harvest", v],
      },
      {
        icon: "🧪",
        label: "Distilasi Knowledge HUB (NEXUS_ prefix)",
        engine: ["distill"],
      },
      {
        icon: "🧪",
        label: "Distilasi rak tertentu (e.g. security)",
        prompt: "  Nama rak: ",
        cmdFn: (v) => ["distill", "--rack", v],
      },
      {
        icon: "🔄",
        label: "Sinkronisasi Golden → HUB (refactor)",
        engine: ["refactor"],
      },
      {
        icon: "📤",
        label: "Sinkronisasi HUB → Agent Skills (update-skills)",
        engine: ["update-skills"],
      },
      {
        icon: "🔬",
        label: "Riset artikel via URL Web (Researcher)",
        prompt: "  URL artikel: ",
        cmdFn: (v) => ["research", "--url", v],
      },
      {
        icon: "🔬",
        label: "Riset & serap artikel dari folder lokal",
        prompt: "  Path folder dokumen: ",
        cmdFn: (v) => ["research", "--ingest", v],
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
  ai: {
    title: "🤖 AI Assistant & Model — Pilih Aksi",
    items: [
      {
        icon: "💬",
        label: "Tanya saran arsitektur ke AI lokal (Qwen)",
        prompt: "  Pertanyaan arsitektur: ",
        cmdFn: (v) => ["think", v],
      },
      {
        icon: "🔍",
        label: "Review file kode spesifik via AI",
        prompt: "  Path file kode: ",
        cmdFn: (v) => ["review", v],
      },
      {
        icon: "🏋️",
        label: "Latih model LoRA dari dataset → GGUF",
        engine: ["train"],
      },
      {
        icon: "📊",
        label: "Analitik dataset training CUDA/Colab",
        engine: ["dataset"],
      },
      {
        icon: "📦",
        label: "Ekstrak dataset percakapan dari memori agen",
        cliDirect: "extract-dataset",
      },
      {
        icon: "📦",
        label: "Ekstraksi dataset retroaktif",
        cliDirect: "retro-extract",
      },
      {
        icon: "🔁",
        label: "Loop harness: status kontrast guard (offline)",
        engine: ["harness", "status"],
      },
      {
        icon: "💡",
        label: "Loop harness: rencana usulan guard (dry-run, tanpa LLM)",
        engine: ["harness", "propose"],
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
  inspect: {
    title: "📊 Monitor & Gap Tracker — Pilih Aksi",
    items: [
      {
        icon: "🩹",
        label: "Ringkasan semua gap lintas keahlian",
        engine: ["gaps"],
      },
      {
        icon: "📝",
        label: "Gap dokumentasi (kode belum terdokumentasi)",
        engine: ["doc-gaps"],
      },
      {
        icon: "🩺",
        label: "Gap QA & mutu halaman (error / route / view)",
        engine: ["qa-gaps"],
      },
      {
        icon: "💀",
        label: "Task gagal permanen (Dead Letter Queue)",
        engine: ["dlq"],
      },
      {
        icon: "🌐",
        label: "Knowledge Graph — Status & Ringkasan",
        engine: ["graph"],
      },
      {
        icon: "🔄",
        label: "Knowledge Graph — Bangun Ulang (Rebuild)",
        engine: ["graph", "--rebuild"],
      },
      {
        icon: "🔍",
        label: "Knowledge Graph — Cari Note / Topik",
        prompt: "  Cari topik/note di graph: ",
        cmdFn: (v) => ["graph", v],
      },
      {
        icon: "🏛️",
        label: "Status Obsidian Vault & hitung blueprint",
        engine: ["vault"],
      },
      {
        icon: "📖",
        label: "Lihat pelajaran TDD (lessons learned)",
        engine: ["lessons"],
      },
      {
        icon: "📋",
        label: "Daftar skill & scanner terdaftar",
        engine: ["skills"],
      },
      {
        icon: "🤖",
        label: "Daftar agen internal & eksternal",
        engine: ["agents"],
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
  manage: {
    title: "⚙️ Pengelolaan Sistem — Pilih Aksi",
    items: [
      {
        icon: "📦",
        label: "Install Nexus External Brain ke proyek",
        cliDirect: "install",
      },
      {
        icon: "🔄",
        label: "Update prompt & workflow eksternal",
        cliDirect: "update",
      },
      {
        icon: "🧹",
        label: "Backup cache ke Vault & bersihkan cache lokal",
        cliDirect: "clear-cache",
      },
      {
        icon: "🗑️",
        label: "Uninstall Nexus Engine (dokumentasi aman)",
        cliDirect: "uninstall",
      },
      {
        icon: "🔧",
        label: "Scanner: Tempa ulang scanner per-rak (dry-run)",
        engine: ["forge"],
      },
      {
        icon: "🔧",
        label: "Scanner: Terapkan tempa ulang scanner per-rak",
        engine: ["forge", "--apply"],
      },
      {
        icon: "🗃️",
        label: "Scanner: Arsipkan scanner hasil tempa yang yatim",
        engine: ["prune-scanners"],
      },
      { icon: "←", label: "Kembali ke Menu Utama", back: true },
    ],
  },
};

// ── Menu Runner ────────────────────────────────────────────────────

async function handleMenuItem(item, menuTitle) {
  if (item.engine) {
    process.stdout.write("\x1b[2J\x1b[H");
    await execEngine(item.engine);
    return true;
  }
  if (item.prompt && item.cmdFn) {
    process.stdout.write("\x1b[2J\x1b[H");
    console.log(`\x1b[1m\x1b[36m${menuTitle}\x1b[0m\n`);
    const val = await promptInput(item.prompt);
    if (!val) return false;
    await execEngine(item.cmdFn(val));
    return true;
  }
  if (item.action) {
    process.stdout.write("\x1b[2J\x1b[H");
    console.log(`\x1b[1m\x1b[36m${menuTitle}\x1b[0m\n`);
    await item.action();
    return true;
  }
  if (item.cliDirect) {
    process.stdout.write("\x1b[2J\x1b[H");
    switch (item.cliDirect) {
      case "install":
        await install([]);
        return true;
      case "update":
        await updateEngine([]);
        return true;
      case "uninstall":
        await uninstall([]);
        return true;
      case "clear-cache": {
        const CM = require("./agent/tools/CacheManager");
        await new CM(__dirname).clearAndBackup();
        return true;
      }
      case "extract-dataset": {
        const DE = require("./agent/tools/DatasetExtractor");
        await new DE(__dirname).extract();
        return true;
      }
      case "retro-extract": {
        const RE = require("./agent/tools/RetroDatasetExtractor");
        await new RE(__dirname).extract();
        return true;
      }
    }
  }
  return false;
}

async function runSubmenu(key) {
  const menu = SUBMENUS[key];
  if (!menu) return false;
  while (true) {
    const idx = await showMenu(menu.title, menu.items);
    if (idx === -1) return false;
    const item = menu.items[idx];
    if (item.back) return false;
    const ran = await handleMenuItem(item, menu.title);
    if (ran) return true;
  }
}

async function runInteractiveMenu() {
  while (true) {
    const idx = await showMenu("🤖 Nexus AI — Pilih Kategori", MENU_MAIN);
    if (idx === -1) break;
    const item = MENU_MAIN[idx];
    if (item.exit) break;
    if (item.submenu) {
      const ran = await runSubmenu(item.submenu);
      if (ran) break;
      continue;
    }
    const ran = await handleMenuItem(item, "🤖 Nexus AI");
    if (ran) break;
  }
}

/**
 * Main Entry Point for Human-AI Nexus CLI
 */
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  // 1. Jika dipanggil tanpa argumen (atau 'nexus menu') di terminal TTY:
  // Tampilkan menu interaktif utama berbasis kategori (arrow-key)
  if ((!command || command === "menu") && process.stdin.isTTY) {
    await runInteractiveMenu();
    return;
  }

  // 2. Jika dipanggil nama kategori tanpa sub-argumen di TTY:
  // Langsung buka menu interaktif untuk kelompok tersebut
  if (process.stdin.isTTY && args.length === 1) {
    const categoryMap = {
      cycle: "cycle",
      sandbox: "sandbox",
      blueprint: "blueprint",
      knowledge: "knowledge",
      ai: "ai",
      monitor: "inspect",
      inspect: "inspect",
      manage: "manage",
      setup: "manage",
    };
    if (categoryMap[command]) {
      await runSubmenu(categoryMap[command]);
      return;
    }
  }

  // 3. User-friendly command aliases (backward-compatible)
  let resolvedArgs = [...args];
  if (command === "ask") {
    resolvedArgs[0] = "think";
  } else if (command === "learn") {
    resolvedArgs[0] = "harvest";
  } else if (command === "errors") {
    resolvedArgs[0] = "dlq";
  }

  const effectiveCmd = resolvedArgs[0];

  // If command is engine-level, delegate to Nexus Engine (agent/main.js)
  const engineCommands = [
    "run",
    "audit",
    "skills",
    "agents",
    "harvest",
    "refactor",
    "update-skills",
    "distill",
    "forge",
    "prune-scanners",
    "think",
    "review",
    "status",
    "dlq",
    "sandbox",
    "office",
    "train",
    "vault",
    "graph",
    "dataset",
    "blueprint",
    "lessons",
    "research",
    "gaps",
    "doc-gaps",
    "qa-gaps",
    "extract-dataset",
    "retro-extract",
    "harness",
    // Flywheel dataset/LoRA — dulu cuma bisa lewat `bun agent/main.js ...`:
    // tanpa masuk daftar ini, `nexus <cmd>` jatuh ke fallback installer.
    "guard-dataset",
    "guard-forge-dataset",
    "scan-dataset",
    "scan-train",
    "colab",
    "help",
  ];

  if (
    engineCommands.includes(effectiveCmd) ||
    (resolvedArgs.includes("nexus") && resolvedArgs.includes("run"))
  ) {
    const cleanArgs = resolvedArgs.filter((a) => a !== "nexus");
    const enginePath = path.join(__dirname, "agent", "main.js");

    let spawnCommand = "bun";
    let spawnArgs = [enginePath, ...cleanArgs];
    let shellOpt = false;

    if (process.platform === "win32") {
      // Escape args manually and pass as a single string to avoid DEP0190
      spawnCommand = `bun "${enginePath}" ${cleanArgs.map((a) => `"${a}"`).join(" ")}`;
      spawnArgs = [];
      shellOpt = true;
    }

    const child = spawn(spawnCommand, spawnArgs, {
      stdio: "inherit",
      shell: shellOpt,
    });

    child.on("exit", (code) => process.exit(code));
    return;
  }

  // Custom Dataset Extractor Commands
  if (
    ["clear-cache", "clear-chace", "clear:cache", "cache-clear"].includes(
      effectiveCmd,
    )
  ) {
    const CacheManager = require("./agent/tools/CacheManager");
    const cm = new CacheManager(__dirname);
    await cm.clearAndBackup();
    return;
  }

  if (effectiveCmd === "view") {
    await nexusView(resolvedArgs.slice(1));
    return;
  }

  if (effectiveCmd === "dell" || effectiveCmd === "uninstall") {
    await uninstall(resolvedArgs);
    return;
  }

  if (effectiveCmd === "update") {
    await updateEngine(resolvedArgs);
    return;
  }

  if (effectiveCmd === "install") {
    await install(resolvedArgs);
    return;
  }

  // Jika bukan TTY dan tanpa perintah: tampilkan help ringkas
  if (!effectiveCmd) {
    await execEngine(["help"]);
    return;
  }

  // Default fallback ke installation logic
  await install(resolvedArgs);
}

/**
 * nexus view — Jalankan `npm run dev` + `php artisan serve`
 * di dalam project sandbox (tests/sandboxes/<project>)
 * Usage: nexus view [nama-project] [--port 8000] [--section <1-10>]
 */
async function nexusView(args) {
  const sandboxesDir = path.join(__dirname, "tests", "sandboxes");
  let projectName = args.find((a) => !a.startsWith("-"));

  // Tanpa nama project → pakai picker interaktif (tanpa ketik manual)
  if (!projectName && process.stdin.isTTY) {
    let secNum = args.includes("--section")
      ? args[args.indexOf("--section") + 1]
      : null;
    if (secNum && !projectsData[secNum]) {
      console.log(
        chalk.red(`❌ Section '${secNum}' tidak ada di katalog (1-10).`),
      );
      return;
    }
    secNum = secNum || (await pickSection("📂 Pilih Section Sandbox"));
    if (!secNum) return;
    projectName = await pickProject(secNum, `🖥️ Pilih Project untuk Di-view`);
    if (!projectName) return;
  }

  if (!projectName) {
    console.log(
      chalk.yellow(
        "ℹ️  Penggunaan: nexus view <nama-project>  (contoh: nexus view url-shortener-app)",
      ),
    );
    return;
  }

  // Resolve path — terima nama folder saja atau path lengkap
  const projectDir = path.isAbsolute(projectName)
    ? projectName
    : fs.existsSync(path.join(sandboxesDir, projectName))
      ? path.join(sandboxesDir, projectName)
      : path.resolve(process.cwd(), projectName);

  if (!fs.existsSync(path.join(projectDir, "artisan"))) {
    console.log(
      chalk.red(
        `❌ Project Laravel tidak ditemukan di: ${projectDir}\n   Pastikan sandbox sudah dijalankan: nexus sandbox`,
      ),
    );
    return;
  }

  const portIdx = args.indexOf("--port");
  const servePort =
    portIdx !== -1 && args[portIdx + 1] ? args[portIdx + 1] : "8000";

  const launch = (title, cmd) => {
    if (process.platform === "win32") {
      // Buka jendela PowerShell baru per proses agar output keduanya terlihat
      const psCmd = `Write-Host '${title}' -ForegroundColor Cyan; ${cmd}`;
      return spawn("powershell", ["-NoExit", "-Command", psCmd], {
        cwd: projectDir,
        stdio: "ignore",
        detached: true,
      });
    }
    // Unix/Linux/macOS → jalankan paralel di terminal yang sama
    return spawn("sh", ["-c", cmd], { cwd: projectDir, stdio: "inherit" });
  };

  console.log(chalk.cyan.bold(`🖥️  Nexus View — ${projectName}`));
  console.log(chalk.gray(`   📁 ${projectDir}`));
  console.log(
    chalk.green(
      `   🚀 Memulai 'php artisan serve' (port ${servePort}) & 'npm run dev'...`,
    ),
  );
  if (process.platform === "win32") {
    console.log(
      chalk.gray(
        "   ℹ️  Dua jendela terminal baru dibuka. Close jendela untuk menghentikan server.",
      ),
    );
    console.log(
      chalk.cyan(
        `   🌐 http://localhost:${servePort}  ·  Vite: http://localhost:5173`,
      ),
    );
  } else {
    console.log(
      chalk.cyan(
        `   🌐 http://localhost:${servePort}  ·  Vite: http://localhost:5173`,
      ),
    );
    console.log(chalk.gray("   (Ctrl+C untuk menghentikan keduanya)"));
  }

  launch("⚡ NPM DEV (Vite)", "npm run dev");
  launch(
    `🔦 PHP ARTISAN SERVE (:${servePort})`,
    `php artisan serve --port=${servePort}`,
  );
}

async function updateEngine(args) {
  const targetFlag = args.includes("--target")
    ? args[args.indexOf("--target") + 1]
    : args.includes("-t")
      ? args[args.indexOf("-t") + 1]
      : null;
  const targetDir = targetFlag
    ? path.resolve(process.cwd(), targetFlag)
    : process.cwd();
  const nexusPath = path.join(targetDir, "nexus");

  console.log(
    chalk.cyan(`🔄 Updating Nexus Brain (External) in ${nexusPath}...`),
  );

  try {
    const components = [
      { src: "agent/prompts/external", dest: "agent/prompts" },
      { src: "agent/workflows/external", dest: "agent/workflows" },
      { src: "workflow", dest: "workflow" },
    ];

    for (const item of components) {
      const src = path.join(__dirname, item.src);
      const dest = path.join(nexusPath, item.dest);
      if (await fs.pathExists(src)) {
        await fs.copy(src, dest, { overwrite: true });
        console.log(chalk.green(`   ✅ Updated: ${item.dest}`));
      }
    }

    console.log(
      chalk.bold.green(
        "\n✨ Update Complete! External prompts and workflows are in sync.",
      ),
    );
  } catch (err) {
    console.error(chalk.red("❌ Update failed:"), err.message);
  }
}

async function uninstall(args) {
  const readline = require("readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const isYes = args.includes("--yes") || args.includes("-y");
  const targetFlag = args.includes("--target")
    ? args[args.indexOf("--target") + 1]
    : args.includes("-t")
      ? args[args.indexOf("-t") + 1]
      : null;
  const targetDir = targetFlag
    ? path.resolve(process.cwd(), targetFlag)
    : process.cwd();
  const nexusPath = path.join(targetDir, "nexus");

  console.log(
    chalk.red.bold(
      `⚠️ PERINGATAN: Anda akan menghapus folder 'nexus/' dari ${targetDir}`,
    ),
  );

  const confirm = isYes
    ? true
    : await new Promise((resolve) => {
        rl.question(
          "Apakah Anda yakin ingin melanjutkan? (y/N): ",
          (answer) => {
            resolve(answer.toLowerCase() === "y");
          },
        );
      });

  if (!confirm) {
    rl.close();
    console.log("Uninstall dibatalkan.");
    return;
  }

  try {
    if (await fs.pathExists(nexusPath)) {
      console.log(chalk.yellow(`\n🚀 Memulai Safe Uninstall...`));

      // Safe Uninstall: Delete everything except documentation
      const items = await fs.readdir(nexusPath);
      for (const item of items) {
        if (item !== "documentation") {
          await fs.remove(path.join(nexusPath, item));
          console.log(chalk.gray(`   🗑️ Deleted: nexus/${item}`));
        }
      }

      console.log(chalk.green(`   ✅ Nexus Engine & Memory telah dihapus.`));
      console.log(
        chalk.cyan(
          `   ℹ️ Folder 'nexus/documentation/' tetap dipertahankan untuk riwayat audit.`,
        ),
      );
    }

    console.log(
      chalk.green.bold(
        "\n✨ Nexus components berhasil dilepas (Dokumentasi Aman).",
      ),
    );
  } catch (err) {
    console.error(chalk.red("❌ Gagal melepas Nexus:"), err.message);
  } finally {
    rl.close();
  }
}

async function install(args) {
  const isForce = args.includes("--force") || args.includes("-f");
  const isYes = args.includes("--yes") || args.includes("-y");
  const targetFlag = args.includes("--target")
    ? args[args.indexOf("--target") + 1]
    : args.includes("-t")
      ? args[args.indexOf("-t") + 1]
      : null;
  const targetDir = targetFlag
    ? path.resolve(process.cwd(), targetFlag)
    : process.cwd();

  const nexusBaseName = "nexus";
  const nexusPath = path.join(targetDir, nexusBaseName);
  const sourceDir = __dirname;

  const agentPath = path.join(nexusPath, "agent");
  const memPath = path.join(nexusPath, "memory");
  const docPath = path.join(nexusPath, "documentation");

  console.log(
    chalk.cyan.bold(`🤖 Menginstall Nexus External Brain ke: ${nexusPath}`),
  );

  const readline = require("readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const ask = (q) =>
    isYes ? Promise.resolve("y") : new Promise((res) => rl.question(q, res));

  try {
    await fs.ensureDir(nexusPath);

    // Security Hardening: Auto-Gitignore
    await updateGitignore(targetDir);

    // Security Hardening: Access Protection (.htaccess)
    const htaccessPath = path.join(nexusPath, ".htaccess");
    if (!(await fs.pathExists(htaccessPath))) {
      await fs.writeFile(htaccessPath, "Deny from all");
      console.log(
        chalk.green(`   ✅ Security: Access Protection (.htaccess) terpasang.`),
      );
    }

    // 1. External Brain Installation (agent/)
    if ((await fs.pathExists(agentPath)) && !isForce) {
      console.log(
        chalk.yellow(`⚠️ Folder /agent sudah ada di dalam ${nexusBaseName}.`),
      );
    } else {
      const confirmBrain = await ask(
        `Pasang Brain (External Prompts & Workflows) di ./${nexusBaseName}/agent? (y/N): `,
      );
      if (confirmBrain.toLowerCase() === "y") {
        await fs.ensureDir(agentPath);

        const components = [
          { src: "agent/prompts/external", dest: "prompts" },
          { src: "agent/workflows/external", dest: "workflows" },
        ];

        for (const item of components) {
          const src = path.join(sourceDir, item.src);
          const dest = path.join(agentPath, item.dest);
          if (await fs.pathExists(src)) {
            await fs.copy(src, dest);
            console.log(
              chalk.green(`   ✅ External Brain: ${item.dest} terpasang.`),
            );
          }
        }
      }
    }

    // 1.1 Workflow/Skill Installation
    const workflowDest = path.join(nexusPath, "workflow");
    if ((await fs.pathExists(workflowDest)) && !isForce) {
      console.log(chalk.yellow(`⚠️ Folder /workflow sudah ada.`));
    } else {
      const confirmSkill = await ask(
        `Pasang Workflow/Skillset (Wisdom HUB) di ./${nexusBaseName}/workflow? (y/N): `,
      );
      if (confirmSkill.toLowerCase() === "y") {
        const src = path.join(sourceDir, "workflow");
        if (await fs.pathExists(src)) {
          await fs.copy(src, workflowDest);
          console.log(
            chalk.green(`   ✅ Workflow/Skillset: Berhasil dipasang.`),
          );
        }
      }
    }

    // 2. Memory Installation (memory/)
    if (!(await fs.pathExists(memPath))) {
      const confirmMem = await ask(
        `Buat folder /memory di dalam ${nexusBaseName}? (y/N): `,
      );
      if (confirmMem.toLowerCase() === "y") {
        await fs.ensureDir(path.join(memPath, "raw"));
        await fs.ensureDir(path.join(memPath, "normalized"));
        await fs.ensureDir(path.join(memPath, "semantic"));
        await fs.ensureDir(path.join(memPath, "distilled"));
        await fs.ensureDir(path.join(memPath, "operational"));
        await fs.ensureDir(path.join(memPath, "archived"));
        await fs.ensureDir(path.join(memPath, "short_term")); // vector index cache
        console.log(
          chalk.green(
            `   ✅ Folder /memory telah dibuat (Multi-Agent Standard v2.0).`,
          ),
        );
      }
    }

    // 2.5 Logs Installation (logs/)
    const logsPath = path.join(nexusPath, "logs");
    if (!(await fs.pathExists(logsPath))) {
      await fs.ensureDir(path.join(logsPath, "agents"));
      await fs.ensureDir(path.join(logsPath, "orchestration"));
      await fs.ensureDir(path.join(logsPath, "memory"));
      await fs.ensureDir(path.join(logsPath, "scanners"));
      await fs.ensureDir(path.join(logsPath, "plugins"));
      await fs.ensureDir(path.join(logsPath, "errors"));
      // Dead Letter Queue log — dibuat otomatis saat install
      await fs.ensureFile(path.join(logsPath, "dead_letter_queue.json"));
      await fs.writeJson(path.join(logsPath, "dead_letter_queue.json"), [], {
        spaces: 2,
      });
      console.log(
        chalk.green(
          `   ✅ Folder /logs + Dead Letter Queue telah dibuat (Observability v2.0).`,
        ),
      );
    }

    // 3. Documentation Folder Creation
    if (await fs.pathExists(docPath)) {
      const confirmSync = await ask(
        `⚠️ Folder /documentation sudah ada. Sinkronkan struktur standar? (y/N): `,
      );
      if (confirmSync.toLowerCase() === "y") {
        await setupDocFolders(docPath);
      }
    } else {
      const confirmDoc = await ask(
        `Buat folder /documentation di dalam ${nexusBaseName}? (y/N): `,
      );
      if (confirmDoc.toLowerCase() === "y") {
        await fs.ensureDir(docPath);
        await setupDocFolders(docPath);
        console.log(chalk.green(`   ✅ Folder /documentation telah dibuat.`));
      }
    }

    // 4. Documentation & Guideline Files
    const readmeFile = "README.md";
    const algoFile = "ALGORITMA_INTEGRASI.md";

    // Copy to project root (for visibility)
    const algoSrc = path.join(
      sourceDir,
      "documentation",
      "algorithms",
      algoFile,
    );
    if (await fs.pathExists(algoSrc)) {
      await fs.copy(algoSrc, path.join(targetDir, algoFile));
      console.log(
        chalk.green(`   ✅ File ${algoFile} terpasang di root proyek.`),
      );
    }

    // Copy to nexus/ folder (for self-contained structure)
    const readmeSrc = path.join(sourceDir, readmeFile);
    if (await fs.pathExists(readmeSrc)) {
      await fs.copy(readmeSrc, path.join(nexusPath, readmeFile));
      console.log(
        chalk.green(
          `   ✅ File ${readmeFile} terpasang di dalam folder nexus.`,
        ),
      );
    }
    if (await fs.pathExists(algoSrc)) {
      await fs.copy(algoSrc, path.join(nexusPath, algoFile));
      console.log(
        chalk.green(`   ✅ File ${algoFile} terpasang di dalam folder nexus.`),
      );
    }

    console.log(chalk.green.bold("\n✅ Instalasi Berhasil!"));
    console.log(
      chalk.cyan(
        `🚀 Seluruh komponen disatukan dalam folder: ./${nexusBaseName}/`,
      ),
    );
    console.log('🚀 Jalankan "nexus run" untuk memulai.');
  } catch (err) {
    console.error(chalk.red("❌ Terjadi kesalahan:"), err.message);
  } finally {
    rl.close();
  }
}

async function setupDocFolders(basePath) {
  const subfolders = ["algorithms", "audit", "planning", "records", "summary"];
  for (const folder of subfolders) {
    await fs.ensureDir(path.join(basePath, folder));
  }
  console.log(
    chalk.green(`   ✅ Struktur /documentation telah diperbarui (Lean Mode).`),
  );
}

async function updateGitignore(targetDir) {
  const gitignorePath = path.join(targetDir, ".gitignore");
  const entry = "\n# Human-AI Nexus\nnexus/\n";

  try {
    if (await fs.pathExists(gitignorePath)) {
      const content = await fs.readFile(gitignorePath, "utf8");
      if (!content.includes("nexus/")) {
        await fs.appendFile(gitignorePath, entry);
        console.log(
          chalk.green(
            '   ✅ Security: "nexus/" telah ditambahkan ke .gitignore.',
          ),
        );
      }
    } else {
      await fs.writeFile(gitignorePath, entry);
      console.log(
        chalk.green(
          '   ✅ Security: File .gitignore baru dibuat dengan entri "nexus/".',
        ),
      );
    }
  } catch (err) {
    console.warn(chalk.yellow("   ⚠️ Warning: Gagal memperbarui .gitignore."));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
