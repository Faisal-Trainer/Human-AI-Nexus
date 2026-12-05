/**
 * 🧪 TDD Fixtures: agent/core/guards — kontrak detect/fix/idempoten (plan #3)
 * + telemetri frekuensi menyala guard (plan #4).
 *
 * Target: GuardRunner.run/runOne/record dan seluruh guard murni
 * (livewire/php/route/schema). Tidak menyentuh ImplementationPhase maupun
 * sandbox — semua operasi di atas stringfixture + tmp telemetry dir.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const Guards = require("../../agent/core/guards");
const GuardRunner = Guards.GuardRunner;

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

// ── 1. GuardRunner contract + telemetry (tmp dir, tidak menyentuh logs/) ───
(function runnerContract() {
  console.log("🚀 GuardRunner — contract, ordering, error-isolation...");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-guard-tel-"));
  const runner = new GuardRunner({
    telemetryDir: tmp,
    getProject: () => "fixture-project",
  });

  const upper = {
    id: "upper",
    fields: ["code"],
    run(ctx) {
      const out = ctx.code.toUpperCase();
      const changed = out !== ctx.code;
      ctx.code = out;
      return { ctx, changed, notes: changed ? ["uppercased"] : [] };
    },
  };
  const boom = {
    id: "boom",
    run() {
      throw new Error("guard exploded");
    },
  };

  // detect/fix: fires on broken input, no-op on clean input
  const r1 = runner.run("fixture-pipeline", [upper], { code: "abc" }, {});
  check("fix: ctx mutated", r1.ctx.code === "ABC");
  check("fix: report fired", r1.report[0].fired === true);
  const r2 = runner.run("fixture-pipeline", [upper], { code: "ABC" }, {});
  check(
    "idempoten: second run is no-op",
    r2.ctx.code === "ABC" && r2.report[0].fired === false,
  );

  // error isolation: a throwing guard must never kill the pipeline
  const r3 = runner.run("fixture-pipeline", [upper, boom], { code: "x" }, {});
  check(
    "error: throwing guard recorded, pipeline survives",
    r3.ctx.code === "X" &&
      r3.report.length === 2 &&
      r3.report[1].fired === false &&
      !!r3.report[1].error,
  );

  // telemetry file: totals keyed by pipeline/guardId
  // upper jalan 3x (fired, no-op, fired); record pair TIDAK menghitung runs.
  const day = new Date().toISOString().slice(0, 10);
  const doc = JSON.parse(
    fs.readFileSync(path.join(tmp, `guard-telemetry-${day}.json`), "utf8"),
  );
  const t = doc.totals["fixture-pipeline/upper"];
  check("telemetry: totals runs=3 fired=2", t && t.runs === 3 && t.fired === 2);
  check(
    "telemetry: runs window recorded",
    Array.isArray(doc.runs) &&
      doc.runs.length >= 3 &&
      doc.runs[0].project === "fixture-project",
  );

  // pairs.jsonl: broken→fixed dataset captured only when fired.
  // Snapshot objek ditruncate jadi string JSON oleh truncate().
  const pairs = fs
    .readFileSync(path.join(tmp, "pairs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  check(
    "pairs: broken→fixed entry present",
    pairs.length === 2 &&
      JSON.parse(pairs[0].before).code === "abc" &&
      JSON.parse(pairs[0].after).code === "ABC" &&
      pairs[0].guard === "upper",
  );

  // record() API for function-style wrappers
  runner.record("migration-generation", "migration-sanitize", {
    fired: true,
    before: "a",
    after: "b",
  });
  runner.record("migration-generation", "migration-sanitize", { fired: false });
  const doc2 = JSON.parse(
    fs.readFileSync(path.join(tmp, `guard-telemetry-${day}.json`), "utf8"),
  );
  const t2 = doc2.totals["migration-generation/migration-sanitize"];
  check(
    "record(): fired+no-op both counted",
    t2 && t2.runs === 2 && t2.fired === 1,
  );
  check(
    "record(): fired pair appended",
    fs.readFileSync(path.join(tmp, "pairs.jsonl"), "utf8").trim().split("\n")
      .length === 3,
  );
  fs.rmSync(tmp, { recursive: true, force: true });
})();

// ── 2. RECONCILE_LIVEWIRE pipeline — urutan guard penuh ─────────────────────
(function reconcilePipeline() {
  console.log("🚀 RECONCILE_LIVEWIRE — pipeline order + idempotency...");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-guard-rec-"));
  const runner = new GuardRunner({ telemetryDir: tmp });
  const ids = Guards.RECONCILE_LIVEWIRE.map((g) => g.id);
  check(
    "order preserved (10 class-shape guards first, blade-loop next, null-safe reads then dark-variants last)",
    ids[0] === "livewire-base-class" &&
      ids[1] === "livewire-public-visibility" &&
      ids[2] === "livewire-render-method" &&
      ids[3] === "livewire-validate-override" &&
      ids[4] === "livewire-base-api-stub-strip" &&
      ids[5] === "livewire-nullable-model-props" &&
      ids[6] === "livewire-route-call-neutralize" &&
      ids[7] === "livewire-paginate-in-render" &&
      ids[8] === "livewire-mount-param-default" &&
      ids[9] === "livewire-mount-fail-graceful" &&
      ids[10] === "blade-loop-directives" &&
      ids.includes("livewire-loop-target-shadow-rename") &&
      ids[ids.length - 3] === "blade-null-safe-reads" &&
      ids[ids.length - 2] === "php-null-safe-class-reads" &&
      ids[ids.length - 1] === "blade-dark-variants",
  );

  // Base-class guard heals a hallucinated base + mismatched class name and is
  // idempoten (an already-correct `class X extends Component` is untouched).
  const healed = Guards.livewireGuards.baseClass.run({
    className: "UrlShortenerAppDashboard",
    kebabName: "url-shortener-app-dashboard",
    knownModels: [],
    classCode: `<?php\nnamespace App\\Livewire;\n\nclass UrlShortenerApp extends Livewire\n{\n    public function render()\n    {\n        return view('livewire.url-shortener-app-dashboard');\n    }\n}\n`,
    viewCode: "<div></div>",
  });
  check(
    "base-class guard: renames class + forces extends Component + imports it",
    /class UrlShortenerAppDashboard extends Component/.test(
      healed.ctx.classCode,
    ) &&
      /^use Livewire\\Component;/m.test(healed.ctx.classCode) &&
      !/extends Livewire\b/.test(healed.ctx.classCode),
  );
  const healedAgain = Guards.livewireGuards.baseClass.run({
    ...healed,
    classCode: healed.ctx.classCode,
  });
  check(
    "base-class guard: idempoten on second run",
    healedAgain.changed === false &&
      healedAgain.ctx.classCode === healed.ctx.classCode,
  );

  // Regresi bug produksi (PasswordForm/TaskTable): `class X extends Component`
  // SUDAH benar nama+base-nya tapi LUPA impor -> PHP resolve App\Livewire\Component
  // -> fatal. Dulu impor hanya disuntik bila `changed`; kini harus tetap tambal.
  const noImport = Guards.livewireGuards.baseClass.run({
    className: "PasswordForm",
    kebabName: "password-form",
    knownModels: [],
    classCode: `<?php\nnamespace App\\Livewire;\n\nclass PasswordForm extends Component\n{\n    public function render()\n    {\n        return view('livewire.password-form');\n    }\n}\n`,
    viewCode: "<div></div>",
  });
  check(
    "base-class: 'extends Component' benar tapi impor hilang -> impor disuntik",
    /^use Livewire\\Component;/m.test(noImport.ctx.classCode) &&
      noImport.changed === true &&
      /class PasswordForm extends Component/.test(noImport.ctx.classCode),
    noImport.ctx.classCode,
  );
  const noImportAgain = Guards.livewireGuards.baseClass.run({
    ...noImport,
    classCode: noImport.ctx.classCode,
  });
  check(
    "base-class: impor hasil suntikan -> idempoten (tidak doubled)",
    noImportAgain.changed === false &&
      noImportAgain.ctx.classCode === noImport.ctx.classCode &&
      (noImport.ctx.classCode.match(/^use Livewire\\Component;/gm) || [])
        .length === 1,
  );

  // Base RELATIF `extends Livewire\\Component` (kasus TaskBoard) di namespace
  // App\\Livewire resolve ke App\\Livewire\\Livewire\\Component -> fatal. Guard
  // harus menormalkan ke `extends Component` + impor.
  const relBase = Guards.livewireGuards.baseClass.run({
    className: "TaskBoard",
    kebabName: "task-board",
    knownModels: [],
    classCode: `<?php\nnamespace App\\Livewire;\n\nclass TaskBoard extends Livewire\\Component\n{\n    public function render()\n    {\n        return view('livewire.task-board');\n    }\n}\n`,
    viewCode: "<div></div>",
  });
  check(
    "base-class: 'extends Livewire\\Component' relatif -> dinormalkan + impor",
    /class TaskBoard extends Component/.test(relBase.ctx.classCode) &&
      /^use Livewire\\Component;/m.test(relBase.ctx.classCode) &&
      !/extends Livewire\\Component/.test(relBase.ctx.classCode),
    relBase.ctx.classCode,
  );

  // classShapeGuards (base-class + visibility + render + validate) heal the
  // real hallucinated Manager: extends Admin, all protected, renderView instead
  // of render, recursive validate(). Then they are idempoten on the healed form.
  const brokenManager = `<?php\nnamespace App\\Livewire;\n\nclass UrlShortenerAppManager extends Admin\n{\n    protected $users = [];\n    protected function mount()\n    {\n        $this->renderView();\n    }\n    protected function renderView()\n    {\n        return view('livewire.url-shortener-app-manager', ['users' => $this->users]);\n    }\n    protected function saveUrlShortener()\n    {\n        $this->validate();\n    }\n    protected function validate()\n    {\n        $this->validate();\n    }\n}\n`;
  let shapeCtx = {
    className: "UrlShortenerAppManager",
    kebabName: "url-shortener-app-manager",
    classCode: brokenManager,
    viewCode: "",
    knownModels: [],
  };
  for (const g of Guards.livewireGuards.classShapeGuards) {
    shapeCtx = g.run(shapeCtx).ctx;
  }
  const shape = shapeCtx.classCode;
  check(
    "class-shape: extends Component + public members + render() + no recursive validate",
    /class UrlShortenerAppManager extends Component/.test(shape) &&
      /public \$users/.test(shape) &&
      /public function mount/.test(shape) &&
      /public function render\(\)/.test(shape) &&
      !/function renderView/.test(shape) &&
      !/protected function/.test(shape) &&
      /function nexusValidate\(/.test(shape) &&
      !/function validate\(/.test(shape),
  );
  let idemCtx = { ...shapeCtx, classCode: shape };
  let anyChanged = false;
  for (const g of Guards.livewireGuards.classShapeGuards) {
    const r = g.run(idemCtx);
    anyChanged = anyChanged || r.changed;
    idemCtx = r.ctx;
  }
  check(
    "class-shape: idempoten on second full pass",
    anyChanged === false && idemCtx.classCode === shape,
  );

  const ctx = {
    className: "UrlShortener",
    kebabName: "url-shortener",
    knownModels: ["ShortUrl"],
    classCode: `<?php

namespace App\\Livewire;

use Livewire\\Component;

class UrlShortener extends Component
{
    public function render()
    {
        return view('livewire.url-shortener');
    }
}
`,
    viewCode: `<div>
    @foreach ($shortUrls as $url)
        <span>{{ $url->title }}</span>
    @empty
        <p>No urls yet.</p>
    @endforelse
</div>`,
  };
  const first = runner.run(
    "livewire-reconcile",
    Guards.RECONCILE_LIVEWIRE,
    ctx,
    {},
  );
  check(
    "pipeline: mismatched @foreach repaired",
    /@forelse/.test(first.ctx.viewCode) &&
      !/@endforeach/.test(first.ctx.viewCode),
  );
  check(
    "pipeline: render() supplies view data",
    /'\$shortUrls'|shortUrls/.test(first.ctx.classCode) &&
      /view\(/.test(first.ctx.classCode),
  );
  const second = runner.run(
    "livewire-reconcile",
    Guards.RECONCILE_LIVEWIRE,
    first.ctx,
    {},
  );
  check(
    "pipeline: idempoten — second run no-ops",
    second.report.every((r) => !r.fired),
  );
  fs.rmSync(tmp, { recursive: true, force: true });
})();

// ── 3. livewireGuards pure transforms ──────────────────────────────────────
(function livewirePure() {
  console.log("🚀 livewireGuards — pure transforms...");
  const L = Guards.livewireGuards;
  const broken = "@foreach ($a as $b)\n@empty\n@endforelse";
  const fixed = L.fixBladeLoopDirectives(broken);
  check(
    "blade-loop: @foreach+@empty -> @forelse",
    fixed.startsWith("@forelse") && L.fixBladeLoopDirectives(fixed) === fixed,
  );
  check(
    "blade-loop: clean code untouched",
    L.fixBladeLoopDirectives(
      "@forelse ($a as $b)\n@empty\n@endforelse",
    ).includes("@forelse"),
  );
  check(
    "null-safe: every hop guarded",
    L.nullSafeViewReads("{{ $user->shortUrls->first()->title }}") ===
      "{{ $user?->shortUrls?->first()?->title }}",
  );
  const once = L.nullSafeViewReads("{{ $a->b->c }}");
  check(
    "null-safe: idempoten",
    once === "{{ $a?->b?->c }}" && L.nullSafeViewReads(once) === once,
  );

  // class-body null-safe (php-null-safe-class-reads) — akar 500 portfolio dashboard
  check(
    "class null-safe: first()->id",
    L.nullSafeClassReads("PortfolioProject::first()->id") ===
      "PortfolioProject::first()?->id",
  );
  check(
    "class null-safe: chained hops after first()",
    L.nullSafeClassReads("PortfolioProject::first()->user->name") ===
      "PortfolioProject::first()?->user?->name",
  );
  check(
    "class null-safe: find($id)->title",
    L.nullSafeClassReads("PortfolioProject::find($id)->title") ===
      "PortfolioProject::find($id)?->title",
  );
  check(
    "class null-safe: leaves fluent builder intact",
    L.nullSafeClassReads("M::query()->where('a', 1)->first()->name;") ===
      "M::query()->where('a', 1)->first()?->name;",
  );
  check(
    "class null-safe: idempoten",
    L.nullSafeClassReads("PortfolioProject::first()?->id") ===
      "PortfolioProject::first()?->id",
  );
  check(
    "class null-safe: no-op without risky deref",
    L.nullSafeClassReads("$x = M::all(); $y = $this->count;") ===
      "$x = M::all(); $y = $this->count;",
  );
  check(
    "class null-safe guard registered in reconcile pipeline",
    L.reconcileGuards.some((g) => g.id === "php-null-safe-class-reads"),
  );

  // FIX #48 — Auth::user() nullsafe (guest crash 500: ShortUrlBox mount)
  check(
    "FIX#48: Auth::user()->prop → Auth::user()?->prop",
    L.nullSafeClassReads("ShortUrl::find(Auth::user()->short_url_id)") ===
      "ShortUrl::find(Auth::user()?->short_url_id)",
  );
  check(
    "FIX#48: auth()->user()->name → auth()->user()?->name",
    L.nullSafeClassReads("$x = auth()->user()->name;") ===
      "$x = auth()->user()?->name;",
  );
  check(
    "FIX#48: chained Auth::user()->profile->name",
    L.nullSafeClassReads("Auth::user()->profile->name") ===
      "Auth::user()?->profile?->name",
  );
  check(
    "FIX#48: idempoten (already ?-> stays intact)",
    L.nullSafeClassReads("Auth::user()?->short_url_id") ===
      "Auth::user()?->short_url_id",
  );
  check(
    "FIX#48: no false-positive on $this->user->name",
    L.nullSafeClassReads("$this->user->name") === "$this->user->name",
  );
  check(
    "FIX#48: guard notes mention Auth::user()",
    L.reconcileGuards.some(
      (g) =>
        g.id === "php-null-safe-class-reads" &&
        g.run({ classCode: "Auth::user()->id" }).notes[0].includes("Auth"),
    ),
  );
  // base-API stub collision — akar fatal "Declaration of ...::redirect() must
  // be compatible with Livewire\Component::redirect($url, $navigate=false)"
  const stubFile =
    "<?php\nclass Foo extends Component\n{\n    public function render() {}\n\n    public function redirect()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n}\n";
  const stripOut = L.baseApiStubs.run({ classCode: stubFile, viewCode: "" });
  check(
    "base-api strip: colliding stub removed",
    stripOut.changed === true &&
      !stripOut.ctx.classCode.includes("TODO: action invoked by"),
  );
  check(
    "base-api strip: idempoten",
    L.baseApiStubs.run({
      classCode: stripOut.ctx.classCode,
      viewCode: "",
    }).changed === false,
  );
  check(
    "base-api strip: user method bernama sama (body asli) tak tersentuh",
    L.baseApiStubs.run({
      classCode:
        "<?php\nclass Foo\n{\n    public function redirect()\n    {\n        return back();\n    }\n}\n",
      viewCode: "",
    }).changed === false,
  );
  const actionG = L.reconcileGuards.find(
    (g) => g.id === "livewire-action-stubs",
  );
  const aOut = actionG.run({
    classCode:
      "<?php\nclass Foo extends Component\n{\n    public function render() {}\n}\n",
    viewCode:
      '<div wire:click="redirect"><button wire:click="save">s</button></div>',
  });
  check(
    "action stubs: skip base-API name, stub name aman lainnya",
    !/function redirect\(/.test(aOut.ctx.classCode) &&
      /function save\(/.test(aOut.ctx.classCode) &&
      aOut.notes.some((n) => n.includes("skipped base-API")),
  );
  check(
    "base-api strip guard terdaftar di classShapeGuards (pre-heal reuse)",
    L.classShapeGuards.some((g) => g.id === "livewire-base-api-stub-strip"),
  );
  // propertyInit self-read heal — pilot LinkAnalyticsTable 2026-10-31:
  // `$this->shortUrl = ShortUrl::find($this->shortUrl->id)` dibaca sebelum init
  // → "Typed property ... must not be accessed before initialization" di mount
  const selfRead = `<?php\nclass LinkAnalyticsTable extends Component\n{\n    public ShortUrl $shortUrl;\n    public function mount()\n    {\n        $this->shortUrl = ShortUrl::find($this->shortUrl->id);\n        $this->shortUrls = ShortUrl::all();\n    }\n    public function render()\n    {\n        return view('livewire.link-analytics-table');\n    }\n}\n`;
  const sr = L.propertyInit.run({
    classCode: selfRead,
    className: "LinkAnalyticsTable",
    kebabName: "link-analytics-table",
    knownModels: ["ShortUrl"],
  });
  check(
    "property-init: self-read stripped + mount new Model() injected",
    sr.changed === true &&
      !sr.ctx.classCode.includes("find(") &&
      /\$this->shortUrl = new \\App\\Models\\ShortUrl\(\);/.test(
        sr.ctx.classCode,
      ),
  );
  const sr2 = L.propertyInit.run({ ...sr.ctx });
  check(
    "property-init: idempoten (no double mount inject)",
    (sr2.ctx.classCode.match(/new \\App\\Models\\ShortUrl\(\)/g) || [])
      .length === 1,
  );
  const realInit = `<?php\nclass Foo extends Component\n{\n    public ShortUrl $shortUrl;\n    public function mount()\n    {\n        $this->shortUrl = ShortUrl::first();\n    }\n}\n`;
  check(
    "property-init: real (non-self) init left untouched",
    L.propertyInit.run({
      classCode: realInit,
      className: "Foo",
      kebabName: "foo",
      knownModels: ["ShortUrl"],
    }).changed === false,
  );

  // FIX #10 support — child component embedded inline without mount args
  // (pilot url-shortener-app welcome 2026-11-01: <livewire:short-urls-detail />)
  check(
    "mountRequiresParam: true when required param, false when defaulted/none",
    L.mountRequiresParam("public function mount($shortCode) {}") === true &&
      L.mountRequiresParam("public function mount($id = null) {}") === false &&
      L.mountRequiresParam("public function mount() {}") === false &&
      L.mountRequiresParam("class X {}") === false,
  );
  check(
    "toStudlyCase: kebab/snake -> StudlyClass + idempoten",
    L.toStudlyCase("short-urls-detail") === "ShortUrlsDetail" &&
      L.toStudlyCase("ShortUrlsDetail") === "ShortUrlsDetail",
  );
  const bladeIn =
    `<livewire:short-urls-table />\n` +
    `  <livewire:short-urls-detail/> \n` +
    `&lt;livewire:short-urls-detail /&gt;\n` +
    `@livewire('short-urls-detail')\n` +
    `<livewire:short-urls-detail :code="$c" />\n`;
  const bladeOut = L.stripParamlessChildEmbeds(bladeIn, ["short-urls-detail"]);
  check(
    "stripParamlessChildEmbeds: removes active no-arg embeds only",
    !/<livewire:short-urls-detail\s*\/>/.test(bladeOut) &&
      !/@livewire\(\s*'short-urls-detail'\s*\)/.test(bladeOut),
  );
  check(
    "stripParamlessChildEmbeds: keeps escaped sample, param-passing embed, siblings",
    bladeOut.includes("&lt;livewire:short-urls-detail /&gt;") &&
      bladeOut.includes('<livewire:short-urls-detail :code="$c" />') &&
      /<livewire:short-urls-table\s*\/>/.test(bladeOut),
  );
  check(
    "stripParamlessChildEmbeds: idempoten (second pass no-op)",
    L.stripParamlessChildEmbeds(bladeOut, ["short-urls-detail"]) === bladeOut,
  );

  // FIX #14 — standalone @empty + directive-mentions in comments (HOME 500
  // "Malformed @forelse", url-shortener-app 2026-11-01)
  const emptyCanon =
    `<!-- @empty branch for empty list -->\n` +
    `@empty($shortUrls)\n  none\n@else\n` +
    `  <!-- @forelse loop for list items -->\n` +
    `  @foreach ($shortUrls as $s)\n    row\n  @endforeach\n@endempty`;
  const emptyOut = L.convertStandaloneEmpty(emptyCanon);
  check(
    "convertStandaloneEmpty: @empty($var)->@if(empty) + @endempty->@endif",
    emptyOut.includes("@if(empty($shortUrls))") &&
      emptyOut.includes("@endif") &&
      !emptyOut.includes("@endempty"),
  );
  check(
    "convertStandaloneEmpty: no @empty/@forelse directive token survives",
    (emptyOut.match(/@empty/g) || []).length === 0 &&
      (emptyOut.match(/@forelse(?!\s*\()/g) || []).length === 0,
  );
  check(
    "sanitizeBladeComments: strips @ in comment directive mentions",
    L.sanitizeBladeComments(`<!-- @empty branch -->`).includes(
      "empty branch",
    ) && !L.sanitizeBladeComments(`{{-- @forelse x --}}`).includes("@forelse"),
  );
  check(
    "convertStandaloneEmpty: legit @forelse(...) left for stack pass (untouched)",
    L.convertStandaloneEmpty(
      `@forelse($a as $b)\nx\n@empty\ny\n@endforelse`,
    ) === `@forelse($a as $b)\nx\n@empty\ny\n@endforelse`,
  );
  // FIX #37 — regresi ParseError "unexpected token endif" (regen #19,
  // shortener-box.blade.php): LLM menulis `@foreach … @empty … @endforelse`.
  // Guard lama menanggalkan bare @empty krn tak ada `@forelse(` -> endif
  // yatim. Bare @empty WAJIB dipertahankan selama ada loop (reconcile yang
  // mempromosikan foreach->forelse), sedangkan `@empty($var)`/`@endempty` tetap
  // dikonversi walau ada loop.
  check(
    "FIX#37 convertStandaloneEmpty: KEEP bare @empty saat @foreach ada (trap endif)",
    L.convertStandaloneEmpty(
      `@foreach($a as $b)\nx\n@empty\ny\n@endforelse`,
    ).includes("@empty"),
  );
  check(
    "FIX#37 convertStandaloneEmpty: tetap konversi @empty($var) walau ada @foreach",
    L.convertStandaloneEmpty(
      `@empty($x)\n@a\n@foreach($y as $z)\nq\n@endforeach\n@endempty`,
    ).includes("@if(empty($x))"),
  );
  check(
    "FIX#37 fixBladeLoopDirectives: foreach+@empty+endforelse -> forelse seimbang",
    (() => {
      const r = L.fixBladeLoopDirectives(
        `@foreach ($s as $i)\nx\n@empty\ny\n@endforelse`,
      );
      return (
        r.includes("@forelse") &&
        r.includes("@empty") &&
        r.includes("@endforelse") &&
        !/@foreach/.test(r) &&
        !/(^|\s)empty(\s|$)/.test(r.replace(/@empty/g, ""))
      );
    })(),
  );
  // FIX #15 — nullable typed model props. Root cause of the regen #8 HOME 500
  // "Cannot assign null to property App\Livewire\ShortLinksTable::$user of type
  // App\Models\User" — welcome mounts the component for GUESTS where Auth::user()
  // is null, so a non-nullable typed model property fatals on hydration.
  check(
    "FIX#15 classShape: nullableModelProps terdaftar (pre-heal+reconcile reuse)",
    L.classShapeGuards.some((g) => g.id === "livewire-nullable-model-props"),
  );
  check(
    "FIX#15 public User $user; -> public ?User $user = null;",
    L.nullableTypedModelProps(`class C { public User $user; }`).includes(
      "public ?User $user = null;",
    ),
  );
  check(
    "FIX#15 scalar (string) prop untouched",
    L.nullableTypedModelProps(`class C { public string $name; }`).includes(
      "public string $name;",
    ),
  );
  check(
    "FIX#15 already-nullable idempoten (unchanged)",
    L.nullableTypedModelProps(`class C { public ?User $user = null; }`) ===
      `class C { public ?User $user = null; }`,
  );
  check(
    "FIX#15 constructor-promoted param (before `)`) untouched",
    L.nullableTypedModelProps(
      `class C { public function __construct(public User $u) {} }`,
    ).includes("public User $u)"),
  );
  check(
    "FIX#15 namespaced FQN type -> nullable",
    L.nullableTypedModelProps(
      `class C { public \\App\\Models\\User $user; }`,
    ).includes("public ?\\App\\Models\\User $user = null;"),
  );
  // FIX #16 — `$this->route(...)` fatals in a Livewire\Component (no route()
  // method) -> welcome 500. Neutralize to null.
  check(
    "FIX#16 classShape: routeCallNeutralize terdaftar",
    L.classShapeGuards.some((g) => g.id === "livewire-route-call-neutralize"),
  );
  check(
    "FIX#16 $this->route('x.y') -> null",
    L.neutralizeLivewireRouteCalls(
      `$s = ShortUrl::find($this->route('short-links-form.short_code'));`,
    ) === `$s = ShortUrl::find(null);`,
  );
  check(
    "FIX#16 idempoten (tak ada $this->route tersisa)",
    L.neutralizeLivewireRouteCalls(`$s = ShortUrl::find(null);`) ===
      `$s = ShortUrl::find(null);`,
  );
  check(
    "FIX#16 route() global helper blade TIDAK tersentuh (hanya $this->route)",
    L.neutralizeLivewireRouteCalls(
      `public function x(){ return route('home'); }`,
    ) === `public function x(){ return route('home'); }`,
  );
  // FIX #43 — paginator di properti PUBLIC = "Property type not supported in
  // Livewire" -> HOME 500 (regen #21 serve-verify, lolos dari R3 karena fast-track
  // skip render). Guard pindahkan query ->paginate() ke render() + buang prop.
  const FIX43 = `<?php\nnamespace App\\Livewire;\nuse Livewire\\Component;\nuse Livewire\\WithPagination;\n\nclass ShortUrlsTable extends Component\n{\n    use WithPagination;\n\n    public $shortUrls;\n\n    public function mount()\n    {\n        $this->shortUrls = ShortUrl::with('user')->paginate(10);\n    }\n\n    public function render()\n    {\n        return view('livewire.short-urls-table', ['shortUrls' => $this->shortUrls]);\n    }\n}\n`;
  check(
    "FIX#43 classShape: paginateInRender terdaftar (pre-heal+reconcile reuse)",
    L.classShapeGuards.some((g) => g.id === "livewire-paginate-in-render"),
  );
  const f43 = L.paginateIntoRender(FIX43);
  check(
    "FIX#43 buang deklarasi `public $shortUrls;`",
    f43 && !/public\s+\$shortUrls/.test(f43.classCode),
  );
  check(
    "FIX#43 buang assignment `$this->shortUrls = ...`",
    f43 && !/\$this->shortUrls\s*=/.test(f43.classCode),
  );
  check(
    "FIX#43 render() meng-inline query paginate (baca, bukan persist)",
    f43 &&
      /'shortUrls'\s*=>\s*ShortUrl::with\('user'\)->paginate\(10\)/.test(
        f43.classCode,
      ),
  );
  check(
    "FIX#43 WithPagination tetap ada (diperlukan utk ->paginate di render)",
    f43 && /WithPagination/.test(f43.classCode),
  );
  check(
    "FIX#43 idempoten (pass-2 = null, tak ada assignment tersisa)",
    f43 && L.paginateIntoRender(f43.classCode) === null,
  );
  check(
    "FIX#43 tanpa ->paginate (non-paginator) = TIDAK disentuh",
    L.paginateIntoRender(
      `class C { public $x; public function m(){ $this->x = ShortUrl::all(); } }`,
    ) === null,
  );
  check(
    "FIX#43 properti PROTECTED (tak dipersist Livewire) = TIDAK disentuh",
    L.paginateIntoRender(
      `class C extends Component { use WithPagination; protected $r; public function m(){ $this->r = Post::paginate(5); } }`,
    ) === null,
  );
  check(
    "FIX#43 RHS bergantung variabel lokal method = SKIP (anti undefined di render)",
    L.paginateIntoRender(
      `class C { public $p; public function m(){ $n = 10; $this->p = Post::paginate($n); } }`,
    ) === null,
  );
  check(
    "FIX#43 simplePaginate variant juga di-inline",
    (() => {
      const r = L.paginateIntoRender(
        `class C extends Component { public $p; public function m(){ $this->p = Post::simplePaginate(5); } public function render(){ return view('x', ['p'=>$this->p]); } }`,
      );
      return !!r && /=>\s*Post::simplePaginate\(5\)/.test(r.classCode);
    })(),
  );
  check(
    "FIX#43 suntik WithPagination (import+trait) saat kelas belum memakainya",
    (() => {
      const r = L.paginateIntoRender(
        `<?php\nnamespace App\\Livewire;\nuse Livewire\\Component;\nclass T extends Component\n{\n    public $l;\n    public function mount(){ $this->l = Post::paginate(5); }\n    public function render(){ return view('livewire.t', ['l'=>$this->l]); }\n}`,
      );
      return (
        !!r &&
        /use Livewire\\WithPagination;/.test(r.classCode) &&
        /\n\s+use WithPagination;/.test(r.classCode)
      );
    })(),
  );
  // FIX#43 regresi kasus NYATA sandbox url-shortener-app (regen #21 serve-verify):
  // SATU properti public di-assign di DUA method (mount + refresh) dengan RHS
  // paginate yang sama. Guard harus membuang KEDUA assignment itu (bukan hanya
  // yang pertama) + deklarasinya, men-inline read di render, dan menjaga trait.
  check(
    "FIX#43 mount + refresh kembar -> KEDUA assignment $this->prop dibersihkan",
    (() => {
      const r = L.paginateIntoRender(
        `<?php\nnamespace App\\Livewire;\nuse Livewire\\Component;\nuse Livewire\\WithPagination;\nclass ShortUrlsTable extends Component\n{\n    use WithPagination;\n    public $shortUrls;\n    public function mount(){ $this->shortUrls = ShortUrl::with('user')->paginate(10); }\n    public function refresh(){ $this->shortUrls = ShortUrl::with('user')->paginate(10); }\n    public function render(){ return view('livewire.short-urls-table', ['shortUrls' => $this->shortUrls]); }\n}`,
      );
      return (
        !!r &&
        // tak ada sisa assignment / deklarasi properti persist
        !/\$this->shortUrls\s*=/.test(r.classCode) &&
        !/public\s+\$shortUrls/.test(r.classCode) &&
        // render men-inline query (read $this->shortUrls habis)
        !/\$this->shortUrls/.test(r.classCode) &&
        /'shortUrls'\s*=>\s*ShortUrl::with\('user'\)->paginate\(10\)/.test(
          r.classCode,
        ) &&
        // WithPagination tetap ada (dibutuhkan ->paginate di render)
        /WithPagination/.test(r.classCode)
      );
    })(),
  );
  // FIX #44 — param mount WAJIB tanpa default -> beri default null (anti
  // BindingResolutionException saat komponen full-page di-route tanpa param).
  check(
    "FIX#44 classShape: mountParamDefault terdaftar",
    L.classShapeGuards.some((g) => g.id === "livewire-mount-param-default"),
  );
  check(
    "FIX#44 mount(\$shortCode) -> mount(\$shortCode = null)",
    L.defaultMountParams(
      `class D { public function mount($shortCode){} }`,
    ).classCode.includes("mount($shortCode = null)"),
  );
  check(
    "FIX#44 tipe skalar -> nullable + default (string \$x -> ?string \$x = null)",
    L.defaultMountParams(
      `class D { public function mount(string $code){} }`,
    ).classCode.includes("?string $code = null"),
  );
  check(
    "FIX#44 kelas bertipe -> nullable (User \$u -> ?User \$u = null)",
    L.defaultMountParams(
      `class D { public function mount(User $u){} }`,
    ).classCode.includes("?User $u = null"),
  );
  check(
    "FIX#44 array param -> default [] (tak boleh null)",
    L.defaultMountParams(
      `class D { public function mount(array $rows){} }`,
    ).classCode.includes("array $rows = []"),
  );
  check(
    "FIX#44 mixed: hanya param tanpa default yang disentuh",
    (() => {
      const r = L.defaultMountParams(
        `class D { public function mount($req, $opt = 5){} }`,
      );
      return (
        r &&
        /\$req = null/.test(r.classCode) &&
        /\$opt = 5/.test(r.classCode) &&
        !/\$opt = 5 =/.test(r.classCode)
      );
    })(),
  );
  check(
    "FIX#44 idempoten (pass-2 = null, semua param sudah ber-default)",
    L.defaultMountParams(
      `class D { public function mount($shortCode = null){} }`,
    ) === null,
  );
  check(
    "FIX#44 mount() tanpa param = null (tak disentuh)",
    L.defaultMountParams(`class D { public function mount(){} }`) === null,
  );
  check(
    "FIX#44 kasus NYATA ShortUrlsDetail: mount(\$shortCode) diheal jadi opsional",
    (() => {
      const r = L.defaultMountParams(
        `class ShortUrlsDetail extends Component\n{\n    public function mount($shortCode)\n    {\n        $this->currentShortUrl = ShortUrl::where('short_code', $shortCode)->first();\n    }\n}`,
      );
      return (
        !!r &&
        /mount\(\$shortCode = null\)/.test(r.classCode) &&
        /ShortUrl::where\('short_code', \$shortCode\)/.test(r.classCode) &&
        L.defaultMountParams(r.classCode) === null
      );
    })(),
  );

  // FIX#55 — mount() opsional ber-FirstOrFail menular 404 ke semua halaman
  // yang men-embed komponen (regen #28: home & dashboard mati).
  check(
    "FIX#55 classShape: mountFailGraceful terdaftar",
    L.classShapeGuards.some((g) => g.id === "livewire-mount-fail-graceful"),
  );
  check(
    "FIX#55 mount(\$shortCode = null) + firstOrFail -> first (kasus ShortUrlDetail)",
    (() => {
      const r = L.softenOptionalMountFailures(
        `class D extends Component\n{\n    public function mount($shortCode = null)\n    {\n        $this->currentShortUrl = ShortUrl::with('clicks')\n            ->where('short_code', $shortCode)\n            ->firstOrFail();\n    }\n}`,
      );
      return (
        !!r &&
        r.classCode.includes("->first();") &&
        !r.classCode.includes("firstOrFail") &&
        L.softenOptionalMountFailures(r.classCode) === null
      );
    })(),
  );
  check(
    "FIX#55 mount WAJIB ber-param (permalink asli) dibiarkan — 404 tetap benar",
    L.softenOptionalMountFailures(
      `class D { public function mount($shortCode)\n    {\n        $x = ShortUrl::where('c', $shortCode)->firstOrFail();\n    }\n}`,
    ) === null,
  );
  check(
    "FIX#55 mount tanpa param + firstOrFail ikut dilunakkan (statik :: juga)",
    (() => {
      const r = L.softenOptionalMountFailures(
        `class D { public function mount()\n    {\n        $x = ShortUrl::firstOrFail();\n    }\n}`,
      );
      return !!r && r.classCode.includes("ShortUrl::first();");
    })(),
  );
  check(
    "FIX#55 firstOrFail di luar mount (mis. action) tidak disentuh",
    L.softenOptionalMountFailures(
      `class D { public function mount()\n    {\n        $x = 1;\n    }\n    public function delete($id)\n    {\n        ShortUrl::firstOrFail();\n    }\n}`,
    ) === null,
  );
})();

// ── 3i. FIX #17 — RefreshDatabase untuk ExampleTest (home DB-backed) ────────
(function fix17() {
  console.log("\uD83E\uDE71 FIX#17 — ensureExampleTestRefreshDatabase...");
  const R = Guards.routeGuards;
  const EXAMPLE_SRC = `<?php

namespace Tests\\Feature;

// use Illuminate\\Foundation\\Testing\\RefreshDatabase;
use Tests\\TestCase;

class ExampleTest extends TestCase
{
    /**
     * A basic test example.
     */
    public function test_the_application_returns_a_successful_response(): void
    {
        $response = $this->get('/');

        $response->assertStatus(200);
    }
}
`;
  const mkProject = (welcomeBody, testSrc = EXAMPLE_SRC) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-fix17-"));
    fs.mkdirSync(path.join(tmp, "resources", "views"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "tests", "Feature"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "resources", "views", "welcome.blade.php"),
      welcomeBody,
    );
    fs.writeFileSync(
      path.join(tmp, "tests", "Feature", "ExampleTest.php"),
      testSrc,
    );
    return tmp;
  };
  const readTest = (tmp) =>
    fs.readFileSync(
      path.join(tmp, "tests", "Feature", "ExampleTest.php"),
      "utf8",
    );

  // 1. home mount <livewire:...> + test tanpa trait -> suntik import + use
  const t1 = mkProject(
    `<x-app-layout>\n<livewire:short-url-detail />\n</x-app-layout>`,
  );
  check(
    "FIX#17 suntik trait saat home DB-backed",
    R.ensureExampleTestRefreshDatabase(t1) === true,
  );
  const out1 = readTest(t1);
  check(
    "FIX#17 import + use trait aktif di body class",
    out1.includes("use Illuminate\\Foundation\\Testing\\RefreshDatabase;") &&
      /\{\s*use\s+\\Illuminate\\Foundation\\Testing\\RefreshDatabase;/.test(
        out1,
      ),
  );
  check(
    "FIX#17 idempoten (run kedua no-op)",
    R.ensureExampleTestRefreshDatabase(t1) === false,
  );

  // 2. home tanpa livewire -> jangan sentuh
  const t2 = mkProject(`<x-app-layout>\n<h1>Home</h1>\n</x-app-layout>`);
  check(
    "FIX#17 home tanpa <livewire:> tidak disentuh",
    R.ensureExampleTestRefreshDatabase(t2) === false &&
      readTest(t2) === EXAMPLE_SRC,
  );

  // 3. trait sudah aktif -> no-op
  const t3 = mkProject(
    `<livewire:short-url-table />`,
    EXAMPLE_SRC.replace(
      "// use Illuminate\\Foundation\\Testing\\RefreshDatabase;\nuse Tests\\TestCase;",
      "use Illuminate\\Foundation\\Testing\\RefreshDatabase;\nuse Tests\\TestCase;",
    ).replace(
      "class ExampleTest extends TestCase\n{",
      "class ExampleTest extends TestCase\n{\n    use RefreshDatabase;",
    ),
  );
  check(
    "FIX#17 trait sudah aktif -> no-op",
    R.ensureExampleTestRefreshDatabase(t3) === false,
  );

  // 4. project tanpa file contoh -> tidak meledak
  const t4 = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-fix17-empty-"));
  check(
    "FIX#17 project kosong -> false (tanpa exception)",
    R.ensureExampleTestRefreshDatabase(t4) === false,
  );
})();

// ── 3j. FIX #18-23 — view pipeline (theme, nav, dark, page-SEO) + loop shadow ─
(function fix18to23() {
  console.log("🎨 FIX#18-23 — view guards + loop-target shadow...");
  const V = Guards.viewGuards;

  // FIX#18 — theme bootstrap: halaman tanpa custom-variant/script harus dapat
  // keduanya + tombol toggle; halaman lengkap tidak boleh disentuh.
  const bare = `<html><head><title>X</title></head><body><header class="x"><h1 class="font-bold">App</h1></header></body></html>`;
  const t18 = V.ensureThemeBootstrap(bare);
  check(
    "FIX#18 suntik @custom-variant + script + tombol",
    t18.changed === true &&
      /@custom-variant dark/.test(t18.html) &&
      t18.html.includes("window.nexusToggleTheme = function") &&
      t18.html.includes('onclick="window.nexusToggleTheme()"'),
  );
  check(
    "FIX#18 idempoten (run kedua no-op)",
    V.ensureThemeBootstrap(t18.html).changed === false,
  );

  // FIX#19 — nav links + logo jadi tautan home.
  const noNav = `<html><head></head><body><header><div class="flex"><h1 class="font-bold text-2xl">URL SHORTENER APP</h1></div><span class="badge">SQLite Active</span></header></body></html>`;
  const n19 = V.ensureNavLinks(noNav, [
    { path: "/", label: "Home" },
    { path: "/dashboard", label: "Dashboard" },
  ]);
  check(
    'FIX#19 logo dibungkus <a href="/"> + menu navigasi disuntik',
    n19.changed === true &&
      /<a href="\/"[^>]*><h1 class="font-bold text-2xl">/.test(n19.html) &&
      /<nav[\s>]/.test(n19.html) &&
      n19.html.includes('href="/dashboard"'),
  );
  check(
    "FIX#19 idempoten (sudah ada nav -> tidak disentuh)",
    V.ensureNavLinks(n19.html, [{ path: "/", label: "Home" }]).changed ===
      false,
  );
  check(
    "FIX#19 header dengan >=2 tautan tidak ditumpuki menu",
    V.ensureNavLinks(
      `<header><a href="/">Home</a><a href="/x">X</a></header>`,
      [{ path: "/", label: "Home" }],
    ).changed === false,
  );

  // FIX#45 — nav yang disuntik HARUS dibungkus kontainer centering max-w-7xl
  // (bukan telanjang di tepi <header> -> "navbarnya di samping"). Header model
  // welcome: kontainer max-w-7xl sudah ditutup sebelum </header>, jadi nav
  // jatuh di luar kontainer kecuali guard membungkusnya sendiri.
  const hdr45 = `<header><div class="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between"><div><h1 class="font-extrabold">APP</h1></div></div></header>`;
  const n45 = V.ensureNavLinks(hdr45, [
    { path: "/", label: "Home" },
    { path: "/dashboard", label: "Dashboard" },
  ]);
  check(
    "FIX#45 nav disuntik dibungkus kontainer max-w-7xl mx-auto (sejajar header)",
    n45.changed === true &&
      /max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-3"><nav[\s>]/.test(n45.html),
  );
  check(
    "FIX#45 nav tetap DI DALAM <header> sebelum tag penutup",
    n45.html.indexOf("<nav") < n45.html.indexOf("</header>"),
  );
  check(
    "FIX#45 idempoten (pass-2 tidak menumpuk nav kedua)",
    V.ensureNavLinks(n45.html, [{ path: "/", label: "Home" }]).changed ===
      false,
  );

  // FIX#20 — dark variants pada blade komponen light-only.
  const light = `<div class="bg-white rounded shadow-md p-6"><h2 class="text-xl font-bold text-gray-700">Title</h2><tr class="bg-white hover:bg-gray-100"></tr></div>`;
  const d20 = V.ensureDarkVariants(light);
  check(
    "FIX#20 bg-white -> dark:bg-slate-800, text-gray-700 -> dark:text-slate-300",
    d20.includes("bg-white dark:bg-slate-800") &&
      d20.includes("text-gray-700 dark:text-slate-300") &&
      d20.includes("hover:bg-gray-100 dark:hover:bg-slate-700"),
  );
  check(
    "FIX#20 idempoten (run kedua tidak berubah)",
    V.ensureDarkVariants(d20) === d20,
  );
  check(
    "FIX#20 yang sudah punya dark:bg tidak ditumpuk",
    V.ensureDarkVariants(`<div class="bg-white dark:bg-slate-900"></div>`) ===
      `<div class="bg-white dark:bg-slate-900"></div>`,
  );

  // FIX#21 — @section SEO per halaman + title dinamis.
  // FIX#56 catatan: kantong @section HANYA untuk child-view (@extends).
  const s21 = V.ensurePageSeoSections(
    `@extends('layouts.app')\n<html><head><title>Nexus | URL SHORTENER APP</title></head><body></body></html>`,
    { title: "Home", siteName: "url-shortener-app" },
  );
  check(
    "FIX#21 suntik @section title/description/og + canonical",
    s21.changed === true &&
      s21.html.includes("@section('title', 'Home')") &&
      s21.html.includes("@section('meta_description'") &&
      s21.html.includes("@section('canonical', url()->current())"),
  );
  check(
    "FIX#21 <title> statis -> @yield dinamis",
    s21.html.includes("<title>@yield('title', 'Home')</title>"),
  );
  check(
    "FIX#21 idempoten (section sudah ada -> no-op)",
    V.ensurePageSeoSections(s21.html, { title: "Home" }).changed === false,
  );

  // FIX#52 — blok SEO diperkaya: description blueprint terpakai (bukan
  // template generik), keywords/robots/twitter terisi saat meta menyediakan.
  const s52 = V.ensurePageSeoSections(
    `@extends('layouts.app')\n<html><head><title>Shortener</title></head><body></body></html>`,
    {
      title: "Home",
      siteName: "url-shortener-app",
      description: "A Laravel TALL Stack application for shortening URLs.",
      keywords: "short url, click stat",
      image: "img/og-cover.webp",
    },
  );
  check(
    "FIX#52 description dari meta dipakai, bukan template generik",
    s52.changed === true &&
      s52.html.includes(
        "@section('meta_description', 'A Laravel TALL Stack application for shortening URLs.')",
      ) &&
      !s52.html.includes("Laravel Livewire Tailwind stack"),
  );
  check(
    "FIX#52 keywords + robots + twitter_* + og_image ter-supply ke kantong @yield layout",
    s52.html.includes("@section('meta_keywords', 'short url, click stat')") &&
      s52.html.includes("@section('robots', 'index, follow')") &&
      s52.html.includes("@section('twitter_title', 'Home')") &&
      s52.html.includes("@section('twitter_card', 'summary_large_image')") &&
      s52.html.includes("@section('og_image', asset('img/og-cover.webp'))"),
  );
  const s52min = V.ensurePageSeoSections(
    `@extends('layouts.app')\n<html><head><title>X</title></head><body></body></html>`,
    { title: "Home", siteName: "app" },
  );
  check(
    "FIX#52 meta minim -> tanpa meta_keywords/og_image, robots tetap eksplisit",
    !s52min.html.includes("@section('meta_keywords'") &&
      !s52min.html.includes("@section('og_image'") &&
      s52min.html.includes("@section('robots', 'index, follow')"),
  );
  check(
    "FIX#52 idempoten — pass kedua dengan meta sama tidak menyuntik ulang",
    V.ensurePageSeoSections(s52.html, {
      title: "Home",
      siteName: "url-shortener-app",
      description: "A Laravel TALL Stack application for shortening URLs.",
      keywords: "short url, click stat",
      image: "img/og-cover.webp",
    }).changed === false,
  );
  // FIX#52 upgrade path — blok generik hasil guard lama diganti description
  // blueprint; section buatan pengguna tidak pernah disentuh.
  const genericBlock =
    `@extends('layouts.app')\n<html><head><title>H</title></head>` +
    `@section('title', 'Home')\n` +
    `@section('meta_description', 'Home — url-shortener-app page. Laravel Livewire Tailwind stack.')\n` +
    `@section('og_title', 'Home')\n` +
    `@section('og_description', 'Home — url-shortener-app page. Laravel Livewire Tailwind stack.')\n` +
    `@section('og_type', 'website')\n` +
    `@section('canonical', url()->current())\n` +
    `@section('twitter_title', 'Home')\n` +
    `@section('robots', 'index, follow')\n<body></body></html>`;
  const s52up = V.ensurePageSeoSections(genericBlock, {
    title: "Home",
    siteName: "url-shortener-app",
    description: "A Laravel TALL Stack application for shortening URLs.",
  });
  check(
    "FIX#52 upgrade blok generik lama -> description blueprint",
    s52up.changed === true &&
      s52up.html.includes(
        "@section('meta_description', 'A Laravel TALL Stack application for shortening URLs.')",
      ) &&
      !s52up.html.includes("Laravel Livewire Tailwind stack"),
  );
  check(
    "FIX#52 upgrade idempoten — setelah di-upgrade tidak berubah lagi",
    V.ensurePageSeoSections(s52up.html, {
      title: "Home",
      description: "A Laravel TALL Stack application for shortening URLs.",
    }).changed === false,
  );

  // FIX#56 — halaman STANDALONE (tanpa @extends, punya <head> sendiri):
  // meta literal masuk ke <head>, blok @section guard lama dibuang.
  const s56 = V.ensurePageSeoSections(
    `<html><head><title>Shortener</title></head><body></body></html>`,
    {
      title: "Home",
      siteName: "url-shortener-app",
      description: "Simple URL shortener application using Laravel TALL Stack",
      keywords: "user, short url, click stat",
    },
  );
  check(
    "FIX#56 standalone -> meta description/keywords/robots/og/twitter literal di dalam head",
    s56.changed === true &&
      s56.html.includes(
        `<meta name="description" content="Simple URL shortener application using Laravel TALL Stack">`,
      ) &&
      s56.html.includes(
        `<meta name="keywords" content="user, short url, click stat">`,
      ) &&
      s56.html.includes(`<meta property="og:title" content="Home">`) &&
      s56.html.includes(`<meta name="twitter:card" content="summary">`) &&
      s56.html.includes(
        `<link rel="canonical" href="{{ url()->current() }}">`,
      ) &&
      s56.html.indexOf('<meta name="description"') <
        s56.html.indexOf("</head>"),
  );
  check(
    "FIX#56 standalone TIDAK menyuntik kantong @section (tidak ada yang consume)",
    !s56.html.includes("@section('meta_description'"),
  );
  check(
    "FIX#56 idempoten — pass kedua no-op",
    V.ensurePageSeoSections(s56.html, {
      title: "Home",
      siteName: "url-shortener-app",
      description: "Simple URL shortener application using Laravel TALL Stack",
      keywords: "user, short url, click stat",
    }).changed === false,
  );
  const legacyStandalone =
    `<html><head><title>H</title></head>\n` +
    `{{-- NEXUS page SEO (injected by page-seo-sections guard) --}}\n` +
    `@section('title', 'Home')\n` +
    `@section('meta_description', 'old generic text')\n` +
    `<body></body></html>`;
  const s56up = V.ensurePageSeoSections(legacyStandalone, {
    title: "Home",
    siteName: "app",
    description: "Fresh blueprint description",
  });
  check(
    "FIX#56 blok @section guard lama di standalone dibuang + meta literal masuk",
    s56up.changed === true &&
      !s56up.html.includes("@section('meta_description'") &&
      !s56up.html.includes(
        "{{-- NEXUS page SEO (injected by page-seo-sections guard) --}}",
      ) &&
      s56up.html.includes(
        `<meta name="description" content="Fresh blueprint description">`,
      ),
  );

  // FIX#53 — baris tujuan per kartu modul Livewire ("kegunaan tiap page
  // kurang jelas"): heading saja tanpa penjelasan fungsi.
  const card53 =
    `<div class="flex items-center gap-3"><span></span>` +
    `<h2 class="font-bold">SHORT URLS TABLE</h2></div>` +
    `<span>&lt;livewire:short-urls-table /&gt;</span>` +
    `<div class="p-6"><livewire:short-urls-table /></div>`;
  const p53 = V.ensureModulePurpose(card53);
  check(
    "FIX#53 subtitle tujuan disuntik di bawah heading kartu table",
    p53.changed === true &&
      /<h2[^>]*>SHORT URLS TABLE<\/h2><p class="[^"]*">Browse and manage every Short URL record/.test(
        p53.html,
      ) &&
      p53.html.includes("nexus:module-purpose"),
  );
  check(
    "FIX#53 idempoten — pass kedua tidak menumpuk subtitle",
    V.ensureModulePurpose(p53.html).changed === false,
  );
  const p53b = V.ensureModulePurpose(
    `<h2>Add</h2><span>&lt;livewire:click-stat-form /&gt;</span>`,
  );
  check(
    "FIX#53 bentuk form -> kalimat tujuan 'Add new ...'",
    p53b.html.includes("Add new Click Stat records"),
  );
  check(
    "FIX#53 halaman tanpa komponen livewire -> no-op",
    V.ensureModulePurpose(`<h2>Static</h2><p>text</p>`).changed === false,
  );

  // FIX#54 — @include ke view yang tidak ada = 500 satu aplikasi (regen #28:
  // `layouts.nav` halusinasi). Sinonim ditulis ulang; tak dikenal dibuang.
  const viewsIdx = [
    "layouts.app",
    "layouts.navigation",
    "livewire.short-url-table",
    "profile.partials.update-profile-information-form",
  ];
  const i54 = V.ensureIncludeTargets(
    `<div>@include('layouts.nav')\n@include('layouts.app', ['x' => 1])\n@include('layouts.hallucinated')</div>`,
    viewsIdx,
  );
  check(
    "FIX#54 layouts.nav -> layouts.navigation (sinonim) + include sahih utuh",
    i54.changed === true &&
      i54.html.includes("@include('layouts.navigation')") &&
      i54.html.includes("@include('layouts.app', ['x' => 1])"),
  );
  check(
    "FIX#54 target tak dikenal dibuang jadi komentar blade aman",
    i54.html.includes(
      "{{-- nexus:include-repair include('layouts.hallucinated'): view not found --}}",
    ) && !/@include\('layouts\.hallucinated'\)/.test(i54.html),
  );
  check(
    "FIX#54 idempoten — hasil repair tidak berubah lagi",
    V.ensureIncludeTargets(i54.html, viewsIdx).changed === false,
  );
  check(
    "FIX#54 tanpa indeks view (ctx.views kosong) -> no-op aman",
    V.ensureIncludeTargets(`@include('a.b')`, []).changed === false,
  );

  // FIX#54b — `{{ Auth::user()->name }}` tanpa @auth = 500 untuk guest
  // (navigation hasil regen #28). Semua pembacaan user dibuat null-safe.
  const n54b = V.ensureAuthUserNullSafe(
    `<div>{{ Auth::user()->name }}</div><p>{{ auth()->user()->email }}</p><span>{{ Auth::user()?->already }}</span><a href="{{ route('x', Auth::user()->id) }}">`,
  );
  check(
    "FIX#54b Auth::user()-> dan auth()->user()-> jadi ?-> (yang aman dibiarkan)",
    n54b.changed === true &&
      n54b.html.includes("Auth::user()?->name") &&
      n54b.html.includes("auth()->user()?->email") &&
      n54b.html.includes("Auth::user()?->already") &&
      n54b.html.includes("Auth::user()?->id") &&
      !/Auth::user\(\)->(?!\?)/.test(n54b.html),
  );
  check(
    "FIX#54b idempoten — pass kedua tidak menambah ? kedua",
    V.ensureAuthUserNullSafe(n54b.html).changed === false &&
      !/\?\?->/.test(n54b.html),
  );

  // FIX#54c — route('NAME') yang tidak terdaftar = 500 `Route [x] not defined`
  // (regen #28: profile.edit & token dipakai nav Breeze tapi route-nya hilang).
  const r54c = V.ensureRouteFallback(
    `<a href="{{ route('profile.edit') }}">Edit</a><a href="{{ route('token', ['x' => 1]) }}">T</a><a href="{{ route('login') }}">L</a>`,
  );
  check(
    "FIX#54c route() tanpa arg dibungkus Route::has fallback '#'",
    r54c.changed === true &&
      r54c.html.includes(
        "Route::has('profile.edit') ? route('profile.edit') : '#'",
      ) &&
      r54c.html.includes("Route::has('login') ? route('login') : '#'"),
  );
  check(
    "FIX#54c route() dengan arg tidak disentuh (param route bukan penyebab 500 sederhana)",
    r54c.html.includes("route('token', ['x' => 1])") &&
      !r54c.html.includes("Route::has('token'"),
  );
  check(
    "FIX#54c idempoten — pass kedua tidak double-wrap",
    V.ensureRouteFallback(r54c.html).changed === false &&
      (r54c.html.match(/Route::has\('/g) || []).length === 2,
  );
  check(
    "FIX#54c tanpa route() sama sekali -> no-op aman",
    V.ensureRouteFallback(`<div>halo</div>`).changed === false,
  );

  // FIX#22 — nullSafeViewReads tidak lagi menyentuh alias loop lokal.
  const L = Guards.livewireGuards;
  const loopView = `@forelse($shortUrls as $shortUrl)<td>{{ $shortUrl->short_code }}</td>@endforelse`;
  check(
    "FIX#22 alias loop ($shortUrl) tidak di-null-safe-kan",
    L.nullSafeViewReads(loopView, new Set(["shortUrl"])) === loopView,
  );
  check(
    "FIX#22 properti kelas tetap dapat null-safe (regresi tidak hilang)",
    L.nullSafeViewReads(`{{ $user->name }}`, new Set(["shortUrl"])).includes(
      "$user?->name",
    ),
  );
  check(
    "FIX#22 tanpa skipVars = perilaku lama (semua hop null-safe)",
    L.nullSafeViewReads(`{{ $shortUrl->short_code }}`).includes(
      "$shortUrl?->short_code",
    ),
  );

  // FIX#23 — properti kelas yang men-shadow alias loop di-rename.
  const cls = `<?php\nclass ShortUrlTable extends Component\n{\n    public ?ShortUrl $shortUrl = null;\n    public function mount()\n    {\n        $this->shortUrl = ShortUrl::findOrNew(null);\n    }\n    public function render()\n    {\n        return view('livewire.short-url-table', ['shortUrls' => ShortUrl::all()]);\n    }\n}`;
  const r23 = L.loopTargetShadowRename.run({
    classCode: cls,
    viewCode: `@forelse($shortUrls as $shortUrl)<td>x</td>@endforelse`,
  });
  check(
    "FIX#23 properti $shortUrl (alias loop) di-rename -> $currentShortUrl",
    r23.changed === true &&
      r23.ctx.classCode.includes("public ?ShortUrl $currentShortUrl = null;") &&
      r23.ctx.classCode.includes(
        "$this->currentShortUrl = ShortUrl::findOrNew",
      ) &&
      !r23.ctx.classCode.includes("$shortUrl"),
  );
  check(
    "FIX#23 idempoten (tidak ada lagi shadow)",
    L.loopTargetShadowRename.run({
      classCode: r23.ctx.classCode,
      viewCode: `@forelse($shortUrls as $shortUrl)<td>x</td>@endforelse`,
    }).changed === false,
  );
  check(
    "FIX#23 tanpa tabrakan nama -> no-op",
    L.loopTargetShadowRename.run({
      classCode: `class A { public $item = null; }`,
      viewCode: `@foreach($rows as $r)<td>x</td>@endforeach`,
    }).changed === false,
  );
  check(
    "FIX#23 guard terdaftar di pipeline rekonsiliasi",
    Guards.RECONCILE_LIVEWIRE.some(
      (g) => g.id === "livewire-loop-target-shadow-rename",
    ),
  );
  check(
    "FIX#18-21+26+34+49+50+53+54+54b+54c+58+59+AUDIT#64+65 enam belas guard view terdaftar di VIEW_PIPELINE",
    Guards.viewGuards.viewGuards.length === 16 &&
      Guards.viewGuards.viewGuards.map((g) => g.id).join(",") ===
        "html-comment-blade-safe,blade-layout-hygiene,livewire-placeholder-resolver,theme-bootstrap,nav-links,blade-dark-variants,page-seo-sections,bootstrap-classes,include-target-repair,auth-user-nullsafe,route-missing-fallback,create-form-first,dashboard-summary-cards,component-layout-include-strip,module-purpose-lines,crud-ui-polish",
  );

  // FIX#57 — aksi wire:click ber-argumen tanpa method di kelas -> sintetis.
  const cls57 = `<?php\nnamespace App\\Livewire;\nuse App\\Models\\ShortUrl;\nclass ShortUrlTable extends Component\n{\n    public function mount()\n    {\n    }\n\n    public function delete($id)\n    {\n    }\n}\n`;
  const view57 = `<a wire:click="redirect({{ $s->id }})">Redirect</a><a wire:click="delete({{ $s->id }})">Hapus</a>`;
  const w57 = L.ensureWiredActions(cls57, view57, {});
  check(
    "FIX#57 redirect ber-tabrakan base API -> redirectRow($id) + rewrite view (delete tidak diulang)",
    w57.notes.length === 1 &&
      /function\s+redirectRow\(\$id\)/.test(w57.classCode) &&
      !/function\s+redirect\(\$id\)/.test(w57.classCode) &&
      w57.viewCode.includes('wire:click="redirectRow(') &&
      !/function\s+delete\(\$id\)[\s\S]*function\s+delete\(\$id\)/.test(
        w57.classCode,
      ),
  );
  check(
    "FIX#57 idempoten — di atas hasil pass-1 (view sudah redirectRow) no-op",
    L.ensureWiredActions(w57.classCode, w57.viewCode, {}).notes.length === 0,
  );
  // FIX#57b — echo Blade tanpa kutip = SyntaxError JS Livewire (QA-F: tombol
  // mati sebelum request). Guard harus membungkus argumen {{ }} dengan kutip.
  check(
    "FIX#57b argumen {{ }} di wire:click di-quote (redirectRow('{{ $s->id }}'))",
    /redirectRow\('\{\{ \$s->id \}\}'\)/.test(w57.viewCode) &&
      !/redirectRow\(\{\{/.test(w57.viewCode),
  );
  const w57q = L.ensureWiredActions(
    cls57,
    `<a wire:click="show({{ $s->id }})">Lihat</a>`,
    {},
  );
  check(
    "FIX#57b quote juga aksi non-kolidensi + method show disintesis",
    /show\('\{\{ \$s->id \}\}'\)/.test(w57q.viewCode) &&
      /function\s+show\(\$id\)/.test(w57q.classCode) &&
      L.ensureWiredActions(w57q.classCode, w57q.viewCode, {}).notes.length ===
        0,
  );
  const w57b = L.ensureWiredActions(cls57, view57, {
    projectPath: path.join(
      __dirname,
      "..",
      "..",
      "tests",
      "sandboxes",
      "url-shortener-app",
    ),
  });
  check(
    "FIX#57 kolom URL dari blueprint.schema ikut dipakai (redirect()->to)",
    /redirect\(\)->to\(\$row->/.test(w57b.classCode) ||
      /redirect\(\)->back\(\)/.test(w57b.classCode),
  );
  check(
    "FIX#57 nol-arg base API tidak disintesis (tabrakan signature)",
    L.ensureWiredActions(
      cls57,
      `<button wire:click="redirect()">X</button>`,
      {},
    ).notes.length === 0,
  );

  // FIX#58 — kartu form create dipaling atas di halaman entry.
  const html58 = `<section>\n<div>\n    <!-- Livewire Component: short-url-table -->\n    <div>table <livewire:short-url-table /></div>\n    <!-- Livewire Component: short-url-form -->\n    <div>form <livewire:short-url-form /></div>\n    <!-- Livewire Component: short-url-detail -->\n    <div>detail <livewire:short-url-detail /></div>\n</div>\n</section>`;
  const cf58 = V.createFormFirst(html58, {});
  check(
    "FIX#58 kartu form dipindah PALING ATAS (stable: table lalu detail menyusul)",
    cf58.changed === true &&
      cf58.html.indexOf("Component: short-url-form") <
        cf58.html.indexOf("Component: short-url-table") &&
      cf58.html.indexOf("Component: short-url-table") <
        cf58.html.indexOf("Component: short-url-detail") &&
      cf58.html.includes("nexus:form-first"),
  );
  check(
    "FIX#58 idempoten — pass kedua no-op",
    V.createFormFirst(cf58.html, {}).changed === false,
  );
  const cf58b = V.createFormFirst(
    html58.replace("short-url-form", "short-url-stats"),
    {},
  );
  check("FIX#58 tanpa kartu form -> no-op", cf58b.changed === false);

  // FIX#59 — kartu ringkasan data di halaman dashboard.
  const d59 = V.dashboardSummaryCards(
    `<x-app-layout>\n    <div class="p-6 text-gray-900">{{ __("You're logged in!") }}</div>\n</x-app-layout>`,
    {
      models: [
        { name: "ShortUrl", columns: ["short_code", "original_url", "title"] },
      ],
    },
  );
  check(
    "FIX#59 section kartu disuntik + @php mandiri + marker",
    d59.changed === true &&
      d59.html.includes(V.DASH_MARKER) &&
      d59.html.includes("App\\Models\\ShortUrl") &&
      d59.html.includes("Data Ringkasan") &&
      // FIX#59b — `$var::class` pada string = TypeError fatal (QA-F dashboard
      // 500); key stats wajib pakai entri 'key' eksplisit.
      !d59.html.includes("::class]") &&
      d59.html.includes("$stats[$m['key']]") &&
      // FIX#59c — akses member array di dalam {{ }}/@php wajib bracket: `.total`
      // = konstanta tak terdefinisi (Undefined constant "total", QA-F round-2).
      !d59.html.includes("].total") &&
      !d59.html.includes("].rows") &&
      d59.html.includes("['total']") &&
      d59.html.includes("['rows']") &&
      d59.html.indexOf("nexus:dashboard-cards") <
        d59.html.indexOf("</x-app-layout>"),
  );
  check(
    "FIX#59 idempoten — pass kedua no-op",
    V.dashboardSummaryCards(d59.html, {
      models: [{ name: "ShortUrl", columns: ["short_code"] }],
    }).changed === false,
  );
  const d59w = V.dashboardSummaryCards(
    `<html><body><main>\n<h1>Home</h1>\n</main></body></html>`,
    {
      models: [{ name: "ShortUrl", columns: ["short_code"] }],
      relPath: "x/welcome.blade.php",
    },
  );
  check("FIX#59 halaman non-dashboard -> no-op", d59w.changed === false);
  const R59 = require("../../agent/core/guards/route");
  const web59 = `<?php\nRoute::get('/', function () {\n    return view('welcome');\n})->name('home');\n\nRoute::get('/dashboard', function () {\n    return view('welcome');\n})->name('dashboard');\n`;
  const h59 = R59.healDashboardRoute(web59, { views: ["dashboard"] });
  check(
    "FIX#59 /dashboard alias welcome -> view('dashboard') + idempoten",
    h59.changed === true &&
      h59.code.includes("return view('dashboard');") &&
      R59.healDashboardRoute(h59.code, { views: ["dashboard"] }).changed ===
        false,
  );
  check(
    "FIX#59 tanpa berkas dashboard -> route tidak diubah",
    R59.healDashboardRoute(web59, { views: [] }).changed === false,
  );
  check(
    "FIX#57+58+59 guard terdaftar di roster + manifest",
    Guards.RECONCILE_LIVEWIRE.some(
      (g) => g.id === "livewire-wired-action-methods",
    ) &&
      Guards.VIEW_PIPELINE.some((g) => g.id === "create-form-first") &&
      Guards.VIEW_PIPELINE.some((g) => g.id === "dashboard-summary-cards") &&
      JSON.parse(
        fs.readFileSync(
          path.join(
            __dirname,
            "..",
            "..",
            "agent",
            "core",
            "guards",
            "guard-manifest.json",
          ),
          "utf8",
        ),
      ).guards.some((g) => g.id === "route-dashboard-view-heal"),
  );
})();

// ── 3k. FIX #24-28 — route order, single Tailwind engine, wire:model, actions ─
(function fix24to28() {
  console.log(
    "🚀 FIX#24-28 — route order + theme engine + livewire actions...",
  );
  const V = Guards.viewGuards;
  const L = Guards.livewireGuards;
  const R = Guards.routeGuards;

  // FIX#24 — catch-all /{param} dipindah ke akhir agar tidak menelan named route.
  const web = `<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('/', fn() => view('welcome'));\nRoute::get('/{shortCode}', function () {\n    return view('welcome');\n})->name('shortCode');\nRoute::get('/login', function () {\n    return redirect('/');\n})->name('login');\n`;
  const r24 = R.moveCatchAllRoutesLast(web);
  check(
    "FIX#24 catch-all dipindah setelah /login",
    r24 !== web && r24.indexOf("/login") < r24.indexOf("/{shortCode}"),
  );
  check("FIX#24 idempoten", R.moveCatchAllRoutesLast(r24) === r24);
  check(
    "FIX#24 catch-all sudah akhir -> no-op",
    R.moveCatchAllRoutesLast(
      `<?php\nRoute::get('/', fn() => view('welcome'));\nRoute::get('/login', fn() => redirect('/'));\nRoute::get('/{code}', fn() => abort(404));\n`,
    ) ===
      `<?php\nRoute::get('/', fn() => view('welcome'));\nRoute::get('/login', fn() => redirect('/'));\nRoute::get('/{code}', fn() => abort(404));\n`,
  );

  // FIX#33 — satu mesin Tailwind = VITE: buang Play CDN saat @vite hadir.
  const dualPage =
    `<html><head><script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>` +
    `<style type="text/tailwindcss">@custom-variant dark (&:where(.dark, .dark *));</style>` +
    `<script>window.nexusToggleTheme = function(){}</script>` +
    `@vite(['resources/css/app.css'])` +
    `</head><body></body></html>`;
  const t33 = V.ensureThemeBootstrap(dualPage);
  check(
    "FIX#33 buang Play CDN ketika @vite ada (vite single-engine)",
    t33.changed === true &&
      t33.added.includes("single-tailwind-engine-vite") &&
      !/@tailwindcss\/browser/.test(t33.html) &&
      /@vite\s*\(/.test(t33.html),
  );
  check(
    "FIX#33 blok <style text/tailwindcss> di-strip (tak ada gaya yatim)",
    !/<style[^>]*text\/tailwindcss/.test(t33.html),
  );
  check(
    "FIX#33 theme-script bertahan (JS toggle tetap ada)",
    /nexusToggleTheme/.test(t33.html),
  );
  check(
    "FIX#33 idempoten (CDN sudah hilang -> tak strip engine baru)",
    !V.ensureThemeBootstrap(t33.html).added.includes(
      "single-tailwind-engine-vite",
    ),
  );
  check(
    "FIX#33 CDN-only (tanpa @vite) -> @custom-variant tetap disuntik, CDN utuh",
    (() => {
      const cdnOnly =
        `<html><head><script src="https://cdn/@tailwindcss/browser@4"></script>` +
        `<script>window.nexusToggleTheme=function(){}</script>` +
        `</head><body></body></html>`;
      const r = V.ensureThemeBootstrap(cdnOnly);
      return (
        /@custom-variant dark/.test(r.html) &&
        /@tailwindcss\/browser/.test(r.html) &&
        !r.added.includes("single-tailwind-engine-vite")
      );
    })(),
  );

  // FIX#26 — Bootstrap -> Tailwind + tabel responsif (overflow-x-auto).
  const bsView =
    `<div class="card p-4 shadow-lg"><label class="form-label">X</label>` +
    `<input class="form-input border border-gray-300 rounded-md">` +
    `<button class="btn btn-primary">Add</button>` +
    `<table class="w-full"><tr><td>a</td></tr></table></div>`;
  const b26 = V.ensureBootstrapClasses(bsView);
  check(
    "FIX#26 card/btn/form diterjemahkan, token penulis menang",
    !/\bcard\b/.test(b26) &&
      b26.includes("rounded-xl") &&
      b26.includes("bg-indigo-600") &&
      b26.includes("w-full") &&
      b26.includes("p-4") &&
      !b26.includes("p-5"),
  );
  check(
    "FIX#26 tabel dibungkus overflow-x-auto",
    b26.includes("overflow-x-auto"),
  );
  check("FIX#26 idempoten", V.ensureBootstrapClasses(b26) === b26);
  check(
    "FIX#26 guard bootstrap-classes terdaftar di VIEW_PIPELINE",
    Guards.VIEW_PIPELINE.some((g) => g.id === "bootstrap-classes"),
  );

  // FIX#46 — token badge Bootstrap -> pill Tailwind (kasus nyata short-urls-detail:
  // `badge badge-sm bg-green-500 text-white`). Warna penulis harus tetap menang.
  const badgeView = `<span class="badge badge-sm bg-green-500 text-white">{{ $s->clicks }}</span>`;
  const b46 = V.ensureBootstrapClasses(badgeView);
  check(
    "FIX#46 badge -> pill (inline-flex rounded-full) + warna penulis utuh",
    b46 !== badgeView &&
      /inline-flex items-center rounded-full/.test(b46) &&
      b46.includes("bg-green-500") &&
      b46.includes("text-white") &&
      !/\bbadge\b/.test(b46),
  );
  check(
    "FIX#46 idempoten (badge sudah diterjemahkan -> pass-2 sama)",
    V.ensureBootstrapClasses(b46) === b46,
  );

  // FIX#47 — kartu ber-grid >=2 kolom yang dikunci max-w-md dilebarkan ke
  // max-w-4xl; view TANPA grid multi-kolom tidak boleh tersentuh.
  const gridCard = `<div class="max-w-md"><div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"><button class="rounded-full">Visit</button></div></div>`;
  const g47 = V.ensureBootstrapClasses(gridCard);
  check(
    "FIX#47 max-w-md + grid-cols-3 -> max-w-4xl (tombol tak kolaps jadi lingkaran)",
    !/max-w-md/.test(g47) && /max-w-4xl/.test(g47) && /grid-cols-3/.test(g47),
  );
  check(
    "FIX#47 view TANPA grid multi-kolom -> max-w-md utuh (no-op, form aman)",
    V.ensureBootstrapClasses(
      `<div class="max-w-md"><input class="form-input"></div>`,
    ).includes("max-w-md"),
  );
  check(
    "FIX#47 idempoten (max-w-4xl bukan target penggantian)",
    V.ensureBootstrapClasses(g47) === g47,
  );

  // FIX#49 — placeholder Livewire (`<livewire:kebab-name ...>` /
  // `@livewire('component-name')`) crash 500 ComponentNotFoundException.
  // Guard ini ubah → button wire:click Tailwind (bila aksi ada) atau strip.
  const ph1 = V.resolvePlaceholderLivewire(
    `<livewire:kebab-name wire:click="deleteShortUrl({{ $s->id }})" />`,
  );
  check(
    "FIX#49 <livewire:kebab-name wire:click=...> → <button> dengan wire:click + pill class",
    ph1.changed === true &&
      /<button[^>]+wire:click="deleteShortUrl\(\{\{ \$s->id \}\}\)"/.test(
        ph1.html,
      ) &&
      /inline-flex items-center/.test(ph1.html) &&
      /bg-red-50/.test(ph1.html),
  );
  const ph1b = V.resolvePlaceholderLivewire(ph1.html);
  check(
    "FIX#49 idempoten (pass-2: tidak ada placeholder tersisa)",
    ph1b.changed === false,
  );
  const ph2 = V.resolvePlaceholderLivewire(`<livewire:component-name />`);
  check(
    "FIX#49 placeholder tanpa aksi → strip total (no orphan markup)",
    ph2.changed === true && !/kebab-name|component-name/.test(ph2.html),
  );
  const ph3 = V.resolvePlaceholderLivewire(
    `<div>@livewire('placeholder', { 'id': 1 })</div>`,
  );
  check(
    "FIX#49 @livewire('placeholder', ...) directive ikut di-strip",
    ph3.changed === true && !/placeholder/.test(ph3.html),
  );
  const ph4 = V.resolvePlaceholderLivewire(
    `<livewire:short-urls-form id="7" />`,
  );
  check(
    "FIX#49 komponen nyata (bukan placeholder) TIDAK tersentuh",
    ph4.changed === false && /short-urls-form/.test(ph4.html),
  );

  // FIX#50 — UI polish bundle pada view tabel: card rounded-xl+border, tbody
  // divide-y, tr hover, th padding+uppercase, thead border-b, action link
  // jadi pill, empty-state <th> → <td italic>.
  const rawTable =
    `<div class="shadow bg-white dark:bg-slate-800 rounded p-4">` +
    `<table>` +
    `<thead class="bg-gray-50 dark:bg-slate-900">` +
    `<tr class="text-left font-medium"><th scope="col">Code</th></tr>` +
    `</thead>` +
    `<tbody>` +
    `<tr class="border-b bg-white dark:bg-slate-800"><td class="px-4 py-3 flex items-center"><a href="#" class="text-blue-500 hover:text-blue-800 mr-2">View</a></td></tr>` +
    `</tbody>` +
    `</table>` +
    `</div>`;
  const pol = V.polishCrudUi(rawTable);
  check(
    "FIX#50 card container → rounded-xl + border + p-5",
    /rounded-xl/.test(pol.html) &&
      /border border-slate-200 dark:border-slate-700/.test(pol.html) &&
      /\bp-5\b/.test(pol.html),
  );
  check(
    "FIX#50 tbody divide-y disuntik",
    /<tbody[^>]+divide-y divide-slate-100/.test(pol.html),
  );
  check(
    "FIX#50 tr border-b → hover:bg-slate-50 + transition-colors",
    /<tr[^>]+hover:bg-slate-50[^>]+transition-colors/.test(pol.html),
  );
  check(
    "FIX#50 <th scope=col> bare → padding+uppercase+tracking",
    /<th scope="col" class="px-4 py-3[^>]*uppercase/.test(pol.html),
  );
  check(
    "FIX#50 thead tanpa border-b → dapat border bawah",
    /<thead[^>]+border-b/.test(pol.html),
  );
  check(
    "FIX#50 action text-link biru → pill button indigo",
    /bg-indigo-50/.test(pol.html) &&
      /inline-flex items-center/.test(pol.html) &&
      !/text-blue-500/.test(pol.html),
  );
  check(
    "FIX#50 idempoten (pass-2 no-op)",
    V.polishCrudUi(pol.html).changed === false,
  );
  check(
    "FIX#50 empty-state <th colspan class=text-center> → <td> italic",
    /<td colspan="\d+"[^>]+italic[^>]*>/.test(
      V.polishCrudUi(
        `<table><tbody><tr><th colspan="4" class="text-center">No items</th></tr></tbody></table>`,
      ).html,
    ),
  );
  check(
    "FIX#50 view TANPA tabel → no-op mutlak (form aman)",
    V.polishCrudUi(`<div class="max-w-md"><input class="form-input"></div>`)
      .changed === false,
  );
  check(
    "FIX#49+FIX#50 roster viewGuards memuat 2 guard baru",
    Array.isArray(V.viewGuards) &&
      V.viewGuards.some((g) => g.id === "livewire-placeholder-resolver") &&
      V.viewGuards.some((g) => g.id === "crud-ui-polish"),
  );

  // FIX#27 — wire:model "shortUrl" (tak ada) di-alias ke $shortCode.
  const formCls = `<?php\nclass ShortUrlForm extends Component\n{\n    public string $shortCode;\n    public string $originalUrl;\n    public array $clickStats = [];\n}`;
  const w27 = L.wireModelProps.run({
    classCode: formCls,
    viewCode: `<form wire:submit.prevent="submit"><input wire:model="shortUrl"><input wire:model="originalUrl"></form>`,
    knownModels: ["ShortUrl"],
  });
  check(
    'FIX#27 wire:model="shortUrl" -> "shortCode" (properti nyata)',
    w27.changed === true &&
      /wire:model="shortCode"/.test(w27.ctx.viewCode) &&
      /wire:model="originalUrl"/.test(w27.ctx.viewCode),
  );
  check(
    "FIX#27 idempoten (shortUrl sudah ter-deklarasikan via alias)",
    L.wireModelProps.run({
      classCode: w27.ctx.classCode,
      viewCode: w27.ctx.viewCode,
      knownModels: ["ShortUrl"],
    }).changed === false,
  );
  const w27b = L.wireModelProps.run({
    classCode: `<?php\nclass C extends Component\n{\n    public $name;\n}`,
    viewCode: `<input wire:model="totallyUnrelatedField">`,
    knownModels: [],
  });
  check(
    "FIX#27 tanpa kandidat relevan -> deklarasikan properti baru",
    w27b.changed === true &&
      /public \$totallyUnrelatedField = '';/.test(w27b.ctx.classCode),
  );

  // FIX#28a — stub kosong submitShortUrl didelegasi ke save() nyata.
  const formCls2 =
    `<?php\nclass ShortUrlForm extends Component\n{\n` +
    `    public function save()\n    {\n        // real logic\n        return redirect('/');\n    }\n` +
    `    public function submitShortUrl()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n}`;
  const a28 = L.stubActionAlias(formCls2);
  check(
    "FIX#28a stub submitShortUrl -> delegate \$this->save()",
    a28.aliased.some((s) => s.startsWith("submitShortUrl\u2192save")) &&
      /\$this->save\(\)/.test(a28.code),
  );
  // FIX#51 — delegasi harus STATEMENT nyata, bukan teks di dalam komentar
  // `// TODO` (bug lama: splice offset menimpa di dalam baris komentar).
  check(
    "FIX#51 delegasi keluar dari komentar TODO (stub jadi code efektif)",
    !/\/\/\s*TODO.*return\s+\$this->/.test(a28.code) &&
      /\n\s+return \$this->save\(\);/.test(a28.code),
  );
  // FIX#51 — target berpameter sekarang legal dan argumen diteruskan.
  const tblCls51 =
    `<?php\nclass ShortUrlsTable extends Component\n{\n` +
    `    public function show($id)\n    {\n        $this->selectedId = $id;\n    }\n` +
    `    public function delete($id)\n    {\n        $row = \App\Models\ShortUrl::find($id);\n        if ($row) $row->delete();\n    }\n` +
    `    public function render()\n    {\n        return view('livewire.short-urls-table');\n    }\n` +
    `    public function deleteShortUrl($id)\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n}`;
  const a51 = L.stubActionAlias(tblCls51);
  check(
    "FIX#51 stub berpameter -> delegate delete(\$id) dengan forward arg",
    a51.aliased.some(
      (s) => s.startsWith("deleteShortUrl\u2192delete") && s.includes("$id"),
    ) && /return \$this->delete\(\$id\);/.test(a51.code),
  );
  check(
    "FIX#51 render() tidak salah jadi target (view() call-site bukan method)",
    a51.aliased.length === 1 && !/\$this->view\(/.test(a51.code),
  );
  check(
    "FIX#51 idempoten — pass kedua tidak mengubah apa pun",
    L.stubActionAlias(a51.code).aliased.length === 0,
  );
  // FIX#51 signature sync — stub tanpa param mengadopsi signature target.
  // Fixture: residu bug splice lama (delegasi tertulis di dalam komentar
  // TODO, tanpa argumen) — dinormalisasi lalu ditulis ulang dengan arg.
  const legacyDeleg =
    `<?php\nclass T extends Component\n{\n` +
    `    public function delete($id)\n    {\n        $r = \App\Models\ShortUrl::find($id);\n        if ($r) $r->delete();\n    }\n` +
    `    public function render()\n    {\n        return view('livewire.t');\n    }\n` +
    `    public function deleteShortUrl()\n    {\n        // TODO: return $this->delete(); in the component view.\n    }\n}`;
  const a51b = L.stubActionAlias(legacyDeleg);
  check(
    "FIX#51 stub lama hasil bug splice dinormalisasi + signature sync ($id diadopsi)",
    a51b.aliased.some(
      (s) => s.startsWith("deleteShortUrl\u2192delete") && s.includes("$id"),
    ) &&
      /public function deleteShortUrl\(\$id\)[\s\S]*?return \$this->delete\(\$id\);/.test(
        a51b.code,
      ),
  );
  // FIX#51 — artefak lama TANPA marker sama sekali (body `return $this->delete();`
  // nol argumen = ArgumentCountError di PHP 8) tetap diperbaiki signature sync.
  const bareNoMarker = legacyDeleg.replace(
    "        // TODO: return $this->delete(); in the component view.\n",
    "        return $this->delete();\n",
  );
  const a51c = L.stubActionAlias(bareNoMarker);
  check(
    "FIX#51 bare delegation tanpa marker -> signature sync tetap jalan",
    a51c.aliased.some(
      (s) => s.startsWith("deleteShortUrl\u2192delete") && s.includes("$id"),
    ) &&
      /public function deleteShortUrl\(\$id\)[\s\S]*?return \$this->delete\(\$id\);/.test(
        a51c.code,
      ),
  );
  // FIX#51 — hand-written delegate zero-arg yang VALID tidak boleh disentuh.
  const handWritten =
    `<?php\nclass H extends Component\n{\n` +
    `    public function reset()\n    {\n        $this->x = '';\n    }\n` +
    `    public function cancel()\n    {\n        return $this->reset();\n    }\n}`;
  const a51d = L.stubActionAlias(handWritten);
  check(
    "FIX#51 hand-written delegate zero-arg valid -> tidak diubah (no-op)",
    a51d.aliased.length === 0 && a51d.code === handWritten,
  );
  check(
    "FIX#28a idempoten (marker sudah hilang)",
    L.stubActionAlias(a28.code).aliased.length === 0,
  );
  const a28none = L.stubActionAlias(
    `<?php\nclass Q extends Component\n{\n    public function render(){}\n    public function doStuff()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n}`,
  );
  check(
    "FIX#28a tanpa target sinonim -> tidak didelegasi",
    a28none.aliased.length === 0,
  );

  // FIX#28b — tombol Delete inert di-wire + delete($id) disintesis.
  const tblCls = `<?php\nclass ShortUrlTable extends Component\n{\n    public function render()\n    {\n        return view('livewire.short-url-table', ['shortUrls' => \App\Models\ShortUrl::all()]);\n    }\n}`;
  const tblView =
    `<div>@forelse($shortUrls as $shortUrl)<tr><td>` +
    `<button class="bg-blue-500">View</button>` +
    `<button class="bg-red-500">Delete</button>` +
    `</td></tr>@empty<x>@endforelse</div>`;
  const c28 = L.crudButtonWiring.run({
    classCode: tblCls,
    viewCode: tblView,
    knownModels: ["ShortUrl"],
  });
  check(
    "FIX#28b tombol Delete di-wire:click delete({{ \$shortUrl->id }})",
    c28.changed === true &&
      /wire:click="delete\(\{\{ \$shortUrl->id \}\}\)"/.test(c28.ctx.viewCode),
  );
  check(
    "FIX#28b delete(\$id) disintesis dengan find + null guard + redirect",
    /function delete\(\$id\)/.test(c28.ctx.classCode) &&
      /ShortUrl::find\(\$id\)/.test(c28.ctx.classCode) &&
      /redirect\(\)->back\(\)/.test(c28.ctx.classCode),
  );
  check(
    "FIX#28b tombol tanpa method cocok -> tidak di-wire (no phantom)",
    !/wire:click="view/.test(c28.ctx.viewCode),
  );
  check(
    "FIX#28b idempoten (sudah di-wire)",
    L.crudButtonWiring.run({
      classCode: c28.ctx.classCode,
      viewCode: c28.ctx.viewCode,
      knownModels: ["ShortUrl"],
    }).changed === false,
  );

  check(
    "FIX#27/28 guard terdaftar di pipeline rekonsiliasi",
    [
      "livewire-wire-model-props",
      "livewire-stub-action-alias",
      "livewire-crud-button-wiring",
    ].every((id) => Guards.RECONCILE_LIVEWIRE.some((g) => g.id === id)),
  );
})();

// ── 3l. FIX #29 — sintesis deterministik komponen + netralisasi embed phantom ─
(function fix29() {
  console.log("🧬 FIX#29 — archetype synthesis + phantom embed neutralize...");
  const L = Guards.livewireGuards;
  const cols = [
    { name: "short_code", baseType: "string" },
    { name: "original_url", baseType: "string" },
    { name: "clicks", baseType: "integer" },
    { name: "user_id", baseType: "foreignuuid" },
    { name: "password", baseType: "string" },
    { name: "created_at", baseType: "timestamp" },
  ];
  // pemetaan komponen → model
  check(
    "FIX#29 pickModel: shorts-table → ShortUrl",
    L.pickArchetypeModel("shorts-table", ["User", "ShortUrl", "ClickStat"]) ===
      "ShortUrl",
  );
  check(
    "FIX#29 pickModel: click-stats → ClickStat",
    L.pickArchetypeModel("click-stats", ["User", "ShortUrl", "ClickStat"]) ===
      "ClickStat",
  );
  check(
    "FIX#29 pickModel: tanpa cocok → models[0]",
    L.pickArchetypeModel("widget", ["ShortUrl"]) === "ShortUrl",
  );
  check(
    "FIX#29 pickModel: tanpa model → null",
    L.pickArchetypeModel("widget", []) === null,
  );
  // table archetype — View + Delete bekerja, responsif
  const t = L.synthesizeArchetypeComponent({
    className: "ShortsTable",
    kebabName: "shorts-table",
    modelName: "ShortUrl",
    columns: cols,
  });
  check(
    "FIX#29 table: delete($id) nyata + wire:click View/Delete + overflow-x-auto",
    t.archetype === "table" &&
      /public function delete\(\$id\)/.test(t.classCode) &&
      t.classCode.includes("ShortUrl::find($id)") &&
      t.bladeCode.includes(`wire:click="delete('{{ $row->id }}')"`) &&
      t.bladeCode.includes(`wire:click="show('{{ $row->id }}')"`) &&
      t.bladeCode.includes("overflow-x-auto"),
  );
  check(
    "FIX#29 table: kolom password/user_id/created_at tidak ditampilkan",
    !t.bladeCode.includes("password") &&
      !t.bladeCode.includes("$row->user_id") &&
      !t.bladeCode.includes("$row->created_at ??") &&
      t.bladeCode.includes("$row->short_code") &&
      t.bladeCode.includes("$row->original_url"),
  );
  check(
    "FIX#29 table: render supply $shortUrls + $selected (kontrak terpenuhi)",
    t.classCode.includes("'shortUrls' => ShortUrl::latest()") &&
      t.classCode.includes("'selected' =>"),
  );
  // form archetype — Save + New bekerja, wire:model ke prop terdeklaras
  const f = L.synthesizeArchetypeComponent({
    className: "ShortsForm",
    kebabName: "shorts-form",
    modelName: "ShortUrl",
    columns: cols,
  });
  check(
    "FIX#29 form: prop terdeklarasi + wire:model + wire:submit=save + create()",
    f.archetype === "form" &&
      f.classCode.includes("public $shortCode = '';") &&
      f.classCode.includes("public $originalUrl = '';") &&
      !f.classCode.includes("$password") &&
      !f.classCode.includes("$userId") &&
      f.classCode.includes("ShortUrl::create($data)") &&
      f.bladeCode.includes('wire:submit="save"') &&
      f.bladeCode.includes('wire:model="shortCode"') &&
      f.bladeCode.includes('wire:click="resetFields"'),
  );
  // detail archetype — read-only, null-safe
  const d = L.synthesizeArchetypeComponent({
    className: "ShortsDetail",
    kebabName: "shorts-detail",
    modelName: "ShortUrl",
    columns: cols,
  });
  check(
    "FIX#29 detail: render supply $shortUrl + view null-guarded",
    d.archetype === "detail" &&
      d.classCode.includes("'shortUrl' => ShortUrl::latest()->first()") &&
      d.bladeCode.includes("@if($shortUrl)"),
  );
  // tanpa model → placeholder TETAP punya class+view (tidak pernah phantom)
  const p = L.synthesizeArchetypeComponent({
    className: "Widget",
    kebabName: "widget",
    modelName: null,
    columns: [],
  });
  check(
    "FIX#29 tanpa model → placeholder class+view tetap terwujud",
    p.archetype === "placeholder" &&
      p.classCode.includes("class Widget extends Component") &&
      p.bladeCode.length > 0,
  );
  // netralisasi embed phantom
  const page = `<div><livewire:good-comp /><livewire:ghost-comp /></div> &lt;livewire:ghost-comp /&gt;`;
  const n1 = L.neutralizePhantomEmbeds(page, ["ghost-comp"]);
  check(
    "FIX#29 neutralize: hanya phantom diganti; valid + sampel ter-escape utuh",
    n1.includes("<livewire:good-comp />") &&
      !n1.includes("<livewire:ghost-comp />") &&
      n1.includes("&lt;livewire:ghost-comp /&gt;") &&
      n1.includes('phantom component "ghost-comp"'),
  );
  check(
    "FIX#29 neutralize idempoten (run kedua no-op)",
    L.neutralizePhantomEmbeds(n1, ["ghost-comp"]) === n1,
  );
  check(
    "FIX#29 neutralize tanpa missing list = no-op",
    L.neutralizePhantomEmbeds(page, []) === page,
  );
  // terdafar di manifest (sakler NEXUS_GUARD_<ID>)
  const manifest = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "agent",
        "core",
        "guards",
        "guard-manifest.json",
      ),
      "utf8",
    ),
  );
  check(
    "FIX#29 dua guard terdafar di manifest",
    manifest.guards.some((g) => g.id === "livewire-archetype-synth") &&
      manifest.guards.some((g) => g.id === "livewire-phantom-embed-neutralize"),
  );
})();

// ── 3b. FIX#30-32 — form gate + table row actions + route completeness + css ─
(function fix30to32() {
  console.log(
    "\ud83d\ude80 FIX#30-32 \u2014 form gate + table actions + route completeness + css dark...",
  );
  const L = Guards.livewireGuards;
  const R = Guards.routeGuards;
  const V = Guards.viewGuards;

  // FIX#30b \u2014 form archetype inert (list tanpa <form>/save) -> sintesis schema-locked.
  const inertClass =
    "<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\n\nclass ShortUrlForm extends Component\n{\n    public function render()\n    {\n        return view('livewire.short-url-form');\n    }\n}\n";
  const inertView =
    "<div>\n    <h2>Short URLs</h2>\n    <ul>\n        @foreach($shortUrls as $u)\n            <li>{{ $u->short_code }}</li>\n        @endforeach\n    </ul>\n</div>\n";
  check(
    "FIX#30b formIsInert deteksi list tanpa <form>/save",
    L.formIsInert(inertClass, inertView) === true,
  );
  const columnsMap = {
    ShortUrl: [
      { name: "original_url", baseType: "string", mods: [] },
      { name: "short_code", baseType: "string", mods: [] },
    ],
  };
  const fctx = {
    className: "ShortUrlForm",
    kebabName: "short-url-form",
    classCode: inertClass,
    viewCode: inertView,
    knownModels: ["ShortUrl"],
    columnsMap,
    projectPath: "",
  };
  const fr = L.formCompleteness.run(fctx);
  check("FIX#30b formCompleteness fired (inert -> synth)", fr.changed === true);
  check(
    'FIX#30b sintesis <form wire:submit="save">',
    /<form\b[^>]*wire:submit="save"/i.test(fr.ctx.viewCode),
  );
  check(
    "FIX#30b sintesis save() + prop publik",
    /function\s+save\s*\(/.test(fr.ctx.classCode) &&
      /^\s{4}public\s+\$\w+/m.test(fr.ctx.classCode),
  );
  check(
    "FIX#30b idempoten (run ke-2 no-op)",
    L.formCompleteness.run(fr.ctx).changed === false,
  );
  check(
    "FIX#30b kebab non-form -> no-op",
    L.formCompleteness.run({
      ...fctx,
      kebabName: "short-url-table",
    }).changed === false,
  );

  // FIX#30c \u2014 kartu @forelse tanpa tombol -> injeksi View/Delete + show()/delete().
  const tblClass =
    "<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\n\nclass ShortUrlTable extends Component\n{\n    public function render()\n    {\n        return view('livewire.short-url-table');\n    }\n}\n";
  const tblView =
    '<div>\n    @forelse($shortUrls as $url)\n        <div class="card">\n            <div class="body">\n                <span>{{ $url->short_code }}</span>\n            </div>\n        </div>\n    @empty\n        <div>No records.</div>\n    @endforelse\n</div>\n';
  const tctx = {
    className: "ShortUrlTable",
    kebabName: "short-url-table",
    classCode: tblClass,
    viewCode: tblView,
    knownModels: ["ShortUrl"],
  };
  const tr = L.tableRowActions.run(tctx);
  check("FIX#30c tableRowActions fired (tanpa tombol)", tr.changed === true);
  check(
    "FIX#30c View -> show() attribute tertutup rapi (regresi quoting)",
    /wire:click='show\("\{\{ \$url->id \}\}"\)'/.test(tr.ctx.viewCode),
  );
  check(
    "FIX#30c Delete -> delete() + wire:confirm",
    /wire:click='delete\("\{\{ \$url->id \}\}"\)'/.test(tr.ctx.viewCode) &&
      /wire:confirm/.test(tr.ctx.viewCode),
  );
  check(
    "FIX#30c sintesis delete() pakai Model::find($id)",
    /function\s+delete\s*\(\$id\)/.test(tr.ctx.classCode) &&
      /ShortUrl::find\(\$id\)/.test(tr.ctx.classCode),
  );
  check(
    "FIX#30c idempoten (run ke-2 no-op)",
    L.tableRowActions.run(tr.ctx).changed === false,
  );
  check(
    "FIX#30c skip arketipe form",
    L.ensureTableActions(tblClass, tblView, {
      kebabName: "short-url-form",
      knownModels: ["ShortUrl"],
    }).notes.length === 0,
  );

  // FIX#30c-redeclare regresi — kelas yang SUDAH punya show()/delete() tidak boleh
  // dapat duplikat (punca fatal "Cannot redeclare ShortUrlTable::delete()" yang
  // memaksa rollback seluruh reconcile table = keluhan user #4 hilang tombol View).
  const tblWithActions =
    "<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\n\nclass ShortUrlTable extends Component\n{\n    public $selectedId = null;\n\n    public function show($id)\n    {\n        $this->selectedId = $id;\n    }\n\n    public function delete($id)\n    {\n        $this->selectedId = null;\n    }\n\n    public function render()\n    {\n        return view('livewire.short-url-table');\n    }\n}\n";
  const redec = L.ensureTableActions(tblWithActions, tblView, {
    kebabName: "short-url-table",
    knownModels: ["ShortUrl"],
  });
  check(
    "FIX#30c redeclare: delete() TIDAK diduplikasi",
    (redec.classCode.match(/function\s+delete\s*\(/g) || []).length === 1,
  );
  check(
    "FIX#30c redeclare: show() TIDAK diduplikasi",
    (redec.classCode.match(/function\s+show\s*\(/g) || []).length === 1,
  );
  check(
    "FIX#30c redeclare: View button tetap disuntik ke view",
    /wire:click='show\(/.test(redec.viewCode),
  );
  check(
    "FIX#30c FQN benar \\App\\Models\\ShortUrl::find($id)",
    tr.ctx.classCode.includes("\\App\\Models\\ShortUrl::find($id)"),
  );

  // FIX#31 \u2014 route blueprint yang hilang di-web.php -> disuntik; catch-all paling akhir.
  const webMinimal =
    "<?php\n\nuse Illuminate\\Support\\Facades\\Route;\n\nRoute::get('/', function () {\n    return view('welcome');\n});\nRoute::get('/login', function () {\n    return view('welcome');\n})->name('login');\n";
  const bpRoutes = [
    "/dashboard",
    "/short-urls",
    "/short-urls/create",
    "/short-urls/{id}",
    "/{shortCode}",
  ];
  const rc = R.ensureBlueprintRoutes(webMinimal, bpRoutes, {
    components: [
      { kebab: "short-url-table", className: "ShortUrlTable" },
      { kebab: "short-url-form", className: "ShortUrlForm" },
    ],
    schema: { ShortUrl: { short_code: "string", original_url: "string" } },
    models: ["ShortUrl"],
  });
  check("FIX#31 tambah 5 route blueprint hilang", rc.added.length === 5);
  check(
    "FIX#31 /dashboard + /short-urls/create hadir",
    rc.code.includes("/dashboard") && rc.code.includes("/short-urls/create"),
  );
  check(
    "FIX#31 catch-all /{shortCode} di posisi TERAKHIR",
    rc.code.lastIndexOf("/{shortCode}") >
      rc.code.lastIndexOf("/short-urls/create"),
  );
  const rc2 = R.ensureBlueprintRoutes(rc.code, bpRoutes, {
    components: [{ kebab: "short-url-table", className: "ShortUrlTable" }],
    schema: {},
    models: ["ShortUrl"],
  });
  check(
    "FIX#31 idempoten (tak ada route baru)",
    rc2.added.length === 0 && rc2.code === rc.code,
  );

  // FIX#32 \u2014 Tailwind v4 class-based dark: suntik @custom-variant sekali.
  const bareCss = '@import "tailwindcss";\n';
  check(
    "FIX#32 ensureCssDarkVariant suntik @custom-variant",
    /@custom-variant dark/.test(V.ensureCssDarkVariant(bareCss)),
  );
  const cctx = { css: bareCss };
  const cr = V.cssDarkVariant.run(cctx);
  check(
    "FIX#32 cssDarkVariant fired",
    cr.changed === true && /@custom-variant dark/.test(cctx.css),
  );
  check(
    "FIX#32 idempoten (@custom-variant sudah ada)",
    V.cssDarkVariant.run({ css: cctx.css }).changed === false,
  );
  check(
    "FIX#32 no-op css tanpa @import tailwindcss",
    V.cssDarkVariant.run({ css: "body { color: red; }" }).changed === false,
  );

  // Manifest + roster RECONCILE_LIVEWIRE memuat guard baru.
  const man30 = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "agent",
        "core",
        "guards",
        "guard-manifest.json",
      ),
      "utf8",
    ),
  );
  for (const id of [
    "livewire-form-completeness",
    "livewire-table-row-actions",
    "css-dark-variant",
    "route-blueprint-completeness",
  ]) {
    check(
      "FIX#30-32 manifest punya " + id,
      man30.guards.some((g) => g.id === id),
    );
  }
  check(
    "FIX#30b/c masuk roster RECONCILE_LIVEWIRE",
    L.reconcileGuards.some((g) => g.id === "livewire-form-completeness") &&
      L.reconcileGuards.some((g) => g.id === "livewire-table-row-actions"),
  );
})();

// ── 3m. FIX #34 — Blade directive di dalam komentar HTML <!-- --> ─────────
(function fix34() {
  console.log("🚀 FIX#34 — html-comment blade-safe (bare @vite 500)...\n");
  const Vw = Guards.viewGuards;
  // 1. @vite di dalam <!-- --> di-escape -> @@vite (Blade render literal, tak compile)
  const s1 =
    "<head>\n<!-- dimuat lewat @vite di bawah -->\n@vite(['resources/css/app.css'])\n</head>";
  const r1 = Vw.ensureHtmlCommentBladeSafe(s1);
  check(
    "FIX#34 @vite dalam komentar HTML di-escape (@@vite)",
    r1.includes("@@vite di bawah") && /\n@vite\(\[/.test(r1),
  );
  // 2. directive ASLI di luar komentar tidak tersentuh
  check(
    "FIX#34 directive @vite[..] di luar komentar tetap utuh",
    /@vite\(\['resources\/css\/app\.css'\]\)/.test(r1),
  );
  // 3. idempoten (run ke-2 == ke-1; @@ tidak di-match lagi)
  check(
    "FIX#34 idempoten (run ke-2 no-op)",
    Vw.ensureHtmlCommentBladeSafe(r1) === r1,
  );
  // 4. tanpa komentar -> tak berubah
  const s4 = "@livewireStyles\n@vite(['a'])";
  check(
    "FIX#34 tanpa komentar -> untouched",
    Vw.ensureHtmlCommentBladeSafe(s4) === s4,
  );
  // 5. guard object fires + melapor
  const ctx5 = { html: s1 };
  const g5 = Vw.htmlCommentBladeSafe.run(ctx5);
  check(
    "FIX#34 guard.run fired + changed",
    g5.changed === true && ctx5.html.includes("@@vite"),
  );
  // 6. guard head-of-roster + terdafar di manifest
  check(
    "FIX#34 guard terdaftar VIEW_PIPELINE[0] + manifest",
    Guards.VIEW_PIPELINE[0].id === "html-comment-blade-safe" &&
      JSON.parse(
        require("fs").readFileSync(
          require("path").join(
            __dirname,
            "..",
            "..",
            "agent",
            "core",
            "guards",
            "guard-manifest.json",
          ),
          "utf8",
        ),
      ).guards.some((g) => g.id === "html-comment-blade-safe"),
  );
})();

// ── 3n. FIX #36 — phantom wire:modal gate (halaman beku) ─────────────────
(function fix36() {
  console.log("🚀 FIX#36 — livewire-modal-gate (wire:modal beku)...");
  const L36 = Guards.livewireGuards;
  const cls =
    "<?php\nnamespace App\\Livewire;\nuse Livewire\\Component;\nclass ShortUrlsTable extends Component\n{\n".replace(
      "ShortUrlsTable",
      "ShortUrlsTable",
    ) +
    "    public function mount() {}\n    public function render() { return view('x'); }\n" +
    "    public function showAddForm()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n" +
    "    public function showEditForm()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n" +
    "    public function closeModal()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n}\n";
  const view =
    "<div>\n" +
    '<div wire:modal="addForm" class="fixed inset-0 z-50"><div class="box"><button wire:click="addShortUrl">Add</button></div></div>\n' +
    '<div wire:modal="editForm" class="fixed inset-0 z-50"><div class="box"><button wire:click="updateShortUrl">Update</button></div></div>\n' +
    "</div>\n";
  const r = L36.ensureModalGate(cls, view);
  check(
    "FIX#36 wire:modal phantom dibuang dari view",
    !/wire:modal/.test(r.viewCode),
  );
  check(
    "FIX#36 overlay dibungkus @if($addForm) + @if($editForm)",
    /@if\(\$addForm\)[\s\S]*@endif[\s\S]*@if\(\$editForm\)/.test(r.viewCode),
  );
  check(
    "FIX#36 bool props dideklarasikan false",
    /public \$addForm = false;/.test(r.classCode) &&
      /public \$editForm = false;/.test(r.classCode),
  );
  check(
    "FIX#36 stub showAddForm diisi (bukan TODO lagi) + set true",
    /function\s+showAddForm[\s\S]*\$this->addForm = true;/.test(r.classCode) &&
      !/function\s+showAddForm[\s\S]{0,120}TODO/.test(r.classCode),
  );
  check(
    "FIX#36 stub closeModal diisi reset semua false",
    /function\s+closeModal[\s\S]*\$this->addForm = false;[\s\S]*\$this->editForm = false;/.test(
      r.classCode,
    ),
  );
  check(
    "FIX#36 idempoten (run ke-2 no-op)",
    L36.ensureModalGate(r.classCode, r.viewCode).notes.length === 0,
  );
  check(
    "FIX#36 guard masuk roster RECONCILE_LIVEWIRE + manifest",
    L36.reconcileGuards.some((g) => g.id === "livewire-modal-gate") &&
      JSON.parse(
        require("fs").readFileSync(
          require("path").join(
            __dirname,
            "..",
            "..",
            "agent",
            "core",
            "guards",
            "guard-manifest.json",
          ),
          "utf8",
        ),
      ).guards.some((g) => g.id === "livewire-modal-gate"),
  );
})();

// ── 4. phpGuards.facadeImports ──────────────────────────────────────────────
(function phpGuard() {
  console.log("🚀 phpGuards — facade imports...");
  const code = `<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\n\nclass X extends Component\n{\n    public function mount()\n    {\n        $id = Auth::id();\n    }\n}\n`;
  const clean = Guards.phpGuards.facadeImports.run({ code }, {});
  check(
    "detect+fix: Auth import injected",
    clean.changed === true &&
      clean.ctx.code.includes("use Illuminate\\Support\\Facades\\Auth;"),
  );
  const again = Guards.phpGuards.facadeImports.run(
    { code: clean.ctx.code },
    {},
  );
  check("idempoten: no double import", again.changed === false);
  const fqcn = Guards.phpGuards.facadeImports.run(
    {
      code: `<?php\nnamespace A;\n$x = \\Illuminate\\Support\\Facades\\Auth::id();\n`,
    },
    {},
  );
  check("detect: FQCN usage skipped", fqcn.changed === false);
})();

// ── 5. routeGuards ──────────────────────────────────────────────────────────
(function routeGuard() {
  console.log("🚀 routeGuards — Livewire full-page heal...");
  const R = Guards.routeGuards;
  const existing = [
    {
      className: "UrlShortener",
      kebab: "url-shortener",
      fullClass: "App\\Livewire\\UrlShortener",
    },
  ];
  const raw = `<?php\n\nRoute::view('/shorten', 'livewire.url-shortener');\n`;
  const healed = R.healLivewireRoutes.run(
    { code: raw, existingLivewire: existing },
    {},
  );
  check(
    "heal: Route::view string -> Route::get class invokable",
    healed.changed === true &&
      /Route::get\('\/shorten', \\App\\Livewire\\UrlShortener::class\)/.test(
        healed.ctx.code,
      ),
  );
  const again = R.healLivewireRoutes.run(
    { code: healed.ctx.code, existingLivewire: existing },
    {},
  );
  check("heal: idempoten", again.changed === false);
  // gate mendeteksi bentuk closure mentah dan Route::view(Class::class) legacy;
  // Route::get(...::class) hasil heal harus lolos gate.
  check(
    "gate: closure view(livewire.*) detected",
    R.hasRawLivewireViewRoutes(
      "Route::get('/p', function () { return view('livewire.x'); });",
    ) === true,
  );
  check(
    "gate: healed Route::get(class) passes",
    R.hasRawLivewireViewRoutes(healed.ctx.code) === false,
  );
  const legacy = `<?php\nRoute::view('/x', \\App\\Livewire\\UrlShortener::class);\n`;
  const legacyHealed = R.healLivewireRoutes.run(
    { code: legacy, existingLivewire: existing },
    {},
  );
  check(
    "heal: legacy Route::view(Class::class) -> Route::get",
    legacyHealed.changed === true &&
      /Route::get\('\/x'/.test(legacyHealed.ctx.code),
  );
  const phantoms = R.findPhantomControllers(
    `<?php\nRoute::get('/a', MissingController::class);\nRoute::get('/b', KnownController::class);\n`,
    ["App\\Http\\Controllers\\KnownController"],
  );
  check(
    "gate: phantom controllers listed (Known not flagged)",
    phantoms.length === 1 && phantoms[0] === "MissingController",
  );
  // findPhantomLivewireComponents — kasus url-shortener-app 2026-10-31:
  // blueprint 5 komponen, hanya 3 yang forged → route ke ShortUrlsDashboard
  // fatal "Invalid route action" saat boot (deadlock migrate+route:list+serve)
  const lwRoster = [
    { className: "ShortUrlsDetail" },
    { className: "ShortUrlsForm" },
    { className: "ShortUrlsTable" },
  ];
  const ghost = R.findPhantomLivewireComponents(
    `<?php\nRoute::get('/short-urls', \\App\\Livewire\\ShortUrlsDetail::class);\nRoute::get('/dashboard', \\App\\Livewire\\ShortUrlsDashboard::class);\nRoute::get('/clicks', \\App\\Livewire\\ShortUrlsClicks::class);\n`,
    lwRoster,
  );
  check(
    "gate: phantom livewire listed (roster-hit not flagged)",
    ghost.length === 2 &&
      ghost.includes("ShortUrlsDashboard") &&
      ghost.includes("ShortUrlsClicks"),
  );
  check(
    "gate: all-real livewire → empty",
    R.findPhantomLivewireComponents(
      `<?php\nRoute::get('/x', \\App\\Livewire\\ShortUrlsForm::class);\n`,
      lwRoster,
    ).length === 0,
  );
  check(
    "gate: base Component + string roster tolerated",
    R.findPhantomLivewireComponents(
      `<?php\nnew \\App\\Livewire\\Component;\nRoute::get('/y', \\App\\Livewire\\ShortUrlsTable::class);\n`,
      ["ShortUrlsTable"],
    ).length === 0,
  );
  // auth-sanctum fallback — pilot url-shortener-app 2026-10-31: API 500
  // "Auth guard [sanctum] is not defined" (sanctum bukan dependency template)
  check(
    "sanctum: downgraded when package absent (rootPath scratch = no vendor)",
    R.downgradeSanctumMiddleware(
      `<?php\nRoute::middleware('auth:sanctum')->group(function () {});\n`,
      path.join(__dirname, "..", "..", "scratch"),
    ).includes("'auth'"),
  );
  check(
    "sanctum: double-quote form also healed",
    !R.downgradeSanctumMiddleware(
      `Route::middleware("auth:sanctum");`,
      path.join(__dirname, "..", "..", "scratch"),
    ).includes("sanctum"),
  );

  // FIX 11 — Livewire v2 legacy namespace -> v4 (pilot url-shortener-app 2026-11-01)
  const nsIn =
    `<?php\nuse App\\Http\\Livewire\\ShortUrlsTable;\n` +
    `Route::get('/dashboard', ShortUrlsTable::class)->name('dashboard');\n` +
    `Route::get('/y', \\App\\Http\\Livewire\\ShortUrlsForm::class);\n`;
  const nsOut = R.fixLivewireNamespace(nsIn);
  check(
    "namespace: App\\Http\\Livewire -> App\\Livewire (use + inline)",
    nsOut.includes("use App\\Livewire\\ShortUrlsTable;") &&
      nsOut.includes("\\App\\Livewire\\ShortUrlsForm::class") &&
      !nsOut.includes("App\\Http\\Livewire"),
  );
  check(
    "namespace: idempoten (second pass unchanged)",
    R.fixLivewireNamespace(nsOut) === nsOut,
  );
  check(
    "namespace: unrelated code untouched",
    R.fixLivewireNamespace(`<?php\nRoute::get('/', function () {});\n`) ===
      `<?php\nRoute::get('/', function () {});\n`,
  );
})();

// ── 6. schemaGuards ─────────────────────────────────────────────────────────
(function schemaGuards() {
  console.log("🚀 schemaGuards — schema-lock detect/fix/idempoten...");
  const SG = Guards.schemaGuards;
  const G = SG.guards;

  // seeder sanitize
  const seeder = SG.sanitizeSeeder(
    `<?php\n$faker = Faker\\Factory::create();\n'title' => $faker->realistic(10),\n`,
  );
  check(
    "seeder: faker normalized to fake()->",
    seeder.includes("fake()->sentence(3)") && !seeder.includes("$faker"),
  );
  check("seeder: idempoten", SG.sanitizeSeeder(seeder) === seeder);

  // migration sanitize
  const mig = `<?php\nSchema::create('posts', function (Blueprint $table) {\n    $table->id();\n    $table->nullable();\n    $table->string('title');\n    $table->timestamps();\n});\n`;
  const sanitized = G.migrationSanitize.run({ code: mig }, {});
  check(
    "migration: bare modifier stripped",
    sanitized.changed === true &&
      !sanitized.ctx.code.includes("$table->nullable();") &&
      sanitized.ctx.code.includes("$table->timestamps();"),
  );
  check(
    "migration: idempoten",
    G.migrationSanitize.run({ code: sanitized.ctx.code }, {}).changed === false,
  );

  // dedupe
  const dup = `<?php\nSchema::create('posts', function (Blueprint $table) {\n    $table->id();\n    $table->string('title');\n    $table->string('title');\n    $table->timestamps();\n    $table->timestamp('created_at');\n});\n`;
  const dd = G.migrationDedupe.run({ code: dup }, {});
  check(
    "dedupe: duplicate+colliding columns collapsed",
    dd.changed === true &&
      (dd.ctx.code.match(/'title'/g) || []).length === 1 &&
      !dd.ctx.code.includes("timestamp('created_at')"),
  );

  // ensure missing columns
  const schema = { title: "string", price: "decimal:2" };
  const base = `<?php\nSchema::create('products', function (Blueprint $table) {\n    $table->id();\n    $table->string('title');\n    $table->timestamps();\n});\n`;
  const ec = SG.ensureMigrationColumns("products", schema, base);
  check(
    "columns-ensure: missing price injected with modifiers",
    ec.injected.join() === "price" && /decimal\('price', 10, 2\)/.test(ec.code),
  );
  check(
    "columns-ensure: idempoten",
    SG.ensureMigrationColumns("products", schema, ec.code).injected.length ===
      0,
  );

  // model fillable lock
  const modelCode = `<?php\nnamespace App\\Models;\nclass Product extends Model\n{\n    protected $fillable = ['title'];\n}\n`;
  const locked = SG.ensureModelFillable("Product", schema, [], modelCode);
  check(
    "fillable: locked to full schema",
    locked.includes("'price'") && locked.includes("'title'"),
  );
  check(
    "fillable: idempoten",
    SG.ensureModelFillable("Product", schema, [], locked) === locked,
  );

  // user relations + fillable
  const blueprint = {
    schema: { ShortUrl: { user_id: "foreignId", code: "string:unique" } },
  };
  const userModel = `<?php\nnamespace App;\nclass User extends Authenticatable\n{\n    protected $fillable = ['name'];\n}\n`;
  const rel = SG.ensureUserRelations(userModel, blueprint);
  check(
    "user-relations: hasMany injected",
    rel.added.length === 1 && /function shortUrls\(\)/.test(rel.code),
  );
  check(
    "user-relations: idempoten",
    SG.ensureUserRelations(rel.code, blueprint).added.length === 0,
  );
  const uf = SG.ensureUserFillable(userModel, ["theme"]);
  check(
    "user-fillable: additive merge",
    uf.includes("'name'") && uf.includes("'theme'"),
  );
  check(
    "user-fillable: idempoten",
    SG.ensureUserFillable(uf, ["theme"]) === uf,
  );
  const attr = `<?php\nclass User\n{\n    #[Fillable(['name'])]\n}\n`;
  check(
    "user-fillable: Laravel 12 #[Fillable] attr supported",
    SG.ensureUserFillable(attr, ["theme"]).includes(
      "#[Fillable(['name', 'theme'])]",
    ),
  );

  // uuid seed keys — pilot url-shortener-app 2026-10-31: DB::table()->insert
  // bypasses HasUuids → "NOT NULL constraint failed: short_urls.id"
  const migs = [
    `<?php Schema::create('short_urls', function (Blueprint $t) { $t->uuid('id')->primary(); });`,
    `<?php Schema::create('posts', function (Blueprint $table) { $table->id(); });`,
    `<?php Schema::create('tokens', function (Blueprint $t) { $t->ulid('id')->primary(); });`,
  ];
  const ut = SG.uuidSeedKeyTables(migs);
  check(
    "uuid-keys: detection (uuid+ulid primary, any var name; auto-inc excluded)",
    ut.length === 2 && ut.includes("short_urls") && ut.includes("tokens"),
  );
  const loopSeed = `<?php\n$rows = [];\nfor ($i = 1; $i <= 8; $i++) {\n    $rows[] = [\n        'short_code' => 'x',\n        'created_at' => now(),\n    ];\n}\nDB::table('short_urls')->insert($rows);\n`;
  const healedLoop = SG.injectUuidSeedKeys(loopSeed, ["short_urls"]);
  check(
    "uuid-keys: loop rows get explicit id",
    healedLoop !== loopSeed &&
      healedLoop.includes(
        "'id' => (string) \\Illuminate\\Support\\Str::uuid(),",
      ),
  );
  check(
    "uuid-keys: idempoten",
    SG.injectUuidSeedKeys(healedLoop, ["short_urls"]) === healedLoop,
  );
  check(
    "uuid-keys: non-uuid table untouched",
    SG.injectUuidSeedKeys(loopSeed.replace(/short_urls/g, "posts"), [
      "short_urls",
    ]) === loopSeed.replace(/short_urls/g, "posts"),
  );
  const batchSeed = `<?php\nDB::table('short_urls')->insert([\n    ['short_code' => 'a'],\n    ['short_code' => 'b'],\n]);\n`;
  const healedBatch = SG.injectUuidSeedKeys(batchSeed, ["short_urls"]);
  check(
    "uuid-keys: batch literal wrapped with array_map",
    healedBatch.includes("array_map") &&
      SG.injectUuidSeedKeys(healedBatch, ["short_urls"]) === healedBatch,
  );
  const withIdSeed = `<?php\nDB::table('short_urls')->insert([\n    ['id' => 'fixed', 'short_code' => 'a'],\n]);\n`;
  check(
    "uuid-keys: existing id never overwritten",
    SG.injectUuidSeedKeys(withIdSeed, ["short_urls"]) === withIdSeed,
  );
  check(
    "uuid-keys: guard terdaftar di schemaGuards.guards",
    SG.guards.seederUuidKeys &&
      SG.guards.seederUuidKeys.id === "seeder-uuid-keys",
  );
})();

// ── 7. guards/utils ─────────────────────────────────────────────────────────
(function utilsCheck() {
  console.log("🚀 guards/utils — pure helpers...");
  const U = Guards.utils;
  check(
    "camelPlural",
    U.camelPlural("ShortUrl") === "shortUrls" &&
      U.camelPlural("Category") === "categories",
  );
  check(
    "toSnakePlural",
    U.toSnakePlural("UrlShortener") === "url_shorteners" &&
      U.toSnakePlural("ExpenseItem") === "expense_items",
  );
  check(
    "fkToModel",
    U.fkToModel("short_url_id") === "ShortUrl" &&
      U.fkToModel("user_id") === "User",
  );
  const parsed = U.parseSchemaColumns({
    title: "string",
    user_id: "foreignId:nullable",
    posts: "HasMany:Post",
  });
  check(
    "parseSchemaColumns: columns vs relationships split",
    parsed.columns.length === 2 &&
      parsed.relationships.length === 1 &&
      parsed.relationships[0].target === "Post",
  );
  const fkLine = U.columnMigrationCall({
    name: "category_id",
    baseType: "foreignuuid",
    mods: [],
  });
  check(
    "columnMigrationCall: sibling FK uses foreignUuid",
    fkLine.includes("foreignUuid('category_id')->constrained()"),
  );
  // baseType selalu lowercase hasil parseSchemaColumns — itulah input produksi
  const userIdLine = U.columnMigrationCall({
    name: "user_id",
    baseType: "foreignid",
    mods: [],
  });
  check(
    "columnMigrationCall: user_id keeps bigint nullable",
    userIdLine.includes("foreignId('user_id')->nullable()"),
  );
})();

// ── 7b. FIX #35 — strip public/hot stale (single-engine Vite serve manifest) ──
(function fix35() {
  console.log("🚀 FIX#35 — _stripStaleViteHotFile (dev-server leftover)...");
  const ExecutionPhase = require("../../agent/core/phases/ExecutionPhase.js");
  const strip = ExecutionPhase.prototype._stripStaleViteHotFile;
  check(
    "FIX#35 method tersedia di ExecutionPhase.prototype",
    typeof strip === "function",
  );
  const fsx = require("fs");
  const pathx = require("path");
  const os = require("os");
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), "nexus-f35-"));
  fsx.mkdirSync(pathx.join(dir, "public", "build"), { recursive: true });
  const fake = { log() {}, _stripStaleViteHotFile: strip };
  const bind =
    (p) =>
    (...a) =>
      strip.apply(fake, [p, ...a]);

  // 1. hot TANPA manifest -> no-op (alur dev intentional tak tersentuh)
  fsx.writeFileSync(pathx.join(dir, "public", "hot"), "http://127.0.0.1:5173");
  return (async () => {
    check("FIX#35 hot tanpa manifest -> no-op", (await bind(dir)()) === false);
    // 2. hot + manifest -> hot dibuang, returns true
    fsx.writeFileSync(
      pathx.join(dir, "public", "build", "manifest.json"),
      "{}",
    );
    check(
      "FIX#35 hot + manifest -> strip (true)",
      (await bind(dir)()) === true,
    );
    check(
      "FIX#35 hot benar-benar terhapus di disk",
      !fsx.existsSync(pathx.join(dir, "public", "hot")),
    );
    // 3. idempoten: tanpa hot -> false
    check(
      "FIX#35 tanpa hot -> no-op (idempoten)",
      (await bind(dir)()) === false,
    );
    fsx.rmSync(dir, { recursive: true, force: true });
  })();
})();

// ── FIX#38 — hardenTableLayout via guard bootstrap-classes ───────────────
(function fix38() {
  console.log(
    "🚀 FIX#38 — hardenTableLayout (tabel data LLM kotak kubangan)...",
  );
  const bc = (Guards.VIEW_PIPELINE || []).find(
    (g) => g.id === "bootstrap-classes",
  );
  check("FIX#38 guard bootstrap-classes tersedia", !!bc);
  if (!bc) return;

  // fixture mencerminkan link-analytics-table nyata (regen#19 serve):
  // kartu max-w-md, table-fixed, wrapper sm:overflow-x-hidden.
  const src = [
    '<div class="max-w-md mx-auto bg-white shadow-lg rounded-lg overflow-hidden p-4">',
    '  <h3 class="text-lg font-bold">Link Analytics Table</h3>',
    '  <div class="overflow-x-auto sm:overflow-x-hidden">',
    '    <table class="w-full table-fixed">',
    '      <thead><tr><th class="px-4 py-2 text-left">Short Code</th><th class="px-4 py-2 text-left">Original URL</th></tr></thead>',
    '      <tbody><tr><td class="px-4 py-2 text-left">abc</td><td class="px-4 py-2 text-left">https://example.com/very/long/path</td></tr></tbody>',
    "    </table>",
    "  </div>",
    "</div>",
  ].join("\n");

  const r1 = bc.run({ viewCode: src });
  const out = r1.ctx.viewCode;
  check("FIX#38 guard menandai changed", r1.changed === true);
  check(
    "FIX#38 max-w-md -> max-w-full (kartu melebar)",
    !/max-w-md/.test(out) && /max-w-full/.test(out),
  );
  check(
    "FIX#38 table-fixed -> table-auto min-w-full (kolom ikut isi + lantai scroll)",
    !/table-fixed/.test(out) &&
      /table-auto/.test(out) &&
      /min-w-full/.test(out),
  );
  check(
    "FIX#38 sm:overflow-x-hidden dibuang (jangan pernah clip)",
    !/overflow-x-hidden/.test(out),
  );
  check(
    "FIX#38 overflow-x-auto dipertahankan (scroll tetap ada)",
    /overflow-x-auto/.test(out),
  );

  // idempoten: pass ke-2 no-op mutlak
  const r2 = bc.run({ viewCode: out });
  check("FIX#38 idempoten (pass2 changed=false)", r2.changed === false);

  // no-op: view tanpa <table> tak boleh tersentuh hardenTableLayout
  const noTable = '<div class="max-w-md p-4"><p class="text-sm">hi</p></div>';
  const r3 = bc.run({ viewCode: noTable });
  check(
    "FIX#38 view tanpa tabel -> max-w-md utuh (no-op)",
    /max-w-md/.test(r3.ctx.viewCode) && r3.changed === false,
  );
})();

// ── AUDIT#60-64 — guard temuan audit eksternal (redirect engine, eager-load
//     hantu, higienitas form, unique API, navbar ganda) ──────────────────────
(function audit60to64() {
  console.log("\ud83d\udee1️ AUDIT#60-64 — external-audit guards...");
  const R = Guards.routeGuards;
  const L = Guards.livewireGuards;
  const V = Guards.viewGuards;
  const CO = Guards.consolidationGuards;
  const f60schema = {
    ShortUrl: {
      short_code: "string:unique",
      original_url: "text",
      clicks: "integer",
    },
  };

  // AUDIT#60 — catch-all /{shortCode} yang cuma return view('welcome')
  //   -> redirect engine nyata (cari baris, increment klik, redirect()->away).
  const f60 =
    "<?php\nRoute::get('/{shortCode}', function () {\n    return view('welcome');\n})->middleware(['auth'])->name('short-url');\n";
  const h60 = R.healCatchAllRedirect(f60, { schema: f60schema });
  check(
    "AUDIT#60 catch-all welcome -> redirect engine + increment",
    h60.changed === true &&
      /->increment\('clicks'\)/.test(h60.code) &&
      /redirect\(\)->away/.test(h60.code) &&
      /abort\(404\)/.test(h60.code) &&
      h60.note === "ShortUrl:short_code->original_url +clicks",
  );
  check(
    "AUDIT#60 idempoten (pass-2 no-op)",
    R.healCatchAllRedirect(h60.code, { schema: f60schema }).changed === false,
  );
  check(
    "AUDIT#60 tanpa schema -> no-op",
    R.healCatchAllRedirect(f60, {}).changed === false,
  );

  // Guard yang butuh file model nyata di disk dipakai lewat sandbox contoh
  // (fixtures sintetis akan short-circuit karena model tidak ada).
  const SB = path.join(
    __dirname,
    "..",
    "..",
    "tests",
    "sandboxes",
    "url-shortener-app",
  );
  const readSB = (...p) => fs.readFileSync(path.join(SB, ...p), "utf8");

  // AUDIT#61 — with('relasi-hantu') seluruhnya dibuang -> Model::query()
  //   (regresi: ::with dihapus total meninggalkan `Model` telanjang ->
  //   "Undefined constant" 500; query() merantai ->where dgn benar). Fixture
  //   INLINE agar kebal terhadap drift berkas sandbox yang sudah di-apply.
  const det61 =
    "<?php\nnamespace App\\Livewire;\nuse App\\Models\\ShortUrl;\nclass C extends Component\n{\n    public function mount($shortCode = null)\n    {\n        $this->currentShortUrl = ShortUrl::with('clicks', 'redirectRule')\n            ->where('short_code', $shortCode)\n            ->first();\n    }\n}\n";
  const g61 = L.stripGhostEagerLoads(det61, { projectPath: SB });
  check(
    "AUDIT#61 ghost ::with -> ShortUrl::query() + chain where utuh",
    g61.notes.length === 1 &&
      /ShortUrl::query\(\)/.test(g61.classCode) &&
      !/ShortUrl::with\(/.test(g61.classCode) &&
      /->where\('short_code', \$shortCode\)/.test(g61.classCode),
  );
  check(
    "AUDIT#61 idempoten (pass-2 no-op)",
    L.stripGhostEagerLoads(g61.classCode, { projectPath: SB }).notes.length ===
      0,
  );

  // AUDIT#62 — kolom non-input (counter/trafik) dibuang + autoslug memakai
  //   $this->prop (bukan variabel hantu $shortCode).
  const formCls =
    "<?php\nnamespace App\\Livewire;\nuse App\\Models\\ShortUrl;\nclass ShortUrlForm extends Component\n{\n    public $shortCode = '';\n    public $originalUrl = '';\n    public function save()\n    {\n        $data = [];\n        foreach ([\n            'short_code' => $this->shortCode,\n            'original_url' => $this->originalUrl,\n            'clicks' => 0,\n        ] as $column => $value) {\n            if ($value !== null && $value !== '') { $data[$column] = $value; }\n        }\n        if ($data !== []) { ShortUrl::create($data); }\n    }\n}\n";
  const ctx62 = {
    classCode: formCls,
    viewCode: '<form wire:submit="save"></form>',
    projectPath: SB,
    knownModels: ["ShortUrl", "User", "ClickStat", "RedirectRule"],
  };
  const g62 = L.formHygieneGuard.run(ctx62, {});
  check(
    "AUDIT#62 form hygiene: drop 'clicks' + autoslug $this->shortCode",
    g62.changed === true &&
      !/'clicks'/.test(g62.ctx.classCode) &&
      /\$this->shortCode = .*Str::random/.test(g62.ctx.classCode) &&
      !/[^-\>\w]\$shortCode = .*Str::random/.test(g62.ctx.classCode),
  );
  check(
    "AUDIT#62 idempoten (pass-2 no-op)",
    L.formHygieneGuard.run(
      {
        classCode: g62.ctx.classCode,
        viewCode: g62.ctx.viewCode,
        projectPath: SB,
        knownModels: ctx62.knownModels,
      },
      {},
    ).changed === false,
  );

  // AUDIT#63 — 'unique' tanpa tabel -> 'unique:<table>,<col>'; binding param dinormalkan.
  const f63 =
    "<?php\nclass ShortUrlController extends Controller\n{\n    public function store(Request $r)\n    {\n        $v = $r->validate(['short_code' => 'unique', 'original_url' => 'required']);\n    }\n    public function show(ShortUrl $shorturl)\n    {\n        return $shorturl;\n    }\n}\n";
  const h63 = CO.healApiController(f63, "ShortUrl", "short_urls");
  check(
    "AUDIT#63 unique sadar-tabel + binding $shorturl->$short_url",
    h63.changed === true &&
      h63.code.includes("'short_code' => 'unique:short_urls,short_code'") &&
      /ShortUrl \$short_url/.test(h63.code) &&
      /return \$short_url;/.test(h63.code) &&
      !/\$shorturl/.test(h63.code),
  );
  check(
    "AUDIT#63 idempoten (pass-2 no-op)",
    CO.healApiController(h63.code, "ShortUrl", "short_urls").changed === false,
  );

  // AUDIT#64 — @include('layouts.*') di komponen livewire dibuang (navbar ganda).
  const f64 =
    "<div>\n    @include('layouts.navigation')\n    <x-header />\n</div>\n";
  const s64 = V.stripComponentLayoutIncludes(f64, {
    relPath: "resources/views/livewire/short-url-table.blade.php",
  });
  check(
    "AUDIT#64 include layout dibuang dr komponen + x-component utuh",
    s64.changed === true &&
      !/@include\(\s*['\"]layouts\./.test(s64.html) &&
      /<x-header \/>/.test(s64.html),
  );
  check(
    "AUDIT#64 idempoten",
    V.stripComponentLayoutIncludes(s64.html, {
      relPath: "resources/views/livewire/short-url-table.blade.php",
    }).changed === false,
  );
  check(
    "AUDIT#64 non-component path -> no-op",
    V.stripComponentLayoutIncludes(f64, {
      relPath: "resources/views/welcome.blade.php",
    }).changed === false,
  );

  // AUDIT#62 + #64 terdaftar di pipeline nyata.
  check(
    "AUDIT#62/#64 guard terdaftar di roster pipeline",
    Guards.RECONCILE_LIVEWIRE.some((g) => g.id === "livewire-form-hygiene") &&
      Guards.RECONCILE_LIVEWIRE.some(
        (g) => g.id === "livewire-ghost-eager-load",
      ) &&
      Guards.VIEW_PIPELINE.some(
        (g) => g.id === "component-layout-include-strip",
      ),
  );
})();

if (failures > 0) {
  console.error(`\n❌ guards fixtures: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  "\n✅ guards fixtures: all checks passed (plan #3/#4 contract + telemetry)",
);
