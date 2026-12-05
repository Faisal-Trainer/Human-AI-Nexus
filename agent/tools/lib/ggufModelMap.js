const path = require("path");

/**
 * lib/ggufModelMap.js — SATU sumber kebenaran pemetaan nama GGUF lokal →
 * repo HuggingFace. Dipakai ColabBundle untuk mengisi `recipe.base_hf_repo`
 * (Colab tidak bisa memuat GGUF; butuh repo-id HF). Tabel ini CERMIN dari
 * `train_lora.py resolve_hf_model` (jalur lokal); keduanya memegang daftar
 * sama sehingga resep Colab & skrip lokal tak menyimpang. Menambah model?
 * Update di DUA tempat ini sekaligus (python + JS) — jangan buat formula ketiga.
 */
const GGUF_TO_HF = {
  "qwen2.5-coder-3b-instruct": "Qwen/Qwen2.5-Coder-3B-Instruct",
  "qwen2.5-coder-1.5b-instruct": "Qwen/Qwen2.5-Coder-1.5B-Instruct",
  "qwen2.5-coder-7b-instruct": "Qwen/Qwen2.5-Coder-7B-Instruct",
  "qwen2.5-3b-instruct": "Qwen/Qwen2.5-3B-Instruct",
  "qwen2.5-7b-instruct": "Qwen/Qwen2.5-7B-Instruct",
  "llama-3.2-1b-instruct": "meta-llama/Llama-3.2-1B-Instruct",
  "llama-3.2-3b-instruct": "meta-llama/Llama-3.2-3B-Instruct",
  tinyllama: "TinyLlama/TinyLlama-1.1B-Chat-v1.0",
  "mistral-7b-instruct": "mistralai/Mistral-7B-Instruct-v0.3",
};

const QUANT_SUFFIXES = [
  "-q4_k_m",
  "-q8_0",
  "-q4_0",
  "-q5_k_m",
  "-q6_k",
  "-f16",
  "-q2_k",
  "-q3_k_m",
];

/**
 * Nomeklatur file GGUF → { hfRepo, matched }. Nama tanpa .gguf maupun dengan
 * di terima. matched=false bila tak dikenal (pemanggil memutuskan fallback).
 * @param {string} model nama file atau basename GGUF (mis. "models/x-q4_k_m.gguf")
 */
function resolveHfFromGguf(model) {
  const base = path.basename(String(model || "")).toLowerCase();
  let name = base.replace(/\.gguf$/, "");
  for (const suffix of QUANT_SUFFIXES) name = name.replace(suffix, "");
  const hfRepo = GGUF_TO_HF[name];
  return { name, hfRepo: hfRepo || null, matched: Boolean(hfRepo) };
}

module.exports = { GGUF_TO_HF, QUANT_SUFFIXES, resolveHfFromGguf };
