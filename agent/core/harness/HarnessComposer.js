/**
 * 🧱 HarnessComposer — langkah COMPOSE + ADOPSI loop refinement.
 *
 * Compose merangkai hasil Propose+Probe menjadi satu proposal harness yang bisa
 * dibaca manusia: kandidat terurut oleh netValue, kandidat ditolak beserta alasan,
 * dan tiap yang lolos punya stub guard siap-pakai + rationale ber-status
 * `candidate` (lifecycle ExperienceRecorder — TIDAK ikut retrieval sampai
 * ada bukti).
 *
 * ADOPSI sengaja human-gated. `adopt` default DRY-RUN dan hanya mencetak
 * checklist; mutation nyata butuh `--apply` dan tidak pernah menyentuh
 * sandbox (kebijakan sandbox read-only). Yang ditulis saat --apply:
 *   1. agent/core/guards/generated/<id>.js — guard hasil render template,
 *      BUKAN kode LLM mentah
 *   2. satu entri manifest baru (id == `id:` di objek guard — kontrak registry)
 *   3. satu file test TDD auto-scaffold (runner menemukan *.test.js otomatis)
 *      -> adopsi jadi self-verifying: guard baru wajib lolos kontrak
 *         detect/fix/idempoten sebelum suite hijau.
 *   4. bump kunci count roster di GuardRegistry.test.js dicetak sebagai langkah
 *      manual (dijaga test, bukan diam-diam diedit generator).
 *   5. lesson di-promote ke `verified` lewat ExperienceRecorder + evidenceRef.
 */

const fs = require("fs");
const path = require("path");

const ExperienceRecorder = require("../learning/ExperienceRecorder");
const registry = require("../guards/registry");

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const OPERATIONAL_REL = path.join("memory", "operational");
const STAGING_REL = path.join(OPERATIONAL_REL, "guard-staging");
const LESSONS_REL = path.join(OPERATIONAL_REL, "harness-lessons");
const GENERATED_DIR_REL = path.join("agent", "core", "guards", "generated");
const MANIFEST_REL = path.join(
  "agent",
  "core",
  "guards",
  "guard-manifest.json",
);

/** Field ctx yang dibaca guard generik: semua string. Dibatasi agar tak liar. */
const DEFAULT_NOTE = "diusulkan loop harness refinement (nexus harness)";

/**
 * Render SATU guard dari descriptor. Kode yang dihasilkan selalu memakai
 * `new RegExp(JSON.stringify(sumber))` — bukan literal /…/ — supaya backslash
 * dan tanda kutip dari LLM tidak butuh escaping ganda (jebakan regresi lama).
 */
function renderGuardModule(descriptor, meta = {}) {
  const id = descriptor.id;
  const varName = String(id)
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "g$1");
  const detectFlags = descriptor.detect_flags || "m";
  const fixFlags = String(descriptor.fix_flags || "gm");
  return `/**
 * 🛡️ ${id} — ${descriptor.description || DEFAULT_NOTE}
 *
 * Hasil loop harness refinement (google-research/harness2: Propose-Probe-Compose).
 * ${meta.evidenceRef ? "Bukti Probe: " + meta.evidenceRef : "Status: kandidat — belum terverifikasi."}
 * rationale: ${String(descriptor.rationale || "")
   .replace(/\r?\n/g, " ")
   .slice(0, 400)}
 *
 * Kontrak GuardRunner: detect -> fix -> idempoten (panggilan kedua = no-op).
 * Guard ini DETECT dengan detect_regex lalu MEMBETULKAN dengan fix_regex ->
 * fix_replacement; kalau replace tidak mengubah apa pun, changed tetap false
 * (tidak pernah melaporkan perbaikan palsu).
 */

const DETECT_SRC = ${JSON.stringify(descriptor.detect_regex)};
const FIX_SRC = ${JSON.stringify(descriptor.fix_regex || "")};
const REPLACEMENT = ${JSON.stringify(descriptor.fix_replacement != null ? descriptor.fix_replacement : "")};

const DETECT = new RegExp(DETECT_SRC, ${JSON.stringify(detectFlags)});
const FIX = FIX_SRC ? new RegExp(FIX_SRC, ${JSON.stringify(fixFlags)}) : null;
const ID = ${JSON.stringify(id)};

const ${varName} = {
  id: ${JSON.stringify(id)},
  // fields sengaja tidak dideklarasikan: guard menyapu semua field string ctx,
  // sehingga snapshot GuardRunner ikut memuat semua sisi yang disentuh.
  run(ctx, host = {}) {
    if (!ctx || typeof ctx !== "object") return { ctx, changed: false };
    const notes = [];
    let changed = false;
    for (const key of Object.keys(ctx)) {
      const value = ctx[key];
      if (typeof value !== "string" || !value) continue;
      if (!DETECT.test(value)) continue;
      if (!FIX) {
        // Detector murni: laporkan, JANGAN pernah changed:true (kalau true tanpa
        // memperbaiki, GuardRunner mencatat pasangan yang tidak pernah selesai).
        notes.push(ID + ": terdeteksi di " + key + " (tanpa fix otomatis)");
        continue;
      }
      const fixed = value.replace(FIX, REPLACEMENT);
      if (fixed === value) continue;
      ctx[key] = fixed;
      changed = true;
      notes.push(ID + ": " + key + " diperbaiki");
    }
    if (changed && host.log) host.log(\`      🩹 \${notes.join("; ")}\`, "warning");
    return { ctx, changed, notes };
  },
};

module.exports = { ${varName} };
`;
}

/** Test TDD auto-scaffold — self-verifying adopsi (runner menemukan *.test.js). */
function renderGuardTest(descriptor) {
  const id = descriptor.id;
  const pos = JSON.stringify(descriptor.positive_samples || []);
  const neg = JSON.stringify(descriptor.negative_samples || []);
  return `/**
 * 🧪 TDD Fixtures: ${id} — guard hasil loop harness refinement.
 * Diauto-generate \`nexus harness adopt ${id} --apply\`.
 *
 * Kunci kontrak (GuardRunner): detect -> fix -> IDEMPOTEN, plus registrasi
 * manifest (dijaga juga GuardRegistry.test.js) dan negative_samples yang tidak
 * boleh tersentuh guard mana pun.
 */

const fs = require("fs");
const path = require("path");

const mod = require("../../agent/core/guards/generated/${id}.js");
const guard = Object.values(mod)[0];

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(\`  \\u2705 \${name}\`);
  else {
    failures++;
    console.error(\`  \\u274c \${name}\${extra ? " -> " + extra : ""}\`);
  }
}

const POSITIVE = ${pos};
const NEGATIVE = ${neg};

(function shape() {
  console.log("\\ud83d\\ude80 ${id} — kontrak guard...");
  check("objek guard punya id + run()", guard && guard.id === "${id}" && typeof guard.run === "function");
})();

(function detection() {
  console.log("\\ud83d\\ude80 ${id} — detect/fix...");
  for (const [i, src] of POSITIVE.entries()) {
    const ctx = { code: src };
    const res = guard.run(ctx, {});
    check(\`positive[\${i}] dilaporkan berubah\`, res.changed === true, JSON.stringify(res.notes));
    check(\`positive[\${i}] hasil tidak lagi cocok pola\`, !new RegExp(${JSON.stringify(descriptor.detect_regex)}, "${descriptor.detect_flags || "m"}").test(ctx.code));
  }
  for (const [i, src] of NEGATIVE.entries()) {
    const ctx = { code: src };
    const res = guard.run(ctx, {});
    check(\`negative[\${i}] TIDAK disentuh\`, res.changed === false && ctx.code === src);
  }
})();

(function idempotency() {
  console.log("\\ud83d\\ude80 ${id} — idempoten...");
  if (!POSITIVE.length) return check("ada positive sample utk uji idempoten", false);
  const once = { code: POSITIVE[0] };
  guard.run(once, {});
  const twice = guard.run(once, {});
  check("panggilan kedua = no-op (changed false)", twice.changed === false, JSON.stringify(twice.notes));
})();

(function registration() {
  console.log("\\ud83d\\ude80 ${id} — registrasi manifest...");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "..", "agent", "core", "guards", "guard-manifest.json"), "utf8"),
  );
  check(
    "terdaftar di guard-manifest.json",
    manifest.guards.some((g) => g.id === "${id}"),
  );
})();

if (failures > 0) {
  console.error(\`\\n\\u274c ${id}: \${failures} failure(s)\`);
  process.exit(1);
}
console.log("\\n\\u2705 ${id}: all checks passed (contract + detect + idempoten + manifest)");
`;
}

/** Checklist adopsi — juga isi `adopt --dry-run`. */
function adoptChecklist(descriptor, opts = {}) {
  const id = descriptor.id;
  return [
    `tulis guard -> ${path.join("agent", "core", "guards", "generated", `${id}.js`)}`,
    `daftarkan entri manifest (id "${id}" == id: di objek guard)`,
    `scaffold test -> tests/TDD/${id}.generated.test.js`,
    `bump kunci count roster guard di tests/TDD/GuardRegistry.test.js (entri total + kind:'guard') — MANUAL, generator tidak mengedit test milik orang lain`,
    `lesson candidate -> verified via ExperienceRecorder.promoteLesson (hanya saat --apply)`,
    `jalankan: bun tests/TDD/${id}.generated.test.js && bun tests/TDD/runner.js`,
    opts.apply
      ? "mode: APPLY (menulis file)"
      : "mode: DRY-RUN (tidak menulis apa pun)",
  ];
}

/**
 * Sisipkan entri manifest secara tekstural (menjaga $comment + format file).
 * Lokasi array `guards` dicari dengan keseimbangan kurung — bukan anchor tetap —
 * supaya manifest ber-`guards: []` (kosong) pun bisa di-extend. Hasilnya
 * di-JSON.parse DULU sebelum tulis: manifest adalah sumber kebenaran guard, dan
 * generator tidak boleh meninggalkannya dalam keadaan rusak.
 */
function insertManifestEntry(manifestPath, entry) {
  const raw = fs.readFileSync(manifestPath, "utf8");
  const keyIdx = raw.indexOf('"guards"');
  const open = keyIdx === -1 ? -1 : raw.indexOf("[", keyIdx);
  if (open === -1) {
    throw new Error("guard-manifest.json bukan berformat array `guards`");
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw new Error("guard-manifest.json bukan JSON valid — tidak ditulis");
  }
  if (!doc || !Array.isArray(doc.guards)) {
    throw new Error("guard-manifest.json tidak punya array `guards`");
  }
  let depth = 0;
  let close = -1;
  for (let i = open; i < raw.length; i++) {
    if (raw[i] === "[") depth++;
    else if (raw[i] === "]" && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close === -1) throw new Error("array `guards` tidak tertutup");
  const body = JSON.stringify(entry, null, 2)
    .split("\n")
    .map((l) => "    " + l)
    .join("\n");
  const next = doc.guards.length
    ? raw.slice(0, close).replace(/\s+$/, "") +
      ",\n" +
      body +
      "\n  " +
      raw.slice(close)
    : raw.slice(0, open + 1) + "\n" + body + "\n  " + raw.slice(close);
  const parsed = JSON.parse(next);
  if (!parsed || !Array.isArray(parsed.guards)) {
    throw new Error("manifest hasil sisip tidak lolos parse");
  }
  fs.writeFileSync(manifestPath, next.endsWith("\n") ? next : next + "\n");
  return true;
}

class HarnessComposer {
  constructor(deps = {}) {
    this.rootPath = deps.rootPath || REPO_ROOT;
    this.proposalsFile = deps.proposalsFile;
    this.telemetryDir = deps.telemetryDir;
    this.harnessDigest = deps.harnessDigest || null;
    this.log = deps.log || ((m) => console.log(m));
    this._readProposals = deps.readProposals || (() => []);
  }

  /** Proposal terbaru per cluster (record lama untuk fingerprint sama diabaikan). */
  latestByCluster(records) {
    const by = new Map();
    for (const r of records || []) {
      if (!r || r.kind !== "propose") continue;
      const key = r.clusterFingerprint || r.candidate?.id;
      const prev = by.get(key);
      if (!prev || String(prev.ts || "") < String(r.ts || "")) by.set(key, r);
    }
    return [...by.values()];
  }

  /**
   * COMPOSE: ranked candidate pool + dokumen proposal + stub staging +
   * lesson candidate (status ExperienceRecorder, belum terverifikasi).
   */
  compose(opts = {}) {
    const k = Math.max(1, Number(opts.k) || 3);
    const recs = this.latestByCluster(this._readProposals());
    const scored = recs.filter((r) => r.candidate && r.scorecard);
    const accepted = scored
      .filter((r) => r.outcome === "accepted")
      .sort((a, b) => (b.scorecard.netValue || 0) - (a.scorecard.netValue || 0))
      .slice(0, k);
    const rejected = scored.filter((r) => r.outcome !== "accepted");

    const at = new Date().toISOString();
    const doc = {
      at,
      baseDigest: this.harnessDigest,
      candidates: [],
      rejected: rejected.map((r) => ({
        id: r.candidate.id,
        outcome: r.outcome,
        reason: r.reason || (r.scorecard.reasons || []).join("; ") || null,
      })),
    };

    const stagingDir = path.join(this.rootPath, STAGING_REL);
    const lessonsDir = path.join(this.rootPath, LESSONS_REL);
    try {
      fs.mkdirSync(stagingDir, { recursive: true });
      fs.mkdirSync(lessonsDir, { recursive: true });
    } catch {
      /* staging best-effort */
    }

    for (const r of accepted) {
      const evidenceRef = `probe:${this.harnessDigest || "?"}:cov=${r.scorecard.coverage}:fp=${r.scorecard.falsePositive}:red=${r.scorecard.redundancy}`;
      const stubPath = path.join(stagingDir, `${r.candidate.id}.js`);
      try {
        fs.writeFileSync(
          stubPath,
          renderGuardModule(r.candidate, { evidenceRef }),
        );
      } catch {
        /* tulis manual saat adopt bila staging gagal */
      }
      const lessonPath = path.join(lessonsDir, `${r.candidate.id}.md`);
      try {
        const body = [
          // Frontmatter WAJIB ada: ExperienceRecorder stampCandidate/fmSet sengaja
          // tidak menyentuh konten tanpa frontmatter — tanpa blok ini lesson akan
          // tertulis sebagai teks biasa tanpa status (tidak terlacak lifecycle).
          "---",
          `title: Guard candidate ${r.candidate.id}`,
          "---",
          "",
          `# Guard candidate: ${r.candidate.id}`,
          "",
          `Deskripsi: ${r.candidate.description || "-"}`,
          `Rationale: ${r.candidate.rationale || "-"}`,
          `Bukti probe: ${evidenceRef}`,
          `Cluster asal: ${r.clusterFingerprint} (recurrence ${r.recurrence})`,
          "",
          "Masih `candidate`: tidak ikut retrieval/few-shot sampai run berikutnya",
          "lulus gerbang agregat dengan guard ini terpasang (ExperienceRecorder).",
        ].join("\n");
        const stamped = ExperienceRecorder.stampCandidate(body, {
          project: r.candidate.project || "harness",
          category: "GUARD_CANDIDATE",
          error: `${r.candidate.id} ${r.candidate.detect_regex}`,
        });
        fs.writeFileSync(lessonPath, stamped.content);
      } catch {
        /* lesson note opsional */
      }
      doc.candidates.push({
        id: r.candidate.id,
        descriptor: r.candidate,
        scorecard: r.scorecard,
        evidenceRef,
        guardStubPath: path
          .relative(this.rootPath, stubPath)
          .replace(/\\/g, "/"),
        lessonPath: path
          .relative(this.rootPath, lessonPath)
          .replace(/\\/g, "/"),
        status: "candidate",
      });
    }

    let docPath = null;
    try {
      docPath = path.join(
        this.rootPath,
        OPERATIONAL_REL,
        `harness-proposal-${at.replace(/[:.]/g, "-")}.json`,
      );
      fs.mkdirSync(path.dirname(docPath), { recursive: true });
      fs.writeFileSync(docPath, JSON.stringify(doc, null, 2));
    } catch {
      docPath = null;
    }
    return {
      doc,
      docPath,
      stagingDir,
      accepted: doc.candidates.length,
      rejected: doc.rejected.length,
    };
  }

  /** Ambil descriptor dari proposals (untuk adopt). */
  findCandidate(id) {
    const recs = this.latestByCluster(this._readProposals());
    const hit = recs.find((r) => r.candidate && r.candidate.id === id);
    if (!hit) return null;
    return { record: hit, descriptor: hit.candidate, scorecard: hit.scorecard };
  }

  /**
   * ADOPSI. Default dry-run (hanya checklist). Dengan apply=true menulis
   * guard + manifest + test scaffold. Menolak bila kandidat reject / tidak
   * idempoten / id sudah ada di manifest.
   */
  adopt(id, opts = {}) {
    const found = this.findCandidate(id);
    if (!found) {
      return {
        ok: false,
        reason: `kandidat "${id}" tidak ada di proposals.jsonl`,
      };
    }
    const { descriptor, scorecard } = found;
    const blockers = [];
    if (registry.meta(id))
      blockers.push(`id "${id}" sudah terdaftar di manifest`);
    if (scorecard && scorecard.verdict === "reject")
      blockers.push("scorecard Probe terakhir ber-verdict reject");
    if (scorecard && scorecard.hasFix && scorecard.residual > 0)
      blockers.push(
        `tidak idempoten: ${scorecard.residual} artefak masih cocok setelah fix`,
      );
    if (!descriptor.fix_regex)
      blockers.push(
        "descriptor tanpa fix_regex -> hanya detector, belum layak jadi guard pipeline",
      );

    // Preflight target: semua yang akan ditulis diperiksa SEBELUM satu byte pun
    // ditulis. Adopsi setengah jalan (guard tertulis, manifest tidak) jauh lebih
    // buruk daripada tidak mengadopsi sama sekali.
    const manifestPath = path.join(this.rootPath, MANIFEST_REL);
    try {
      const target = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (!target || !Array.isArray(target.guards)) {
        blockers.push(
          `manifest target tidak punya array \`guards\`: ${manifestPath}`,
        );
      } else if (target.guards.some((g) => g && g.id === id)) {
        blockers.push(`id "${id}" sudah ada di manifest target`);
      }
    } catch (err) {
      blockers.push(`manifest target tidak terbaca: ${err.message}`);
    }

    const checklist = adoptChecklist(descriptor, { apply: !!opts.apply });
    if (!opts.apply)
      return { ok: blockers.length === 0, dryRun: true, blockers, checklist };
    if (blockers.length) return { ok: false, blockers, checklist };

    const written = [];
    const dir = path.join(this.rootPath, GENERATED_DIR_REL);
    fs.mkdirSync(dir, { recursive: true });
    const guardPath = path.join(dir, `${id}.js`);
    const evidenceRef = `probe:${this.harnessDigest || "?"}:cov=${scorecard ? scorecard.coverage : 0}:fp=${scorecard ? scorecard.falsePositive : 0}:red=${scorecard ? scorecard.redundancy : 0}`;
    fs.writeFileSync(guardPath, renderGuardModule(descriptor, { evidenceRef }));
    written.push(path.relative(this.rootPath, guardPath));

    insertManifestEntry(manifestPath, {
      id,
      domain: descriptor.domain || "guard",
      file: path.posix.join("generated", `${id}.js`),
      pipeline: descriptor.pipeline || "RECONCILE_LIVEWIRE",
      kind: "guard",
      enabled: true,
      description: descriptor.description || DEFAULT_NOTE,
    });
    written.push(path.relative(this.rootPath, manifestPath));

    const testPath = path.join(
      this.rootPath,
      "tests",
      "TDD",
      `${id}.generated.test.js`,
    );
    fs.mkdirSync(path.dirname(testPath), { recursive: true });
    fs.writeFileSync(testPath, renderGuardTest(descriptor));
    written.push(path.relative(this.rootPath, testPath));

    // 4. Lifecycle lesson: candidate -> verified dengan bukti Probe. Promosi HANYA
    // terjadi di jalur adopsi (keputusan manusia) — loop tidak pernah menaikkan
    // statusnya sendiri, sesuai kontrak ExperienceRecorder.
    let lessonPromoted = false;
    try {
      const lessonPath = path.join(this.rootPath, LESSONS_REL, `${id}.md`);
      const promoted = ExperienceRecorder.promoteLesson(
        fs.readFileSync(lessonPath, "utf8"),
        evidenceRef,
      );
      if (promoted) {
        fs.writeFileSync(lessonPath, promoted);
        lessonPromoted = true;
        written.push(path.relative(this.rootPath, lessonPath));
      }
    } catch {
      /* lesson boleh tidak ada — adopsi guard tetap sah */
    }

    return {
      ok: true,
      applied: true,
      written,
      lessonPromoted,
      evidenceRef,
      checklist,
      note: "Bump kunci count roster di tests/TDD/GuardRegistry.test.js (masih PRAKTIK manual, sengaja).",
    };
  }
}

module.exports = HarnessComposer;
module.exports.HarnessComposer = HarnessComposer;
module.exports.renderGuardModule = renderGuardModule;
module.exports.renderGuardTest = renderGuardTest;
module.exports.adoptChecklist = adoptChecklist;
module.exports.insertManifestEntry = insertManifestEntry;
module.exports.GENERATED_DIR_REL = GENERATED_DIR_REL;
module.exports.STAGING_REL = STAGING_REL;
