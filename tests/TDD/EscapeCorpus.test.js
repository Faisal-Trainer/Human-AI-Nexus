/**
 * 🧪 TDD: FIX#42 Escape Corpus — jembatan verifikasi-gagal → korpus harness.
 *
 * Menutup lubang struktural: pairs.jsonl hanya berisi cacat yang SUDAH diguard,
 * sehingga cluster korpus selalu di-keyed nama guard manifest → propose id-collision,
 * probe redundant. Escape = cacat yang LOLOS semua guard (tertangkep verifikasi),
 * namespace guard `escape:<kind>` (BUKAN id manifest) → lolos tabrakan + redundant.
 *
 * Semua OFFLINE di tmp dir; tidak menyentuh logs/ atau memory/ nyata.
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const EscapeRecorder = require("../../agent/core/guards/EscapeRecorder");
const { extractArtifact } = EscapeRecorder;
const EvidenceStore = require("../../agent/core/harness/EvidenceStore");
const GuardProposer = require("../../agent/core/harness/GuardProposer");
const { probe } = require("../../agent/core/harness/CounterfactualProbe");

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("  ✅ " + name);
  else {
    failures++;
    console.log("  ❌ " + name + (extra ? " :: " + extra : ""));
  }
}

async function tmpRoot() {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-escape-"));
  return d;
}

(async () => {
  // ── 1. extractArtifact (pure-ish I/O): path di pesan error → ISI FILE ──
  console.log("\n🚀 extractArtifact — error → artefak kode...");
  const sbx = await tmpRoot();
  await fs.outputFile(
    path.join(sbx, "app", "Models", "Escaped.php"),
    "<?php class Escaped { public $x = NEXUS_ESCAPE_MARKER_Q(); }\n",
  );
  const abs = path.join(sbx, "app", "Models", "Escaped.php");
  const found = extractArtifact(sbx, `PHP ParseError: ${abs} on line 1`);
  check(
    "menemukan file dari path absolut",
    found && /NEXUS_ESCAPE_MARKER_Q/.test(found.content),
  );
  check(
    "relPath relatif ke root",
    found &&
      String(found.relPath).replace(/\\/g, "/") === "app/Models/Escaped.php",
    found && found.relPath,
  );
  check(
    "tanpa path file → null",
    extractArtifact(sbx, "Undefined symbol tanpa path sama sekali") === null,
  );

  // ── 2. EscapeRecorder.record: tulis baris escape, artefak nyata ──
  console.log("\n🚀 EscapeRecorder.record — escapes.jsonl...");
  const tele = await tmpRoot();
  const rec = new EscapeRecorder({
    rootPath: sbx,
    telemetryDir: tele,
    getProject: () => "url-shortener-app",
  });
  const wrote = rec.record({
    kind: "Runtime",
    project: "url-shortener-app",
    artifactText: `Exception in ${abs}: boom`,
  });
  const lines = (
    await fs.readFile(path.join(tele, "escapes.jsonl"), "utf8").catch(() => "")
  )
    .split("\n")
    .filter(Boolean);
  const row = JSON.parse(lines[0] || "{}");
  check("record menulis satu baris", wrote === true && lines.length === 1);
  check(
    "guard ternamespace escape:runtime (lowercase)",
    row.guard === "escape:runtime",
    row.guard,
  );
  check(
    "before = isi file rusak",
    /NEXUS_ESCAPE_MARKER_Q/.test(String(row.before)),
  );
  check("after kosong (tak ada guard penuntas)", row.after === "");
  check("kind ternormalisasi lowercase", row.kind === "runtime");

  // tanpa artefak → skip (jujur), baris tidak bertambah
  const wrote2 = rec.record({
    kind: "route",
    artifactText: "route gagal tanpa path file",
  });
  const lines2 = (await fs.readFile(path.join(tele, "escapes.jsonl"), "utf8"))
    .split("\n")
    .filter(Boolean);
  check(
    "tanpa artefak kode → DILEWATI",
    wrote2 === false && lines2.length === 1,
  );

  // gerbang env
  process.env.NEXUS_HARNESS_ESCAPES = "0";
  check(
    "NEXUS_HARNESS_ESCAPES=0 → dinonaktif",
    EscapeRecorder.isEnabled() === false,
  );
  const wroteOff = rec.record({ kind: "test", artifactText: `err ${abs}` });
  check("saat OFF record() = false", wroteOff === false);
  delete process.env.NEXUS_HARNESS_ESCAPES;
  check("default ON", EscapeRecorder.isEnabled() === true);

  // ── 3. EvidenceStore: escapes masuk contrasts() + corpus() ──
  console.log("\n🚀 EvidenceStore — ingest escapes ke korpus...");
  const es = new EvidenceStore({ rootPath: sbx, telemetryDir: tele });
  check("escapesFile path benar", /escapes\.jsonl$/.test(es.escapesFile()));
  const contrasts = es.contrasts();
  const esc = contrasts.find((c) => c.isEscape);
  check("contrasts memuat baris escape", !!esc);
  check("escape guard = escape:runtime", esc && esc.guard === "escape:runtime");
  check("escape after kosong", esc && esc.after === "");
  const clusters = es.corpus();
  const ec = clusters.find((c) => c.guard === "escape:runtime");
  check("corpus cluster escape terbentuk", !!ec && ec.hits >= 1);

  // ── 4. GuardProposer: cluster escape lolos tabrakan + prompt jujur ──
  console.log(
    "\n🚀 GuardProposer — escape bukan id manifest, prompt UNGUARDED...",
  );
  const gp = new GuardProposer({ evidence: es });
  const ids = gp.existingIds();
  check(
    "existingIds tak memuat escape:runtime",
    !ids.includes("escape:runtime"),
  );
  check(
    "normalizeId('escape-runtime') bukan guard nyata",
    !ids.includes("escape-runtime"),
  );
  const v = GuardProposer.validateDescriptor(
    {
      id: "escape-runtime-guard",
      detect_regex: "NEXUS_ESCAPE",
      positive_samples: ["x NEXUS_ESCAPE"],
      negative_samples: ["bersih"],
      fix_regex: "NEXUS_ESCAPE",
      fix_replacement: "ok",
    },
    ids,
  );
  check(
    "descriptor utk defect escape lolos (no id-collision)",
    v.ok === true,
    v.errors.join(";"),
  );
  const prompt = gp.buildPrompt(
    {
      guard: "escape:runtime",
      pipeline: "verify",
      project: "url-shortener-app",
      hits: 3,
      samples: [{ before: "kode rusak", after: "", hits: 3 }],
    },
    { roster: [] },
  );
  check("prompt cluster escape menyebut UNGUARDED", /UNGUARDED/.test(prompt));

  // ── 5. CounterfactualProbe: escape tak dianggap redundant ──
  console.log(
    "\n🚀 CounterfactualProbe — defect escape tanpa pemilik guard...",
  );
  const descriptor = {
    id: "escape-runtime-guard",
    detect_regex: "NEXUS_ESCAPE_MARKER_Q",
    detect_flags: "m",
    fix_regex: "NEXUS_ESCAPE_MARKER_Q\\(\\)",
    fix_replacement: "safeCall()",
    positive_samples: ["$x = NEXUS_ESCAPE_MARKER_Q();"],
    negative_samples: ["$x = safeCall();"],
  };
  const score = probe(
    descriptor,
    [
      {
        before: "class E { $x = NEXUS_ESCAPE_MARKER_Q(); }",
        after: "",
        fingerprint: "f1",
      },
    ],
    [],
  );
  check(
    "coverage >= 1 terhadap defect escape",
    score.coverage >= 1,
    `cov=${score.coverage}`,
  );
  check("redundancy = 0 (tak ada guard pemilik)", score.redundancy === 0);
  check("falsePositive = 0 (after kosong)", score.falsePositive === 0);
  check(
    "verdict suggest utk guard baru atas escape",
    score.verdict === "suggest",
    score.verdict,
  );

  // ── 6. FIX#42b merge: guard generated HARUS masuk pipeline eksekusi ──
  // Adopt menulis generated/<id>.js + entri manifest; tanpa merge ini guard itu
  // cuma kosmetik (hidup di registry/probe tapi tak pernah menyapu kode nyata).
  console.log(
    "\n\ud83d\ude80 FIX#42b merge — guard generated ke pipeline eksekusi...",
  );
  const Guards = require("../../agent/core/guards");
  const Livewire = require("../../agent/core/guards/livewire");
  const lwIds = Livewire.reconcileGuards.map((g) => g.id);
  const recIds = Guards.RECONCILE_LIVEWIRE.map((g) => g.id).filter((id) =>
    lwIds.includes(id),
  );
  check(
    "pipeline statis tak terganggu (prefix utuh, byte-identik saat kosong)",
    recIds.length === lwIds.length &&
      lwIds.every((id, i) => recIds[i] === id),
  );
  const genId = "escmerge-" + Date.now();
  const genDir = path.join(
    __dirname,
    "..",
    "..",
    "agent",
    "core",
    "guards",
    "generated",
  );
  await fs.ensureDir(genDir);
  const genFile = path.join(genDir, genId + ".js");
  await fs.outputFile(
    genFile,
    `module.exports = { g: { id: ${JSON.stringify(genId)}, run(ctx) { return { ctx, changed: false }; } } };\n`,
  );
  const entry = {
    id: genId,
    kind: "guard",
    pipeline: "RECONCILE_LIVEWIRE",
    file: "generated/" + genId + ".js",
    enabled: true,
  };
  const merged = Guards.generatedFor("RECONCILE_LIVEWIRE", [entry]);
  check(
    "guard generated dimuat dari file & di-merge ke pipeline",
    merged.length === 1 && merged[0].id === genId,
    JSON.stringify(merged.map((m) => (m && m.id) || null)),
  );
  check(
    "pipeline beda → TIDAK di-merge",
    Guards.generatedFor("VIEW_PIPELINE", [entry]).length === 0,
  );
  check(
    "kind function diabaikan (bukan objek guard)",
    Guards.generatedFor("RECONCILE_LIVEWIRE", [{ ...entry, kind: "function" }])
      .length === 0,
  );
  check(
    "file non-generated diabaikan (hanya generated/* yang boleh merge)",
    Guards.generatedFor("RECONCILE_LIVEWIRE", [
      { ...entry, file: "livewire.js" },
    ]).length === 0,
  );
  process.env["NEXUS_GUARD_" + genId.toUpperCase().replace(/[^A-Z0-9]/g, "_")] =
    "0";
  check(
    "saklar isEnabled=0 → tidak di-merge",
    Guards.generatedFor("RECONCILE_LIVEWIRE", [entry]).length === 0,
  );
  delete process.env[
    "NEXUS_GUARD_" + genId.toUpperCase().replace(/[^A-Z0-9]/g, "_")
  ];
  await fs.remove(genFile).catch(() => {});

  await fs.remove(sbx).catch(() => {});
  await fs.remove(tele).catch(() => {});

  console.log(
    `\n${failures === 0 ? "✅" : "❌"} EscapeCorpus: ${failures} failure(s)`,
  );
  process.exit(failures > 0 ? 1 : 0);
})();
