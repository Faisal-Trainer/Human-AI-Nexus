const fs = require("fs");
const path = require("path");

const MANIFEST_PATH = path.join(__dirname, "manifest.json");

function validateScannerManifest({ manifestPath = MANIFEST_PATH, scannerDir = __dirname } = {}) {
  const errors = [];
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    return [`Cannot parse scanner manifest: ${error.message}`];
  }
  if (!doc || !Array.isArray(doc.scanners)) {
    return ["Manifest must contain a scanners array"];
  }

  const seen = new Set();
  for (const [index, entry] of doc.scanners.entries()) {
    const label = `scanners[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    if (typeof entry.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name)) {
      errors.push(`${label}.name must be a lowercase kebab-case identifier`);
    } else if (seen.has(entry.name)) {
      errors.push(`${label}.name duplicates '${entry.name}'`);
    } else {
      seen.add(entry.name);
    }

    if (typeof entry.entrypoint !== "string" || !entry.entrypoint.endsWith(".js")) {
      errors.push(`${label}.entrypoint must be a .js file`);
    } else {
      const resolved = path.resolve(scannerDir, entry.entrypoint);
      const rel = path.relative(path.resolve(scannerDir), resolved);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        errors.push(`${label}.entrypoint escapes scanner directory`);
      } else if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`${label}.entrypoint does not exist: ${entry.entrypoint}`);
      }
    }

    if (!Number.isInteger(entry.execution_timeout) || entry.execution_timeout <= 0) {
      errors.push(`${label}.execution_timeout must be a positive integer`);
    }
    if (typeof entry.output_schema !== "string" || !entry.output_schema.trim()) {
      errors.push(`${label}.output_schema must be a non-empty string`);
    }
    if (entry.llm === true) {
      if (typeof entry.llm_glob !== "string" || !entry.llm_glob.trim()) {
        errors.push(`${label}.llm_glob is required when llm is enabled`);
      } else if (entry.llm_glob.startsWith("/") || entry.llm_glob.includes("..")) {
        errors.push(`${label}.llm_glob must be project-relative and cannot traverse parents`);
      }
      if (entry.llm_max_files !== undefined && (!Number.isInteger(entry.llm_max_files) || entry.llm_max_files <= 0)) {
        errors.push(`${label}.llm_max_files must be a positive integer`);
      }
    }
    if (entry.llm_ledger_dir !== undefined) {
      if (typeof entry.llm_ledger_dir !== "string" || !entry.llm_ledger_dir.trim()) {
        errors.push(`${label}.llm_ledger_dir must be a non-empty relative path`);
      } else {
        const resolved = path.resolve(path.dirname(path.resolve(manifestPath)), "..", "..", "..", entry.llm_ledger_dir);
        const root = path.resolve(path.dirname(path.resolve(manifestPath)), "..", "..", "..");
        const rel = path.relative(root, resolved);
        if (path.isAbsolute(entry.llm_ledger_dir) || rel === ".." || rel.startsWith(`..${path.sep}`)) {
          errors.push(`${label}.llm_ledger_dir escapes repository root`);
        }
      }
    }
  }
  return errors;
}

if (require.main === module) {
  const errors = validateScannerManifest();
  if (errors.length) {
    console.error(`❌ Scanner manifest invalid (${errors.length} issue${errors.length === 1 ? "" : "s"}):`);
    for (const error of errors) console.error(` - ${error}`);
    process.exitCode = 1;
  } else {
    const doc = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    console.log(`✅ Scanner manifest valid: ${doc.scanners.length} scanner entries`);
  }
}

module.exports = validateScannerManifest;
