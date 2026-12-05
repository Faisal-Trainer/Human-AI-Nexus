/**
 * BenchMetrics — telemetri per-attempt + 4 metrik R5 + aturan keputusan B6 (Roadmap R5).
 *
 * Prinsip: PERUBAHAN DIUKUR, BUKAN DIRASAKAN. Modul ini tidak mengukur apa pun
 * yang belum terjadi — ia (1) mencatat event terminal tiap percobaan blueprint
 * ke NDJSON, (2) menghitung 4 metrik dari catatan itu, (3) menerapkan aturan
 * keputusan B6 yang tertulis di R0.3 (batas injeksi skill DIEVALUASI dari data,
 * bukan dari firasat; limit sementara yang dijanjikan R0.3 = 12 skill/agent).
 *
 * Pemisahan: computeMetrics / decideB6 / selectR5Set = MURNI (input array/objek,
 * output deterministik — bisa diuji offline). appendAttempt / readAttempts =
 * pembungkus fs tipis fail-soft (preseden persis RC.persistEnvelope: catatan
 * benchmark tidak boleh menjatuhkan pipeline).
 *
 * Gerbang DUA flag: rekaman hanya jalan bila NEXUS_REASONING=1 DAN NEXUS_BENCH=1.
 * Alasan: NEXUS_REASONING sudah ON untuk pilot biasa; benchmark adalah mode
 * pengukuran terpisah yang tulisannya boleh menumpuk di logs/benchmark/.
 *
 * Sampling RAM: rss dibaca pada EVENT BATAS attempt — sengaja TANPA interval
 * timer. Observer effect: timer yang ikut menyita event-loop akan mengubah timing yang sedang kita ukur; momen tertinggi RAM justru SAAT attempt berakhir
 * (konteks + output penuh masih resident). Ini aproksimasi jujur, bukan profiler.
 */
const fs = require("fs");
const path = require("path");
const RC = require("./ReasoningContract");

const BENCH_FILE = path.join("logs", "benchmark", "r5-attempts.jsonl");

/** Outcome per-percobaan — string literal, tunggal sumber kebenaran. */
const OUTCOMES = Object.freeze({
  PASS: "pass", // attempt-1..n lulus gerbang bentuk R2 → run selesai bersih
  ACCEPTED: "accepted", // diterima hilir TANPA lulus gerbang bentuk (edge case)
  GATE_FAIL: "gate_fail", // intermediate — gerbang bentuk menolak, ada percobaan lagi
  EMPTY: "empty", // intermediate — LLM balas kosong
  EXCEPTION: "exception", // intermediate — parse/validasi melempar
  FALLBACK_NO_PROGRESS: "fallback_no_progress", // eskalasi — fingerprint kembar 2×
  FALLBACK_EXHAUSTED: "fallback_exhausted", // eskalasi — semua percobaan habis
  REJECTED: "rejected", // eskalasi — quality gate skor menolak masuk cache
});
const FINAL_SUCCESS = new Set([OUTCOMES.PASS, OUTCOMES.ACCEPTED]);
const FINAL_ESCALATION = new Set([
  OUTCOMES.FALLBACK_NO_PROGRESS,
  OUTCOMES.FALLBACK_EXHAUSTED,
  OUTCOMES.REJECTED,
]);

/** Ambang keputusan — SATU tempat; report script dan test mengimpor ini. */
const THRESHOLDS = Object.freeze({
  firstAttemptKeep: 0.7, // M1 ≥ 70% → loop sehat, B6 tetap Infinity
  repairKeep: 0.5, // M2 ≤ 0.5 repair per run → biaya perbaikan wajar
  escalationMax: 0.1, // M3 ≤ 10% run berakhir fallback/rejected
  peakRssMBMax: 6500, // M4 — kap 8GB Vega 8 dikurangi headroom OS ±1.5GB
  b6ProvisionalCap: 12, // limit sementara yang dijanjikan R0.3 bila regresi konteks
});

function isBenchEnabled() {
  return RC.isEnabled() && process.env.NEXUS_BENCH === "1";
}

/**
 * Roll-up per project lalu hitung 4 metrik roadmap.
 * Catatan DIURUTKAN chronological (ts, lalu nomor attempt; sort V8 stabil) —
 * outcome akhir sebuah run = catatan TERAKHIR chronologis project itu, sehingga
 * "exception" lalu "fallback_no_progress" pada attempt sama tetap eskalasi.
 * Null (tri-state jujur, pola R3): tanpa data → metrik null, BUKAN 0.
 */
function computeMetrics(records) {
  const byProject = new Map();
  for (const r of records || []) {
    if (!r || typeof r.project !== "string" || typeof r.attempt !== "number")
      continue;
    if (!byProject.has(r.project)) byProject.set(r.project, []);
    byProject.get(r.project).push(r);
  }
  const runs = [];
  for (const [project, recs] of byProject) {
    recs.sort((a, b) => (a.ts || 0) - (b.ts || 0) || a.attempt - b.attempt);
    const last = recs[recs.length - 1];
    runs.push({
      project,
      attempts: Math.max(...recs.map((r) => r.attempt)),
      final: last.outcome,
      totalSeconds: recs.reduce((n, r) => n + (Number(r.seconds) || 0), 0),
      repairSeconds: recs
        .filter((r) => r.attempt > 1)
        .reduce((n, r) => n + (Number(r.seconds) || 0), 0),
      maxPromptChars: Math.max(
        0,
        ...recs.map((r) => Number(r.promptChars) || 0),
      ),
    });
  }
  const n = runs.length;
  if (n === 0) {
    return {
      runs: 0,
      firstAttemptRate: null,
      successRate: null,
      avgRepairPerRun: null,
      repairSecondsShare: null,
      escalationRate: null,
      maxAttemptSeconds: null,
      peakRssMB: null,
      avgPromptChars: null,
      perRun: [],
    };
  }
  const all = records.filter(
    (r) => r && typeof r.project === "string" && typeof r.attempt === "number",
  );
  const rate = (pred) => runs.filter(pred).length / n;
  const totalSec = runs.reduce((s, r) => s + r.totalSeconds, 0);
  const repairSec = runs.reduce((s, r) => s + r.repairSeconds, 0);
  return {
    runs: n,
    // M1: attempt PERTAMA lulus gerbang bentuk DAN jadi hasil akhir sukses.
    firstAttemptRate: rate(
      (r) => r.attempts === 1 && r.final === OUTCOMES.PASS,
    ),
    successRate: rate((r) => FINAL_SUCCESS.has(r.final)),
    // M2: rata-rata percobaan perbaikan per run (0 = tak pernah repair).
    avgRepairPerRun:
      runs.reduce((s, r) => s + Math.max(0, r.attempts - 1), 0) / n,
    repairSecondsShare: totalSec > 0 ? repairSec / totalSec : null,
    // M3: run yang berakhir diselamatkan fallback ATAU ditolak quality gate.
    escalationRate: rate((r) => FINAL_ESCALATION.has(r.final)),
    // M4: waktu attempt terlama + rss tertinggi yang pernah tercatat.
    maxAttemptSeconds:
      Math.max(0, ...all.map((r) => Number(r.seconds) || 0)) || null,
    peakRssMB: Math.max(0, ...all.map((r) => Number(r.rssMB) || 0)) || null,
    avgPromptChars: runs.reduce((s, r) => s + r.maxPromptChars, 0) / n,
    perRun: runs.map((r) => ({
      project: r.project,
      attempts: r.attempts,
      final: r.final,
      seconds: Math.round(r.totalSeconds * 10) / 10,
    })),
  };
}

/**
 * Aturan keputusan B6 — ditulis DI SINI sebagai data, bukan prosa:
 *  - KEEP  : M1 ≥ 70% ∧ M2 ≤ 0.5 ∧ RAM puncak ≤ 6.5GB → Infinity bertahan,
 *    dengan alasan terukur (bukan "nggak ada masalah jadi biarin").
 *  - CAP   : M1 < 70% ∧ M2 > 0.5 → regresi konteks TERDUKUNG dua sinyal
 *    independen → terapkan limit sementara 12/agent (R0.3) lalu run ulang subset.
 *  - MIXED : sisanya — jangan paksa salah satu; laporkan dan putuskan manual.
 * Sinyal RAM ikut KEEP agar keputusan tidak buta terhadap batas hardware.
 */
function decideB6(m, T = THRESHOLDS) {
  if (!m || !m.runs || m.firstAttemptRate === null)
    return {
      verdict: "insufficient-data",
      reasons: ["belum ada catatan benchmark"],
    };
  const fmt = (x) => `${Math.round((x || 0) * 100)}%`;
  if (
    m.firstAttemptRate >= T.firstAttemptKeep &&
    m.avgRepairPerRun <= T.repairKeep &&
    (m.peakRssMB === null || m.peakRssMB <= T.peakRssMBMax)
  ) {
    return {
      verdict: "keep_infinity",
      reasons: [
        `M1 first-attempt ${fmt(m.firstAttemptRate)} ≥ ${fmt(T.firstAttemptKeep)}`,
        `M2 repair/run ${m.avgRepairPerRun.toFixed(2)} ≤ ${T.repairKeep}`,
        `M4 RAM puncak ${m.peakRssMB ?? "n/a"}MB ≤ ${T.peakRssMBMax}MB`,
      ],
    };
  }
  if (
    m.firstAttemptRate < T.firstAttemptKeep &&
    m.avgRepairPerRun > T.repairKeep
  ) {
    return {
      verdict: `cap_${T.b6ProvisionalCap}`,
      reasons: [
        `M1 ${fmt(m.firstAttemptRate)} < ${fmt(T.firstAttemptKeep)} DAN M2 ${m.avgRepairPerRun.toFixed(2)} > ${T.repairKeep} — dua sinyal regresi konteks independen`,
        `limit sementara R0.3: MAX_SKILLS_PER_AGENT=${T.b6ProvisionalCap}, lalu run ulang subset utk verifikasi`,
      ],
    };
  }
  return {
    verdict: "mixed",
    reasons: [
      `M1 ${fmt(m.firstAttemptRate)}, M2 ${m.avgRepairPerRun.toFixed(2)}, eskalasi ${fmt(m.escalationRate)} — tidak memenuhi pola KEEP maupun CAP; keputusan manual`,
    ],
  };
}

/**
 * Set benchmark 15 project sesuai spesifikasi roadmap R5:
 * 10 pernah-berhasil §4–10 + 5 pernah-gagal §1–3. "Pernah-gagal" = nama yang
 * muncul di DLQ (dipetakan pemanggil dari dead_letter_queue.json per sandbox).
 * Deterministik: urutan katalog + round-robin antar section (representasi §
 * merata, bukan 10 project pertama section 4). Pool gagal §1–3 kurang dari 5
 * → diisi §1–3 non-gagal urutan katalog (tetap § rawan, tanpa karangan).
 */
function selectR5Set({
  catalog,
  failedNames = [],
  easySize = 10,
  hardSize = 5,
} = {}) {
  const failed = new Set(failedNames);
  const secKeys = Object.keys(catalog || {})
    .map(Number)
    .filter((s) => Number.isFinite(s))
    .sort((a, b) => a - b);
  const projectsOf = (s) =>
    (catalog[String(s)]?.projects || catalog[s]?.projects || []).filter(
      (p) => typeof p === "string",
    );
  const hardPool = secKeys
    .filter((s) => s >= 1 && s <= 3)
    .flatMap((s) => projectsOf(s));
  const hard = hardPool.filter((p) => failed.has(p)).slice(0, hardSize);
  for (const p of hardPool) {
    if (hard.length >= hardSize) break;
    if (!failed.has(p) && !hard.includes(p)) hard.push(p);
  }
  const easyPools = secKeys
    .filter((s) => s >= 4 && s <= 10)
    .map((s) => projectsOf(s).filter((p) => !failed.has(p)));
  const easy = [];
  for (let round = 0; easy.length < easySize; round++) {
    let any = false;
    for (const pool of easyPools) {
      const cand = pool[round];
      if (cand && !easy.includes(cand)) {
        easy.push(cand);
        any = true;
        if (easy.length >= easySize) break;
      }
    }
    if (!any || easy.length >= easySize) break;
  }
  return { easy, hard, names: [...easy, ...hard] };
}

/** Rekam satu event percobaan (fail-soft — benchmark tak boleh menjatuhkan run). */
function appendAttempt(rec, { filePath } = {}) {
  try {
    const target = filePath || path.join(process.cwd(), BENCH_FILE);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.appendFileSync(target, `${JSON.stringify(rec)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/** Baca catatan; baris rusak dilewati (pola tailNdjson office). BOM di-strip —
 * PS5 Set-Content menginjeksi BOM yang membuat JSON.parse baris pertama gagal. */
function readAttempts({ filePath } = {}) {
  try {
    const target = filePath || path.join(process.cwd(), BENCH_FILE);
    const raw = fs.readFileSync(target, "utf8").replace(/^\uFEFF/, "");
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* baris rusak dilewati */
      }
    }
    return out;
  } catch {
    return [];
  }
}

module.exports = {
  BENCH_FILE,
  OUTCOMES,
  THRESHOLDS,
  isBenchEnabled,
  computeMetrics,
  decideB6,
  selectR5Set,
  appendAttempt,
  readAttempts,
};
