/**
 * 🧪 TDD Test Case: TDDValidator Validation
 * Target: agent/tools/TDDValidator.js
 */

const TDDValidator = require("../../agent/tools/TDDValidator");
const path = require("path");

async function runTest() {
  console.log("🚀 Running TDDValidator Validation Test...");
  const validator = new TDDValidator(process.cwd());

  // Case 1: Testing a file that is in TDD_LIST.md
  const result1 = await validator.validate(
    "documentation/docs/NEXUS_EXTERNAL_PIPELINE_RECAP.md",
  );
  console.log(
    `Test 1 (Exempted File): ${result1.allowed ? "✅ PASSED" : "❌ FAILED"} - ${result1.reason}`,
  );

  // Case 2: Testing a file that has no test and not in list
  const result2 = await validator.validate("cli.js");
  console.log(
    `Test 2 (Unauthorized Mod): ${!result2.allowed ? "✅ PASSED (Blocked as expected)" : "❌ FAILED"} - ${result2.reason}`,
  );
}

runTest().catch(console.error);
