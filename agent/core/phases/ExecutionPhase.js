const fs = require("fs-extra");
const path = require("path");
const { spawn } = require("child_process");
const NexusClock = require("../NexusClock");
const BasePhase = require("./BasePhase");
const NexusError = require("../NexusError");
const CoreUtils = require("./CoreUtils");
const livewireGuards = require("../guards/livewire");
const viewGuards = require("../guards/views");
// FIX#42b — roster VIEW_PIPELINE TERGABUNG (statis + guard `generated/*` hasil
// harness adopt). Lewat indeks guard, supaya guard hasil adopsi view BENAR-BENAR
// dijalankan di pre-heal, bukan hanya hidup di manifest (bukan kosmetik).
const Guards = require("../guards");
const guardRegistry = require("../guards/registry");

class ExecutionPhase extends BasePhase {
  async run(plan) {
    const activePlan = plan || this.engine.currentPlan;
    if (!activePlan) {
      throw new NexusError(
        "EXECUTION",
        "Pipeline Violation: Execution requires an approved Plan.",
      );
    }

    this.log(`🚀 Phase 3: Executing Plan ${activePlan.id}...`, "info");

    for (const task of activePlan.tasks) {
      this.log(`🛠 Executing: ${task.description}`, "warning");

      if (task.action) {
        try {
          // TDD Enforcement
          if (
            task.action.type === "FILE_REPLACE" ||
            task.action.type === "FILE_APPEND"
          ) {
            const validation = await this.engine.tddValidator.validate(
              task.action.target,
            );
            if (!validation.allowed) {
              this.log(`   🛑 TDD Block: ${validation.reason}`, "error");
              this.log(
                `   🏗️ [Phase 4] Autonomous Intelligence: Generating test scaffold...`,
                "info",
              );
              const scaffold = await this.engine.tddScaffolder.generate(
                task.action.target,
              );
              if (scaffold.success) {
                this.log(
                  `   ✅ Scaffold created at ${scaffold.path}. Proceeding with action.`,
                  "success",
                );
              } else {
                this.log(
                  `   ⚠️ Scaffolding skipped: ${scaffold.reason}`,
                  "warning",
                );
              }
            } else {
              this.log(`   🛡️ TDD Verified: ${validation.reason}`, "success");
            }
          }

          // Asset Optimization
          if (task.action.type === "ASSET_OPTIMIZE") {
            await this.engine.assetEngine.process(task.action);
            this.log(`   🖼️ Asset optimized via AssetEngine`, "success");
          } else {
            const success = await this.engine.modifier.apply(task.action);
            if (success) {
              this.log(
                `   ✅ Physical modification applied: ${task.action.type} on ${task.action.target}`,
                "success",
              );

              if (task.action.type === "RESOLVE_OPTIONS") {
                await this.updateRecapStatus(
                  `Resolved Multi-Option collision in ${task.action.target}`,
                );
              }
            }
          }
        } catch (e) {
          this.log(`   ❌ Execution Error: ${e.message}`, "error");
          task.status = "failed";
          continue;
        }
      }

      // Legacy Support
      if (task.description.startsWith("UPDATE_BACKLOG:")) {
        const backlogPath = path.join(
          this.engine.knowledgePath,
          "ENGINE_DEBT_BACKLOG.md",
        );
        if (await fs.pathExists(backlogPath)) {
          let content = await fs.readFile(backlogPath, "utf8");
          content += `\n- [x] Resolved via ${activePlan.id}: ${task.description.split(":")[1]}`;
          await fs.writeFile(backlogPath, content);
          this.log(
            `   ✅ Physical modification applied to ENGINE_DEBT_BACKLOG.md`,
            "success",
          );
        }
      }

      task.status = "done";
    }

    this.log("✅ Execution phase completed.", "success");
  }

  async verify(plan) {
    this.log("🔍 Phase 5: Verification Phase...", "info");
    const activePlan = plan || this.engine.currentPlan;
    const results = [];

    for (const task of activePlan.tasks) {
      if (task.status === "done" && task.action) {
        const verification = await this.engine.validator.verifyAction(
          task.action,
        );
        results.push({ id: task.id, ...verification });
        if (!verification.success) {
          this.log(
            `   ❌ Verification Failed for Task ${task.id}: ${verification.message}`,
            "error",
          );
          task.status = "failed_verification";
        } else {
          this.log(
            `   ✅ Verification Success for Task ${task.id}: ${verification.message}`,
            "success",
          );
        }
      } else {
        results.push({
          id: task.id,
          success: task.status === "done",
          message: "Non-physical task.",
        });
      }
    }

    this.log(
      `✅ Verification complete: ${results.filter((r) => r.success).length}/${results.length} tasks verified.`,
      "success",
    );
    return results;
  }

  async cleanCodeAndVerify(projectPath = this.engine.rootPath) {
    this.log(`扫 Phase 5.5: Clean Code & Stability Verification...`, "info");

    this.log(
      `   📂 Identifying legacy template clutter (UrlShortener remnants)...`,
      "warning",
    );
    const blueprintPath = path.join(projectPath, "NEXUS_BLUEPRINT.json");
    let allowedComponents = [];
    let allowedModels = [];
    if (await fs.pathExists(blueprintPath)) {
      const blueprint = await fs.readJson(blueprintPath);
      allowedComponents = (blueprint.livewire_components || []).map((c) =>
        this.toKebabCase(c),
      );
      allowedModels = (blueprint.models || []).map((m) => m.toLowerCase());
    }

    // FIX #22+30 — Legacy patterns: dynamic from blueprint + project-domain-aware guard
    // Prevents false-positive deletion of valid routes/files for projects
    // whose domain matches legacy template patterns (e.g. url-shortener-app)
    let legacyPatterns = [];
    if (await fs.pathExists(blueprintPath)) {
      const bp = await fs.readJson(blueprintPath).catch(() => ({}));
      legacyPatterns = bp.legacy_patterns || [];
    }

    if (legacyPatterns.length === 0) {
      legacyPatterns = [
        "UrlShortener",
        "UrlMapping",
        "ShortenUrl",
        "UrlController",
        "Url.php",
        "create_urls_table",
      ];
    }

    // FIX #30 — Project-domain-aware guard: if the project's own name/domain
    // overlaps with legacy patterns, remove those patterns to avoid
    // deleting the project's own legitimate code.
    const projectSlug = path.basename(projectPath).toLowerCase();
    const projectWords = projectSlug.split(/[-_]/).filter((w) => w.length > 2);
    legacyPatterns = legacyPatterns.filter((pattern) => {
      const patternLower = pattern.toLowerCase();
      // If any significant word from the project name appears in the legacy pattern,
      // this pattern likely targets the project's own domain — skip it
      const isOwnDomain = projectWords.some(
        (word) =>
          patternLower.includes(word) ||
          word.includes(patternLower.replace(".php", "")),
      );
      if (isOwnDomain) {
        this.log(
          `      ⏭️  Legacy pattern '${pattern}' matches project domain '${projectSlug}' — skipping to protect valid code.`,
          "info",
        );
      }
      return !isOwnDomain;
    });

    const files = await CoreUtils.globRecursive(projectPath, "**/*");
    let deletedCount = 0;

    for (const file of files) {
      const fileName = path.basename(file);
      let isLegacyFile = legacyPatterns.some((p) => file.includes(p));

      // Protect allowed models, components, and migrations from being treated as legacy template clutter
      if (isLegacyFile) {
        const lowerFileName = fileName.toLowerCase();
        const isAllowedModel = allowedModels.some((m) =>
          lowerFileName.startsWith(m),
        );
        const isAllowedComponent = allowedComponents.some((c) =>
          lowerFileName.includes(c),
        );
        const isMigrationForAllowedModel = allowedModels.some(
          (m) =>
            lowerFileName.includes(`create_${m}s_table`) ||
            lowerFileName.includes(`create_${m}_table`),
        );
        if (
          isAllowedModel ||
          isAllowedComponent ||
          isMigrationForAllowedModel
        ) {
          isLegacyFile = false;
        }
      }

      // Special check for Livewire views: if it's not in the blueprint, it's unused
      let isUnusedLivewire = false;
      let isUnusedModel = false;
      let isUnusedMigration = false;

      if (
        file.includes("resources/views/livewire") &&
        file.endsWith(".blade.php")
      ) {
        const componentName = fileName.replace(".blade.php", "");
        if (!allowedComponents.includes(componentName)) isUnusedLivewire = true;
      }
      if (file.includes("app/Livewire") && file.endsWith(".php")) {
        const componentName = this.toKebabCase(fileName.replace(".php", ""));
        if (!allowedComponents.includes(componentName)) isUnusedLivewire = true;
      }
      if (
        file.includes("app/Models") &&
        file.endsWith(".php") &&
        fileName !== "User.php"
      ) {
        const modelName = fileName.replace(".php", "").toLowerCase();
        if (!allowedModels.includes(modelName)) isUnusedModel = true;
      }
      if (
        file.includes("database/migrations") &&
        file.endsWith(".php") &&
        !file.includes("0001_01_01")
      ) {
        // BUG-09 FIX: Removed aggressive date filtering that deletes valid older migrations
      }

      if (
        (isLegacyFile ||
          isUnusedLivewire ||
          isUnusedModel ||
          isUnusedMigration) &&
        !file.includes("node_modules") &&
        !file.includes("vendor") &&
        !file.includes(".git") &&
        !file.includes(".agents")
      ) {
        if (await fs.pathExists(file)) {
          await fs.remove(file);
          this.log(
            `      🗑️ Deleted legacy/unused file: ${path.relative(projectPath, file)}`,
            "error",
          );
          deletedCount++;
        }
      }
    }

    // Clean up routes/web.php from legacy references
    const webRoutesPath = path.join(projectPath, "routes", "web.php");
    if (await fs.pathExists(webRoutesPath)) {
      const webRoutesContent = await fs.readFile(webRoutesPath, "utf8");
      const newWebRoutes = webRoutesContent
        .split("\n")
        .filter((line) => {
          return !legacyPatterns.some((p) => line.includes(p));
        })
        .join("\n");
      if (webRoutesContent !== newWebRoutes) {
        await fs.writeFile(webRoutesPath, newWebRoutes);
        this.log(
          `      🗑️ Removed legacy routes from routes/web.php`,
          "warning",
        );
      }
    }

    // Clean up routes/api.php from legacy references
    const apiRoutesPath = path.join(projectPath, "routes", "api.php");
    if (await fs.pathExists(apiRoutesPath)) {
      const apiRoutesContent = await fs.readFile(apiRoutesPath, "utf8");
      const newApiRoutes = apiRoutesContent
        .split("\n")
        .filter((line) => {
          return !legacyPatterns.some((p) => line.includes(p));
        })
        .join("\n");
      if (apiRoutesContent !== newApiRoutes) {
        await fs.writeFile(apiRoutesPath, newApiRoutes);
        this.log(
          `      🗑️ Removed legacy routes from routes/api.php`,
          "warning",
        );
      }
    }

    // FIX #30 — Post-cleanup route validation:
    // If cleanup wiped all routes but blueprint has routes defined, regenerate them.
    if (await fs.pathExists(blueprintPath)) {
      const postCleanBp = await fs.readJson(blueprintPath).catch(() => ({}));
      const bpRoutes = postCleanBp.routes || [];
      if (bpRoutes.length > 0 && (await fs.pathExists(webRoutesPath))) {
        const postCleanContent = await fs.readFile(webRoutesPath, "utf8");
        const hasRealRoutes =
          (postCleanContent.match(/Route::/g) || []).length > 1; // more than just the default '/'
        if (!hasRealRoutes) {
          this.log(
            `      ⚠️ Route cleanup wiped all web routes. Regenerating from blueprint (${bpRoutes.length} routes)...`,
            "warning",
          );
          try {
            await this.engine.implementationPhase.generateRoutes(
              bpRoutes,
              postCleanBp,
            );
            this.log(
              `      ✅ Routes successfully regenerated from blueprint.`,
              "success",
            );
          } catch (routeErr) {
            this.log(
              `      ❌ Route regeneration failed: ${routeErr.message}. Writing safe fallback.`,
              "error",
            );
            const fallbackRoutes =
              this.engine.implementationPhase._safeFallbackRoutes(
                bpRoutes,
                postCleanBp,
              );
            await fs.writeFile(webRoutesPath, fallbackRoutes);
          }
        }
      }
    }

    await this.autoWireFrontend(projectPath);

    // ── FIX #30a — pre-heal di MAIN PATH, bukan hanya jalur gagal ──
    // _deterministicPreHeal sebelumnya HANYA dipanggil selfHeal() (cabang gagal).
    // Regen #14 bukti: fast-track (smoke+log bersih) lolos → pre-heal tak pernah
    // jalan → view pipeline (FIX#18-25), netralisir phantom (FIX#29b), gate test
    // (FIX#13/17) dan kelengkapan route (FIX#31) ter-SKIP pada build hijau —
    // defect user (toggle mati, Save/New/View/Delete mati, home=about) lolos ke
    // artifact final. Guard deterministik itu idempoten + murah (regex per file),
    // jadi aman dijalankan selalu; selfHeal tetap boleh memanggil ulang.
    try {
      const preFixes = await this._deterministicPreHeal(projectPath);
      this.log(
        `   🛡️ Deterministic pre-heal (always-on): ${preFixes} fix(es) applied on final artifacts.`,
        "info",
      );
    } catch (e) {
      this.log(
        `   ⚠️ Pre-heal main-path skipped: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
    }

    // ── FIX #33c — rebuild Vite assets if pre-heal just edited app.css ──
    // (must run after _deterministicPreHeal so @custom-variant dark is on disk,
    // and before migrate/serve so the served bundle is class-based-dark aware)
    await this._forceViteRebuildIfStale(projectPath);

    // ── FIX #35 — buang public/hot sisa dev-server stability loop ──
    // Stabilitas loop menyalakan `npm run dev` (Vite menulis public/hot). Bila
    // iteration timeout, taskkill hanya mematikan pembungkus npm — vite child
    // tetap hidup lalu mati belakangan, meninggalkan hot file menunjuk port mati.
    // Blade `@vite()` memilih hot file di atas manifest → halaman final menarik
    // CSS/JS dari dev-server yang sudah mati (gaya hilang) walau build hijau.
    // Single-engine Vite: manifest build adalah sumber gaya final → hot file
    // stale wajib dibuang. Fail-soft.
    await this._stripStaleViteHotFile(projectPath);

    this.log(
      `   ✅ Cleanup & Wiring complete: ${deletedCount} files removed.`,
      "success",
    );

    // Run migrate:fresh to avoid table-already-exists collisions between
    // template migrations and generated migrations targeting the same table names.
    const { execSync } = require("child_process");
    const dbPath = path.join(projectPath, "database", "database.sqlite");
    // 🧾 R3: kegagalan migrate final dulu hanya jadi `warning` lalu dilupakan;
    // flag ini membawa FAKTA ke agregasi bukti (EvaluationGate) & context TypeSafe.
    let migrateOk = false;
    let migrateErr = ""; // FIX#42 — pesan mentah utk rekam escape

    try {
      // Absolute Hard Reset for Sandbox SQLite to prevent "table already exists" errors
      if (await fs.pathExists(dbPath)) {
        await fs.remove(dbPath);
      }
      await fs.ensureFile(dbPath);

      execSync("php artisan migrate:fresh --force --seed", {
        cwd: projectPath,
        stdio: "ignore",
      });
      migrateOk = true;
      this.log(`   🗄️ Database migrated (fresh) successfully.`, "success");
    } catch (e) {
      this.log(
        `   ⚠️ migrate:fresh failed (Collision detected). Attempting Nuclear DB Reset...`,
        "warning",
      );
      try {
        // Hardening: Physically remove the SQLite file to break locks/collisions
        if (await fs.pathExists(dbPath)) {
          await fs.remove(dbPath);
        }
        await fs.ensureFile(dbPath);

        // Re-attempt migration after physical reset
        execSync("php artisan migrate:fresh --force --seed", {
          cwd: projectPath,
          stdio: "ignore",
        });
        migrateOk = true;

        this.log(
          `   🗄️ Database Nuclear Reset & Migration successful.`,
          "success",
        );
      } catch (e2) {
        migrateOk = false;
        migrateErr = String(e2 && e2.message ? e2.message : e2);
        this.log(`   ⚠️ Migration failed: ${e2.message}`, "warning");
      }
    }

    let hasSmokePassed = false;
    let routeErr = ""; // FIX#42 — pesan mentah route:list utk rekam escape
    this.log(`   🕵️‍♂️ Running Artisan Smoke Test (route:list)...`, "info");
    try {
      execSync("php artisan route:list", { cwd: projectPath, stdio: "ignore" });
      this.log(`      ✅ Smoke test passed.`, "success");
      hasSmokePassed = true;
    } catch (e) {
      routeErr = String(e && e.message ? e.message : e);
      this.log(`      ⚠️ Smoke test failed: ${e.message}`, "error");
    }

    // Fast-track validation: if smoke passed and no recent errors in laravel.log, skip serve loop
    let isLogClean = true;
    let logErrText = ""; // FIX#42 — ekor log mentah (tak di-lowercase) utk rekam escape
    const logPath = path.join(projectPath, "storage", "logs", "laravel.log");
    if (await fs.pathExists(logPath)) {
      try {
        const logs = await fs.readFile(logPath, "utf8");
        const lastPart = logs.slice(-2000).toLowerCase();
        if (
          lastPart.includes("exception") ||
          lastPart.includes("error") ||
          lastPart.includes("fatal")
        ) {
          isLogClean = false;
          logErrText = logs.slice(-4000);
        }
      } catch (_) {}
    }

    // 🔄 TDD & Self-Correction Feedback Loop
    // R3: bukti test kini DIKEMBALIKAN (dulu hasil dibuang diam-diam) supaya
    // gerbang agregat bisa melihat test merah — tanpa flag, return ini diabaikan.
    const tddEvidence = await this.runTDDFeedbackLoop(projectPath);

    // TypeSafe Migration & App Readiness Gate (closes false-positive "FULL TALL APP READY")
    if (
      this.engine.typeSafeValidator &&
      this.engine.typeSafeValidator.enabled
    ) {
      this.log(
        `   🛡️ TypeSafeValidator: Evaluating migration & application stability output...`,
        "info",
      );
      try {
        // R3 koreksi fakta: dulu "SUCCESS" hardcoded meski migrate final gagal.
        const logContext = `Artisan Smoke Test: ${hasSmokePassed ? "PASSED" : "FAILED"}\nDatabase Fresh Migration: ${migrateOk ? "SUCCESS" : "FAILED"}\nLog Status: ${isLogClean ? "CLEAN" : "ERRORS_DETECTED"}`;
        const tvResult =
          await this.engine.typeSafeValidator.validateMigrationOutput(
            logContext,
          );
        if (!tvResult.skipped) {
          if (!tvResult.ok) {
            this.log(
              `   ⚠️ TypeSafeValidator flagged application as not fully ready (migrationFailedP=${tvResult.migrationFailedP?.toFixed(2)}, appReadyP=${tvResult.appReadyP?.toFixed(2)}). Enforcing stability loop.`,
              "warning",
            );
            isLogClean = false;
          } else {
            this.log(
              `   ✅ TypeSafeValidator: Migration & app readiness verified.`,
              "success",
            );
          }
        }
      } catch (tvErr) {
        this.log(
          `   ⚠️ TypeSafeValidator check skipped: ${tvErr.message}`,
          "warning",
        );
      }
    }

    // 🧾 R3 EVALUATIONGATE (opt-in NEXUS_REASONING=1): agregasi bukti yang sudah
    // ada (migrate/smoke/log/TDD) jadi satu kontrak EvaluationResult — bukan
    // verifikasi baru. Fast-track lama BUTA test merah: hasil TDD tak pernah dibaca.
    // Flag OFF → nol require berat, nol perubahan perilaku (byte-identik).
    const r3RC = require("../reasoning/ReasoningContract");
    let r3Gate = null;
    if (r3RC.isEnabled()) {
      const EG = require("../evaluation/EvaluationGate");
      try {
        r3Gate = EG.aggregateEvidence(
          {
            migrate: migrateOk,
            smoke: hasSmokePassed,
            logClean: isLogClean,
            tdd: tddEvidence,
          },
          { taskId: path.basename(projectPath) },
        );
        await r3RC.persistEnvelope(r3Gate);
        this.log(
          `   🧾 [R3] Bukti teragregasi: ${r3Gate.status} (${r3Gate.criteria
            .map((c) => `${c.name}=${c.evidence_ref.split(":")[0]}`)
            .join(", ")})`,
          r3Gate.status === "passed" ? "success" : "warning",
        );
        // 🧾 R3 SURFACING: verdict jujur disimpan di engine (bukan keputusan).
        // generateCycleSummary membacanya jadi `readiness`; TIDAK menggagalkan
        // siklus (keputusan user: catat-saja / fail-soft).
        this.engine.lastReadiness = EG.readinessFromGate(r3Gate);
        // 🧠 R4 PROMOSI: run LULUS semua bukti = perbaikan yang tercatat di
        // lesson candidate project ini bekerja → verified (dengan jejak bukti).
        // Hanya knowledge LOKAL yang disentuh — vault ikut via dedup basename.
        if (r3Gate.status === "passed") {
          const ER = require("../learning/ExperienceRecorder");
          const safeProj = path
            .basename(projectPath)
            .replace(/[^a-zA-Z0-9_-]/g, "_")
            .toUpperCase();
          const fgR4 = require("fast-glob");
          const cand = await fgR4(`**/NEXUS_LESSON_${safeProj}_*.md`, {
            cwd: this.engine.knowledgePath.replace(/\\/g, "/"),
            onlyFiles: true,
          });
          for (const rel of cand) {
            const abs = path.join(this.engine.knowledgePath, rel);
            const cont = await fs.readFile(abs, "utf8").catch(() => "");
            const promoted = ER.promoteLesson(
              cont,
              `run:${r3Gate.task_id} passed ${new Date().toISOString()}`,
            );
            if (promoted) {
              await fs.writeFile(abs, promoted, "utf8");
              this.log(
                `   ✅ [R4] Lesson terverifikasi oleh bukti run bersih: ${path.basename(rel)}`,
                "success",
              );
            }
          }
        }
      } catch (gateErr) {
        this.log(
          `   ⚠️ [R3] Gerbang evaluasi dilewati: ${gateErr.message}`,
          "warning",
        );
      }
    }
    // 🚪 FIX#42 — REKAM ESCAPE: kegagalan verifikasi yang tidak dicegah satu pun
    // guard. Inilah bahan korpus yang selama ini HILANG (pairs.jsonl hanya berisi
    // yang SUDAH diguard), sehingga harness tak pernah punya target guard BARU.
    // Fail-soft total: hanya append telemetry baru (escapes.jsonl), TIDAK pernah
    // mengubah keputusan build. Artefak dibaca dari SANDBOX (rootPath=projectPath)
    // tapi file log flywheel tetap di REPO (telemetryDir) — pelajaran `dsfix`.
    try {
      const EscapeRecorder = require("../guards/EscapeRecorder");
      if (EscapeRecorder.isEnabled()) {
        const projName = path.basename(projectPath);
        const er = new EscapeRecorder({
          rootPath: projectPath,
          telemetryDir: path.join(
            EscapeRecorder.REPO_ROOT,
            EscapeRecorder.TELEMETRY_REL,
          ),
          getProject: () => projName,
          log: (m) => this.log(m, "info"),
        });
        if (!migrateOk && migrateErr)
          er.record({
            kind: "migration",
            project: projName,
            pipeline: "verify",
            artifactText: migrateErr,
          });
        if (!hasSmokePassed && routeErr)
          er.record({
            kind: "route",
            project: projName,
            pipeline: "verify",
            artifactText: routeErr,
          });
        if (!isLogClean && logErrText)
          er.record({
            kind: "runtime",
            project: projName,
            pipeline: "verify",
            artifactText: logErrText,
          });
        if (
          tddEvidence &&
          tddEvidence.ran &&
          tddEvidence.passed === false &&
          tddEvidence.summary
        )
          er.record({
            kind: "test",
            project: projName,
            pipeline: "verify",
            artifactText: String(tddEvidence.summary),
          });
      }
    } catch {
      /* escape telemetry tidak boleh menjatuhkan verifikasi */
    }

    const r3BlocksFastTrack =
      r3Gate !== null &&
      r3Gate.status !== "passed" &&
      r3Gate.status !== "partial";

    if (hasSmokePassed && isLogClean && !r3BlocksFastTrack) {
      this.log(
        `   🎉 Fast-track Stability: Smoke test passed and log is clean. Skipping active service verification.`,
        "success",
      );
      return r3Gate;
    }

    this.log(`   🔄 Starting 1-Cycle Stability Loop (Health Check)...`, "info");
    let totalAttempts = 0;
    for (let i = 1; i <= 1; i++) {
      totalAttempts++;
      if (totalAttempts > 4) {
        throw new Error(
          `Stability check failed: exceeded 4 total attempts in stability loop for ${projectPath}.`,
        );
      }
      this.log(
        `      [Iteration ${i}/2] Testing Artisan Serve & NPM Dev...`,
        "warning",
      );

      const port = await this.getAvailablePort(8001);
      const devPort = await this.getAvailablePort(5173);
      const isWin = process.platform === "win32";
      // Hardening: Set shell to false for security; handle Windows commands as arrays
      const serveProc = spawn("php", ["artisan", "serve", `--port=${port}`], {
        cwd: projectPath,
        shell: false,
      });

      const npmCmd = isWin ? "npm.cmd" : "npm";
      const devProc = spawn(
        npmCmd,
        [
          "run",
          "dev",
          "--",
          "--port",
          devPort.toString(),
          "--strictPort",
          "--host",
          "127.0.0.1",
        ],
        {
          cwd: projectPath,
          shell: isWin,
        },
      );

      const [serveReady, devReady] = await Promise.all([
        this.waitForService(`http://127.0.0.1:${port}`, 10000),
        this.waitForService(`http://127.0.0.1:${devPort}`, 10000),
      ]);

      if (serveReady && devReady) {
        this.log(
          `      ✅ Iteration ${i} passed. Services are stable.`,
          "success",
        );
      } else {
        this.log(
          `      ❌ Iteration ${i} FAILED. Service timed out or crashed.`,
          "error",
        );
        if (isWin) {
          spawn("taskkill", ["/pid", serveProc.pid, "/f", "/t"]);
          spawn("taskkill", ["/pid", devProc.pid, "/f", "/t"]);
        } else {
          serveProc.kill();
          devProc.kill();
        }

        // Trigger Self-Healing loop
        let healed = false;
        for (let attempt = 1; attempt <= 3; attempt++) {
          healed = await this.selfHeal(projectPath, attempt);
          if (healed) {
            this.log(
              `      🚀 Self-Healing succeeded on attempt ${attempt}. Retrying stability check...`,
              "success",
            );
            i--; // Retry this iteration
            break;
          }
        }

        if (!healed) {
          throw new Error(
            `Stability check failed at iteration ${i} for ${projectPath} after 3 self-healing attempts.`,
          );
        }
      }

      if (isWin) {
        spawn("taskkill", ["/pid", serveProc.pid, "/f", "/t"]);
        spawn("taskkill", ["/pid", devProc.pid, "/f", "/t"]);
      } else {
        serveProc.kill();
        devProc.kill();
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    this.log(
      `   🎉 Stability Loop Passed: App is verified and clean.`,
      "success",
    );
    // FIX #35 (2/2): loop stabilitas barusan menyalakan `npm run dev` — Vite
    // menulis public/hot yang bertahan setelah taskkill. Artifact final wajib
    // melayani BUILT assets (manifest), bukan dev-server mati. Idempoten.
    await this._stripStaleViteHotFile(projectPath);
    return r3Gate;
  }

  /**
   * Automatically wires Livewire components from blueprint into welcome.blade.php
   */
  async autoWireFrontend(projectPath) {
    this.log(`   🔌 Auto-Wiring Frontend Components...`, "info");
    const welcomePath = path.join(
      projectPath,
      "resources/views/welcome.blade.php",
    );
    const blueprintPath = path.join(projectPath, "NEXUS_BLUEPRINT.json");

    if (
      !(await fs.pathExists(welcomePath)) ||
      !(await fs.pathExists(blueprintPath))
    )
      return;

    const blueprint = await fs.readJson(blueprintPath);
    const rawComponents = blueprint.livewire_components || [];

    // Filter out components that require mount parameters without defaults (child components)
    const components = [];
    for (const c of rawComponents) {
      // FIX #5 — blueprint menyimpan nama dalam kebab-case; file kelas asli StudlyCase.
      // Coba kedua variasi agar mount() benar-benar terbaca saat penyaringan.
      const candidates = [`${c}.php`, `${this.toStudlyCase(c)}.php`];
      let componentPath = null;
      for (const cand of candidates) {
        const p = path.join(projectPath, "app", "Livewire", cand);
        if (await fs.pathExists(p)) {
          componentPath = p;
          break;
        }
      }
      if (componentPath) {
        const phpContent = await fs.readFile(componentPath, "utf8");
        const mountMatch = phpContent.match(
          /public\s+function\s+mount\s*\(([^)]*)\)/i,
        );
        if (mountMatch) {
          const params = mountMatch[1].trim();
          if (params.length > 0 && !params.includes("=")) {
            this.log(
              `      ⚠️ Skipping root wiring for child component ${c} as it requires mount parameters.`,
              "warning",
            );
            continue;
          }
        }
      } else {
        // FIX #29 — HARD GATE: tidak ada kelas App\Livewire DAN tidak ada view
        // anonim = embed phantom → ComponentNotFoundException di HOME (regen #13).
        const anonView = path.join(
          projectPath,
          "resources",
          "views",
          "livewire",
          `${this.toKebabCase(c)}.blade.php`,
        );
        if (!(await fs.pathExists(anonView))) {
          this.log(
            `      🚫 [FIX#29] Skipping embed for ${c} — no component class or view exists on disk.`,
            "warning",
          );
          continue;
        }
      }
      components.push(c);
    }

    let content = await fs.readFile(welcomePath, "utf8");

    // FIX #9 — Change detection: skip regeneration jika komponen tidak berubah
    const projectName = path
      .basename(projectPath)
      .replace(/-/g, " ")
      .toUpperCase();
    const existingComponentMatch = content.match(
      /<livewire:([a-z0-9-]+)\s*\/>/gi,
    );
    const existingComponents = existingComponentMatch
      ? existingComponentMatch
          .map((m) => m.match(/<livewire:([a-z0-9-]+)/i)[1])
          .sort()
          .join(",")
      : "";
    const newComponents = components
      .map((c) => this.toKebabCase(c))
      .sort()
      .join(",");

    if (existingComponents === newComponents && content.includes(projectName)) {
      this.log(
        `      ⏭️  welcome.blade.php unchanged (${components.length} components). Skipped regeneration.`,
        "info",
      );
    } else {
      // Update Title
      const componentCards =
        components.length > 0
          ? components
              .map(
                (c) => `
        <!-- Livewire Component: ${c} -->
        <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700/60 overflow-hidden transition-all hover:shadow-md">
            <div class="px-6 py-4 border-b border-slate-100 dark:border-slate-700/60 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
                <div class="flex items-center gap-3">
                    <span class="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    <h2 class="font-bold text-slate-800 dark:text-slate-100 text-base tracking-tight">
                        ${c.replace(/[-_]/g, " ").toUpperCase()}
                    </h2>
                </div>
                <span class="text-xs font-mono px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-lg font-medium">
                    &lt;livewire:${this.toKebabCase(c)} /&gt;
                </span>
            </div>
            <div class="p-6">
                <livewire:${this.toKebabCase(c)} />
            </div>
        </div>`,
              )
              .join("\n")
          : `
        <div class="bg-white dark:bg-slate-800 rounded-2xl p-12 text-center border border-slate-200 dark:border-slate-700">
            <p class="text-slate-500">No components wired yet.</p>
        </div>`;

      const fullContent = `<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}" class="h-full">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Nexus | ${projectName}</title>
    <link rel="preconnect" href="https://fonts.bunny.net">
    <link href="https://fonts.bunny.net/css?family=figtree:400,500,600,700,800&display=swap" rel="stylesheet" />
    <!-- Tailwind CSS = single engine VITE: sumber gaya adalah resources/css/app.css
         yang dimuat lewat directive Vite di bawah. Play CDN (tailwindcss/browser) SENGAJA
         tidak dipasang lagi — runtime-nya menimpa CSS build & memakai dark
         berbasis media-query sehingga toggle class .dark tidak konsisten antar
         halaman
         (FIX #33). Class-based dark + @theme Figtree dirawat di app.css oleh guard
         css-dark-variant, lalu di-rebuild paksa ExecutionPhase. -->
    <script>
        // Theme: apply the persisted (or system) preference before first paint to
        // avoid a flash, and expose a toggle used by the navbar switch button.
        (function () {
            function apply(dark) {
                document.documentElement.classList.toggle('dark', dark);
                try { localStorage.setItem('nexus-theme', dark ? 'dark' : 'light'); } catch (e) {}
            }
            var stored = null;
            try { stored = localStorage.getItem('nexus-theme'); } catch (e) {}
            apply(stored ? stored === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches);
            window.nexusToggleTheme = function () {
                apply(!document.documentElement.classList.contains('dark'));
            };
        })();
    </script>
    @if(file_exists(public_path('build/manifest.json')))
        @vite(['resources/css/app.css', 'resources/js/app.js'])
    @endif
    @livewireStyles
</head>
<body class="bg-slate-50 text-slate-800 dark:bg-slate-900 dark:text-slate-100 antialiased min-h-full flex flex-col font-sans">
    <!-- Navbar Shell -->
    <header class="sticky top-0 z-40 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
            <div class="flex items-center gap-3">
                <div class="w-9 h-9 rounded-xl flex items-center justify-center text-white font-black shadow-md" style="background: linear-gradient(135deg, var(--nexus-primary, #2563eb), var(--nexus-accent, #0284c7));">
                    N
                </div>
                <div>
                    <h1 class="font-extrabold text-slate-900 dark:text-white tracking-tight text-lg leading-none">${projectName}</h1>
                    <p class="text-[11px] text-slate-500 dark:text-slate-400 font-medium">NEXUS TALL Stack Sandbox</p>
                </div>
            </div>
            <div class="flex items-center gap-3">
                <button type="button" onclick="window.nexusToggleTheme()" aria-label="Toggle light and dark mode" title="Toggle theme"
                    class="inline-flex items-center justify-center w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors">
                    <svg class="w-4 h-4 hidden dark:block" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"/></svg>
                    <svg class="w-4 h-4 block dark:hidden" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/></svg>
                </button>
                <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/60">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    SQLite Active
                </span>
                <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60">
                    Livewire Reactive
                </span>
            </div>
        </div>
    </header>

    <!-- Main Content Area -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <!-- Hero Section -->
        <section class="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-900 via-slate-900 to-slate-950 p-8 sm:p-10 text-white shadow-xl">
            <div class="relative z-10 max-w-2xl space-y-3">
                <div class="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-xs font-semibold tracking-wide uppercase">
                    ✨ Autonomous Application Sandbox
                </div>
                <h2 class="text-3xl sm:text-4xl font-black tracking-tight text-white leading-tight">
                    ${projectName}
                </h2>
                <p class="text-slate-300 text-sm sm:text-base leading-relaxed">
                    A fully-architected TALL stack application powered by Laravel, Livewire, and Tailwind CSS. All components below are interactive and connected to SQLite database.
                </p>
                <div class="pt-2 flex flex-wrap gap-4 text-xs text-slate-300">
                    <div class="flex items-center gap-2 bg-white/10 px-3 py-1.5 rounded-lg backdrop-blur-sm">
                        <span class="font-bold text-white">${components.length}</span> Interactive Modules
                    </div>
                    <div class="flex items-center gap-2 bg-white/10 px-3 py-1.5 rounded-lg backdrop-blur-sm">
                        <span class="font-bold text-white">REST + Livewire</span> Dual Routing
                    </div>
                </div>
            </div>
            <div class="absolute right-0 top-0 -mt-10 -mr-10 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>
        </section>

        <!-- Components Grid -->
        <section class="space-y-6">
            <div class="flex items-center justify-between">
                <div>
                    <h3 class="text-xl font-bold text-slate-900 dark:text-white">Active Modules</h3>
                    <p class="text-xs text-slate-500 dark:text-slate-400">Interactive reactive components rendered in real-time</p>
                </div>
            </div>

            <div class="space-y-8">
                ${componentCards}
            </div>
        </section>
    </main>

    <!-- Footer -->
    <footer class="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
        <div class="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <p>© {{ date('Y') }} NEXUS Autonomous Pipeline • Generated with TALL Architecture</p>
            <p class="font-mono text-[11px] text-slate-400">Laravel {{ app()->version() }} • Livewire Active</p>
        </div>
    </footer>

    @livewireScripts
</body>
</html>`;

      await fs.writeFile(welcomePath, fullContent);
      this.log(
        `      ✅ welcome.blade.php completely regenerated with ${components.length} components.`,
        "success",
      );
    } // end else (change detected)
  }

  toKebabCase(str) {
    return str.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
  }

  // FIX #5 — kebab/snake ("short-urls-detail") -> StudlyClass ("ShortUrlsDetail")
  // Blueprint menyimpan livewire_components dalam kebab-case, tetapi file kelas
  // disimpan sebagai StudlyCase. Tanpa konversi ini, pathExists gagal, mount()
  // tidak terbaca, dan komponen ber-param-wajib ikut di-embed ke welcome -> 500.
  toStudlyCase(str) {
    return String(str)
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join("");
  }

  async updateRecapStatus(updateMessage) {
    const recapPath = path.join(
      this.engine.rootPath,
      "documentation",
      "docs",
      "NEXUS_INTERNAL_PIPELINE_RECAP.md",
    );
    if (await fs.pathExists(recapPath)) {
      let content = await fs.readFile(recapPath, "utf8");
      const timestamp = NexusClock.getLocalTimestamp();
      const logEntry = `\n- [${timestamp}] **Self-Healing**: ${updateMessage}`;

      if (content.includes("## 🧐 Analisis & Rekomendasi Penyempurnaan")) {
        content = content.replace(
          "## 🧐 Analisis & Rekomendasi Penyempurnaan",
          `## 🧠 Self-Healing Logs${logEntry}\n\n## 🧐 Analisis & Rekomendasi Penyempurnaan`,
        );
      } else {
        content += logEntry;
      }
      await fs.writeFile(recapPath, content);
      this.log(`   📝 Self-Healing: RECAP documentation updated.`, "success");
    }
  }

  async waitForService(url, timeoutMs = 8000) {
    const axios = require("axios");
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const res = await axios.get(url, {
          timeout: 500,
          validateStatus: () => true,
        });
        if (res.status === 200 || res.status === 404) return true;
      } catch (_) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    return false;
  }

  // FIX #26 — Iterative port search to prevent stack overflow
  async getAvailablePort(start = 8001, maxPort = 9000) {
    if (start > maxPort) {
      throw new Error(
        `Invalid port range: start (${start}) exceeds maxPort (${maxPort}).`,
      );
    }
    const net = require("net");
    for (let port = start; port <= maxPort; port++) {
      try {
        await new Promise((resolve, reject) => {
          const server = net.createServer();
          server.listen(port, () => {
            server.close(() => resolve());
          });
          server.on("error", reject);
        });
        return port;
      } catch (err) {
        // Port is in use or unavailable, try next
        continue;
      }
    }
    throw new Error(
      `No available port found in range ${start}-${maxPort}. Free up some ports and retry.`,
    );
  }

  async selfHeal(projectPath, attempt) {
    this.log(`      🛠️ Self-Healing Attempt ${attempt}/3...`, "warning");

    // ─── PHASE A: Deterministic Pre-Heal (No AI Required) ───
    // Fix the most common AI-generated PHP fatal errors using regex patterns.
    // This runs BEFORE the AI-based healing so we can recover even when
    // LocalIntelligence is unavailable (VRAM exhaustion, circuit breaker OPEN).
    const deterministicFixes = await this._deterministicPreHeal(projectPath);
    if (deterministicFixes > 0) {
      this.log(
        `      🔧 Deterministic pre-heal applied ${deterministicFixes} fix(es). Testing if app is now bootable...`,
        "success",
      );
      // Quick smoke test: if deterministic fixes resolved the issue, skip AI healing
      try {
        const { execSync } = require("child_process");
        execSync("php artisan route:list", {
          cwd: projectPath,
          stdio: "ignore",
        });
        this.log(
          `      ✅ Deterministic pre-heal resolved the issue!`,
          "success",
        );
        await this.updateRecapStatus(
          `Deterministic pre-heal fixed ${deterministicFixes} pattern(s) on attempt ${attempt}`,
        );
        return true;
      } catch (_) {
        this.log(
          `      ⚠️ Deterministic fixes applied but app still not bootable. Proceeding to AI healing...`,
          "warning",
        );
      }
    }

    // ─── PHASE B: AI-Based Healing & Missing Class Recovery ───
    let consoleError = "";
    try {
      const { execSync } = require("child_process");
      execSync("php artisan route:list", { cwd: projectPath, stdio: "pipe" });
    } catch (e) {
      consoleError = e.stderr ? e.stderr.toString() : e.message;
      if (!consoleError && e.stdout) consoleError += "\n" + e.stdout.toString();
    }

    const logPath = path.join(projectPath, "storage", "logs", "laravel.log");
    let logs = "";
    if (await fs.pathExists(logPath)) {
      logs = await fs.readFile(logPath, "utf8");
    }

    let lastError = consoleError;
    if (logs) {
      lastError += "\n" + logs.slice(-3000);
    }

    if (!lastError || lastError.trim() === "") {
      this.log(`         ❌ No clear error found in logs or console.`, "error");
      return false;
    }

    const projectFiles = await CoreUtils.globRecursive(projectPath, [
      "app/**/*.php",
      "routes/**/*.php",
      "database/**/*.php",
      "config/**/*.php",
      "resources/views/**/*.blade.php",
    ]);

    // Identifikasi file yang bermasalah berdasarkan log error
    const affectedFiles = [];
    for (const file of projectFiles) {
      const relPath = path.relative(projectPath, file).replace(/\\/g, "/");
      const basename = path.basename(file);
      // Jika path atau nama file muncul di error log, anggap affected
      if (lastError.includes(relPath) || lastError.includes(basename)) {
        affectedFiles.push(file);
      }
    }

    let applied = 0;

    // Fallback: Jika tidak ada file teridentifikasi langsung dari stack trace
    if (affectedFiles.length === 0) {
      // 1. Cek apakah ada missing class (ReflectionException)
      const missingClassMatch = lastError.match(
        /Class ["']([^"']+)["'] does not exist/i,
      );
      if (missingClassMatch) {
        const missingClass = missingClassMatch[1];
        if (missingClass.startsWith("App\\")) {
          const classRelPath =
            missingClass.replace(/^App\\/, "app/").replace(/\\/g, "/") + ".php";
          const classFullPath = path.join(projectPath, classRelPath);
          if (!(await fs.pathExists(classFullPath))) {
            const className = missingClass.split("\\").pop();
            if (missingClass.includes("Controllers\\Api\\")) {
              const modelName = className.replace(/Controller$/, "");
              const fallbackContent = this.engine.implementationPhase
                ? this.engine.implementationPhase._safeFallbackController(
                    modelName,
                  )
                : `<?php\n\nnamespace App\\Http\\Controllers\\Api;\n\nuse App\\Http\\Controllers\\Controller;\n\nclass ${className} extends Controller {}\n`;
              await fs.ensureDir(path.dirname(classFullPath));
              await fs.writeFile(classFullPath, fallbackContent, "utf8");
              this.log(
                `         🩹 Self-healed missing controller: Created ${classRelPath}`,
                "success",
              );
              applied++;
            } else if (missingClass.includes("Models\\")) {
              const fallbackContent = `<?php\n\nnamespace App\\Models;\n\nuse Illuminate\\Database\\Eloquent\\Model;\n\nclass ${className} extends Model\n{\n    protected $guarded = [];\n}\n`;
              await fs.ensureDir(path.dirname(classFullPath));
              await fs.writeFile(classFullPath, fallbackContent, "utf8");
              this.log(
                `         🩹 Self-healed missing model: Created ${classRelPath}`,
                "success",
              );
              applied++;
            }
          }
        }
      }

      // 2. Cek apakah error terkait RouteListCommand / routes
      if (
        applied === 0 &&
        (lastError.includes("Route") ||
          lastError.includes("ReflectionException"))
      ) {
        const apiRoutePath = path.join(projectPath, "routes", "api.php");
        const webRoutePath = path.join(projectPath, "routes", "web.php");
        if (await fs.pathExists(apiRoutePath)) affectedFiles.push(apiRoutePath);
        if (await fs.pathExists(webRoutePath)) affectedFiles.push(webRoutePath);
      }
    }

    if (affectedFiles.length === 0 && applied === 0) {
      this.log(
        `         ❌ Self-healing could not identify affected files from the log.`,
        "error",
      );
      return false;
    }

    if (affectedFiles.length > 0) {
      this.log(
        `         🎯 Identified ${affectedFiles.length} affected file(s). Healing 1 by 1...`,
        "info",
      );
    }
    const localAI = require("../LocalIntelligence");

    for (const file of affectedFiles) {
      const relPath = path.relative(projectPath, file).replace(/\\/g, "/");
      const originalContent = await fs.readFile(file, "utf8");

      this.log(`         🧠 Analyzing & Healing: ${relPath}`, "warning");

      const prompt = `[SYSTEM: SELF-HEALING MODE]\nThe Laravel application crashed. \nERROR LOG:\n${lastError}\n\nAFFECTED FILE: ${relPath}\n\nORIGINAL CONTENT:\n\`\`\`php\n${originalContent}\n\`\`\`\n\nINSTRUCTION for Qwen-2.5:\nAnalyze the stack trace. Identify the root cause in ${relPath}. Provide the COMPLETE corrected PHP/Blade code for this file.\n\nOUTPUT FORMAT:\nProvide the full corrected code wrapped in file blocks like this:\n\n<file path="${relPath}">\n<?php\n// full code here\n</file>\n\nRULES:\n- Output ONLY the file block.\n- Do not use markdown code fences around the file block.\n- Provide the COMPLETE file content, do not truncate.`;

      const response = await localAI.generate(prompt, "suggest_refactor");
      if (!response) continue;

      try {
        const fileRegex = /<file\s+path=["']([^"']+)["']>([\s\S]*?)<\/file>/gi;
        let match;
        const fixes = [];
        while ((match = fileRegex.exec(response)) !== null) {
          fixes.push({
            file: match[1],
            content: match[2].trim(),
          });
        }

        // Fallback jika AI merespons dengan format markdown code fence biasa
        if (fixes.length === 0) {
          const codeBlockRegex = /```(?:php)?\s*([\s\S]*?)```/i;
          const codeMatch = response.match(codeBlockRegex);
          if (codeMatch && codeMatch[1].trim().startsWith("<?php")) {
            fixes.push({
              file: relPath,
              content: codeMatch[1].trim(),
            });
          } else if (response.trim().startsWith("<?php")) {
            fixes.push({
              file: relPath,
              content: response.trim(),
            });
          }
        }

        if (fixes.length === 0) {
          this.log(
            `         ⚠️ AI response did not contain valid code block for ${relPath}.`,
            "warning",
          );
          continue;
        }

        for (const fix of fixes) {
          if (!fix.file) continue;
          const targetPath = path.join(projectPath, fix.file);

          // FIX #4 — PHP Lint validation sebelum menulis file.
          // spawnSync + shell:false: panggil php langsung (tanpa cmd.exe) agar
          // lint tidak mati dengan "spawnSync cmd.exe ETIMEDOUT" saat CPU
          // jenuh oleh inference, dengan timeout longgar 20 detik.
          if (fix.file.endsWith(".php")) {
            const tmpLintPath = targetPath + ".lint_tmp";
            await fs.writeFile(tmpLintPath, fix.content, "utf8");
            const { spawnSync } = require("child_process");
            const lint = spawnSync("php", ["-l", tmpLintPath], {
              encoding: "utf8",
              timeout: 20000,
              killSignal: "SIGKILL",
              windowsHide: true,
            });
            const lintTimedOut = lint.error?.code === "ETIMEDOUT";
            if (lint.error || lint.status !== 0) {
              this.log(
                lintTimedOut
                  ? `         ⚠️ PHP lint timed out for ${fix.file} (system load). Skipping.`
                  : `         ⛔ PHP lint failed for ${fix.file}: ${String(lint.stderr || lint.stdout || lint.error?.message).slice(0, 120)}. Skipping.`,
                lintTimedOut ? "warning" : "error",
              );
              await fs.remove(tmpLintPath).catch(() => {});
              continue;
            }
            await fs.remove(tmpLintPath).catch(() => {});
          }

          await fs.ensureDir(path.dirname(targetPath));
          await fs.writeFile(targetPath, fix.content, "utf8");
          this.log(
            `         ✅ Full file replacement applied to ${fix.file}`,
            "success",
          );
          applied++;
        }
      } catch (e) {
        this.log(
          `         ❌ Self-healing unexpected error on ${relPath}: ${e.message}`,
          "error",
        );
      }
    }

    if (applied > 0) {
      const projectName = path.basename(projectPath);
      this.log(
        `         🧠 [Self-Healing Complete] Persisting Post-Mortem lesson for ${projectName}...`,
        "info",
      );
      await this._formulateAndPersistLesson(
        projectName,
        projectPath,
        lastError,
        {
          category: "HEALED_CRASH",
          targetFile: affectedFiles.map((f) => path.basename(f)).join(", "),
        },
      ).catch(() => {});
    }

    return applied > 0;
  }

  /**
   * FIX #33c — Force Vite rebuild when app.css is newer than the build manifest.
   * The pipeline normally SKIPS `npm run build` once public/build/manifest.json
   * exists (ImplementationPhase hasBuildManifest guard). But FIX#32 injects
   * `@custom-variant dark` (+ Figtree @theme) into resources/css/app.css during
   * always-on pre-heal — WITHOUT a rebuild that edit is dead and the served CSS
   * stays media-query dark (toggle broken across every @vite page). This runs
   * `npm run build` only when the manifest is missing OR app.css mtime is newer
   * than it, so the served bundle is class-based-dark aware. Fail-soft.
   * Returns true when a rebuild actually happened.
   */
  async _forceViteRebuildIfStale(projectPath) {
    try {
      const cssPath = path.join(projectPath, "resources", "css", "app.css");
      if (!(await fs.pathExists(cssPath))) return false;

      const pkg = await fs
        .readJson(path.join(projectPath, "package.json"))
        .catch(() => null);
      const hasVite =
        pkg && pkg.scripts && /vite/.test(pkg.scripts.build || "");
      if (!hasVite) return false;

      if (!(await fs.pathExists(path.join(projectPath, "node_modules"))))
        return false;

      const manifestPath = path.join(
        projectPath,
        "public",
        "build",
        "manifest.json",
      );
      let need = false;
      if (!(await fs.pathExists(manifestPath))) {
        need = true;
      } else {
        try {
          need =
            (await fs.stat(cssPath)).mtimeMs >
            (await fs.stat(manifestPath)).mtimeMs;
        } catch (_) {
          need = true;
        }
      }
      if (!need) return false;

      const { execSync } = require("child_process");
      this.log(
        "      🔨 [Pre-Heal] app.css newer than build → npm run build (Vite single-engine)",
        "info",
      );
      execSync("npm run build", {
        cwd: projectPath,
        stdio: "ignore",
        timeout: 300000,
      });
      this.log(
        "      ✅ [Pre-Heal] Vite assets rebuilt (class-based dark now in built CSS)",
        "success",
      );
      return true;
    } catch (e) {
      this.log(
        `      ⚠️ [Pre-Heal] vite rebuild skipped: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
      return false;
    }
  }

  /**
   * FIX #35 — Remove a stale public/hot when public/build/manifest.json exists.
   * Vite's @vite Blade directive prefers the hot file over the built manifest;
   * a leftover hot file (from a timed-out `npm run dev` in the stability loop)
   * makes final pages reference a dead dev server. Only strips when a build
   * manifest exists (so intentional dev flows without a build are untouched).
   * Returns true when the hot file was removed.
   */
  async _stripStaleViteHotFile(projectPath) {
    try {
      const hotPath = path.join(projectPath, "public", "hot");
      if (!(await fs.pathExists(hotPath))) return false;
      const manifestPath = path.join(
        projectPath,
        "public",
        "build",
        "manifest.json",
      );
      if (!(await fs.pathExists(manifestPath))) return false;
      await fs.remove(hotPath);
      this.log(
        "      🧹 [Pre-Heal] stale public/hot removed (build manifest is single engine — serve built assets)",
        "success",
      );
      return true;
    } catch (e) {
      this.log(
        `      ⚠️ [Pre-Heal] hot-file strip skipped: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
      return false;
    }
  }

  /**
   * Deterministic Pre-Heal: Fix common AI-generated PHP fatal errors
   * using pattern matching — no LocalIntelligence required.
   * Returns the number of fixes applied.
   */
  async _deterministicPreHeal(projectPath) {
    let totalFixes = 0;
    // 5️⃣ PREHEAL_CACHE — dedupe by file hash, stored OUTSIDE sandboxes (R-only on tests/sandboxes)
    const crypto = require("crypto");
    const nexusRoot = path.resolve(__dirname, "..", "..", "..");
    const cachePath = path.join(
      nexusRoot,
      "memory",
      "cache",
      "preheal_cache.json",
    );
    let cache = {};
    try {
      if (await fs.pathExists(cachePath)) cache = await fs.readJson(cachePath);
    } catch (_) {}
    const cacheKeyFor = (rel, hash) => `${rel}::${hash}`;
    let cacheDirty = false;

    // FIX #31 — blueprint on disk = sumber kebenaran route/model untuk gate
    // kelengkapan route di bawah (diambil sekali, murah).
    let bp = {};
    try {
      bp = await fs.readJson(path.join(projectPath, "NEXUS_BLUEPRINT.json"));
    } catch (_) {}
    const lwExistsForBp =
      await this.engine.implementationPhase._discoverExistingLivewireComponents();

    // Scan all PHP files in app/, routes/, database/ for common fatal patterns
    const phpFiles = await CoreUtils.globRecursive(projectPath, [
      "app/**/*.php",
      "routes/**/*.php",
      "database/**/*.php",
    ]);

    for (const filePath of phpFiles) {
      try {
        let content = await fs.readFile(filePath, "utf8");
        const original = content;
        const relPath = path
          .relative(projectPath, filePath)
          .replace(/\\/g, "/");
        const hash = crypto.createHash("md5").update(content).digest("hex");
        const key = cacheKeyFor(relPath, hash);
        if (cache[key]) continue; // already known-clean for this hash

        // ── FIX 1: Duplicate parameter names in closures ──
        // e.g. function ($request, SomeClass $request) → function (SomeClass $request)
        content = content.replace(
          /function\s*\(\$([a-zA-Z_]+),\s*[A-Z][a-zA-Z\\]*\s+\$\1\)/g,
          (match, paramName) => {
            const typeMatch = match.match(/,\s*([A-Z][a-zA-Z\\]*)\s+\$/);
            const typeName = typeMatch ? typeMatch[1] : "Request";
            return `function (${typeName} $${paramName})`;
          },
        );
        // Also: function ($param, $param) → function ($param)
        content = content.replace(
          /function\s*\(\$([a-zA-Z_]+),\s*\$\1\)/g,
          "function ($$1)",
        );

        // FIX #5 — Regex lebih aman: hanya match use statement yang mengandung
        // backslash SETELAH spasi (pola yang TIDAK pernah valid di PHP)
        // Contoh garbled: use Illuminate\Support\Facades\Schema \Illuminate\Support\Facades \Migration;
        // Valid: use Illuminate\Support\Facades\Schema;
        const lines = content.split("\n");
        const fixedLines = lines.map((line) => {
          if (/^use\s+/.test(line) && /\\\s+/.test(line)) {
            // Garbled: ada backslash+spasi di tengah path
            const firstPath = line.match(/^use\s+([A-Z][a-zA-Z0-9\\]+)/);
            if (firstPath) {
              return `use ${firstPath[1]};`;
            }
            return `// [NEXUS PRE-HEAL] Removed invalid use statement: ${line}`;
          }
          return line;
        });
        content = fixedLines.join("\n");

        // ── FIX 3: Prompt text / instructions leaked into PHP files ──
        // Detect lines that look like human-readable instructions after the closing } of a class/function
        // Pattern: Lines after final }; or } that start with UPPERCASE words and aren't PHP
        const closingBraceIdx = content.lastIndexOf("};");
        if (closingBraceIdx > 0) {
          const afterBrace = content.substring(closingBraceIdx + 2).trim();
          // If content after }; contains instructional text (starts with uppercase word, no PHP tag)
          if (
            afterBrace &&
            /^[A-Z][A-Z ]+:/.test(afterBrace) &&
            !afterBrace.startsWith("<?php")
          ) {
            content = content.substring(0, closingBraceIdx + 2) + "\n";
          }
        }

        // ── FIX 4: Duplicate route parameters ──
        // e.g. Route::get('/password/reset/{token}/reset/{token}', ...
        content = content.replace(
          /(Route::[a-z]+\(['"]\/)([^'"]+)(['"])/g,
          (match, prefix, routePath, suffix) => {
            const params = routePath.match(/\{(\w+)\}/g);
            if (params) {
              const seen = new Set();
              let fixedPath = routePath;
              for (const param of params) {
                if (seen.has(param)) {
                  // Replace duplicate with a numbered variant
                  fixedPath = fixedPath.replace(
                    param,
                    param.replace("}", `_2}`),
                  );
                }
                seen.add(param);
              }
              return prefix + fixedPath + suffix;
            }
            return match;
          },
        );

        // ── FIX 5: Self-imports (class importing itself) ──
        // e.g. use App\Models\Shortened; inside Shortened.php
        const phpClass = path.basename(filePath, ".php");
        const selfImportRegex = new RegExp(
          `^use\\s+App\\\\[A-Za-z\\\\]*\\\\${phpClass};\\s*$`,
          "gm",
        );
        if (filePath.includes(`${phpClass}.php`)) {
          // Only remove if the file defines this class
          if (content.includes(`class ${phpClass}`)) {
            content = content.replace(selfImportRegex, "");
          }
        }

        // ── FIX 6: Stray closing ?> tag (PSR-12 violation, can cause issues) ──
        content = content.replace(/\?>\s*$/g, "").trimEnd() + "\n";

        // ── FIX 7: Livewire component class shape ──
        // ImplementationPhase reconciles this, but the reconcile is skipped when
        // the component generation is a cache-hit, so a hallucinated base class
        // (`class Foo extends Livewire`/`extends Admin`), a class name that
        // mismatches the file, `protected` state/methods (Livewire needs
        // public), a missing `render()`, or a recursive `validate()` override
        // survives to runtime and fatals the whole app — the 0.8b AI self-healer
        // then flails for 3 attempts. Run the SAME class-shape guards the
        // reconcile pipeline uses (all classCode-only, no view needed) so a
        // cache-hit can never smuggle these to runtime. Only app/Livewire/*
        // files; className = file basename (PSR-4).
        if (/app\/Livewire\//.test(relPath)) {
          let lwCtx = {
            className: phpClass,
            kebabName: phpClass
              .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
              .toLowerCase(),
            classCode: content,
            viewCode: "",
            knownModels: [],
          };
          for (const g of livewireGuards.classShapeGuards) {
            lwCtx = g.run(lwCtx).ctx;
          }
          if (lwCtx.classCode !== content) content = lwCtx.classCode;
        }

        // ── FIX 18-21: view pipeline lives in a DEDICATED PASS below ──
        // (this loop only globs app/routes/database PHP, so blade views are
        //  handled separately after the embed-strip step — see `_runViewGuards`.)

        // ── FIX 8: Phantom Livewire component routes ──
        // Route::get('/x', App\Livewire\X::class) with no app/Livewire/X.php
        // fatals the router at BOOT ("Invalid route action"), which deadlocks
        // every later step — migrate:fresh, route:list and serve all boot the
        // same router. Drop only the offending Route lines; the closure/
        // welcome routes stay. Generation-side hard gate prevents new ones.
        if (/^routes\/(web|api)\.php$/.test(relPath)) {
          const lwDir = path.join(projectPath, "app", "Livewire");
          const existingLw = new Set(
            (await fs.pathExists(lwDir))
              ? (await fs.readdir(lwDir))
                  .filter((f) => f.endsWith(".php"))
                  .map((f) => f.slice(0, -4))
              : [],
          );
          const kept = [];
          let dropped = 0;
          for (const line of content.split("\n")) {
            const pm = line.match(
              /Route::(?:get|view)\([^)]*App\\Livewire\\([A-Za-z0-9_]+)::class/,
            );
            if (pm && pm[1] !== "Component" && !existingLw.has(pm[1])) {
              dropped++;
              continue;
            }
            kept.push(line);
          }
          if (dropped > 0) {
            content = kept.join("\n");
            this.log(
              `      🩹 [Pre-Heal] Dropped ${dropped} phantom Livewire route line(s) in ${relPath}`,
              "warning",
            );
          }

          // ── FIX 9b: auth:sanctum without the package ──
          // "Auth guard [sanctum] is not defined" fatals every API request on
          // the stock template (sanctum not a dependency). Downgrade to the
          // always-defined `auth` middleware unless vendor says otherwise.
          const sanctumHealed =
            require("../guards/route").downgradeSanctumMiddleware(
              content,
              projectPath,
            );
          if (sanctumHealed !== content) {
            content = sanctumHealed;
            this.log(
              `      🩹 [Pre-Heal] auth:sanctum → auth in ${relPath} (laravel/sanctum not installed)`,
              "warning",
            );
          }

          // ── FIX 11: Livewire v2 legacy namespace ──
          // LLM menulis `use App\Http\Livewire\X;` + Route::get(path, X::class),
          // tapi Livewire 4 menyimpan komponen di `App\Livewire\X`. Router resolve
          // FQN basi → "Invalid route action" → boot fatal (migrate/route:list/serve
          // semua deadlock). Koreksi namespace secara deterministik.
          const nsHealed =
            require("../guards/route").fixLivewireNamespace(content);
          if (nsHealed !== content) {
            content = nsHealed;
            totalFixes++;
            this.log(
              `      🩹 [Pre-Heal] App\Http\Livewire → App\Livewire namespace corrected in ${relPath}`,
              "warning",
            );
          }

          // ── FIX 24: catch-all route ordering ──
          // A single-segment wildcard `Route::get('/{param}', ...)` registered
          // before named routes swallows /login, /about, etc. → every page
          // renders the same view. Reorder so the catch-all is last (cache-hit
          // generations that predate the generation-time heal are fixed here).
          if (/^routes\/web\.php$/.test(relPath)) {
            const ordered =
              require("../guards/route").moveCatchAllRoutesLast(content);
            if (ordered !== content) {
              content = ordered;
              totalFixes++;
              this.log(
                `      🩹 [Pre-Heal] Moved catch-all /{param} route to end in ${relPath} (was shadowing named routes)`,
                "warning",
              );
            }
            // FIX#59 — /dashboard alias welcome -> view('dashboard') nyata.
            const routeG = require("../guards/route");
            const dashRes = routeG.healDashboardRoute(content, {
              views: this._viewNameIndex(projectPath),
              livewire: [],
            });
            if (dashRes.changed) {
              content = dashRes.code;
              totalFixes++;
              this.log(
                `      🩹 [FIX#59] /dashboard diarahkan ke view dashboard nyata di ${relPath}`,
                "warning",
              );
            }
            // AUDIT#60 — catch-all /{shortCode} yang cuma render welcome ->
            // redirect engine nyata (cari slug, increment klik, away()).
            const caRes = routeG.healCatchAllRedirect(content, {
              schema: (bp && bp.schema) || undefined,
              projectPath,
            });
            if (caRes.changed) {
              content = caRes.code;
              totalFixes++;
              this.log(
                `      🩹 [AUDIT#60] catch-all /{param} jadi redirect engine (${caRes.note}) di ${relPath}`,
                "warning",
              );
            }

            // ── FIX 31: blueprint route completeness ──
            // regen #14: web.php final HANYA / + /login — 5 route blueprint
            // dropped oleh LLM tanpa satupun gate lama menangkapnya (file valid,
            // cuma tidak lengkap).Tambah yang hilang: invokable full-page bila
            // komponen cocok ada di disk, else closure view('welcome'); route
            // redirect /{param} selalu di ekor file. Idempoten.
            if (
              Array.isArray(bp.routes) &&
              bp.routes.length &&
              guardRegistry.isEnabled("route-blueprint-completeness")
            ) {
              const rc = require("../guards/route").ensureBlueprintRoutes(
                content,
                bp.routes,
                {
                  components: lwExistsForBp,
                  schema: bp.schema || {},
                  models: bp.models || [],
                },
              );
              if (rc.added.length) {
                content = rc.code;
                totalFixes++;
                this.log(
                  `      🩹 [Pre-Heal] Appended ${rc.added.length} missing blueprint route(s) in ${relPath}: ${rc.added.join(", ")}`,
                  "warning",
                );
              }
            }
          }
        }

        // ── FIX 9: raw seed inserts into uuid-keyed tables ──
        // DB::table('x')->insert($rows) never fires Eloquent HasUuids, so a
        // uuid/ulid primary key stays NULL → "NOT NULL constraint failed"
        // during migrate:fresh --seed (url-shortener-app 2026-10-31). The
        // schema guard injects an explicit Str::uuid() id per row; migration
        // roster on disk is the source of truth for which tables are uuid-keyed.
        if (
          /^database\/seeders\/[A-Za-z0-9_]+\.php$/.test(relPath) &&
          content.includes("->insert")
        ) {
          const migDir = path.join(projectPath, "database", "migrations");
          const migCodes = (await fs.pathExists(migDir))
            ? (
                await Promise.all(
                  (await fs.readdir(migDir))
                    .filter((f) => f.endsWith(".php"))
                    .map((f) =>
                      fs.readFile(path.join(migDir, f), "utf8").catch(() => ""),
                    ),
                )
              ).filter(Boolean)
            : [];
          const uuidTables =
            require("../guards/schema").uuidSeedKeyTables(migCodes);
          if (uuidTables.length > 0) {
            const healedCode = require("../guards/schema").injectUuidSeedKeys(
              content,
              uuidTables,
            );
            if (healedCode !== content) {
              content = healedCode;
              this.log(
                `      🩹 [Pre-Heal] Injected uuid ids into raw seed insert(s) in ${relPath}`,
                "warning",
              );
            }
          }
        }

        // Write back if changed
        if (content !== original) {
          await fs.writeFile(filePath, content, "utf8");
          totalFixes++;
          this.log(
            `      🔧 [Pre-Heal] Fixed patterns in: ${relPath}`,
            "warning",
          );
        } else {
          // Mark clean hash so next project skips this file if content identical
          const cleanHash = crypto
            .createHash("md5")
            .update(content)
            .digest("hex");
          const cleanKey = cacheKeyFor(relPath, cleanHash);
          if (!cache[cleanKey]) {
            cache[cleanKey] = 1;
            cacheDirty = true;
          }
        }
      } catch (e) {
        // Skip files that can't be read/written
        continue;
      }
    }

    // ── FIX 10: child Livewire component embedded inline without mount args ──
    // A component whose mount() has a REQUIRED parameter (e.g. ShortUrlsDetail::
    // mount($shortCode)) fatals "Unable to resolve dependency [$shortCode]" when
    // the showcase welcome.blade.php embeds it as <livewire:short-urls-detail />.
    // autoWireFrontend already skips these at generation, but cached blade output
    // from an earlier run bypasses it, so strip the offending no-arg embed here.
    try {
      const LW = require("../guards/livewire");
      const lwDir = path.join(projectPath, "app", "Livewire");
      const needsParamKebab = new Set();
      if (await fs.pathExists(lwDir)) {
        for (const f of await fs.readdir(lwDir)) {
          if (!f.endsWith(".php")) continue;
          const cls = f.replace(/\.php$/, "");
          let body = "";
          try {
            body = await fs.readFile(path.join(lwDir, f), "utf8");
          } catch (_) {
            continue;
          }
          if (LW.mountRequiresParam(body)) {
            needsParamKebab.add(this.toKebabCase(cls));
          }
        }
      }
      if (needsParamKebab.size > 0) {
        const bladeFiles = await CoreUtils.globRecursive(projectPath, [
          "resources/views/**/*.blade.php",
        ]);
        for (const bf of bladeFiles) {
          let content = await fs.readFile(bf, "utf8");
          const original = content;
          const relPath = path.relative(projectPath, bf).replace(/\\/g, "/");
          const hash = crypto.createHash("md5").update(content).digest("hex");
          if (cache[cacheKeyFor(relPath, hash)]) continue;
          // Strip no-arg embeds of param-requiring child components (escaped
          // code samples and embeds that DO pass params are preserved).
          content = LW.stripParamlessChildEmbeds(content, [...needsParamKebab]);
          if (content !== original) {
            await fs.writeFile(bf, content, "utf8");
            totalFixes++;
            this.log(
              `      🩹 [Pre-Heal] Stripped no-arg embed of param-requiring Livewire component(s) in ${relPath}`,
              "warning",
            );
          } else {
            const cleanHash = crypto
              .createHash("md5")
              .update(content)
              .digest("hex");
            const cleanKey = cacheKeyFor(relPath, cleanHash);
            if (!cache[cleanKey]) {
              cache[cleanKey] = 1;
              cacheDirty = true;
            }
          }
        }
      }
    } catch (_) {}

    // ── FIX 29b: netralisasi embed komponen phantom (kelas+view TIDAK ADA) ──
    // Bekas regen lama / cache blade bisa meng-embed <livewire:x /> yang kelas
    // dan view-nya tak pernah terwujud (LLM-down) → HOME 500 ComponentNotFound.
    // Ganti embed phantom dengan kartu placeholder deterministik; yang valid
    // tidak disentuh. Idempoten — placeholder tidak mengandung tag embed.
    try {
      if (guardRegistry.isEnabled("livewire-phantom-embed-neutralize")) {
        const LW = require("../guards/livewire");
        const defined = new Set();
        for (const f of await fs
          .readdir(path.join(projectPath, "app", "Livewire"))
          .catch(() => [])) {
          if (f.endsWith(".php"))
            defined.add(this.toKebabCase(f.replace(/\.php$/, "")));
        }
        for (const f of await fs
          .readdir(path.join(projectPath, "resources", "views", "livewire"))
          .catch(() => [])) {
          if (f.endsWith(".blade.php"))
            defined.add(f.replace(/\.blade\.php$/, "").toLowerCase());
        }
        const bladeFiles = await CoreUtils.globRecursive(projectPath, [
          "resources/views/**/*.blade.php",
        ]);
        for (const bf of bladeFiles) {
          let content = await fs.readFile(bf, "utf8");
          const used = new Set();
          for (const m of content.matchAll(
            /<livewire:([a-z0-9]+(?:-[a-z0-9]+)*)\b[^<>]*\/?>/gi,
          ))
            used.add(m[1].toLowerCase());
          for (const m of content.matchAll(
            /@livewire\(\s*['"]([a-z0-9]+(?:-[a-z0-9]+)*)['"]/gi,
          ))
            used.add(m[1].toLowerCase());
          const missing = [...used].filter((k) => !defined.has(k));
          if (missing.length === 0) continue;
          const out = LW.neutralizePhantomEmbeds(content, missing);
          if (out !== content) {
            await fs.writeFile(bf, out, "utf8");
            totalFixes++;
            const relPath = path.relative(projectPath, bf).replace(/\\/g, "/");
            this.log(
              `      🩹 [Pre-Heal] Neutralized phantom Livewire embed(s) [${missing.join(", ")}] in ${relPath}`,
              "warning",
            );
          }
        }
      }
    } catch (_) {}

    // ── FIX 18-21: dedicated view pipeline pass (theme, nav, dark, page SEO) ──
    // Entry-point (welcome + layouts/*.blade.php) dan komponen Livewire sering
    // kehilangan class-based dark mode (toggle mati), menu navigasi, tautan home
    // pada logo/title, dan @section SEO per halaman; blade komponen memakai
    // utilitas light-only sehingga kartu/tabel tetap putih saat dark. Loop PHP
    // utama tidak meng-glob resources/views, jadi blade diproses di sini —
    // SETELAH embed-strip (FIX#10) agar welcome yang sudah final yang dibaca.
    try {
      const viewFiles = await CoreUtils.globRecursive(projectPath, [
        "resources/views/welcome.blade.php",
        "resources/views/layouts/*.blade.php",
        "resources/views/livewire/*.blade.php",
      ]);
      for (const filePath of viewFiles) {
        const relPath = path
          .relative(projectPath, filePath)
          .replace(/\\/g, "/");
        const before = await fs.readFile(filePath, "utf8");
        const after = this._runViewGuards(before, relPath, projectPath);
        if (after !== before) {
          await fs.writeFile(filePath, after, "utf8");
          totalFixes++;
          this.log(
            `      🎨 [Pre-Heal] View pipeline applied to: ${relPath}`,
            "warning",
          );
        }
      }
    } catch (e) {
      this.log(
        `      ⚠️ [Pre-Heal] View pipeline skipped: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
    }

    // ── FIX 32: Tailwind v4 CSS entry — class-based dark variant ──
    // app.css template hanya `@import "tailwindcss"` → `dark:` dikompilasi ke
    // @media prefers-color-scheme, jadi toggle `.dark` dari tombol theme tidak
    // berdampak di CSS hasil build (keluhan user #1, saat mesin Vite aktif).
    // Suntik @custom-variant dark (idempoten; tidak meng-rebuild asset —
    // build berikutnya otomatis ikut).
    try {
      const cssPath = path.join(projectPath, "resources", "css", "app.css");
      if (await fs.pathExists(cssPath)) {
        const cssCtx = { css: await fs.readFile(cssPath, "utf8") };
        const g = viewGuards.cssDarkVariant;
        if (guardRegistry.isEnabled(g.id)) {
          const r = g.run(cssCtx);
          if (r.changed) {
            await fs.writeFile(cssPath, cssCtx.css, "utf8");
            totalFixes++;
            guardRegistry.observe({ id: g.id, fired: true });
            this.log(
              `      🎨 [Pre-Heal] @custom-variant dark injected into resources/css/app.css`,
              "warning",
            );
          }
        } else {
          guardRegistry.observe({ id: g.id, skipped: true });
        }

        // Inject blueprint ui_design_system color tokens (:root + .dark) into app.css
        const bpPath = path.join(projectPath, "NEXUS_BLUEPRINT.json");
        let designSystem = null;
        if (await fs.pathExists(bpPath)) {
          try {
            const bp = await fs.readJson(bpPath);
            designSystem = bp?.ui_design_system || null;
          } catch (_) {}
        }
        const tokenizedCss = viewGuards.ensureDesignTokensCss(
          cssCtx.css,
          designSystem,
        );
        if (tokenizedCss !== cssCtx.css) {
          cssCtx.css = tokenizedCss;
          await fs.writeFile(cssPath, cssCtx.css, "utf8");
          totalFixes++;
          this.log(
            `      🎨 [Pre-Heal] Design color tokens injected into resources/css/app.css`,
            "info",
          );
        }
      }
    } catch (_) {}

    // ── FIX 13: gate orphaned Breeze auth tests ──
    // Project yang tidak men-wire routes/auth.php (Breeze di-skip per desain)
    // membuat tests/Feature/Auth/* + ProfileTest mati semua (login 302, register/
    // password 404) -> 23 Feature test gagal walau app sehat. Buang test hantu itu
    // supaya tdd_green jujur. Reversible: regen re-copy template mengembalikan test.
    try {
      const gated = require("../guards/route").gateAuthTests(projectPath);
      if (gated > 0) {
        totalFixes += gated;
        this.log(
          `      🩹 [Pre-Heal] Gated ${gated} orphaned Breeze auth test path(s) — auth routes not wired (routes/auth.php not required)`,
          "warning",
        );
      }
    } catch (_) {}

    // ── FIX 17: RefreshDatabase untuk ExampleTest saat home DB-backed ──
    // welcome.blade.php mount <livewire:...> yang query DB di mount(); test
    // bawaan GET '/' tanpa trait -> :memory: tanpa migrasi -> "no such table"
    // padahal app sehat. Suntikkan trait deterministik sebelum TDD loop jalan.
    try {
      const traited =
        require("../guards/route").ensureExampleTestRefreshDatabase(
          projectPath,
        );
      if (traited) {
        totalFixes++;
        this.log(
          `      🩹 [Pre-Heal] Injected RefreshDatabase into ExampleTest — home renders DB-backed Livewire component(s)`,
          "warning",
        );
      }
    } catch (_) {}

    // ── FIX 49: Livewire view-data reconciliation pre-heal ──
    // Reconcile each Livewire component in app/Livewire/*.php with its blade view.
    // Guarantees render() supplies every variable (@forelse/$var) consumed by the view.
    // Prevents "Undefined variable $xxx" (e.g. $shortUrls) on GET / or direct embed.
    try {
      const lwDir = path.join(projectPath, "app", "Livewire");
      const viewLwDir = path.join(projectPath, "resources", "views", "livewire");
      if ((await fs.pathExists(lwDir)) && (await fs.pathExists(viewLwDir))) {
        const Guards = require("../guards");
        const GUtils = require("../guards/utils");
        const files = (await fs.readdir(lwDir)).filter((f) => f.endsWith(".php"));
        const knownModels = (bp && bp.models) || [];
        for (const f of files) {
          const clsName = f.replace(/\.php$/, "");
          const kebab = this.toKebabCase(clsName);
          let viewFile = path.join(viewLwDir, `${kebab}.blade.php`);
          if (!(await fs.pathExists(viewFile))) {
            const altKebab = GUtils.toSnakePlural(clsName).replace(/_/g, "-");
            const altFile = path.join(viewLwDir, `${altKebab}.blade.php`);
            if (await fs.pathExists(altFile)) viewFile = altFile;
          }
          if (await fs.pathExists(viewFile)) {
            const classCode = await fs.readFile(path.join(lwDir, f), "utf8");
            const viewCode = await fs.readFile(viewFile, "utf8");
            const { ctx, report } = new Guards.GuardRunner({
              getProject: () => path.basename(projectPath),
            }).run(
              "livewire-reconcile",
              Guards.RECONCILE_LIVEWIRE,
              {
                className: clsName,
                kebabName: kebab,
                classCode,
                viewCode,
                knownModels,
                projectPath,
              },
            );
            if (report.some((r) => r.fired)) {
              if (ctx.classCode !== classCode) {
                await fs.writeFile(path.join(lwDir, f), ctx.classCode, "utf8");
                totalFixes++;
              }
              if (ctx.viewCode !== viewCode) {
                await fs.writeFile(viewFile, ctx.viewCode, "utf8");
                totalFixes++;
              }
              this.log(
                `      🩹 [Pre-Heal] Reconciled Livewire component: ${clsName} <-> ${path.basename(viewFile)}`,
                "warning",
              );
            }
          }
        }
      }
    } catch (e) {
      this.log(`      ⚠️ [Pre-Heal] Livewire reconcile skipped: ${e.message}`, "warning");
    }

    // ── CRUD CONSOLIDATION (app-level, TALL+MVC) ──
    try {
      totalFixes += await this._runCrudConsolidation(projectPath);
    } catch (e) {
      this.log(
        `      \u26a0\ufe0f [Consolidation] Skipped: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
    }

    if (cacheDirty) {
      await fs.ensureDir(path.dirname(cachePath));
      await fs.writeJson(cachePath, cache, { spaces: 2 });
    }

    return totalFixes;
  }

  /**
   * CRUD Consolidation Pass — app-level cross-file completeness.
   * Scans blueprint + existing files, synthesizes missing CRUD chain entries.
   * Returns number of files created/modified.
   */
  async _runCrudConsolidation(projectPath) {
    const bpPath = path.join(projectPath, "NEXUS_BLUEPRINT.json");
    if (!(await fs.pathExists(bpPath))) return 0;
    const blueprint = await fs.readJson(bpPath);

    // Build app context: read all relevant files into a Map
    const files = new Map();
    const fg = require("fast-glob");
    const patterns = [
      "app/Models/*.php",
      "app/Livewire/*.php",
      "app/Http/Controllers/*.php",
      "app/Http/Controllers/Api/*.php",
      "routes/web.php",
      "routes/api.php",
      "database/migrations/*.php",
      "resources/views/**/*.blade.php",
    ];
    const matched = await fg(patterns, {
      cwd: projectPath.replace(/\\/g, "/"),
      onlyFiles: true,
      dot: false,
    });
    for (const rel of matched) {
      const normalized = rel.replace(/\\/g, "/");
      try {
        files.set(
          normalized,
          await fs.readFile(path.join(projectPath, rel), "utf8"),
        );
      } catch {
        /* skip unreadable */
      }
    }

    // Run consolidation guard
    const { detectArchetype } = require("../guards/crud-rules");
    const archetype = detectArchetype(blueprint);
    const appCtx = { blueprint, archetype, files, projectPath };
    const { crudConsolidationGuard } = require("../guards/consolidation");
    const result = crudConsolidationGuard.run(appCtx);

    if (!result.changed) return 0;

    // Write new/changed files back to disk
    let written = 0;
    for (const rel of result.appCtx.files.keys()) {
      const filePath = path.join(projectPath, rel);
      const origContent = matched
        .map((r) => r.replace(/\\/g, "/"))
        .includes(rel);
      // Write if file is new (not originally on disk) or content changed
      if (!origContent || result.appCtx.files.get(rel) !== files.get(rel)) {
        await fs.ensureDir(path.dirname(filePath));
        await fs.writeFile(filePath, result.appCtx.files.get(rel), "utf8");
        written++;
      }
    }

    if (written > 0) {
      this.log(
        `      \udc1b\udffb [Consolidation] ${written} file(s) synthesized (${result.notes.join(", ")})`,
        "warning",
      );
    }
    return written;
  }

  // Nav links dari blueprint (sync, file kecil) \u2014 cache per projectPath agar
  // loop view tidak membaca JSON berulang. Fallback aman: [] bila blueprint
  // hilang/rusak (guard nav-links tetap pakai routes default Home).
  _blueprintNavRoutes(projectPath) {
    this._navRoutesCache = this._navRoutesCache || {};
    if (this._navRoutesCache[projectPath])
      return this._navRoutesCache[projectPath];
    let out = [];
    try {
      const bpPath = path.join(projectPath, "NEXUS_BLUEPRINT.json");
      if (fs.existsSync(bpPath)) {
        const bp = JSON.parse(fs.readFileSync(bpPath, "utf8"));
        const seen = new Set();
        for (const r of bp.routes || []) {
          const p = typeof r === "string" ? r : (r && r.path) || "";
          if (!p || p.includes("{") || seen.has(p)) continue;
          seen.add(p);
          out.push({
            path: p,
            label: p
              .replace(/^\/+|\/+$/g, "")
              .split(/[-_/]/)
              .filter(Boolean)
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" "),
          });
          if (out.length >= 4) break;
        }
      }
    } catch (_) {}
    this._navRoutesCache[projectPath] = out;
    return out;
  }

  /**
   * FIX#54 — daftar dot-path view Blade yang NYATA ada di proyek
   * (resources/views/**\/*.blade.php -> `livewire.short-url-table`), di-cache
   * per projectPath. Dipakai include-target-repair untuk membedakan
   * @include sahih vs target hasil halusinasi generator.
   */
  _viewNameIndex(projectPath) {
    this._viewIndexCache = this._viewIndexCache || {};
    if (this._viewIndexCache[projectPath])
      return this._viewIndexCache[projectPath];
    const names = [];
    const walk = (dir, prefix) => {
      let ents;
      try {
        ents = fs.readdirSync(dir);
      } catch (_) {
        return;
      }
      for (const e of ents) {
        const p = path.join(dir, e);
        let isDir = false;
        try {
          isDir = fs.statSync(p).isDirectory();
        } catch (_) {}
        if (isDir) walk(p, prefix + e + "/");
        else if (e.endsWith(".blade.php"))
          names.push(
            (prefix + e).replace(/\.blade\.php$/, "").replace(/\//g, "."),
          );
      }
    };
    walk(path.join(projectPath, "resources", "views"), "");
    this._viewIndexCache[projectPath] = names;
    return names;
  }

  // FIX#52 — meta SEO dari blueprint (sync, cache per project). Blueprint
  // menyimpan `description` (ringkasan 1 kalimat) + `project_name` yang selama
  // ini tidak pernah dibaca view pipeline, jadi ctx.meta.description selalu
  // kosong dan guard jatuh ke template generik ("… page. Laravel Livewire
  // Tailwind stack.") yang bikin tujuan halaman tidak jelas di hasil Google.
  _blueprintMeta(projectPath) {
    this._bpMetaCache = this._bpMetaCache || {};
    if (this._bpMetaCache[projectPath]) return this._bpMetaCache[projectPath];
    let out = {};
    try {
      const bpPath = path.join(projectPath, "NEXUS_BLUEPRINT.json");
      if (fs.existsSync(bpPath)) {
        const bp = JSON.parse(fs.readFileSync(bpPath, "utf8"));
        out = {
          description:
            typeof bp.description === "string" ? bp.description.trim() : "",
          projectName: bp.project_name || "",
          modelNames: (bp.models || [])
            .map((m) => (typeof m === "string" ? m : m && m.name) || "")
            .filter(Boolean),
          // FIX#59 — blueprint.schema utk kartu ringkasan dashboard.
          schema: bp.schema && typeof bp.schema === "object" ? bp.schema : {},
        };
      }
    } catch (_) {}
    this._bpMetaCache[projectPath] = out;
    return out;
  }

  /**
   * FIX 18-21 view pipeline — pure + idempoten, aman dijalankan ulang di atas
   * artefak cache-hit. Mengambil guards dari roster VIEW_PIPELINE dan memfilter
   * sesuai jenis berkas:
   *   • components (resources/views/livewire/*) -> guard class-attribute-only:
   *     dark-variants + bootstrap-classes + livewire-placeholder-resolver (FIX#49)
   *     + crud-ui-polish (FIX#50). Partial tanpa <head>/<header>, jadi guard yang
   *     butuh tag struktural (theme/nav/seo) dilewati.
   *   • layouts   (resources/views/layouts/*)   -> theme + nav + dark, TANPA
   *     page-seo (layout adalah tempat @yield hidup, bukan @section).
   *   • entry     (welcome.blade.php)           -> keempatnya (halaman penuh).
   * Mengembalikan HTML akhir (sama dengan input bila tak ada guard menyala).
   */
  _runViewGuards(html, relPath, projectPath) {
    const isComponentView =
      /^(resources\/views\/)?livewire\/[\w.-]+\.blade\.php$/.test(
        relPath.replace(/^resources\/views\//, ""),
      ) || /^resources\/views\/livewire\/[\w.\/-]+\.blade\.php$/.test(relPath);
    const isLayout = /^resources\/views\/layouts\/[\w.-]+\.blade\.php$/.test(
      relPath,
    );
    if (
      !isComponentView &&
      !isLayout &&
      !/welcome\.blade\.php$/.test(relPath)
    ) {
      // FIX#59 — halaman dashboard: kartu ringkasan data (di luar pipeline,
      // aman karena injeksi section mandiri + marker idempoten).
      if (/dashboard[\w.-]*\.blade\.php$/.test(relPath)) {
        const bpM = this._blueprintMeta(projectPath);
        const dCtx = {
          html,
          relPath,
          models: Object.entries(bpM.schema || {})
            .filter(([n]) => n !== "User")
            .map(([name, cols]) => ({
              name,
              columns: Object.keys(cols || {}),
            })),
        };
        const dRes = viewGuards.dashboardSummaryGuard.run(dCtx, {
          log: (m, lvl) => this.log(m, lvl),
        });
        if (dRes.changed) {
          this.log(
            `      🩹 [FIX#59] ${relPath}: ${dRes.notes.join("; ")}`,
            "warning",
          );
          return dRes.ctx.html;
        }
      }
      // FIX#54 — halaman di luar scope pipeline (dashboard, profile, auth)
      // tetap kena include-repair satu-satu: guard lain tidak aman untuk
      // mereka, tapi @include ke view tak dikenal = 500 dan perbaikan ini
      // bedah lokal yang aman.
      const rep = viewGuards.ensureIncludeTargets(
        html,
        this._viewNameIndex(projectPath),
      );
      if (rep.changed) {
        this.log(`      🩹 [FIX#54] ${relPath}: ${rep.notes}`, "warning");
        return rep.html;
      }
      return html;
    }

    // FIX#52 — ekstraksi title: dukung <title>Statis</title>, <title> dengan
    // @yield default ber-quote (hasil guard pass sebelumnya), dan tag yang
    // diawali directive. Quote terluar dibuang supaya escSingle tidak
    // double-escape (bug lama: `'\'Nexus | APP\''` muncul di browser).
    const titleMatch =
      html.match(/<title>\s*@yield\s*\(\s*'title'\s*,\s*'([^']*)'/i) ||
      html.match(/<title>(?:@[^<]*?,\s*)?([^<@{']+)<\/title>/i);
    const pageTitle =
      (titleMatch && titleMatch[1]) ||
      (relPath.includes("welcome") ? "Home" : "Layout");
    // FIX#52 — siapkan meta blueprint-aware sebelum guard berjalan. Untuk
    // halaman entry (welcome), description = ringkasan proyek dari blueprint;
    // kalau tidak ada, fallback guard lama tetap berlaku. keywords diturunkan
    // dari nama model (domain entitas) agar page purpose ikut ter-index.
    const bpMeta = this._blueprintMeta(projectPath);
    const metaObj = {
      title: String(pageTitle).trim(),
      siteName: path.basename(projectPath),
    };
    if (relPath.includes("welcome") && bpMeta.description) {
      metaObj.description = bpMeta.description;
    }
    if (bpMeta.modelNames.length) {
      metaObj.keywords = bpMeta.modelNames
        .slice(0, 6)
        .map((n) =>
          String(n)
            .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
            .toLowerCase(),
        )
        .join(", ");
    }
    let ctx = {
      html,
      meta: metaObj,
      routes: [{ path: "/", label: "Home" }],
      navRoutes: this._blueprintNavRoutes(projectPath),
      // FIX#54 — indeks dot-path view nyata untuk include-target-repair.
      views: this._viewNameIndex(projectPath),
      // FIX#58 — create-form-first membaca partial disk utk deteksi form.
      projectPath,
      // FIX#59 — dashboard-summary-cards: daftar model + kolom blueprint.
      models: Object.entries(bpMeta.schema || {})
        .filter(([n]) => n !== "User")
        .map(([name, cols]) => ({ name, columns: Object.keys(cols || {}) })),
      relPath,
    };
    // Whitelist guard yang hanya beroperasi pada class attribute / markup
    // partial (aman untuk resources/views/livewire/* tanpa <head>).
    const COMPONENT_SAFE = new Set([
      "blade-dark-variants",
      "bootstrap-classes",
      "livewire-placeholder-resolver",
      "crud-ui-polish",
      // FIX#54 — partial Livewire justru tempat @include haluasinasi muncul.
      "include-target-repair",
      // FIX#54b — Auth::user()->name tanpa @auth di partial/layout = 500 guest.
      "auth-user-nullsafe",
      // FIX#54c — route() nama hilang = 500; bungkus Route::has di mana pun.
      "route-missing-fallback",
      // AUDIT#64 — buang @include('layouts.*') navbar ganda di dalam partial.
      "component-layout-include-strip",
    ]);
    for (const g of Guards.VIEW_PIPELINE) {
      // Partial komponen hanya boleh kena guard class-attribute-only (lihat
      // COMPONENT_SAFE); layout tidak boleh menyuplai @section SEO (itu
      // tanggung jawab halaman anak).
      if (isComponentView && !COMPONENT_SAFE.has(g.id)) continue;
      if (isLayout && g.id === "page-seo-sections") continue;
      if (!guardRegistry.isEnabled(g.id)) {
        guardRegistry.observe({ id: g.id, skipped: true });
        continue;
      }
      const before = ctx.html;
      ctx = g.run(ctx, { log: (m, lvl) => this.log(m, lvl) }).ctx;
      if (ctx.html !== before) guardRegistry.observe({ id: g.id, fired: true });
    }
    return ctx.html;
  }

  /**
   * ✅ Success-path Continuous Learning: when a build passes its TDD suite with
   * no failures, persist an architecture snapshot (models / Livewire components /
   * migrations discovered on disk) to local distilled memory AND the canonical
   * Obsidian folder NEXUS Update/Lessons, then re-index the knowledge graph. This
   * ensures the vault gains institutional knowledge on green builds too, not only
   * on post-mortems.
   */
  async _persistSuccessKnowledge(projectName, projectPath) {
    try {
      const safeProject = projectName
        .replace(/[^a-zA-Z0-9_-]/g, "_")
        .toUpperCase();
      const stamp = this._lessonStamp();
      const title = `NEXUS_LESSON_${safeProject}_BUILD_SUCCESS_${stamp}`;
      const listPhp = async (...rel) => {
        const dir = path.join(projectPath, ...rel);
        try {
          if (!(await fs.pathExists(dir))) return [];
          return (await fs.readdir(dir))
            .filter((f) => f.endsWith(".php"))
            .map((f) => f.replace(/\.php$/, ""));
        } catch (_) {
          return [];
        }
      };
      const models = await listPhp("app", "Models");
      const components = await listPhp("app", "Livewire");
      const migrations = await listPhp("database", "migrations");
      const timestamp = new Date().toISOString();
      const bullet = (arr) =>
        arr.length ? arr.map((m) => `- \`${m}\``).join("\n") : "- (none)";

      const content = `---
title: Build Success - ${projectName}
tags: [knowledge, laravel, tall-stack, build-success, ${projectName.toLowerCase()}]
aliases: [${projectName} Architecture Snapshot]
---
# ✅ Continuous Learning: ${projectName} (BUILD_SUCCESS)
> **TIMESTAMP**: ${timestamp}
> **PROJECT**: [[${projectName}]]
> **TARGET**: \`${projectPath}\`
> **SEMANTIC TOPIC**: [[Laravel TALL Stack Architecture]]

Build lulus seluruh assertion TDD tanpa kegagalan. Snapshot struktur ter-generate ini menjadi referensi pola sukses:

### 📦 Models (${models.length})
${bullet(models)}

### ⚡ Livewire Components (${components.length})
${bullet(components)}

### 🗄️ Migrations (${migrations.length})
${bullet(migrations)}

---
*Generated by NEXUS Autonomous Continuous Learning Loop (success path) | Synced to [[NEXUS Update]]*
`;

      const localPath = path.join(this.engine.knowledgePath, `${title}.md`);
      await fs.ensureDir(path.dirname(localPath));
      await fs.writeFile(localPath, content, "utf8");

      if (this.engine.obsidianBridge && this.engine.obsidianBridge.isActive()) {
        const saved = await this.engine.obsidianBridge.saveRewrite(
          `${title}.md`,
          content,
          "Lessons",
        );
        if (saved) {
          this.log(
            `      🔗 Success knowledge synced to Obsidian Vault (NEXUS Update/Lessons/${title}.md)`,
            "success",
          );
        }
        if (this.engine.semanticEngine) {
          try {
            await this.engine.semanticEngine.buildGraphOnly({
              forceRebuild: true,
            });
          } catch (_) {}
        }
      }
      this.log(
        `      💾 Build-success knowledge persisted for ${projectName}`,
        "success",
      );
    } catch (e) {
      this.log(
        `      ⚠️ Success-knowledge write skipped: ${String(e.message).slice(0, 80)}`,
        "warning",
      );
    }
  }

  /**
   * Penanda waktu (YYYY-MM-DDTHH-mm-ss) yang aman untuk nama berkas.
   * Dipakai agar file lesson (Vault & memory/distilled) ditulis PER-SESI (baru),
   * bukan menimpa lesson sesi sebelumnya.
   */
  _lessonStamp() {
    return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  }

  /**
   * 🔄 TDD & Self-Correction Feedback Loop:
   * Executes PHPUnit / Artisan test on the project.
   * If any failure occurs:
   * 1. Diagnoses the failure with RootCauseAnalyzer
   * 2. Distills an actionable Lesson file to memory/distilled/
   * 3. Syncs the lesson directly to Obsidian Vault (NEXUS Update/Lessons/)
   * 4. Logs a self-correction training sample to 3 qwen/ for CUDA Colab fine-tuning.
   * On success: persists an architecture-snapshot knowledge note (see above).
   */
  async runTDDFeedbackLoop(projectPath) {
    const { execSync } = require("child_process");
    const projectName = path.basename(projectPath);
    this.log(
      `   🧪 [TDD Feedback Loop] Running automated test suite for ${projectName}...`,
      "info",
    );

    const artisanPath = path.join(projectPath, "artisan");
    if (!(await fs.pathExists(artisanPath))) {
      // R3: eksplisit "tidak berjalan" — gerbang agregat mencatatnya sebagai
      // bukti UNKNOWN (jujur), bukan lulus palsu karena tidak ada data.
      return {
        ran: false,
        passed: null,
        summary: "artisan tidak ada — test dilewati",
      };
    }

    let testOutput = "";
    let testPassed = false;

    try {
      // Run artisan test with brief output
      testOutput = execSync("php artisan test --stop-on-failure", {
        cwd: projectPath,
        encoding: "utf8",
        timeout: 30000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      testPassed = true;
      this.log(
        `      ✅ [TDD Success] All automated test assertions passed for ${projectName}!`,
        "success",
      );
    } catch (err) {
      testOutput =
        (err.stdout || "") + "\n" + (err.stderr || "") + "\n" + err.message;
      testPassed = false;
    }

    if (!testPassed && testOutput) {
      this.log(
        `      ⚠️ [TDD Failure Detected] Analyzing root cause & formulating lesson...`,
        "warning",
      );
      await this._formulateAndPersistLesson(
        projectName,
        projectPath,
        testOutput,
      );
    } else if (testPassed) {
      // Success path: capture an architecture snapshot so the Continuous
      // Learning vault is populated on green builds too, not only failures.
      await this._persistSuccessKnowledge(projectName, projectPath);
    }
    // R3: kembalikan bukti untuk agregasi (pemanggil lama mengabaikan return ini).
    return {
      ran: true,
      passed: testPassed,
      summary: testPassed
        ? "artisan test exit 0"
        : String(testOutput || "").slice(0, 200),
    };
  }

  async _formulateAndPersistLesson(
    projectName,
    projectPath,
    failureOutput,
    fixContext = {},
  ) {
    try {
      const coordinate = this.engine.rcAnalyzer
        ? this.engine.rcAnalyzer.analyze(failureOutput)
        : { file: "unknown", line: 0 };
      const timestamp = new Date().toISOString();
      const safeProject = projectName
        .replace(/[^a-zA-Z0-9_-]/g, "_")
        .toUpperCase();
      const category = fixContext.category || "TDD_FAILURE";
      const lessonStamp = this._lessonStamp();
      const lessonTitle = `NEXUS_LESSON_${safeProject}_${category}_${lessonStamp}`;

      // Clean snippet of error (max 1500 chars)
      const errorSnippet = (failureOutput || "").slice(0, 1500).trim();

      // Deep AI-assisted Post-Mortem reasoning
      let aiDiagnostic = null;
      try {
        const localAI = require("../LocalIntelligence");
        const prompt = `[SYSTEM: AUTONOMOUS POST-MORTEM WRITER]
The Laravel application encountered an error in project: ${projectName}.
CATEGORY: ${category}
ERROR LOG:
${errorSnippet}
${fixContext.targetFile ? `AFFECTED FILE: ${fixContext.targetFile}` : ""}

Analyze the root cause and provide:
1. Root Cause Summary (1 paragraph)
2. Technical Solution / Prevention Rule (with wikilinks like [[Laravel Models]], [[Database Migrations]], or [[Livewire State]])

OUTPUT ONLY clean markdown.`;

        aiDiagnostic = await localAI.generate(prompt, "generate_post_mortem");
      } catch (_) {
        // Fallback to static analysis
      }

      const lessonContent = `---
title: Lesson - ${safeProject} ${category}
tags: [lesson, laravel, self-learning, post-mortem, ${projectName.toLowerCase()}]
aliases: [${projectName} ${category} Fix]
---
# 🧠 Post-Mortem Lesson: ${projectName} (${category})
> **TIMESTAMP**: ${timestamp}
> **PROJECT**: [[${projectName}]]
> **TARGET**: \`${projectPath}\`
${fixContext.targetFile ? `> **AFFECTED FILE**: \`${fixContext.targetFile}\`\n` : ""}> **SEMANTIC TOPIC**: [[Laravel TALL Stack Architecture]]

---

### 🚨 Problem Statement & Diagnostic
Automated execution encountered a failure condition in **[[${projectName}]]**.

- **File Coordinate**: \`${coordinate.file}\` (Line: ${coordinate.line})
- **Raw Diagnostic Trace**:
\`\`\`text
${errorSnippet}
\`\`\`

---

### 🔍 Root Cause Analysis & Prevention
${
  aiDiagnostic && aiDiagnostic.length > 50
    ? aiDiagnostic.trim()
    : `
#### Diagnostic Insight
${coordinate.insight || "Failure detected during test assertions or runtime execution."}

#### Architectural Rules & Prevention
1. **Schema & Model Alignment**: Ensure model attributes correspond strictly with database migration column names and types in [[Laravel Models]].
2. **Relationship Bidirectionality**: Always verify foreign keys, cascading rules, and reverse bindings in [[Database Migrations]].
3. **Reactive State Binding**: Confirm Livewire wire:model and route model bindings point to valid DB entities in [[Livewire Components]].
`
}

---
*Generated by NEXUS Autonomous Continuous Learning Loop | Synced to [[NEXUS Update]] & Colab Training Dataset*
`;

      // 🧠 R4 EXPERIENCE RECORDER (opt-in NEXUS_REASONING=1): pelajaran hasil
      // post-mortem adalah HIPOTESIS — cap candidate + fingerprint, dan dedup:
      // cacat yang sama (ternormalisasi) tidak menumpuk lesson baru tiap run.
      // Flag OFF → konten lama ditulis apa adanya (byte-identik).
      const r4RC = require("../reasoning/ReasoningContract");
      let finalLessonContent = lessonContent;
      if (r4RC.isEnabled()) {
        try {
          const ER = require("../learning/ExperienceRecorder");
          const stamped = ER.stampCandidate(lessonContent, {
            project: projectName,
            category,
            error: errorSnippet,
          });
          if (stamped.capped) {
            // Dedup: sudah ada lesson candidate/verified dgn fingerprint sama di
            // knowledge lokal → jangan tulis kembaran; lesson lama yang membuktikan.
            const fg4 = require("fast-glob");
            const kin4 = this.engine.knowledgePath.replace(/\\/g, "/");
            const siblings = await fg4("**/NEXUS_LESSON_*.md", {
              cwd: kin4,
              onlyFiles: true,
            });
            let dupOf = null;
            for (const rel of siblings) {
              const c = await fs
                .readFile(path.join(this.engine.knowledgePath, rel), "utf8")
                .catch(() => "");
              if (ER.fmField(c, "lesson-fingerprint") === stamped.fingerprint) {
                dupOf = rel;
                break;
              }
            }
            if (dupOf) {
              this.log(
                `      ♻️ [R4] Lesson kembar dilewati (fingerprint ${stamped.fingerprint} sudah ada di ${path.basename(dupOf)}).`,
                "info",
              );
              return;
            }
            finalLessonContent = stamped.content;
            this.log(
              `      🧠 [R4] Lesson dicap candidate (fingerprint ${stamped.fingerprint}) — belum terverifikasi, tidak ikut retrieval.`,
              "info",
            );
          }
        } catch (r4Err) {
          this.log(
            `      ⚠️ [R4] Pen-capan candidate dilewati: ${r4Err.message}`,
            "warning",
          );
        }
      }

      // 1. Save to local memory/distilled/
      const localLessonPath = path.join(
        this.engine.knowledgePath,
        `${lessonTitle}.md`,
      );
      await fs.writeFile(localLessonPath, finalLessonContent, "utf8");
      this.log(
        `      💾 Lesson saved to local memory: ${lessonTitle}.md`,
        "success",
      );

      // 2. Save directly to Obsidian Vault in 'NEXUS Update/Lessons/'
      if (this.engine.obsidianBridge && this.engine.obsidianBridge.isActive()) {
        const savedVaultPath = await this.engine.obsidianBridge.saveRewrite(
          `${lessonTitle}.md`,
          finalLessonContent,
          "Lessons",
        );
        if (savedVaultPath) {
          this.log(
            `      🔗 Lesson synced to Obsidian Vault (NEXUS Update/Lessons/${lessonTitle}.md)`,
            "success",
          );
        }

        // 3. Incrementally update Knowledge Graph in real-time
        if (this.engine.semanticEngine) {
          try {
            await this.engine.semanticEngine.buildGraphOnly({
              forceRebuild: true,
            });
            this.log(
              `      🌐 Knowledge Graph re-indexed with new lesson in real-time.`,
              "info",
            );
          } catch (_) {}
        }
      }

      // 4. Append to Colab CUDA dataset in '3 qwen/' as correction training sample
      const bpVault = this.engine.obsidianBridge
        ? this.engine.obsidianBridge.getBlueprintVaultPath()
        : null;
      if (bpVault) {
        const qwenDir = path.join(bpVault, "3 qwen");
        await fs.ensureDir(qwenDir);
        const colabJsonl = path.join(
          qwenDir,
          "colab_cuda_training_dataset.jsonl",
        );
        const correctionSample =
          JSON.stringify({
            messages: [
              {
                role: "system",
                content:
                  "You are an elite Laravel TALL Stack Debugger and Architect.",
              },
              {
                role: "user",
                content: `The test suite failed for ${projectName} with error:\n${errorSnippet}\nDiagnose and explain how to fix.`,
              },
              {
                role: "assistant",
                content: `Here is the root cause analysis and architectural fix:\n${finalLessonContent}`,
              },
            ],
          }) + "\n";
        await fs
          .appendFile(colabJsonl, correctionSample, "utf8")
          .catch(() => {});
      }
    } catch (e) {
      this.log(`      ⚠️ Failed to formulate lesson: ${e.message}`, "warning");
    }
  }
}

module.exports = ExecutionPhase;
