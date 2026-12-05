const fs = require("fs-extra");
const path = require("path");
const gap = require("./gapBucket");

/**
 * lib/ledgerBucket.js — SATU formula "ledger gejala" untuk bot pemeriksa findings
 * (testing-e2e, cyber-security, ux-engineer). Ketiganya menghasilkan gap dengan
 * BENTUK sama: per project, satu baris per JENIS masalah (checktype) yang
 * merangkum file-file terdampak. Ini bukan mekanik baru — dia MENGPOSISI-kan
 * mekanik gapBucket (reconcile per project + arsip resolved + grup prioritas) dan
 * menambah SATU prosa ledger bersama supaya tidak triplikat "rumus kedua".
 *
 * Catatan pemisah: docs-coverage & qa-page-health punya bacaan bespoke (fakta kode
 * / gejala runtime) jadi mereka merender prose-nya sendiri; yang di sini khusus
 * ledger checktype generik. Semua gagal-diam — bucket tak pernah mematikan audit.
 *
 * Bentuk gap masuk (agregat per checktype per project):
 *   { kind, label?, severity, files:[rel…], evidence?, reason?, suggestion? }
 * Bentuk baris mesin (di ledger.jsonl):
 *   { at, lastSeen, project, topic, kind, severity, count, files, evidence, reason, suggestion }
 */

const SEV_RANK = { CRITICAL: 3, WARNING: 2, INFO: 1, SUCCESS: 0 };
function maxSeverity(list) {
  let top = "INFO";
  for (const s of list) if ((SEV_RANK[s] || 0) > (SEV_RANK[top] || 0)) top = s;
  return top;
}

// Satu checktype = satu topic; keyOf stabil untuk gap MAUPUN baris lama.
const keyOf = (x) => `${x.topic}|${x.kind}`;

/**
 * Rekonsiliasi ledger satu project ke `<dirRel>/ledger.jsonl` (+ resolved arsip).
 * @param {{root:string, dirRel:string, project:string, gaps:any[], at:string}} cfg
 * @returns {Promise<{added:number, resolved:number}>}
 */
async function reconcileLedger(cfg) {
  const { root, dirRel, project, gaps, at } = cfg;
  return gap.reconcile({
    root,
    bucketRel: path.join(dirRel, "ledger.jsonl"),
    resolvedRel: path.join(dirRel, "resolved.jsonl"),
    project,
    gaps,
    at,
    keyOf,
    makeRow: (g, prior, ctx) => ({
      // `at` pertama dipertahankan lintas run; `lastSeen` diperbarui.
      at: prior ? prior.at : ctx.at,
      lastSeen: ctx.at,
      project: ctx.project,
      topic: g.label || g.kind,
      kind: g.kind,
      severity: g.severity || "INFO",
      count: (g.files && g.files.length) || 0,
      files: (g.files || []).slice(0, 50),
      evidence: g.evidence || "",
      reason: g.reason || "",
      suggestion: g.suggestion || "",
    }),
    makeResolved: (key, atMs, prj) => {
      const [topic, kind] = key.split("|");
      return {
        at: atMs,
        project: prj,
        topic,
        kind,
        resolvedBy: "checktype tidak muncul di run ini",
      };
    },
  });
}

/**
 * Render `<dirRel>/<mdName>` dari ledger.jsonl — tabel prioritas lintas project.
 * Bucket kosong ⇒ "sehat". view Markdown selalu ditimpa (bukan diedit manual).
 * @param {{root:string, dirRel:string, title:string, notes?:string, mdName?:string}} cfg
 */
async function renderLedgerView(cfg) {
  const { root, dirRel, title, notes = "", mdName = "gaps.md" } = cfg;
  const jsonlPath = path.join(root, dirRel, "ledger.jsonl");
  const mdPath = path.join(root, dirRel, mdName);
  await fs.ensureDir(path.dirname(mdPath));
  const entries = await gap.readJsonl(jsonlPath);
  const groups = gap.sortGroupsByPriority(
    gap.groupEntries(entries, { keyOf }),
    (a, b) => a.key.localeCompare(b.key),
  );

  const lines = [];
  lines.push(`# ${title}`);
  lines.push("");
  lines.push(
    "_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._",
  );
  if (notes) {
    lines.push("");
    lines.push(notes);
  }
  lines.push("");
  if (groups.length === 0) {
    lines.push("**Status: sehat** — tidak ada gap kategori ini tercatat.");
    await fs.writeFile(mdPath, lines.join("\n") + "\n", "utf8");
    return;
  }
  lines.push(
    "| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const g of groups) {
    const rep = g.entries[0];
    const sev = maxSeverity(g.entries.map((e) => e.severity));
    const sample =
      (rep.files && rep.files[0]) || rep.evidence || rep.topic || "—";
    const maxCount = Math.max(
      0,
      ...g.entries.map((e) => Number(e.count) || 0 || (e.files || []).length),
    );
    lines.push(
      `| ${rep.topic} | \`${rep.kind}\` | ${sev} | ${sample} | ${maxCount} | ${g.projects.size} | ${String(g.last).slice(0, 10)} |`,
    );
  }
  await fs.writeFile(mdPath, lines.join("\n") + "\n", "utf8");
}

module.exports = {
  reconcileLedger,
  renderLedgerView,
  maxSeverity,
  keyOf,
  LEDGER_JSONL: "ledger.jsonl",
  LEDGER_MD: "gaps.md",
};
