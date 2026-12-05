/**
 * 🛡️ GuardRunner — satu-satunya pengatur urutan eksekusi guard (metrics plan #3).
 *
 * Kontrak tiap guard (detect / fix / idempoten):
 *   { id: 'nama-guard', run(ctx, host) -> { ctx, changed, notes } }
 *   - detect : guard memutuskan sendiri apakah ada yang harus diperbaiki
 *              (tidak ada efek saat `changed === false`).
 *   - fix    : memperbaiki ctx (objek artefak mutable) secara in-place/return.
 *   - idempoten: run(ctx) setelah run(ctx) pertama = no-op (changed false).
 *
 * Telemetri (#4): tiap pipeline run mencatat {guard, fired, notes} ke
 * logs/guard-telemetry/guard-telemetry-YYYY-MM-DD.json + total kumulatif per
 * guard. Guard yang fired juga menulis pasangan rusak→terperbaiki ke
 * pairs.jsonl (bahan fine-tuning LoRA — alur RetroDatasetExtractor).
 * Pencatatan bersifat best-effort: kegagalan fs tidak pernah memutus pipeline.
 *
 * 🧬 Setiap run & setiap pasangan kini membawa `harnessDigest` (identitas
 * susunan manifest + saklar env saat itu, lihat harness/HarnessManifest) supaya
 * loop refinement Propose-Probe-Compose bisa mengatribusi kontras ke satu
 * versi harness. Run lama tanpa field ini dianggap `legacy` — tidak diurut.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");
const registry = require("./registry");
const HarnessManifest = require("../harness/HarnessManifest");

const MAX_ARTIFACT = 16000; // per-side truncation for pairs.jsonl entries
const MAX_SAMPLE = 300; // compact sanitized debug sample in telemetry
const MAX_RUNS = 500; // rolling window of run records in the daily JSON

function readManifestIdentity() {
  try {
    const raw = fs.readFileSync(
      path.join(__dirname, "guard-manifest.json"),
      "utf8",
    );
    const hash = crypto
      .createHash("sha256")
      .update(raw)
      .digest("hex")
      .slice(0, 12);
    const parsed = JSON.parse(raw);
    const count = Array.isArray(parsed && parsed.guards)
      ? parsed.guards.length
      : 0;
    return `${readVersion()}:${count}:${hash}`;
  } catch {
    return `${readVersion()}:unknown`;
  }
}

function getEffectiveGuardConfig() {
  const overrides = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("NEXUS_GUARD_") && (v === "0" || v === "1")) {
      overrides[k] = v;
    }
  }
  return {
    overrides,
    overrideCount: Object.keys(overrides).length,
  };
}

function sanitizeSample(val) {
  if (val === undefined || val === null) return null;
  let str = typeof val === "string" ? val : JSON.stringify(val);
  str = str
    .replace(
      /(api[_-]?key|secret|token|password|passwd|auth)\s*[:=]\s*(['"]?)[^\s'",;}{]+/gi,
      "$1=$2[REDACTED]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._\-+/=]{8,}/g, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9]{12,}/g, "sk-[REDACTED]")
    .replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      "[EMAIL_REDACTED]",
    );
  return str.length > MAX_SAMPLE ? str.slice(0, MAX_SAMPLE) + "…[trunc]" : str;
}

function computeUnifiedDiff(beforeObj, afterObj) {
  const keys = new Set([
    ...Object.keys(beforeObj || {}),
    ...Object.keys(afterObj || {}),
  ]);
  const diffs = [];
  for (const key of keys) {
    const a = typeof beforeObj?.[key] === "string" ? beforeObj[key] : "";
    const b = typeof afterObj?.[key] === "string" ? afterObj[key] : "";
    if (a === b) continue;
    const aLines = a.split(/\r?\n/);
    const bLines = b.split(/\r?\n/);
    const maxLen = Math.max(aLines.length, bLines.length);
    const hunks = [];
    for (let i = 0; i < maxLen; i++) {
      if (aLines[i] !== bLines[i]) {
        if (aLines[i] !== undefined) hunks.push(`- ${aLines[i]}`);
        if (bLines[i] !== undefined) hunks.push(`+ ${bLines[i]}`);
      }
    }
    diffs.push({ field: key, lines: hunks });
  }
  return diffs;
}

function readVersion() {
  try {
    return (
      JSON.parse(
        fs.readFileSync(
          path.join(__dirname, "..", "..", "..", "package.json"),
          "utf8",
        ),
      ).version || "unknown"
    );
  } catch {
    return "unknown";
  }
}

class GuardRunner {
  constructor(opts = {}) {
    this.telemetryDir =
      opts.telemetryDir ||
      path.join(__dirname, "..", "..", "..", "logs", "guard-telemetry");
    this.getProject = opts.getProject || (() => "unknown");
    this.version = readVersion();
    this.manifestVersion = readManifestIdentity();
    // 🧬 Identitas harness (susunan manifest + saklar env) yang berlaku saat run
    // dicatat ke telemetri agar kontras bisa diatribusi ke satu versi harness.
    // Di-cache per proses: digest tidak berubah dalam satu run.
    this._harnessDigest = opts.harnessDigest || null;
  }

  /** Digest harness aktif (best-effort — null bila harness surface tak terbaca). */
  harnessDigest() {
    if (this._harnessDigest) return this._harnessDigest;
    try {
      this._harnessDigest = HarnessManifest.digest8();
    } catch {
      this._harnessDigest = null;
    }
    return this._harnessDigest;
  }

  /**
   * Jalankan daftar guard berurutan pada ctx. Perilaku identik dengan urutan
   * pemanggilan manual — runner hanya menambahkan pencatatan telemetri.
   * Return { ctx, report } dengan report = [{ id, fired, notes }].
   */
  run(pipeline, guards, ctx, host = {}) {
    const dryRun = host.dryRun === true;
    let workingCtx = dryRun ? cloneCtx(ctx) : ctx;
    const report = [];
    for (const g of guards) {
      // Saklar per-fungsi: guard yang dimatikan (NEXUS_GUARD_<ID>=0) DILEWATI.
      if (!registry.isEnabled(g.id)) {
        report.push({ id: g.id, fired: false, skipped: true, duration_ms: 0 });
        if (!dryRun) registry.observe({ id: g.id, skipped: true });
        continue;
      }
      const before = snapshot(g, workingCtx);
      const t0 = performance.now();
      let res;
      try {
        res = g.run(workingCtx, host) || {};
      } catch (e) {
        const duration_ms = Number((performance.now() - t0).toFixed(3));
        report.push({
          id: g.id,
          fired: false,
          failed: true,
          duration_ms,
          error: String(e.message).slice(0, 160),
          sanitizedSample: { before: sanitizeSample(before) },
        });
        continue;
      }
      const duration_ms = Number((performance.now() - t0).toFixed(3));
      if (res.ctx) workingCtx = res.ctx;
      const fired = !!res.changed;
      const after = snapshot(g, workingCtx);
      const entry = {
        id: g.id,
        fired,
        duration_ms,
        notes: res.notes || [],
      };
      if (fired) {
        entry.sanitizedSample = {
          before: sanitizeSample(before),
          after: sanitizeSample(after),
        };
      }
      report.push(entry);
      if (!dryRun) {
        registry.observe({ id: g.id, fired, notes: res.notes || [] });
        if (fired) this._recordPair(pipeline, g.id, before, after);
      }
    }
    if (!dryRun) this._emitRun(pipeline, report);
    const beforeSnap = dryRun
      ? snapshot({ fields: Object.keys(ctx || {}) }, ctx || {})
      : null;
    const afterSnap = dryRun
      ? snapshot({ fields: Object.keys(workingCtx || {}) }, workingCtx || {})
      : null;
    const diff = dryRun
      ? {
          before: beforeSnap,
          after: afterSnap,
          unified: computeUnifiedDiff(beforeSnap, afterSnap),
        }
      : undefined;
    return { ctx: workingCtx, report, ...(dryRun ? { diff } : {}) };
  }

  /** Guard tunggal (convenience) — sama dengan run([g]). */
  runOne(guard, ctx, host = {}, pipeline = "single") {
    return this.run(pipeline, [guard], ctx, host);
  }

  /**
   * Catat telemetri untuk guard yang dipanggil sebagai fungsi murni di luar
   * pipeline (wrapper ImplementationPhase). fired=false tetap dihitung "runs"
   * supaya rasio firing per guard bisa dibaca (#4).
   */
  record(pipeline, id, { fired, notes = [], before, after } = {}) {
    this._emitRun(pipeline, [{ id, fired: !!fired, notes }]);
    registry.observe({ id, fired: !!fired, notes });
    if (
      fired &&
      before !== undefined &&
      after !== undefined &&
      before !== after
    ) {
      this._appendPair({
        ts: new Date().toISOString(),
        project: this.getProject(),
        pipeline,
        guard: id,
        harnessDigest: this.harnessDigest(),
        before: truncate(before),
        after: truncate(after),
      });
    }
  }

  // ── internals ────────────────────────────────────────────────────────────

  _dailyFile() {
    const d = new Date().toISOString().slice(0, 10);
    return path.join(this.telemetryDir, `guard-telemetry-${d}.json`);
  }

  _emitRun(pipeline, report) {
    try {
      fs.mkdirSync(this.telemetryDir, { recursive: true });
      const file = this._dailyFile();
      let doc = {
        version: this.version,
        updatedAt: null,
        totals: {},
        runs: [],
      };
      if (fs.existsSync(file)) {
        try {
          const prev = JSON.parse(fs.readFileSync(file, "utf8"));
          if (prev && typeof prev === "object") doc = { ...doc, ...prev };
        } catch {
          /* corrupt file → start fresh rather than crash the build */
        }
      }
      const firedCount = report.filter((r) => r.fired).length;
      const skippedCount = report.filter((r) => r.skipped).length;
      const failedCount = report.filter((r) => r.failed || r.error).length;
      const executedCount = report.length - skippedCount;
      const totalDurationMs = Number(
        report.reduce((sum, r) => sum + (Number(r.duration_ms) || 0), 0).toFixed(3),
      );
      const harnessDigest = this.harnessDigest();
      const effectiveConfig = getEffectiveGuardConfig();
      for (const r of report) {
        const key = `${pipeline}/${r.id}`;
        doc.totals[key] = doc.totals[key] || {
          runs: 0,
          executed: 0,
          fired: 0,
          skipped: 0,
          failed: 0,
          totalDurationMs: 0,
        };
        doc.totals[key].runs++;
        if (r.skipped) {
          doc.totals[key].skipped++;
        } else {
          doc.totals[key].executed = (doc.totals[key].executed || 0) + 1;
        }
        if (r.fired) doc.totals[key].fired++;
        if (r.failed || r.error) {
          doc.totals[key].failed = (doc.totals[key].failed || 0) + 1;
        }
        doc.totals[key].totalDurationMs = Number(
          (
            (doc.totals[key].totalDurationMs || 0) +
            (Number(r.duration_ms) || 0)
          ).toFixed(3),
        );
      }
      doc.runs = (doc.runs || []).concat([
        {
          ts: new Date().toISOString(),
          project: this.getProject(),
          pipeline,
          manifestVersion: this.manifestVersion,
          harnessDigest,
          effectiveConfig,
          metrics: {
            executed: executedCount,
            skipped: skippedCount,
            failed: failedCount,
            mutated: firedCount,
            totalDurationMs,
          },
          guards: report,
        },
      ]);
      if (doc.runs.length > MAX_RUNS) doc.runs = doc.runs.slice(-MAX_RUNS);
      doc.version = this.version;
      doc.manifestVersion = this.manifestVersion;
      doc.updatedAt = new Date().toISOString();
      doc.harnessDigest = harnessDigest;
      doc.effectiveConfig = effectiveConfig;
      doc.summary = {
        runs: doc.runs.length,
        firedRuns: (doc.runs || []).filter((r) =>
          (r.guards || []).some((g) => g.fired),
        ).length,
        firedThisCall: firedCount,
        executedThisCall: executedCount,
        skippedThisCall: skippedCount,
        failedThisCall: failedCount,
        mutatedThisCall: firedCount,
        totalDurationMs,
      };
      fs.writeFileSync(file, JSON.stringify(doc, null, 2));
      // Simpan snapshot keadaan harness sekali per digest (idempoten, gagal-diam)
      // supaya `harness status` bisa membandingkan antar-versi harness nanti.
      HarnessManifest.snapshot({ telemetryDir: this.telemetryDir });
    } catch {
      /* telemetry is best-effort */
    }
  }

  _recordPair(pipeline, id, before, after) {
    // Langsung tulis pasangan; _emitRun SUDAH dipanggil oleh run() sehingga
    // memakai record() di sini akan menghitung "runs" dua kali per fire.
    this._appendPair({
      ts: new Date().toISOString(),
      project: this.getProject(),
      pipeline,
      guard: id,
      harnessDigest: this.harnessDigest(),
      before: truncate(before),
      after: truncate(after),
    });
  }

  _appendPair(entry) {
    try {
      fs.mkdirSync(this.telemetryDir, { recursive: true });
      fs.appendFileSync(
        path.join(this.telemetryDir, "pairs.jsonl"),
        JSON.stringify(entry) + "\n",
      );
    } catch {
      /* pairs capture is best-effort */
    }
  }
}

// Snapshot hanya field string yang relevan bagi guard, untuk pasangan dataset.
function snapshot(guard, ctx) {
  const keys = guard.fields || Object.keys(ctx);
  const out = {};
  for (const k of keys) {
    if (typeof ctx[k] === "string") out[k] = ctx[k];
  }
  return out;
}

// Salinan longgar untuk dry-run: guard hanya boleh mengubah salinan, bukan
// konteks pemanggil. Nilai non-serializable dipertahankan apa adanya.
function cloneCtx(ctx) {
  if (!ctx || typeof ctx !== "object") return ctx;
  try {
    if (typeof structuredClone === "function") return structuredClone(ctx);
    return JSON.parse(JSON.stringify(ctx));
  } catch (error) {
    // Fail closed: shallow copy could still let a nested guard mutate caller data.
    throw new TypeError(`GuardRunner dry-run cannot safely clone context: ${error.message}`);
  }
}

function truncate(v) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > MAX_ARTIFACT ? s.slice(0, MAX_ARTIFACT) + "…[trunc]" : s;
}

GuardRunner.sanitizeSample = sanitizeSample;
GuardRunner.computeUnifiedDiff = computeUnifiedDiff;

module.exports = GuardRunner;
