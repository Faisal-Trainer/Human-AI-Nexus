const fs = require("fs-extra");
const path = require("path");
const { resolveHfFromGguf } = require("./lib/ggufModelMap");
const { buildNotebook } = require("./lib/colabNotebook");

/**
 * ColabBundle - merakit "bahan siap-Colab" dan BERHENTI tepat sebelum training.
 *
 * Realitas hardware: Vega 8/8GB tak sanggup menjalankan LoRA train (butuh CUDA +
 * Unsloth). Jadi NEXUS tidak mencoba train lokal; ia menyiapkan SATU folder
 * unggah-yang self-contained per target supaya pengguna tinggal: upload ->
 * jalankan notebook di Colab GPU -> unduh GGUF -> taruh di models/.
 *
 * Isi folder `memory/datasets/colab/<target>/`:
 *   1. <target>.jsonl   - dataset Alpaca (reuse extractor; dinormalisasi bila perlu)
 *   2. recipe.json      - hyperparam + base_hf_repo (satu resep utk notebook)
 *   3. train_nexus_lora.ipynb - notebook Unsloth yang juga MENUTUP TAIL GGUF
 *                               (dibangun oleh lib/colabNotebook.js) - bagian yang
 *                               tidak bisa dilakukan train_lora.py di Colab.
 *   4. UPLOAD.md        - langkah pakai.
 *
 * Murni I/O (tanpa Python/LLM): mudah diuji pakai temp dir.
 */

const REPO_ROOT = path.join(__dirname, "..", "..");
const COLAB_BASE_REL = path.join("memory", "datasets", "colab");

// Default hyperparam - selaras resolveScanTrainPlan (rank 16, epochs 3).
const DEFAULTS = {
  rank: 16,
  epochs: 3,
  lr: 2e-4,
  max_seq_len: 2048,
  quant: "q4_k_m",
};

class ColabBundle {
  constructor(rootPath = REPO_ROOT) {
    this.rootPath = rootPath;
  }

  bundleDir(target) {
    return path.join(this.rootPath, COLAB_BASE_REL, String(target));
  }

  /**
   * Bangun resep dari base model (GGUF/lokal/HF-id) + override hyperparam.
   * base_hf_repo dipakai notebook (Colab tak muat GGUF). Nama tak dikenal ->
   * hfRepo null -> pakai rawBase apa adanya (pengguna bisa sunting recipe.json).
   */
  buildRecipe({ target, baseModel, rank, epochs, lr, max_seq_len, quant }) {
    const rawBase = baseModel || "qwen2.5-coder-3b-instruct-q4_k_m.gguf";
    const r = resolveHfFromGguf(rawBase);
    return {
      target,
      raw_base: rawBase,
      base_hf_repo: r.hfRepo || rawBase,
      base_matched: r.matched,
      rank: Number(rank) || DEFAULTS.rank,
      epochs: Number(epochs) || DEFAULTS.epochs,
      lr: lr != null ? Number(lr) : DEFAULTS.lr,
      max_seq_len: Number(max_seq_len) || DEFAULTS.max_seq_len,
      lora_alpha: Number(rank) || DEFAULTS.rank,
      quant: quant || DEFAULTS.quant,
      output_gguf:
        target === "general" ? "nexus-general.gguf" : `nexus-${target}.gguf`,
      dataset_file: `${target}.jsonl`,
    };
  }

  /** Notebook .ipynb (string JSON) dari recipe - didelegasi ke lib/colabNotebook. */
  buildNotebook(recipe) {
    return buildNotebook(recipe);
  }

  uploadMd(recipe, records) {
    const empty = records === 0;
    return [
      `# Colab-ready bundle - ${recipe.target}`,
      "",
      `- Dataset: \`${recipe.dataset_file}\` (${records} sampel)`,
      `- Base model (HuggingFace): \`${recipe.base_hf_repo}\`${recipe.base_matched ? "" : " (nama GGUF tak dikenal - sunting recipe.json bila perlu)"}`,
      `- Output: \`${recipe.output_gguf}\` (${recipe.quant})`,
      "",
      "## Langkah",
      "1. Buka `train_nexus_lora.ipynb` di Google Colab, set **Runtime > GPU**.",
      `2. Unggah \`${recipe.dataset_file}\` ke runtime (ikon Files > upload), di direktori kerja.`,
      "3. Run all. Notebook melatih LoRA lalu **mengekspor GGUF** (tail yang tak bisa dijalankan lokal).",
      `4. Unduh \`${recipe.output_gguf}\`, taruh di \`models/\` repo NEXUS.`,
      "5. Set `NEXUS_SCANNER_MODEL=1` agar adapter di-swap saat inferensi (Tahap 4, LocalIntelligence).",
      empty
        ? "\n> Dataset KOSONG - flywheel belum terisi. Jalankan audit (`NEXUS_SCANNER_LLM=1`) / `nexus scan-dataset` / `nexus extract-dataset` dulu, lalu render ulang `nexus colab`."
        : "",
      "",
      "_Dibuat oleh `nexus colab`. Training DIEKSEKUSI di Colab; sisi NEXUS berhenti di bahan._",
      "",
    ].join("\n");
  }

  /**
   * Rakit satu bundle. datasetPath = file jsonl sumber (dari extractor). Bila
   * hilang/kosong -> tetap tulis recipe+notebook+UPLOAD dengan catatan kosong.
   * @returns {Promise<{dir,records,recipe}>}
   */
  async assemble({ target, datasetPath, recipe }) {
    if (!target) throw new Error("ColabBundle.assemble: target wajib");
    const rec = recipe || this.buildRecipe({ target });
    const dir = this.bundleDir(target);
    await fs.ensureDir(dir);

    let body = "";
    let records = 0;
    try {
      if (datasetPath && (await fs.pathExists(datasetPath))) {
        body = await fs.readFile(datasetPath, "utf8");
        records = body.split("\n").filter((l) => l.trim()).length;
      }
    } catch {
      /* dataset baca gagal -> anggap kosong (bundle tetap dibuat, jujur) */
    }
    const outJsonl = path.join(dir, rec.dataset_file);
    await fs.writeFile(
      outJsonl,
      records ? body.replace(/\r?\n$/, "") + "\n" : "",
    );
    await fs.writeJson(path.join(dir, "recipe.json"), rec, { spaces: 2 });
    await fs.writeFile(
      path.join(dir, "train_nexus_lora.ipynb"),
      this.buildNotebook(rec),
    );
    await fs.writeFile(
      path.join(dir, "UPLOAD.md"),
      this.uploadMd(rec, records),
    );
    return { dir, records, recipe: rec };
  }
}

module.exports = ColabBundle;
module.exports.COLAB_BASE_REL = COLAB_BASE_REL;
module.exports.DEFAULTS = DEFAULTS;
