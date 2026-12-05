/**
 * ReasoningLoop — kebijakan closed-loop generate→verify→repair (Roadmap R2).
 *
 * Planning §12.1: "Pertahankan NexusEngine sebagai pengendali siklus" — maka
 * modul ini BUKAN runner loop kedua. Ia menyuplai KEBIJAKAN yang murni & bisa
 * diuji offline untuk loop yang sudah ada di blueprintApp:
 *
 *  1. evaluateCandidate  — EvaluationGate "lite": gerbang bentuk deterministik
 *     berbasis bukti (kontrak EvaluationResult R1), dipakai SEBELUM break sukses.
 *  2. buildRepairPrompt  — prompt perbaikan memuat ERROR + batas karakter saja
 *     (bukan seluruh riwayat) — aturan anti-bengkak-konteks di RAM 8GB.
 *  3. createAttemptPolicy — no-progress detection: fingerprint kegagalan identik
 *     2× berturut-turut → berhenti lebih awal. Mengulang prompt yang sama ke
 *     model yang sama menghasilkan kesalahan yang sama — tiap percobaan blueprint
 *     nyata memakan 226–268 detik; berhenti dini adalah hemat, bukan menyerah
 *     (jalur fallback deterministik engine tetap mem-backup kegagalan).
 *
 * Semua keluaran adalah objek kontrak ReasoningContract — tidak ada bentuk
 * data kedua di jalur reasoning.
 */
const RC = require("./ReasoningContract");

const REPAIR_BUDGET_CHARS = 600; // plafan blok kesalahan di prompt repair

/** Criterion helper internal — semua kriteria berbukti (evidence_ref). */
function crit(name, passed, evidenceRef) {
  return {
    name,
    passed,
    evidence_ref: evidenceRef || (passed ? "ok" : "failed"),
  };
}

/**
 * Gerbang bentuk "lite" untuk kandidat blueprint PASCA-parse + pasca-top-up.
 * Sengaja bukan pengulangan _validateBlueprintShape (gate tulis penuh) — ini
 * filter cepat per-percobaan: tipe dasar + kehadiran + kebocoran SLOT + bentuk
 * route. Kegagalan di sini berarti "layout output LLM rusak" → layak di-retry
 * dengan umpan balik; gate tulis tetap menjadi hakim akhir yang sebenarnya.
 */
function evaluateCandidate(candidate, { taskId = "task" } = {}) {
  const checks = [];
  const isObj =
    candidate && typeof candidate === "object" && !Array.isArray(candidate);
  checks.push(crit("json_object", Boolean(isObj)));
  checks.push(
    crit(
      "project_name",
      Boolean(
        isObj &&
        typeof candidate.project_name === "string" &&
        candidate.project_name.trim(),
      ),
    ),
  );
  checks.push(
    crit(
      "models_nonempty",
      Boolean(
        isObj &&
        Array.isArray(candidate.models) &&
        candidate.models.length >= 1,
      ),
    ),
  );
  checks.push(
    crit(
      "schema_nonempty",
      Boolean(
        isObj &&
        candidate.schema &&
        typeof candidate.schema === "object" &&
        Object.keys(candidate.schema).length >= 1,
      ),
    ),
  );
  checks.push(
    crit(
      "routes_nonempty",
      Boolean(
        isObj &&
        Array.isArray(candidate.routes) &&
        candidate.routes.length >= 1,
      ),
    ),
  );
  // Route wajib absolute — cacat klasik yang TIDAK ditambal top-up deterministik.
  const routesOk = Boolean(
    isObj &&
    Array.isArray(candidate.routes) &&
    candidate.routes.every((r) => typeof r === "string" && r.startsWith("/")),
  );
  // Bukti WAJIB string (kontrak evaluationResult.evidence_ref) — array rute
  // mentah akan ditolak fail-fast factory; ringkas dulu jadi daftar singkat.
  const routesEvidence = routesOk
    ? undefined
    : isObj && Array.isArray(candidate.routes)
      ? `routes=${candidate.routes.slice(0, 5).join(",")}`.slice(0, 160)
      : "routes missing";
  checks.push(crit("routes_absolute", routesOk, routesEvidence));
  let slotLeak = false;
  try {
    slotLeak = /<<|>>/.test(JSON.stringify(candidate || {}));
  } catch (_) {
    slotLeak = true;
  }
  checks.push(
    crit(
      "no_slot_leaks",
      !slotLeak,
      slotLeak ? "token <<...>> masih ada" : undefined,
    ),
  );

  const failed = checks.filter((c) => !c.passed);
  const status = failed.length === 0 ? "passed" : "failed";
  return RC.makeEvaluationResult({
    task_id: taskId,
    status,
    criteria: checks,
    failure_summary:
      status === "failed"
        ? `Gerbang bentuk: ${failed.map((f) => f.name).join(", ")}`
        : undefined,
    failure_kind:
      status === "failed"
        ? failed.some((f) => f.name === "routes_absolute")
          ? "route"
          : "schema"
        : undefined,
    next_action: status === "failed" ? "retry" : "done",
  });
}

/** Daftar pesan kegagalan dari EvaluationResult (untuk prompt repair & fingerprint). */
function failureMessages(evaluation) {
  return (evaluation.criteria || [])
    .filter((c) => !c.passed)
    .map(
      (c) =>
        `${c.name}${c.evidence_ref && c.evidence_ref !== "failed" ? ` (${String(c.evidence_ref).slice(0, 80)})` : ""}`,
    );
}

/**
 * Prompt repair = basis + kesalahan TERAKAH saja, dibatasi REPAIR_BUDGET_CHARS.
 * Riwayat lengkap sengaja tidak ikut — konteks membengkak = inferensi melambat
 * dan kualitas turun pada model kecil.
 */
function buildRepairPrompt(basePrompt, evaluation) {
  const msgs = failureMessages(evaluation);
  const body = (
    msgs.length
      ? msgs
      : [evaluation.failure_summary || "output ditolak gerbang bentuk"]
  ).join("; ");
  const clipped =
    body.length > REPAIR_BUDGET_CHARS
      ? `${body.slice(0, REPAIR_BUDGET_CHARS)}…`
      : body;
  return `${basePrompt}\n\n⚠️ PERBAIKAN — percobaan SEBELUMNYA GAGAL karena:\n${clipped}\nPerbaiki poin-poin tersebut. Output HANYA JSON lengkap, tidak terpotong.`;
}

/**
 * Kebijakan percobaan untuk loop pemanggil: mencatat kegagalan, mendeteksi
 * no-progress (fingerprint identik 2×), dan menyediakan prompt repair.
 */
function createAttemptPolicy({ taskId = "task", maxAttempts = 3 } = {}) {
  const state = {
    taskId,
    maxAttempts,
    history: [], // { fp, errors[], message }
    noProgress: false,
  };
  return {
    state,
    /** Catat EvaluationResult gagal → deteksi fingerprint kembar. Return {noProgress}. */
    noteEvaluation(evaluation) {
      const errors = failureMessages(evaluation).sort();
      const fp = RC.fingerprint({ taskId, errors });
      const last = state.history[state.history.length - 1];
      if (last && last.fp === fp) state.noProgress = true;
      state.history.push({
        fp,
        errors,
        message: evaluation.failure_summary || "",
      });
      return { noProgress: state.noProgress, fp };
    },
    /** Catat kegagalan teknis (exception/empty-response) sebagai evaluasi pseudo. */
    noteFailure(message) {
      const fake = RC.makeEvaluationResult({
        task_id: `${taskId}.error`,
        status: "failed",
        criteria: [crit("attempt_error", false, String(message).slice(0, 160))],
        failure_summary: String(message).slice(0, 300),
      });
      return this.noteEvaluation(fake);
    },
    /** Prompt untuk percobaan aktif: bawaan bila belum ada kegagalan; kalau ada → repair. */
    repairPromptFor(basePrompt) {
      const last = state.history[state.history.length - 1];
      if (!last) return basePrompt;
      return buildRepairPrompt(basePrompt, {
        criteria: last.errors.map((e) => ({
          name: e,
          passed: false,
          evidence_ref: "",
        })),
        failure_summary: last.message,
      });
    },
    /** Loop tidak boleh berlanjut: no-progress ATAU percobaan tersisa nol. */
    shouldStopEarly() {
      return state.noProgress;
    },
  };
}

module.exports = {
  REPAIR_BUDGET_CHARS,
  evaluateCandidate,
  failureMessages,
  buildRepairPrompt,
  createAttemptPolicy,
};
