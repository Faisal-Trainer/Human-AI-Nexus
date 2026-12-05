/**
 * 🧪 TDD & Regression Suite: Prioritas 3, 4, 5 & Fondasi Lanjutan
 *
 * Mencakup:
 *  1. Gerbang kualitas temuan Scanner (schema ketat, anti-traversal, existence check, advisory flag, FP/FN benchmark).
 *  2. Format temuan standar & pelacakan antar-audit (new -> recurring -> resolved -> reopened) + reproducibility.
 *  3. Observabilitas GuardRunner (executed/skipped/failed/mutated, duration_ms, manifestVersion, effectiveConfig, sanitizedSample, dry-run diff).
 *  4. Paket tes guard nyata: positif, negatif, edge case, dan idempotensi.
 *  5. QualityDashboard per proyek (pemisahan temuan deterministik vs saran LLM).
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const {
  validateCandidateSchema,
} = require("../../agent/core/phases/ScannerLLMRunner");
const {
  evaluateScannerFixtures,
} = require("../../agent/core/evaluation/ScannerQualityBenchmark");
const {
  normalizeFinding,
  formatFindingStandard,
  reconcileAuditHistory,
  buildReproducibilityMetadata,
} = require("../../agent/core/audit/AuditFindingTracker");
const {
  collectQualityDashboard,
} = require("../../agent/core/audit/QualityDashboard");
const GuardRunner = require("../../agent/core/guards/GuardRunner");
const Guards = require("../../agent/core/guards");

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-quality-reg-"));

  try {
    console.log("\n🧪 Running QualityFoundationRegression.test.js...\n");

    // ── 1. Prioritas 3: Strict Schema & Grounding Gate ─────────────────────
    const projDir = path.join(tmp, "proj");
    await fs.ensureDir(path.join(projDir, "app", "Http"));
    await fs.writeFile(
      path.join(projDir, "app", "Http", "TestController.php"),
      "<?php\n",
    );

    check(
      "Schema: menolak severity tidak valid ('HIGH')",
      !validateCandidateSchema({
        severity: "HIGH",
        kind: "xss-risk",
        file: "app/Http/TestController.php",
        message: "Unescaped output",
      }).ok,
    );
    check(
      "Schema: menolak path traversal ('../.env')",
      !validateCandidateSchema({
        severity: "CRITICAL",
        kind: "secret-leak",
        file: "../.env",
        message: "Leak",
      }).ok,
    );
    check(
      "Schema: menolak file yang tidak ada di projectRoot",
      !validateCandidateSchema(
        {
          severity: "WARNING",
          kind: "missing-auth",
          file: "app/Http/GhostController.php",
          message: "Ghost file",
        },
        projDir,
      ).ok,
    );
    check(
      "Schema: menerima temuan valid yang grounded di projectRoot",
      validateCandidateSchema(
        {
          severity: "WARNING",
          kind: "missing-auth",
          file: "app/Http/TestController.php",
          message: "Missing auth middleware",
        },
        projDir,
      ).ok,
    );

    // FP / FN benchmark
    const bench = await evaluateScannerFixtures(
      [
        {
          name: "positive-sqli",
          expectedKinds: ["raw-sql-interpolation"],
          forbiddenKinds: [],
          input: "DB::select(\"SELECT * FROM users WHERE id = $id\")",
        },
        {
          name: "negative-safe",
          expectedKinds: [],
          forbiddenKinds: ["raw-sql-interpolation"],
          input: "User::query()->find($id)",
        },
      ],
      (fx) =>
        fx.input.includes("DB::select")
          ? [{ kind: "raw-sql-interpolation" }]
          : [],
    );
    check(
      "Benchmark FP/FN: precision=1, recall=1, fpRate=0, fnRate=0",
      bench.precision === 1 &&
        bench.recall === 1 &&
        bench.fpRate === 0 &&
        bench.fnRate === 0,
    );

    // ── 2. Prioritas 4: Format Standar & Pelacakan Antar-Audit ─────────────
    const fRegex = normalizeFinding({
      severity: "CRITICAL",
      file: "routes/web.php",
      line: 14,
      message: "[cyber-security] Unprotected admin route",
      rationale: "No auth middleware",
      recommendation: "Add ->middleware('auth')",
      source: "regex",
    });
    const fLlm = normalizeFinding({
      severity: "WARNING",
      file: "app/Models/User.php",
      message: "[seo-analyzer-llm] Missing meta description",
      rationale: "Improves CTR",
      recommendation: "Add @section('description')",
      source: "llm",
    });
    const stdLine = formatFindingStandard(fRegex);
    check(
      "Format standar: memuat ID, severity, file:baris, bukti, alasan, rekomendasi, sumber, status",
      stdLine.startsWith("FND-") &&
        stdLine.includes("CRITICAL") &&
        stdLine.includes("routes/web.php:14") &&
        stdLine.includes("regex") &&
        stdLine.includes("new"),
    );
    check(
      "Advisory tag: temuan LLM ditandai advisory=true, regex ditandai advisory=false",
      fLlm.advisory === true && fRegex.advisory === false,
    );

    // Audit 1: [fRegex] -> new
    const a1 = reconcileAuditHistory([], [fRegex]);
    check(
      "Tracking Audit 1: fRegex berstatus 'new'",
      a1.counts.new === 1 && a1.findings[0].status === "new",
    );

    // Audit 2: [fRegex, fLlm] -> fRegex=recurring, fLlm=new
    const a2 = reconcileAuditHistory([{ findings: a1.findings }], [fRegex, fLlm]);
    check(
      "Tracking Audit 2: fRegex='recurring', fLlm='new'",
      a2.counts.recurring === 1 &&
        a2.counts.new === 1 &&
        a2.findings.find((x) => x.id === fRegex.id).status === "recurring",
    );

    // Audit 3: [fLlm] -> fRegex=resolved, fLlm=recurring
    const a3 = reconcileAuditHistory(
      [{ findings: a1.findings }, { findings: a2.findings }],
      [fLlm],
    );
    check(
      "Tracking Audit 3: fRegex='resolved', fLlm='recurring'",
      a3.counts.resolved === 1 &&
        a3.resolvedFindings[0].id === fRegex.id &&
        a3.resolvedFindings[0].status === "resolved",
    );

    // Audit 4: [fRegex, fLlm] -> fRegex=reopened!
    const a4 = reconcileAuditHistory(
      [
        { findings: a1.findings },
        { findings: a2.findings },
        { findings: a3.findings, resolvedFindings: a3.resolvedFindings },
      ],
      [fRegex, fLlm],
    );
    check(
      "Tracking Audit 4: fRegex yang muncul lagi berstatus 'reopened'",
      a4.counts.reopened === 1 &&
        a4.findings.find((x) => x.id === fRegex.id).status === "reopened",
    );

    const repro = buildReproducibilityMetadata({
      targetPath: projDir,
      mode: "learning",
      readOnly: true,
    });
    check(
      "Reproducible audit: mencatat versi, hash manifest, config, dan reproduceCommand",
      Boolean(repro.nexusVersion) &&
        Boolean(repro.scannerManifestHash) &&
        Boolean(repro.guardManifestHash) &&
        repro.reproduceCommand.includes("--read-only"),
    );

    // ── 3. Prioritas 5: GuardRunner Observability & Dry-Run Diff ───────────
    const telDir = path.join(tmp, "telemetry");
    const runner = new GuardRunner({
      telemetryDir: telDir,
      getProject: () => "obs-proj",
    });

    const gMutate = {
      id: "test-mutate",
      fields: ["code"],
      run: (ctx) => ({
        ctx: { ...ctx, code: ctx.code.replace("FOO", "BAR") },
        changed: ctx.code.includes("FOO"),
        notes: ["replaced FOO"],
      }),
    };
    const gFail = {
      id: "test-fail",
      fields: ["code"],
      run: () => {
        throw new Error("boom");
      },
    };
    const gSkip = {
      id: "livewire-base-class",
      fields: ["code"],
      run: (ctx) => ({ ctx, changed: false }),
    };

    // Dry-run check (non-mutating + unified diff)
    const origCtx = { code: "line1\nFOO\napi_key=supersecret123" };
    const dryRes = runner.run("OBS_PIPE", [gMutate], origCtx, { dryRun: true });
    check(
      "GuardRunner dry-run: tidak memutasi ctx asli & menghasilkan unified diff",
      origCtx.code.includes("FOO") &&
        dryRes.ctx.code.includes("BAR") &&
        Array.isArray(dryRes.diff.unified) &&
        dryRes.diff.unified[0].lines.includes("- FOO") &&
        dryRes.diff.unified[0].lines.includes("+ BAR"),
    );

    // Live run with 1 skipped, 1 mutated, 1 failed
    const prevEnv = process.env.NEXUS_GUARD_LIVEWIRE_BASE_CLASS;
    process.env.NEXUS_GUARD_LIVEWIRE_BASE_CLASS = "0";
    try {
      const liveRes = runner.run(
        "OBS_PIPE",
        [gSkip, gMutate, gFail],
        { code: "FOO api_key=mysecret999 user@example.com" },
      );
      const mutRep = liveRes.report.find((r) => r.id === "test-mutate");
      const failRep = liveRes.report.find((r) => r.id === "test-fail");
      check(
        "GuardRunner observability: duration_ms & sanitizedSample (redacted secret/email)",
        typeof mutRep.duration_ms === "number" &&
          mutRep.sanitizedSample &&
          mutRep.sanitizedSample.after.includes("[REDACTED]") &&
          mutRep.sanitizedSample.after.includes("[EMAIL_REDACTED]") &&
          !mutRep.sanitizedSample.after.includes("mysecret999"),
      );
      check(
        "GuardRunner observability: menandai guard gagal dengan failed:true",
        failRep.failed === true && failRep.error === "boom",
      );

      const telFiles = await fs.readdir(telDir);
      const telDoc = await fs.readJson(
        path.join(telDir, telFiles.find((f) => f.startsWith("guard-telemetry-"))),
      );
      const lastRun = telDoc.runs[telDoc.runs.length - 1];
      check(
        "GuardRunner telemetry JSON: mencatat executed, skipped, failed, mutated, manifestVersion, effectiveConfig",
        lastRun.metrics.executed === 2 &&
          lastRun.metrics.skipped === 1 &&
          lastRun.metrics.failed === 1 &&
          lastRun.metrics.mutated === 1 &&
          Boolean(lastRun.manifestVersion) &&
          lastRun.effectiveConfig.overrides.NEXUS_GUARD_LIVEWIRE_BASE_CLASS === "0",
      );
    } finally {
      if (prevEnv === undefined) delete process.env.NEXUS_GUARD_LIVEWIRE_BASE_CLASS;
      else process.env.NEXUS_GUARD_LIVEWIRE_BASE_CLASS = prevEnv;
    }

    // ── 4. Guard Paket Tes: Positif, Negatif, Edge Case, Idempotensi ───────
    const openTagGuard = Guards.phpGuards.phpOpenTag;
    const posOpen = openTagGuard.run({ code: "namespace App;\nclass A {}" });
    const negOpen = openTagGuard.run({ code: "<?php\nnamespace App;\nclass A {}" });
    const idemOpen = openTagGuard.run(posOpen.ctx);
    check(
      "Guard phpOpenTag: positif (menambah <?php), negatif (no-op), idempoten (run ke-2 changed:false)",
      posOpen.changed === true &&
        posOpen.ctx.code.startsWith("<?php") &&
        negOpen.changed === false &&
        idemOpen.changed === false,
    );

    // ── 5. Quality Dashboard per Proyek ────────────────────────────────────
    const dashProj = path.join(tmp, "dash-proj");
    const dashAuditDir = path.join(dashProj, "nexus", "docs", "memory", "raw", "audits");
    await fs.ensureDir(dashAuditDir);
    await fs.writeJson(path.join(dashAuditDir, "audit_SUMMARY_AUDIT-1.json"), {
      id: "AUDIT-1",
      timestamp: new Date().toISOString(),
      findings: [fRegex, fLlm],
      resolvedFindings: [],
      metadata: { tracking: a2.counts, reproducibility: repro },
    });

    const dash = await collectQualityDashboard({
      rootPath: tmp,
      projectPath: dashProj,
      telemetryDir: telDir,
    });
    check(
      "QualityDashboard: memisahkan deterministicFindings vs advisoryFindings & memuat topGuards",
      dash.audit.counts.deterministic === 1 &&
        dash.audit.counts.advisory === 1 &&
        dash.guards.topGuards.length > 0,
    );
  } finally {
    await fs.remove(tmp).catch(() => {});
  }

  console.log(
    `\n📊 QualityFoundationRegression.test.js: ${failures === 0 ? "ALL PASSED" : `${failures} FAILED`}`,
  );
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ Fatal error:", err);
  process.exit(1);
});
