/**
 * 🧪 TDD Fixtures: agent/tools/lib/auditSectionTargets — pemetaan `nexus audit --section N`.
 *
 * Kunci logika PURE (tanpa engine/LLM): section katalog → daftar sandbox yang
 * ada (untuk diaudit) + yang belum di-sandbox (SKIP + notice, bukan hard error).
 * Plus assert wiring `case "audit"` di main.js memakai helper + tetap menjaga
 * jalur target tunggal. Tidak menjalankan audit sungguhan.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  resolveSectionTargets,
} = require("../../agent/tools/lib/auditSectionTargets");

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

async function main() {
  // Fixture catalog + tmp sandboxes dir (tidak menyentuh tests/sandboxes nyata).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-audit-sec-"));
  const catalog = {
    1: {
      label: "Fundamental CRUD & Auth",
      projects: ["alpha-app", "beta-app", "gamma-app"],
    },
    2: { projects: ["kosong-saja"] },
    9: { label: "Section 9", projects: [] },
  };
  fs.mkdirSync(path.join(tmp, "alpha-app"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "gamma-app"), { recursive: true });
  // beta-app sengaja TIDAK dibuat → dianggap belum di-sandbox.

  // ── 1. Section valid: existing vs missing, skip (bukan error) ─────────────
  const r1 = await resolveSectionTargets(catalog, 1, tmp);
  check("sec1: tanpa error", !r1.error);
  check("sec1: section dinormalisasi string", r1.section === "1");
  check(
    "sec1: label diambil dari katalog",
    r1.label === "Fundamental CRUD & Auth",
  );
  check(
    "sec1: 2 existing (alpha,gamma)",
    r1.existing.length === 2 &&
      r1.existing.every((t) => /[\\/](alpha|gamma)-app$/.test(t.dir)),
  );
  check(
    "sec1: 1 missing (beta) — skip bukan error",
    r1.missing.length === 1 && r1.missing[0] === "beta-app",
  );
  check(
    "sec1: nama existing benar & terurut",
    r1.existing.map((t) => t.name).join(",") === "alpha-app,gamma-app",
  );

  // ── 2. Section tanpa label → fallback "Section N" ─────────────────────────
  const r2 = await resolveSectionTargets(catalog, 2, tmp);
  check("sec2: fallback label 'Section 2'", r2.label === "Section 2");
  check(
    "sec2: project tak ada folder → semua missing",
    r2.existing.length === 0 && r2.missing[0] === "kosong-saja",
  );

  // ── 3. Section kosong projects → existing & missing hampa ─────────────────
  const r3 = await resolveSectionTargets(catalog, 9, tmp);
  check(
    "sec9: existing [] & missing []",
    r3.existing.length === 0 && r3.missing.length === 0,
  );

  // ── 4. Section di luar katalog → error 1-10 ───────────────────────────────
  const r4 = await resolveSectionTargets(catalog, 99, tmp);
  check("sec99: error katalog", !!r4.error && /1-10/.test(r4.error));
  check("sec99: tidak ada existing saat error", !r4.existing);

  // ── 5. section angka & string diperlakukan sama ───────────────────────────
  const rNum = await resolveSectionTargets(catalog, 1, tmp);
  const rStr = await resolveSectionTargets(catalog, "1", tmp);
  check(
    "nomor vs string identik",
    JSON.stringify(rNum) === JSON.stringify(rStr),
  );

  fs.rmSync(tmp, { recursive: true, force: true });

  // ── 6. Wiring main.js case "audit" ────────────────────────────────────────
  const mainSrc = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "main.js"),
    "utf8",
  );
  const auditBlock = (() => {
    const i = mainSrc.indexOf('case "audit"');
    return i === -1 ? "" : mainSrc.slice(i, i + 3200);
  })();
  check(
    'case "audit" mengenali --section',
    /indexOf\("--section"\)/.test(auditBlock),
  );
  check(
    "case audit pakai resolveSectionTargets",
    /resolveSectionTargets/.test(auditBlock),
  );
  check(
    "case audit baca katalog sandbox",
    /sandbox-projects-catalog/.test(auditBlock),
  );
  check(
    "case audit tetap punya jalur target tunggal",
    /engine\.audit\(targetPath\)/.test(auditBlock),
  );
  check(
    "case audit loop engine.audit per target",
    /for \(const t of res\.existing\)/.test(auditBlock) &&
      /engine\.audit\(t\.dir\)/.test(auditBlock),
  );

  if (failures > 0) {
    console.error(`\n❌ AuditSection fixtures: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log(
    "\n✅ AuditSection fixtures: all checks passed (nexus audit --section N)",
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
