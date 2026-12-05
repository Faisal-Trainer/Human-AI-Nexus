const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const gap = require("../lib/gapBucket");

/**
 * docs-coverage-scanner — MANUAL scanner (bukan hasil tempa).
 * Tidak menaruh penanda `Source Theme:` / `Source Wisdom:` di header, sehingga
 * Machinist.reforgeThemed() & pruneOrphanScanners() SELALU mempertahankan scanner ini.
 *
 * Tugas (kebalikan arah dari themed scanner):
 *   1. Menemukan KONTEN yang benar-benar dibangun di project target
 *      (Models / Livewire components / Controllers / Console Commands).
 *   2. Memeriksa apakah DOKUMENTASI project (README + *.md docs) MENJELASKAN tiap
 *      artefak tersebut.
 *   3. Artefak yang BELUM dijelaskan → dicatat ke BUCKET materi yang dibutuhkan
 *      tapi belum ada (`memory/operational/gaps/doc/bucket.jsonl`) supaya bisa
 *      ditulis kemudian hari (dok proyek / wisdom-doc HUB).
 *
 * Rekonstruksi per project (bukan lagi append-only mentah): tiap audit menulis
 * ulang baris project yang DISCAN, sehingga gap yang sudah terdokumentasi
 * HILANG dari daftar (bukan menumpuk selamanya). Yang ditutup dipindah ke
 * `gaps/doc/resolved.jsonl` sebagai riwayat.
 *
 * Pandangan manusia (`gaps.md`) dirender ulang tiap audit dan berisi FACTA dari
 * kode (kolom/relasi/aksi/view) supaya pembaca tahu PERSIS apa yang harus
 * ditulis, bukan sekadar nama entitas.
 *
 * Output findings sengaja RINGKAS (1 ringkasan + 1 peringatan) supaya tidak
 * membanjiri PlanningPhase jadi task (menghindari noise seperti themed scanner).
 */
const SCANNER_NAME = "docs-coverage-scanner";

// Repo root absolut — scanner selalu dimuat dari agent/tools/scanners/, baik saat
// audit repo sendiri maupun audit project sandbox. Bucket jadi SATU di HUB utama.
const REPO_ROOT = path.join(__dirname, "..", "..", "..");
// Semua bucket gap kini berteduh di satu payung `memory/operational/gaps/`;
// tiap keahlian punya subfolder sendiri (doc/, qa/, testing/, ...).
const DOC_DIR_REL = path.join("memory", "operational", "gaps", "doc");
const BUCKET_REL = path.join(DOC_DIR_REL, "bucket.jsonl");
const BUCKET_MD_REL = path.join(DOC_DIR_REL, "gaps.md");
const RESOLVED_REL = path.join(DOC_DIR_REL, "resolved.jsonl");

const IGNORES = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/.git/**",
  "**/storage/**",
  "**/public/build/**",
  "**/tests/**",
  "**/golden/**",
];

// Nama kerangka Laravel yang bukan domain → jangan dianggap butuh dokumentasi.
const SCAFFOLD_NAMES = new Set([
  "controller",
  "kernel",
  "handler",
  "middleware",
  "provider",
  "appserviceprovider",
  "routeServiceProvider",
  "authserviceprovider",
  "livewire",
]);

const isScaffold = (name) => {
  const l = name.toLowerCase();
  if (l.endsWith("factory")) return true; // UserFactory, dll. (kerangka seeding)
  return SCAFFOLD_NAMES.has(l);
};

function toKebab(s) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}
function toSnake(s) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();
}
function spacedWords(s) {
  // "UrlShortenerBox" -> "url shortener box"
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\s-]+/g, " ")
    .trim()
    .toLowerCase();
}

/** Daftar artefak .php pada direktori project (name = basename tanpa .php). */
async function listArtifacts(norm, dirGlob) {
  try {
    const files = fg.sync(dirGlob, {
      cwd: norm,
      ignore: IGNORES,
      onlyFiles: true,
    });
    const out = new Map(); // name(lower) -> { name, rel }
    for (const rel of files) {
      const name = path.basename(rel).replace(/\.php$/, "");
      if (!name || isScaffold(name)) continue;
      if (!out.has(name.toLowerCase()))
        out.set(name.toLowerCase(), { name, rel });
    }
    return [...out.values()];
  } catch (_) {
    return [];
  }
}

/** Korpus dokumentasi: teks gabungan README + *.md (docs/documentation/root). */
async function buildDocCorpus(targetPath, norm) {
  let mdFiles = [];
  try {
    mdFiles = fg.sync(
      [
        "README.md",
        "*.md",
        "docs/**/*.md",
        "documentation/**/*.md",
        "readme/**/*.md",
      ],
      { cwd: norm, ignore: IGNORES, onlyFiles: true },
    );
  } catch (_) {
    mdFiles = [];
  }
  let corpus = "";
  for (const rel of mdFiles.slice(0, 60)) {
    const content = await fs
      .readFile(path.join(targetPath, rel), "utf8")
      .catch(() => "");
    if (content) corpus += "\n" + content.toLowerCase();
  }
  return { corpus, docFiles: mdFiles };
}

/** Cek apakah sebuah artefak "dijelaskan" di korpus (salah satu varian muncul). */
function isDocumented(art, corpus) {
  const base = art.name
    .replace(/Controller$/, "")
    .replace(/Box$/, "")
    .trim();
  const variants = new Set([
    toKebab(art.name),
    toSnake(art.name),
    spacedWords(art.name),
    art.name.toLowerCase(),
  ]);
  if (base) {
    variants.add(toKebab(base));
    variants.add(spacedWords(base));
    variants.add(toSnake(base));
  }
  for (const v of variants) {
    if (v && v.length >= 3 && corpus.includes(v))
      return { ok: true, matched: v };
  }
  return { ok: false, variants: [...variants].filter((v) => v.length >= 3) };
}

/**
 * Ambil FAKTA dari file artefak supaya gap bisa dibaca sebagai instruksi tulis,
 * bukan sekadar nama. Deterministik (regex, tanpa PHP/LLM) dan gagal-diam: kalau
 * file tak terbaca atau tak berpola, hasil tetap array kosong.
 * @returns {{table:string|null, fillable:string[], relations:string[], props:string[], actions:string[], view:string|null}}
 */
async function readCodeFacts(norm, rel) {
  const facts = {
    table: null,
    fillable: [],
    relations: [],
    props: [],
    actions: [],
    view: null,
  };
  let src = "";
  try {
    src = await fs.readFile(path.join(norm, rel), "utf8");
  } catch (_) {
    return facts;
  }
  if (!src) return facts;

  const tbl = src.match(/\$table\s*=\s*['"]([^'"]+)['"]/);
  if (tbl) facts.table = tbl[1];

  const fill = src.match(/\$(?:fillable|casts)[^=]*=\s*\[([^\]]*)\]/is);
  if (fill) {
    facts.fillable = [...fill[1].matchAll(/['"]([\w.]+)['"]/g)]
      .map((m) => m[1])
      .slice(0, 12);
  }

  // Relasi Eloquent: function comments(): HasMany { return $this->hasMany(Comment::class...)
  for (const m of src.matchAll(
    /function\s+(\w+)\s*\([^)]*\)[^\{]*\{[^}]*?\$this->(hasMany|belongsTo|hasOne|belongsToMany|morphMany|morphTo)\(\s*([A-Za-z0-9_\\]+)::class/g,
  )) {
    facts.relations.push(`${m[1]}(): ${m[2]}(${m[3].split("\\").pop()})`);
    if (facts.relations.length >= 8) break;
  }

  // Properti publik komponen Livewire (state layar yang harus didokumentasikan).
  for (const m of src.matchAll(
    /public\s+\$([A-Za-z0-9_]+)\s*(?:=([^;\n]*))?;/g,
  )) {
    const val = (m[2] || "").trim().slice(0, 24);
    facts.props.push(val ? `${m[1]} = ${val}` : m[1]);
    if (facts.props.length >= 8) break;
  }

  // Aksi controller (method publik non-scaffold) = permukaan rute yang harus dijelaskan.
  // Untuk komponen Livewire, render() hanya boilerplate framework → disaring.
  for (const m of src.matchAll(/public\s+function\s+(\w+)\s*\(([^)]*)\)/g)) {
    if (["__construct", "__invoke", "render"].includes(m[1])) continue;
    const arg = m[2].replace(/\s+/g, " ").trim();
    facts.actions.push(
      arg ? `${m[1]}(${arg.split(":")[0].trim()})` : `${m[1]}()`,
    );
    if (facts.actions.length >= 8) break;
  }

  const vw = src.match(/\bview\(\s*['"]([^'"]+)['"]/);
  if (vw) facts.view = vw[1];

  return facts;
}

/** Rangkas fakta kode jadi satu kalimat "yang harus dijelaskan" (dipakai render). */
function factsSentence(kind, f) {
  if (!f) return "";
  const bits = [];
  if (kind === "model") {
    if (f.fillable && f.fillable.length)
      bits.push(`kolom: ${f.fillable.slice(0, 8).join(", ")}`);
    if (f.relations && f.relations.length)
      bits.push(`relasi: ${f.relations.join("; ")}`);
    if (f.table) bits.push(`tabel: ${f.table}`);
  } else if (kind === "livewire") {
    if (f.props && f.props.length) bits.push(`properti: ${f.props.join(", ")}`);
    if (f.view) bits.push(`view: ${f.view}`);
    if (f.actions && f.actions.length)
      bits.push(`aksi: ${f.actions.slice(0, 5).join("; ")}`);
  } else {
    if (f.actions && f.actions.length)
      bits.push(`aksi: ${f.actions.join("; ")}`);
    if (f.view) bits.push(`view: ${f.view}`);
  }
  return bits.join(" · ");
}

/** Ke mana gap sebaiknya ditulis — per kind, supaya saran tidak generik. */
const WHERE_TO_WRITE = {
  model:
    "README bagian **Model Data** (atau `docs/models.md`): terjemahan tiap kolom + relasi + aturan validasinya.",
  livewire:
    "README bagian **Layar/Komponen** (atau `docs/ui.md`): apa yang ditampilkan, properti state, dan aksi pengguna yang dilayani.",
  controller:
    "README bagian **Endpoint/Rute** (atau `docs/api.md`): method, path, parameter, dan hasil tiap aksi.",
  command:
    "README bagian **Perintah/CLI** (atau `docs/commands.md`): signature artisan command, opsi/argumen, dan kapan dijalankan (manual vs scheduler).",
};

/**
 * Tulis hasil scan project ini ke bucket. BUKAN append-only buta: baris lama
 * milik project yang SAMA ditulis ulang, sehingga gap yang kini sudah terdokumentasi
 * hilang dari daftar dan riwayatnya dipindah ke resolved.jsonl. Project lain tidak
 * tersentuh (hanya baris project yang discan ini yang berubah).
 */
async function reconcileBucket(project, gaps, closed, at, root = REPO_ROOT) {
  // Mekanik rekonsiliasi per-project ada di lib/gapBucket (dipakai juga QA scanner);
  // di sini hanya bentuk baris dok-spesisifiknya.
  return gap.reconcile({
    root,
    bucketRel: BUCKET_REL,
    resolvedRel: RESOLVED_REL,
    project,
    gaps,
    closed,
    at,
    keyOf: (x) => `${x.topic}|${x.kind}`,
    makeRow: (g, prior, ctx) => ({
      at: prior ? prior.at : ctx.at, // kapan pertama kali terlihat
      lastSeen: ctx.at, // kapan terakhir kali masih bolong
      project: ctx.project,
      topic: g.topic,
      kind: g.kind,
      evidence: g.matched || null,
      neededAliases: g.variants || [],
      codeFile: g.rel || null,
      code: g.facts || null,
      reason: `Kode '${g.topic}' (${g.kind}) ada di project ini tetapi tidak dijelaskan di dokumentasi.`,
      suggestion: WHERE_TO_WRITE[g.kind] || WHERE_TO_WRITE.model,
    }),
    makeResolved: (key, atMs, prj, closedNames) => {
      const [topic, kind] = key.split("|");
      return {
        at: atMs,
        project: prj,
        topic,
        kind,
        resolvedBy:
          closedNames && closedNames.length
            ? closedNames.slice(0, 8)
            : undefined,
      };
    },
  });
}

const KIND_LABEL = {
  model: "Model",
  livewire: "Livewire",
  controller: "Controller",
  command: "Perintah (artisan)",
};

/**
 * Render view Markdown manusiawi dari bucket JSONL. JSONL tetap sumber mesin
 * (dedup + status andal); file ini hanya bacaan, di-regenerate tiap audit.
 * Prinsip "jelas": tiap gap menjawab 5 hal — APA materiannya, DI MANA kodenya,
 * FAKTA apa yang harus ditulis, KE MANA dokumenya ditaruh, dan KAPAN terakhir
 * masih bolong. Urutan mengikuti prioritas jumlah project yang membutuhkan.
 */
async function renderMarkdownBucket(root = REPO_ROOT) {
  const jsonlPath = path.join(root, BUCKET_REL);
  const mdPath = path.join(root, BUCKET_MD_REL);
  const entries = await gap.readJsonl(jsonlPath);
  if (!entries.length && !(await fs.pathExists(jsonlPath))) return;

  // Grup + prioritas lintas project pakai mekanik bersama (lib/gapBucket), lalu
  // dilengkapis field dok-spesifik (files/facts/aliases) untuk render di bawah.
  const raw = gap.groupEntries(entries, {
    keyOf: (e) => `${e.topic}|${e.kind}`,
  });
  const groups = gap
    .sortGroupsByPriority(raw, (a, b) => {
      const ka = a.entries[0].kind,
        kb = b.entries[0].kind;
      return (
        ka.localeCompare(kb) ||
        a.entries[0].topic.localeCompare(b.entries[0].topic)
      );
    })
    .map((g) => {
      const rep = g.entries[0];
      const files = new Map();
      const facts = new Map();
      const aliases = new Set();
      for (const e of g.entries) {
        if (e.codeFile) files.set(e.project, e.codeFile);
        if (e.code) facts.set(e.project, e.code);
        for (const a of e.neededAliases || []) aliases.add(a);
      }
      return {
        topic: rep.topic,
        kind: rep.kind,
        projects: g.projects,
        first: g.first,
        last: g.last,
        files,
        facts,
        aliases,
      };
    });
  const byKind = {};
  for (const g of groups) (byKind[g.kind] ||= []).push(g);

  const projects = new Set(entries.map((e) => e.project));
  const ts = new Date();
  const d = (s) => (s ? String(s).slice(0, 10) : "–");
  const lines = [];
  lines.push("# 🪣 NEXUS Doc/Materi Gap Bucket");
  lines.push("");
  lines.push(
    "> Daftar **materi yang dibutuhkan tapi belum ditulis**: kode sudah dibangun, dokumentasinya belum menjelaskan.",
  );
  lines.push(
    "> **Sumber mesin:** `bucket.jsonl` di folder ini — jangan edit file ini manual; isian/centangan di sini **ditimpa ulang tiap audit**.",
  );
  lines.push(
    `> Dirender ${ts.toISOString().slice(0, 16).replace("T", " ")} UTC · **${
      groups.length
    } materi** bolong di **${projects.size} project** · per jenis: ${
      Object.entries(byKind)
        .map(([k, v]) => `${KIND_LABEL[k] || k} ${v.length}`)
        .join(", ") || "tidak ada"
    }.`,
  );
  lines.push("");
  lines.push("## Cara menutup satu gap");
  lines.push("");
  lines.push(
    "Pilih salah satu, lalu **audit ulang project-nya** (`nexus audit <project>`): gap hilang sendiri dari daftar begitu namanya muncul di dokumentasi.",
  );
  lines.push("");
  lines.push(
    "1. **Dokumentasi project** — tulis di README/`docs/*.md` dengan **menyebut nama artefaknya** (pencocokan menerima varian: `ShortUrl` ≈ `short-url` ≈ `short url` ≈ `short_url`).",
  );
  lines.push(
    "2. **Wisdom-doc HUB** — buat dokumen materinya di `memory/distilled/<rak>/`, lalu `nexus forge` agar jadi scanner/pengetahuan permanen.",
  );
  lines.push("");
  lines.push(
    "Riwayat gap yang sudah ditutup: `resolved.jsonl` (jangan dihapus — dipakai untuk melihat progres).",
  );
  lines.push("");

  if (!groups.length) {
    lines.push("## Status: bersih ✅");
    lines.push("");
    lines.push(
      "_Tidak ada gap terbuka — tiap artefak domain yang discan sudah dijelaskan di dokumentasi._",
    );
    lines.push("");
  } else {
    lines.push("## Prioritas kerja");
    lines.push("");
    lines.push(
      "Materi yang diminta paling banyak project dikerjakan lebih dulu (dampak terbesar per effort tulis).",
    );
    lines.push("");
    lines.push("| # | Materi | Jenis | Project butuh | Terakhir dicek |");
    lines.push("|---:|---|---|---:|---|");
    groups.slice(0, 25).forEach((g, i) => {
      lines.push(
        `| ${i + 1} | \`${g.topic}\` | ${KIND_LABEL[g.kind] || g.kind} | ${
          g.projects.size
        } | ${d(g.last)} |`,
      );
    });
    if (groups.length > 25)
      lines.push(
        `| … | (+${groups.length - 25} materi lain, lihat bagian per jenis) | | | |`,
      );
    lines.push("");
  }

  const order = ["model", "livewire", "controller", "command"];
  for (const k of Object.keys(byKind)) if (!order.includes(k)) order.push(k);

  for (const kind of order) {
    const arr = byKind[kind] || []; // sudah tersusun prioritas dari tabel di atas
    if (!arr.length) continue; // jenis yang kosong tidak ditampilkan (mengurangi noise)
    lines.push(`## ${KIND_LABEL[kind] || kind} — ${arr.length} materi`);
    lines.push("");
    for (const g of arr) {
      lines.push(`### \`${g.topic}\` · ${KIND_LABEL[kind] || kind}`);
      lines.push("");
      lines.push(
        `- **Dibutuhkan di (${g.projects.size}):** ${[...g.projects]
          .sort()
          .join(", ")}`,
      );
      const files = [...g.files.entries()];
      if (files.length)
        lines.push(
          `- **Kodenya:** ${files
            .slice(0, 4)
            .map(([p, f]) => `\`${p}/${f}\``)
            .join(", ")}${files.length > 4 ? `, …` : ""}`,
        );
      // Fakta dari kode = isi yang harus ditulis. Pakai project pertama sebagai contoh.
      const firstProj = [...g.projects].sort()[0];
      const sentence = factsSentence(kind, g.facts.get(firstProj));
      if (sentence)
        lines.push(
          `- **Yang harus dijelaskan:** ${sentence} (untuk ${firstProj})`,
        );
      else
        lines.push(
          "- **Yang harus dijelaskan:** _(fakta kode belum tercatat untuk entri lama — jalankan ulang `nexus audit <project>` supaya kolom/relasi/aksinya ikut dirender)_",
        );
      if (WHERE_TO_WRITE[kind])
        lines.push(`- **Tulis di mana:** ${WHERE_TO_WRITE[kind]}`);
      if (g.aliases.size)
        lines.push(
          `- **Nama yang dicari di dokumentasi:** ${[...g.aliases]
            .slice(0, 6)
            .map((a) => `\`${a}\``)
            .join(", ")}`,
        );
      lines.push(
        `- **Status:** bolong sejak ${d(g.first)}, terakhir dicek ${d(g.last)}.`,
      );
      lines.push("");
    }
  }

  await fs.ensureDir(path.dirname(mdPath));
  await fs.writeFile(mdPath, lines.join("\n"), "utf8");
}

/**
 * @param {string} targetPath project yang diaudit (hanya dibaca).
 * @param {{root?:string}} [options] `root` menggeser tempat bucket ditulis
 *        (dipakai TDD supaya state operasional repo asli tidak tersentuh).
 */
async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const findings = [];
  const norm = String(targetPath).replace(/\\/g, "/");
  const project = path.basename(String(targetPath));

  console.log(
    `🔍 '${SCANNER_NAME}' checking whether docs explain built content...`,
  );

  try {
    const [models, livewire, controllers, commands] = await Promise.all([
      listArtifacts(norm, "app/Models/*.php"),
      listArtifacts(norm, "app/Livewire/**/*.php"),
      listArtifacts(norm, "app/Http/Controllers/**/*.php"),
      listArtifacts(norm, "app/Console/Commands/**/*.php"),
    ]);

    // Controller scaffolding auth Breeze (app/Http/Controllers/Auth/**) bukan domain
    // nyata & tak butuh materi khusus → disaring agar bucket tetap bermakna.
    const realControllers = controllers.filter(
      (a) => !/(^|[\\/])Auth[\\/]/i.test(a.rel),
    );

    const artifacts = [
      ...models.map((a) => ({ ...a, kind: "model" })),
      ...livewire.map((a) => ({ ...a, kind: "livewire" })),
      ...realControllers.map((a) => ({ ...a, kind: "controller" })),
      ...commands.map((a) => ({ ...a, kind: "command" })),
    ];

    if (artifacts.length === 0) {
      findings.push({
        severity: "INFO",
        message: `Dok-coverage: tidak ada artefak domain (Model/Livewire/Controller) untuk diperiksa.`,
        file: "system",
      });
      return findings;
    }

    const { corpus, docFiles } = await buildDocCorpus(targetPath, norm);

    // Sinyal tingkat-atas: artefak domain ADA tapi NOL dokumentasi sama sekali.
    // Lebih jujur & terbaca daripada membanjiri per-artefak tanpa konteks.
    if (docFiles.length === 0) {
      findings.push({
        severity: "CRITICAL",
        message:
          `Dok-coverage ${project}: ${artifacts.length} artefak domain dibangun ` +
          "tapi TIDAK ada dokumentasi sama sekali (nol README/*.md).",
        file: "README.md",
        rationale:
          "Tanpa satu pun dokumen, tidak ada tempat bagi pembaca/pengguna memahami apa yang dibangun; seluruh artefak otomatis berstatus gap.",
        recommendation:
          "Buat README.md minimal (ringkasan + bagian Model/Layar/Endpoint/Perintah); daftar gap per artefak ada di memory/operational/gaps/doc/gaps.md.",
      });
    }

    const gaps = [];
    const documented = [];
    let covered = 0;
    for (const a of artifacts) {
      const res = isDocumented(a, corpus);
      if (res.ok) {
        covered++;
        documented.push(a.name);
      } else {
        gaps.push({
          topic: a.name,
          kind: a.kind,
          variants: res.variants,
          rel: a.rel,
        });
      }
    }

    // Lengkapi tiap gap dengan FAKTA dari file kodenya (kolom/relasi/aksi/view) supaya
    // gaps.md menjadi instruksi tulis, bukan sekadar daftar nama. Deterministik.
    for (const g of gaps) g.facts = await readCodeFacts(norm, g.rel);

    // Ditulis walau gaps kosong: baris project ini harus direkonsiliasi (gap yang
    // kini terdokumentasi keluar dari daftar).
    const at = new Date().toISOString();
    const rec = await reconcileBucket(project, gaps, documented, at, root);
    await renderMarkdownBucket(root).catch(() => {});

    const coverage = Math.round((covered / artifacts.length) * 100);

    if (gaps.length > 0) {
      findings.push({
        severity: coverage === 0 ? "CRITICAL" : "WARNING",
        message:
          `Dokumentasi belum menjelaskan ${gaps.length}/${artifacts.length} artefak ` +
          `(mis. ${gaps
            .slice(0, 5)
            .map((g) => g.topic)
            .join(", ")}` +
          `${gaps.length > 5 ? ", …" : ""}). ` +
          `Diperlukan materi/doc. Daftar + isi yang harus ditulis: ${path.join(
            "memory",
            "operational",
            "gaps",
            "doc",
            "gaps.md",
          )}` +
          (rec.added
            ? ` (${rec.added} terbuka untuk project ini)`
            : " (sudah tercatat)") +
          (rec.resolved ? ` · ${rec.resolved} gap lama ditutup` : ""),
        file: docFiles[0] || "README.md",
        rationale:
          "Konten ter-generate tapi tidak dijelaskan di dokumentasi — pembaca/pengguna tidak punya referensi.",
        recommendation:
          "Buka memory/operational/gaps/doc/gaps.md (atau `nexus gaps`) — di sana tercantum kolom/relasi/aksi yang harus ditulis. Tulis penjelasannya di README/docs project, atau buat wisdom-doc di HUB lalu `nexus forge`; kemudian `nexus audit <project>` untuk memperbarui bucket.",
      });
    } else if (rec.resolved) {
      findings.push({
        severity: "SUCCESS",
        message: `Dok-coverage ${project}: ${rec.resolved} gap lama sudah terdokumentasi dan dikeluarkan dari bucket.`,
        file: "system",
      });
    }

    findings.push({
      severity: coverage >= 80 ? "SUCCESS" : "INFO",
      message: `Dok-coverage ${project}: ${covered}/${artifacts.length} artefak didokumentasikan (${coverage}%).`,
      file: "system",
    });
  } catch (err) {
    findings.push({
      severity: "ERROR",
      message: `docs-coverage-scanner error: ${err.message}`,
      file: "system",
    });
  }

  return findings;
}

module.exports = {
  scan,
  // Pipeline Scanner LLM (Tahap 2): manifest `llm:true` + id rulebook ini.
  getRulebookId: () => "docs",
  // diekspos untuk TDD: parsing fakta & renderer adalah bagian yang paling mudah salah
  readCodeFacts,
  factsSentence,
  reconcileBucket,
  renderMarkdownBucket,
  REPO_ROOT,
  BUCKET_REL,
  BUCKET_MD_REL,
  RESOLVED_REL,
};
