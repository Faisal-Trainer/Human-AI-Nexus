"use strict";

/**
 * 🏛️ CRUD Consolidation Guard — app-level cross-file coherence.
 *
 * BUKAN per-file fixer (itu tugas livewire.js/views.js/route.js/schema.js).
 * Guard ini memverifikasi bahwa SELURUH RANTAI CRUD lengkap untuk setiap entity,
 * berdasarkan arketipe (TALL/Livewire atau MVC/Controller).
 *
 * Input contract (appCtx):
 *   { blueprint, archetype: {isTall,isMvc}, files: Map<relPath,content>, projectPath }
 *
 * Output: mutasi appCtx.files (tambah entry baru / ubah existing content).
 * changed=true bila ada file ditambahkan/diubah. ExecutionPhase yang menulis ke disk.
 *
 * Idempoten: run kedua di atas hasil pertama = no-op (semua file sudah ada).
 */

const GUtils = require("./utils");
const { detectArchetype } = require("./crud-rules");

// ────────────────────────────────────────────────────────────────────────────
// HELPER: derive naming from model name
// ────────────────────────────────────────────────────────────────────────────

function modelName(model) {
  // "ShortUrl" → table "short_urls", kebab "short-url", plural kebab "short-urls"
  const table = GUtils.toSnakePlural(model);
  const kebab = model.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  const kebabPlural = GUtils.toSnakePlural(model).replace(/_/g, "-");
  return { table, kebab, kebabPlural };
}

function schemaColumns(blueprint, model) {
  const raw = blueprint?.schema?.[model] || {};
  const cols = [];
  for (const [name, type] of Object.entries(raw)) {
    const base = String(type).split(":")[0];
    if (GUtils.isRelationType(base)) continue;
    cols.push({ name, type: String(type) });
  }
  return cols;
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: Migration
// ────────────────────────────────────────────────────────────────────────────

function _synthMigration(model, cols, hasUuid) {
  const { table } = modelName(model);
  const lines = cols.map((c) => {
    const base = c.type.split(":")[0];
    const opts = c.type.split(":").slice(1);
    let call = `$table->${_colMethod(base, c.name)}`;
    if (["string", "text", "enum"].includes(base)) {
      call = `$table->${base}('${c.name}')`;
    } else if (
      base === "integer" ||
      base === "bigInteger" ||
      base === "unsignedBigInteger"
    ) {
      call = `$table->${base}('${c.name}')`;
    } else if (base === "boolean") {
      call = `$table->boolean('${c.name}')->default(false)`;
    } else if (base === "foreignId" || base === "foreignUuid") {
      call = `$table->foreignUuid('${c.name}')->nullable()`;
    } else {
      call = `$table->${base}('${c.name}')`;
    }
    if (opts.includes("nullable") && !call.includes("nullable"))
      call += "->nullable()";
    if (opts.includes("unique")) call += "->unique()";
    return `            ${call};`;
  });

  const idLine = hasUuid
    ? `            $table->uuid('id')->primary();`
    : `            $table->id();`;

  return `<?php\n\nuse Illuminate\\Database\\Migrations\\Migration;\nuse Illuminate\\Database\\Schema\\Blueprint;\nuse Illuminate\\Support\\Facades\\Schema;\n\nreturn new class extends Migration\n{\n    public function up(): void\n    {\n        Schema::create('${table}', function (Blueprint $table) {\n${idLine}\n${lines.join("\n")}\n            $table->timestamps();\n        });\n    }\n\n    public function down(): void\n    {\n        Schema::dropIfExists('${table}');\n    }\n};\n`;
}

function _colMethod(base, name) {
  if (base === "foreignId" || base === "foreignUuid") return "foreignUuid";
  if (base === "bigInteger" && name.endsWith("_id")) return "foreignUuid";
  return base;
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: Model
// ────────────────────────────────────────────────────────────────────────────

function _synthModel(model, cols, hasUuid) {
  const { table } = modelName(model);
  const fillable = cols.map((c) => `'${c.name}'`).join(", ");
  const relations = [];
  // detect belongsTo from *_id columns
  for (const c of cols) {
    if (c.name.endsWith("_id")) {
      const related = GUtils.fkToModel(c.name);
      if (related) {
        relations.push(
          `    public function ${GUtils.toSnakePlural(related).replace(/s$/, "")}(): \\Illuminate\\Database\\Eloquent\\Relations\\BelongsTo\n    {\n        return $this->belongsTo(\\App\\Models\\${related}::class);\n    }`,
        );
      }
    }
  }

  const uuidTrait = hasUuid
    ? "\nuse Illuminate\\Database\\Eloquent\\Concerns\\HasUuids;"
    : "";
  const uuidUse = hasUuid
    ? "\n    use HasFactory, HasUuids;"
    : "\n    use HasFactory;";
  const uuidProps = hasUuid
    ? "\n    protected $primaryKey = 'id';\n    public $incrementing = false;\n    protected $keyType = 'string';"
    : "";

  return `<?php\n\nnamespace App\\Models;\n\nuse Illuminate\\Database\\Eloquent\\Factories\\HasFactory;\nuse Illuminate\\Database\\Eloquent\\Model;${uuidTrait}\n\nclass ${model} extends Model\n{${uuidUse}\n\n    protected $table = '${table}';${uuidProps}\n\n    protected $fillable = [${fillable}];\n\n${relations.join("\n\n")}\n}\n`;
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: Livewire Table Component
// ────────────────────────────────────────────────────────────────────────────

function _synthLivewireTable(model, cols) {
  const cls = `${model}sTable`;
  const kebab = modelName(model).kebabPlural;
  const prop = model.charAt(0).toLowerCase() + model.slice(1) + "s";
  return `<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\nuse Livewire\\WithPagination;\nuse App\\Models\\${model};\nuse Illuminate\\Support\\Facades\\Auth;\n\n#[\\Livewire\\Attributes\\Layout('layouts.app')]\nclass ${cls} extends Component\n{\n    use WithPagination;\n\n    public function delete(${model} $item)\n    {\n        $item->delete();\n        session()->flash('success', '${model} deleted successfully.');\n    }\n\n    public function render()\n    {\n        return view('livewire.${kebab}-table', [\n            '${prop}' => ${model}::latest()->paginate(10),\n        ]);\n    }\n}\n`;
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: Livewire Form Component
// ────────────────────────────────────────────────────────────────────────────

function _synthLivewireForm(model, cols) {
  const cls = `${model}Form`;
  const kebab = modelName(model).kebab;
  const props = cols
    .filter((c) => !c.name.endsWith("_id") && c.name !== "id")
    .map((c) => `    public $${c.name} = '';`)
    .join("\n");
  const rules = cols
    .filter((c) => !c.name.endsWith("_id") && c.name !== "id")
    .map((c) => `            '${c.name}' => 'required'`)
    .join(",\n");

  return `<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\nuse App\\Models\\${model};\nuse Illuminate\\Support\\Facades\\Auth;\n\n#[\\Livewire\\Attributes\\Layout('layouts.app')]\nclass ${cls} extends Component\n{\n${props}\n\n    public function mount(): void\n    {\n        // No required params — safe for embed without args\n    }\n\n    public function save()\n    {\n        $this->validate([${"/* rules below */"}\n${rules}\n        ]);\n\n        ${model}::create([\n${cols
    .filter((c) => !c.name.endsWith("_id") && c.name !== "id")
    .map((c) => `            '${c.name}' => $this->${c.name},`)
    .join("\n")}
            'user_id' => Auth::id(),
        ]);

        session()->flash('success', '${model} created successfully.');
        $this->reset();
    }

    public function render()
    {
        return view('livewire.${kebab}-form');
    }
}
`;
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: MVC Controller (7 methods)
// ────────────────────────────────────────────────────────────────────────────

function _synthController(model, cols) {
  const cls = `${model}Controller`;
  const { kebabPlural } = modelName(model);
  const lc = model.charAt(0).toLowerCase() + model.slice(1);
  const rules = cols
    .filter((c) => c.name !== "id" && !c.name.endsWith("_id"))
    .map((c) => `            '${c.name}' => 'required'`)
    .join(",\n");

  return `<?php\n\nnamespace App\\Http\\Controllers;\n\nuse App\\Models\\${model};\nuse Illuminate\\Http\\Request;\n\nclass ${cls} extends Controller\n{\n    public function index()\n    {\n        $${kebabPlural.replace(/-/g, "")} = ${model}::latest()->paginate(10);\n        return view('${kebabPlural}.index', compact('${kebabPlural.replace(/-/g, "")}'));\n    }\n\n    public function create()\n    {\n        return view('${kebabPlural}.create');\n    }\n\n    public function store(Request $request)\n    {\n        $validated = $request->validate([\n${rules}\n        ]);\n        $validated['user_id'] = auth()->id();\n        ${model}::create($validated);\n        return redirect()->route('${kebabPlural}.index')->with('success', '${model} created.');\n    }\n\n    public function show(${model} $${lc})\n    {\n        return view('${kebabPlural}.show', compact('${lc}'));\n    }\n\n    public function edit(${model} $${lc})\n    {\n        return view('${kebabPlural}.edit', compact('${lc}'));\n    }\n\n    public function update(Request $request, ${model} $${lc})\n    {\n        $validated = $request->validate([\n${rules}\n        ]);\n        $${lc}->update($validated);\n        return redirect()->route('${kebabPlural}.index')->with('success', '${model} updated.');\n    }\n\n    public function destroy(${model} $${lc})\n    {\n        $${lc}->delete();\n        return redirect()->route('${kebabPlural}.index')->with('success', '${model} deleted.');\n    }\n}\n`;
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: MVC Blade Views (index, create, edit, show)
// ────────────────────────────────────────────────────────────────────────────

function _synthMVCViews(model, cols) {
  const { kebabPlural } = modelName(model);
  const lc = model.charAt(0).toLowerCase() + model.slice(1);
  const items = kebabPlural.replace(/-/g, "");
  const rowCells = cols
    .map((c) => `            <td class="px-4 py-2">{{ $item->${c.name} }}</td>`)
    .join("\n");
  const formFields = cols
    .filter((c) => c.name !== "id" && !c.name.endsWith("_id"))
    .map(
      (c) =>
        `        <div class="mb-4">\n            <label class="block font-medium mb-1">${c.name.replace(/_/g, " ")}</label>\n            <input name="${c.name}" value="{{ old('${c.name}'${c.name === "id" ? "" : ", $item->" + c.name}) }}" class="w-full border rounded px-3 py-2" required>\n        </div>`,
    )
    .join("\n");

  const indexView = `@extends('layouts.app')\n@section('content')\n<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">\n    @if(session('success'))<div class="bg-green-100 text-green-800 p-3 rounded mb-4">{{ session('success') }}</div>@endif\n    <a href="{{ route('${kebabPlural}.create') }}" class="bg-indigo-600 text-white px-4 py-2 rounded">Add ${model}</a>\n    <div class="overflow-x-auto mt-4"><table class="min-w-full bg-white rounded shadow">\n        <thead><tr>${cols.map((c) => `<th class="px-4 py-2 text-left font-medium">${c.name.replace(/_/g, " ")}</th>`).join("")}<th>Actions</th></tr></thead>\n        <tbody>\n        @forelse($${items} as $item)\n            <tr>\n${rowCells}\n                <td class="px-4 py-2 space-x-2">\n                    <a href="{{ route('${kebabPlural}.show', $item) }}" class="text-blue-600">View</a>\n                    <a href="{{ route('${kebabPlural}.edit', $item) }}" class="text-yellow-600">Edit</a>\n                    <form action="{{ route('${kebabPlural}.destroy', $item) }}" method="POST" class="inline">@csrf @method('DELETE')<button onclick="return confirm('Delete?')" class="text-red-600">Delete</button></form>\n                </td>\n            </tr>\n        @empty\n            <tr><td colspan="${cols.length + 1}" class="px-4 py-8 text-center text-gray-500">No ${kebabPlural} yet. <a href="{{ route('${kebabPlural}.create') }}" class="text-indigo-600 underline">Create one</a>.</td></tr>\n        @endforelse\n        </tbody>\n    </table></div>\n    <div class="mt-4">{{ $${items}->links() }}</div>\n</div>\n@endsection\n`;

  const createView = `@extends('layouts.app')\n@section('content')\n<div class="max-w-4xl mx-auto px-4">\n    <h1 class="text-2xl font-bold mb-6">Create ${model}</h1>\n    <form action="{{ route('${kebabPlural}.store') }}" method="POST">\n        @csrf\n${formFields}\n        <button type="submit" class="bg-indigo-600 text-white px-6 py-2 rounded">Save</button>\n    </form>\n</div>\n@endsection\n`;

  const editView = `@extends('layouts.app')\n@section('content')\n<div class="max-w-4xl mx-auto px-4">\n    <h1 class="text-2xl font-bold mb-6">Edit ${model}</h1>\n    <form action="{{ route('${kebabPlural}.update', $${lc}) }}" method="POST">\n        @csrf @method('PUT')\n${formFields.replace(/old\('([^']+)'\)/g, "old('$1', $$lc->$1)")}
        <button type="submit" class="bg-indigo-600 text-white px-6 py-2 rounded">Update</button>
    </form>
</div>
@endsection
`;

  const showView = `@extends('layouts.app')\n@section('content')\n<div class="max-w-4xl mx-auto px-4">\n    <h1 class="text-2xl font-bold mb-6">${model} Detail</h1>\n    <dl class="grid grid-cols-1 gap-3">\n${cols.map((c) => `        <div><dt class="font-medium text-gray-600">${c.name.replace(/_/g, " ")}</dt><dd>{{ $${lc}->${c.name} }}</dd></div>`).join("\n")}\n    </dl>\n    <div class="mt-6 space-x-3">\n        <a href="{{ route('${kebabPlural}.edit', $${lc}) }}" class="bg-yellow-500 text-white px-4 py-2 rounded">Edit</a>\n        <a href="{{ route('${kebabPlural}.index') }}" class="bg-gray-300 px-4 py-2 rounded">Back</a>\n    </div>\n</div>\n@endsection\n`;

  return { indexView, createView, editView, showView };
}

// ────────────────────────────────────────────────────────────────────────────
// SYNTHESIS: Livewire Blade views (table + form)
// ────────────────────────────────────────────────────────────────────────────

function _synthLivewireTableBlade(model, cols) {
  const { kebabPlural } = modelName(model);
  const prop = model.charAt(0).toLowerCase() + model.slice(1) + "s";
  const cells = cols
    .map((c) => `<td class="px-4 py-2">{{ $item->${c.name} }}</td>`)
    .join("");
  return `<div class="overflow-x-auto"><table class="min-w-full bg-white rounded shadow">\n    <thead><tr>${cols.map((c) => `<th class="px-4 py-2 text-left font-medium">${c.name.replace(/_/g, " ")}</th>`).join("")}<th>Actions</th></tr></thead>\n    <tbody>\n    @forelse($${prop} as $item)\n        <tr wire:key="{{ $item->id }}">${cells}\n            <td class="px-4 py-2 space-x-2">\n                <a href="{{ url('/${kebabPlural}/' . $item->id) }}" class="text-blue-600">View</a>\n                <button wire:click="delete({{ $item->id }})" wire:confirm="Delete this ${model}?" class="text-red-600">Delete</button>\n            </td>\n        </tr>\n    @empty\n        <tr><td colspan="${cols.length + 1}" class="px-4 py-8 text-center text-gray-500">No ${kebabPlural} yet.</td></tr>\n    @endforelse\n    </tbody>\n</table>\n<div class="mt-4">{{ $${prop}->links() }}</div></div>\n`;
}

function _synthLivewireFormBlade(model, cols) {
  const fields = cols
    .filter((c) => c.name !== "id" && !c.name.endsWith("_id"))
    .map(
      (c) =>
        `    <div class="mb-4">\n        <label class="block font-medium mb-1">${c.name.replace(/_/g, " ")}</label>\n        <input wire:model="${c.name}" class="w-full border rounded px-3 py-2" required>\n    </div>`,
    )
    .join("\n");
  return `<div class="max-w-4xl">\n    <h2 class="text-xl font-bold mb-4">Create ${model}</h2>\n    <form wire:submit="save">\n${fields}\n        <button type="submit" class="bg-indigo-600 text-white px-6 py-2 rounded">Save</button>\n    </form>\n</div>\n`;
}

// ────────────────────────────────────────────────────────────────────────────
// ROUTE INJECTION
// ────────────────────────────────────────────────────────────────────────────

function _injectRouteTall(webContent, model) {
  const { kebabPlural } = modelName(model);
  const tableCls = `${model}sTable`;
  const formCls = `${model}Form`;
  const needed = [
    `Route::get('/${kebabPlural}', \\App\\Livewire\\${tableCls}::class)->name('${kebabPlural}.index');`,
    `Route::get('/${kebabPlural}/create', \\App\\Livewire\\${formCls}::class)->name('${kebabPlural}.create');`,
  ];
  let routes = webContent;
  for (const line of needed) {
    if (!routes.includes(line) && !routes.includes(`/${kebabPlural}`)) {
      routes =
        routes.replace(/\}\);\s*$/, `    ${line}\n});\n`) ||
        routes + `\n${line}\n`;
    }
  }
  return routes;
}

function _injectRouteMvc(webContent, model) {
  const { kebabPlural } = modelName(model);
  const cls = `${model}Controller`;
  const needed = `Route::resource('${kebabPlural}', \\App\\Http\\Controllers\\${cls}::class);`;
  if (webContent.includes(needed)) return webContent;
  if (webContent.includes(`resource('${kebabPlural}'`)) return webContent;
  return webContent + `\n${needed}\n`;
}

// ────────────────────────────────────────────────────────────────────────────
// AUDIT#63 — heal API controller: 'unique' sadar-tabel + route-model binding
// ────────────────────────────────────────────────────────────────────────────
// Controller API hasil generator punya dua cacat deterministik (audit eksternal
// P0/P1):
//   1) aturan `'col' => 'unique'` tanpa tabel -> Laravel melempar
//      "Field [col] must be unique" tak bermakna / gagal validasi senyap.
//      Diperbaiki jadi `'col' => 'unique:<table>,<col>'` (bareng exception baris
//      sendiri di update/destroy supaya tidak membentur record-nya sendiri).
//   2) binding parameter: `apiResource('short_urls')` menghasilkan {short_url},
//      tapi method di-typehint `ShortUrl $shorturl` (nama template = lowercase).
//      Nama tak sama -> implicit binding mati (model null / 404). Guard menormalkan
//      variabel typehint ke snake_case tunggal agar cocok dgn route param.
// Murni & idempoten: pass-2 di atas hasil bersih -> tidak mengubah apa pun.
function snakeSingular(model) {
  return String(model)
    .replace(/([A-Z])/g, "_$1")
    .toLowerCase()
    .replace(/^_/, "");
}

// Peta tipe kolom skema blueprint -> rule validasi Laravel yang sah.
// Mencegah LLM membocorkan tipe migrasi ('decimal', 'text', 'foreignId:constrained')
// mentah ke dalam `$request->validate([...])`.
const SCHEMA_TYPE_TO_RULE = {
  text: "string",
  longtext: "string",
  mediumtext: "string",
  decimal: "numeric",
  float: "numeric",
  double: "numeric",
  foreignid: "integer",
  unsignedbiginteger: "integer",
  datetime: "date",
  timestamp: "date",
};

function healApiController(code, model, table) {
  let src = String(code || "");
  if (!/\$request->validate\s*\(/.test(src) && !/Controller/.test(src))
    return { code: src, changed: false, notes: [] };
  const notes = [];
  const tbl = table || GUtils.toSnakePlural(model);

  // (1) 'unique' / 'unique:col' -> 'unique:<table>,<col>'. Nilai yang sudah
  //     mengandung koma (unique:table,col) TIDAK di-match -> idempoten.
  src = src.replace(
    /(['"]([a-z][a-z0-9_]*)['"]\s*=>\s*)(['"])unique(:[^'",\s]*)?\3/g,
    (whole, lhs, col, q, _rest) => {
      const colName = _rest ? _rest.slice(1).trim() : col;
      return `${lhs}${q}unique:${tbl},${colName}${q}`;
    },
  );

  // (1b) sanitasi tipe kolom skema yang bocor ke $request->validate([...])
  src = src.replace(
    /(['"][a-z][a-z0-9_]*['"]\s*=>\s*)(['"])(text|longText|mediumText|decimal|float|double|foreignId(?::constrained)?|unsignedBigInteger|datetime|timestamp)\2/gi,
    (whole, lhs, q, rawRule) => {
      const base = rawRule.split(":")[0].toLowerCase();
      const mapped = SCHEMA_TYPE_TO_RULE[base];
      if (!mapped) return whole;
      notes.push(`validate rule ${rawRule} -> ${mapped}`);
      return `${lhs}${q}${mapped}${q}`;
    },
  );

  // (2) normalkan variabel typehint model -> snake_case tunggal (route binding)
  const sigRe = new RegExp(`\\b${model}\\s+\\$(\\w+)`, "g");
  const seen = new Set();
  let sm;
  while ((sm = sigRe.exec(src))) if (sm[1]) seen.add(sm[1]);
  const target = "$" + snakeSingular(model);
  for (const v of seen) {
    if ("$" + v === target) continue;
    src = src.replace(new RegExp("\\$" + v + "\\b", "g"), target);
    notes.push(`bind $${v} -> ${target.slice(1)}`);
  }

  // (2b) catatan: perluas dgn ->ignore($id) utk 'unique' di method update
  //      (ditahan; butuh argumen id route — dilakukan terpisah bila diminta).
  const changed = src !== String(code);
  if (changed && !notes.length) notes.push("unique:<table>,<col>");
  return { code: src, changed, notes };
}

// ────────────────────────────────────────────────────────────────────────────
// MAIN GUARD
// ────────────────────────────────────────────────────────────────────────────

const crudConsolidationGuard = {
  id: "crud-consolidation",
  fields: ["appCtx"],

  run(appCtx, host) {
    const notes = [];
    let changed = false;
    const { blueprint, files } = appCtx;
    const archetype = appCtx.archetype || detectArchetype(blueprint);
    const models = blueprint?.models || [];
    const hasUuid = !!(
      blueprint?.uuid_keys || blueprint?.schema?.id_type === "uuid"
    );

    for (const model of models) {
      if (model === "User") continue; // skip auth model scaffolding
      const { table, kebab, kebabPlural } = modelName(model);
      const cols = schemaColumns(blueprint, model);
      if (cols.length === 0) continue;

      // ── AUDIT#63 API CONTROLLER HEAL (file yang SUDAH ada di disk) ──
      const apiPath = `app/Http/Controllers/Api/${model}Controller.php`;
      if (files.has(apiPath)) {
        const healed = healApiController(files.get(apiPath), model, table);
        if (healed.changed) {
          files.set(apiPath, healed.code);
          notes.push(`api-heal: ${model} [${healed.notes.join(", ")}]`);
          changed = true;
        }
      }

      // ── MIGRATION ──
      const migExists = [...files.keys()].some(
        (k) =>
          /^database\/migrations\/.*create_.*table/.test(k) &&
          k.includes(table),
      );
      if (!migExists) {
        files.set(
          `database/migrations/0001_01_01_000000_create_${table}_table.php`,
          _synthMigration(model, cols, hasUuid),
        );
        notes.push(`migration: ${table}`);
        changed = true;
      }

      // ── MODEL ──
      const modelPath = `app/Models/${model}.php`;
      if (!files.has(modelPath)) {
        files.set(modelPath, _synthModel(model, cols, hasUuid));
        notes.push(`model: ${model}`);
        changed = true;
      }

      // ── TALL chain ──
      if (archetype.isTall) {
        const tableCls = `${model}sTable`;
        const formCls = `${model}Form`;
        const tablePath = `app/Livewire/${tableCls}.php`;
        const formPath = `app/Livewire/${formCls}.php`;
        const tableBlade = `resources/views/livewire/${kebabPlural}-table.blade.php`;
        const formBlade = `resources/views/livewire/${kebab}-form.blade.php`;

        if (!files.has(tablePath)) {
          files.set(tablePath, _synthLivewireTable(model, cols));
          notes.push(`lw: ${tableCls}`);
          changed = true;
        }
        if (!files.has(formPath)) {
          files.set(formPath, _synthLivewireForm(model, cols));
          notes.push(`lw: ${formCls}`);
          changed = true;
        }
        if (!files.has(tableBlade)) {
          files.set(tableBlade, _synthLivewireTableBlade(model, cols));
          notes.push(`blade: ${tableBlade}`);
          changed = true;
        }
        if (!files.has(formBlade)) {
          files.set(formBlade, _synthLivewireFormBlade(model, cols));
          notes.push(`blade: ${formBlade}`);
          changed = true;
        }

        // Routes
        const webPath = "routes/web.php";
        if (files.has(webPath)) {
          const updated = _injectRouteTall(files.get(webPath), model);
          if (updated !== files.get(webPath)) {
            files.set(webPath, updated);
            notes.push(`route-inject: ${kebabPlural} (TALL)`);
            changed = true;
          }
        }
      }

      // ── MVC chain ──
      if (archetype.isMvc) {
        const ctrlCls = `${model}Controller`;
        const ctrlPath = `app/Http/Controllers/${ctrlCls}.php`;

        if (!files.has(ctrlPath)) {
          files.set(ctrlPath, _synthController(model, cols));
          notes.push(`controller: ${ctrlCls}`);
          changed = true;
        }

        // MVC views
        const { indexView, createView, editView, showView } = _synthMVCViews(
          model,
          cols,
        );
        const viewBase = `resources/views/${kebabPlural}`;
        const viewMap = {
          [`${viewBase}/index.blade.php`]: indexView,
          [`${viewBase}/create.blade.php`]: createView,
          [`${viewBase}/edit.blade.php`]: editView,
          [`${viewBase}/show.blade.php`]: showView,
        };
        for (const [vp, vc] of Object.entries(viewMap)) {
          if (!files.has(vp)) {
            files.set(vp, vc);
            notes.push(`view: ${vp}`);
            changed = true;
          }
        }

        // Route::resource
        const webPath = "routes/web.php";
        if (files.has(webPath)) {
          const updated = _injectRouteMvc(files.get(webPath), model);
          if (updated !== files.get(webPath)) {
            files.set(webPath, updated);
            notes.push(`route-inject: ${kebabPlural} (MVC resource)`);
            changed = true;
          }
        }
      }
    }

    return { appCtx, changed, notes };
  },
};

// ────────────────────────────────────────────────────────────────────────────
// EXPORTS
// ────────────────────────────────────────────────────────────────────────────

module.exports = {
  consolidationGuards: [crudConsolidationGuard],
  crudConsolidationGuard,
  // Expose synthesis for testing + potential direct use
  _synthMigration,
  _synthModel,
  _synthLivewireTable,
  _synthLivewireForm,
  _synthController,
  _synthMVCViews,
  _synthLivewireTableBlade,
  _synthLivewireFormBlade,
  _injectRouteTall,
  _injectRouteMvc,
  // AUDIT#63 API controller heal (pure) — exposed for TDD
  healApiController,
  snakeSingular,
};
