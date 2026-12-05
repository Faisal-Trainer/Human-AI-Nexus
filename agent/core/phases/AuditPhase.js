const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const { AuditReport } = require("../Contract");
const NexusClock = require("../NexusClock");
const BasePhase = require("./BasePhase");
const CoreUtils = require("./CoreUtils");
const { resolveIsolatedOutputDir } = require("../sandbox/SandboxIsolation");
const {
  formatFindingStandard,
  reconcileAuditHistory,
  loadPreviousAuditReports,
  buildReproducibilityMetadata,
} = require("../audit/AuditFindingTracker");

// Rantai janji module-level: tahap enhancement LLM antar scanner HARUS serial
// (satu model resident — Vega 8 / 8GB RAM), meski scanner worker paralel (2).
let llmChain = Promise.resolve();
const llmSerialize = (fn) => {
  const p = llmChain.then(fn, fn);
  llmChain = p.then(
    () => {},
    () => {},
  );
  return p;
};

class AuditPhase extends BasePhase {
  async run(options = {}) {
    const targetPath = options.targetPath || this.engine.rootPath;
    const mode = options.mode || "learning";
    const allowSensitive = options.allowSensitive || false;
    const readOnly = Boolean(options.readOnly);
    const effectiveAuditPath = readOnly
      ? resolveIsolatedOutputDir({
          targetPath,
          outputDir: options.outputDir,
          readOnly: true,
        })
      : this.engine.auditPath;

    this.log(
      `🔍 Phase 1: Audit Initiation [Mode: ${mode}${readOnly ? ", READ-ONLY" : ""}]...`,
      "info",
    );
    const auditID = `AUDIT-${Date.now()}`;
    const consolidatedFindings = [];

    // Core Structure Scan (Orchestration & Memory Paths)
    const pathMapping = [
      { name: "knowledge", path: this.engine.knowledgePath },
      { name: "records", path: this.engine.recordsPath },
      { name: "planning", path: this.engine.planningPath },
      { name: "summary", path: this.engine.summaryPath },
    ];

    for (const item of pathMapping) {
      if (item.path && !(await fs.pathExists(item.path))) {
        consolidatedFindings.push({
          severity: "WARNING",
          message: `Nexus standard folder [${item.name}/] is missing or path is invalid.`,
          file: "root",
        });
      }
    }

    const files = await fs.readdir(targetPath);
    if (!files.includes("README.md"))
      consolidatedFindings.push({
        severity: "CRITICAL",
        message: "README.md missing",
        file: "root",
      });
    if (allowSensitive && files.includes(".env"))
      consolidatedFindings.push({
        severity: "SECURITY",
        message: ".env detected",
        file: ".env",
      });
    if (!files.some((f) => f.toLowerCase().includes("license")))
      consolidatedFindings.push({
        severity: "WARNING",
        message: "LICENSE file missing (Standard compliance)",
        file: "root",
      });

    await fs.ensureDir(effectiveAuditPath);
    const prevOrchLogger = this.engine.orchestrator?.logger;
    if (readOnly && this.engine.orchestrator) {
      const Logger = require("../Logger");
      this.engine.orchestrator.logger = new Logger(effectiveAuditPath);
    }
    try {

    if (mode === "learning") {
      // Specialis = Kru Scanner. Satu sumber kebenaran: scanners/manifest.json
      // (dijaga sinkron oleh Machinist.reforgeThemed() & pruneOrphanScanners()).
      // Dulu memakai readdir folder + fallback 6 agen hardcoded — kini dipangkas
      // agar runtime (AuditPhase), allowlist (SandboxExecutor) & UI (Office) melihat
      // daftar scanner yang SAMA. focus diturunkan dari id, sama seperti Office.
      const scannerDir = path.join(__dirname, "..", "..", "tools", "scanners");
      const capWord = (w) => w.charAt(0).toUpperCase() + w.slice(1);
      let specialists = [];
      let manifestEntries = [];
      try {
        const man = await fs.readJson(path.join(scannerDir, "manifest.json"));
        const entries = Array.isArray(man.scanners) ? man.scanners : [];
        manifestEntries = entries;
        for (const s of entries) {
          const id = String(
            s.name || (s.entrypoint || "").replace(/\.js$/, ""),
          ).trim();
          if (!id) continue;
          specialists.push({
            id,
            focus: id.split("-").map(capWord).join(" ") + " Verification",
          });
        }
      } catch (e) {
        this.log(
          `⚠️ [AuditPhase] Scanner manifest tidak terbaca (${e.message}) — lanjut ke guard deterministik.`,
          "warning",
        );
      }
      if (specialists.length === 0) {
        this.log(
          "ℹ️ [AuditPhase] Tidak ada scanner di manifest — audit hanya menjalankan guard deterministik (SchemaValidator/QueryOptimizer/A11y).",
          "warning",
        );
      }

      // 6️⃣ NEXUS_EXCLUDE_SPECIALISTS — skip non-essential specialists for sandbox speed
      const rawExclude = (process.env.NEXUS_EXCLUDE_SPECIALISTS || "").trim();
      if (rawExclude) {
        const excludeSet = new Set(
          rawExclude
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        );
        const before = specialists.length;
        specialists = specialists.filter(
          (s) => !excludeSet.has(s.id.toLowerCase()),
        );
        if (specialists.length !== before) {
          this.log(
            `⏭️ [AuditPhase] Skipping ${before - specialists.length} scanner(s) via NEXUS_EXCLUDE_SPECIALISTS: ${[...excludeSet].join(", ")}`,
            "warning",
          );
        }
        if (specialists.length === 0) {
          this.log(
            "⚠️ All scanners excluded — audit will run only deterministic machine guards.",
            "warning",
          );
        }
      }

      this.log("🛡️ Activating Orchestrated Parallel Scanners...", "info");

      // FIX #14 — Batasi concurrency ke 2 agar tidak OOM pada 8GB RAM
      const ParallelRunner = require("../ParallelRunner");

      const auditResults = await ParallelRunner.run(
        specialists,
        async (spec) => {
          try {
            const scannerPath = path.join(
              __dirname,
              "..",
              "..",
              "tools",
              "scanners",
              `${spec.id}.js`,
            );
            let specFindings = [];

            const scanStart = Date.now();
            if (await fs.pathExists(scannerPath)) {
              specFindings = await this.engine.orchestrator.executeTask(
                spec.id,
                scannerPath,
                targetPath,
              );
              this.log(
                `   🔍 [${spec.id}] Deep Scan: ${specFindings.length} findings found.`,
                "success",
              );
            }
            const scanDuration = Date.now() - scanStart;
            this.engine.metrics[spec.id] = {
              duration_ms: scanDuration,
              findings: specFindings.length,
            };
            if (!readOnly) {
              await this.engine.logger.log(
                "orchestration",
                "INFO",
                "Orchestrator",
                auditID,
                "SCANNER_EXECUTED",
                `Completed ${spec.id} in ${scanDuration}ms`,
                scanDuration,
                {},
                this.engine.currentCorrelationId,
              );
            }

            if (specFindings.length === 0) {
              specFindings.push({
                severity: "INFO",
                message: `Scan completed by orchestrator for ${spec.focus}.`,
                file: "project",
              });
            }

            const specReport = new AuditReport(
              `${auditID}-${spec.id.toUpperCase()}`,
              targetPath,
              specFindings,
              { mode, task: spec.id },
            );
            await fs.writeJson(
              path.join(
                effectiveAuditPath,
                `report_${spec.id}_${auditID}.json`,
              ),
              specReport.toJSON(),
              { spaces: 2 },
            );

            const mdSpec = this.generateMarkdownReport(
              spec,
              auditID,
              specFindings,
            );
            await fs.writeFile(
              path.join(
                effectiveAuditPath,
                `report_${spec.id}_${auditID}.md`,
              ),
              mdSpec,
              "utf8",
            );

            return specFindings.map((f) => ({
              ...f,
              source: f.source || "regex",
              advisory: Boolean(f.advisory),
              message: `[${spec.id}] ${f.message}`,
            }));
          } catch (e) {
            this.log(`⚠️ Scanner ${spec.id} skipped: ${e.message}`, "error");
            return [];
          }
        },
        2, // FIX #14 — concurrency limit: maksimal 2 scanner paralel (RAM 8GB)
      );

      auditResults.forEach((result) => {
        if (result && Array.isArray(result)) {
          consolidatedFindings.push(...result);
        }
      });

      // 🤖 TAHAP ENHANCEMENT LLM (guard-as-rule → LLM → gerbang guard → cache
      // berkelompok). Opt-in ganda: NEXUS_SCANNER_LLM=1 DAN llm:true di manifest.
      // Tanpa keduanya, hasil audit IDENTIK dengan sebelumnya (regresi nol).
      if (process.env.NEXUS_SCANNER_LLM === "1") {
        consolidatedFindings.push(
          ...(await this.runScannerLLMEnhancement(
            specialists,
            manifestEntries,
            scannerDir,
            targetPath,
            auditID,
            { readOnly, outputDir: effectiveAuditPath },
          )),
        );
      }
    }

    // Autonomous Machine Audit
    this.log("🤖 Activating Autonomous Machine Audit...", "warning");

    const withTimeout = (promise, ms) =>
      Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve([]), ms)), // default empty finding on timeout
      ]);

    const schemaFindings = await withTimeout(
      this.engine.schemaValidator.validateModels(),
      30000,
    );
    if (schemaFindings.length > 0) {
      consolidatedFindings.push(
        ...schemaFindings.map((f) => ({
          ...f,
          source: "guard",
          advisory: false,
          message: `[SchemaValidator] ${f.message}`,
        })),
      );
    }

    const queryFindings = await withTimeout(
      this.engine.queryOptimizer.scanMigrations(),
      30000,
    );
    if (queryFindings.length > 0) {
      consolidatedFindings.push(
        ...queryFindings.map((f) => ({
          ...f,
          source: "guard",
          advisory: false,
          message: `[QueryOptimizer] ${f.message}`,
        })),
      );
    }

    const viewFiles = await CoreUtils.globRecursive(
      this.engine.rootPath,
      "resources/views/**/*.blade.php",
    );
    for (const file of viewFiles.slice(0, 5)) {
      const a11yFindings = await withTimeout(
        this.engine.a11yScanner.scan(path.relative(this.engine.rootPath, file)),
        15000,
      );
      if (a11yFindings.length > 0) {
        consolidatedFindings.push(
          ...a11yFindings.map((f) => ({
            ...f,
            source: "guard",
            advisory: false,
            message: `[A11yScanner] ${f.message}`,
          })),
        );
      }
    }

    const previousReports = await loadPreviousAuditReports(effectiveAuditPath);
    const reconciled = reconcileAuditHistory(
      previousReports,
      consolidatedFindings,
    );
    const reproducibility = buildReproducibilityMetadata({
      targetPath,
      mode,
      readOnly,
      outputDir: effectiveAuditPath,
    });

    const report = new AuditReport(auditID, targetPath, reconciled.findings, {
      mode,
      allowSensitive,
      readOnly,
      outputDir: effectiveAuditPath,
      tracking: reconciled.counts,
      reproducibility,
    });
    report.readOnly = readOnly;
    report.outputDir = effectiveAuditPath;
    report.resolvedFindings = reconciled.resolvedFindings;
    this.engine.currentAudit = report;

    const baseName = `audit_SUMMARY_${auditID}`;
    const reportJson = {
      ...report.toJSON(),
      resolvedFindings: reconciled.resolvedFindings,
    };
    await fs.writeJson(
      path.join(effectiveAuditPath, `${baseName}.json`),
      reportJson,
      { spaces: 2 },
    );

    const deterministicList = reconciled.findings.filter((f) => !f.advisory);
    const advisoryList = reconciled.findings.filter((f) => f.advisory);
    const mdContent = `
# Audit Summary: ${auditID}
**Mode**: ${mode}${readOnly ? " (read-only)" : ""}
**Timestamp**: ${NexusClock.getLocalTimestamp()}
**Tracking**: new=${reconciled.counts.new} · recurring=${reconciled.counts.recurring} · resolved=${reconciled.counts.resolved} · reopened=${reconciled.counts.reopened}
**Reproduce**: \`${reproducibility.reproduceCommand}\`

## 🛡️ Deterministic Findings (${deterministicList.length})
${deterministicList.length ? deterministicList.map((f) => `- ${formatFindingStandard(f)}`).join("\n") : "_Tidak ada temuan deterministik._"}

## 💡 LLM Advisory Findings (${advisoryList.length})
${advisoryList.length ? advisoryList.map((f) => `- ${formatFindingStandard(f)}`).join("\n") : "_Tidak ada saran LLM._"}

## ✅ Resolved Since Last Audit (${reconciled.resolvedFindings.length})
${reconciled.resolvedFindings.length ? reconciled.resolvedFindings.map((f) => `- ${formatFindingStandard(f)}`).join("\n") : "_Tidak ada._"}

---
*Generated by Nexus Autonomous Governance Engine*
`;
    await fs.writeFile(
      path.join(effectiveAuditPath, `${baseName}.md`),
      mdContent,
      "utf8",
    );

    this.log(`✅ Audit Complete: ${auditID}.`, "success");
    return report;
    } finally {
      if (readOnly && this.engine.orchestrator && prevOrchLogger) {
        this.engine.orchestrator.logger = prevOrchLogger;
      }
    }
  }

  /**
   * 🤖 Tahap enhancement LLM untuk scanner yang opt-in (`llm: true` di manifest).
   * Serial via llmSerialize; temuan hasil gerbang rulebook ditambahkan ke
   * consolidated findings (prefix `[scannerId-llm]`) + mengalir ke ledger gap
   * bucket lewat formula ledgerBucket yang SUDAH ada (tidak mengubah formula).
   * @returns {Promise<object[]>} findings tambahan untuk konsolidasi
   */
  async runScannerLLMEnhancement(
    specialists,
    manifestEntries,
    scannerDir,
    targetPath,
    auditID,
    opts = {},
  ) {
    const readOnly = Boolean(opts.readOnly);
    const ledgerRoot = readOnly && opts.outputDir ? opts.outputDir : this.engine.rootPath;
    const ScannerLLMRunner = require("./ScannerLLMRunner");
    const ledger = require("../../tools/lib/ledgerBucket");
    const llmMap = new Map(
      (manifestEntries || [])
        .filter((s) => s && s.llm === true)
        .map((s) => [String(s.name), s]),
    );
    const runner = new ScannerLLMRunner(this.engine);
    const extra = [];
    let anyRun = false;

    for (const spec of specialists) {
      const entry = llmMap.get(spec.id);
      if (!entry) continue;
      const scannerPath = path.join(scannerDir, `${spec.id}.js`);
      if (!(await fs.pathExists(scannerPath))) continue;

      let rbId = "";
      try {
        const mod = require(scannerPath);
        rbId =
          typeof mod.getRulebookId === "function" ? mod.getRulebookId() : "";
      } catch (e) {
        this.log(
          `⚠️ [LLM:${spec.id}] modul scanner tidak ter-load (${e.message}) — skip.`,
          "warning",
        );
        continue;
      }
      if (!rbId) continue;

      // Kumpulkan target dengan pola SAMA seperti scanner regex (satu sumber
      // kebenaran globs) supaya cache key mencerminkan bacaan yang dinilai.
      const rels = fg.sync(entry.llm_glob || "**/*.{html,htm,blade.php}", {
        cwd: String(targetPath).replace(/\\/g, "/"),
        ignore: [
          "node_modules/**",
          "vendor/**",
          "tests/sandboxes/**",
          "tests/*-training/**",
          ".git/**",
          "**/*.min.js",
          "**/*.min.css",
        ],
        onlyFiles: true,
      });
      const contents = new Map();
      const cap =
        parseInt(process.env.NEXUS_LLM_MAX_FILES, 10) ||
        entry.llm_max_files ||
        25;
      for (const r of rels.slice(0, cap)) {
        try {
          contents.set(r, await fs.readFile(path.join(targetPath, r), "utf8"));
        } catch (_) {
          /* file unreadable → lewat, sama seperti scanner */
        }
      }
      if (!contents.size) continue;

      anyRun = true;
      const res = await llmSerialize(() =>
        runner.enhance(spec.id, rbId, contents, { baseFindings: [] }),
      );

      // Metrics + telemetri (tab Guard di Office membacanya).
      this.engine.metrics[spec.id] = {
        ...(this.engine.metrics[spec.id] || {}),
        llm: res.stats,
      };
      try {
        const { GuardRunner } = require("../guards");
        new GuardRunner({
          getProject: () =>
            path.basename(String(targetPath).replace(/[\\/]+$/, "")),
        }).record("SCANNER_LLM", `llm-enhance/${spec.id}`, {
          fired: res.stats.generated + res.stats.rejected > 0,
          notes: [
            `hits=${res.stats.hits} generated=${res.stats.generated} rejected=${res.stats.rejected}` +
              (res.stats.model ? ` model=${res.stats.model}` : ""),
          ],
        });
      } catch (_) {
        /* telemetri best-effort */
      }

      // Arus ke ledger gap bucket via formula yang sudah ada (pola seo-analyzer).
      if (res.findings.length && entry.llm_ledger_dir) {
        try {
          const byKind = new Map();
          for (const f of res.findings) {
            if (!byKind.has(f.kind)) byKind.set(f.kind, []);
            byKind.get(f.kind).push(f);
          }
          const gaps = [...byKind.entries()].map(([kind, list]) => ({
            kind,
            severity: list[0].severity,
            files: list.map((f) => f.file),
            reason: list[0].rationale,
            suggestion: list[0].recommendation,
            evidence: `LLM rulebook ${rbId} · audit ${auditID}`,
          }));
          const project = path.basename(
            String(targetPath).replace(/[\\/]+$/, ""),
          );
          const at = new Date().toISOString();
          await ledger.reconcileLedger({
            root: ledgerRoot,
            dirRel: entry.llm_ledger_dir,
            project,
            gaps,
            at,
          });
          await ledger.renderLedgerView({
            root: ledgerRoot,
            dirRel: entry.llm_ledger_dir,
            title: entry.llm_ledger_title || `${spec.id} Gap Ledger`,
            notes:
              "Checktype (termasuk temuan LLM yang lolos gerbang rulebook) yang masih terbuka, digrup lintas project.",
          });
        } catch (_) {
          /* ledger tidak pernah memutus audit */
        }
      }

      for (const f of res.findings) {
        extra.push({
          kind: f.kind,
          severity: f.severity,
          message: `[${spec.id}-llm] ${f.message}`,
          file: f.file,
          line: f.line || null,
          rationale: f.rationale,
          recommendation: f.recommendation,
          source: "llm",
          advisory: true,
        });
      }
    }

    if (anyRun) await runner.dispose(); // bebaskan VRAM antar batch (pola sandbox).
    return extra;
  }

  generateMarkdownReport(spec, auditID, specFindings) {
    return `
# 🛡️ Orchestration Scan: ${spec.id.toUpperCase()}
**Focus**: ${spec.focus}
**Task ID**: ${spec.id}

---

## 🔍 Findings & Recommendations
${specFindings
  .map(
    (f) => `
### [${f.severity}] ${f.message}
- **Apa**: ${f.message}
- **Di mana**: \`${f.file}\`
- **Mengapa**: ${f.rationale || "N/A"}
- **Bagaimana**: ${f.recommendation || "N/A"}
`,
  )
  .join("\n")}

---
*Generated by Nexus Orchestrator*
`;
  }
}

module.exports = AuditPhase;
