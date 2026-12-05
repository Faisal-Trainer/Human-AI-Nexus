/**
 * 🧪 TDD Fixtures: kualitas blueprint — shape gate P0 (plan_BLUEPRINT_QUALITY_FIX).
 *
 * Semua deterministik dan offline: guard placeholder, `_validateBlueprintShape`,
 * `_blueprintNames`, `_mergeFallbackShape`, `_quarantineBlueprintReject` dipanggil
 * lewat prototype NexusEngine tanpa konstruksi engine (tanpa LLM, tanpa fs proyek).
 * Penulis file hanya menyentuh temp dir — cache asli (memory/operational/blueprints)
 * tidak pernah disentuh.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const NexusEngine = require("../../agent/core/NexusEngine");
const Guards = require("../../agent/core/guards");
const GuardRunner = Guards.GuardRunner;
const {
  blueprintPlaceholderGuard,
  findPlaceholderLeaks,
  deriveBlueprintNames,
} = require("../../agent/core/guards/blueprint");

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

// Instance ringan: method shape gate murni hanya butuh this.log / helper penamaan.
function shapeCtx() {
  const ctx = Object.create(NexusEngine.prototype);
  ctx.log = () => {};
  return ctx;
}

function healthyBlueprint() {
  return {
    project_name: "expense-tracker",
    models: ["User", "Expense", "BudgetCategory"],
    schema: {
      User: { name: "string", email: "string:unique", password: "text" },
      Expense: {
        title: "string",
        amount: "decimal",
        category_id: "foreignId:constrained",
        user_id: "foreignId:constrained",
      },
      BudgetCategory: {
        title: "string",
        description: "text:nullable",
        user_id: "foreignId:constrained",
      },
    },
    migrations: [
      "create_users_table",
      "create_expenses_table",
      "create_budget_categories_table",
    ],
    livewire_components: ["expense-summary-cards", "expense-entry-form"],
    seeders: ["UserSeeder", "ExpenseSeeder"],
    factories: ["UserFactory", "ExpenseFactory"],
    routes: ["/dashboard", "/expenses"],
    relationships: [
      { model: "User", type: "hasMany", target: "Expense" },
      { model: "Expense", type: "belongsTo", target: "BudgetCategory" },
    ],
  };
}

// ── 1. Guard: deteksi + substitusi token SLOT (bukan penghapusan buta) ──────
(function guardSubstitution() {
  console.log("🚀 blueprintPlaceholderGuard — substitusi deterministik...");
  const bp = healthyBlueprint();
  bp.routes = ["/dashboard", "/<<domain-plural>>", "<<domain>>-manager"];
  bp.models = ["User", "Token"];
  bp.schema.Token = {
    title: "string",
    description: "text",
    user_id: "foreignId",
  };

  const before = findPlaceholderLeaks(bp);
  check(
    "detect: menemukan bocor di routes",
    before.length > 0,
    before.join(","),
  );

  const res = blueprintPlaceholderGuard.run(
    { blueprint: bp },
    { names: { primary: "Token", table: "tokens", kebabModel: "token" } },
  );
  check(
    "fix: routes/<<domain-plural>> → /tokens",
    bp.routes[1] === "/tokens",
    bp.routes[1],
  );
  check(
    "fix: <<domain>>-manager → token-manager",
    bp.routes[2] === "token-manager",
    bp.routes[2],
  );
  check("fix: melapor changed", res.changed === true);
  check(
    "fix: tidak menghapus entri (panjang tetap)",
    bp.routes.length === 3,
    String(bp.routes.length),
  );
  check("bersih: tidak ada sisa token", findPlaceholderLeaks(bp).length === 0);

  // idempoten — run kedua di atas hasil pertama = no-op
  const again = blueprintPlaceholderGuard.run({ blueprint: bp }, {});
  check(
    "idempoten: run kedua no-op",
    again.changed === false && again.ctx.leaked === undefined,
  );

  // kunci object schema juga token (<<PrimaryModel>> → Pascal)
  const keyed = healthyBlueprint();
  keyed.schema = {
    User: keyed.schema.User,
    "<<PrimaryModel>>": { title: "string" },
  };
  blueprintPlaceholderGuard.run(
    { blueprint: keyed },
    { names: { primary: "Expense", table: "expenses", kebabModel: "expense" } },
  );
  check(
    "fix: kunci schema token diganti nama model",
    !!keyed.schema.Expense && !keyed.schema["<<PrimaryModel>>"],
    Object.keys(keyed.schema).join(","),
  );
})();

// ── 2. Guard: tanpa kandidat model → residual (bukan tebak buta) ────────────
(function guardNoCandidate() {
  console.log("🚀 blueprintPlaceholderGuard — tanpa kandidat model...");
  const bp = healthyBlueprint();
  bp.models = ["User"];
  delete bp.schema.Expense;
  delete bp.schema.BudgetCategory;
  bp.routes = ["/dashboard", "/<<domain-plural>>"];

  const res = blueprintPlaceholderGuard.run({ blueprint: bp }, {});
  check(
    "reject-by-design: token dibiarkan, tidak ditebak",
    bp.routes[1] === "/<<domain-plural>>",
  );
  check(
    "residual dilaporkan ke caller",
    Array.isArray(res.ctx.leaked) ? res.ctx.leaked > 0 : res.ctx.leaked > 0,
    JSON.stringify(res.ctx.leaked),
  );
  check(
    "shape gate mengubah residual jadi hard-defect",
    shapeCtx()
      ._validateBlueprintShape(bp)
      .hard.some((h) => h.includes("token SLOT")),
  );
})();

// ── 3.deriveBlueprintNames (helper engine, sama dengan penamaan migrasi) ───
(function nameDerivation() {
  console.log("🚀 _blueprintNames — kanonisasi nama dari model domain...");
  const ctx = shapeCtx();
  const bp = healthyBlueprint();
  const names = ctx._blueprintNames(bp);
  check(
    "primary = model domain pertama (bukan User)",
    names.primary === "Expense",
    names.primary,
  );
  check(
    "table memakai _pluralSnakeLocal",
    names.table === "expenses",
    names.table,
  );
  check(
    "kebabModel untuk route/komponen",
    names.kebabModel === "expense",
    names.kebabModel,
  );

  // model token tidak boleh jadi kandidat
  const dirty = healthyBlueprint();
  dirty.models = ["User", "<<PrimaryModel>>", "ApiKey"];
  check(
    "model bertanda SLOT dilewati",
    ctx._blueprintNames(dirty).primary === "ApiKey",
    ctx._blueprintNames(dirty).primary,
  );
  check(
    "tanpa model domain → null",
    ctx._blueprintNames({ models: ["User"] }) === null,
  );
  check(
    "helper guard standalone konsisten dgn engine",
    deriveBlueprintNames(bp).table === names.table,
  );
})();

// ── 4. _validateBlueprintShape — 6 aturan §P0 ──────────────────────────────
(function shapeValidator() {
  console.log("🚀 _validateBlueprintShape — aturan keras & lembut...");
  const ctx = shapeCtx();

  const ok = ctx._validateBlueprintShape(healthyBlueprint());
  check(
    "blueprint sehat lolos (hard kosong)",
    ok.ok === true && ok.hard.length === 0,
    ok.hard.join("; "),
  );

  for (const key of [
    "models",
    "schema",
    "migrations",
    "routes",
    "livewire_components",
    "seeders",
    "relationships",
  ]) {
    const bp = healthyBlueprint();
    bp[key] = Array.isArray(bp[key]) ? [] : {};
    const r = ctx._validateBlueprintShape(bp);
    check(
      `hard: field wajib kosong → ${key}`,
      !r.ok && r.hard.some((h) => h.includes(key)),
      r.hard.join("; "),
    );
  }

  const thin = healthyBlueprint();
  thin.models = ["User"];
  check("hard: tanpa model domain", !ctx._validateBlueprintShape(thin).ok);

  const leaked = healthyBlueprint();
  leaked.livewire_components = ["<<domain>>-manager"];
  check(
    "hard: token SLOT tersisa",
    ctx
      ._validateBlueprintShape(leaked)
      .hard.some((h) => h.includes("token SLOT")),
  );

  const badRoutes = healthyBlueprint();
  badRoutes.routes = ["/dashboard", "expenses list", "expenses"];
  const rr = ctx._validateBlueprintShape(badRoutes);
  check(
    "hard: route rusak (tanpa / atau ber-spasi)",
    rr.hard.some((h) => h.includes("route tidak valid")),
    rr.hard.join("; "),
  );

  // soft: tidak memblokir, hanya dicatat
  const dup = healthyBlueprint();
  dup.models = ["User", "Expense", "Expense"];
  const dres = ctx._validateBlueprintShape(dup);
  check(
    "soft: model dobel tidak menolak",
    dres.ok === true && dres.soft.some((s) => s.includes("dobel")),
  );

  const noSchema = healthyBlueprint();
  delete noSchema.schema.BudgetCategory;
  const nres = ctx._validateBlueprintShape(noSchema);
  // KELAS A kini KERAS: model tanpa entri schema tidak boleh lolos ke cache.
  check(
    "hard: model tanpa schema → ditolak (Kelas A diaktifkan)",
    nres.ok === false && nres.hard.some((h) => h.includes("tanpa schema")),
    JSON.stringify({ ok: nres.ok, hard: nres.hard }),
  );
  // Repair deterministik: _mergeFallbackShape mengisi entri schema yang hilang.
  const repaired = ctx._mergeFallbackShape(
    JSON.parse(JSON.stringify(noSchema)),
    "expense-tracker",
    "",
  );
  const afterRepair = ctx._validateBlueprintShape(repaired);
  check(
    "repair: model tanpa schema tertambal lalu lolos gerbang",
    Object.keys((repaired.schema || {}).BudgetCategory || {}).length >= 1 &&
      afterRepair.ok === true,
    JSON.stringify(afterRepair.hard),
  );

  const dangling = healthyBlueprint();
  dangling.relationships.push({
    model: "Expense",
    type: "belongsTo",
    target: "Ghost",
  });
  check(
    "soft: relationship menggantung → peringatan (bukan tolak)",
    ctx._validateBlueprintShape(dangling).ok === true,
  );

  check(
    "non-objek ditolak aman",
    ctx._validateBlueprintShape(null).ok === false &&
      ctx._validateBlueprintShape("x").ok === false,
  );
})();

// ── 5. _mergeFallbackShape — jalan pemulihan sebelum reject ─────────────────
(function fallbackMerge() {
  console.log(
    "🚀 _mergeFallbackShape — tambal deterministik, jangan mengarang...",
  );
  const ctx = shapeCtx();

  // (a) models tipis + routes rusak → setelah ditambal harus lolos shape gate
  const broken = healthyBlueprint();
  broken.models = ["User"];
  broken.schema = { User: broken.schema.User };
  broken.routes = ["expenses list"];
  broken.relationships = [];
  const merged = ctx._mergeFallbackShape(broken, "expense-tracker", "");
  const after = ctx._validateBlueprintShape(merged);
  check(
    "pulih: hasil tambalan lolos shape gate",
    after.ok === true,
    after.hard.join("; "),
  );
  check(
    "pulih: model domain fallback bernama project (bukan generic)",
    merged.models.some((m) => m !== "User" && /Expense/.test(m)),
    merged.models.join(","),
  );
  check(
    "pulih: route valid semua",
    merged.routes.every(
      (r) => typeof r === "string" && r.startsWith("/") && !/\s/.test(r),
    ),
    merged.routes.join(","),
  );

  // (b) idempoten + tidak menimpa bagian yang sudah benar
  const healthy = healthyBlueprint();
  const snapshot = JSON.stringify(healthy);
  ctx._mergeFallbackShape(healthy, "expense-tracker", "");
  check(
    "idempoten: blueprint sehat tidak berubah",
    JSON.stringify(healthy) === snapshot,
  );

  // (c) model benar dipertahankan, tidak dibuat-buat
  const keep = healthyBlueprint();
  keep.routes = [];
  const kept = ctx._mergeFallbackShape(keep, "expense-tracker", "");
  check(
    "hemat: model asli tidak diganti",
    kept.models.join(",") === keep.models.join(","),
    kept.models.join(","),
  );
  check("isi yang hilang dilengkapi", kept.routes.length > 0);
})();

// ── 6. P2: hint entitas domain deterministik (sumber blueprint tipis) ──────
(function domainHints() {
  console.log("🚀 blueprintHints — usulan entitas domain deterministik...");
  const {
    deriveDomainHints,
    domainHintsPrompt,
    domainHintsReadmeLines,
    MIN_DOMAIN_MODELS,
    MIN_COLUMNS_PER_MODEL,
    MIN_LIVEWIRE_COMPONENTS,
  } = require("../../agent/core/blueprintHints");

  check(
    "ambang minimal diekspor (3 model domain, 4 kolom, 3 komponen)",
    MIN_DOMAIN_MODELS === 3 &&
      MIN_COLUMNS_PER_MODEL === 4 &&
      MIN_LIVEWIRE_COMPONENTS === 3,
  );

  const twoFa = deriveDomainHints("two-factor-auth-system", "Tags: 2fa, mfa");
  check(
    "kata-kunci 2fa → kandidat spesifik-domain",
    twoFa.models.some((m) => m.name === "RecoveryCode") &&
      twoFa.models.some((m) => m.name === "LoginAttempt"),
    JSON.stringify(twoFa.models.map((m) => m.name)),
  );
  check(
    "setiap kandidat bawa contoh kolom fungsional (bukan title/description saja)",
    twoFa.models.every((m) => Array.isArray(m.cols) && m.cols.length >= 2),
  );

  const shortener = deriveDomainHints(
    "url-shortener-app",
    "Short link manager with analytics",
  );
  check(
    "kata-kunci link → ShortUrl + ClickStat",
    shortener.models.some((m) => m.name === "ShortUrl") &&
      shortener.models.some((m) => m.name === "ClickStat"),
    JSON.stringify(shortener.models.map((m) => m.name)),
  );

  const unknown = deriveDomainHints("weird-thing-42", "");
  check(
    "tanpa kata-kunci → tetap 3 kandidat bentuk record (bukan kosong)",
    unknown.models.length >= 3 && unknown.groups[0] === "generic",
    JSON.stringify(unknown),
  );

  // INVARIAN regresi: kata umum dari footer/casing tidak boleh memancing group
  const footer = deriveDomainHints(
    "random-tool-name",
    "Generated by Nexus Autonomous Pipeline.\nThis scaffold was generated automatically.",
  );
  check(
    "kata 'generated' dari footer tidak memicu group ai",
    footer.groups[0] === "generic",
    JSON.stringify(footer.groups),
  );
  check(
    "'productivity' tidak dianggap commerce (harus pakai batas kata)",
    deriveDomainHints("ai-powered-productivity-platform", "Tags: productivity")
      .groups[0] !== "commerce",
  );
  check(
    "kata-kunci cqrs → Command + DomainEvent (bukan group sekolah)",
    (() => {
      const h = deriveDomainHints("cqrs-dashboard-system", "Tags: cqrs");
      return (
        h.groups[0] === "cqrs" && h.models.some((m) => m.name === "DomainEvent")
      );
    })(),
  );

  const prompt = domainHintsPrompt("expense-tracker", "Tags: expense, budget");
  check(
    "blok prompt menamai bagian + menyatakan boleh diganti",
    prompt.includes("DOMAIN ENTITY HINTS") &&
      /boleh|BUKAN paksaan/i.test(prompt),
  );
  check(
    "INVARIAN: hint tidak pernah membawa token SLOT",
    !/<<|>>/.test(prompt) &&
      !/<<|>>/.test(domainHintsReadmeLines("expense-tracker", "").join("\n")),
  );

  const readmeLines = domainHintsReadmeLines(
    "two-factor-auth-system",
    "Tags: 2fa",
  );
  check(
    "baris README memuat angka minimal yang sama dgn prompt",
    readmeLines.length === 2 &&
      readmeLines[1].includes(String(MIN_DOMAIN_MODELS)) &&
      readmeLines[1].includes(String(MIN_COLUMNS_PER_MODEL)) &&
      readmeLines[1].includes("-manager") &&
      readmeLines[1].includes(String(MIN_LIVEWIRE_COMPONENTS)),
    readmeLines.join(" | "),
  );

  // soft-gate: dua aturan baru P2 tidak boleh menolak hasil yang sah
  const ctx = shapeCtx();
  const thinDomain = healthyBlueprint();
  thinDomain.models = ["User", "Expense"];
  thinDomain.schema.BudgetCategory && delete thinDomain.schema.BudgetCategory;
  thinDomain.relationships = [
    { model: "User", type: "hasMany", target: "Expense" },
  ];
  const softRes = ctx._validateBlueprintShape(thinDomain);
  check(
    "soft: model domain < 3 dicatat tapi tidak menolak",
    softRes.ok === true && softRes.soft.some((s) => s.includes("model domain")),
    softRes.soft.join("; "),
  );

  const genericLw = healthyBlueprint();
  genericLw.livewire_components = ["expense-manager", "expense-dashboard"];
  const lwRes = ctx._validateBlueprintShape(genericLw);
  check(
    "soft: livewire seluruhnya -manager/-dashboard dicatat",
    lwRes.ok === true && lwRes.soft.some((s) => s.includes("-manager")),
    lwRes.soft.join("; "),
  );

  // regresi sumber: CETAKAN prompt tidak lagi mengajarkan pola yang dilarang
  const src = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "core", "NexusEngine.js"),
    "utf8",
  );
  check(
    "template prompt tidak lagi memakai <-manager/-dashboard>",
    !/"livewire_components": \["<<domain>>-manager"/.test(src) &&
      src.includes('"<<domain>>-table", "<<domain>>-form"'),
  );
  check(
    "prompt memuat aturan kedalaman & penamaan livewire (rule 5 & 6)",
    src.includes("ARCHITECTURE DEPTH (MANDATORY") &&
      src.includes("LIVEWIRE NAMING (MANDATORY") &&
      src.includes("${domainHintsPrompt(projectName, readmeContent)"),
  );
})();

// ── 7. P2b: fallback deterministik ikut ambang domain ──────────────────────
(function domainFallback() {
  console.log(
    "🚀 _generateFallbackBlueprint — fallback tidak lagi menghasilkan blueprint tipis...",
  );
  const {
    MIN_DOMAIN_MODELS,
    MIN_COLUMNS_PER_MODEL,
    MIN_LIVEWIRE_COMPONENTS,
    isThinBlueprint,
  } = require("../../agent/core/blueprintHints");
  const ctx = shapeCtx();
  const snake = (n) =>
    String(n)
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase();

  const fb = ctx._generateFallbackBlueprint(
    "two-factor-auth-system",
    "Tags: 2fa, mfa, totp",
  );
  const domain = fb.models.filter((m) => String(m).toLowerCase() !== "user");

  check(
    "fallback 2fa: model domain ≥ ambang dan tidak tipis",
    domain.length >= MIN_DOMAIN_MODELS && !isThinBlueprint(fb),
    JSON.stringify(fb.models),
  );
  check(
    "fallback: tiap model domain punya ≥ ambang kolom",
    domain.every(
      (m) => Object.keys(fb.schema[m] || {}).length >= MIN_COLUMNS_PER_MODEL,
    ),
    JSON.stringify(fb.schema),
  );
  check(
    "fallback: livewire berpola layar nyata, bukan -manager/-dashboard",
    fb.livewire_components.length >= MIN_LIVEWIRE_COMPONENTS &&
      fb.livewire_components.every((c) => !/-(manager|dashboard)$/.test(c)),
    JSON.stringify(fb.livewire_components),
  );
  check(
    "fallback: routes menutup permukaan CRUD (index/create/detail)",
    fb.routes.length >= 4 &&
      fb.routes.some((r) => r.includes("{id}")) &&
      fb.routes.some((r) => r.endsWith("/create")),
    JSON.stringify(fb.routes),
  );
  check(
    "fallback: migration + seeder + factory ada untuk SETIAP model",
    domain.every(
      (m) =>
        fb.migrations.some((x) => x === `create_${snake(m)}s_table`) &&
        fb.seeders.includes(`${m}Seeder`) &&
        fb.factories.includes(`${m}Factory`),
    ),
    [fb.migrations.join(","), fb.seeders.join(",")].join(" | "),
  );
  check(
    "fallback: tidak ada relasi menggantung",
    fb.relationships.every(
      (r) => fb.models.includes(r.model) && fb.models.includes(r.target),
    ),
    JSON.stringify(fb.relationships),
  );
  check(
    "fallback: nama tabel memakai rumus plural kanonik (Category → categories)",
    ctx
      ._generateFallbackBlueprint("book-category-system", "")
      .migrations.includes("create_book_categories_table"),
    ctx
      ._generateFallbackBlueprint("book-category-system", "")
      .migrations.join(","),
  );

  const shape = ctx._validateBlueprintShape(fb);
  check(
    "fallback lolos gerbang keras dan tidak memicu soft issue P2",
    shape.ok === true &&
      !shape.soft.some((s) => /model domain|-manager/.test(s)),
    JSON.stringify(shape),
  );

  const stranger = ctx._generateFallbackBlueprint("mystery-tool-x", "");
  check(
    "INVARIAN: nama tanpa kata-kunci tetap kaya & bersih dari SLOT",
    !isThinBlueprint(stranger) && !/<<|>>/.test(JSON.stringify(stranger)),
    JSON.stringify(stranger.models),
  );

  const src = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "core", "NexusEngine.js"),
    "utf8",
  );
  check(
    "sumber fallback tidak lagi menulis pola lama dari nama project",
    !src.includes("`${projectName}-dashboard`") &&
      !src.includes("`${projectName}-manager`"),
  );
  check(
    "sumber fallback memakai blueprintHints (satu rumus ambang)",
    src.includes("deriveDomainHints(projectName, readmeContent)") &&
      src.includes("domainModels.length >= MIN_DOMAIN_MODELS"),
  );

  // ✂️ P3: filter biaya di CLI harus berbasis ambang yang sama, bukan angka baru.
  const cli = fs.readFileSync(
    path.join(__dirname, "..", "..", "agent", "main.js"),
    "utf8",
  );
  check(
    "filter biaya P3 tersedia di CLI (--thin/--leaked/--below/--only)",
    typeof isThinBlueprint === "function" &&
      cli.includes('args.includes("--thin")') &&
      cli.includes('args.includes("--leaked")') &&
      cli.includes('args.indexOf("--below")') &&
      cli.includes('args.indexOf("--only")'),
  );
  check(
    "harness skor bisa di-require in-process tanpa ikut mencetak",
    (() => {
      const scorer = require("../../scripts/blueprint_score.js");
      return (
        typeof scorer.scoreBlueprint === "function" &&
        scorer.scoreBlueprint(fb, "two-factor-auth-system").total > 0
      );
    })(),
  );
})();

// ── 8. Karantina + telemetri (tmp dir, cache asli tak tersentuh) ───────────
(async function quarantineAndTelemetry() {
  console.log(
    "🚀 _quarantineBlueprintReject + telemetri GuardRunner (tmp dir)...",
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-bp-reject-"));
  const ctx = shapeCtx();
  ctx.getEngineRoot = () => tmp;

  const bp = healthyBlueprint();
  await ctx._quarantineBlueprintReject("demo-app", bp, [
    "token SLOT masih ada",
  ]);
  await ctx._quarantineBlueprintReject("demo-app", bp, [
    "field wajib kosong: routes",
  ]);
  await ctx._quarantineBlueprintReject("other-app", bp, [
    "model domain kurang",
  ]);

  const file = path.join(tmp, "logs", "blueprint-rejects.json");
  const rows = JSON.parse(fs.readFileSync(file, "utf8"));
  check("karantina tertulis", Array.isArray(rows) && rows.length > 0);
  check(
    "satu project = satu baris terbaru (dedupe)",
    rows.filter((r) => r.project === "demo-app").length === 1,
    JSON.stringify(rows.map((r) => r.project)),
  );
  check(
    "baris terbaru memuat alasan",
    rows
      .find((r) => r.project === "demo-app")
      .problems.join(",")
      .includes("routes"),
  );

  const telDir = path.join(tmp, "tel");
  const runner = new GuardRunner({
    telemetryDir: telDir,
    getProject: () => "demo-app",
  });
  const leakedBp = healthyBlueprint();
  leakedBp.routes = ["/<<domain-plural>>"];
  runner.runOne(
    blueprintPlaceholderGuard,
    { blueprint: leakedBp },
    { names: { primary: "Expense", table: "expenses", kebabModel: "expense" } },
    "BLUEPRINT_SHAPE",
  );
  const daily = fs
    .readdirSync(telDir)
    .filter((f) => f.startsWith("guard-telemetry-"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(telDir, f), "utf8")))[0];
  check(
    "firing guard tercatat ke telemetri harian",
    !!daily &&
      daily.totals["BLUEPRINT_SHAPE/blueprint-placeholder"]?.fired === 1,
    JSON.stringify(daily && daily.totals),
  );

  // ── 9. P4: skor sebagai gerbang tulis-cache (murni, tanpa LLM) ─────────────
  (function p4ScoreGate() {
    console.log(
      "📐 P4 keputusan gerbang skor + telemetri BLUEPRINT_QUALITY...",
    );
    const { MIN_BLUEPRINT_SCORE } = require("../../agent/core/blueprintHints");
    const { scoreBlueprint } = require("../../scripts/blueprint_score.js");
    const ctx = shapeCtx();
    ctx.log = () => {};

    const good = ctx._generateFallbackBlueprint(
      "invoice-saas",
      "Tags: invoice",
    );
    const sGood = scoreBlueprint(good, "invoice-saas");
    // Blueprint "sengaja dirusak": kerangka kosong tanpa model domain/artefak.
    const junk = {
      project_name: "invoice-saas",
      models: ["User"],
      schema: {},
      migrations: [],
      seeders: [],
      factories: [],
      relationships: [],
      livewire_components: [],
      routes: [],
      api_endpoints: [],
    };
    const sJunk = scoreBlueprint(junk, "invoice-saas");
    const mid = (t) => ({ total: t, grade: "x", dims: {} });

    check(
      "ambang terima didefinisikan sebagai konstanta, bukan angka inline",
      typeof MIN_BLUEPRINT_SCORE === "number" && MIN_BLUEPRINT_SCORE >= 60,
      String(MIN_BLUEPRINT_SCORE),
    );
    check(
      "engine memakai rumus skor harness yang SAMA (tidak ada rumus kedua)",
      ctx._scoreBlueprintQuality(good, "invoice-saas").total === sGood.total,
      `${ctx._scoreBlueprintQuality(good, "invoice-saas").total} vs ${sGood.total}`,
    );
    check(
      "blueprint layak tulis: skor di atas ambang → write",
      ctx._blueprintQualityDecision({
        newScore: sGood,
        oldScore: null,
        forceRegen: false,
      }).action === "write" && sGood.total >= MIN_BLUEPRINT_SCORE,
      JSON.stringify(sGood.total),
    );
    check(
      "blueprint sengaja dirusak (kerangka kosong) → REJECT, cache tak disentuh",
      sJunk.total < MIN_BLUEPRINT_SCORE &&
        ctx._blueprintQualityDecision({
          newScore: sJunk,
          oldScore: null,
          forceRegen: false,
        }).action === "reject",
      JSON.stringify({ junk: sJunk.total, ambang: MIN_BLUEPRINT_SCORE }),
    );
    check(
      "keep-better: hasil regen lebih buruk → kandidat diganti skor lama",
      (() => {
        const d = ctx._blueprintQualityDecision({
          newScore: mid(70),
          oldScore: mid(88),
          forceRegen: true,
        });
        return (
          (d.action === "keep-better" || d.action === "write") &&
          d.score.total === 88
        );
      })(),
    );
    check(
      "bukan regen + skor turun → tetap tulis, tapi ditandai regressedNotRegen",
      (() => {
        const d = ctx._blueprintQualityDecision({
          newScore: mid(70),
          oldScore: mid(88),
          forceRegen: false,
        });
        return d.action === "write" && d.regressedNotRegen === true;
      })(),
    );
    check(
      "prioritas: lama juga di bawah ambang → REJECT (tak ada jalur lolos)",
      ctx._blueprintQualityDecision({
        newScore: mid(MIN_BLUEPRINT_SCORE - 10),
        oldScore: mid(MIN_BLUEPRINT_SCORE - 5),
        forceRegen: true,
      }).action === "reject",
    );
    check(
      "fail-open: skor tak tersedia (modul gagal dimuat) tidak memblokir",
      ctx._blueprintQualityDecision({
        newScore: null,
        oldScore: null,
        forceRegen: true,
      }).action === "write",
    );

    // Gerbang harus berada SEBELUM tulis cache — cek urutan di sumber engine.
    const src = fs.readFileSync(
      path.join(__dirname, "..", "..", "agent", "core", "NexusEngine.js"),
      "utf8",
    );
    const gateAt = src.indexOf("_blueprintQualityDecision");
    const writeAt = src.indexOf("await fs.writeJson(cachePath, blueprint");
    check(
      "quality gate dievaluasi sebelum tulis cache global",
      gateAt > 0 && writeAt > gateAt && src.includes("MIN_BLUEPRINT_SCORE"),
      JSON.stringify({ gateAt, writeAt }),
    );

    // Telemetri guard baru (tab Guard di Office membacanya).
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-bp-quality-"));
    const runner = new GuardRunner({
      telemetryDir: tmp,
      getProject: () => "demo-app",
    });
    runner.record("BLUEPRINT_QUALITY", "blueprint-quality-gate", {
      fired: true,
      notes: [`score 40 < ${MIN_BLUEPRINT_SCORE}`],
    });
    const daily = fs
      .readdirSync(tmp)
      .filter((f) => f.startsWith("guard-telemetry-"))
      .map((f) => JSON.parse(fs.readFileSync(path.join(tmp, f), "utf8")))[0];
    check(
      "penolakan mutu tercatat ke telemetri BLUEPRINT_QUALITY",
      !!daily &&
        daily.totals["BLUEPRINT_QUALITY/blueprint-quality-gate"]?.fired === 1,
      JSON.stringify(daily && daily.totals),
    );
    fs.rmSync(tmp, { recursive: true, force: true });

    // Ringkasan CLI wajib mencetak rata-rata skor (plan P4 poin 3).
    const cli = fs.readFileSync(
      path.join(__dirname, "..", "..", "agent", "main.js"),
      "utf8",
    );
    check(
      "`blueprint --all` melaporkan rata-rata skor mutu batch",
      cli.includes("Rata-rata skor mutu batch") && cli.includes("kept-better"),
    );
  })();

  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(
    failures === 0
      ? "\n✅ BlueprintQuality Test Passed!\n"
      : `\n❌ BlueprintQuality Test Failed: ${failures} pemeriksaan gagal\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => {
  console.error("❌ BlueprintQuality Test crashed:", e.stack || e.message);
  process.exit(1);
});
