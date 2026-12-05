// tests/TDD/SandboxProjectSetup.js
// NEXUS SHARED SANDBOX PROJECT SETUP MODULE
// Menggantikan duplikasi setupTALLProject() yang dulu tersebar di
// phase1_testing.js, setup_section2.js, setup_section3.js (ketiganya sudah
// dihapus — semua section kini berjalan lewat setup_dynamic_section.js).
//
// Perubahan utama:
// - Template: Laravel murni dari composer (bukan copy url-shortener)
// - Blueprint: Selalu regenerate (Opsi A)
// - DRY: Satu module untuk semua section

const fs = require("fs-extra");
const path = require("path");
const { execSync } = require("child_process");
const NexusEngine = require("../../agent/core/NexusEngine");
// 💡 plan P2: kandidat entitas domain deterministik (satu rumus dgn prompt).
const { buildSandboxReadme } = require("../../agent/core/blueprintHints");
const {
  resolveIsolatedOutputDir,
  planWriteOperations,
  confirmWritePlan,
} = require("../../agent/core/sandbox/SandboxIsolation");

const TEMPLATE_NAME = "laravel-fresh-template";

class SandboxProjectSetup {
  /**
   * @param {string} rootPath — Root path Nexus AI (e.g. tests/../..)
   * @param {string} sandboxesDir — Path ke folder sandboxes (e.g. tests/sandboxes)
   * @param {object} options
   * @param {string} options.sectionLabel — Label section untuk logging (e.g. "SECTION 1")
   * @param {string} options.mode — Audit mode: 'learning' | 'efficient'
   * @param {boolean} options.skipCleanCode — Skip clean code phase (default: false)
   */
  constructor(rootPath, sandboxesDir, options = {}) {
    this.rootPath = rootPath;
    this.sandboxesDir = sandboxesDir;
    this.templatePath = path.join(sandboxesDir, TEMPLATE_NAME);
    this.sectionLabel = options.sectionLabel || "SANDBOX";
    this.mode = options.mode || "learning";
    this.skipCleanCode = options.skipCleanCode || false;
    // Force blueprint regen: opsi eksplisit menang; jika tak diberi, auto-detect
    // dari argv (mis. `bun phase1_testing.js --project X --regenerate`). Ini
    // mengalir ke runCycle → _doRunCycle → blueprintApp({forceRegen}) (bypass cache).
    this.forceRegen =
      options.forceRegen !== undefined
        ? options.forceRegen
        : process.argv.includes("--regenerate") ||
          process.argv.includes("--regen") ||
          process.argv.includes("--force");
    this.readOnly =
      options.readOnly !== undefined
        ? Boolean(options.readOnly)
        : process.argv.includes("--read-only");
    this.isolated =
      options.isolated !== undefined
        ? Boolean(options.isolated)
        : process.argv.includes("--isolated");
    const outIdx = process.argv.indexOf("--output-dir");
    this.outputDir =
      options.outputDir !== undefined
        ? options.outputDir
        : outIdx >= 0 && process.argv[outIdx + 1]
          ? process.argv[outIdx + 1]
          : null;
    this.autoConfirm =
      options.autoConfirm !== undefined
        ? Boolean(options.autoConfirm)
        : process.argv.includes("--yes") ||
          process.argv.includes("-y") ||
          process.env.NEXUS_SANDBOX_AUTO_CONFIRM === "1";
    this.confirmWrite = options.confirmWrite || null;
  }

  /**
   * Nexus Office heartbeat: tulis project aktif + fase ke logs/office/active_project.json.
   * Aditif & gagal-diam — tidak pernah menjatuhkan pipeline.
   * @param {string} projectName
   * @param {string} phase — "install" | "cycle" | "harvest" | "done"
   */
  async _officePhase(projectName, phase) {
    try {
      const dir = path.join(this.rootPath, "logs", "office");
      await fs.ensureDir(dir);
      await fs.writeJson(
        path.join(dir, "active_project.json"),
        {
          project: projectName,
          sectionLabel: this.sectionLabel,
          phase,
          at: new Date().toISOString(),
        },
        { spaces: 2 },
      );
    } catch (_) {
      /* telemetry saja — abaikan error */
    }
  }

  /**
   * Pastikan template Laravel murni tersedia di sandboxes/laravel-fresh-template.
   * Jika belum ada, jalankan `composer create-project laravel/laravel`.
   * @returns {Promise<boolean>} true jika template tersedia
   */
  async ensureTemplate() {
    if (await fs.pathExists(path.join(this.templatePath, "artisan"))) {
      console.log(
        `   ✅ Template Laravel murni sudah tersedia: ${TEMPLATE_NAME}`,
      );
      // Pastikan paket Livewire terpasang di template
      const livewirePath = path.join(this.templatePath, "vendor", "livewire");
      if (!(await fs.pathExists(livewirePath))) {
        console.log(`   🔌 Menginstal livewire/livewire ke template...`);
        try {
          execSync("composer require livewire/livewire --no-interaction", {
            cwd: this.templatePath,
            stdio: "inherit",
            timeout: 180000,
          });
        } catch (lwErr) {
          console.warn(`   ⚠️ Gagal auto-install Livewire: ${lwErr.message}`);
        }
      }
      await this._patchTemplateAutoloader();
      return true;
    }

    console.log(`   🔧 Membuat template Laravel murni via composer...`);
    console.log(`   📍 Target: ${this.templatePath}`);

    try {
      await fs.ensureDir(this.sandboxesDir);

      // Hapus folder setengah jadi jika ada
      if (await fs.pathExists(this.templatePath)) {
        await fs.remove(this.templatePath);
      }

      execSync(
        `composer create-project laravel/laravel "${this.templatePath}" --prefer-dist --no-interaction`,
        {
          stdio: "inherit",
          timeout: 300000, // 5 menit timeout
          cwd: this.sandboxesDir,
        },
      );

      // Verifikasi artisan file ada
      if (!(await fs.pathExists(path.join(this.templatePath, "artisan")))) {
        throw new Error("artisan file not found after composer create-project");
      }

      // Pasang Livewire
      try {
        console.log(`   🔌 Menginstal livewire/livewire ke template...`);
        execSync("composer require livewire/livewire --no-interaction", {
          cwd: this.templatePath,
          stdio: "inherit",
          timeout: 180000,
        });
      } catch (lwErr) {
        console.warn(
          `   ⚠️ Gagal install Livewire di template baru: ${lwErr.message}`,
        );
      }

      // Setup SQLite default di template
      const envPath = path.join(this.templatePath, ".env");
      if (await fs.pathExists(envPath)) {
        let env = await fs.readFile(envPath, "utf8");
        env = env.replace(/DB_CONNECTION=.*/g, "DB_CONNECTION=sqlite");
        // Hapus DB config yang tidak perlu untuk SQLite
        env = env.replace(/DB_HOST=.*/g, "# DB_HOST=127.0.0.1");
        env = env.replace(/DB_PORT=.*/g, "# DB_PORT=3306");
        env = env.replace(/DB_DATABASE=.*/g, "# DB_DATABASE=laravel");
        env = env.replace(/DB_USERNAME=.*/g, "# DB_USERNAME=root");
        env = env.replace(/DB_PASSWORD=.*/g, "# DB_PASSWORD=");
        await fs.writeFile(envPath, env);
      }

      // Buat SQLite database file kosong
      const dbDir = path.join(this.templatePath, "database");
      await fs.ensureDir(dbDir);
      await fs.writeFile(path.join(dbDir, "database.sqlite"), "");

      console.log(`   ✅ Template Laravel murni berhasil dibuat.`);
      return true;
    } catch (err) {
      console.error(`   ❌ Gagal membuat template Laravel: ${err.message}`);
      console.error(
        `   💡 Pastikan 'composer' dan 'php' terinstall dan ada di PATH.`,
      );
      return false;
    }
  }

  /**
   * Pipeline utama untuk setup satu project sandbox.
   *
   * @param {object} project — { name: string, tags: string[] }
   * @param {object} piper — EvolutionPiper instance
   * @param {object} overrides — Override options per project (e.g. { mode: 'efficient' })
   */
  async setupProject(project, piper, overrides = {}) {
    const projectName = typeof project === "string" ? project : project.name;
    const projectTags = typeof project === "string" ? [] : project.tags || [];
    const defaultTargetPath = path.join(this.sandboxesDir, projectName);
    const mode = overrides.mode || this.mode;
    const readOnly =
      overrides.readOnly !== undefined ? Boolean(overrides.readOnly) : this.readOnly;
    const isolated =
      overrides.isolated !== undefined ? Boolean(overrides.isolated) : this.isolated;
    const outputDirOpt =
      overrides.outputDir !== undefined ? overrides.outputDir : this.outputDir;

    // ── READ-ONLY AUDIT MODE: dijamin tidak menulis ke proyek target
    if (readOnly) {
      const isolatedAuditDir = resolveIsolatedOutputDir({
        targetPath: defaultTargetPath,
        projectName,
        outputDir: outputDirOpt,
        readOnly: true,
      });
      console.log(`\n${"=".repeat(56)}`);
      console.log(`🔒 [${this.sectionLabel}] READ-ONLY AUDIT: ${projectName}`);
      console.log(`   📂 Target (tidak diubah): ${defaultTargetPath}`);
      console.log(`   📄 Output terisolasi: ${isolatedAuditDir}`);
      console.log(`${"=".repeat(56)}`);
      const auditEngine = new NexusEngine({
        rootPath: defaultTargetPath,
        preloadModel: false,
        readOnly: true,
        outputDir: isolatedAuditDir,
      });
      const report = await auditEngine.audit(defaultTargetPath, {
        mode,
        readOnly: true,
        outputDir: isolatedAuditDir,
      });
      return {
        mode: "read-only",
        targetPath: defaultTargetPath,
        outputDir: isolatedAuditDir,
        report,
      };
    }

    // ── ISOLATED OUTPUT DIR: pisahkan output runner ke direktori eksplisit
    let targetPath = defaultTargetPath;
    if (outputDirOpt || isolated) {
      const isolatedRoot = resolveIsolatedOutputDir({
        targetPath: defaultTargetPath,
        projectName,
        outputDir: outputDirOpt,
        isolated,
        readOnly: false,
      });
      targetPath = outputDirOpt
        ? path.join(isolatedRoot, projectName)
        : isolatedRoot;
    }

    // ── WRITE-MODE PREVIEW & CONFIRMATION GATE
    const targetExists = await fs.pathExists(targetPath);
    const writePlan = await planWriteOperations({
      targetPath,
      targetExists,
    });
    const confirmation = await confirmWritePlan(writePlan, {
      autoConfirm:
        overrides.autoConfirm !== undefined
          ? Boolean(overrides.autoConfirm)
          : this.autoConfirm,
      confirmWrite: overrides.confirmWrite || this.confirmWrite,
    });
    if (!confirmation.confirmed) {
      console.log(
        `   ⏹️ [${projectName}] Penulisan dibatalkan (${confirmation.reason}). Proyek target tidak diubah.`,
      );
      return {
        mode: "aborted",
        reason: confirmation.reason,
        targetPath,
        plan: writePlan,
      };
    }

    console.log(`\n${"=".repeat(56)}`);
    console.log(`🚀 [${this.sectionLabel}] PROJECT: ${projectName}`);
    if (targetPath !== defaultTargetPath) {
      console.log(`   🧪 Isolated Output: ${targetPath}`);
    }
    if (projectTags.length > 0) {
      console.log(`🏷️  Tags: ${projectTags.join(", ")}`);
    }
    console.log(`${"=".repeat(56)}`);
    await this._officePhase(projectName, "install");

    // ── STEP 1: Backup nexus knowledge (jika ada dari run sebelumnya)
    const nexusPath = path.join(targetPath, "nexus");
    const nexusBackup = path.join(targetPath, "_nexus_backup");
    if (await fs.pathExists(nexusPath)) {
      console.log(`   💾 Backing up existing nexus knowledge...`);
      await fs.copy(nexusPath, nexusBackup);
    }

    // ── STEP 2: Fresh Laravel install dari template
    console.log(`   📂 Installing fresh Laravel project...`);
    await this._installFromTemplate(targetPath, projectName);

    // ── STEP 3: Konfigurasi .env
    console.log(`   ⚙️  Configuring environment...`);
    await this._configureEnv(targetPath, projectName);

    // ── STEP 4: Restore nexus knowledge
    if (await fs.pathExists(nexusBackup)) {
      console.log(`   🧠 Restoring previous nexus knowledge...`);
      await fs.copy(nexusBackup, nexusPath);
      await fs.remove(nexusBackup);
    } else {
      await fs.ensureDir(nexusPath);
    }

    // STEP 5: Inject README project-spesifik (dengan konteks domain utk Blueprint).
    // Template TUNGGAL via buildSandboxReadme — byte-identik dengan seed
    // `nexus blueprint --all`, sehingga md5(README) yang mengunci cache blueprintApp
    // cocok lintas jalur → blueprint hasil --all langsung cache-HIT di sandbox.
    const sectionDesc = overrides.sectionDescription || this.sectionLabel;
    const readme = buildSandboxReadme({
      projectName,
      tags: projectTags,
      sectionDesc,
      description:
        project && typeof project === "object" ? project.description || "" : "",
    });
    await fs.writeFile(path.join(targetPath, "README.md"), readme);
    // ── STEP 6: Hapus blueprint lama (Opsi A — selalu regenerate)
    const blueprintPath = path.join(targetPath, "NEXUS_BLUEPRINT.json");
    if (await fs.pathExists(blueprintPath)) {
      console.log(`   🔄 Removing old blueprint (always regenerate)...`);
      await fs.remove(blueprintPath);
    }

    // ── STEP 7: Migrate database (fresh + force)
    console.log(`   🗄️  Migrating SQLite database...`);
    await this._migrateDatabase(targetPath);

    // ── STEP 8: Reset cycle counter (guardrail — setiap project = fresh session)
    await piper.resetCycleCounter();

    // ── STEP 9: Nexus Autonomous Cycle
    console.log(`   🤖 Starting Nexus Autonomous Cycle (mode: ${mode})...`);
    await this._officePhase(projectName, "cycle");
    // preloadModel:false → engine tidak warm-up LLM di constructor; model
    // tetap lazy-load saat inferensi pertama. Mencegah dua salinan model
    // berebut VRAM 2GB saat office server hidup bersamaan (segfault Vulkan).
    const engine = new NexusEngine({
      rootPath: targetPath,
      preloadModel: false,
    });
    await engine.runCycle({
      mode,
      allowSensitive: true,
      forceRegen: this.forceRegen,
    });

    // 🔁 Vulkan workaround: context lokal di-reuse (singleton
    // LocalIntelligence) antar generasi DAN antar project dalam satu proses —
    // sengaja tidak dipanggil disposeSharedContext() di sini: native dispose
    // context besar di Vulkan memicu segfault ggml-vulkan (use-after-free),
    // sedangkan reuse menjaga VRAM tetap datar (1 context), dan OS reclaim
    // saat proses section berganti.

    // FIX #3 — cleanCodeAndVerify() SUDAH dipanggil di dalam runCycle() (NexusEngine._doRunCycle).
    // Menghapus panggilan duplikat di sini untuk menghemat ~30-60 detik per project.
    // Step 9.5 removed: was causing double migrate:fresh + double stability loop.

    // ── STEP 10: Harvest wisdom ke Golden HUB
    console.log(`   🌾 Harvesting knowledge to Golden HUB...`);
    await this._officePhase(projectName, "harvest");
    await engine.harvest(targetPath);

    await this._officePhase(projectName, "done");
    console.log(`\n🚀 FULL LARAVEL APP READY - ${projectName}`);
    console.log(`📁 Path: ${targetPath}`);
    console.log(`🌐 Akses: http://localhost:8000 (php artisan serve)`);
    console.log(`✅ [${projectName}] pipeline complete.\n`);

    // FIX #11 — Cooldown antar project: beri sistem napas 2 detik
    // untuk释放 RAM/CPU sebelum project berikutnya
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  /**
   * Create a directory junction (Windows) or symlink.
   * @param {string} targetDir — Target actual directory
   * @param {string} linkDir — Destination link path
   * @returns {Promise<boolean>}
   */
  async _createJunction(targetDir, linkDir) {
    if (!(await fs.pathExists(targetDir))) return false;
    try {
      if (await fs.pathExists(linkDir)) {
        await fs.remove(linkDir).catch(() => {});
      }
      if (process.platform === "win32") {
        execSync(`cmd /c mklink /J "${linkDir}" "${targetDir}"`, {
          stdio: "ignore",
        });
      } else {
        await fs.symlink(targetDir, linkDir, "junction");
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Install project dari template Laravel murni.
   * Menggunakan Windows Junctions untuk instant linking vendor/node_modules.
   */
  async _installFromTemplate(targetPath, projectName) {
    const hasDeps = await fs.pathExists(path.join(targetPath, "node_modules"));
    const hasVendor = await fs.pathExists(path.join(targetPath, "vendor"));

    const tempDeps = path.join(
      targetPath,
      "..",
      `${projectName}_node_modules_temp`,
    );
    const tempVendor = path.join(
      targetPath,
      "..",
      `${projectName}_vendor_temp`,
    );

    // Backup deps jika ada (untuk skip re-download)
    if (hasDeps) {
      await fs
        .rename(path.join(targetPath, "node_modules"), tempDeps)
        .catch(() => {});
    }
    if (hasVendor) {
      await fs
        .rename(path.join(targetPath, "vendor"), tempVendor)
        .catch(() => {});
    }

    // Hapus folder project lama
    if (await fs.pathExists(targetPath)) {
      await fs.remove(targetPath).catch(() => {});
    }
    await fs.ensureDir(targetPath);

    // Coba native orchestrator dulu (jika tersedia)
    const orchestratorPath = path.join(
      this.rootPath,
      "nexus",
      "native",
      "sandbox_orchestrator.exe",
    );
    let nativeCopySuccess = false;

    if (await fs.pathExists(orchestratorPath)) {
      try {
        execSync(
          `"${orchestratorPath}" setup "${this.templatePath}" "${targetPath}" "${projectName}"`,
          { stdio: "ignore" },
        );
        console.log(`   🚀 Cloned via C++ Native Sandbox Orchestrator.`);
        nativeCopySuccess = true;
      } catch (e) {
        console.log(
          `   ⚡ Native binary bypassed (C++ runtime absent). Using optimized JS copy.`,
        );
      }
    }

    if (!nativeCopySuccess) {
      // Copy project structure tanpa node_modules, vendor, dan symlink public/storage (EPERM di Windows)
      await fs.copy(this.templatePath, targetPath, {
        filter: (src) => {
          if (src.includes(path.join(TEMPLATE_NAME, "nexus"))) return false;
          if (/(\\|\/)(node_modules|vendor)(\\|\/|$)/.test(src)) return false;
          if (/(\\|\/)public(\\|\/)storage(\\|\/|$)/.test(src)) return false;
          return true;
        },
      });
    }

    // ⚡ OPTIMIZATION: Restore backed up deps atau buat junction instan dari template
    const templateVendor = path.join(this.templatePath, "vendor");
    const templateNodeModules = path.join(this.templatePath, "node_modules");

    if (hasVendor && (await fs.pathExists(tempVendor))) {
      await fs
        .rename(tempVendor, path.join(targetPath, "vendor"))
        .catch(() => {});
    } else if (await fs.pathExists(templateVendor)) {
      const junctioned = await this._createJunction(
        templateVendor,
        path.join(targetPath, "vendor"),
      );
      if (!junctioned) {
        await fs
          .copy(templateVendor, path.join(targetPath, "vendor"))
          .catch(() => {});
      }
    }

    if (hasDeps && (await fs.pathExists(tempDeps))) {
      await fs
        .rename(tempDeps, path.join(targetPath, "node_modules"))
        .catch(() => {});
    } else if (await fs.pathExists(templateNodeModules)) {
      const junctioned = await this._createJunction(
        templateNodeModules,
        path.join(targetPath, "node_modules"),
      );
      if (!junctioned) {
        await fs
          .copy(templateNodeModules, path.join(targetPath, "node_modules"))
          .catch(() => {});
      }
    }

    // Pastikan bootstrap/cache bersih agar package discovery selalu membaca paket terkini
    const cacheDir = path.join(targetPath, "bootstrap", "cache");
    if (await fs.pathExists(cacheDir)) {
      const files = await fs.readdir(cacheDir);
      for (const file of files) {
        if (file.endsWith(".php")) {
          await fs.remove(path.join(cacheDir, file)).catch(() => {});
        }
      }
    }
    // FIX #6 — bersihkan juga compiled manifest TEMPLATE. Sandbox me-junction
    // vendor ke template, sehingga jalur cache (bootstrap/cache/services.php)
    // dapat ter-resolve ke manifest template lewat realpath vendor. Jika manifest
    // template basi (mis. eager-register provider spatie yang foldernya sudah tidak
    // ada di vendor), SETIAP boot artisan/phpunit fatal "Class ...ServiceProvider
    // not found" dan optimize:clear pun tak bisa dijalankan (deadlock boot).
    // Runtime cache = regenerable, aman dihapus; akan dibangun ulang dari
    // installed.json aktual (tanpa paket phantom) pada boot berikutnya.
    const templateCacheDir = path.join(this.templatePath, "bootstrap", "cache");
    if (await fs.pathExists(templateCacheDir)) {
      const tFiles = await fs.readdir(templateCacheDir);
      for (const file of tFiles) {
        if (file.endsWith(".php")) {
          await fs.remove(path.join(templateCacheDir, file)).catch(() => {});
        }
      }
    }
    // Pastikan autoloader template mendukung junctioned sandboxes
    await this._patchTemplateAutoloader();
  }

  /**
   * Patch autoload.php di template agar dynamic PSR-4 membaca app/ dan database/ dari sandbox aktif.
   */
  async _patchTemplateAutoloader() {
    const autoloadFile = path.join(this.templatePath, "vendor", "autoload.php");
    if (!(await fs.pathExists(autoloadFile))) return;
    let content = await fs.readFile(autoloadFile, "utf8");

    // Composer emits `return ComposerAutoloaderInit...::getLoader();`. Capture it
    // into $loader so we can register extra PSR-4 paths AFTER the loader is built.
    if (!content.includes("$loader = ComposerAutoloaderInit")) {
      content = content.replace(
        /return(\s+)(ComposerAutoloaderInit\w+::getLoader\(\);)/,
        (_m, ws, rest) => "$loader =" + ws + rest,
      );
    }

    // Drop any prior patch (old getcwd()-only or a previous canonical block) then
    // re-append the current canonical block. This keeps re-runs idempotent AND
    // self-heals templates generated by an earlier, buggy version of the patch.
    const loaderMatch = content.match(
      /\$loader\s*=\s*ComposerAutoloaderInit\w+::getLoader\(\);/,
    );
    if (!loaderMatch) return; // unexpected structure — leave untouched
    const cut = content.indexOf(loaderMatch[0]) + loaderMatch[0].length;
    content =
      content.slice(0, cut) +
      "\n\n" +
      this._junctionAutoloadBlock() +
      "\n\nreturn $loader;\n";

    await fs.writeFile(autoloadFile, content, "utf8");
  }

  // PHP block appended to the template's vendor/autoload.php so junctioned sandbox
  // projects autoload their own App\ / Database\ namespaces even when
  // `php artisan serve` sets the process CWD to <project>/public.
  _junctionAutoloadBlock() {
    return `// Support junctioned sandboxes: register the invoking project's namespaces.
// NOTE: \`php artisan serve\` runs the built-in server with CWD = public_path(),
// so getcwd() can be .../public instead of the project root. Walk upward to the
// real Laravel base path (a dir containing app/ plus artisan|composer.json).
$nexusCwd = getcwd();
$nexusRoot = null;
for ($nexusI = 0; $nexusI < 8 && $nexusCwd; $nexusI++) {
    if (is_dir($nexusCwd . DIRECTORY_SEPARATOR . 'app')
        && (file_exists($nexusCwd . DIRECTORY_SEPARATOR . 'artisan')
            || file_exists($nexusCwd . DIRECTORY_SEPARATOR . 'composer.json'))) {
        $nexusRoot = $nexusCwd;
        break;
    }
    $nexusParent = dirname($nexusCwd);
    if ($nexusParent === $nexusCwd) {
        break;
    }
    $nexusCwd = $nexusParent;
}
if ($nexusRoot) {
    $loader->addPsr4('App\\\\', $nexusRoot . DIRECTORY_SEPARATOR . 'app', true);
    $nexusDb = $nexusRoot . DIRECTORY_SEPARATOR . 'database';
    if (is_dir($nexusDb . DIRECTORY_SEPARATOR . 'seeders')) {
        $loader->addPsr4('Database\\\\Seeders\\\\', $nexusDb . DIRECTORY_SEPARATOR . 'seeders', true);
    }
    if (is_dir($nexusDb . DIRECTORY_SEPARATOR . 'factories')) {
        $loader->addPsr4('Database\\\\Factories\\\\', $nexusDb . DIRECTORY_SEPARATOR . 'factories', true);
    }
}`;
  }

  /**
   * Configure .env file untuk project sandbox.
   */
  async _configureEnv(targetPath, projectName) {
    const envPath = path.join(targetPath, ".env");
    if (await fs.pathExists(envPath)) {
      let env = await fs.readFile(envPath, "utf8");
      env = env.replace(/APP_NAME=.*/g, `APP_NAME=${projectName}`);
      env = env.replace(/DB_CONNECTION=.*/g, "DB_CONNECTION=sqlite");
      await fs.writeFile(envPath, env);
    }

    // Ensure api.php is registered in bootstrap/app.php for Laravel 11/12
    const bootstrapApp = path.join(targetPath, "bootstrap", "app.php");
    if (await fs.pathExists(bootstrapApp)) {
      let bContent = await fs.readFile(bootstrapApp, "utf8");
      if (
        !bContent.includes("routes/api.php") &&
        bContent.includes("routes/web.php")
      ) {
        bContent = bContent.replace(
          /web:\s*__DIR__\s*\.\s*['"]\/..\/routes\/web\.php['"],/g,
          "web: __DIR__.'/../routes/web.php',\n        api: __DIR__.'/../routes/api.php',",
        );
        await fs.writeFile(bootstrapApp, bContent);
      }
    }

    // FIX: Ensure routes/api.php actually exists (prevents "Failed to open stream" crash)
    const apiRoutePath = path.join(targetPath, "routes", "api.php");
    if (!(await fs.pathExists(apiRoutePath))) {
      await fs.ensureDir(path.join(targetPath, "routes"));
      await fs.writeFile(
        apiRoutePath,
        `<?php\n\nuse Illuminate\\Support\\Facades\\Route;\n\n// API Routes\n`,
      );
    }
  }

  /**
   * Setup SQLite database dan jalankan migrate.
   */
  async _migrateDatabase(targetPath) {
    const dbPath = path.join(targetPath, "database", "database.sqlite");
    await fs.remove(dbPath).catch(() => {});
    await fs.writeFile(dbPath, "");
    try {
      execSync("php artisan migrate:fresh --force", {
        cwd: targetPath,
        stdio: "ignore",
      });
      console.log(`   ✅ Database migrated.`);

      // Seed database if seeders exist to populate initial content
      try {
        execSync("php artisan db:seed --force", {
          cwd: targetPath,
          stdio: "ignore",
        });
        console.log(`   🌱 Database seeded with initial data.`);
      } catch (_) {}
    } catch (e) {
      console.warn(
        `   ⚠️  Migrate failed (non-fatal): ${e.message.slice(0, 80)}`,
      );
    }
  }
}

module.exports = SandboxProjectSetup;
