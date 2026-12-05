// agent/core/ModelTrainer.js — v1.0
// NEXUS Model Training Pipeline
// Orchestrates: Dataset Extraction → LoRA Fine-Tuning → GGUF Conversion → Quantization
//
// Pipeline:
//   1. nexus extract-dataset  → memory/datasets/nexus-sft-dataset.jsonl
//   2. python train_lora.py   → LoRA adapter (adapters/)
//   3. llama.cpp merge        → merged model (FP16)
//   4. llama.cpp quantize     → GGUF Q4_K_M (models/)
//
// Requirements:
//   - Python 3.10+ with Unsloth (pip install -r train_requirements.txt)
//   - llama.cpp compiled (or pre-built binary in nexus/native/)
//   - Base model in models/ folder (e.g. qwen2.5-coder-3b-instruct-q4_k_m.gguf)
//   - GPU recommended but CPU training supported (slow)

const fs = require("fs-extra");
const path = require("path");
const { spawn } = require("child_process");

class ModelTrainer {
  constructor(rootPath) {
    this.rootPath = rootPath;
    this.modelsDir = path.join(rootPath, "models");
    this.datasetsDir = path.join(rootPath, "memory", "datasets");
    this.adaptersDir = path.join(rootPath, "models", "adapters");
    this.scriptsDir = path.join(rootPath, "agent", "scripts");
    this.nativeDir = path.join(rootPath, "nexus", "native");
  }

  /**
   * Full training pipeline: extract → train → merge → quantize
   */
  async train(options = {}) {
    const startTime = Date.now();
    const scannerId = options.scannerId || null; // Tahap 3: LoRA per-scanner
    // FIX#41 — target khusus "guard-forge": dataset komposisi guard-fixes +
    // descriptor proposals (bahan latih model penulis guard). Aditif: tanpa
    // flag, perilaku train/scan-train lama tidak berubah sedikit pun.
    const target = options.target || null;
    const baseModel =
      options.baseModel || "qwen2.5-coder-3b-instruct-q4_k_m.gguf";
    const outputName =
      options.outputName ||
      (scannerId
        ? `nexus-${scannerId}.gguf`
        : target === "guard-forge"
          ? "nexus-guard-forge.gguf"
          : "nexus-1-coder.gguf");
    const rank = options.rank || 16; // LoRA rank (8/16/32/64)
    const epochs = options.epochs || 3;
    const useGpu = options.gpu !== false;
    const adapterTag = scannerId
      ? `nexus-${scannerId}-lora`
      : target === "guard-forge"
        ? "nexus-guard-forge-lora"
        : "nexus-lora";

    console.log("\n╔══════════════════════════════════════════════════════╗");
    console.log("║  🧠 NEXUS MODEL TRAINING PIPELINE                     ║");
    console.log("║  Dataset → LoRA → Merge → GGUF Quantization          ║");
    console.log("╚══════════════════════════════════════════════════════╝\n");

    console.log(
      `   ${
        scannerId
          ? `Scanner    : ${scannerId}`
          : target === "guard-forge"
            ? "Target     : guard-forge (guard-fixes + proposals)"
            : "Target     : dataset SFT umum"
      }`,
    );
    console.log(`   Base Model : ${baseModel}`);
    console.log(`   Output     : ${outputName}`);
    console.log(`   LoRA Rank  : ${rank}`);
    console.log(`   Epochs     : ${epochs}`);
    console.log(`   GPU        : ${useGpu ? "Enabled" : "CPU only"}\n`);

    // ── STEP 1: Verify prerequisites ──
    console.log("📋 Step 1/5: Verifying prerequisites...");
    const prereqs = await this.checkPrerequisites(baseModel);
    if (!prereqs.ok) {
      console.error(
        `❌ Prerequisites check failed:\n${prereqs.errors.join("\n")}`,
      );
      console.log("\n💡 Fix the above issues and retry.\n");
      return false;
    }
    console.log("   ✅ All prerequisites met.\n");

    // ── STEP 2: Extract dataset ──
    console.log("📊 Step 2/5: Extracting training dataset...");
    const datasetPath = scannerId
      ? await this.extractScannerDataset(scannerId)
      : target === "guard-forge"
        ? await this.extractGuardForgeDataset()
        : await this.extractDataset();
    if (!datasetPath) {
      console.error(
        "❌ Dataset extraction failed. No training data available.",
      );
      return false;
    }

    const recordCount = await this.countDatasetRecords(datasetPath);
    console.log(
      `   ✅ Dataset ready: ${recordCount} records at ${path.relative(this.rootPath, datasetPath)}\n`,
    );

    if (recordCount < 10) {
      console.warn(
        "⚠️  Dataset has fewer than 10 records. Training may produce poor results.",
      );
      console.warn(
        '   Run "nexus sandbox" first to generate more training data.\n',
      );
    }

    // ── STEP 3: LoRA Fine-Tuning ──
    console.log("🔬 Step 3/5: LoRA Fine-Tuning...");
    const adapterPath = await this.runLoRATraining({
      datasetPath,
      baseModel,
      rank,
      epochs,
      useGpu,
      adapterTag,
    });
    if (!adapterPath) {
      console.error("❌ LoRA training failed.");
      return false;
    }
    console.log(
      `   ✅ LoRA adapter saved: ${path.relative(this.rootPath, adapterPath)}\n`,
    );

    // ── STEP 4: Merge adapter into base model ──
    console.log("🔗 Step 4/5: Merging LoRA adapter into base model...");
    const mergedPath = await this.mergeAdapter({
      baseModel,
      adapterPath,
    });
    if (!mergedPath) {
      console.error("❌ Model merge failed.");
      return false;
    }
    console.log(
      `   ✅ Merged model: ${path.relative(this.rootPath, mergedPath)}\n`,
    );

    // ── STEP 5: Quantize to GGUF ──
    console.log("📦 Step 5/5: Quantizing to GGUF Q4_K_M...");
    const outputPath = await this.quantizeModel({
      mergedPath,
      outputName,
    });
    if (!outputPath) {
      console.error("❌ Quantization failed.");
      return false;
    }

    const elapsed = ((Date.now() - startTime) / 1000 / 60).toFixed(1);
    const outputSize = (await fs.stat(outputPath)).size / (1024 * 1024);

    console.log(
      `   ✅ Quantized model: ${path.relative(this.rootPath, outputPath)}`,
    );
    console.log(`   📦 Size: ${outputSize.toFixed(1)} MB\n`);

    console.log("═".repeat(56));
    console.log("🎉 TRAINING PIPELINE COMPLETE!");
    console.log("═".repeat(56));
    console.log(`   Model  : ${outputPath}`);
    console.log(`   Size   : ${outputSize.toFixed(1)} MB`);
    console.log(`   Time   : ${elapsed} minutes`);
    console.log(`   Records: ${recordCount}`);
    console.log(`\n   To use: Update LocalIntelligence.js modelPath to:`);
    console.log(`   "${outputName}"`);
    console.log("═".repeat(56));

    // Cleanup intermediate files
    await this.cleanup(mergedPath);

    return outputPath;
  }

  /**
   * Check all prerequisites before training
   */
  async checkPrerequisites(baseModel) {
    const errors = [];
    const warnings = [];

    // Check Python
    let pythonCmd = null;
    try {
      const ver = await this._exec("python", ["--version"], { timeout: 5000 });
      pythonCmd = "python";
      console.log(`   ${ver.trim()}`);
    } catch (e) {
      try {
        const ver = await this._exec("python3", ["--version"], {
          timeout: 5000,
        });
        pythonCmd = "python3";
        console.log(`   ${ver.trim()}`);
      } catch (e2) {
        errors.push(
          "   ❌ Python not found. Install Python 3.10+ from https://python.org",
        );
      }
    }

    // Check base model
    const modelPath = path.join(this.modelsDir, baseModel);
    if (!(await fs.pathExists(modelPath))) {
      errors.push(`   ❌ Base model not found: ${modelPath}`);
      errors.push(
        `   💡 Download with: curl -L -o models/${baseModel} "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/${baseModel}"`,
      );
    }

    // Check training script
    const trainScript = path.join(this.scriptsDir, "train_lora.py");
    if (!(await fs.pathExists(trainScript))) {
      errors.push(`   ❌ Training script not found: ${trainScript}`);
    }

    // Check requirements.txt
    const reqFile = path.join(this.scriptsDir, "train_requirements.txt");
    if (!(await fs.pathExists(reqFile))) {
      errors.push(`   ❌ Requirements file not found: ${reqFile}`);
    }

    // Check Unsloth (Python package) — WARNING only, not blocking
    if (pythonCmd) {
      try {
        await this._exec(pythonCmd, ["-c", "import unsloth"], {
          timeout: 15000,
        });
        console.log(
          "   ✅ Unsloth detected (GPU-optimized training available)",
        );
      } catch (e) {
        warnings.push(
          "   ⚠️  Unsloth not installed. Training will use fallback mode (transformers + peft).",
        );
        warnings.push(
          "   💡 For faster GPU training: pip install -r agent/scripts/train_requirements.txt",
        );
      }
    }

    // Print warnings (non-blocking)
    for (const w of warnings) console.warn(w);

    return { ok: errors.length === 0, errors, warnings };
  }

  /**
   * Extract training dataset using existing DatasetExtractor
   */
  async extractDataset() {
    const DatasetExtractor = require("../tools/DatasetExtractor");
    const extractor = new DatasetExtractor(this.rootPath);
    await extractor.extract();

    const datasetPath = path.join(this.datasetsDir, "nexus-sft-dataset.jsonl");
    if (await fs.pathExists(datasetPath)) return datasetPath;

    // Fallback to retro dataset
    const retroPath = path.join(this.datasetsDir, "nexus-retro-dataset.jsonl");
    if (await fs.pathExists(retroPath)) return retroPath;

    return null;
  }

  /**
   * FIX#41 — dataset guard-forge: refresh guard-fixes dari telemetri lalu
   * komposisi + descriptor proposals yang lolos validator. Anchor rootPath
   * trainer (repo) — bukan sandbox.
   */
  async extractGuardForgeDataset() {
    const GuardForgeDatasetExtractor = require("../tools/GuardForgeDatasetExtractor");
    const gfe = new GuardForgeDatasetExtractor(this.rootPath);
    const res = await gfe.extract({ refreshGuardFixes: true });
    console.log(
      `   ⚒️ guard-forge: ${res.records} record (guard-fixes=${res.fromGuardFixes}, proposals=${res.fromProposals})`,
    );
    if (await fs.pathExists(res.datasetPath)) return res.datasetPath;
    return null;
  }

  /**
   * Tahap 3: dataset LoRA khusus SATU scanner (pasangan scanner-llm + resolved-gap).
   * null bila dataset kosong → train abort sebelum sentuh Python (aman di Vega 8).
   */
  async extractScannerDataset(scannerId) {
    const ScannerDatasetExtractor = require("../tools/ScannerDatasetExtractor");
    const extractor = new ScannerDatasetExtractor(this.rootPath);
    const res = await extractor.extract(scannerId);
    if (!res.records) {
      console.warn(
        `   ⚠️  Dataset scanner-${scannerId} kosong — jalankan audit dengan NEXUS_SCANNER_LLM=1 dulu untuk mengisi flywheel.`,
      );
      return null;
    }
    console.log(
      `   🧬 ${res.records} sampel (provenance: ${Object.entries(res.bySource)
        .map(([s, n]) => `${s}=${n}`)
        .join(", ")})`,
    );
    return res.datasetPath;
  }

  /**
   * Rencana train per-scanner — PURE (tanpa fs/Python): untuk --dry-run & TDD.
   * Nama path = SATU sumber kebenaran: dipakai planner DAN pipeline train.
   */
  resolveScanTrainPlan({
    scannerId,
    rank = 16,
    epochs = 3,
    baseModel = "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
  } = {}) {
    const { SCANNER_IDS } = require("../tools/ScannerDatasetExtractor");
    if (!scannerId) {
      throw new Error(
        `resolveScanTrainPlan butuh scannerId — roster: ${SCANNER_IDS.join(", ")}`,
      );
    }
    if (!SCANNER_IDS.includes(scannerId)) {
      throw new Error(
        `Scanner '${scannerId}' tidak ada di roster LoRA: ${SCANNER_IDS.join(", ")}`,
      );
    }
    return {
      scannerId,
      baseModel,
      rank,
      epochs,
      datasetPath: path.join(this.datasetsDir, `scanner-${scannerId}.jsonl`),
      adapterPath: path.join(
        this.adaptersDir,
        `nexus-${scannerId}-lora-r${rank}-e${epochs}`,
      ),
      outputName: `nexus-${scannerId}.gguf`,
    };
  }

  /**
   * Count records in a JSONL file
   */
  async countDatasetRecords(datasetPath) {
    const content = await fs.readFile(datasetPath, "utf8");
    return content
      .trim()
      .split("\n")
      .filter((line) => line.trim().length > 0).length;
  }

  /**
   * Run LoRA fine-tuning via Python script
   */
  async runLoRATraining({
    datasetPath,
    baseModel,
    rank,
    epochs,
    useGpu,
    adapterTag = "nexus-lora",
  }) {
    await fs.ensureDir(this.adaptersDir);

    const trainScript = path.join(this.scriptsDir, "train_lora.py");
    const modelPath = path.join(this.modelsDir, baseModel);
    const adapterOutput = path.join(
      this.adaptersDir,
      `${adapterTag}-r${rank}-e${epochs}`,
    );

    const args = [
      trainScript,
      "--dataset",
      datasetPath,
      "--model",
      modelPath,
      "--output",
      adapterOutput,
      "--rank",
      rank.toString(),
      "--epochs",
      epochs.toString(),
      useGpu ? "--gpu" : "--cpu",
    ];

    console.log(`   🐍 Running: python ${args.join(" ")}`);

    try {
      const pythonCmd = await this._findPython();
      const output = await this._exec(pythonCmd, args, {
        timeout: 86400000, // FIX: 24 hours max (was 1 hour)
        cwd: this.rootPath,
      });
      console.log(output);

      if (await fs.pathExists(adapterOutput)) {
        return adapterOutput;
      }

      // Check for adapter subdirectory
      const adapterFiles = await fs.readdir(this.adaptersDir);
      const latest = adapterFiles
        .filter((f) => f.startsWith(adapterTag))
        .sort()
        .pop();
      if (latest) return path.join(this.adaptersDir, latest);

      return null;
    } catch (e) {
      console.error(`   ❌ Training error: ${e.message}`);
      return null;
    }
  }

  /**
   * Merge LoRA adapter into base model using llama.cpp
   */
  async mergeAdapter({ baseModel, adapterPath }) {
    const mergedPath = path.join(this.modelsDir, "nexus-merged-f16.gguf");

    // Try llama.cpp export script
    const exportScript = await this._findLlamaCppExport();
    if (!exportScript) {
      console.warn("   ⚠️  llama.cpp export script not found.");
      console.warn(
        "   💡 Install llama.cpp: git clone https://github.com/ggerganov/llama.cpp",
      );
      console.warn(
        "   💡 Or use Python merge: python -m unsloth merge_and_save",
      );

      // Fallback: try Python merge
      return await this._pythonMerge(baseModel, adapterPath, mergedPath);
    }

    try {
      await this._exec(
        exportScript,
        [
          "--model",
          path.join(this.modelsDir, baseModel),
          "--lora",
          adapterPath,
          "--output",
          mergedPath,
        ],
        { timeout: 86400000 }, // FIX: 24 hours max
      );

      return mergedPath;
    } catch (e) {
      console.error(`   ❌ Merge error: ${e.message}`);
      return await this._pythonMerge(baseModel, adapterPath, mergedPath);
    }
  }

  /**
   * Fallback Python merge using Unsloth
   */
  async _pythonMerge(baseModel, adapterPath, mergedPath) {
    const pythonCmd = await this._findPython();
    const hfModelName = this._resolveHfModel(baseModel);
    // FIX: Langsung merge dan quantize ke Q4_K_M dalam 1 langkah (hemat I/O dan RAM ganda)
    // Kita tetap output nama "f16.gguf" sementara agar pipeline tidak pecah, lalu step quantize tinggal me-rename-nya
    const mergeScript = `
import sys
try:
    from unsloth import FastLanguageModel
    model, tokenizer = FastLanguageModel.from_pretrained("${hfModelName}")
    model.load_adapter("${adapterPath.replace(/\\/g, "/")}")
    model.save_pretrained_gguf("${mergedPath.replace(/\\/g, "/").replace(".gguf", "")}", tokenizer, quantization_method="q4_k_m")
    print("Merge & Quantize complete")
except Exception as e:
    print(f"Merge failed: {e}", file=sys.stderr)
    sys.exit(1)
`;
    try {
      const tmpScript = path.join(this.adaptersDir, "_merge_tmp.py");
      await fs.writeFile(tmpScript, mergeScript);
      await this._exec(pythonCmd, [tmpScript], { timeout: 86400000 }); // FIX: 24 hours max
      await fs.remove(tmpScript);

      // Unsloth outputs a file with -unsloth-Q4_K_M.gguf or -q4_k_m.gguf suffix
      const expectedPath1 = mergedPath.replace(".gguf", "") + "-q4_k_m.gguf";
      const expectedPath2 =
        mergedPath.replace(".gguf", "") + "-unsloth-Q4_K_M.gguf";

      if (await fs.pathExists(expectedPath1)) {
        await fs.move(expectedPath1, mergedPath, { overwrite: true });
        return mergedPath;
      }
      if (await fs.pathExists(expectedPath2)) {
        await fs.move(expectedPath2, mergedPath, { overwrite: true });
        return mergedPath;
      }
      if (await fs.pathExists(mergedPath)) return mergedPath;
      return null;
    } catch (e) {
      console.error(`   ❌ Python merge also failed: ${e.message}`);
      return null;
    }
  }

  /**
   * Quantize merged model to GGUF Q4_K_M
   */
  async quantizeModel({ mergedPath, outputName }) {
    const outputPath = path.join(this.modelsDir, outputName);

    // Try llama.cpp quantize binary
    const quantizeBin = await this._findQuantizeBin();
    if (quantizeBin) {
      try {
        await this._exec(quantizeBin, [mergedPath, outputPath, "Q4_K_M"], {
          timeout: 86400000, // FIX: 24 hours max
        });
        if (await fs.pathExists(outputPath)) return outputPath;
      } catch (e) {
        console.warn(
          `   ⚠️  Quantize binary failed: ${e.message}. Trying Python fallback...`,
        );
      }
    }

    // Fallback: Python quantization via Unsloth
    return await this._pythonQuantize(mergedPath, outputPath);
  }

  /**
   * Fallback Python quantization using Unsloth
   */
  async _pythonQuantize(mergedPath, outputPath) {
    // FIX: Karena _pythonMerge sekarang sudah langsung meng-output Q4_K_M (disamarkan sbg F16),
    // kita cukup me-rename filenya saja di step ini. Memangkas proses load 6GB RAM kedua kali!
    try {
      if (await fs.pathExists(mergedPath)) {
        await fs.move(mergedPath, outputPath, { overwrite: true });
        return outputPath;
      }
      return null;
    } catch (e) {
      console.error(`   ❌ Rename quantization failed: ${e.message}`);
      return null;
    }
  }

  /**
   * Cleanup intermediate files after successful training
   */
  async cleanup(mergedPath) {
    try {
      if (await fs.pathExists(mergedPath)) {
        await fs.remove(mergedPath);
        console.log("   🧹 Cleaned up intermediate merged model.");
      }
    } catch (_) {}
  }

  // ── Utility Methods ──

  _resolveHfModel(ggufName) {
    let nameParts = ggufName.toLowerCase().replace(".gguf", "");
    for (const suffix of [
      "-q4_k_m",
      "-q8_0",
      "-q4_0",
      "-q5_k_m",
      "-q6_k",
      "-f16",
      "-q2_k",
      "-q3_k_m",
    ]) {
      nameParts = nameParts.replace(suffix, "");
    }

    const mapping = {
      "qwen2.5-coder-3b-instruct": "unsloth/Qwen2.5-Coder-3B-Instruct",
      "qwen2.5-coder-1.5b-instruct": "Qwen/Qwen2.5-Coder-1.5B-Instruct",
      "qwen2.5-coder-7b-instruct": "Qwen/Qwen2.5-Coder-7B-Instruct",
      "qwen2.5-3b-instruct": "Qwen/Qwen2.5-3B-Instruct",
      "qwen2.5-7b-instruct": "Qwen/Qwen2.5-7B-Instruct",
      "llama-3.2-1b-instruct": "meta-llama/Llama-3.2-1B-Instruct",
      "llama-3.2-3b-instruct": "meta-llama/Llama-3.2-3B-Instruct",
      tinyllama: "TinyLlama/TinyLlama-1.1B-Chat-v1.0",
      "mistral-7b-instruct": "mistralai/Mistral-7B-Instruct-v0.3",
    };
    return mapping[nameParts] || ggufName;
  }

  async _findPython() {
    try {
      await this._exec("python", ["--version"], { timeout: 5000 });
      return "python";
    } catch (e) {
      try {
        await this._exec("python3", ["--version"], { timeout: 5000 });
        return "python3";
      } catch (e2) {
        throw new Error("Python not found");
      }
    }
  }

  async _findLlamaCppExport() {
    const candidates = [
      path.join(this.nativeDir, "llama-export-lora"),
      path.join(this.nativeDir, "llama-export-lora.exe"),
      path.join(this.nativeDir, "export-lora"),
      "llama-export-lora", // Try system PATH
    ];

    for (const candidate of candidates) {
      try {
        if (await fs.pathExists(candidate)) return candidate;
        await this._exec(candidate, ["--help"], { timeout: 5000 });
        return candidate;
      } catch (_) {}
    }
    return null;
  }

  async _findQuantizeBin() {
    const candidates = [
      path.join(this.nativeDir, "llama-quantize"),
      path.join(this.nativeDir, "llama-quantize.exe"),
      path.join(this.nativeDir, "quantize"),
      "llama-quantize", // Try system PATH
    ];

    for (const candidate of candidates) {
      try {
        if (await fs.pathExists(candidate)) return candidate;
        await this._exec(candidate, ["--help"], { timeout: 5000 });
        return candidate;
      } catch (_) {}
    }
    return null;
  }

  /**
   * Execute a command with timeout.
   * FIX: Use shell:false universally — prevents Windows cmd.exe from mangling
   * quoted arguments (e.g. python -c "import unsloth").
   * For .cmd files (npm, npx), resolve the full .cmd name explicitly.
   */
  _exec(command, args = [], options = {}) {
    return new Promise((resolve, reject) => {
      const timeoutMs = options.timeout || 60000;
      const isWin = process.platform === "win32";

      // Resolve Windows .cmd commands
      let spawnCmd = command;
      if (isWin) {
        if (command === "npm") spawnCmd = "npm.cmd";
        else if (command === "npx") spawnCmd = "npx.cmd";
        else if (command === "pip") spawnCmd = "pip.cmd";
      }

      const proc = spawn(spawnCmd, args, {
        cwd: options.cwd || this.rootPath,
        shell: false, // FIX: Never use shell to prevent argument mangling
      });

      let stdout = "",
        stderr = "";
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error(`Command timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      if (proc.stdout) proc.stdout.setEncoding("utf8");
      if (proc.stderr) proc.stderr.setEncoding("utf8");

      proc.stdout.on("data", (d) => {
        stdout += d;
        // Stream training progress to console
        if (command.includes("python")) process.stdout.write(d);
      });
      proc.stderr.on("data", (d) => {
        stderr += d;
        if (command.includes("python")) process.stderr.write(d);
      });

      proc.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          reject(new Error(stderr.trim() || `Exit code ${code}`));
        }
      });

      proc.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }
}

module.exports = ModelTrainer;
