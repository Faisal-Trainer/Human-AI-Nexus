/**
 * 🧪 TDD: ColabBundle — bahan siap-Colab, BERHENTI sebelum train.
 *
 * Kontrak (murni I/O, tanpa Python/LLM — pakai temp dir):
 *   - assemble() menulis <target>.jsonl + recipe.json + train_nexus_lora.ipynb + UPLOAD.md;
 *   - recipe.base_hf_repo memetakan nama GGUF → repo HF (Colab tak muat GGUF);
 *   - notebook = JSON nbformat valid dengan TAIL GGUF (save_pretrained_gguf);
 *   - idempoten; dataset kosong → tetap tulis recipe+notebook+note tanpa crash.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const ColabBundle = require("../../agent/tools/ColabBundle");
const { resolveHfFromGguf } = require("../../agent/tools/lib/ggufModelMap");

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

const Alpaca = (n) =>
  Array.from({ length: n }, (_, i) =>
    JSON.stringify({ instruction: `i${i}`, input: "", output: `o${i}` }),
  ).join("\n") + "\n";

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-colab-"));
  const bundle = new ColabBundle(root);

  console.log("\n— 1. buildRecipe + ggufModelMap —");
  const rec = bundle.buildRecipe({
    target: "general",
    baseModel: "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
    rank: 8,
    epochs: 2,
  });
  check(
    "base GGUF 1.5b → HF id yang benar",
    rec.base_hf_repo === "Qwen/Qwen2.5-Coder-1.5B-Instruct" &&
      rec.base_matched === true,
    JSON.stringify(rec),
  );
  check(
    "override rank/epochs masuk; default quant q4_k_m",
    rec.rank === 8 &&
      rec.epochs === 2 &&
      rec.quant === "q4_k_m" &&
      rec.lora_alpha === 8,
  );
  check(
    "resolveHfFromGguf strip kuant & terima path",
    resolveHfFromGguf("models/qwen2.5-coder-3b-instruct-q4_k_m.gguf").hfRepo ===
      "Qwen/Qwen2.5-Coder-3B-Instruct",
  );
  check(
    "nama tak dikenal → matched false, fallback rawBase",
    (() => {
      const r = bundle.buildRecipe({ target: "x", baseModel: "mystery.gguf" });
      return r.base_matched === false && r.base_hf_repo === "mystery.gguf";
    })(),
  );

  console.log("\n— 2. assemble target dengan dataset —");
  const srcJsonl = path.join(root, "src-general.jsonl");
  fs.writeFileSync(srcJsonl, Alpaca(3));
  const out = await bundle.assemble({
    target: "general",
    datasetPath: srcJsonl,
    recipe: rec,
  });
  const dir = out.dir;
  check(
    "menulis 4 artefak bundel",
    [
      "general.jsonl",
      "recipe.json",
      "train_nexus_lora.ipynb",
      "UPLOAD.md",
    ].every((f) => fs.existsSync(path.join(dir, f))),
  );
  check(
    "dataset tersalin: 3 baris",
    fs
      .readFileSync(path.join(dir, "general.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l.trim()).length === 3,
  );
  check(
    "recipe.json valid & base_hf_repo terisi",
    JSON.parse(fs.readFileSync(path.join(dir, "recipe.json"), "utf8"))
      .base_hf_repo === "Qwen/Qwen2.5-Coder-1.5B-Instruct",
  );
  const nbRaw = fs.readFileSync(
    path.join(dir, "train_nexus_lora.ipynb"),
    "utf8",
  );
  let nb = null;
  try {
    nb = JSON.parse(nbRaw);
  } catch {}
  check(
    "notebook = JSON nbformat v4 valid",
    nb && nb.nbformat === 4 && Array.isArray(nb.cells) && nb.cells.length >= 2,
  );
  const codeSrc = nb ? nb.cells.map((c) => c.source.join("")).join("\n") : "";
  check(
    "notebook menutup TAIL GGUF (save_pretrained_gguf) + muat HF base",
    codeSrc.includes("save_pretrained_gguf") &&
      codeSrc.includes("save_pretrained_merged") &&
      codeSrc.includes("FastLanguageModel.from_pretrained"),
  );
  check(
    "notebook memakai param dari recipe (bukan hardcode)",
    codeSrc.includes("Qwen/Qwen2.5-Coder-1.5B-Instruct") &&
      /\bRANK\s*=\s*8\b/.test(codeSrc) &&
      /\bEPOCHS\s*=\s*2\b/.test(codeSrc),
  );
  check(
    "UPLOAD.md menyebut langkah Colab + swap NEXUS_SCANNER_MODEL",
    fs
      .readFileSync(path.join(dir, "UPLOAD.md"), "utf8")
      .includes("Google Colab") &&
      fs
        .readFileSync(path.join(dir, "UPLOAD.md"), "utf8")
        .includes("NEXUS_SCANNER_MODEL=1"),
  );

  console.log("\n— 3. idempoten + dataset kosong —");
  const out2 = await bundle.assemble({
    target: "general",
    datasetPath: srcJsonl,
    recipe: rec,
  });
  check(
    "assemble ulang idempoten (masih 3 baris, tak menumpuk)",
    fs
      .readFileSync(path.join(out2.dir, "general.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l.trim()).length === 3,
  );

  const empty = await bundle.assemble({
    target: "scanner-seo-analyzer",
    datasetPath: path.join(root, "TIDAK-ADA.jsonl"),
  });
  check(
    "dataset hilang → tetap tulis recipe+notebook+UPLOAD tanpa crash",
    ["recipe.json", "train_nexus_lora.ipynb", "UPLOAD.md"].every((f) =>
      fs.existsSync(path.join(empty.dir, f)),
    ) && empty.records === 0,
    JSON.stringify(empty),
  );
  check(
    "dataset kosong → UPLOAD jujur (catatan flywheel kosong)",
    fs
      .readFileSync(path.join(empty.dir, "UPLOAD.md"), "utf8")
      .includes("KOSONG"),
  );
  check(
    "output_gguf target scanner bernama nexus-<target>.gguf",
    empty.recipe.output_gguf === "nexus-scanner-seo-analyzer.gguf",
    JSON.stringify(empty.recipe),
  );

  fs.rmSync(root, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "✅ SEMUA LULUS" : `❌ ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
