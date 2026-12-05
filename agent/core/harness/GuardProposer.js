/**
 * 💡 GuardProposer — langkah PROPOSE dari loop Propose-Probe-Compose.
 *
 * Model lokal mengusulkan SATU aturan guard sebagai descriptor JSON (bukan kode
 * JS), berbekal cluster kontrast nyata dari pairs.jsonl. Ini satu-satunya bagian
 * loop yang menyentuh inferensi, karena itu dijaga tiga lapis:
 *   1. opt-in eksplisit `NEXUS_HARNESS_LLM=1` (pola gerbang scanner-LLM); tanpa
 *      flag, `plan()` + ringkasan cluster tetap jalan sebagai dry-run;
 *   2. grammar GBNF dari preset schema `guardRule` — bentuk output dipaksa,
 *      bukan diperbaiki setelahnya (preseden Plan #5 repo ini);
 *   3. validasi deterministik SETELAH generate: id tidak boleh duplikat, regex
 *      harus ter-compile, positive_sample harus benar-benar match, negative_sample
 *      harus benar-benar bersih. Kandidat gagal -> tercatat `rejected`, bukan
 *      dibuang — penolakan adalah bahan latihan LoRA (guard-forge) yang berharga.
 *
 * Hasil `null` (circuit breaker OPEN, VRAM habis, timeout) -> cluster ditandai
 * `skipped`. Tidak pernah ada fallback cloud.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const registry = require("../guards/registry");
const { probe, compileDescriptor } = require("./CounterfactualProbe");

const REPO_ROOT = path.join(__dirname, "..", "..", "..");

// Budget prompt: context lokal 16k dan Vega 8, jadi pangkas sebelum kirim —
// bukan memotong setelahnya. 9000 karakter ≈ 2.3k token: masih tersisa ruang
// lega untuk maxTokens + templating GGUF. Env bisa menaikkan kalau context besar.
const MAX_SAMPLES_PER_CLUSTER = 3;
const MAX_SAMPLE_CHARS = 600;
/** Overhead tetap satu blok contoh: header + penanda BEFORE/AFTER + trunc. */
const SAMPLE_BLOCK_OVERHEAD = 90;
const DEFAULT_PROMPT_BUDGET = 9000;
const DEFAULT_MAX_TOKENS = 700;
const DEFAULT_TIMEOUT_MS = 180000;

/** Gerbang opt-in loop LLM. Probe/Compose tidak pernah memerlukannya. */
function isEnabled() {
  return process.env.NEXUS_HARNESS_LLM === "1";
}

/** Normalisasi id guard: lowercase, kebab, tanpa karakter aneh. */
function normalizeId(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Validasi deterministik descriptor. Return { ok, errors[] }.
 * Aturan main: kandidat yang klaim sample-nya sendiri tidak terbukti tidak
 * layak masuk korpus probe — itu halusinasi bentuk paling murah dideteksi.
 */
function validateDescriptor(descriptor, existingIds = []) {
  const errors = [];
  // FIX#40 — codes: kunci mesin untuk keputusan lanjut (rename tabrakan id)
  // tanpa mem-parse string pesan yang bisa berubah bahasa.
  const codes = [];
  const d = descriptor || {};
  const id = normalizeId(d.id);
  if (!id) {
    errors.push("id kosong / tidak dapat dinormalisasi");
    codes.push("id-empty");
  } else if (existingIds.includes(id)) {
    errors.push(`id "${id}" sudah ada di manifest`);
    codes.push("id-collision");
  }

  const re = compileDescriptor({ ...d, id });
  if (!re) {
    errors.push("detect_regex tidak ter-compile");
    codes.push("regex-compile");
  }

  const pos = Array.isArray(d.positive_samples) ? d.positive_samples : [];
  const neg = Array.isArray(d.negative_samples) ? d.negative_samples : [];
  if (!pos.length) {
    errors.push("positive_samples kosong");
    codes.push("positive-empty");
  }
  if (!neg.length) {
    errors.push("negative_samples kosong");
    codes.push("negative-empty");
  }
  if (re) {
    for (const s of pos)
      if (!re.test(String(s))) {
        errors.push(`positive_sample tidak match: ${String(s).slice(0, 60)}`);
        codes.push("positive-unmatched");
      }
    for (const s of neg)
      if (re.test(String(s))) {
        errors.push(
          `negative_sample ikut tertangkap: ${String(s).slice(0, 60)}`,
        );
        codes.push("negative-caught");
      }
  }
  return {
    ok: errors.length === 0,
    errors,
    codes,
    normalizedId: id,
    compiled: !!re,
  };
}

/** Digest prompt: bahan audit "prompt mana yang menghasilkan kandidat ini". */
function promptDigest(prompt) {
  return crypto
    .createHash("sha256")
    .update(String(prompt))
    .digest("hex")
    .slice(0, 12);
}

/** Potong string tanpa memutus baris di tengah (prompt tetap terbaca model). */
function clip(text, max = MAX_SAMPLE_CHARS) {
  const s = String(text || "");
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const nl = cut.lastIndexOf("\n");
  return (nl > 200 ? cut.slice(0, nl) : cut) + "\n…[trunc]";
}

/** Susun blok contoh before/after dengan potongan `per` karakter per sisi. */
function sampleBlocks(samples, per) {
  return samples
    .map(
      (s, i) =>
        `### contoh ${i + 1} (hits=${s.hits || 1})\nBEFORE (rusak):\n${clip(s.before, per)}\nAFTER (sudah diperbaiki):\n${clip(s.after, per)}`,
    )
    .join("\n\n");
}

class GuardProposer {
  /**
   * @param {{evidence:EvidenceStoreLike, llm?:object, log?:(m:string,l?:string)=>void,
   *          rootPath?:string, onProposal?:(rec:object)=>boolean}} [deps]
   * EvidenceStoreLike = { corpus(filter), contrasts(filter) }.
   */
  constructor(deps = {}) {
    this.evidence = deps.evidence;
    this.llm = deps.llm || null;
    this.rootPath = deps.rootPath || REPO_ROOT;
    this.log = deps.log || ((m) => console.log(m));
    this.onProposal = deps.onProposal || (() => true);
    this.budget =
      parseInt(process.env.NEXUS_HARNESS_PROMPT_CHARS, 10) ||
      DEFAULT_PROMPT_BUDGET;
  }

  /** id guard yang sudah ada — sumber kebenaran untuk menolak duplikat. */
  existingIds() {
    return registry.list().map((g) => g.id);
  }

  /**
   * Contoh guard (few-shot) — diambil dari file domain nyata supaya bentuk
   * kontrak yang diminta model persis seperti yang dibaca GuardRunner.
   */
  exemplar(maxChars = 1400) {
    try {
      const src = fs.readFileSync(
        path.join(this.rootPath, "agent", "core", "guards", "php.js"),
        "utf8",
      );
      return src.slice(0, maxChars);
    } catch {
      return "// guard: { id, fields, run(ctx, host) -> { ctx, changed, notes } }";
    }
  }

  /**
   * Susun prompt untuk satu cluster kontrast. Budget-aware: potongan tetap
   * (intro + exemplar + roster) dihitung DULU, sisa budget baru dibagi ke
   * sampel before/after. Prompt yang melebihi context 16k bukan "lebih banyak
   * sinyal", melainkan lebih banyak kegagalan inferensi.
   */
  buildPrompt(cluster, opts = {}) {
    const budget = Number(opts.budget) || this.budget || DEFAULT_PROMPT_BUDGET;
    const roster = (opts.roster || registry.list())
      .slice(0, 40)
      .map((g) => `- ${g.id}: ${String(g.description || "").slice(0, 60)}`)
      .join("\n");
    const pre = [
      "You propose ONE deterministic guard rule for the NEXUS code-generation",
      "harness. A guard is a pure function that DETECTS a recurring defect in",
      "generated artifacts. Express it as a JSON descriptor, not as code.",
      "",
      `DEFECT CLUSTER: guard=${cluster.guard} pipeline=${cluster.pipeline} project=${cluster.project} recurrence=${cluster.hits}`,
      // FIX#42 — cluster `escape:*` = cacat yang LULUS dari guard mana pun
      // (hanya tertangkap verifikasi). Tidak ada AFTER karena tak ada guard yang
      // memperbaikinya; model harus merancang DETECTOR + perbaikan deterministik
      // baru. Nama `escape:*` bukan id manifest sehingga tak bisa tabrakan.
      String(cluster.guard || "").startsWith("escape:")
        ? "NOTE: this defect is UNGUARDED (no existing guard fixes it). Propose a"
        : "",
      String(cluster.guard || "").startsWith("escape:")
        ? "brand-new guard: a detect_regex for the broken code, a fix_regex+"
        : "",
      String(cluster.guard || "").startsWith("escape:")
        ? "fix_replacement that makes it gone, and negative_samples of correct"
        : "",
      String(cluster.guard || "").startsWith("escape:")
        ? "code that must NOT match. The samples below are BEFORE-only."
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    const post = [
      "GUARD CONTRACT (shape of a real guard in this repo, for reference):",
      clip(this.exemplar(), 1200),
      "",
      "EXISTING GUARD IDS \u2014 never duplicate or restate one of these:",
      roster || "(none)",
      // FIX#40 — model kecil cenderung MENIRU nama guard cluster sebagai id
      // usulan; instruksi eksplisit menurunkan laju tabrakan dari sumbernya.
      "The id MUST be brand-new: do NOT reuse any id above, and do NOT copy",
      "the cluster guard name from DEFECT CLUSTER.",
      "",
      "Return JSON with: id (kebab-case, new), domain, file, pipeline,",
      "description, detect_regex (JavaScript regex source, no delimiters),",
      "rationale, fix_regex + fix_replacement (the deterministic rewrite that",
      "makes the defect GONE \u2014 after applying it, detect_regex must not match",
      "anymore), positive_samples (>=1 snippet copied from BEFORE that MUST",
      "match), negative_samples (>=1 snippet of ALREADY CORRECT code that MUST",
      "NOT match). One rule only. Narrow beats broad.",
    ].join("\n");

    // Sisa budget dibagi ke contoh. Tiap contoh punya overhead tetap (header +
    // dua penanda + penanda trunc), jadi jumlah contoh yang DIKURANKAN lebih
    // dulu sebelum isi dipotong — pola defect lebih berguna terlihat utuh.
    const all = (cluster.samples || []).slice(0, MAX_SAMPLES_PER_CLUSTER);
    if (!all.length) return [pre, post].join("\n\n");
    const fixed = pre.length + post.length + 8;
    let count = all.length;
    while (count > 1) {
      const per =
        Math.floor((budget - fixed) / count / 2) - SAMPLE_BLOCK_OVERHEAD;
      const text = [
        pre,
        sampleBlocks(all.slice(0, count), Math.max(40, per)),
        post,
      ].join("\n\n");
      if (text.length <= budget) return text;
      count--;
    }
    const perLast = Math.max(
      40,
      Math.floor((budget - fixed) / 2) - SAMPLE_BLOCK_OVERHEAD,
    );
    return [pre, sampleBlocks(all.slice(0, 1), perLast), post].join("\n\n");
  }

  /**
   * Rencana Propose TANPA LLM: cluster terpilih + alasan + budget prompt.
   * Dipakai `harness propose` saat flag mati dan oleh TDD (regresi nol
   * panggilan model).
   */
  plan(opts = {}) {
    const k = Math.max(1, Number(opts.k) || 2);
    const clusters = (
      opts.clusters ||
      (this.evidence ? this.evidence.corpus(opts.filter || {}) : [])
    ).slice(0, k);
    return clusters.map((c) => {
      const chars = this.buildPrompt(c, { roster: registry.list() }).length;
      return {
        fingerprint: c.fingerprint,
        guard: c.guard,
        pipeline: c.pipeline,
        hits: c.hits,
        promptChars: chars,
        withinBudget: chars <= this.budget,
      };
    });
  }

  /**
   * Satu putaran Propose->Probe untuk satu cluster. Tidak melempar: kegagalan
   * inference/parse menjadi record `skipped`/`rejected`.
   */
  async proposeCluster(cluster, { records = [], existingGuards = [] } = {}) {
    const prompt = this.buildPrompt(cluster, { roster: registry.list() });
    const base = {
      ts: new Date().toISOString(),
      kind: "propose",
      clusterFingerprint: cluster.fingerprint,
      clusterGuard: cluster.guard,
      pipeline: cluster.pipeline,
      recurrence: cluster.hits,
      promptChars: prompt.length,
      promptDigest: promptDigest(prompt),
    };
    if (prompt.length > this.budget) {
      return {
        ...base,
        outcome: "skipped",
        reason: `prompt ${prompt.length} > budget ${this.budget}`,
      };
    }
    if (!this.llm) {
      return {
        ...base,
        outcome: "skipped",
        reason: "llm tidak tersedia (opt-in?)",
      };
    }

    let raw = null;
    try {
      raw = await this.llm.generate(prompt, "propose_guard_rule", null, {
        schema: "guardRule",
        maxTokens:
          parseInt(process.env.NEXUS_HARNESS_MAX_TOKENS, 10) ||
          DEFAULT_MAX_TOKENS,
        timeoutMs:
          parseInt(process.env.NEXUS_HARNESS_LLM_TIMEOUT_MS, 10) ||
          DEFAULT_TIMEOUT_MS,
      });
    } catch (err) {
      return {
        ...base,
        outcome: "skipped",
        reason: `generate gagal: ${err.message}`,
      };
    }
    if (!raw) {
      // FIX#39 — simulator/LocalIntelligence menyimpan potongan JSON terpotong
      // terakhir; abadikan agar proposals.jsonl tetap berguna sebagai dataset
      // guard-forge (pasangan prompt→completion + label outcome).
      const leftover = String(this.llm._lastInvalidJson || "");
      return {
        ...base,
        outcome: "skipped",
        reason: "model netral (circuit breaker OPEN / VRAM / timeout)",
        ...(leftover ? { rawSnippet: clip(leftover, 600) } : {}),
      };
    }

    let descriptor;
    try {
      descriptor = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return {
        ...base,
        outcome: "rejected",
        reason: "output bukan JSON valid",
        rawSnippet: clip(String(raw), 600),
      };
    }

    let v = validateDescriptor(descriptor, this.existingIds());
    let idRenamedFrom = null;
    // FIX#40 — bila SATU-SATUNYA cacat adalah tabrakan id (model meniru nama
    // guard cluster) sementara regex + sample lolos, ganti id secara
    // deterministik dengan digest fingerprint cluster dan validasi ulang.
    // Keputusan adopsi tetap human-gated di Compose/Adopt — ini hanya menjaga
    // kandidat jujur tidak dihukum karena penamaan model.
    if (!v.ok && v.codes.length === 1 && v.codes[0] === "id-collision") {
      const fp = String(cluster.fingerprint || "")
        .replace(/[^a-z0-9]/gi, "")
        .slice(0, 6);
      const renamed = normalizeId(`${v.normalizedId}-h${fp || "x1"}`);
      if (renamed && !this.existingIds().includes(renamed)) {
        idRenamedFrom = v.normalizedId;
        descriptor = { ...descriptor, id: renamed };
        v = validateDescriptor(descriptor, this.existingIds());
      }
    }
    if (!v.ok) {
      return {
        ...base,
        outcome: "rejected",
        candidate: descriptor,
        reason: v.errors.join("; ").slice(0, 300),
        ...(idRenamedFrom ? { idRenamedFrom } : {}),
      };
    }
    descriptor = { ...descriptor, id: v.normalizedId };
    const scorecard = probe(descriptor, records, existingGuards);
    const outcome =
      scorecard.verdict === "suggest"
        ? "accepted"
        : scorecard.verdict === "needs-review"
          ? "needs-review"
          : "rejected";
    return {
      ...base,
      outcome,
      candidate: descriptor,
      scorecard: { ...scorecard, hits: scorecard.hits.slice(0, 20) },
      ...(idRenamedFrom ? { idRenamedFrom } : {}),
    };
  }

  /**
   * Jalankan loop Propose atas top-k cluster. Return array record (sudah
   * di-stream ke proposals.jsonl lewat onProposal).
   */
  async run(opts = {}) {
    const k = Math.max(1, Number(opts.k) || 2);
    const clusters = (
      this.evidence ? this.evidence.corpus(opts.filter || {}) : []
    ).slice(0, k);
    const records = this.evidence
      ? this.evidence.contrasts({
          ...opts.filter,
          limit: opts.probeLimit || 200,
        })
      : [];
    const existingGuards = opts.existingGuards || [];
    const out = [];
    for (const c of clusters) {
      const rec = await this.proposeCluster(c, { records, existingGuards });
      out.push(rec);
      this.onProposal(rec);
      this.log(
        `   ${rec.outcome.padEnd(12)} ${c.guard} (hits=${c.hits})${rec.reason ? " — " + rec.reason : ""}`,
      );
    }
    return out;
  }
}

module.exports = GuardProposer;
module.exports.GuardProposer = GuardProposer;
module.exports.isEnabled = isEnabled;
module.exports.normalizeId = normalizeId;
module.exports.validateDescriptor = validateDescriptor;
module.exports.clip = clip;
module.exports.sampleBlocks = sampleBlocks;
module.exports.promptDigest = promptDigest;
module.exports.DEFAULT_PROMPT_BUDGET = DEFAULT_PROMPT_BUDGET;
module.exports.MAX_SAMPLES_PER_CLUSTER = MAX_SAMPLES_PER_CLUSTER;
