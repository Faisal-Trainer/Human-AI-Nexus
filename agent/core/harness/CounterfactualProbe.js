/**
 * 🎯 CounterfactualProbe — langkah PROBE dari loop Propose-Probe-Compose.
 *
 * Harness² mengukur efek sebuah edit harness dengan menjalankan task yang sama
 * dua kali lalu membandingkan perilakunya (live probe). Di NEXUS live probe
 * terlalu mahal: qwen 1.5B di Vega 8 = menit per percobaan. Padahal korpus
 * `pairs.jsonl` SUDAH berisi perilaku masa lalu — jadi probe-nya cukup
 * counterfactual: "kalau aturan kandidat ini sudah ada dulu, berapa defect lama
 * yang Tertangkap, berapa artefak yang SUDAH benar justru salah tuduh, dan
 * berapa yang sebenarnya sudah ditangkap guard yang ada?"
 *
 * MURNI: nol fs, nol spawn, nol inferensi. Sekali jalan = milidetik, jadi
 * kandidat boleh diusulkan banyak tanpa biaya.
 *
 * Kandidat direpresentasikan sebagai DESCRIPTOR DATA, bukan kode JS arbitrer:
 *   { id, detect_regex, detect_flags?, positive_samples?[], negative_samples?[] }
 * Itu keputusan desain penting — probe yang mengevaluasi kode kandidat butuh
 * eval/spawn (tidak aman, tidak deterministik), sedangkan regex ter-compile bisa
 * diuji langsung terhadap korpus. Guard utuh hasil adopsi dirender nanti oleh
 * HarnessComposer dari template kontrak, bukan dari kode LLM mentah.
 */

// Bobot skor. falsePositive dihukum 2x karena regresi guard yang salah tuduh
// jauh lebih mahal daripada guard yang tidak menyala (yang terakhir hanya
// menambah retry, yang pertama memblokir kode benar).
const WEIGHTS = Object.freeze({ falsePositive: 2, redundancy: 1 });

// Ambang verdict; diekspos agar CLI/TDD bisa menyetel tanpa mengubah logika.
const THRESHOLDS = Object.freeze({ minNetValue: 1, minCoverage: 1 });

/**
 * Compile descriptor -> RegExp, ATAU null bila pola tidak valid.
 * Flag 'g' sengaja dibuang: `.test()` pada regex global bersifat stateful
 * (lastIndex tersimpan antar panggilan) sehingga hasil probe jadi bergantung
 * urutan artefak — jebakan yang sudah pernah menggigit guard repo ini.
 */
function compileDescriptor(descriptor) {
  const src = descriptor && descriptor.detect_regex;
  if (typeof src !== "string" || !src.length) return null;
  const flags = String(descriptor.detect_flags || "m").replace(/[gy]/g, "");
  try {
    return new RegExp(src, flags);
  } catch {
    return null;
  }
}

/** ctx artefak untuk guard lama: teks dipasang di tiap field yang guard baca. */
function ctxFor(guard, text) {
  const fields =
    Array.isArray(guard.fields) && guard.fields.length
      ? guard.fields
      : ["code"];
  const ctx = {};
  for (const f of fields) ctx[f] = text;
  return ctx;
}

/**
 * Apakah salah satu guard yang sudah ada menangkap artefak ini?
 * Guard fatal dianggap TIDAK menangkap (satu guard rusak tak boleh
 * menghentikan probe — pola toleran error GuardRunner.run).
 */
function caughtByExisting(guards, text) {
  for (const g of guards) {
    try {
      const res = g.run && g.run(ctxFor(g, text), {});
      if (res && res.changed) return g.id || true;
    } catch {
      /* lanjut guard berikutnya */
    }
  }
  return null;
}

/**
 * Idempotensi kandidat yang membawa perbaikan (fix_regex + fix_replacement):
 * setelah fix diterapkan pada artefak rusak, pola detect TIDAK BOLEH tersisa.
 * Sisa = guard yang menyala terus (GuardRunner mencatat pasangan berulang dan
 * loop perbaikan tidak pernah konvergen). Return null bila kandidat tidak
 * membawa fix (detector murni) — callers memperlakukan null sebagai 'belum terbukti'.
 */
function applyFix(descriptor, text) {
  if (
    typeof descriptor.fix_regex !== "string" ||
    typeof descriptor.fix_replacement !== "string"
  ) {
    return null;
  }
  let fixRe;
  try {
    fixRe = new RegExp(
      descriptor.fix_regex,
      String(descriptor.fix_flags || "gm"),
    );
  } catch {
    return null;
  }
  return String(text || "").replace(fixRe, descriptor.fix_replacement);
}

/** Uji klaim diri kandidat: positive harus match, negative harus tidak. */
function selfTest(re, descriptor) {
  const pos = Array.isArray(descriptor.positive_samples)
    ? descriptor.positive_samples
    : [];
  const neg = Array.isArray(descriptor.negative_samples)
    ? descriptor.negative_samples
    : [];
  let posOk = 0;
  for (const s of pos) if (re && re.test(String(s))) posOk++;
  let negClean = 0;
  for (const s of neg) if (re && !re.test(String(s))) negClean++;
  return {
    positives: pos.length,
    positivesMatched: posOk,
    negatives: neg.length,
    negativesClean: negClean,
    ok: pos.length > 0 && posOk === pos.length && negClean === neg.length,
  };
}

/**
 * Skor seorang kandidat terhadap korpus.
 * @param {object} descriptor { id, detect_regex, positive_samples, negative_samples }
 * @param {Array<{before,after,fingerprint}>} corpus kontras EvidenceStore
 * @param {Array<{id,fields?,run}>} [existingGuards] guard enabled (untuk redundancy)
 * @param {object} [opts] { wFP, wRed, minCoverage, minNetValue }
 * @returns {object} scorecard
 */
function probe(descriptor, corpus, existingGuards = [], opts = {}) {
  const wFP = opts.wFP ?? WEIGHTS.falsePositive;
  const wRed = opts.wRed ?? WEIGHTS.redundancy;
  const minCoverage = opts.minCoverage ?? THRESHOLDS.minCoverage;
  const minNetValue = opts.minNetValue ?? THRESHOLDS.minNetValue;

  const re = compileDescriptor(descriptor);
  const negatives = Array.isArray(descriptor.negative_samples)
    ? descriptor.negative_samples.length
    : 0;
  const st = selfTest(re, descriptor);

  const base = {
    id: descriptor.id || null,
    compiled: !!re,
    corpus: corpus.length,
    selfTest: st,
    coverage: 0,
    falsePositive: 0,
    redundancy: 0,
    residual: 0,
    hasFix: typeof descriptor.fix_regex === "string",
    weightedFP: 0,
    weightedRedundancy: 0,
    netValue: 0,
    verdict: "reject",
    reasons: [],
    hits: [],
  };

  if (!re) {
    return { ...base, reasons: ["detect_regex tidak dapat di-compile"] };
  }
  if (!negatives) {
    base.reasons.push(
      "negative_samples kosong — false positive tidak bisa dibuktikan",
    );
  }

  for (const rec of corpus) {
    const hitsBefore = re.test(String(rec.before || ""));
    const hitsAfter = re.test(String(rec.after || ""));
    if (hitsBefore) {
      base.coverage++;
      const by = caughtByExisting(existingGuards, String(rec.before || ""));
      if (by) base.redundancy++;
      // Idempotensi: kalau kandidat membawa fix, pola harus HILANG setelah fix.
      const fixed = applyFix(descriptor, rec.before);
      const residual = fixed !== null && re.test(fixed);
      if (residual) base.residual++;
      base.hits.push({
        fingerprint: rec.fingerprint || null,
        guard: rec.guard || null,
        alsoCaughtBy: by || null,
        stillBroken: hitsAfter,
        fixResidual: residual || null,
      });
    }
    // after = artefak HASIL PERBAIKAN. Kandidat yang masih mencocokkannya =
    // salah tuduh kode yang sudah benar.
    if (hitsAfter) base.falsePositive++;
  }

  base.weightedFP = base.falsePositive * wFP;
  base.weightedRedundancy = base.redundancy * wRed;
  base.netValue = base.coverage - base.weightedFP - base.weightedRedundancy;

  // Guard tidak-idempoten lebih buruk daripada tidak ada guard: ia menyala
  // setiap pass tanpa pernah menyelesaikan pekerjaan.
  if (base.hasFix && base.residual > 0) {
    base.reasons.push(
      `${base.residual} artefak masih cocok setelah fix diterapkan (tidak idempoten)`,
    );
  }

  if (base.coverage < minCoverage) {
    base.verdict = "reject";
    base.reasons.push(`coverage ${base.coverage} < min ${minCoverage}`);
  } else if (base.hasFix && base.residual > 0) {
    base.verdict = base.residual >= base.coverage ? "reject" : "needs-review";
  } else if (base.redundancy === base.coverage) {
    base.verdict = "reject";
    base.reasons.push("semua tangkapan sudah ditangani guard yang ada");
  } else if (base.falsePositive > 0) {
    // fp > coverage: kandidat mencurigai artefak yang sudah benar LEBIH SERING
    // daripada defect yang sebenarnya -> buang.
    // fp === coverage justru LAZIM untuk guard tipe-tambal (facade-imports:
    // pola `Auth::` tetap ada di kode hasil perbaikan karena yang ditambah adalah
    // import-nya). Itu bukan bukti salah, tapi juga bukan bukti benar -> review.
    base.verdict =
      base.falsePositive > base.coverage ? "reject" : "needs-review";
    base.reasons.push(
      `${base.falsePositive} artefak yang sudah benar ikut tertangkap`,
    );
  } else if (!st.ok) {
    base.verdict = "needs-review";
    base.reasons.push("klaim positive/negative sample kandidat tidak terbukti");
  } else if (base.netValue < minNetValue) {
    base.verdict = "needs-review";
    base.reasons.push(`netValue ${base.netValue} < min ${minNetValue}`);
  } else {
    base.verdict = "suggest";
  }
  // Atap keras: tanpa negative_samples tidak ada bukti bahwa kandidat tidak
  // akan salah tuduh, sebersih apa pun angkanya -> maksimal needs-review.
  if (base.verdict === "suggest" && !negatives) {
    base.verdict = "needs-review";
  }
  if (base.reasons.length) base.reasons = [...new Set(base.reasons)];
  return base;
}

/** Ringkas untuk baris log/CLI (jangan cetak skor penuh yang panjang). */
function summarize(scorecard) {
  return (
    `${scorecard.id || "?"}: cov=${scorecard.coverage} fp=${scorecard.falsePositive} ` +
    `red=${scorecard.redundancy} net=${scorecard.netValue} -> ${scorecard.verdict}`
  );
}

module.exports = {
  probe,
  compileDescriptor,
  caughtByExisting,
  summarize,
  applyFix,
};
module.exports.WEIGHTS = WEIGHTS;
module.exports.THRESHOLDS = THRESHOLDS;
