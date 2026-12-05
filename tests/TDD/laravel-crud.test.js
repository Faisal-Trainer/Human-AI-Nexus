/**
 * 🧪 TDD: Laravel CRUD Guard System (Two Archetypes).
 *
 * Target: crud-rules.js (detectArchetype, buildPromptContext) +
 * consolidation.js (guard logic, synthesis templates, idempotency).
 * All pure in-memory — NO sandbox or file I/O to project directories.
 */

const Guards = require("../../agent/core/guards");
const crudRules = Guards.crudRules;
const consolidation = Guards.consolidationGuards;
const {
  detectArchetype,
  buildPromptContext,
  selectRules,
  CRUD_CHAIN_TALL,
  CRUD_CHAIN_MVC,
} = crudRules;
const { crudConsolidationGuard } = consolidation;

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

// ── 1. detectArchetype ──────────────────────────────────────────────────────
(function testDetectArchetype() {
  console.log("🔍 detectArchetype — blueprint field inference...");

  check(
    "auto + livewire_components only → TALL",
    detectArchetype({
      livewire_components: ["ShortUrlsTable"],
      controllers: [],
    }).isTall === true &&
      detectArchetype({
        livewire_components: ["ShortUrlsTable"],
        controllers: [],
      }).isMvc === false,
  );

  check(
    "auto + controllers only → MVC",
    detectArchetype({
      livewire_components: [],
      controllers: ["TaskController"],
    }).isMvc === true,
  );

  check(
    "auto + both arrays → mixed",
    (() => {
      const r = detectArchetype({
        livewire_components: ["Dash"],
        controllers: ["TaskController"],
      });
      return r.isTall && r.isMvc;
    })(),
  );

  check(
    "explicit architecture='tall' overrides",
    detectArchetype({
      architecture: "tall",
      controllers: ["X"],
      livewire_components: ["Y"],
    }).isMvc === false,
  );

  check(
    "explicit architecture='mvc' overrides",
    detectArchetype({ architecture: "mvc", livewire_components: ["Y"] })
      .isTall === false,
  );

  check(
    "empty blueprint → fallback TALL (backward compat)",
    detectArchetype({}).isTall === true,
  );
})();

// ── 2. buildPromptContext ───────────────────────────────────────────────────
(function testPromptContext() {
  console.log("📝 buildPromptContext — rule selection per taskType...");

  const tall = { isTall: true, isMvc: false };
  const mvc = { isTall: false, isMvc: true };

  const lw = buildPromptContext("build_livewire_component", tall);
  check(
    "build_livewire_component contains 'mount' + '?->'",
    lw.includes("mount") && lw.includes("?->"),
  );

  const ctrl = buildPromptContext("build_controller", mvc);
  check(
    "build_controller contains 'store' + 'validate' + 'redirect'",
    ctrl.includes("store") &&
      ctrl.includes("validate") &&
      ctrl.includes("redirect"),
  );

  const route = buildPromptContext("build_route", mvc);
  check(
    "build_route (MVC) contains 'Route::resource'",
    route.includes("Route::resource"),
  );

  const empty = buildPromptContext("build_seeder", tall);
  check(
    "build_seeder returns non-empty (FK nullsafe rule)",
    empty.includes("?->"),
  );
})();

// ── 3. CRUD Chain structure ────────────────────────────────────────────────
(function testChains() {
  console.log("🔗 CRUD_CHAIN_TALL / CRUD_CHAIN_MVC structure...");

  check(
    "TALL chain requires livewire_table + livewire_form",
    CRUD_CHAIN_TALL.requirements.includes("livewire_table") &&
      CRUD_CHAIN_TALL.requirements.includes("livewire_form"),
  );

  check(
    "MVC chain requires controller + route_resource + 4 views",
    CRUD_CHAIN_MVC.requirements.includes("controller") &&
      CRUD_CHAIN_MVC.requirements.includes("route_resource") &&
      CRUD_CHAIN_MVC.minViews === 4,
  );
})();

// ── 4. Consolidation guard — TALL path ─────────────────────────────────────
(function testTallConsolidation() {
  console.log("🏗️ Consolidation TALL — synthesize missing components...");

  const blueprint = {
    models: ["ShortUrl"],
    schema: {
      ShortUrl: {
        original_url: "string",
        short_code: "string:unique",
        clicks: "integer",
        user_id: "foreignId",
      },
    },
    livewire_components: [],
    controllers: [],
  };
  const files = new Map();
  files.set(
    "routes/web.php",
    "<?php\nuse Illuminate\\Support\\Facades\\Route;\n",
  );

  const appCtx = {
    blueprint,
    archetype: { isTall: true, isMvc: false },
    files,
    projectPath: "/tmp/test",
  };

  const r = crudConsolidationGuard.run(appCtx);

  check(
    "TALL: guard changed = true (synthesized missing files)",
    r.changed === true,
  );
  check(
    "TALL: migration synthesized",
    [...r.appCtx.files.keys()].some((k) =>
      k.includes("create_short_urls_table"),
    ),
  );
  check(
    "TALL: model synthesized",
    r.appCtx.files.has("app/Models/ShortUrl.php"),
  );
  check(
    "TALL: Table component synthesized",
    r.appCtx.files.has("app/Livewire/ShortUrlsTable.php"),
  );
  check(
    "TALL: Form component synthesized",
    r.appCtx.files.has("app/Livewire/ShortUrlForm.php"),
  );
  check(
    "TALL: table blade synthesized",
    [...r.appCtx.files.keys()].some(
      (k) =>
        k.includes("livewire") && k.includes("table") && k.includes("blade"),
    ),
  );
})();

// ── 5. Consolidation guard — MVC path ──────────────────────────────────────
(function testMvcConsolidation() {
  console.log("🏛️ Consolidation MVC — synthesize controller + views...");

  const blueprint = {
    models: ["Task"],
    schema: {
      Task: {
        title: "string",
        description: "text",
        status: "string",
        due_date: "date",
        user_id: "foreignId",
      },
    },
    livewire_components: [],
    controllers: ["TaskController"],
    architecture: "mvc",
  };
  const files = new Map();
  files.set(
    "routes/web.php",
    "<?php\nuse Illuminate\\Support\\Facades\\Route;\n",
  );

  const appCtx = {
    blueprint,
    archetype: { isTall: false, isMvc: true },
    files,
    projectPath: "/tmp/test",
  };

  const r = crudConsolidationGuard.run(appCtx);

  check(
    "MVC: controller synthesized",
    r.appCtx.files.has("app/Http/Controllers/TaskController.php"),
  );
  const ctrlContent =
    r.appCtx.files.get("app/Http/Controllers/TaskController.php") || "";
  check(
    "MVC: controller has 7 methods (index..destroy)",
    ["index", "create", "store", "show", "edit", "update", "destroy"].every(
      (m) => ctrlContent.includes(`function ${m}`),
    ),
  );
  check(
    "MVC: index view synthesized",
    r.appCtx.files.has("resources/views/tasks/index.blade.php"),
  );
  check(
    "MVC: create view has @csrf",
    (
      r.appCtx.files.get("resources/views/tasks/create.blade.php") || ""
    ).includes("@csrf"),
  );
  check(
    "MVC: edit view has @method('PUT')",
    (r.appCtx.files.get("resources/views/tasks/edit.blade.php") || "").includes(
      "@method('PUT')",
    ),
  );
  check(
    "MVC: index view has Route::resource injected in web.php",
    (r.appCtx.files.get("routes/web.php") || "").includes("Route::resource"),
  );
})();

// ── 6. Idempotency ─────────────────────────────────────────────────────────
(function testIdempotency() {
  console.log("🔄 Consolidation idempotent — run twice = no-op...");

  const blueprint = {
    models: ["Post"],
    schema: { Post: { title: "string", body: "text" } },
    livewire_components: ["PostsTable", "PostForm"],
    controllers: [],
  };
  const files = new Map();
  files.set(
    "routes/web.php",
    "<?php\nuse Illuminate\\Support\\Facades\\Route;\n",
  );

  const appCtx1 = {
    blueprint,
    archetype: { isTall: true, isMvc: false },
    files,
    projectPath: "/tmp/test",
  };

  // First run — may or may not change (routes missing, views missing)
  const r1 = crudConsolidationGuard.run(appCtx1);
  // Second run on ALREADY FIXED context
  const r2 = crudConsolidationGuard.run(r1.appCtx);

  check("Idempotent: second run changed = false", r2.changed === false);
})();

// ── 7. Auth nullsafe (regresi FIX#48) ──────────────────────────────────────
(function testAuthNullsafe() {
  console.log("🔐 Auth::user()?-> nullsafe (FIX#48 regression)...");

  const L = Guards.livewireGuards;
  check(
    "Auth::user()->prop → ?->",
    L.nullSafeClassReads("Auth::user()->short_url_id") ===
      "Auth::user()?->short_url_id",
  );
  check(
    "auth()->user()->name → ?->",
    L.nullSafeClassReads("auth()->user()->name") === "auth()->user()?->name",
  );
  check(
    "idempoten (already safe)",
    L.nullSafeClassReads("Auth::user()?->id") === "Auth::user()?->id",
  );
})();

// ── 8. Migration synthesis content ─────────────────────────────────────────
(function testMigrationContent() {
  console.log("🗄️ Migration synthesis — columns from schema...");

  const { _synthMigration } = consolidation;
  const cols = [
    { name: "original_url", type: "string" },
    { name: "short_code", type: "string:unique" },
    { name: "clicks", type: "integer" },
  ];
  const out = _synthMigration("ShortUrl", cols, false);

  check(
    "migration: Schema::create short_urls",
    out.includes("Schema::create('short_urls'"),
  );
  check(
    "migration: has $table->string('original_url')",
    out.includes("string('original_url')"),
  );
  check(
    "migration: has $table->integer('clicks')",
    out.includes("integer('clicks')"),
  );
  check("migration: has timestamps()", out.includes("$table->timestamps()"));
})();

// ── 9. No-op clean app ─────────────────────────────────────────────────────
(function testNoOpClean() {
  console.log("🧹 No-op: fully complete app → consolidation unchanged...");

  const blueprint = {
    models: ["Idea"],
    schema: { Idea: { name: "string" } },
    livewire_components: ["IdeasTable", "IdeaForm"],
    controllers: [],
  };
  const files = new Map([
    [
      "database/migrations/0001_01_01_000000_create_ideas_table.php",
      "<?php\nSchema::create('ideas'...",
    ],
    ["app/Models/Idea.php", "<?php\nclass Idea extends Model..."],
    [
      "app/Livewire/IdeasTable.php",
      "<?php\nclass IdeasTable extends Component...",
    ],
    ["app/Livewire/IdeaForm.php", "<?php\nclass IdeaForm extends Component..."],
    ["resources/views/livewire/ideas-table.blade.php", "<div>table</div>"],
    ["resources/views/livewire/idea-form.blade.php", "<div>form</div>"],
    [
      "routes/web.php",
      "Route::get('/ideas', IdeasTable::class);\nRoute::get('/ideas/create', IdeaForm::class);",
    ],
  ]);

  const appCtx = {
    blueprint,
    archetype: { isTall: true, isMvc: false },
    files,
    projectPath: "/tmp/test",
  };

  const r = crudConsolidationGuard.run(appCtx);
  check("Clean TALL app: guard no-op (changed = false)", r.changed === false);
})();

// ── SUMMARY ─────────────────────────────────────────────────────────────────
console.log("");
if (failures === 0) {
  console.log("✅ laravel-crud.test.js: ALL CHECKS PASSED");
} else {
  console.error(`\n❌ laravel-crud.test.js: ${failures} check(s) FAILED`);
  process.exitCode = 1;
}
