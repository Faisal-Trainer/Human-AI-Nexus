const fs = require("fs-extra");
const path = require("path");
const ledger = require("../lib/ledgerBucket");
const {
  MIN_DOMAIN_MODELS,
  MIN_COLUMNS_PER_MODEL,
  countDomainModels,
} = require("../../core/blueprintHints");
const {
  findPlaceholderLeaks,
  INSTRUCTION_LEAK_RE,
  validateAccessControl,
} = require("../../core/guards/blueprint");

/**
 * Blueprint Scanner — v0.1 (advisory, deterministik, nol-LLM, nol-mutasi).
 *
 * Kenapa ada: gerbang mutu blueprint (`NexusEngine.blueprintApp`) bersifat
 * WRITE-PATH — ia hanya menambal/menolak saat blueprint DIBUAT/di-regen. Akibatnya
 * 100 cache lama di `memory/operational/blueprints/` tak pernah dipindai ulang;
 * cacat yang lolos sebelum guard aktif tak terlihat lagi. Scanner ini menutup celah
 * "menoleh ke belakang" itu: membaca cache yang SUDAH ada dan MELAPORKAN temuan.
 *
 * "Scanner yang isinya guard": tiap checktype di sini MEMAKAI PREDIKAT GUARD YANG
 * SAMA (isThin/Shallow, findPlaceholderLeaks, INSTRUCTION_LEAK_RE, model-tanpa-
 * schema) — semua FP-free + deterministik + idempoten. Tapi scanner ini TETAP
 * advisory: dia HANYA melapor ke gap ledger, tidak pernah menulis/menambal cache.
 * Perbaikan didelegasikan ke gerbang tulis (saat regen) atau repair offline
 * (`scripts/repair-blueprint-cache.js --apply`, zero-LLM). Garis determinisme itu
 * yang memisahkan "scanner boleh bekerja cara guard" dari "bot judgment = lapor saja".
 *
 * Kontrak scanner NEXUS (sama persis dgn ux-engineer/cs/seo/dst):
 *   scan(targetPath, { root? }) -> findings[]  (≤10)
 * Unit-nya SATU project: nama project = basename targetPath; kita buka cache
 * `<root>/memory/operational/blueprints/<project>.json`. Saat sapuan penuh
 * (sandbox/audit lintas project) dijalankan, ledger terisi semua project — sama
 * seperti bucket gaps lain yang hanya mencerminkan project yang discan.
 */

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const BLUEPRINT_DIR_REL = path.join("memory", "operational", "blueprints");
const GAP_DIR_REL = path.join("memory", "operational", "gaps", "blueprint");
const LEDGER_JSONL_REL = path.join(GAP_DIR_REL, "ledger.jsonl");
const LEDGER_MD_REL = path.join(GAP_DIR_REL, "gaps.md");

// Semua checktype deterministik, dipetakan ke gerbang tulis yang setara.
const CHECKS = [
  {
    kind: "bp-missing-schema",
    label: "Model tanpa schema (Kelas A)",
    severity: "WARNING",
    blocksShape: true, // gerbang tulis menolaknya (hard) → tak akan ter-cache baru
  },
  {
    kind: "bp-placeholder-leak",
    label: "Token SLOT `<<…>>` tersisa",
    severity: "WARNING",
    blocksShape: true,
  },
  {
    kind: "bp-prompt-leak",
    label: "Description memuat teks instruksi (Kelas B)",
    severity: "WARNING",
    blocksShape: false,
  },
  {
    kind: "bp-empty-description",
    label: "Description kosong",
    severity: "INFO",
    blocksShape: false,
  },
  {
    kind: "bp-thin-models",
    label: "Model domain tipis (< MIN)",
    severity: "INFO",
    blocksShape: false,
  },
  {
    kind: "bp-shallow-columns",
    label: "Kolom dangkal (< MIN_COLUMNS)",
    severity: "INFO",
    blocksShape: false,
  },
  {
    kind: "legacy_access_control",
    label: "Format akses kontrol lama (perlu migrasi eksplisit ke access_control)",
    severity: "WARNING",
    blocksShape: false,
  },
  {
    kind: "bp-invalid-access-control",
    label: "Kontrak access_control tidak valid",
    severity: "WARNING",
    blocksShape: true,
  },
];

const REPAIR_HINT =
  "Ditambal otomatis oleh gerbang tulis saat regen (`nexus blueprint --all --only <nama> --regenerate`), atau zero-LLM: `node scripts/repair-blueprint-cache.js --apply`.";

/** Ambil entri schema untuk satu model (cocokkan nama persis; fallback case-insensitive). */
function schemaFor(schema, modelName) {
  if (schema && Object.prototype.hasOwnProperty.call(schema, modelName)) {
    return schema[modelName];
  }
  const low = String(modelName).toLowerCase();
  for (const k of Object.keys(schema || {})) {
    if (String(k).toLowerCase() === low) return schema[k];
  }
  return undefined;
}

/**
 * Jalankan keenam predikat deterministik atas satu blueprint. Mengembalikan
 * daftar gap (bentuk ledger) — tanpa efek samping ke blueprint (murni baca).
 * @param {any} bp blueprint hasil parse
 * @param {string} cacheRel path relatif cache ( utk kolom "files" )
 * @returns {any[]} gaps
 */
function analyzeBlueprint(bp, cacheRel) {
  const models = Array.isArray(bp.models) ? bp.models : [];
  const schema = bp.schema && typeof bp.schema === "object" ? bp.schema : {};
  const desc = typeof bp.description === "string" ? bp.description.trim() : "";
  const gaps = [];

  // 1. Kelas A — model declares tapi skemanya hilang/kosong.
  const noSchema = models.filter((m) => {
    const s = schemaFor(schema, m);
    return !s || typeof s !== "object" || Object.keys(s).length === 0;
  });
  if (noSchema.length) {
    gaps.push({
      kind: "bp-missing-schema",
      severity: "WARNING",
      files: noSchema.slice(0, 50),
      evidence: `${noSchema.length} model tanpa schema: ${noSchema.slice(0, 5).join(", ")}`,
      reason:
        "Setiap nama di `models[]` wajib punya entri `schema` non-kosong; tanpa itu migrasi/seeder tak bisa dibentuk. Ini ditolak keras (HARD) oleh gerbang tulis untuk blueprint baru, tapi cache lama bisa masih menyimpannya.",
      suggestion: REPAIR_HINT,
    });
  }

  // 2. Token SLOT `<<…>>` belum tersubstitusi.
  const leaks = findPlaceholderLeaks(bp);
  if (leaks.length) {
    gaps.push({
      kind: "bp-placeholder-leak",
      severity: "WARNING",
      files: leaks.slice(0, 50),
      evidence: `${leaks.length} lokasi masih menyimpan token SLOT`,
      reason:
        "Token `<<domain>>`/`<<PrimaryModel>>` dari contoh struktur prompt tersalin mentah ke nilai nyata. `blueprintPlaceholderGuard` mensubstitusi deterministik saat tulis; residu di cache lama berarti ia dibuat sebelum guard aktif.",
      suggestion: REPAIR_HINT,
    });
  }

  // 3. Kelas B — description memuat teks instruksi prompt.
  if (desc && INSTRUCTION_LEAK_RE.test(desc)) {
    gaps.push({
      kind: "bp-prompt-leak",
      severity: "WARNING",
      files: [cacheRel],
      evidence: desc.slice(0, 80),
      reason:
        "`description` terisi potongan instruksi (“analyze the following…”, “you are an AI…”) alih-alih ringkasan aplikasi — model kecil menyalin payung prompt ke keluaran. `blueprintMetadataGuard` menggantinya kanonik saat tulis.",
      suggestion: REPAIR_HINT,
    });
  } else if (!desc) {
    // 4. description kosong (dan bukan bocor) → isi kanonik.
    gaps.push({
      kind: "bp-empty-description",
      severity: "INFO",
      files: [cacheRel],
      evidence: "(description kosong)",
      reason:
        "Blueprint tanpa `description` menyulitkan reader manusia dan prompt hilir. `blueprintMetadataGuard` mengisi kalimat kanonik saat tulis.",
      suggestion: REPAIR_HINT,
    });
  }

  // 5. Jumlah model domain tipis (JUMLAH, bukan kedalaman).
  const domainCount = countDomainModels(bp);
  if (domainCount < MIN_DOMAIN_MODELS) {
    gaps.push({
      kind: "bp-thin-models",
      severity: "INFO",
      files: models.slice(0, 50),
      evidence: `${domainCount} model domain (< ${MIN_DOMAIN_MODELS})`,
      reason:
        "Blueprint dengan < 3 model domain biasanya terlalu cetek untuk jadi aplikasi utuh (satu model + User saja belum cukup). Ini SOFT flag (bukan cacat), menandakan mutu generate rendah.",
      suggestion:
        "Regen dengan LLM agar model domain lebih kaya: `nexus blueprint --all --only <nama> --regenerate`.",
    });
  }

  // 6. Kedalaman — model dengan 1..(MIN_COLUMNS-1) kolom (irisan dgn Kelas A: 0 kolom).
  const shallow = models.filter((m) => {
    const s = schemaFor(schema, m);
    const n = s && typeof s === "object" ? Object.keys(s).length : 0;
    return n > 0 && n < MIN_COLUMNS_PER_MODEL;
  });
  if (shallow.length) {
    gaps.push({
      kind: "bp-shallow-columns",
      severity: "INFO",
      files: shallow.slice(0, 50),
      evidence: `${shallow.length} model berkolom < ${MIN_COLUMNS_PER_MODEL}: ${shallow.slice(0, 5).join(", ")}`,
      reason:
        "Model yang punya schema tapi kolomnya di bawah ambang kedalaman menandakan struktur data belum cukup kaya (mis. hanya 3 kolom). `isShallowBlueprint` membidik ini untuk `--shallow`.",
      suggestion:
        "Perkaya kolom domain via regen: `nexus blueprint --all --only <nama> --regenerate --shallow`.",
    });
  }

  // 7. Phase 1: Legacy access control (D2) & invalid access_control contract
  const acCheck = validateAccessControl(bp);
  if (acCheck.isLegacy) {
    gaps.push({
      kind: "legacy_access_control",
      severity: "WARNING",
      files: [cacheRel],
      evidence: acCheck.legacyReasons.slice(0, 3).join("; "),
      reason:
        "Blueprint memakai format lama (`security_policies` / `resources[]`) alih-alih `access_control`. Dinormalisasi otomatis in-memory saat dibaca, tetapi disarankan migrasi eksplisit.",
      suggestion:
        "Tambahkan blok `access_control` standar dengan `has_admin_panel`, `admin_prefix`, dan `roles.{role, access, permissions, scope}`.",
    });
  }
  if (!acCheck.ok) {
    gaps.push({
      kind: "bp-invalid-access-control",
      severity: "WARNING",
      files: [cacheRel],
      evidence: acCheck.issues.slice(0, 3).join("; "),
      reason:
        "Blok `access_control` melanggar kontrak RoleClass (D1/admin_panel/scope).",
      suggestion:
        "Pastikan jika `has_admin_panel: true` ada role dengan `access.admin_panel === true`, key `permissions`/`scope` memakai snake_case jamak sesuai model, dan `scope` hanya `all|own|assigned`.",
    });
  }

  return gaps;
}

/**
 * @param {string} targetPath direktori project yang sedang diaudit
 * @param {{root?:string, project?:string}} [options]
 */
async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const at = new Date().toISOString();
  const project =
    options.project ||
    path.basename(String(targetPath || "").replace(/[\\/]+$/, ""));
  const cacheRel = path.join(BLUEPRINT_DIR_REL, `${project}.json`);
  const cacheAbs = path.join(root, cacheRel);

  // Tanpa cache blueprint = project ini tak pernah di-generate → BUKAN cacat.
  if (!(await fs.pathExists(cacheAbs))) {
    return [
      {
        severity: "SUCCESS",
        message: `Tidak ada cache blueprint untuk "${project}" (bukan cacat — scanner hanya menilai project yang pernah di-generate).`,
        file: cacheRel,
      },
    ];
  }

  let bp;
  try {
    bp = await fs.readJson(cacheAbs);
  } catch (e) {
    // Cache korup/ tidak-ter-parse: fakta keras, laporkan + arsipkan gap lama project ini.
    const corruptGaps = [
      {
        kind: "bp-unreadable",
        severity: "CRITICAL",
        files: [cacheRel],
        evidence: String(e.message).slice(0, 120),
        reason:
          "Berkas cache blueprint tidak bisa dibaca sebagai JSON — kemungkinan rusak/terpotong. Regen project ini untuk membangunnya kembali.",
        suggestion: `nexus blueprint --all --only ${project} --regenerate`,
      },
    ];
    return reportToLedger({ root, project, at, gaps: corruptGaps });
  }

  const gaps = analyzeBlueprint(bp, cacheRel);
  return reportToLedger({ root, project, at, gaps, bp });
}

/**
 * Rekonsiliasi gap ke ledger + render view, lalu kembalikan findings (≤10).
 * Semua gagal-diam soal bucket — pelaporan tak boleh mematikan audit.
 */
async function reportToLedger({ root, project, at, gaps, bp }) {
  let bucketInfo = "";
  try {
    await ledger.reconcileLedger({
      root,
      dirRel: GAP_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: GAP_DIR_REL,
      title: "Blueprint Gap Ledger",
      notes:
        "Checktype deterministik (bp-missing-schema, bp-placeholder-leak, bp-prompt-leak, bp-empty-description, bp-thin-models, bp-shallow-columns, bp-unreadable) pada cache `memory/operational/blueprints/` yang masih terbuka, digrup lintas project. Scanner ini HANYA melapor; perbaikan lewat gerbang tulis (regen) atau `scripts/repair-blueprint-cache.js`.",
    });
    bucketInfo = path.join(GAP_DIR_REL, "gaps.md");
  } catch (_) {
    /* abaikan — bucket tidak pernah fatal */
  }

  const findings = gaps.map((g) => ({
    severity: g.severity,
    message: `${g.label} — ${g.files.length} temuan (${project}). ${g.evidence}`,
    file: g.files[0],
    rationale: g.reason,
    recommendation: g.suggestion,
  }));
  if (gaps.length && bucketInfo) {
    findings.push({
      severity: "INFO",
      message: `Ledger blueprint: ${gaps.length} checktype terbuka · detail di ${bucketInfo} (atau \`nexus gaps\`).`,
      file: bucketInfo,
    });
  }
  if (!findings.length) {
    findings.push({
      severity: "SUCCESS",
      message: bp
        ? "Blueprint lolos semua check deterministik (schema lengkap, tanpa SLOT, description bersih)."
        : "Tidak ada isu blueprint terdeteksi.",
      file: project,
    });
  }
  return findings.slice(0, 10);
}

module.exports = {
  scan,
  analyzeBlueprint,
  schemaFor,
  CHECKS,
  REPO_ROOT,
  BLUEPRINT_DIR_REL,
  GAP_DIR_REL,
  LEDGER_JSONL_REL,
  LEDGER_MD_REL,
};
