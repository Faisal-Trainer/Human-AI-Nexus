/**
 * ReasoningNote — proyeksi manusia-baca dari envelope R1/R2 ke Markdown vault (Roadmap R5-plus).
 *
 * Masalah yang ditutup: jalur GENERATE sudah menyimpan "hasil pikiran" (hipotesis,
 * information gaps, strategi + pilihan, rencana verifikasi, trail percobaan gagal)
 * sebagai JSON kontrak di memory/operational/reasoning/ — tapi pengguna tidak pernah
 * bisa membacanya karena tidak pernah disinkron ke Obsidian. Blueprint dan Lesson
 * sudah; pikirannya tidak.
 *
 * Prinsip arsitektur: render HANYA memformat — sumber kebenaran tetap JSON di
 * repo; vault jadi kaca pembaca (proyeksi, bukan formula kedua). Field hilang/kosong
 * → bagian dilewati, bukan karangan. Fail-soft di pemanggil: vault mati tidak boleh
 * menjatuhkan pipeline (pola saveLesson).
 *
 * Dua fitur file ini: (1) thought note pasca-run (renderNote/renderBenchNote —
 * MURNI, tanpa fs/Date); (2) Think Stream real-time (thinkLine murni per-event +
 * appendThink writer fail-soft) — tiap event berpikir ditulis saat terjadi, jadi
 * pengguna bisa menonton NEXUS bekerja di Obsidian, bukan hanya membaca jejaknya.
 */

const fs = require("fs");
const path = require("path");

const clip = (s, n = 220) => {
  const str = String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .trim();
  return str.length > n ? `${str.slice(0, n)}…` : str;
};

const listBlock = (title, arr) => {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  return `## ${title}\n${arr.map((x) => `- ${clip(x)}`).join("\n")}\n`;
};

/** Item kontrak bisa string ATAU objek bersistem — dua bentuk ditampilkan layak. */
const objBlock = (title, arr, fmt) => {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const lines = arr.map((x) =>
    typeof x === "string" ? `- ${clip(x)}` : `- ${fmt(x)}`,
  );
  return `## ${title}\n${lines.join("\n")}\n`;
};

/**
 * Render catatan "Thought" per project dari envelope reasoningResult (R1)
 * + evaluationResult trail percobaan gagal (R2) bila ada. Deterministik —
 * tidak memanggil Date/LLM/fs; semua yang tampil berasal dari input.
 */
function renderNote({ envelope, trail, projectName, savedAt } = {}) {
  if (!envelope || typeof envelope !== "object") return null;
  const name = projectName || envelope.task_id || "unknown";
  const fm = [
    "---",
    `title: Thought - ${name}`,
    `reasoning-task: ${envelope.task_id || name}`,
    `attempts: ${envelope._attempts == null ? "?" : envelope._attempts}`,
    `saved-at: ${envelope._savedAt || savedAt || "?"}`,
    "tags: [reasoning, nexus]",
    "---",
  ].join("\n");

  const parts = [
    `# 🧠 Thought: ${name}`,
    envelope.problem_summary
      ? `> ${clip(envelope.problem_summary, 400)}\n`
      : null,
    // 💭 Native Thinking: rantai penalaran ASLI model (blok <think> dari Qwen3+)
    // yang dihasilkan SAAT membangun blueprint — bukan ringkasan, bukan elicitation.
    // Tampil paling atas karena ini pikiran mentah model yang paling berharga.
    Array.isArray(envelope.nativeThinking) && envelope.nativeThinking.length
      ? `## 💭 Native Thinking (rantai pikir asli model)\n${envelope.nativeThinking.map((block, i) => `### Pikiran ${envelope.nativeThinking.length > 1 ? `#${i + 1}` : ""}\n${clip(block, 2000)}`).join("\n\n")}\n`
      : null,
    // B: penalaran model ASLI (bila diaktifkan) tampil paling atas, sebelum
    // ringkasan otomatis — pembaca langsung melihat isi pikiran, bukan template.
    envelope.nalar
      ? `## 🧠 Nalar (penalaran model — asli)\n${Array.isArray(envelope.nalar) ? envelope.nalar.map((x) => `- ${clip(x, 400)}`).join("\n") : clip(envelope.nalar, 1200)}\n`
      : null,
    // 🛡️ Jembatan guard->nalar (OPT-IN via NEXUS_GUARD_NALAR): penalaran model
    // ASLI tentang keputusan guard yang barusan fired/dimatikan user.
    envelope.guardNalar && envelope.guardNalar.length
      ? `## 🛡️ Nalar Guard (penalaran model — atas keputusan guard)\n${envelope.guardNalar.map((g) => `- **[${g.tag || "?"}] ${g.id || "?"}** — ${clip(g.text, 400)}`).join("\n")}\n`
      : null,
    // Kejujuran: tanpa nalar DAN tanpa nativeThinking, hipotesis/strategi di bawah
    // adalah ringkasan yang DISIMPULKAN otomatis pasca-gerbang — bukan rantai
    // penalaran model sendiri.
    (envelope.nalar || envelope.nativeThinking) || !(envelope.hypotheses || []).length
      ? null
      : "_Catatan: hipotesis & strategi di bawah disimpulkan otomatis dari hasil gerbang (bukan rantai penalaran model sendiri). Nalar model asli muncul di bagian 'Nalar' hanya bila penalaran model diaktifkan._\n",
    objBlock("Hipotesis", envelope.hypotheses, (h) => {
      const ev = Array.isArray(h.evidence)
        ? h.evidence.join(", ")
        : h.evidence || "";
      return `**${h.id || "?"}** ${clip(h.statement, 200)} — _${h.status || "?"}_, bukti: \`${clip(ev, 120)}\``;
    }),
    listBlock("Information Gaps", envelope.information_gaps),
    objBlock("Strategi", envelope.strategies, (s) => {
      const chosen =
        s.id && s.id === envelope.selected_strategy ? " ← **DIPILIH**" : "";
      return `**${s.id || "?"}** ${clip(s.description, 160)} → ${clip(s.expected_outcome, 120)} (risiko ${s.risk || "?"})${chosen}`;
    }),
    listBlock("Rencana Verifikasi", envelope.verification_plan),
  ];

  if (trail && Array.isArray(trail.criteria) && trail.criteria.length) {
    const rows = trail.criteria
      .map(
        (c) =>
          `| ${clip(c.name, 120)} | ${c.passed ? "✅" : "❌"} | \`${clip(c.evidence_ref, 60)}\` |`,
      )
      .join("\n");
    parts.push(
      `## Jejak Percobaan Gagal (${trail.status || "?"})\n${trail.failure_summary ? `${clip(trail.failure_summary, 200)}\n\n` : ""}| kriteria | lulus | bukti (fingerprint) |\n| --- | :-: | --- |\n${rows}\n`,
    );
  }

  parts.push(
    `_Sumber kebenaran: \`memory/operational/reasoning/${envelope.task_id || name}.json\` — file ini proyeksi baca-manusia, jangan diedit manual._`,
  );
  return `${fm}\n${parts.filter(Boolean).join("\n")}\n`;
}

/** Render ringkasan sesi benchmark R5 (metrik + verdict B6) jadi Markdown vault. */
function renderBenchNote({ metrics, decision, set, generatedAt } = {}) {
  if (!metrics || !metrics.runs) return null;
  const pct = (x) => (x == null ? "n/a" : `${(x * 100).toFixed(1)}%`);
  const lines = [
    "---",
    "title: R5 Benchmark Session",
    "tags: [reasoning, benchmark]",
    `generated-at: ${generatedAt || "?"}`,
    "---",
    "# 📊 R5 Benchmark",
    `Run tercatat: **${metrics.runs}**`,
    "",
    "| metrik | nilai |",
    "| --- | --- |",
    `| M1 first-attempt rate | ${pct(metrics.firstAttemptRate)} (success ${pct(metrics.successRate)}) |`,
    `| M2 repair/step | ${metrics.avgRepairPerRun == null ? "n/a" : metrics.avgRepairPerRun.toFixed(2)} (detik repair ${pct(metrics.repairSecondsShare)}) |`,
    `| M3 eskalasi | ${pct(metrics.escalationRate)} |`,
    `| M4 waktu max / RAM puncak | ${metrics.maxAttemptSeconds ?? "n/a"}s / ${metrics.peakRssMB ?? "n/a"}MB |`,
    "",
    `## Keputusan B6: **${decision ? decision.verdict : "n/a"}**`,
    ...(decision && decision.reasons
      ? decision.reasons.map((r) => `- ${clip(r, 300)}`)
      : []),
  ];
  if (set && set.names) {
    lines.push(
      "",
      "## Set",
      `- HARD (§1–3): ${set.hard.join(", ")}`,
      `- EASY (§4–10): ${set.easy.join(", ")}`,
    );
  }
  if (Array.isArray(metrics.perRun) && metrics.perRun.length) {
    lines.push(
      "",
      "## Per run",
      "| project | attempts | final | detik |",
      "| --- | ---: | --- | ---: |",
      ...metrics.perRun.map(
        (r) => `| ${r.project} | ${r.attempts} | ${r.final} | ${r.seconds} |`,
      ),
    );
  }
  return `${lines.join("\n")}\n`;
}

// ─── Think Stream real-time — tiap event berpikir ditulis saat terjadi ──────────

/** Opsional `(a b, c d)` untuk rincian dimensi skor pada event keputusan. */
const dimsTail = (d) => {
  if (!d || typeof d !== "object") return "";
  const parts = Object.entries(d)
    .filter(([, v]) => v != null)
    .map(([k, v]) => `${k} ${v}`);
  return parts.length ? `(${parts.join(", ")})` : "";
};

/**
 * Ikon + teks per event terminal loop pikir. Setiap event CARRY WHY (bukan cuma
 * label): gerbang-gagal bawa fingerprint + kriteria gagal, retry bawa apa yang
 * diperbaiki, keputusan bawa ambang + margin + dimensi. Field opsional hilang →
 * bagian itu dilewati, jadi render tetap deterministik dan event minimal sah.
 */
const THINK_EVENT = {
  "attempt-start": {
    icon: "🧠",
    text: (e) =>
      `attempt ${e.attempt}/${e.maxAttempts} dimulai (prompt ${e.promptChars || "?"} char)` +
      (e.repair ? ` · bawa perbaikan: ${clip(e.repair, 90)}` : ""),
  },
  empty: {
    icon: "🫥",
    text: (e) => `attempt ${e.attempt}: respons kosong — lanjut percobaan`,
  },
  "gate-fail": {
    icon: "❌",
    text: (e) =>
      `attempt ${e.attempt}: gerbang bentuk GAGAL — ${clip(e.detail, 120)}` +
      (e.fp ? ` · fp ${String(e.fp).slice(0, 12)}` : "") +
      (Array.isArray(e.criteria) && e.criteria.length
        ? ` → perbaiki: ${e.criteria.slice(0, 4).join(", ")}`
        : "") +
      " → retry membawa error ini",
  },
  "no-progress": {
    icon: "🔁",
    text: (e) =>
      `attempt ${e.attempt}: kegagalan identik 2×${e.fp ? ` (fp ${String(e.fp).slice(0, 12)})` : ""} → berhenti dini, fallback deterministik`,
  },
  pass: {
    icon: "✅",
    text: (e) => `attempt ${e.attempt}: LULUS gerbang bentuk`,
  },
  exception: {
    icon: "💥",
    text: (e) => `attempt ${e.attempt}: exception — ${clip(e.detail, 140)}`,
  },
  exhausted: {
    icon: "🛟",
    text: (e) => "semua attempt habis → fallback deterministik",
  },
  rejected: {
    icon: "⛔",
    text: (e) =>
      `DITOLAK quality gate (skor ${e.score}${e.threshold != null ? ` < ${e.threshold}` : ""})` +
      (e.dims ? ` ${dimsTail(e.dims)}` : ""),
  },
  accepted: {
    icon: "🏁",
    text: (e) =>
      `DITERIMA (skor ${e.score}${e.keptBetter ? ", kept-better cache lama" : ""})` +
      (e.threshold != null
        ? ` · ≥ ambang ${e.threshold}${e.score != null ? ` (+${Math.round((e.score - e.threshold) * 10) / 10})` : ""}`
        : ""),
  },
  // 🧱 Jalur implementasi (ImplementationPhase) — tiap artefak yang ditulis.
  // `impl` = event deterministik gratis (tanpa LLM); `impl_nalar` = narasi WHY
  // per-artefak dari model (di balik NEXUS_IMPL_NALAR). Detail nalar di-clip ≤600
  // (sama seperti sanitizeNalar) agar pikiran utuh, bukan terpotong 160 char.
  impl: {
    icon: "🧱",
    text: (e) =>
      `${e.kind || "artefak"}${e.name ? ` \`${clip(String(e.name), 40)}\`` : ""}` +
      (e.detail ? ` — ${clip(String(e.detail), 160)}` : ""),
  },
  impl_nalar: {
    icon: "💭",
    text: (e) =>
      `nalar ${e.kind || "artefak"}${e.name ? ` \`${clip(String(e.name), 40)}\`` : ""} — ${clip(String(e.detail || ""), 600)}`,
  },
  // 🧠 Native Thinking: model Qwen3+ mengeluarkan blok <think> saat
  // membangun blueprint — event ini mencatat bahwa thinking ditangkap.
  "native-thinking": {
    icon: "💭",
    text: (e) =>
      `native thinking ditangkap — ${e.blocks || "?"} blok, ${e.chars || "?"} char (attempt ${e.attempt || "?"})`,
  },
};

/**
 * Render satu baris event jadi markdown. MURNI: waktu dari input `at` (Date
 * dari pemanggil) — tanpa Date internal supaya determinis dan ter-test.
 */
function thinkLine(ev = {}) {
  const t =
    ev.at instanceof Date
      ? ev.at.toTimeString().slice(0, 8)
      : String(ev.at == null ? "?" : ev.at);
  const spec = THINK_EVENT[ev.event];
  if (!spec) {
    return `- ${t} • ${clip(ev.event, 40)}${ev.detail ? ` — ${clip(ev.detail, 160)}` : ""}`;
  }
  return `- ${t} ${spec.icon} ${spec.text(ev)}`;
}

/** Header frontmatter + judul yang sama untuk tiap file stream (dipakai
 *  appendThink) — satu sumber agar bentuknya tak bercabang. */
const thinkHeader = (project) =>
  `---\ntitle: Think stream - ${project}\ntags: [reasoning, stream]\n---\n# ⏳ Think stream: ${project}\n\n_Ditulis real-time saat NEXUS berpikir — baris terakhir = peristiwa terkini. Proyeksi; sumber kebenaran tetap envelope JSON._\n\n`;

/** Stempel waktu aman-nama-file `YYYYMMDD-HHMMSS` (jam dinding lokal) — dipakai
 *  menamai artefak per-run (Stream & Thought Note) agar tiap run jadi file BARU,
 *  bukan menimpa run sebelumnya. Deterministik dari argumen Date (tes bisa fix). */
const runStamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/**
 * Append satu baris ke stream di folder `dir`. Nama file ber-stempel waktu per-run
 * (`<project>__<stamp>.thinking.md`) bila `stamp` diberikan → tiap run file baru,
 * run lama tak tertimpa & barisnya tak mencampur lintas-run; tanpa `stamp` jatuh ke
 * `<project>.thinking.md` (kompatibel lama). Header ditulis otomatis pada event
 * pertama. Fail-soft penuh: direktori tak bisa dibuat / disk tulis gagal → false.
 */
function appendThink({ dir, project, stamp, line } = {}) {
  if (!dir || !project || !line) return false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = stamp
      ? `${project}__${stamp}.thinking.md`
      : `${project}.thinking.md`;
    const fp = path.join(dir, name);
    if (!fs.existsSync(fp)) {
      fs.writeFileSync(fp, thinkHeader(project), "utf8");
    }
    fs.appendFileSync(fp, `${line}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

// ─── B (percobaan) — elicitation nalar model ASLI, terisolasi di balik flag ──────

/** System prompt nalar: minta ALASAN, tegaskan BUKAN JSON. */
const NALAR_SYSTEM =
  "Anda arsitek TALL Stack. Jelaskan ALASAN desain dalam bahasa Indonesia. BUKAN JSON.";

/**
 * Prompt elicitation nalar. MURNI/deterministik: hanya menyusun string. Dipakai
 * HANYA saat nalar aktif (default ON sejak 29 Okt; NEXUS_NALAR=0 mematikan), sebagai
 * SATU panggilan inferensi TERISOLASI (mode
 * berbeda, bebas-grammar) sehingga tidak pernah menyentuh jalur blueprint 15/15.
 */
function buildNalarPrompt(projectName, goal) {
  return (
    `Proyek "${projectName}" sudah dirancang. Dalam ≤60 kata bahasa Indonesia, ` +
    "jelaskan: asumsi utama, keputusan desain terpenting, dan apa yang paling " +
    "mungkin salah." +
    (goal ? ` Konteks: ${clip(goal, 200)}.` : "") +
    " Output HANYA paragraf penjelasan — JANGAN output JSON."
  );
}

/**
 * Prompt elicitation nalar untuk SATU keputusan guard deterministik (jembatan
 * guard->nalar, OPT-IN via NEXUS_GUARD_NALAR — default OFF). MURNI: hanya menyusun
 * string. Pemicunya guard yang baru fired ATAU yang user matikan, jadi narasi
 * "apa yang rusak kalau ini off" langsung menjawab rasa ingin tahu pengguna.
 * Task sama ("reasoning_nalar") — tak perlu whitelist baru, tetap fail-soft.
 */
function buildGuardNalarPrompt({
  id,
  domain,
  description,
  fired,
  skipped,
  notes,
} = {}) {
  const status = skipped
    ? "sedang DIMATIKAN (user men-saklar OFF lewat env)"
    : fired
      ? "baru saja MEMPERBAIKI sesuatu"
      : "aktif tapi tak menemukan yang perlu diperbaiki";
  const what =
    notes && notes.length
      ? ` Yang dibereskannya: ${clip(notes.join("; "), 160)}.`
      : "";
  return (
    `Guard deterministik "${id}" (domain ${domain || "umum"}) — ${description || "aturan penjamin bentuk artefak"} — ${status}.${what} ` +
    "Dalam ≤45 kata bahasa Indonesia, jelaskan PERAN aturan ini dan APA YANG RUSAK " +
    "di aplikasi bila guard ini dimatikan. Output HANYA paragraf penjelasan — JANGAN JSON."
  );
}

/**
 * Prompt elicitation nalar untuk SATU artefak yang baru ditulis ImplementationPhase
 * (controller/model/livewire/migration/seeder/layout/routes). MURNI: hanya menyusun
 * string. Dipakai HANYA saat NEXUS_IMPL_NALAR aktif (default ON; =0 mematikan),
 * SATU panggilan "reasoning_nalar" TERISOLASI per-artefak — task sudah di-whitelist,
 * tetap fail-soft, tak pernah menyentuh jalur bentuk blueprint.
 */
function buildImplNalarPrompt({ kind, name, project, detail } = {}) {
  return (
    `Kamu baru menulis artefak ${kind || "kode"} "${name || "(tanpa nama)"}" pada proyek "${project || "app"}"` +
    (detail ? ` — konteks: ${clip(String(detail), 200)}` : "") +
    ". Dalam ≤45 kata bahasa Indonesia, jelaskan MENGAPA artefak ini dibentuk " +
    "demikian dan apa yang bisa salah bila strukturnya diubah. Output HANYA " +
    "paragraf penjelasan — JANGAN JSON."
  );
}

/**
 * Bersihkan keluaran nalar mentah jadi teks aman-tayang. MURNI. Kuku jujur:
 *  - kupas pagar kode bila model terlanjur memayungi ```...```;
 *  - bila sisanya tetap objek/Array JSON → model MENGABAIKAN permintaan → null
 *    (kita tidak menyamar-json-jadi-pikiran);
 *  - terlalu pendek (<8 char) → null; kepanjangan di-clip ≤600 char.
 */
function sanitizeNalar(raw) {
  if (raw == null) return null;
  let s = String(raw).replace(/\r/g, "").trim();
  if (!s) return null;
  const fence = s.match(/```(?:[a-z]+)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  if (/^[{[]/.test(s)) return null;
  s = s.replace(/\s+/g, " ").trim();
  if (s.length < 8) return null;
  return s.length > 600 ? `${s.slice(0, 600)}…` : s;
}

module.exports = {
  renderNote,
  renderBenchNote,
  thinkLine,
  appendThink,
  runStamp,
  buildNalarPrompt,
  buildGuardNalarPrompt,
  buildImplNalarPrompt,
  sanitizeNalar,
  NALAR_SYSTEM,
  clip,
};
