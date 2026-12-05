/**
 * 🧪 TDD: Blueprint Scanner — advisory, deterministik, nol-LLM, nol-mutasi.
 *
 * Menguji SATU scanner baru (`agent/tools/scanners/blueprint-scanner.js`) yang
 * "menoleh ke belakang" atas cache `memory/operational/blueprints/`, memakai
 * predikat guard yang sama tapi HANYA melapor (tidak pernah menambal).
 *
 * Cakupan:
 *   1. analyzeBlueprint — tiap checktype menyala tepat sasaran & saling lepas
 *      (missing-schema vs shallow; prompt-leak vs empty-description); sehat → 0 gap.
 *   2. schemaFor — fallback case-insensitive.
 *   3. scan() end-to-end ke temp root — temuan + ledger.jsonl + gaps.md terisi.
 *   4. Idempoten ledger — run ulang tidak menumpuk; gejala hilang → resolved.jsonl.
 *   5. ADVISORY — scan TIDAK mengubah berkas cache (byte-identik sebelum/sesudah).
 *   6. Registrasi manifest — blueprint-scanner + write_memory_bucket; roster = 7.
 *
 * Cache asli (memory/operational/blueprints) TIDAK disentuh — semua di temp dir.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const S = require("../../agent/tools/scanners/blueprint-scanner");
const {
  MIN_DOMAIN_MODELS,
  MIN_COLUMNS_PER_MODEL,
} = require("../../agent/core/blueprintHints");

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

// Kolom siap-pakai untuk fixture.
const rich = (n) => {
  const c = {};
  for (let i = 0; i < n; i++) c[`col${i}`] = "string";
  return c;
};
const readJsonl = (p) =>
  fs.existsSync(p)
    ? fs
        .readFileSync(p, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean)
    : [];

// ── 1. analyzeBlueprint (murni, tanpa fs) ────────────────────────────────
console.log("\n— 1. analyzeBlueprint per checktype —");
const kindsOf = (bp) => S.analyzeBlueprint(bp, "x.json").map((g) => g.kind);

check(
  "model tanpa schema → bp-missing-schema",
  kindsOf({
    models: ["User", "Order"],
    schema: { User: rich(5) },
    description: "ok",
  }).includes("bp-missing-schema"),
);

check(
  "kolom dangkal (1..MIN-1) → bp-shallow-columns",
  kindsOf({
    models: ["User", "Order", "Product", "LineItem"],
    schema: {
      User: rich(5),
      Order: rich(4),
      Product: rich(4),
      LineItem: rich(2),
    },
    description: "ok",
  }).includes("bp-shallow-columns"),
);

check(
  "missing-schema & shallow LEPAS (Order 0 kolom bukan shallow)",
  (() => {
    const gaps = S.analyzeBlueprint(
      {
        models: ["User", "Order", "Product", "Invoice"],
        schema: {
          User: rich(5),
          Order: {}, // 0 → missing
          Product: rich(2), // dangkal
          Invoice: rich(4),
        },
        description: "ok",
      },
      "x.json",
    );
    const missing = gaps.find((g) => g.kind === "bp-missing-schema");
    const shallow = gaps.find((g) => g.kind === "bp-shallow-columns");
    return (
      missing &&
      missing.files.includes("Order") &&
      !missing.files.includes("Product") &&
      shallow &&
      shallow.files.includes("Product") &&
      !shallow.files.includes("Order")
    );
  })(),
);

check(
  "token SLOT → bp-placeholder-leak",
  kindsOf({
    models: ["User", "Order", "Product", "Invoice"],
    schema: {
      User: rich(5),
      Order: rich(4),
      Product: rich(4),
      Invoice: rich(4),
    },
    description: "ok",
    routes: ["/admin/<<domain-plural>>"],
  }).includes("bp-placeholder-leak"),
);

check(
  "description instruksi → bp-prompt-leak",
  kindsOf({
    models: ["User", "Order", "Product", "Invoice"],
    schema: {
      User: rich(5),
      Order: rich(4),
      Product: rich(4),
      Invoice: rich(4),
    },
    description: "Analyze the following project README carefully",
  }).includes("bp-prompt-leak"),
);

check(
  "description kosong → bp-empty-description (BUKAN prompt-leak)",
  (() => {
    const k = kindsOf({
      models: ["User", "Order", "Product", "Invoice"],
      schema: {
        User: rich(5),
        Order: rich(4),
        Product: rich(4),
        Invoice: rich(4),
      },
      description: "",
    });
    return k.includes("bp-empty-description") && !k.includes("bp-prompt-leak");
  })(),
);

check(
  `model domain < MIN_DOMAIN_MODELS(${MIN_DOMAIN_MODELS}) → bp-thin-models`,
  kindsOf({
    models: ["User", "Post"],
    schema: { User: rich(5), Post: rich(5) },
    description: "ok",
  }).includes("bp-thin-models"),
);

check(
  "blueprint sehat → 0 gap",
  S.analyzeBlueprint(
    {
      models: ["User", "Order", "Product", "Invoice"],
      schema: {
        User: rich(5),
        Order: rich(MIN_COLUMNS_PER_MODEL),
        Product: rich(MIN_COLUMNS_PER_MODEL),
        Invoice: rich(MIN_COLUMNS_PER_MODEL),
      },
      description: "A Laravel TALL Stack application for invoicing.",
      routes: ["/invoices"],
    },
    "x.json",
  ).length === 0,
);

// ── 2. schemaFor case-insensitive ────────────────────────────────────────
console.log("\n— 2. schemaFor —");
check("cocok persis", !!S.schemaFor({ Order: rich(3) }, "Order").col0);
check("fallback beda kapital", !!S.schemaFor({ order: rich(3) }, "Order").col0);
check("tak ada → undefined", S.schemaFor({ User: {} }, "Ghost") === undefined);

// ── 3–5. scan() end-to-end ke temp root ──────────────────────────────────
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-bpscan-"));
  const BPDIR = path.join(tmp, "memory", "operational", "blueprints");
  const GAPDIR = path.join(tmp, S.GAP_DIR_REL);
  const put = (proj, bp) =>
    fs.writeFileSync(
      path.join(BPDIR, `${proj}.json`),
      JSON.stringify(bp, null, 2),
    );
  fs.mkdirSync(BPDIR, { recursive: true });

  const badBp = {
    models: ["User", "Order", "Ghost"],
    schema: { User: rich(5), Order: {} },
    description: "Analyze the following",
    routes: ["/<<domain>>"],
  };
  put("bad-app", badBp);

  const cacheFile = path.join(BPDIR, "bad-app.json");
  const before = fs.readFileSync(cacheFile, "utf8");

  console.log("\n— 3. scan() bad-app → temuan + ledger —");
  const f1 = await S.scan(path.join(tmp, "bad-app"), { root: tmp });
  check(
    "findings memuat missing-schema & prompt-leak & placeholder",
    ["bp-missing-schema", "bp-prompt-leak", "bp-placeholder-leak"].every((k) =>
      readJsonl(path.join(GAPDIR, "ledger.jsonl"))
        .filter((r) => r.project === "bad-app")
        .map((r) => r.kind)
        .includes(k),
    ),
    JSON.stringify(
      readJsonl(path.join(GAPDIR, "ledger.jsonl")).map((r) => r.kind),
    ),
  );
  check(
    "ada baris pointer ledger (INFO)",
    f1.some((x) => /Ledger blueprint/.test(x.message)),
  );
  check(
    "gaps.md ter-render",
    fs.existsSync(path.join(GAPDIR, "gaps.md")) &&
      /Blueprint Gap Ledger/.test(
        fs.readFileSync(path.join(GAPDIR, "gaps.md"), "utf8"),
      ),
  );

  console.log("\n— 4. idempoten + resolved saat gejala hilang —");
  await S.scan(path.join(tmp, "bad-app"), { root: tmp });
  const rowsA = readJsonl(path.join(GAPDIR, "ledger.jsonl")).filter(
    (r) => r.project === "bad-app",
  );
  await S.scan(path.join(tmp, "bad-app"), { root: tmp });
  const rowsB = readJsonl(path.join(GAPDIR, "ledger.jsonl")).filter(
    (r) => r.project === "bad-app",
  );
  check(
    "run ulang tak menumpuk baris project ini",
    rowsA.length === rowsB.length && rowsB.length >= 3,
    `A=${rowsA.length} B=${rowsB.length}`,
  );

  // Perbaiki cache (mimik hasil guard) → gejala harus pindah ke resolved.jsonl.
  put("bad-app", {
    models: ["User", "Order", "Product", "Invoice"],
    schema: {
      User: rich(5),
      Order: rich(MIN_COLUMNS_PER_MODEL),
      Product: rich(MIN_COLUMNS_PER_MODEL),
      Invoice: rich(MIN_COLUMNS_PER_MODEL),
    },
    description: "A Laravel app for orders.",
    routes: ["/orders"],
  });
  const f2 = await S.scan(path.join(tmp, "bad-app"), { root: tmp });
  const rowsClean = readJsonl(path.join(GAPDIR, "ledger.jsonl")).filter(
    (r) => r.project === "bad-app",
  );
  check(
    "setelah bersih → 0 gap ledger + SUCCESS",
    rowsClean.length === 0 && f2.length === 1 && f2[0].severity === "SUCCESS",
    JSON.stringify(f2.map((x) => x.message)),
  );
  check(
    "gejala lama terarsip ke resolved.jsonl",
    readJsonl(path.join(GAPDIR, "resolved.jsonl")).some(
      (r) => r.project === "bad-app",
    ),
  );

  console.log("\n— 5. ADVISORY: scan tak mengubah berkas cache —");
  put("mut-look", badBp);
  const mBefore = fs.readFileSync(path.join(BPDIR, "mut-look.json"), "utf8");
  await S.scan(path.join(tmp, "mut-look"), { root: tmp });
  check(
    "cache byte-identik sebelum vs sesudah scan",
    fs.readFileSync(path.join(BPDIR, "mut-look.json"), "utf8") === mBefore,
  );

  console.log("\n— 6. project tanpa cache → SUCCESS, bucket tak tersentuh —");
  const f3 = await S.scan(path.join(tmp, "ghost-proj"), { root: tmp });
  check(
    "nol cache → satu SUCCESS non-cacat",
    f3.length === 1 &&
      f3[0].severity === "SUCCESS" &&
      /Tidak ada cache blueprint/.test(f3[0].message),
    JSON.stringify(f3.map((x) => x.message)),
  );
  check(
    "ghost-proj tak menambah baris ledger",
    !readJsonl(path.join(GAPDIR, "ledger.jsonl")).some(
      (r) => r.project === "ghost-proj",
    ),
  );

  console.log("\n— 7. registrasi manifest + roster 7 —");
  const man = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "../../agent/tools/scanners/manifest.json"),
      "utf8",
    ),
  );
  const e = man.scanners.find((s) => s.name === "blueprint-scanner");
  check(
    "blueprint-scanner terdaftar + write_memory_bucket",
    !!e &&
      e.entrypoint === "blueprint-scanner.js" &&
      e.permissions.includes("read_files") &&
      e.permissions.includes("write_memory_bucket"),
    JSON.stringify(e && e.permissions),
  );
  check(
    "roster aktif = 9",
    man.scanners.length === 9,
    `${man.scanners.length}`,
  );

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(
    `\n${failures === 0 ? "✅ SEMUA LULUS" : `❌ ${failures} GAGAL`} — BlueprintScanner.test.js`,
  );
  process.exit(failures ? 1 : 0);
})();
