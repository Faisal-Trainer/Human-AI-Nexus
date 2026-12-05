/**
 * 🧪 TDD: NalarDatasetExtractor — knalpot nalar → sampel berlabel `nalar-gen`.
 *
 * Kontrak yang dijaga (semua OFFLINE, tanpa model):
 *   - envelope blueprint TERVERIFIKASI + punya nalar → 1 sampel nalar-gen;
 *   - gerbang mutu: tanpa nalar / non-blueprint / `*.attempts` trail → DILEWATI;
 *   - `_attempts > 1` → first_attempt:false (tetap valid, bukan penolakan);
 *   - key stabil (idempoten) — ekstrak 2× → tak ada baris ganda;
 *   - output = ringkasan artifact deterministik, BUKAN JSON mentah.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const NalarDatasetExtractor = require("../../agent/tools/NalarDatasetExtractor");
const { envelopeToSample, summarizeArtifact } = NalarDatasetExtractor;

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

// fingerprint stub deterministik (stabil utk test key).
const fp = { fingerprint: (o) => "fp" + JSON.stringify(o).length };

const blueprintEnvelope = () => ({
  task_id: "task-1",
  artifact_type: "blueprint",
  problem_summary: "Buat CRUD produk",
  nalar: "Saya memilih model Product karena entitas utama penjualan.",
  artifact: {
    project_name: "tokoku",
    models: [{ name: "Product" }, { name: "Category" }],
    schema: { Product: { id: "int", name: "string" }, Category: { id: "int" } },
  },
  _attempts: 1,
});

(async () => {
  console.log("\n— 1. envelopeToSample (gerbang mutu murni) —");
  const s = envelopeToSample(blueprintEnvelope(), fp);
  check(
    "blueprint + nalar → 1 sampel source=nalar-gen",
    s && s.source === "nalar-gen" && s.task_type === "explain_design_reasoning",
    JSON.stringify(s),
  );
  check(
    "instruction memuat goal + minta nalar & rangkuman tervalidasi",
    s &&
      s.instruction.includes("Buat CRUD produk") &&
      s.instruction.includes("Jelaskan nalar desain"),
  );
  check("input = nalar model (clip)", s && s.input.includes("model Product"));
  check(
    "output = ringkasan artifact deterministik, BUKAN JSON mentah",
    s &&
      s.output.includes("Proyek: tokoku") &&
      s.output.includes("Product") &&
      !s.output.includes("{"),
    s && s.output,
  );
  check("first_attempt true saat _attempts<=1", s && s.first_attempt === true);

  const key1 = s && s.key;
  check(
    "key stabil (dipanggil 2× sama)",
    key1 && envelopeToSample(blueprintEnvelope(), fp).key === key1,
  );

  check(
    "tanpa nalar → null",
    (() => {
      const e = blueprintEnvelope();
      delete e.nalar;
      return envelopeToSample(e, fp) === null;
    })(),
  );
  check(
    "nalar whitespace-only → null",
    envelopeToSample({ ...blueprintEnvelope(), nalar: "   " }, fp) === null,
  );
  check(
    "non-blueprint → null",
    envelopeToSample({ ...blueprintEnvelope(), artifact_type: "code" }, fp) ===
      null,
  );
  check(
    "*.attempts trail → null (bukti kegagalan, bukan sampel)",
    envelopeToSample(
      { ...blueprintEnvelope(), task_id: "task-1.attempts" },
      fp,
    ) === null,
  );
  check(
    "_attempts>1 → first_attempt:false namun tetap valid",
    (() => {
      const r = envelopeToSample({ ...blueprintEnvelope(), _attempts: 3 }, fp);
      return r && r.first_attempt === false && r.source === "nalar-gen";
    })(),
  );
  check("envelope null → null", envelopeToSample(null, fp) === null);

  console.log("\n— 2. summarizeArtifact —");
  check(
    "menggabungkan proyek + model + kolom, tanpa JSON mentah",
    (() => {
      const t = summarizeArtifact(blueprintEnvelope().artifact);
      return (
        t.includes("Proyek: tokoku") &&
        t.includes("Model domain: Product, Category") &&
        t.includes("Kolom per model:") &&
        !t.includes('{"')
      );
    })(),
  );
  check("artifact kosong → string kosong", summarizeArtifact(null) === "");

  console.log("\n— 3. extractAll (I/O temp dir + dedup) —");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-nalar-"));
  const dir = path.join(root, "memory", "operational", "reasoning");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "task-1.json"),
    JSON.stringify(blueprintEnvelope()),
  );
  // envelope kedua — beda task/nalar → sampel baru.
  fs.writeFileSync(
    path.join(dir, "task-2.json"),
    JSON.stringify({
      ...blueprintEnvelope(),
      task_id: "task-2",
      nalar: "Pendekatan berbeda untuk pelanggan.",
    }),
  );
  // non-blueprint + attempts → tak boleh muncul.
  fs.writeFileSync(
    path.join(dir, "task-3.json"),
    JSON.stringify({
      ...blueprintEnvelope(),
      task_id: "task-3",
      artifact_type: "code",
    }),
  );
  fs.writeFileSync(
    path.join(dir, "task-1.attempts.json"),
    JSON.stringify({ ...blueprintEnvelope(), task_id: "task-1.attempts" }),
  );
  // envelope korup → dilewati (bukan crash).
  fs.writeFileSync(path.join(dir, "bad.json"), "{ bukan json");

  const ex = new NalarDatasetExtractor(root);
  const r1 = await ex.extractAll();
  check(
    "2 sampel (blueprint ber-nalar), non-blueprint/attempts/korup dilewati",
    r1.records === 2 && r1.bySource["nalar-gen"] === 2,
    JSON.stringify(r1),
  );
  const r2 = await ex.extractAll();
  check(
    "idempoten — extractAll 2× tetap 2 (dedup per key)",
    r2.records === 2,
    JSON.stringify(r2),
  );

  // Folder belum ada → kosong, tanpa crash.
  const empty = await new NalarDatasetExtractor(
    path.join(root, "tidak-ada"),
  ).extractAll();
  check("folder tak ada → kosong tanpa crash", empty.records === 0);

  fs.rmSync(root, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "✅ SEMUA LULUS" : `❌ ${failures} GAGAL`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
