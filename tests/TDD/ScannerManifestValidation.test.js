const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const validate = require("../../agent/tools/scanners/validate-manifest");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-scanner-manifest-"));
try {
  const scannerDir = path.join(root, "scanners");
  fs.mkdirSync(scannerDir);
  fs.writeFileSync(path.join(scannerDir, "ok.js"), "module.exports = {};\n");
  const manifestPath = path.join(scannerDir, "manifest.json");
  const valid = {
    scanners: [{
      name: "ok-scanner",
      entrypoint: "ok.js",
      execution_timeout: 1000,
      output_schema: "findings[]",
      llm: true,
      llm_glob: "app/**/*.php",
      llm_max_files: 5,
      llm_ledger_dir: "memory/operational/gaps/ok",
    }],
  };
  fs.writeFileSync(manifestPath, JSON.stringify(valid));
  assert.deepStrictEqual(validate({ manifestPath, scannerDir }), [], "valid manifest passes");

  valid.scanners.push({ ...valid.scanners[0], entrypoint: "../escape.js", llm_glob: "../**/*", llm_ledger_dir: "../../outside" });
  fs.writeFileSync(manifestPath, JSON.stringify(valid));
  const errors = validate({ manifestPath, scannerDir });
  assert(errors.some((e) => e.includes("duplicates")), "duplicate IDs are rejected");
  assert(errors.some((e) => e.includes("escapes scanner directory")), "escaping entrypoint is rejected");
  assert(errors.some((e) => e.includes("llm_glob")), "parent-traversing glob is rejected");
  assert(errors.some((e) => e.includes("llm_ledger_dir escapes")), "escaping ledger path is rejected");
  console.log("✅ Scanner manifest validator accepts valid entries and rejects duplicate/escaping paths");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
