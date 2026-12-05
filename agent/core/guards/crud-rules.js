"use strict";

/**
 * 💡 Laravel CRUD Rules — Single Source of Truth (Two Archetypes).
 *
 * Semua aturan "hukum Laravel CRUD" dikodekan di sini sebagai data terstruktur.
 * Dipakai oleh:
 *   1. ImplementationPhase._getCRUDContext(taskType) → enrich prompt LLM
 *   2. consolidation.js → aplikasi-level completeness checks + synthesis
 *
 * Arketipe:
 *   TALL/Livewire  — component class + wire: directives + Livewire blade
 *   Pure MVC       — Controller 7 methods + Route::resource + form POST/PUT/DELETE
 *   MIXED          — keduanya (beberapa entity Livewire, lainnya Controller)
 *
 * Format tiap rule: { id, text, FIX? } (id dipakai untuk dedup + telemetri).
 */

// ────────────────────────────────────────────────────────────────────────────
// SHARED — berlaku untuk KEDUA arketipe
// ────────────────────────────────────────────────────────────────────────────

const SCHEMA_RULES = [
  {
    id: "migration-columns-match-schema",
    text: "Migration create_X_table columns MUST equal blueprint.schema[X] (exclude relation pseudo-types hasMany/hasOne/belongsTo/belongsToMany).",
  },
  {
    id: "always-timestamps",
    text: "Every migration MUST include $table->timestamps() unless blueprint explicitly omits it.",
  },
  {
    id: "soft-delete-optional",
    text: "SoftDeletes ($table->softDeletes() + use SoftDeletes) only when blueprint mentions deleted_at.",
  },
  {
    id: "fk-naming-convention",
    text: "Foreign key column = {model_singular}_id. Type foreignUuid()->nullable() when uuid_keys active, else unsignedBigInteger()->nullable().",
  },
  {
    id: "fillable-lock",
    text: "Model $fillable = all real columns from migration (exclude id, created_at, updated_at, deleted_at).",
  },
  {
    id: "seeder-fk-nullsafe",
    text: "Seeder FK reference: User::inRandomOrder()->first()?->id (always nullsafe on lookups).",
  },
];

const AUTH_RULES = [
  {
    id: "auth-user-nullsafe",
    text: "Auth::user()->X MUST use nullsafe operator: Auth::user()?->X. Guests return null — bare -> crashes with ErrorException.",
    FIX: 48,
  },
  {
    id: "auth-id-preferred",
    text: "For FK assignment use Auth::id() (returns null for guest, no deref needed), NOT Auth::user()->id.",
  },
  {
    id: "protected-middleware",
    text: "CRUD routes that need auth MUST be inside Route::middleware('auth')->group(...) for web, auth:sanctum for API.",
  },
  {
    id: "guest-abort-or-fallback",
    text: "Component/Controller requiring user: abort_if(auth()->guest(), 403) at top of mount()/index(), OR gracefully render guest state.",
  },
  {
    id: "policy-methods",
    text: "Each model gets a {Model}Policy with viewAny/view/create/update/delete methods registered in AuthServiceProvider.",
  },
];

const ROUTE_RULES = [
  {
    id: "catch-all-last",
    text: "Route with {any} wildcard MUST be the LAST route in web.php (otherwise it shadows everything above).",
    FIX: 24,
  },
  {
    id: "livewire-namespace",
    text: "Livewire class references: App\\Livewire\\X::class (NOT App\\Http\\Livewire — Livewire v3 flat namespace).",
    FIX: 11,
  },
  {
    id: "phantom-route-gate",
    text: "Route->class reference: file app/Livewire/X.php (or Controller) MUST exist. Phantom routes fatal the router at boot.",
    FIX: 8,
  },
  {
    id: "api-routes-separate",
    text: "API routes go to routes/api.php with Route::middleware('auth:sanctum')->group(...), NOT web.php.",
  },
  {
    id: "sanctum-conditional",
    text: "auth:sanctum middleware only if vendor/laravel/sanctum is installed; else downgrade to 'auth'.",
    FIX: 4,
  },
];

const VIEW_RULES_SHARED = [
  {
    id: "tailwind-only",
    text: "Use Tailwind utilities ONLY. Bootstrap classes (badge, btn-primary, card, form-label, alert, etc.) are forbidden — translate to Tailwind equivalents.",
    FIX: 26,
  },
  {
    id: "layout-extends",
    text: "Every view extends the master layout: @extends('layouts.app') (MVC) or #[Layout('layouts.app')] attribute (TALL).",
  },
  {
    id: "max-w-7xl-container",
    text: 'Main content wrapper: <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">. Nav MUST be inside same container as header.',
    FIX: 45,
  },
  {
    id: "dark-mode-class-variant",
    text: "Tailwind v4 class-based dark mode requires @custom-variant dark (&:where(.dark, .dark *)); in app.css + JS toggle adding/removing .dark on <html>.",
    FIX: 30,
  },
  {
    id: "vite-single-engine",
    text: "Use @vite(['resources/css/app.css','resources/js/app.js']) OR Play CDN <script> — NEVER both simultaneously. Vite is authoritative.",
    FIX: 33,
  },
  {
    id: "no-blade-in-html-comment",
    text: "Blade directives (@empty, @foreach, etc.) inside HTML comments <!-- --> get compiled by BladeCompiler BEFORE the comment strips them → ParseError. Wrap with @*...*@ Blade comment instead.",
    FIX: 34,
  },
  {
    id: "table-responsive",
    text: "Data table wrapper: overflow-x-auto + table min-w-full. Never overflow-x-hidden on table container.",
    FIX: 38,
  },
  {
    id: "grid-widen",
    text: "Grid with >=2 columns (grid-cols-2..9): container MUST be max-w-4xl or wider. max-w-md on multi-col grid collapses buttons into circles.",
    FIX: 47,
  },
  {
    id: "no-placeholder-component",
    text: "NEVER emit `<livewire:kebab-name />` or `@livewire('component-name')` — those are Livewire doc template placeholders. Either reference a real component (kebab-case alias matching a class in app/Livewire/) or plain HTML <button> with wire:click.",
    FIX: 49,
  },
  {
    id: "card-container",
    text: 'Card wrapper on data views: <div class="shadow-sm bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5">. Avoid bare `shadow rounded p-4` (square look).',
    FIX: 50,
  },
  {
    id: "table-row-hover",
    text: 'Data rows: <tr class="border-b hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">. Empty state uses <td colspan="N" class="px-4 py-8 text-center text-gray-500 dark:text-slate-400 italic">, NOT <th colspan class="text-center">.',
    FIX: 50,
  },
  {
    id: "th-typography",
    text: 'Table header cells: <th scope="col" class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-slate-400">. Bare <th scope="col"> renders 16px sentence-case.',
    FIX: 50,
  },
  {
    id: "tbody-divide",
    text: '<tbody class="divide-y divide-slate-100 dark:divide-slate-700"> for uniform row separators (not manual border-b on every tr).',
    FIX: 50,
  },
  {
    id: "action-pill-button",
    text: 'Action column CTA (View / Edit / Delete): `inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-900/40 dark:text-indigo-300 dark:hover:bg-indigo-900/60 transition-colors whitespace-nowrap`. Never bare text link `text-blue-500 underline`.',
    FIX: 50,
  },
];

// ────────────────────────────────────────────────────────────────────────────
// TALL / LIVEWIRE
// ────────────────────────────────────────────────────────────────────────────

const LIVEWIRE_RULES = [
  {
    id: "base-class-component",
    text: "class X extends Livewire\\Component — never extends bare Livewire, Admin, or custom base.",
  },
  {
    id: "mount-param-default",
    text: "mount($param) with REQUIRED params (no default) → add = null default. Livewire embed without args throws BindingResolutionException.",
    FIX: 44,
  },
  {
    id: "typed-prop-nullable",
    text: "Typed public property (?Model $x = null) MUST be nullable with null default OR initialized in mount(). Never read uninitialized typed property.",
    FIX: 15,
  },
  {
    id: "paginate-in-render",
    text: "Paginate queries go in render(), NOT stored as public property. Public props are for form-bound scalars only.",
    FIX: 43,
  },
  {
    id: "no-route-call",
    text: "Never $this->route(...) inside a Livewire component. Use injected property or route().",
    FIX: 16,
  },
  {
    id: "wire-method-match",
    text: 'Every wire:click="x" / wire:submit="y" in the blade MUST have a matching public method x()/y() on the class.',
    FIX: 31,
  },
  {
    id: "action-methods-exist",
    text: "CRUD components MUST implement: save() or update() for forms; delete($id) for tables; show($id)/edit($id) for detail navigation.",
    FIX: 28,
  },
  {
    id: "wire-model-declared",
    text: 'wire:model="foo" → property $foo must be declared public on the class. Undeclared binding throws on reactivity.',
    FIX: 27,
  },
  {
    id: "modal-conditional",
    text: "wire:modal renders a fixed overlay ALWAYS visible (even invisible) if not gated by @if($showModal). Wrap in @if visibility check.",
    FIX: 36,
  },
  {
    id: "render-view-path",
    text: "render() returns view('livewire.{kebab-name}'). Path MUST match the blade file on disk.",
  },
];

const BLADE_COMPONENT_RULES = [
  {
    id: "forelse-balance",
    text: "Use @forelse / @empty / @endforelse for iterables. @foreach + @empty is INVALID (ParseError). Keep opener-closer balanced.",
    FIX: 14,
  },
  {
    id: "wire-key-loop",
    text: 'Each loop iteration: wire:key="{{ $item->id }}" for stable DOM reconciliation.',
  },
  {
    id: "wire-submit-not-action",
    text: 'Livewire form: wire:submit="save" (NOT action="{{ route(...) }}" — that\'s MVC pattern).',
  },
  {
    id: "render-variables",
    text: "Collections displayed in the blade come from render() data (view('...', ['items'=>...])). Never iterate a public property collection.",
  },
  {
    id: "component-embed-exists",
    text: "<livewire:kebab-name /> embed: the target class app/Livewire/KebabName.php MUST exist on disk.",
  },
];

const CRUD_CHAIN_TALL = {
  description:
    "Per-entity Livewire chain: Migration → Model → Table + Form components → Routes → Blade views.",
  requirements: [
    "migration",
    "model",
    "livewire_table",
    "livewire_form",
    "route_index",
    "route_create",
    "view_table",
    "view_form",
  ],
  minComponents: 2,
  componentPattern:
    "{Model}sTable (list+delete) + {Model}Form (create/edit+save)",
};

// ────────────────────────────────────────────────────────────────────────────
// PURE MVC (Laravel Murni)
// ────────────────────────────────────────────────────────────────────────────

const CONTROLLER_RULES = [
  {
    id: "seven-methods",
    text: "Resource controller MUST implement all 7 methods: index, create, store, show, edit, update, destroy.",
  },
  {
    id: "store-validate-redirect",
    text: "store(): $request->validate([...]) → Model::create($validated) → redirect(route('...index'))->with('success', '...').",
  },
  {
    id: "update-validate-redirect",
    text: "update(Request $r, Model $m): validate → $m->update($validated) → redirect back with success flash.",
  },
  {
    id: "destroy-delete",
    text: "destroy(Model $m): $m->delete() → redirect route('...index') with 'deleted' flash.",
  },
  {
    id: "index-paginate",
    text: "index(): $items = Model::paginate(10) → return view('folder.index', compact('items')).",
  },
  {
    id: "route-model-binding",
    text: "show(Model $model) / edit(Model $model) use implicit route-model binding (type-hinted parameter).",
  },
  {
    id: "view-folder-name",
    text: "View path = view('{kebab-plural}.{action}'), e.g. view('short-urls.index'), view('short-urls.create').",
  },
  {
    id: "imports-complete",
    text: "Controller imports: App\\Models\\{Model}, Illuminate\\Http\\Request. Never use fully-qualified inline \\App\\Models\\X without import.",
  },
  {
    id: "no-raw-output",
    text: "No echo / die / dd / raw SQL in controller. All DB via Eloquent.",
  },
  {
    id: "validation-rules-complete",
    text: "validate() array must cover every required column from schema (string/integer/required/unique/etc.).",
  },
];

const BLADE_MVC_RULES = [
  {
    id: "form-action-route",
    text: 'Form: action="{{ route(\'entities.store\') }}" method="POST" (NOT wire:submit — this is MVC, not Livewire).',
  },
  {
    id: "method-spoofing",
    text: "Edit form: @method('PUT'). Delete form: @method('DELETE'). Required because HTML only supports GET/POST.",
  },
  {
    id: "csrf-token",
    text: 'Every <form method="POST"> MUST contain @csrf. Missing CSRF = 419 on submit.',
  },
  {
    id: "index-table-actions",
    text: "Index view: @forelse + per-row Edit link route('entities.edit', $item) + inline Delete <form> with confirm().",
  },
  {
    id: "show-all-columns",
    text: "Show/detail view: display all schema columns, Edit + Back buttons.",
  },
  {
    id: "empty-state",
    text: "Index @empty branch: message + link to route('entities.create').",
  },
  {
    id: "pagination-links",
    text: "Below table: {{ $items->links() }} (Laravel paginator renders Tailwind pagination).",
  },
  {
    id: "flash-messages",
    text: "Layout or page: @if(session('success')) <div class=\"...\">{{ session('success') }}</div> @endif (and 'error' variant).",
  },
];

const CRUD_CHAIN_MVC = {
  description:
    "Per-entity MVC chain: Migration → Model → Controller(7 methods) → Route::resource → Views (index/create/edit/show + _form partial).",
  requirements: [
    "migration",
    "model",
    "controller",
    "route_resource",
    "view_index",
    "view_create",
    "view_edit",
    "view_show",
  ],
  minViews: 4,
  viewPattern:
    "resources/views/{kebab-plural}/index|create|edit|show.blade.php (+ _form partial)",
};

// ────────────────────────────────────────────────────────────────────────────
// ARCHETYPE DETECTION
// ────────────────────────────────────────────────────────────────────────────

/**
 * Infer architecture from blueprint fields.
 * @param {object} blueprint - parsed NEXUS_BLUEPRINT.json
 * @returns {{ isTall: boolean, isMvc: boolean }}
 */
function detectArchetype(blueprint) {
  const arch = blueprint?.architecture;
  if (arch === "tall") return { isTall: true, isMvc: false };
  if (arch === "mvc") return { isTall: false, isMvc: true };
  if (arch === "mixed") return { isTall: true, isMvc: true };

  // "auto" / undefined → infer from arrays present
  const lw = Array.isArray(blueprint?.livewire_components)
    ? blueprint.livewire_components.length
    : 0;
  const ct = Array.isArray(blueprint?.controllers)
    ? blueprint.controllers.length
    : 0;

  if (ct > 0 && lw === 0) return { isTall: false, isMvc: true };
  if (ct > 0 && lw > 0) return { isTall: true, isMvc: true };
  // default (neither or only livewire_components): TALL for backward compat
  return { isTall: true, isMvc: false };
}

// ────────────────────────────────────────────────────────────────────────────
// PROMPT CONTEXT FORMATTER
// ────────────────────────────────────────────────────────────────────────────

/**
 * Build a concise rules block for prompt injection.
 * @param {string} taskType - e.g. "build_livewire_component", "build_controller"
 * @param {{ isTall: boolean, isMvc: boolean }} archetype
 * @returns {string} formatted block (max ~1000 chars), empty if no rules apply
 */
function buildPromptContext(taskType, archetype) {
  const rules = selectRules(taskType, archetype);
  if (!rules.length) return "";
  const lines = rules.map((r) => `- ${r.text}`).join("\n");
  return `LARAVEL CRUD RULES (MUST follow):\n${lines}`;
}

/**
 * Select relevant rules for a given taskType + archetype combination.
 */
function selectRules(taskType, archetype) {
  const { isTall, isMvc } = archetype;
  let selected = [];

  switch (taskType) {
    case "build_livewire_component":
      selected = [...LIVEWIRE_RULES, ...BLADE_COMPONENT_RULES, ...AUTH_RULES];
      break;
    case "build_view":
      selected = [
        ...(isTall ? BLADE_COMPONENT_RULES : []),
        ...(isMvc ? BLADE_MVC_RULES : []),
        ...VIEW_RULES_SHARED,
      ];
      break;
    case "build_model_migration":
      selected = [...SCHEMA_RULES, ...AUTH_RULES];
      break;
    case "build_controller":
      selected = [...CONTROLLER_RULES, ...AUTH_RULES, ...SCHEMA_RULES];
      break;
    case "build_route":
      selected = [
        ...ROUTE_RULES,
        ...(isMvc
          ? [
              {
                id: "resource-route",
                text: "CRUD entities use Route::resource('kebab-plural', Controller::class), NOT individual GET/POST/PUT/DELETE lines.",
              },
            ]
          : []),
        ...(isTall
          ? [
              {
                id: "livewire-route",
                text: "Livewire pages use Route::get('/path', \\App\\Livewire\\Component::class).",
              },
            ]
          : []),
      ];
      break;
    case "build_seeder":
      selected = [...SCHEMA_RULES.filter((r) => r.id === "seeder-fk-nullsafe")];
      break;
    default:
      // generic tasks get auth + route rules as minimum
      selected = [...AUTH_RULES, ...ROUTE_RULES];
  }

  return selected;
}

// ────────────────────────────────────────────────────────────────────────────
// EXPORTS
// ────────────────────────────────────────────────────────────────────────────

module.exports = {
  // Shared
  SCHEMA_RULES,
  AUTH_RULES,
  ROUTE_RULES,
  VIEW_RULES_SHARED,
  // TALL / Livewire
  LIVEWIRE_RULES,
  BLADE_COMPONENT_RULES,
  CRUD_CHAIN_TALL,
  // MVC / Pure Laravel
  CONTROLLER_RULES,
  BLADE_MVC_RULES,
  CRUD_CHAIN_MVC,
  // Utilities
  detectArchetype,
  buildPromptContext,
  selectRules,
};
