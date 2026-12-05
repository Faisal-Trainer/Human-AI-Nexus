/**
 * EvaluationGate — agregasi bukti deterministik yang SUDAH berjalan menjadi
 * satu kontrak EvaluationResult (Roadmap R3, temuan R0.2).
 *
 * Prinsip keras dari audit R0: modul ini TIDAK membuat verifikasi baru.
 * migrate:fresh --seed, smoke route:list, kebersihan laravel.log, dan
 * `php artisan test` sudah dieksekusi deterministik oleh ExecutionPhase —
 * masalahnya buktinya tersebar dan tidak pernah dibaca bersama:
 *   - kegagalan migrate final hanya `warning` dan context TypeSafe menulis
 *     "Migration: SUCCESS" secara HARDCODE;
 *   - hasil TDD Feedback Loop tidak dikembalikan ke pemanggil, sehingga
 *     fast-track " skipping active service verification" buta terhadap
 *     test yang merah.
 * Gate ini mengubah agregasi itu menjadi SATU objek berbukti — dan keputusan
 * akhir boleh berubah HANYA karena fakta yang selama ini dibuang, bukan karena
 * opini model. murni (tanpa fs/spawn/LLM) → bisa diuji offline.
 */
const RC = require("../reasoning/ReasoningContract");

/**
 * Kontrak kriteria kita menerima tiga nilai: true/false/null.
 * null = sumber tidak ada → kriteria "unknown" (JUJUR, bukan lulus palsu).
 */
function critTri(name, value, evidenceRef) {
  const passed = value === true ? "ok" : value === false ? "failed" : "unknown";
  return {
    name,
    // Kontrak R1 mewajibkan `passed` boolean; kejujuran tri-state hidup di
    // evidence_ref — status agregat dihitung dari nilai asli, bukan dari flag.
    passed: value === true,
    evidence_ref: `${passed}:${String(evidenceRef ?? "").slice(0, 120)}`,
  };
}

/**
 * Agregasi bukti run-cycle satu project. Sumber wajib: migrate, smoke, log, tdd.
 * Sumber tambahan (mis. task verification) lewat `extra` — `{name, passed, evidence}`.
 */
function aggregateEvidence(evidence, { taskId = "run" } = {}) {
  const { migrate, smoke, logClean, tdd } = evidence || {};
  const tddRan = tdd !== null && tdd !== undefined;
  const checks = [
    critTri(
      "migration_fresh_seeded",
      migrate,
      "php artisan migrate:fresh --force --seed",
    ),
    critTri("route_smoke", smoke, "php artisan route:list"),
    critTri("log_clean", logClean, "storage/logs/laravel.log"),
    critTri(
      "tdd_green",
      tddRan ? tdd.passed : null,
      tddRan
        ? tdd.passed
          ? "artisan test exit 0"
          : String(tdd.summary || "test failure").slice(0, 120)
        : "artisan test tidak berjalan (artisan tidak ada)",
    ),
  ];
  for (const x of (evidence && evidence.extra) || []) {
    checks.push(critTri(x.name, x.passed === true, x.evidence));
  }

  const failedNames = checks
    .filter((c) => c.passed !== true && c.evidence_ref.startsWith("failed"))
    .map((c) => c.name);
  const unknownNames = checks
    .filter((c) => c.evidence_ref.startsWith("unknown"))
    .map((c) => c.name);

  let status;
  if (failedNames.length === 0 && unknownNames.length === 0) status = "passed";
  else if (failedNames.length === 0) status = "partial";
  else status = "failed";

  const kindMap = {
    migration_fresh_seeded: "migration",
    route_smoke: "route",
    log_clean: "runtime",
    tdd_green: "test",
  };
  const failureKind =
    failedNames.map((n) => kindMap[n]).find(Boolean) ||
    (unknownNames.length ? "unknown" : undefined);

  return RC.makeEvaluationResult({
    task_id: `${taskId}.final`,
    status,
    criteria: checks,
    failure_summary:
      failedNames.length || unknownNames.length
        ? `Bukti agregat: gagal=${failedNames.join(",") || "-"} tanpa bukti=${unknownNames.join(",") || "-"}`
        : undefined,
    failure_kind: failureKind,
    // Keputusan akhir tetap milik ExecutionPhase; gate hanya jujur soal apa
    // yang terjadi — "stop" berarti ADA fakta merah, bukan perintah berhenti.
    next_action: failedNames.length ? "stop" : "done",
  });
}

/** True hanya bila SEMUA bukti wajib hijau — unknown/partial tidak lulus fast-track. */
function isReady(evaluation) {
  return Boolean(evaluation && evaluation.status === "passed");
}

/**
 * Proyeksi verdict gate jadi rekaman readiness JUJUR untuk cycle summary (R3
 * surfacing). MURNI: hanya membaca kontrak EvaluationResult yang sudah dihitung
 * aggregateEvidence — TIDAK membuat formula "siap" kedua; `ready` tetap milik
 * isReady(). `evaluation` null/undefined -> null (gate tak pernah jalan).
 */
function readinessFromGate(evaluation) {
  if (!evaluation || !Array.isArray(evaluation.criteria)) return null;
  const failedCriteria = evaluation.criteria
    .filter((c) => String(c.evidence_ref || "").startsWith("failed"))
    .map((c) => c.name);
  const unknownCriteria = evaluation.criteria
    .filter((c) => String(c.evidence_ref || "").startsWith("unknown"))
    .map((c) => c.name);
  return {
    ready: isReady(evaluation),
    status: evaluation.status,
    failedCriteria,
    unknownCriteria,
    failureKind: evaluation.failure_kind,
  };
}

module.exports = { aggregateEvidence, isReady, readinessFromGate };
