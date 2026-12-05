const q = (v) => JSON.stringify(v);
const codeCell = (source) => ({
  cell_type: "code",
  execution_count: null,
  metadata: {},
  outputs: [],
  source,
});
const mdCell = (source) => ({ cell_type: "markdown", metadata: {}, source });

// lib/colabNotebook.js - pembangun notebook .ipynb (nbformat v4) utk ColabBundle.
// Dipisah ke modul kecil agar baris ChatML dibangun lewat string-concat Python yang
// AMAN (bukan literal JS yang rewel di-escape). Menutup TAIL GGUF via
// save_pretrained_merged + save_pretrained_gguf (tak bisa dilakukan train_lora.py
// di Colab karena butuh llama.cpp lokal).
function buildNotebook(recipe) {
  const py = [
    "%%capture\n",
    "!pip install -q unsloth datasets trl\n",
    "import json\n",
    "from unsloth import FastLanguageModel\n",
    "from datasets import Dataset\n",
    "from trl import SFTTrainer\n",
    "from transformers import TrainingArguments\n",
    "\n",
    "# RESEP diisi otomatis oleh `nexus colab`; sunting recipe.json, bukan di sini\n",
    "BASE = " + q(recipe.base_hf_repo) + "\n",
    "RANK = " + recipe.rank + "\n",
    "EPOCHS = " + recipe.epochs + "\n",
    "LR = " + recipe.lr + "\n",
    "MAX_SEQ = " + recipe.max_seq_len + "\n",
    "QUANT = " + q(recipe.quant) + "\n",
    "DATASET_FILE = " + q(recipe.dataset_file) + "\n",
    "OUTPUT_GGUF = " + q(recipe.output_gguf) + "\n",
    "\n",
    "model, tokenizer = FastLanguageModel.from_pretrained(model_name=BASE, max_seq_length=MAX_SEQ, dtype=None, load_in_4bit=True)\n",
    'model = FastLanguageModel.get_peft_model(model, r=RANK, lora_alpha=RANK, lora_dropout=0.05, bias="none", target_modules=["q_proj","k_proj","v_proj","o_proj","gate_proj","up_proj","down_proj"], use_gradient_checkpointing="unsloth", random_state=42)\n',
    "\n",
    "# Baca JSONL Alpaca (instruction/input/output) -> ChatML, persis format_prompt train_lora.py\n",
    "NL = chr(10)\n",
    "LT = chr(60)\n",
    "GT = chr(62)\n",
    "def chatml(user, out):\n",
    '    a = LT + "|im_start|" + GT\n',
    '    b = LT + "|im_end|" + GT\n',
    '    return a + "user" + NL + user + b + NL + a + "assistant" + NL + out + b\n',
    "recs = []\n",
    'for line in open(DATASET_FILE, encoding="utf-8"):\n',
    "    line = line.strip()\n",
    "    if not line:\n",
    "        continue\n",
    "    r = json.loads(line)\n",
    '    inst = r.get("instruction", "") or ""\n',
    '    inp = r.get("input", "") or ""\n',
    '    out = r.get("output", "") or ""\n',
    "    user = inst if not inp else (inst + NL + NL + inp)\n",
    '    recs.append({"text": chatml(user, out)})\n',
    'print("samples:", len(recs))\n',
    'assert len(recs) > 0, "Dataset kosong - jalankan `nexus scan-dataset`/audit dulu."\n',
    "ds = Dataset.from_list(recs)\n",
    "\n",
    'trainer = SFTTrainer(model=model, tokenizer=tokenizer, train_dataset=ds, dataset_text_field="text", max_seq_length=MAX_SEQ, args=TrainingArguments(per_device_train_batch_size=2, gradient_accumulation_steps=4, num_train_epochs=EPOCHS, learning_rate=LR, optim="adamw_8bit", seed=42))\n',
    "trainer.train()\n",
    "\n",
    "# ==== TAIL GGUF (bagian yang TIDAK bisa dilakukan train_lora.py lokal) ====\n",
    'model.save_pretrained_merged(OUTPUT_GGUF + "-merged", tokenizer, save_method="merged_16bit")\n',
    "model.save_pretrained_gguf(OUTPUT_GGUF, tokenizer, quantization_method=QUANT)\n",
    'print("Selesai. Unduh", OUTPUT_GGUF, "lalu taruh di models/ dan set NEXUS_SCANNER_MODEL=1")\n',
  ];
  const nb = {
    cells: [
      mdCell([
        "# NEXUS LoRA - " + recipe.target + "\n",
        "\n",
        "Base HF: `" +
          recipe.base_hf_repo +
          "` - rank " +
          recipe.rank +
          " - epochs " +
          recipe.epochs +
          " - quant " +
          recipe.quant +
          "\n",
        "\n",
        "Upload `<target>.jsonl` ke runtime (files) lalu jalankan semua sel. Output GGUF diunduh dari panel Files.",
      ]),
      codeCell(py),
    ],
    metadata: {
      kernelspec: {
        display_name: "Python 3",
        language: "python",
        name: "python3",
      },
      accelerator: "GPU",
    },
    nbformat: 4,
    nbformat_minor: 4,
  };
  return JSON.stringify(nb, null, 1);
}
module.exports = { buildNotebook };
