/**
 * ExperienceRecorder — lifecycle pelajaran: candidate → verified (Roadmap R4).
 *
 * Masalah yang ditutup: lesson ditulis dari post-mortem kegagalan adalah
 * HIPOTESIS perbaikan (belum terbukti), tapi jalur retrieval memperlakukannya
 * sebagai pengetahuan benar (few-shot). Prinsip guard-before-trust yang sama
 * dengan flywheel scanner: yang belum terbukti tidak boleh menyusup prompt.
 *
 * Kontrak lifecycle (frontmatter Markdown, tiga keadaan — sengaja JAMIN):
 *   - tanpa field  → legacy. Sudah terlanjur dipakai sebelum R4; memblokirnya
 *     sekarang = mengubah perilaku memori secara senyap. grandfathered.
 *   - candidate    → baru ditulis dari kegagalan; TIDAK ikut retrieval;
 *     ter-dedup by fingerprint (project + kategori + error ternormalisasi).
 *   - verified     → dipromosikan oleh bukti: run berikutnya LULUS gerbang agregat
 *     (EvaluationGate `.final` status passed) dengan lesson candidate yang sama
 *     masih terpasang → perbaikan di lesson itu bekerja. Hanya verified yang
 *     ikut few-shot (saat flag ON).
 *
 * murni — hanya manipulasi string/frontmatter, TANPA fs/spawn/LLM; pemanggil
 * yang menyentuh disk.promoteLesson / filterRecords mengembalikan konten baru.
 */
const RC = require("../reasoning/ReasoningContract");

const STATUS_FIELDS = Object.freeze({
  candidate: "reasoning-status: candidate",
  verified: "reasoning-status: verified",
});

/** Ambil blok frontmatter (tanpa pembatas). null bila tidak ada. */
function frontmatterOf(content) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content || "");
  return m ? m[1] : null;
}

/** Baca satu field scalar dari frontmatter (regex longgar tapi terarah). */
function fmField(content, field) {
  const fm = frontmatterOf(content);
  if (!fm) return null;
  const m = new RegExp(`^${field}:\\s*(.+?)\\s*$`, "m").exec(fm);
  return m ? m[1] : null;
}

/** Sisipkan/update field scalar tepat setelah pembatas `---` pertama. */
function fmSet(content, entries) {
  const fm = frontmatterOf(content);
  if (fm === null) return content; // tanpa frontmatter → jangan sentuh
  let next = fm;
  for (const [k, v] of entries) {
    const re = new RegExp(`^${k}:.*$`, "m");
    next = re.test(next)
      ? next.replace(re, `${k}: ${v}`)
      : `${next}\n${k}: ${v}`;
  }
  // Rekonstruksi lewat index anchor — TANPA regex multiline literal
  // (formatter repo merusak pola `/...\n.../` menjadi newline nyata).
  const openEnd = content.indexOf("---") + 3;
  const closeStart = content.indexOf("---", openEnd);
  return `${content.slice(0, openEnd)}\n${next}\n${content.slice(closeStart)}`;
}

/**
 * Fingerprint dedup pelajaran: project + kategori + error yang DINORMALKAN
 * (angka → N, path → P, spasi lipan → satu) agar dua run dengan timestamp/alamat
 * memori berbeda tetap dianggap cacat YANG SAMA.
 */
function lessonFingerprint({ project, category, error }) {
  const norm = String(error || "")
    .toLowerCase()
    // Satu token 'P' utk SEMUA path lintas-OS: backslash diratakan dulu, lalu
    // rangkaian path-like (≥1 pemisah) dinormalisasi — regresi lama: regex
    // windows menelan teks setelah path sehingga fingerprint beda lintas OS.
    .replace(/\\/g, "/")
    .replace(/[a-z]:(?:\/[\w.~-]+)+|(?:\/[\w.~-]+)+/g, "P")
    .replace(/0x[0-9a-f]+/g, "N") // address
    .replace(/\d+/g, "N") // numbers (line, ms, pid)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return RC.fingerprint({
    project: String(project || "").toUpperCase(),
    category: String(category || "TDD_FAILURE").toUpperCase(),
    error: norm,
  });
}

/**
 * Cap lesson baru sebagai candidate (+ fingerprint). Idempoten: sudah ber-cap
 * → konten dikembalikan utuh apa adanya. Return { content, fingerprint, capped }.
 */
function stampCandidate(content, { project, category, error }) {
  const existing = fmField(content, "reasoning-status");
  if (existing) return { content, fingerprint: null, capped: false };
  const fp = lessonFingerprint({ project, category, error });
  const stamped = fmSet(content, [
    ["reasoning-status", "candidate"],
    ["lesson-fingerprint", fp],
    ["candidate-at", new Date().toISOString()],
  ]);
  return { content: stamped, fingerprint: fp, capped: true };
}

/**
 * Promosi candidate → verified dengan bukti. `evidenceRef` mis.
 * "run:demo-app.final passed 2026-10-28..." — disimpan di frontmatter supaya
 * status terverifikasi SELALU punya jejak yang bisa ditelusuri (DoD R3 juga
 * menuntut ini untuk status sistem). Return konten baru, null bila tidak berubah
 * (bukan candidate / sudah verified / tanpa frontmatter).
 */
function promoteLesson(content, evidenceRef) {
  const status = fmField(content, "reasoning-status");
  if (status !== "candidate") return null;
  return fmSet(content, [
    ["reasoning-status", "verified"],
    ["verified-by", String(evidenceRef || "unspecified").slice(0, 200)],
    ["verified-at", new Date().toISOString()],
  ]);
}

/** Status lifecycle efektif: legacy (tanpa field) dihitung terverifikasi. */
function statusOf(content) {
  return fmField(content, "reasoning-status") || "legacy";
}

const isRetrievable = (content, { grandfatherLegacy = true } = {}) => {
  const s = statusOf(content);
  if (s === "verified") return true;
  return grandfatherLegacy && s === "legacy";
};

/**
 * Filter pool retrieval: kembalikan hanya lesson yang boleh jadi few-shot.
 * `records` = [{ content, ...apa adanya }] — field pemanggil dipertahankan.
 * enforce=false (flag OFF) → semua lolos, perilaku lama utuh.
 */
function filterRecords(
  records,
  { enforce = true, grandfatherLegacy = true } = {},
) {
  if (!enforce) return records.slice();
  return records.filter((r) => isRetrievable(r.content, { grandfatherLegacy }));
}

module.exports = {
  STATUS_FIELDS,
  frontmatterOf,
  fmField,
  fmSet, // primitif frontmatter — diekspor utk uji langsung
  lessonFingerprint,
  stampCandidate,
  promoteLesson,
  statusOf,
  isRetrievable,
  filterRecords,
};
