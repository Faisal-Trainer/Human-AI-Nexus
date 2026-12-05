const fs = require("fs-extra");
const path = require("path");
const BasePhase = require("./BasePhase");
const NexusError = require("../NexusError");
const GuardPairsExtractor = require("../../tools/GuardPairsExtractor");
const ScannerDatasetExtractor = require("../../tools/ScannerDatasetExtractor");

class KnowledgePhase extends BasePhase {
  async run() {
    this.log("🧪 Starting HUB Distillation & Optimization Pipeline...", "info");

    // 1. Memory Pipeline: Pull data from harvest -> HUB and archive sessions
    await this.engine.memoryPipeline.optimize();

    // 2. Distiller: Standardize names and simplify content in HUB
    await this.engine.distiller.run(this.engine.activeRack);

    this.log("✨ HUB Distillation & Optimization Complete.", "success");
  }

  async harvest(sourcePath) {
    if (!sourcePath)
      throw new NexusError("HARVESTING", "Source path is required.");

    const projectName = path.basename(sourcePath);
    this.log(
      `🌾 Phase 6: Harvesting Knowledge from [${projectName}]...`,
      "info",
    );

    const docSource = path.join(sourcePath, "documentation");
    const nexusSource = path.join(sourcePath, "nexus");

    let primarySource = null;
    if (await fs.pathExists(nexusSource)) {
      primarySource = nexusSource;
    } else if (await fs.pathExists(docSource)) {
      primarySource = docSource;
    } else {
      primarySource = sourcePath;
    }

    const harvestRoot = path.join(
      this.engine.rootPath,
      "golden",
      "harvest",
      projectName,
    );
    await fs.ensureDir(harvestRoot);

    const foldersToHarvest = [
      { id: "raw" },
      { id: "audit" },
      { id: "planning" },
      { id: "summary" },
      { id: "algorithms" },
      { id: "records", alt: "short_term" },
      { id: "operational", alt: "records" },
      { id: "knowledge", alt: "long_term" },
      { id: "nexus_rules" },
      { id: "legal" },
    ];

    let filesHarvested = 0;
    let filesSkipped = 0;
    // 7️⃣ Harvest dedupe — skip identical .md (hash) to avoid redundant FS walk/copy
    const fastHarvest = (process.env.NEXUS_HARVEST_FAST || "1") !== "0";
    for (const folder of foldersToHarvest) {
      const srcFolder = await this.findRemoteFolder(
        sourcePath,
        primarySource,
        folder.id,
        folder.alt,
      );
      if (srcFolder) {
        const destFolder = path.join(harvestRoot, folder.id);
        await fs.ensureDir(destFolder);

        const files = await fs.readdir(srcFolder);
        for (const file of files) {
          if (file.endsWith(".md")) {
            const srcPath = path.join(srcFolder, file);
            const targetPath = path.join(destFolder, file);
            if (fastHarvest && (await fs.pathExists(targetPath))) {
              try {
                const [oldBuf, newBuf] = await Promise.all([
                  fs.readFile(targetPath),
                  fs.readFile(srcPath),
                ]);
                if (oldBuf.equals(newBuf)) {
                  filesSkipped++;
                  continue;
                }
                // Also skip if hash already seen in dest (duplicate content under different name not needed — keep simple: exact path only)
              } catch (_) {}
              const oldContent = await fs.readFile(targetPath, "utf8");
              const newContent = await fs.readFile(srcPath, "utf8");
              if (oldContent === newContent) {
                filesSkipped++;
                continue;
              }
              const merged = this.engine.wrapAsConditional(
                oldContent,
                newContent,
                `Collision in ${file} during harvest from ${projectName}`,
              );
              await fs.writeFile(targetPath, merged);
            } else if (await fs.pathExists(targetPath)) {
              const oldContent = await fs.readFile(targetPath, "utf8");
              const newContent = await fs.readFile(
                path.join(srcFolder, file),
                "utf8",
              );
              const merged = this.engine.wrapAsConditional(
                oldContent,
                newContent,
                `Collision in ${file} during harvest from ${projectName}`,
              );
              await fs.writeFile(targetPath, merged);
            } else {
              await fs.copy(srcPath, targetPath);
            }
            filesHarvested++;
          }
        }
      }
    }

    if (filesSkipped > 0)
      this.log(
        `⏭️ [Harvest] Skipped ${filesSkipped} identical artifact(s) (NEXUS_HARVEST_FAST=1).`,
        "info",
      );
    this.log(
      `✅ Harvesting Complete: ${filesHarvested} knowledge artifacts collected.`,
      "success",
    );

    // 🔩 Aliran 2 flywheel: promosikan pasangan rusak→terperbaiki guard
    // (logs/guard-telemetry/pairs.jsonl) yang dipancarkan loop regenerate ke
    // memory/datasets/guard-fixes.jsonl. Idempoten + fail-soft — kegagalan di
    // sini tak boleh membatalkan panen pengetahuan. Inilah jembatan yang membuat
    // folder dataset tumbuh dari siklus bangun/verifikasi.
    // PENTING (anchor): JANGAN teruskan this.engine.rootPath — saat regen itu
    // menunjuk ke PROJECT SANDBOX (tests/sandboxes/<id>) yang ter-reset tiap
    // fresh install, sehingga dataset tak pernah menumpuk permanen. GuardRunner
    // menulis pairs.jsonl ke REPO (anchor __dirname), jadi reader pun wajib pakai
    // REPO_ROOT default module agar fuel loop mengalir ke flywheel persisten.
    try {
      const gpe = new GuardPairsExtractor();
      const res = await gpe.extract();
      this.log(
        `🔩 [Dataset] guard-fixes.jsonl dipromosikan: ${res.records} record unik (dari ${res.scanned} pasangan mentah).`,
        "success",
      );
    } catch (e) {
      this.log(
        `⚠️ [Dataset] guard-fixes extract dilewati: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
    }

    // 🧬 Aliran 1 flywheel: materialisasi dataset LoRA per-scanner
    // (memory/datasets/scanner-<id>.jsonl) dari dua sumber yang selama ini hanya
    // dipromosikan manual lewat CLI `scan-dataset`: (A) pasangan konten→temuan
    // hasil ScannerLLMRunner di memory/datasets/scanners/<id>.jsonl, dan (B)
    // bucket resolved.jsonl gap tiap scanner. Idempoten (dedup per key) +
    // fail-soft — sumber belum ada / file korup tinggal dilewati. Anchor sama
    // seperti Aliran 2: REPO_ROOT default module, BUKAN rootPath sandbox.
    try {
      const sde = new ScannerDatasetExtractor();
      const results = await sde.extractAll();
      const parts = Object.entries(results)
        .filter(([, r]) => r.records > 0)
        .map(([id, r]) => `${id}=${r.records}`);
      this.log(
        parts.length
          ? `🧬 [Dataset] scanner-*.jsonl dipromosikan: ${parts.join(", ")}`
          : "🧬 [Dataset] scanner-*.jsonl: belum ada sumber terisi (dilewati).",
        parts.length ? "success" : "info",
      );
    } catch (e) {
      this.log(
        `⚠️ [Dataset] scanner extract dilewati: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
    }

    return filesHarvested;
  }

  async findRemoteFolder(sourcePath, primarySource, folderName, altName) {
    const potentials = [
      path.join(primarySource, folderName),
      path.join(primarySource, "memory", folderName),
      path.join(primarySource, "memory", altName || folderName),
      path.join(primarySource, "documentation", folderName),
      path.join(sourcePath, "documentation", folderName),
      path.join(sourcePath, "memory", folderName),
      path.join(sourcePath, folderName),
    ];
    for (const p of potentials) {
      if (await fs.pathExists(p)) {
        const files = await fs.readdir(p);
        if (files.length > 0) return p;
      }
    }
    return null;
  }

  async updateStatus() {
    this.log("📝 Updating System Status in README.md...", "info");
    const readmePath = path.join(this.engine.rootPath, "README.md");
    await this.engine.distiller.updateReadme(readmePath);
    this.log("✅ System Status Updated.", "success");
  }
}

module.exports = KnowledgePhase;
