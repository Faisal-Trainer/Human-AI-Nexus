const fs = require("fs");
const path = require("path");

const DEFAULT_ROOT = path.resolve(__dirname, "..", "..");
const ALLOWED_OUTPUT_SCHEMAS = new Set(["findings[]"]);
const SCANNER_HELPER_FILES = new Set(["validate-manifest.js"]);

const DEFAULT_SCANNER_TO_RULEBOOK = {
  "cyber-security": "security",
  "ux-engineer": "ux",
  "testing-e2e-scanner": "testing",
  "docs-coverage-scanner": "docs",
  "qa-page-health-scanner": "qa",
  "seo-analyzer": "seo",
};

/**
 * Try requiring a CommonJS module safely (for loadability verification).
 */
function canLoadModule(filePath) {
  try {
    require(filePath);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

/**
 * Collect runtime source text from core pipeline files to verify that declared
 * guard pipelines and function-kind guards are actually wired and invoked.
 */
function readRuntimeSources(rootPath) {
  const relFiles = [
    "agent/core/NexusEngine.js",
    "agent/core/phases/ImplementationPhase.js",
    "agent/core/phases/ExecutionPhase.js",
    "agent/core/phases/AuditPhase.js",
    "agent/core/phases/PlanningPhase.js",
    "agent/core/guards/index.js",
    "agent/core/guards/GuardRunner.js",
    "agent/core/office/OfficeServer.js",
    "agent/core/SandboxExecutor.js",
  ];
  const out = new Map();
  for (const rel of relFiles) {
    const abs = path.join(rootPath, rel);
    if (fs.existsSync(abs)) {
      out.set(rel, fs.readFileSync(abs, "utf8"));
    }
  }
  return out;
}

/**
 * Validate `agent/tools/scanners/manifest.json` against entrypoints, module names,
 * output schemas, rulebooks, and orphan files.
 */
function validateScannersContract(options = {}) {
  const rootPath = path.resolve(options.rootPath || DEFAULT_ROOT);
  const scannerDir = path.resolve(
    options.scannerDir || path.join(rootPath, "agent", "tools", "scanners"),
  );
  const manifestPath = path.resolve(
    options.manifestPath || path.join(scannerDir, "manifest.json"),
  );
  const loadModules = options.loadModules !== false;
  const checkOrphans = options.checkOrphans !== false;

  const errors = [];
  const warnings = [];
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return {
      errors: [`Cannot parse scanner manifest (${manifestPath}): ${err.message}`],
      warnings,
      entries: [],
    };
  }

  if (!doc || !Array.isArray(doc.scanners)) {
    return {
      errors: ["Scanner manifest must contain a 'scanners' array"],
      warnings,
      entries: [],
    };
  }

  let rulebookIds = new Set();
  try {
    const rb = require(path.join(rootPath, "agent", "tools", "lib", "rulebook"));
    if (Array.isArray(rb.RULEBOOK_IDS)) {
      rulebookIds = new Set(rb.RULEBOOK_IDS);
    }
  } catch (_) {
    /* optional when running with synthetic rootPath */
  }

  const seenNames = new Set();
  for (const [index, entry] of doc.scanners.entries()) {
    const label = `scanners[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${label} must be an object`);
      continue;
    }

    // 1. Unique ID & match with module filename
    if (
      typeof entry.name !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name)
    ) {
      errors.push(`${label}.name must be a lowercase kebab-case identifier`);
    } else if (seenNames.has(entry.name)) {
      errors.push(`${label}.name duplicates '${entry.name}'`);
    } else {
      seenNames.add(entry.name);
    }

    if (
      typeof entry.entrypoint !== "string" ||
      !entry.entrypoint.endsWith(".js")
    ) {
      errors.push(`${label}.entrypoint must be a .js file`);
    } else {
      const resolved = path.resolve(scannerDir, entry.entrypoint);
      const rel = path.relative(scannerDir, resolved);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        errors.push(`${label}.entrypoint escapes scanner directory`);
      } else if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`${label}.entrypoint does not exist: ${entry.entrypoint}`);
      } else {
        const modBase = path.basename(entry.entrypoint, ".js");
        if (entry.name && modBase !== entry.name) {
          errors.push(
            `${label}.name '${entry.name}' does not match module filename '${modBase}'`,
          );
        }
        if (loadModules) {
          const loadRes = canLoadModule(resolved);
          if (!loadRes.ok) {
            errors.push(
              `${label}.entrypoint failed to load (${entry.entrypoint}): ${loadRes.error}`,
            );
          }
        }
      }
    }

    // 2. Output schema & execution timeout
    if (
      !Number.isInteger(entry.execution_timeout) ||
      entry.execution_timeout <= 0
    ) {
      errors.push(`${label}.execution_timeout must be a positive integer`);
    }
    if (
      typeof entry.output_schema !== "string" ||
      !ALLOWED_OUTPUT_SCHEMAS.has(entry.output_schema.trim())
    ) {
      errors.push(
        `${label}.output_schema must be one of [${[...ALLOWED_OUTPUT_SCHEMAS].join(", ")}]`,
      );
    }

    // 3. Rulebook check for LLM-enabled scanners
    if (entry.llm === true) {
      if (typeof entry.llm_glob !== "string" || !entry.llm_glob.trim()) {
        errors.push(`${label}.llm_glob is required when llm is enabled`);
      } else if (entry.llm_glob.startsWith("/") || entry.llm_glob.includes("..")) {
        errors.push(
          `${label}.llm_glob must be project-relative and cannot traverse parents`,
        );
      }
      if (
        entry.llm_max_files !== undefined &&
        (!Number.isInteger(entry.llm_max_files) || entry.llm_max_files <= 0)
      ) {
        errors.push(`${label}.llm_max_files must be a positive integer`);
      }

      const expectedRulebook =
        entry.rulebook || DEFAULT_SCANNER_TO_RULEBOOK[entry.name] || null;
      if (!expectedRulebook) {
        errors.push(
          `${label} (${entry.name}) has llm:true but no rulebook mapping`,
        );
      } else if (rulebookIds.size > 0 && !rulebookIds.has(expectedRulebook)) {
        errors.push(
          `${label} (${entry.name}) references unknown rulebook '${expectedRulebook}'`,
        );
      }
    }

    if (entry.llm_ledger_dir !== undefined) {
      if (
        typeof entry.llm_ledger_dir !== "string" ||
        !entry.llm_ledger_dir.trim()
      ) {
        errors.push(`${label}.llm_ledger_dir must be a non-empty relative path`);
      } else {
        const resolved = path.resolve(rootPath, entry.llm_ledger_dir);
        const rel = path.relative(rootPath, resolved);
        if (
          path.isAbsolute(entry.llm_ledger_dir) ||
          rel === ".." ||
          rel.startsWith(`..${path.sep}`)
        ) {
          errors.push(`${label}.llm_ledger_dir escapes repository root`);
        }
      }
    }
  }

  // 4. Orphan scanner files check
  if (checkOrphans && fs.existsSync(scannerDir)) {
    const diskFiles = fs
      .readdirSync(scannerDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith(".js"))
      .map((d) => d.name)
      .filter((n) => !SCANNER_HELPER_FILES.has(n));
    const registeredEntrypoints = new Set(
      doc.scanners.map((s) => s && s.entrypoint).filter(Boolean),
    );
    for (const file of diskFiles) {
      if (!registeredEntrypoints.has(file)) {
        errors.push(
          `Orphan scanner file '${file}' is not registered in scanners/manifest.json`,
        );
      }
    }
  }

  return { errors, warnings, entries: doc.scanners };
}

/**
 * Validate `agent/core/guards/guard-manifest.json` against guard modules,
 * unique IDs, invoked pipelines, and orphan guard definitions.
 */
function validateGuardsContract(options = {}) {
  const rootPath = path.resolve(options.rootPath || DEFAULT_ROOT);
  const guardDir = path.resolve(
    options.guardDir || path.join(rootPath, "agent", "core", "guards"),
  );
  const manifestPath = path.resolve(
    options.manifestPath || path.join(guardDir, "guard-manifest.json"),
  );
  const loadModules = options.loadModules !== false;
  const checkRuntime = options.checkRuntime !== false;

  const errors = [];
  const warnings = [];
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return {
      errors: [`Cannot parse guard manifest (${manifestPath}): ${err.message}`],
      warnings,
      entries: [],
    };
  }

  if (!doc || !Array.isArray(doc.guards)) {
    return {
      errors: ["Guard manifest must contain a 'guards' array"],
      warnings,
      entries: [],
    };
  }

  const runtimeSources = checkRuntime ? readRuntimeSources(rootPath) : new Map();
  const combinedRuntime = [...runtimeSources.values()].join("\n");

  const fileContents = new Map();
  const seenIds = new Set();
  const loadedFiles = new Set();

  for (const [index, entry] of doc.guards.entries()) {
    const label = `guards[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${label} must be an object`);
      continue;
    }

    // 1. Unique ID
    if (
      typeof entry.id !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)
    ) {
      errors.push(`${label}.id must be a lowercase kebab-case identifier`);
    } else if (seenIds.has(entry.id)) {
      errors.push(`${label}.id duplicates '${entry.id}'`);
    } else {
      seenIds.add(entry.id);
    }

    // 2. Entrypoint file exists & loadable
    if (typeof entry.file !== "string" || !entry.file.endsWith(".js")) {
      errors.push(`${label}.file must be a .js file`);
    } else {
      const resolved = path.resolve(guardDir, entry.file);
      const rel = path.relative(guardDir, resolved);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        errors.push(`${label}.file escapes guards directory`);
      } else if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`${label}.file does not exist: ${entry.file}`);
      } else {
        if (!fileContents.has(entry.file)) {
          fileContents.set(entry.file, fs.readFileSync(resolved, "utf8"));
        }
        if (loadModules && !loadedFiles.has(resolved)) {
          loadedFiles.add(resolved);
          const loadRes = canLoadModule(resolved);
          if (!loadRes.ok) {
            errors.push(
              `${label}.file failed to load (${entry.file}): ${loadRes.error}`,
            );
          }
        }

        // Check guard ID is defined in its module or recorded in runtime
        const modSrc = fileContents.get(entry.file) || "";
        const camelId = entry.id.replace(/-([a-z0-9])/g, (_, c) =>
          c.toUpperCase(),
        );
        if (entry.kind === "guard") {
          const idPattern = new RegExp(`id\\s*:\\s*["']${entry.id}["']`);
          if (!idPattern.test(modSrc)) {
            errors.push(
              `${label} (kind:'guard') id '${entry.id}' not found as 'id: "${entry.id}"' in ${entry.file}`,
            );
          }
        } else if (entry.kind === "function") {
          const idRef = new RegExp(`["']${entry.id}["']`);
          const pipeRef =
            typeof entry.pipeline === "string" && entry.pipeline.trim()
              ? new RegExp(
                  `["']${entry.pipeline.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`,
                )
              : null;
          if (
            checkRuntime &&
            !idRef.test(modSrc) &&
            !idRef.test(combinedRuntime) &&
            !(pipeRef && pipeRef.test(combinedRuntime))
          ) {
            errors.push(
              `${label} (kind:'function') id '${entry.id}' is not referenced in ${entry.file} or runtime pipelines`,
            );
          }
        } else {
          errors.push(`${label}.kind must be 'guard' or 'function'`);
        }

        // 3. Pipeline is non-empty and wired in runtime / guard modules
        if (typeof entry.pipeline !== "string" || !entry.pipeline.trim()) {
          errors.push(`${label}.pipeline must be a non-empty string`);
        } else if (checkRuntime) {
          const escaped = entry.pipeline.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const pipeRe = new RegExp(`["']${escaped}["']`);
          const idRe = new RegExp(`["']${entry.id}["']`);
          const camelRe = new RegExp(`\\b${camelId}\\b`);
          if (
            !pipeRe.test(combinedRuntime) &&
            !pipeRe.test(modSrc) &&
            !idRe.test(combinedRuntime) &&
            !camelRe.test(combinedRuntime)
          ) {
            errors.push(
              `${label} (${entry.id}) pipeline '${entry.pipeline}' is not called in runtime`,
            );
          }
        }
      }
    }
    if (typeof entry.pipeline !== "string" || !entry.pipeline.trim()) {
      errors.push(`${label}.pipeline must be a non-empty string`);
    }
  }

  // 4. Reverse check: every `id: "..."` guard object in guards/*.js must be in guard-manifest.json
  if (fs.existsSync(guardDir)) {
    const guardFiles = fs
      .readdirSync(guardDir, { withFileTypes: true })
      .filter(
        (d) =>
          d.isFile() &&
          d.name.endsWith(".js") &&
          ![
            "index.js",
            "GuardRunner.js",
            "registry.js",
            "utils.js",
            "crud-rules.js",
          ].includes(d.name),
      )
      .map((d) => d.name);

    for (const gf of guardFiles) {
      const src =
        fileContents.get(gf) ||
        fs.readFileSync(path.join(guardDir, gf), "utf8");
      const matches = src.matchAll(/\bid\s*:\s*["']([a-z0-9-]+)["']/g);
      for (const m of matches) {
        if (!seenIds.has(m[1])) {
          errors.push(
            `Orphan guard object id '${m[1]}' in ${gf} is not registered in guard-manifest.json`,
          );
        }
      }
    }
  }

  return { errors, warnings, entries: doc.guards };
}

/**
 * Verify that Manifest, UI (OfficeServer), and Runtime (AuditPhase, SandboxExecutor,
 * guards/registry) all read from the same canonical manifest files without diverging.
 */
function validateCrossSurfaceAlignment(options = {}) {
  const rootPath = path.resolve(options.rootPath || DEFAULT_ROOT);
  const errors = [];
  const runtimeSources = readRuntimeSources(rootPath);

  const checks = [
    {
      file: "agent/core/phases/AuditPhase.js",
      pattern: /manifest\.json/,
      msg: "AuditPhase.js must read scanners from scanners/manifest.json",
    },
    {
      file: "agent/core/SandboxExecutor.js",
      pattern: /manifest\.json/,
      msg: "SandboxExecutor.js must enforce allowlist from scanners/manifest.json",
    },
    {
      file: "agent/core/office/OfficeServer.js",
      pattern: /manifest\.json/,
      msg: "OfficeServer.js UI must read scanners from scanners/manifest.json",
    },
    {
      file: "agent/core/office/OfficeServer.js",
      pattern: /guards/,
      msg: "OfficeServer.js UI must read guards from guard registry/manifest",
    },
  ];

  for (const c of checks) {
    const src = runtimeSources.get(c.file);
    if (!src) {
      errors.push(`Missing runtime/UI file for alignment check: ${c.file}`);
    } else if (!c.pattern.test(src)) {
      errors.push(c.msg);
    }
  }

  return { errors };
}

/**
 * Run full contract validation across scanners, guards, and runtime/UI alignment.
 */
function validateAllManifestContracts(options = {}) {
  const scanners = validateScannersContract(options);
  const guards = validateGuardsContract(options);
  const alignment =
    options.checkAlignment !== false
      ? validateCrossSurfaceAlignment(options)
      : { errors: [] };

  const errors = [...scanners.errors, ...guards.errors, ...alignment.errors];
  const warnings = [...scanners.warnings, ...guards.warnings];

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      scanners: scanners.entries.length,
      guards: guards.entries.length,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
  };
}

if (require.main === module) {
  const res = validateAllManifestContracts();
  if (!res.ok) {
    console.error(
      `❌ Manifest contract validation failed (${res.summary.errorCount} error(s)):`,
    );
    for (const e of res.errors) console.error(` - ${e}`);
    process.exitCode = 1;
  } else {
    console.log(
      `✅ Manifest contracts valid: ${res.summary.scanners} scanners, ${res.summary.guards} guards (runtime + UI aligned)`,
    );
  }
}

module.exports = {
  validateScannersContract,
  validateGuardsContract,
  validateCrossSurfaceAlignment,
  validateAllManifestContracts,
  ALLOWED_OUTPUT_SCHEMAS,
};
