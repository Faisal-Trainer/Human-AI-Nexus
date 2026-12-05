/**
 * 🧪 TDD Tests: Prioritas 2 — Manifest Contract & Runtime Alignment Validator
 *
 * Memverifikasi:
 *  1. Kontrak live repo (7 scanners, 85 guards, runtime & Office UI alignment) lulus 100%.
 *  2. Entrypoint yang hilang atau gagal dimuat (syntax/require error) ditolak.
 *  3. ID duplikat atau ketidakcocokan ID vs nama modul ditolak.
 *  4. Guard dengan pipeline yang tidak pernah dipanggil di runtime ditolak.
 *  5. Scanner dengan output_schema tidak valid atau llm:true tanpa rulebook ditolak.
 *  6. Ketidakcocokan antara manifest, UI (OfficeServer), dan runtime terdeteksi.
 */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  validateScannersContract,
  validateGuardsContract,
  validateCrossSurfaceAlignment,
  validateAllManifestContracts,
} = require("../../agent/core/ManifestContractValidator");

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function main() {
  console.log("\n🧪 Testing ManifestContractValidator...\n");

  // ── 1. Live repository contract check ────────────────────────────────────
  const live = validateAllManifestContracts();
  check(
    `Live repo manifest contracts valid (${live.summary.scanners} scanners, ${live.summary.guards} guards)`,
    live.ok === true && live.errors.length === 0,
    live.errors.join("; "),
  );

  // ── 2. Synthetic broken scanner manifest ─────────────────────────────────
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-contract-"));
  try {
    const sDir = path.join(tmp, "scanners");
    fs.mkdirSync(sDir, { recursive: true });
    fs.writeFileSync(path.join(sDir, "alpha-scan.js"), "module.exports = {};\n");
    fs.writeFileSync(
      path.join(sDir, "broken-scan.js"),
      "const x = (;\n", // syntax error
    );
    fs.writeFileSync(path.join(sDir, "orphan-scan.js"), "module.exports = {};\n");

    const sManifest = path.join(sDir, "manifest.json");
    fs.writeFileSync(
      sManifest,
      JSON.stringify({
        scanners: [
          {
            name: "alpha-scan",
            entrypoint: "wrong-name.js", // missing + mismatch
            execution_timeout: 5000,
            output_schema: "unknown[]", // invalid schema
            llm: true,
            llm_glob: "app/**/*.php", // no rulebook mapping
          },
          {
            name: "broken-scan",
            entrypoint: "broken-scan.js", // fails to load
            execution_timeout: 5000,
            output_schema: "findings[]",
          },
        ],
      }),
    );

    const sRes = validateScannersContract({
      rootPath: tmp,
      scannerDir: sDir,
      manifestPath: sManifest,
      loadModules: true,
      checkOrphans: true,
    });
    check(
      "Scanner: menolak entrypoint hilang",
      sRes.errors.some((e) => e.includes("does not exist")),
    );
    check(
      "Scanner: menolak modul yang gagal dimuat (syntax error)",
      sRes.errors.some((e) => e.includes("failed to load")),
    );
    check(
      "Scanner: menolak output_schema tidak dikenal",
      sRes.errors.some((e) => e.includes("output_schema")),
    );
    check(
      "Scanner: menolak llm:true tanpa rulebook",
      sRes.errors.some((e) => e.includes("no rulebook mapping")),
    );
    check(
      "Scanner: mendeteksi file scanner yatim yang tidak terdaftar di manifest",
      sRes.errors.some((e) => e.includes("Orphan scanner file 'orphan-scan.js'")),
    );

    // ── 3. Synthetic broken guard manifest ─────────────────────────────────
    const gDir = path.join(tmp, "guards");
    fs.mkdirSync(gDir, { recursive: true });
    fs.writeFileSync(
      path.join(gDir, "sample.js"),
      `const g1 = { id: "g-one", run: () => {} };
const gOrphan = { id: "g-orphan", run: () => {} };
module.exports = { g1, gOrphan };\n`,
    );
    const gManifest = path.join(gDir, "guard-manifest.json");
    fs.writeFileSync(
      gManifest,
      JSON.stringify({
        guards: [
          {
            id: "g-one",
            file: "sample.js",
            pipeline: "NEVER_CALLED_PIPELINE",
            kind: "guard",
          },
          {
            id: "g-one", // duplicate
            file: "sample.js",
            pipeline: "NEVER_CALLED_PIPELINE",
            kind: "guard",
          },
          {
            id: "g-missing-in-mod",
            file: "sample.js",
            pipeline: "NEVER_CALLED_PIPELINE",
            kind: "guard",
          },
        ],
      }),
    );

    const gRes = validateGuardsContract({
      rootPath: tmp,
      guardDir: gDir,
      manifestPath: gManifest,
      loadModules: true,
      checkRuntime: true,
    });
    check(
      "Guard: menolak ID duplikat",
      gRes.errors.some((e) => e.includes("duplicates 'g-one'")),
    );
    check(
      "Guard: menolak ID yang tidak ada di modul guard",
      gRes.errors.some((e) => e.includes("id 'g-missing-in-mod' not found")),
    );
    check(
      "Guard: menolak pipeline yang tidak pernah dipanggil di runtime",
      gRes.errors.some((e) => e.includes("pipeline 'NEVER_CALLED_PIPELINE' is not called")),
    );
    check(
      "Guard: mendeteksi guard object yatim yang belum masuk manifest",
      gRes.errors.some((e) => e.includes("Orphan guard object id 'g-orphan'")),
    );

    // ── 4. Cross-surface alignment failure detection ───────────────────────
    const alignRes = validateCrossSurfaceAlignment({ rootPath: tmp });
    check(
      "Alignment: mendeteksi file runtime/UI yang hilang atau menyimpang",
      alignRes.errors.length >= 3,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(
    `\n📊 ManifestContractValidation.test.js: ${failures === 0 ? "ALL PASSED" : `${failures} FAILED`}`,
  );
  process.exit(failures ? 1 : 0);
}

main();
