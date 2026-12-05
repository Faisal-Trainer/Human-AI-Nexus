/**
 * 🧪 TDD Fixtures: Guard kedalaman blueprint (Kelas A & B) — deterministik, offline.
 *
 * Kelas A (`_ensureModelSchemas`): tiap model di `models[]` wajib punya entri
 *   schema; yang hilang ditambal memakai SATU rumus dengan fallback
 *   (`buildModelSchema` → deriveDomainHints → OWNER → pad timestamps).
 * Kelas B (`blueprintMetadataGuard`): `description` kosong / memuat teks instruksi
 *   prompt diganti deskripsi kanonik dari nama project. Idempoten.
 *
 * Method engine dipanggil lewat prototype tanpa konstruksi engine (tanpa LLM,
 * tanpa fs proyek). Cache asli (memory/operational/blueprints) tidak disentuh.
 */

const NexusEngine = require("../../agent/core/NexusEngine");
const {
  blueprintMetadataGuard,
  canonicalProjectDescription,
  INSTRUCTION_LEAK_RE,
} = require("../../agent/core/guards/blueprint");
const {
  buildModelSchema,
  MIN_COLUMNS_PER_MODEL,
  isShallowBlueprint,
} = require("../../agent/core/blueprintHints");

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

function shapeCtx() {
  const ctx = Object.create(NexusEngine.prototype);
  ctx.log = () => {};
  return ctx;
}

// ── 1. buildModelSchema — template kanonik ─────────────────────────────────
(function canonikSchema() {
  console.log("🚀 buildModelSchema — template kanonik kolom...");
  const user = buildModelSchema("User", new Map());
  check("User → basis auth (email unik)", user.email === "string:unique");

  const map = new Map([
    ["Expense", ["title", "amount:decimal", "category_id:foreignId"]],
  ]);
  const exp = buildModelSchema("Expense", map, MIN_COLUMNS_PER_MODEL);
  check(
    "pakai kolom hint bila ada",
    exp.amount === "decimal" && exp.title === "string",
  );
  check(
    "pad sampai ambang MIN_COLUMNS_PER_MODEL",
    Object.keys(exp).length >= MIN_COLUMNS_PER_MODEL,
  );

  const unknown = buildModelSchema("Zzz", new Map(), MIN_COLUMNS_PER_MODEL);
  check(
    "model tak dikenal → OWNER cadangan + pad",
    Object.keys(unknown).length >= MIN_COLUMNS_PER_MODEL &&
      unknown.user_id === "foreignId:constrained",
  );
})();

// ── 2. _ensureModelSchemas (Kelas A) ───────────────────────────────────────
(function ensureSchemas() {
  console.log("🚀 _ensureModelSchemas — tambal schema hilang (Kelas A)...");
  const ctx = shapeCtx();
  const bp = {
    project_name: "expense-tracker",
    models: ["User", "Expense", "BudgetCategory"],
    schema: {
      User: { name: "string" },
      Expense: {
        title: "string",
        amount: "decimal",
        category_id: "foreignId",
        user_id: "foreignId",
      },
      // BudgetCategory sengaja hilang
    },
  };
  const filled = ctx._ensureModelSchemas(bp, "expense-tracker", "");
  check("mengisi tepat 1 model hilang", filled === 1, `filled=${filled}`);
  check(
    "BudgetCategory kini punya kolom",
    bp.schema.BudgetCategory &&
      Object.keys(bp.schema.BudgetCategory).length >= 1,
  );
  check(
    "Expense yang sudah ada TIDAK ditimpa",
    bp.schema.Expense.amount === "decimal",
  );
  check("User yang sudah ada TIDAK ditimpa", bp.schema.User.name === "string");

  // idempoten: panggilan kedua menambal 0
  const again = ctx._ensureModelSchemas(bp, "expense-tracker", "");
  check("idempoten (panggilan ke-2 = no-op)", again === 0, `again=${again}`);

  // model token SLOT dilewati (jangan bikin schema utk <<...>>)
  const tok = {
    project_name: "x",
    models: ["User", "<<PrimaryModel>>"],
    schema: { User: { name: "string" } },
  };
  ctx._ensureModelSchemas(tok, "x", "");
  check(
    "model token SLOT dilewati",
    tok.schema["<<PrimaryModel>>"] === undefined,
  );
})();

// ── 3. blueprintMetadataGuard (Kelas B) ────────────────────────────────────
(function metadataGuard() {
  console.log("🚀 blueprintMetadataGuard — sanitasi description (Kelas B)...");

  // 3a. prompt bocor → diganti kanonik
  const leaked = {
    project_name: "admin-dashboard-analytics",
    description:
      "Analyze the following project README carefully (paying attention to the project name).",
  };
  const r1 = blueprintMetadataGuard.run(
    { blueprint: leaked, projectName: "admin-dashboard-analytics" },
    {},
  );
  check(
    "prompt-bocor terdeteksi & diganti",
    r1.changed === true &&
      leaked.description !== undefined &&
      !INSTRUCTION_LEAK_RE.test(leaked.description),
  );
  check(
    "deskripsi baru kanonik (non-kosong)",
    typeof leaked.description === "string" && leaked.description.length > 10,
  );

  // 3b. kosong → diisi kanonik
  const empty = { project_name: "url-shortener-app", description: "" };
  const r2 = blueprintMetadataGuard.run(
    { blueprint: empty, projectName: "url-shortener-app" },
    {},
  );
  check(
    "description kosong diisi",
    r2.changed === true &&
      /Laravel TALL Stack application/i.test(empty.description),
  );

  // 3c. sehat → dibiarkan (idempoten)
  const healthy = {
    project_name: "expense-tracker",
    description:
      "A Laravel TALL Stack application for tracking expenses and budgets.",
  };
  const r3 = blueprintMetadataGuard.run(
    { blueprint: healthy, projectName: "expense-tracker" },
    {},
  );
  check(
    "description sehat tidak diubah",
    r3.changed === false && healthy.description.includes("tracking expenses"),
  );
  const r3b = blueprintMetadataGuard.run(
    { blueprint: healthy, projectName: "expense-tracker" },
    {},
  );
  check("idempoten (run ke-2 no-op)", r3b.changed === false);

  // 3d. canonicalProjectDescription & false-positive regex
  check(
    "canonicalProjectDescription hentikan sufiks generik",
    /application/.test(canonicalProjectDescription("expense-tracker-app")),
  );
  check(
    "INSTRUCTION_LEAK_RE tidak kena deskripsi normal",
    INSTRUCTION_LEAK_RE.test("Manages bookmarks and tags for the user.") ===
      false,
  );
  check(
    "INSTRUCTION_LEAK_RE kena pola 'you are an AI'",
    INSTRUCTION_LEAK_RE.test("You are an AI assistant. Summarize.") === true,
  );
})();

// ── 4. wiring ke gerbang tulis-cache (NexusEngine) ─────────────────────────
(function wiring() {
  console.log("🚀 wiring — guard terpasang di jalur tulis cache...");
  const src = require("fs").readFileSync(
    require.resolve("../../agent/core/NexusEngine"),
    "utf8",
  );
  check("impor blueprintMetadataGuard", src.includes("blueprintMetadataGuard"));
  check(
    "dipanggil di gerbang (applyMetadataGuard)",
    src.includes("applyMetadataGuard(blueprint)"),
  );
  check(
    "Class A: noSchema didorong ke hard",
    /hard\.push\(`model tanpa schema/.test(src),
  );
})();

// ── 5. filter biaya `--shallow` (isShallowBlueprint) ────────────────────
(function shallowFilter() {
  console.log("🧮 filter --shallow — bidik model berkolom dangkal...");
  const deep = {
    models: ["Order", "Product"],
    schema: {
      Order: {
        id: "id",
        total: "decimal",
        status: "string",
        placed_at: "datetime",
      },
      Product: {
        name: "string",
        price: "decimal",
        sku: "string",
        stock: "integer",
      },
    },
  };
  const oneThin = {
    models: ["Order", "LineItem"],
    schema: {
      Order: {
        id: "id",
        total: "decimal",
        status: "string",
        placed_at: "datetime",
      },
      LineItem: { qty: "integer", unit_price: "decimal" },
    },
  };
  check(
    `semua model >= ${MIN_COLUMNS_PER_MODEL} kolom → tidak dangkal`,
    isShallowBlueprint(deep) === false,
  );
  check(
    "ada model < MIN_COLUMNS → dangkal",
    isShallowBlueprint(oneThin) === true,
  );
  check(
    "model tanpa entri schema → dangkal",
    isShallowBlueprint({ models: ["Ghost"], schema: {} }) === true,
  );
  check(
    "blueprint kosong/null → tidak dangkal",
    isShallowBlueprint({}) === false && isShallowBlueprint(null) === false,
  );
  const mainSrc = require("fs").readFileSync(
    require.resolve("../../agent/main"),
    "utf8",
  );
  check(
    "main.js mengenal flag --shallow + impor predikatnya",
    mainSrc.includes('"--shallow"') && mainSrc.includes("isShallowBlueprint"),
  );
})();

process.exit(failures ? 1 : 0);
