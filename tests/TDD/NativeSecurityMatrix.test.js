"use strict";

/**
 * 🧪 TDD: Phase 4.2 — Matriks Uji Keamanan Dinamis (10 Skenario PHPUnit + SQLite :memory:)
 */

const {
  runDynamicSecurityMatrix,
} = require("../../agent/core/evaluation/DynamicSecurityHarness");

async function main() {
  console.log("🔐 Phase 4.2 — Menjalankan 10 skenario uji keamanan dinamis (PHPUnit + SQLite :memory:)...");
  const res = await runDynamicSecurityMatrix({ timeoutMs: 90000 });
  console.log(res.output.trim());
  if (!res.ok || res.tests < 10) {
    console.error(`❌ Dynamic security matrix failed (tests=${res.tests}, assertions=${res.assertions})`);
    process.exit(1);
  }
  console.log(`\n✅ Dynamic Security Matrix LULUS: ${res.tests} tests, ${res.assertions} assertions (SQLite :memory:)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
