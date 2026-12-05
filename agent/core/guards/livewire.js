/**
 * ðŸ§© Livewire component guards â€” diedarkan oleh GuardRunner sebagai pipeline
 * berurutan (menggantikan langkah bernomor 0/0.5/2.5/3/3.5/3.6/4 di
 * _reconcileLivewireComponent, metrics plan #3).
 *
 * ctx pipeline: { className, kebabName, classCode, viewCode, knownModels }
 * Tiap guard = { id, fields?, run(ctx, host) -> { ctx, changed, notes } },
 * idempoten: menjalankan guard yang sama dua kali = no-op pada panggilan kedua.
 */

const U = require("./utils");

// â”€â”€ pure text transforms (dipakai juga langsung oleh phase) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

// Repair mismatched Blade loop directives: @foreach closed by @empty/@endforelse
// â†’ @forelse; @forelse closed by @endforeach â†’ @endforelse. Stack-based.
// FIX #14 â€” two LLM blade traps crash Livewire/Blade render with
// "Malformed @forelse statement" (BladeCompiler CompilesLoops.php:31), seen on
// url-shortener-app HOME 500 (2026-11-01):
//  (1) standalone `@empty($var) ... @endempty` (no preceding @forelse) â€” @empty is
//      ONLY valid as the empty-clause INSIDE `@forelse(...)`. The stack-based
//      reconcile can't see it (separate block). Convert to `@if(empty($var)) ... @endif`.
//  (2) HTML/blade comments that MENTION a directive (e.g. "<!-- @empty branch -->",
//      "<!-- @forelse loop -->"). Blade compiles directives EVEN INSIDE COMMENTS, so
//      a bare `@forelse`/`@empty` in a comment tokenizes as a directive and fatals.
//      Sanitize `@word` -> `word` inside every comment. Root-cause, general guard.
function sanitizeBladeComments(code) {
  return code
    .replace(/\{\{--[\s\S]*?--\}\}/g, (c) =>
      c.replace(/@([A-Za-z_]\w*)/g, "$1"),
    )
    .replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/@([A-Za-z_]\w*)/g, "$1"));
}

function convertStandaloneEmpty(code) {
  if (!code) return code;
  let out = sanitizeBladeComments(code);
  if (!out.includes("@empty") && !out.includes("@endempty")) return out;
  // (a) `@empty($var)` dan `@endempty` TIDAK PERNAH direktif Blade yang sah
  //     (satu-satunya `@empty` sah adalah empty-clause BARE di dalam `@forelse`).
  //     Ini selalu misuse if/else ala LLM -> konversi selalu, ada/tidaknya loop.
  out = out.replace(
    /@empty\(\s*\$([\w.]+)\s*\)/g,
    (_, v) => `@if(empty($${v}))`,
  );
  out = out.replace(/@endempty/g, "@endif");
  // (b) Sisa bare `@empty` (tanpa arg) hanya liar bila TIDAK ada loop yang
  //     memayunginya. Saat ada `@forelse`/`@foreach`, ia adalah empty-clause SAH
  //     dan promosi foreach->forelse di fixBladeLoopDirectives bergantung padanya.
  //     REGEN #19 REGRESI: menanggalkan `@empty` pada
  //     `@foreach … @empty … @endforelse` -> `@forelse … (empty hilang) …
  //     @endforelse` -> endif tak berpasangan (ParseError). Jadi: KEEP bila loop ada.
  if (!/@(foreach|forelse)\b/i.test(out)) {
    out = out.replace(/@empty(?![\w(])/g, "empty"); // bare @empty liar tanpa loop
  }
  return out;
}

function fixBladeLoopDirectives(code) {
  if (!code) return code;
  code = convertStandaloneEmpty(code);
  const re = /@(foreach|forelse|endforeach|endforelse|endempty|empty)\b/g;
  const tokens = [];
  let m;
  while ((m = re.exec(code)) !== null) {
    tokens.push({ name: m[1], index: m.index, len: m[0].length });
  }
  if (tokens.length === 0) return code;

  const renames = [];
  const stack = [];
  for (const t of tokens) {
    if (t.name === "foreach" || t.name === "forelse") {
      stack.push(t);
    } else if (t.name === "empty") {
      const top = stack[stack.length - 1];
      if (top && top.name === "foreach") {
        renames.push({ i: top.index, len: top.len, to: "forelse" });
        top.name = "forelse";
      }
    } else if (t.name === "endforelse") {
      const top = stack[stack.length - 1];
      if (top && top.name === "foreach") {
        renames.push({ i: top.index, len: top.len, to: "forelse" });
        top.name = "forelse";
      }
      if (top) stack.pop();
    } else if (t.name === "endforeach") {
      const top = stack[stack.length - 1];
      if (top && top.name === "forelse") {
        renames.push({ i: top.index, len: top.len, to: "endforelse" });
      }
      if (top) stack.pop();
    }
    // endempty closes a standalone @empty-if; nothing to repair.
  }
  if (renames.length === 0) return code;

  let out = code;
  // Same-length renames (@foreach<->@forelse, @endforeach<->@endforelse),
  // apply right-to-left so earlier offsets stay valid.
  renames
    .sort((a, b) => b.i - a.i)
    .forEach((r) => {
      out = out.slice(0, r.i) + "@" + r.to + out.slice(r.i + r.len);
    });
  return out;
}

// Guard EVERY hop, not just the first: `$user->shortUrls->first()->title`
// must become `$user?->shortUrls?->first()?->title`. A first-hop-only fix
// still crashes with "Call to a member function first() on null" when an
// intermediate relation is missing or unpopulated.
function nullSafeViewReads(viewCode, skipVars) {
  const skip = skipVars && skipVars.size ? skipVars : null;
  return viewCode.replace(/\$\w+(?:\??->[\w()]+)+/g, (chain) => {
    // FIX #22 â€” a loop-local alias (`@forelse($items as $item)` then
    // `$item->prop`) is guaranteed non-null by the iterator itself. Making it
    // null-safe hides a real binding bug and renders blank cells instead of
    // failing loudly, so those hops are left untouched.
    if (skip) {
      const name = chain.match(/^\$(\w+)/);
      if (name && skip.has(name[1])) return chain;
    }
    return chain.replace(/(?<!\?)->/g, "?->");
  });
}

// Same philosophy as nullSafeViewReads, but for the Livewire PHP CLASS body.
// A null-returning Eloquent call (first/find/firstWhere/findQuietly) that is
// dereferenced right away crashes on an empty table: a fresh sandbox DB with
// no seeded rows makes `PortfolioProject::first()->id` throw
// "Attempt to read property \"id\" on null" at mount() -> HTTP 500. Only the
// hops AFTER the risky call become null-safe; the call itself and the fluent
// query builder before it are untouched. Idempoten (a `?->` hop is not
// re-captured because group2 requires a bare `->` right after the call).
const NULLABLE_DEREF =
  /((?:->|::)\s*(?:first|find|firstWhere|findQuietly)\s*\([^()]*\))((?:\s*->\s*\w+(?:\([^()]*\))?)+)/g;

// FIX #48 — Auth::user() returns null for guests. Generated components like
// ShortUrlBox call `Auth::user()->short_url_id` directly in mount()/refresh().
// When unauthenticated visitor hits the page → "Attempt to read property
// short_url_id on null" → HTTP 500. Use PHP 8 nullsafe operator `?->`.
// Covers: `Auth::user()->X`, `\Auth::user()->X`, `auth()->user()->X`.
// Idempoten: `?->` in the input is NOT re-matched because the regex anchor
// between group1 close and group2 open expects a bare `->` (not `?->`).
const AUTH_USER_DEREF =
  /((?:\\?Auth::user\s*\(\s*\)|auth\s*\(\s*\)\s*->\s*user\s*\(\s*\)))(\s*(?:->\s*\w+(?:\([^()]*\))?)+)/g;

function nullSafeClassReads(code) {
  if (!code) return code;
  let out = code.replace(NULLABLE_DEREF, (_m, call, chain) => {
    const safe = chain.replace(/(?<!\?)->/g, "?->");
    return call + safe;
  });
  // FIX #48 — nullsafe deref after Auth::user() / auth()->user()
  out = out.replace(AUTH_USER_DEREF, (_m, call, chain) => {
    const safe = chain.replace(/(?<!\?)->/g, "?->");
    return call + safe;
  });
  return out;
}

// Supply missing render() data for the collections the view iterates:
// a) view('livewire.x') -> view('livewire.x', [data])
// b) view('livewire.x', [ ... ]) -> append into the existing array
// c) view('livewire.x', compact(...)) -> array_merge(compact(...), [data])
function injectRenderData(classCode, kebabName, entries) {
  if (!entries.length) return classCode;
  const dataLiteral = entries.map((e) => `'${e.key}' => ${e.php}`).join(", ");
  const vn = `livewire.${kebabName}`;
  const esc = vn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const noData = new RegExp(`view\\(\\s*(['"])${esc}\\1\\s*\\)`);
  if (noData.test(classCode)) {
    return classCode.replace(
      noData,
      (_m, q) => `view(${q}${vn}${q}, [${dataLiteral}])`,
    );
  }

  const arrRe = new RegExp(
    `(view\\(\\s*(['"])${esc}\\2\\s*,\\s*)(\\[[\\s\\S]*?\\])`,
  );
  if (arrRe.test(classCode)) {
    return classCode.replace(arrRe, (_m, head, _q, arr) => {
      // Strip the brackets and any trailing comma so an existing
      // `['k' => v,]` (trailing comma) does not become `..., , 'new' => ...`.
      const body = arr.slice(1, -1).replace(/,\s*$/, "");
      const sep = body.trim() ? "," : "";
      return `${head}[${body}${sep} ${dataLiteral}]`;
    });
  }

  const compRe = new RegExp(
    `(view\\(\\s*(['"])${esc}\\2\\s*,\\s*)(compact\\([^)]*\\))(\\s*\\)))`,
  );
  if (compRe.test(classCode)) {
    return classCode.replace(
      compRe,
      (_m, head, _q, c, tail) =>
        `${head}array_merge(${c}, [${dataLiteral}])${tail}`,
    );
  }

  return classCode;
}

// Prepend `new Model()` initializers into mount() (existing or synthesized
// before render()/class end) for model-typed properties.
function injectMountInits(classCode, assignments) {
  if (!assignments.length) return classCode;
  const lines = assignments
    .map((a) => `        $this->${a.name} = new \\App\\Models\\${a.type}();`)
    .join("\n");
  const mountRe = /public\s+function\s+mount\s*\([^)]*\)\s*\{/;
  if (mountRe.test(classCode)) {
    return classCode.replace(mountRe, (sig) => `${sig}\n${lines}`);
  }
  const renderRe = /([ \t]*)public\s+function\s+render\s*\(/;
  if (renderRe.test(classCode)) {
    return classCode.replace(
      renderRe,
      (_m, ind) =>
        `${ind}public function mount()\n${ind}{\n${lines}\n${ind}}\n\n${ind}public function render(`,
    );
  }
  const idx = classCode.lastIndexOf("}");
  if (idx === -1) return classCode;
  return (
    classCode.slice(0, idx) +
    `\n    public function mount()\n    {\n${lines}\n    }\n` +
    classCode.slice(idx)
  );
}

// â”€â”€ internal set computation (steps 1/2 analisis, dipakai guard 2.5 & 3) â”€â”€â”€

function computeViewDataSets(classCode, viewCode) {
  let m;
  const publicProps = new Set();
  // FIX #23 â€” typed declarations (`public ?ShortUrl $shortUrl = null;`,
  // `public readonly User $u;`) must be captured too, not just bare `public $x`.
  const propRe =
    /public\s+(?:\?\s*)?(?:readonly\s+)?(?:[A-Za-z_\\][\w\\]*\s+)?\$(\w+)/g;
  while ((m = propRe.exec(classCode))) publicProps.add(m[1]);

  const renderBody = U.extractMethodBody(classCode, "render") || "";
  const renderProvided = new Set();
  const keyRe = /['"](\w+)['"]\s*=>/g;
  while ((m = keyRe.exec(renderBody))) renderProvided.add(m[1]);
  const compactRe = /compact\(([^)]*)\)/g;
  let cm;
  while ((cm = compactRe.exec(renderBody))) {
    const nameRe = /['"](\w+)['"]/g;
    let nm;
    while ((nm = nameRe.exec(cm[1]))) renderProvided.add(nm[1]);
  }
  const withRe = /->with\(\s*['"](\w+)['"]/g;
  while ((m = withRe.exec(renderBody))) renderProvided.add(m[1]);

  const foreachVars = new Set();
  const feRe = /@(?:foreach|forelse)\s*\(\s*\$(\w+)\s+as\s+/gi;
  while ((m = feRe.exec(viewCode))) foreachVars.add(m[1]);

  // FIX #23 â€” loop ALIAS(es) (`@foreach($users as $u)` -> `u`,
  // `... as $k => $v` -> `v`). These are the names a same-named public
  // property silently shadows inside the loop body.
  const loopTargets = new Set();
  const aliasRe = /@(?:foreach|forelse)\s*\([^)]*?\bas\s+([^)]*?)\)/gi;
  while ((m = aliasRe.exec(viewCode))) {
    const names = [...m[1].matchAll(/\$(\w+)/g)].map((x) => x[1]);
    if (names.length) loopTargets.add(names[names.length - 1]);
  }

  return { publicProps, renderProvided, foreachVars, loopTargets };
}

// â”€â”€ guards (urutan = urutan pipeline) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const bladeLoopDirectives = {
  id: "blade-loop-directives",
  fields: ["viewCode"],
  run(ctx) {
    const fixedView = fixBladeLoopDirectives(ctx.viewCode);
    if (fixedView === ctx.viewCode) return { ctx, changed: false };
    ctx.viewCode = fixedView;
    return {
      ctx,
      changed: true,
      notes: ["repaired unbalanced Blade loop directives"],
    };
  },
};

// Normalize the Livewire component class declaration so it autoloads and
// parses at all:
//   (a) rename the declared class to `ctx.className` â€” PSR-4 requires the file
//       `<className>.php` to declare `class <className>`; a hallucinated name
//       (e.g. `UrlShortenerApp` inside `UrlShortenerAppDashboard.php`) makes
//       the autoloader throw "Class 'App\Livewire\<className>' not found";
//   (b) force the base class to `Component` â€” a bare `extends Livewire` is
//       resolved under the current namespace to the non-existent
//       `App\Livewire\Livewire` and fatals at parse time;
//   (c) add the `use Livewire\Component;` import when it is missing.
// Idempoten: a file already declaring `class <className> extends Component`
// with the import present is returned untouched.
const baseClass = {
  id: "livewire-base-class",
  fields: ["classCode"],
  run(ctx) {
    let classCode = ctx.classCode;
    if (!classCode || !ctx.className) return { ctx, changed: false };
    const notes = [];
    let changed = false;

    // First concrete class declaration (ignore attributes/anonymous classes).
    const classRe = /\bclass\s+([A-Za-z_]\w*)(\s+extends\s+[A-Za-z_][\w\\]*)?/;
    const m = classRe.exec(classCode);
    if (!m) return { ctx, changed: false };

    const foundName = m[1];
    const extClause = m[2] || "";
    const base = extClause.replace(/\s+extends\s+/, "").trim();
    // Hanya `Component` (bare, butuh impor) yang sah sebagai base. Nama relatif
    // `Livewire\Component` TANPA backslash awal â€” seperti yang dihasilkan model
    // untuk TaskBoard â€” resolve di bawah namespace App\Livewire menjadi
    // App\Livewire\Livewire\Component dan fatal "Class not found". Base
    // fully-qualified `\Livewire\Component` tak pernah tertangkap regex di atas
    // (karakter pertama `\`), jadi cukup uji kesamaan string `Component`.
    const isComponent = base === "Component";

    // Rebuild `class <className> extends Component` only when the name or the
    // base is actually wrong (idempoten on an already-correct declaration).
    if (foundName !== ctx.className || !isComponent) {
      if (foundName !== ctx.className)
        notes.push(`renamed class ${foundName} â†’ ${ctx.className} (PSR-4)`);
      if (!isComponent)
        notes.push(
          `base class '${base || "(none)"}' â†’ Component (Livewire base)`,
        );
      const newDecl = `class ${ctx.className} extends Component`;
      classCode =
        classCode.slice(0, m.index) +
        newDecl +
        classCode.slice(m.index + m[0].length);
      changed = true;
    }

    // Ensure `use Livewire\Component;` whenever the class extends the BARE
    // `Component`. Sengaja TIDAK di-gerbang `changed`: model sering menulis
    // `class X extends Component` yang nama+base-nya sudah benar tapi lupa
    // baris impor â†’ PHP resolve ke App\Livewire\Component dan fatal di runtime.
    // Guard tetap harus menambal kasus "impor hilang" ini. Idempoten: file yang
    // sudah punya impor tak disentuh blok ini.
    const usesBareComponent =
      /\bclass\s+[A-Za-z_]\w*\s+extends\s+Component\b/.test(classCode);
    const hasComponentImport = /^use\s+\\?Livewire\\Component\s*;/m.test(
      classCode,
    );
    if (usesBareComponent && !hasComponentImport) {
      const useMatches = [...classCode.matchAll(/^use\s+[^;]+;/gm)];
      if (useMatches.length) {
        const last = useMatches[useMatches.length - 1];
        const idx = last.index + last[0].length;
        classCode =
          classCode.slice(0, idx) +
          "\nuse Livewire\\Component;" +
          classCode.slice(idx);
      } else {
        classCode = classCode.replace(
          /(namespace\s+[^;]+;)/,
          "$1\n\nuse Livewire\\Component;",
        );
      }
      notes.push("imported Livewire\\Component");
      changed = true;
    }

    ctx.classCode = classCode;
    return { ctx, changed, notes };
  },
};

// Promote non-public members to public in a Livewire component. Livewire
// requires state properties to be public (otherwise they are not tracked in the
// component checksum and wire:model fails with "Unable to track ... property")
// and lifecycle/action methods to be callable from the framework & view. The
// 0.8b model habitually emits `protected $users;` / `protected function mount()`
// which fatals at render time. Consts are left untouched. Idempoten.
const visibility = {
  id: "livewire-public-visibility",
  fields: ["classCode"],
  run(ctx) {
    let classCode = ctx.classCode;
    if (!classCode) return { ctx, changed: false };
    const before = classCode;
    const notes = [];
    // Methods: `protected|private function ...` -> `public function ...`.
    classCode = classCode.replace(
      /\b(protected|private)(\s+function\b)/g,
      (_m, _vis, rest) => `public${rest}`,
    );
    // Untyped properties: `protected $x` / `private $x` -> `public $x`.
    classCode = classCode.replace(
      /\b(protected|private)(\s+\$)/g,
      (_m, _vis, rest) => `public${rest}`,
    );
    // Typed properties: `protected ?Foo $x` / `private static int $x` etc.
    classCode = classCode.replace(
      /\b(protected|private)(\s+(?:static\s+|readonly\s+)*(?:\?)?[A-Za-z_][\w\\]*\s+\$)/g,
      (_m, _vis, rest) => `public${rest}`,
    );
    if (classCode === before) return { ctx, changed: false };
    notes.push("promoted protected/private members to public (Livewire)");
    ctx.classCode = classCode;
    return { ctx, changed: true, notes };
  },
};

// Guarantee a public `render()` returning the component view. The 0.8b model
// sometimes names it `renderView` (Livewire then throws "Method ... could not
// be resolved or rendered"), or omits it entirely. If a `render` is missing we
// (a) rename the first method whose body already returns this component's view
// to `render` (preserving whatever view data it passed), else (b) synthesize a
// minimal `render()`; any `$this-><oldName>(...)` call sites are rewritten so
// the class stays self-consistent. Idempoten.
const renderMethod = {
  id: "livewire-render-method",
  fields: ["classCode"],
  run(ctx) {
    let classCode = ctx.classCode;
    if (!classCode) return { ctx, changed: false };
    const notes = [];
    if (/function\s+render\s*\(/.test(classCode))
      return { ctx, changed: false };

    // Candidate: first method that returns a `view('livewire....')` call.
    const fnRe = /function\s+(\w+)\s*\([^)]*\)\s*\{/g;
    let m;
    let renameFrom = null;
    while ((m = fnRe.exec(classCode))) {
      const name = m[1];
      if (name === "render") {
        renameFrom = null;
        break;
      }
      const body = U.extractMethodBody(classCode, name) || "";
      if (/return\s+view\(\s*['"]livewire\./.test(body)) {
        renameFrom = name;
        break;
      }
    }

    if (renameFrom) {
      classCode = classCode.replace(
        new RegExp(`function\\s+${renameFrom}\\s*\\(`),
        "function render(",
      );
      classCode = classCode.replace(
        new RegExp(`\\$this\\s*->\\s*${renameFrom}\\s*\\(`, "g"),
        "$this->render(",
      );
      notes.push(`renamed ${renameFrom}() â†’ render()`);
    } else {
      // No view-returning method: append a minimal render().
      const lastBrace = classCode.lastIndexOf("}");
      if (lastBrace === -1) return { ctx, changed: false };
      const inject = `\n    public function render()\n    {\n        return view('livewire.${ctx.kebabName}');\n    }\n`;
      classCode =
        classCode.slice(0, lastBrace) + inject + classCode.slice(lastBrace);
      notes.push("synthesized render()");
    }
    ctx.classCode = classCode;
    return { ctx, changed: true, notes };
  },
};

// Neutralize a user-defined `validate()` on the component. Livewire ships its
// own validate(); a hallucinated override that calls `$this->validate()` is
// infinite recursion, and any override breaks Livewire's validation contract.
// Rename the declaration to `nexusValidate()` (call sites `$this->validate()`
// are intentionally left so they bind to Livewire's real validate()). Idempoten.
const validateOverride = {
  id: "livewire-validate-override",
  fields: ["classCode"],
  run(ctx) {
    let classCode = ctx.classCode;
    if (!classCode) return { ctx, changed: false };
    if (!/function\s+validate\s*\(/.test(classCode))
      return { ctx, changed: false };
    classCode = classCode.replace(
      /function\s+validate\s*\(/,
      "function nexusValidate(",
    );
    ctx.classCode = classCode;
    return {
      ctx,
      changed: true,
      notes: [
        "renamed validate() override â†’ nexusValidate() (Livewire builtin restored)",
      ],
    };
  },
};

// LIVEWIRE_BASE_API: public method names Livewire\Component inherits from its
// Handles* traits (verified against vendor livewire/livewire src). An empty
// no-arg stub with one of these names is a signature-collision with the parent
// (e.g. redirect($url, $navigate = false)) â†’ PHP fatal "Declaration of ... must
// be compatible" at BOOT time, killing every route. Directives that name one of
// these resolve to the base method at call time instead â€” degraded action,
// bootable app.
const LIVEWIRE_BASE_API = new Set([
  "redirect",
  "dispatch",
  "dispatchTo",
  "js",
  "stream",
  "validate",
  "reset",
  "resetValidation",
  "authorize",
]);

const baseApiStubs = {
  id: "livewire-base-api-stub-strip",
  fields: ["classCode"],
  run(ctx) {
    const { classCode: input } = ctx;
    if (!input) return { ctx, changed: false };
    // Strip HANYA stub buatan actionMethods (penanda TODO khas) yang menabrak
    // base API â€” bukan method karya user/model yang kebetulan bernama sama.
    const re = new RegExp(
      "\\n{0,2}    public function (" +
        [...LIVEWIRE_BASE_API].join("|") +
        ")\\(\\s*\\)\\s*\\{\\s*// TODO: action invoked by a wire directive in the component view.\\s*\\}\\n",
      "g",
    );
    const stripped = [];
    const next = input.replace(re, (m, name) => {
      stripped.push(name);
      return "";
    });
    if (next === input) return { ctx, changed: false };
    ctx.classCode = next;
    return {
      ctx,
      changed: true,
      notes: [`stripped base-API-colliding stub(s): ${stripped.join(", ")}`],
    };
  },
};

// FIX #15 â€” non-nullable typed model properties crash Livewire render for GUESTS.
// The LLM emits `public User $user;` then `mount(){ $this->user = Auth::user(); }`.
// On a public page (welcome.blade.php embeds <livewire:short-links-table />) Auth::user()
// is NULL, so assigning null to a non-nullable typed property throws
// "Cannot assign null to property App\Livewire\ShortLinksTable::$user of type App\Models\User"
// (HTTP 500 on HOME) â€” url-shortener-app regen #8 2026-11-01. Deterministic & general:
// make EVERY class-typed property (uppercase-initial, optionally namespaced / leading `\`)
// that has no default nullable with a `null` default. Scalar (lowercase) types,
// already-`?Nullable`, and constructor-promoted params (followed by `,`/`)` not `;`) are
// never touched; idempotent â€” after rewrite the `?`/`= null` means it no longer matches.
function nullableTypedModelProps(code) {
  if (!code) return code;
  return code.replace(
    /\b((?:public|protected|private)\s+)(\\?[A-Z][\w\\]*)\s+(\$\w+)(\s*;)/g,
    (_m, vis, type, prop, _semi) => `${vis}?${type} ${prop} = null;`,
  );
}

const nullableModelProps = {
  id: "livewire-nullable-model-props",
  fields: ["classCode"],
  run(ctx) {
    const before = ctx.classCode;
    const after = nullableTypedModelProps(before);
    if (after === before) return { ctx, changed: false };
    ctx.classCode = after;
    const names = [
      ...before.matchAll(
        /\b(?:public|protected|private)\s+\\?[A-Z][\w\\]*\s+(\$\w+)\s*;/g,
      ),
    ].map((m) => m[1]);
    return {
      ctx,
      changed: true,
      notes: [`nullable-ized typed prop(s): ${names.join(", ") || "n/a"}`],
    };
  },
};

// FIX #16 â€” `$this->route(...)` is NEVER valid inside a Livewire\Component: the
// base class has no `route()` method, so Livewire's __call throws
// "Method App\Livewire\X::route does not exist" (HTTP 500) the moment the
// component renders â€” regen #9 welcome 500 (2026-11-01), the LLM writes
// `ShortUrl::find($this->route('short-links-form.short_code'))` meaning the
// global route() helper / a route PARAMETER (only reachable via mount(), never
// `$this->`). Because there is no universally-correct rewrite (a route()->call to
// an unregistered name still fatals with RouteNotFoundException), the safe,
// general, best-effort transform is to neutralize the whole call to `null`:
// `find(null)`â†’null and `where(col, null)->get()`â†’empty collection, which the
// null-safe-reads + nullable-props guards (FIX#15) already render without error.
// Idempotent: after rewrite there is no `$this->route(` left to match.
function neutralizeLivewireRouteCalls(code) {
  if (!code || !code.includes("$this->route")) return code;
  return code.replace(/\$this->route\s*\([^()]*\)/g, "null");
}

const routeCallNeutralize = {
  id: "livewire-route-call-neutralize",
  fields: ["classCode"],
  run(ctx) {
    const before = ctx.classCode;
    const after = neutralizeLivewireRouteCalls(before);
    if (after === before) return { ctx, changed: false };
    ctx.classCode = after;
    return {
      ctx,
      changed: true,
      notes: [`neutralized $this->route(...) call(s) -> null`],
    };
  },
};

// Guards that only need classCode + className/kebabName (no view). Reused both
// at the FRONT of the reconcile pipeline and by ExecutionPhase pre-heal (which
// cannot load the paired view), so a cache-hit can never smuggle these bugs to
// runtime.
// ── FIX #30b — form-completeness gate ──────────────────────────────────────
// regen #14: LLM sehat TAPI menghasilkan ShortUrlForm = kelas kosong + view
// DAFTAR (tanpa <form>/wire:submit/save) → tombol Save & New Short URL mati
// (keluhan user #5, #6). Deteksi arketipe form yang inert lalu ganti kelas+view
// dengan sintesis archetype schema-locked — komponen lain tidak tersentuh.
// ctx.columnsMap opsional; tanpa itu guard baca NEXUS_BLUEPRINT.json root
// proyek sendiri (cache per mtime, murah karena file kecil).
const _bpColCache = Object.create(null);
function columnsFromBlueprint(rootPath, modelName) {
  if (!rootPath || !modelName) return [];
  try {
    const fs = require("fs");
    const p = require("path").join(rootPath, "NEXUS_BLUEPRINT.json");
    if (!fs.existsSync(p)) return [];
    const mt = fs.statSync(p).mtimeMs;
    const ck = `${rootPath}::${mt}`;
    if (!_bpColCache[ck]) {
      const bp = JSON.parse(fs.readFileSync(p, "utf8"));
      _bpColCache[ck] = bp.schema || {};
    }
    const sch = _bpColCache[ck][modelName];
    if (!sch || typeof sch !== "object") return [];
    const parsed = U.parseSchemaColumns(sch);
    return (parsed && parsed.columns) || [];
  } catch (_) {
    return [];
  }
}

function formIsInert(classCode, viewCode) {
  const hasForm = /<form\b[^>]*wire:submit/i.test(viewCode || "");
  const hasBoundInput = /wire:model\b/i.test(viewCode || "");
  const hasSave = /function\s+save\s*\(/.test(classCode || "");
  const hasProps = /^\s{4}public\s+\$\w+/m.test(classCode || "");
  return !(hasForm && hasBoundInput && hasSave && hasProps);
}

const formCompleteness = {
  id: "livewire-form-completeness",
  fields: [
    "classCode",
    "viewCode",
    "kebabName",
    "className",
    "columnsMap",
    "projectPath",
  ],
  run(ctx) {
    const kebab = ctx.kebabName || "";
    if (!ARCH_FORM_RE.test(kebab)) return { ctx, changed: false };
    if (!ctx.classCode || !ctx.viewCode) return { ctx, changed: false };
    if (!formIsInert(ctx.classCode, ctx.viewCode))
      return { ctx, changed: false };
    const modelName = pickArchetypeModel(kebab, ctx.knownModels || []);
    if (!modelName) return { ctx, changed: false };
    const columns =
      (ctx.columnsMap && ctx.columnsMap[modelName]) ||
      columnsFromBlueprint(ctx.projectPath, modelName);
    if (!columns.length) return { ctx, changed: false }; // tanpa schema: jangan tebak
    const arch = synthesizeArchetypeComponent({
      className: ctx.className || toStudlyCase(kebab),
      kebabName: kebab,
      modelName,
      columns,
    });
    ctx.classCode = arch.classCode;
    ctx.viewCode = arch.bladeCode;
    return {
      ctx,
      changed: true,
      notes: [
        `form component inert — replaced with schema-locked create form (${modelName})`,
      ],
    };
  },
};

// ── FIX #30c — table row actions ───────────────────────────────────────────
// regen #14: view tabel daftar kartu TANPA tombol View/Delete sama sekali
// (keluhan user #4). cards @forelse di-inject baris aksi (View → show($id),
// Delete → delete($id) + wire:confirm, arg UUID di-quote); show()/delete($id)
// di-klass disintesis bila belum ada. Hanya arketipe tabel; view bertabel
// (<table>) sudah ditangani crudButtonWiring/FIX#28 di path lain.
const TABLE_ROW_ACTIONS =
  '      <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2 dark:border-slate-700">\n        <button type="button" wire:click=\'show("{{ $ROW->id }}")\' class="inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 focus:outline-none dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700">View</button>\n        <button type="button" wire:click=\'delete("{{ $ROW->id }}")\' wire:confirm="Delete this record?" class="inline-flex items-center rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 focus:outline-none">Delete</button>\n      </div>\n    ';

function ensureTableActions(classCode, viewCode, ctx = {}) {
  const notes = [];
  let view = viewCode;
  let cls = classCode;
  const m = String(view || "").match(/@forelse\s*\(\s*\$(\w+)\s+as\s+\$(\w+)/);
  const kebab = ctx.kebabName || "";
  if (!m || ARCH_FORM_RE.test(kebab) || ARCH_DETAIL_RE.test(kebab))
    return { classCode, viewCode, notes };
  const alias = m[2];
  if (/\bwire:click\s*=\s*["'](show|view|delete)\b/i.test(view))
    return { classCode, viewCode, notes }; // sudah ada aksi baris
  // Insert actions bar just before the item's final closing </div> — the
  // boundary between the last content div and the @empty/@endforelse pair.
  const segRe = new RegExp(`([\\s\\S]*?)((?:\\s*</div>\\s*)+@empty)`, "i");
  const seg = view.match(/@forelse\([\s\S]*?@endforelse/i);
  if (!seg) return { classCode, viewCode, notes };
  const block = seg[0];
  const inner = block.match(segRe);
  if (!inner) return { classCode, viewCode, notes };
  const actions = TABLE_ROW_ACTIONS.replace(/\$ROW->/g, `$${alias}->`);
  const patchedBlock =
    inner[1] + "    " + actions + inner[2] + block.slice(inner[0].length);
  view = view.replace(block, patchedBlock);
  notes.push(`injected View/Delete actions on $${alias} rows`);
  const modelName = pickArchetypeModel(kebab, ctx.knownModels || []) || null;
  const modelFqn = modelName ? `\\App\\Models\\${modelName}` : null;
  // FIX #30c-redeclare — idempoten PER METHOD. Earlier this only gated on the
  // $selectedId property, so a component that ALREADY declared delete() (common
  // from the LLM) got a SECOND delete() injected -> "Cannot redeclare
  // ShortUrlTable::delete()" fatal -> ImplementationPhase rolled the whole
  // reconcile back (losing the View button too; user complaint #4). Now each
  // piece (property, show(), delete()) is added only when missing.
  const hasSelectedId = /^\s{4}public\s+\$selectedId/m.test(cls);
  const hasShow = /\bfunction\s+show\s*\(/.test(cls);
  const hasDelete = /\bfunction\s+delete\s*\(/.test(cls);
  if ((!hasSelectedId || !hasShow || (!hasDelete && modelFqn)) && modelFqn) {
    const lastBrace = cls.lastIndexOf("}");
    if (lastBrace !== -1) {
      let methods = "";
      if (!hasSelectedId) methods += "\n    public $selectedId = null;\n";
      if (!hasShow)
        methods +=
          "\n    public function show($id)\n    {\n        $this->selectedId = $id;\n    }\n";
      if (!hasDelete)
        methods += `\n    public function delete($id)\n    {\n        $row = ${modelFqn}::find($id);\n        if ($row) {\n            $row->delete();\n        }\n        $this->selectedId = null;\n    }\n`;
      if (methods) {
        cls = cls.slice(0, lastBrace) + methods + cls.slice(lastBrace);
        const addedList = [
          !hasShow ? "show($id)" : null,
          !hasDelete ? "delete($id)" : null,
        ]
          .filter(Boolean)
          .join(", ");
        notes.push(
          `synthesized missing action(s) on ${modelName}: ${addedList}`,
        );
      }
    }
  }
  return { classCode: cls, viewCode: view, notes };
}

const tableRowActions = {
  id: "livewire-table-row-actions",
  fields: ["classCode", "viewCode", "kebabName", "knownModels"],
  run(ctx) {
    const r = ensureTableActions(ctx.classCode, ctx.viewCode, ctx);
    if (!r.notes.length) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    ctx.viewCode = r.viewCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX #43 — paginator TIDAK boleh disimpan di properti public ─────────────
// regen #21 (serve-verify): ShortUrlsTable menyimpan `public $shortUrls =
// Model::...->paginate(10)` (di-set di mount + refresh). Livewire TIDAK bisa
// meng-hydrate LengthAwarePaginator pada properti public -> "Property type not
// supported in Livewire for property" -> HOME 500. Cacat ini LOLOS dari R3
// (migrate/route/log/TDD hijau) karena hanya muncul saat halaman sungguh
// dirender — fast-track melewatkan verifikasi servis aktif. Pola kanonis
// Livewire: query pagination DIHITUNG di render(), bukan dipersist ke state.
// Guard memindahkan ekspresi `->paginate(...)` ke dalam render() dan membuang
// deklarasi + assignment properti yang dipersist. Idempoten (setelah fix tak ada
// lagi `$this->prop = ...paginate`) dan aman (hanya meng-inline RHS yang bebas
// variabel lokal method — `$this->...` read diizinkan karena memang persistable).
function findPaginatedPublicProp(classCode) {
  const stmtRe = /\$this->(\w+)\s*=\s*([^;]+);/g;
  let m;
  while ((m = stmtRe.exec(classCode))) {
    const prop = m[1];
    const rhs = m[2].trim();
    // Static call sah juga: `Post::paginate(5)` / `query()->paginate(...)`.
    if (!/(?:->|::)(?:simplePaginate|cursorPaginate|paginate)\s*\(/.test(rhs))
      continue;
    // Hanya properti PUBLIC yang dipersist Livewire (di sinilah bug-nya).
    if (!new RegExp(`public\\s+\\$${prop}\\b`).test(classCode)) continue;
    // Jangan inline bila RHS bergantung variabel lokal method (undefined di render).
    const bare = (rhs.match(/\$\w+/g) || []).filter((v) => v !== "$this");
    if (bare.length) continue;
    return { prop, rhs };
  }
  return null;
}

function paginateIntoRender(classCode) {
  let cls = String(classCode || "");
  const moved = [];
  for (let i = 0; i < 8; i++) {
    const found = findPaginatedPublicProp(cls);
    if (!found) break;
    const p = found.prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 1. buang SEMUA assignment `$this->prop = ...;`
    cls = cls.replace(
      new RegExp(`[ \\t]*\\$this->${p}\\s*=\\s*[^;]+;[ \\t]*\\n?`, "g"),
      "",
    );
    // 2. buang deklarasi `public $prop[ = ...];`
    cls = cls.replace(
      new RegExp(`[ \\t]*public\\s+\\$${p}\\s*(?:=\\s*[^;]+)?;[ \\t]*\\n`, "g"),
      "",
    );
    // 3. ganti READ `$this->prop` (di render) -> ekspresi query
    cls = cls.replace(new RegExp(`\\$this->${p}\\b`, "g"), found.rhs);
    moved.push(`$${found.prop}`);
  }
  if (!moved.length) return null;
  // 4. WithPagination diperlukan agar ->paginate() di render lintas halaman bekerja.
  if (
    /(?:->|::)(?:simplePaginate|cursorPaginate|paginate)\s*\(/.test(cls) &&
    !/WithPagination/.test(cls)
  ) {
    cls = cls.replace(
      /use\s+Livewire\\Component\s*;?/,
      "use Livewire\\Component;\nuse Livewire\\WithPagination;",
    );
    cls = cls.replace(
      /(class\s+\w+\s+extends\s+Component\s*\{)/,
      "$1\n    use WithPagination;\n",
    );
  }
  if (cls === classCode) return null;
  return {
    classCode: cls,
    notes: [
      `paginator moved into render() — removed persisted public ${moved.join(", ")}`,
    ],
  };
}

const paginateInRender = {
  id: "livewire-paginate-in-render",
  fields: ["classCode"],
  run(ctx) {
    if (!ctx || typeof ctx.classCode !== "string" || !ctx.classCode)
      return { ctx, changed: false };
    const r = paginateIntoRender(ctx.classCode);
    if (!r) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX #44 — param mount WAJIB -> beri default null ───────────────
// regen #22 (serve-verify): GET /short-urls menunjuk ShortUrlsDetail sebagai
// full-page component (route->invokable). mount($shortCode) WAJIB (tanpa
// default), tapi URI route tak punya segmen {shortCode} -> Livewire
// ImplicitlyBoundMethod gagal resolve -> BindingResolutionException
// "Unable to resolve dependency [Parameter #0 [ <required> $shortCode ]]" -> 500.
// Heal deterministik: beri default null pada SETIAP param mount yang belum
// punya default, dan nullable-ize param bertipe agar `= null` sah di PHP.
// Idempoten: setelah transform semua param mengandung `=`. Aman utk embed
// (tetap bisa di-strip FIX#10) dan utk route yang memang mengirim param
// (default hanya dipakai saat arg absent).
function defaultMountParams(classCode) {
  const cls = String(classCode || "");
  const sigRe = /(function\s+mount\s*\()([^)]*)(\))/i;
  const m = cls.match(sigRe);
  if (!m) return null;
  const paramsSrc = m[2];
  if (!paramsSrc.trim()) return null; // mount() tanpa param -> tak ada yg diheal
  const out = paramsSrc.split(",").map((raw) => {
    const p = raw.trim();
    if (!p) return raw;
    if (p.includes("=")) return raw; // sudah punya default -> pertahankan
    const dollarIdx = p.indexOf("$");
    if (dollarIdx === -1) return raw;
    let type = p.slice(0, dollarIdx).trim(); // '' | 'string' | '\\App\\Models\\User' | '?int'
    const name = p.slice(dollarIdx).trim(); // '$x' | '&$x'
    if (type && !type.startsWith("?") && !type.startsWith("&")) {
      const bare = type.replace(/^\\/, "");
      if (/^(array|iterable|callable)$/i.test(bare)) {
        return `${type} ${name} = []`; // array/iterable/callable tak boleh null
      }
      type = "?" + type; // nullable-ize supaya `= null` sah
    }
    return `${type ? type + " " : ""}${name} = null`;
  });
  const rebuilt = cls.replace(sigRe, `$1${out.join(", ")}$3`);
  if (rebuilt === cls) return null;
  const healed = out.filter(
    (_, i) => !paramsSrc.split(",")[i].includes("="),
  ).length;
  return {
    classCode: rebuilt,
    notes: [`${healed} required mount param(s) defaulted to null`],
  };
}

const mountParamDefault = {
  id: "livewire-mount-param-default",
  fields: ["classCode"],
  run(ctx) {
    if (!ctx || typeof ctx.classCode !== "string" || !ctx.classCode)
      return { ctx, changed: false };
    const r = defaultMountParams(ctx.classCode);
    if (!r) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// FIX#55 — mount() opsional (semua param punya default) yang mengakhiri
// dirinya dengan ->firstOrFail() membuat SETIAP halaman yang men-embed
// komponen ini tanpa data (atau DB kosong) ikut 404 — regen #28:
// welcome/dashboard embed <livewire:short-url-detail /> dengan
// mount($shortCode = null) -> where(null)->firstOrFail() -> 404 home.
// Semantik 404 hanya dipertahankan untuk mount WAJIB ber-param (permalink
// sungguhan). Idempoten: ->first() tidak lagi cocok pola.
function softenOptionalMountFailures(cls) {
  if (!cls) return null;
  const hasFirstOrFail = cls.includes("firstOrFail");
  const hasFindOrFail = cls.includes("findOrFail");
  const hasAbort404 = /abort\s*\(\s*404\s*\)/.test(cls);
  if (!hasFirstOrFail && !hasFindOrFail && !hasAbort404) return null;

  const m = /function\s+mount\s*\(([^)]*)\)/.exec(cls);
  if (!m) return null;
  const params = m[1].trim();
  if (params) {
    // hanya boleh berubah jadi lunak kalau SEMUA param opsional ber-default
    const allDefaulted = params
      .split(",")
      .every((p) => p.includes("=") || /^\s*\??\.?\s*$/.test(p));
    if (!allDefaulted) return null;
  }

  // Ekstrak nama param pertama (misal "$shortUrlId" dari "$shortUrlId = null")
  const firstParam = params
    ? params.split(",")[0].replace(/^[^$]*(\$\w+).*$/, "$1").trim()
    : null;

  const start = m.index;
  // Batas mount() dicari dengan keseimbangan kurung kurawal
  const braceOpen = cls.indexOf("{", m.index + m[0].length);
  if (braceOpen === -1) return null;
  let depth = 0;
  let end = -1;
  for (let i = braceOpen; i < cls.length; i++) {
    const c = cls[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1 || end <= start) return null;
  let body = cls.slice(start, end);
  const notes = [];

  // Fix A: rantai builder ->firstOrFail() DAN statik Model::firstOrFail()
  // sama-sama melempar NotFoundHttpException, ganti jadi first().
  if (hasFirstOrFail && /(?:->|::)firstOrFail\(\s*\)/.test(body)) {
    body = body.replace(/(->|::)firstOrFail\(\s*\)/g, "$1first()");
    notes.push(
      "optional mount() firstOrFail() -> first() (embed tanpa data tidak lagi 404)"
    );
  }

  // Fix A2: Model::findOrFail($param) pada mount opsional (param default null)
  // melempar ModelNotFoundException 404 saat di-embed tanpa argumen.
  if (hasFindOrFail && /\b([A-Z]\w*)::findOrFail\(\s*(\$\w+)\s*\)/.test(body)) {
    body = body.replace(
      /\b([A-Z]\w*)::findOrFail\(\s*(\$\w+)\s*\)/g,
      "($2 ? $1::find($2) : $1::first())"
    );
    notes.push(
      "optional mount() findOrFail($param) -> find/first fallback (embed tanpa data tidak lagi 404)"
    );
  }

  // Fix B: abort(404) setelah null-check properti di mount opsional.
  // Guard dengan kehadiran param agar embed tanpa argumen tidak 404.
  // if (!$this->prop) { abort(404); } => if (!$this->prop && $param) { abort(404); }
  if (hasAbort404 && firstParam) {
    const abortRe =
      /if\s*\(\s*!\s*(\$this->\w+)\s*\)\s*\{?\s*abort\s*\(\s*404\s*\)\s*;?\s*\}?/g;
    if (abortRe.test(body)) {
      abortRe.lastIndex = 0;
      body = body.replace(abortRe, function(_match, prop) {
        return "if (!" + prop + " && " + firstParam + ") {\n            abort(404);\n        }";
      });
      notes.push(
        "optional mount() abort(404) guarded by " + firstParam + " presence (embed tanpa param tidak lagi 404)"
      );
    }
  }

  if (notes.length === 0) return null;

  return {
    classCode: cls.slice(0, start) + body + cls.slice(end),
    notes,
  };
}

const mountFailGraceful = {
  id: "livewire-mount-fail-graceful",
  fields: ["classCode"],
  run(ctx) {
    if (!ctx || typeof ctx.classCode !== "string" || !ctx.classCode)
      return { ctx, changed: false };
    const r = softenOptionalMountFailures(ctx.classCode);
    if (!r) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

const classShapeGuards = [
  baseClass,
  visibility,
  renderMethod,
  validateOverride,
  baseApiStubs,
  nullableModelProps,
  routeCallNeutralize,
  paginateInRender,
  mountParamDefault,
  mountFailGraceful,
];

// Add missing `use App\Models\X;` imports for Eloquent models the class
// references by short name (ShortUrl::all(), ClickStat::paginate(), a typed
// property, or `new X`). Without the import PHP resolves the bare class under
// the component's own namespace and throws "Class 'App\Livewire\X' not found".
const modelImports = {
  id: "livewire-model-imports",
  fields: ["classCode"],
  run(ctx) {
    const knownModels = ctx.knownModels || [];
    let classCode = ctx.classCode;
    if (!classCode || !knownModels.length) return { ctx, changed: false };
    const added = [];
    for (const model of knownModels) {
      if (new RegExp(`use\\s+App\\\\Models\\\\${model}\\s*;`).test(classCode))
        continue;
      // Bare (unqualified) reference: not preceded by a backslash or word char,
      // followed by `::`, `(`, or a `$` (typed-property hint). FQN uses such as
      // \App\Models\X are intentionally skipped (they need no import).
      const used = new RegExp(
        `(?<![\\\\\\w])${model}\\b\\s*(?:::|\\(|\\$)`,
      ).test(classCode);
      if (!used) continue;
      added.push(model);
    }
    if (!added.length) return { ctx, changed: false };
    const useLines = added.map((m) => `use App\\Models\\${m};`).join("\n");
    const useMatches = [...classCode.matchAll(/^use\s+[^;]+;/gm)];
    if (useMatches.length) {
      const last = useMatches[useMatches.length - 1];
      const idx = last.index + last[0].length;
      classCode =
        classCode.slice(0, idx) + "\n" + useLines + classCode.slice(idx);
    } else {
      classCode = classCode.replace(
        /(namespace\s+[^;]+;)/,
        `$1\n\n${useLines}`,
      );
    }
    ctx.classCode = classCode;
    return {
      ctx,
      changed: true,
      notes: [`imported model(s): ${added.join(", ")}`],
    };
  },
};

// Drop public properties that shadow an iterated collection. Livewire's
// HandleComponents::getView() applies ->with($publicProperties) AFTER the
// render() view data, so an unassigned `public $users;` overrides
// `'users' => User::all()` with null and the view crashes with
// "foreach() argument must be of type array|object, null given".
const shadowProperties = {
  id: "livewire-shadow-properties",
  fields: ["classCode"],
  run(ctx) {
    const { publicProps, foreachVars } = computeViewDataSets(
      ctx.classCode,
      ctx.viewCode,
    );
    let classCode = ctx.classCode;
    const notes = [];
    for (const varName of foreachVars) {
      if (!publicProps.has(varName)) continue;
      if (new RegExp(`\\$this->${varName}\\b`).test(classCode)) continue; // property in use elsewhere
      const next = classCode.replace(
        new RegExp(
          `[ \\t]*public\\s+\\$${varName}\\s*(?:=\\s*null)?;[ \\t]*\\r?\\n`,
        ),
        "",
      );
      if (next !== classCode) {
        classCode = next;
        notes.push(`removed public $${varName} shadowing render() data`);
      }
    }
    ctx.classCode = classCode;
    return { ctx, changed: notes.length > 0, notes };
  },
};

// FIX #23 â€” a public property named exactly like a loop alias is injected into
// the view scope AFTER render() data, so every `$item->prop` inside the loop
// resolves to the (usually null / findOrNew) PROPERTY, not the iterator. The
// table renders blank cells with no error. `shadowProperties` cannot drop the
// property because `$this->item` is live in mount()/actions, so rename it to
// `current<Item>` in the class body instead â€” the view keeps using the alias.
const loopTargetShadowRename = {
  id: "livewire-loop-target-shadow-rename",
  fields: ["classCode", "viewCode"],
  run(ctx) {
    const { publicProps, loopTargets } = computeViewDataSets(
      ctx.classCode,
      ctx.viewCode,
    );
    let classCode = ctx.classCode;
    const notes = [];
    for (const name of loopTargets) {
      if (!publicProps.has(name)) continue;
      const studly = name.charAt(0).toUpperCase() + name.slice(1);
      // Rename EVERY property spelling in the class body: the `$name`
      // declaration/local use AND `->name` property access (`$this->name`).
      // All of them refer to the property, never to the loop alias â€” the view
      // keeps using the bare `$name` alias, which Livewire injects per row.
      const re = new RegExp(`\\$${name}\\b|->${name}\\b`, "g");
      const next = classCode.replace(re, (m) =>
        m.startsWith("$") ? `$current${studly}` : `->current${studly}`,
      );
      if (next !== classCode) {
        classCode = next;
        notes.push(`renamed shadowed property $${name} -> $current${studly}`);
      }
    }
    if (!notes.length) return { ctx, changed: false };
    ctx.classCode = classCode;
    return { ctx, changed: true, notes };
  },
};

// Supply any collection the view iterates that render() does not provide,
// from the matching model (`'users' => \App\Models\User::all()`), so the page
// can never 500 with "Undefined variable".
const renderDataSupply = {
  id: "livewire-render-data",
  fields: ["classCode"],
  run(ctx) {
    const { renderProvided, foreachVars } = computeViewDataSets(
      ctx.classCode,
      ctx.viewCode,
    );
    const knownModels = ctx.knownModels || [];
    const entries = [];
    for (const varName of foreachVars) {
      if (renderProvided.has(varName)) continue;
      const model = knownModels.find((md) => U.camelPlural(md) === varName);
      const php = model ? `\\App\\Models\\${model}::all()` : "collect([])";
      entries.push({ key: varName, php });
    }
    if (!entries.length) return { ctx, changed: false };
    const next = injectRenderData(ctx.classCode, ctx.kebabName, entries);
    if (next === ctx.classCode) return { ctx, changed: false };
    ctx.classCode = next;
    return {
      ctx,
      changed: true,
      notes: [
        `render() supplies ${entries.map((e) => "$" + e.key).join(", ")}`,
      ],
    };
  },
};

// Initialize typed public properties that are read before assignment.
// A `public SomeModel $x;` with no default and no mount() assignment makes
// render()/the view throw "Typed property ... must not be accessed before
// initialization". Model-typed props get `new Model()` in mount(); the rest
// get a nullable null default so the read yields null (then null-safe below).
const propertyInit = {
  id: "livewire-property-init",
  fields: ["classCode"],
  run(ctx) {
    const knownModels = ctx.knownModels || [];
    let classCode = ctx.classCode;
    const notes = [];
    let changed = false;
    const modelInits = [];
    // Typed public property WITHOUT a default value: `public ?SomeType $name;`.
    // Untyped `public $x;` is intentionally skipped (already defaults to null).
    const re =
      /public\s+(?:static\s+)?(\?)?\s*([A-Za-z_][A-Za-z0-9_\\]*)\s+\$(\w+)\s*;/g;
    let m;
    while ((m = re.exec(classCode))) {
      const type = m[2];
      const name = m[3];
      const shortType = type.split("\\").pop();
      // Skip if a REAL assignment exists (mount/constructor/action). An
      // assignment whose RHS still reads `$this->name` is NOT an init â€” the
      // property is still uninitialized at that moment (LinkedAnalyticsTable
      // pilot: `$this->shortUrl = ShortUrl::find($this->shortUrl->id)` died on
      // mount every reload). Null-out those self-reads, then heal the prop.
      // Extract the FULL statement `$this->name = ...;` â€” the terminator is
      // the first depth-0 `;` (a lazy `[^\s=]...;` would stop inside
      // `find(...;` hallucinations and shred the RHS).
      const lhsRe = new RegExp(`\\$this->${name}\\s*=\\s*`, "g");
      const assigns = [];
      let am;
      while ((am = lhsRe.exec(classCode))) {
        let depth = 0;
        let end = -1;
        for (
          let i = am.index + am[0].length;
          i < classCode.length && i - am.index < 600;
          i++
        ) {
          const c = classCode[i];
          if (c === "(" || c === "[" || c === "{") depth++;
          else if (c === ")" || c === "]" || c === "}") depth--;
          else if (c === ";" && depth <= 0) {
            end = i;
            break;
          }
        }
        if (end !== -1) assigns.push(classCode.slice(am.index, end + 1));
      }
      // RHS-only check: `$this->X = $this->X->id` is a self-read (fatal),
      // `$this->X = $form->x` is a real init (left alone).
      const isSelfRead = (a) => {
        const rhs = a.slice(a.indexOf("=") + 1);
        return rhs.includes(`$this->${name}`);
      };
      const selfReads = assigns.filter(isSelfRead);
      if (assigns.length > selfReads.length) continue; // a real init exists
      if (selfReads.length > 0) {
        for (const a of selfReads) {
          // Dead-by-construction (reads the uninitialized prop) â€” drop the
          // whole statement. If it is a block's ONLY body, keep a comment so
          // `if (...) { <stmt>; }` never becomes an empty invalid block.
          const after = classCode.slice(
            classCode.indexOf(a) + a.length,
            classCode.indexOf(a) + a.length + 40,
          );
          const isOnlyBody = /^[ \t]*\}/.test(after); // closer on SAME line
          const replacement = isOnlyBody
            ? `// self-read init of $${name} stripped`
            : "";
          classCode = classCode.replace(a, replacement);
          changed = true;
        }
        notes.push(`stripped self-read init of $${name}`);
      }
      const isModel =
        knownModels.includes(shortType) ||
        new RegExp(`use\\s+App\\\\Models\\\\${shortType};`).test(classCode);
      if (isModel) {
        // injectMountInits is NOT self-idempotent â€” skip if the init line
        // already exists (pipeline may run twice: reconcile + pre-heal).
        if (
          !new RegExp(
            `\\$this->${name}\\s*=\\s*new\\s+\\\\?App\\\\Models\\\\${shortType}`,
          ).test(classCode)
        ) {
          modelInits.push({ name, type: shortType });
        }
      } else {
        const declRe = new RegExp(
          `public\\s+(?:static\\s+)?\\??\\s*${type.replace(
            /\\/g,
            "\\\\",
          )}\\s+\\$${name}\\s*;`,
        );
        const next = classCode.replace(
          declRe,
          `public ?${type} $${name} = null;`,
        );
        if (next !== classCode) {
          classCode = next;
          changed = true;
          notes.push(`default null on typed $${name}`);
        }
      }
    }
    if (modelInits.length) {
      const next = injectMountInits(classCode, modelInits);
      if (next !== classCode) {
        classCode = next;
        changed = true;
        notes.push(
          `mount() initializes ${modelInits.map((i) => "$" + i.name).join(", ")}`,
        );
      }
    }
    ctx.classCode = classCode;
    return { ctx, changed, notes };
  },
};

// Define action methods the view invokes through Livewire event directives
// (wire:click="deleteShortUrl(...)", wire:submit="save", ...). When the LLM
// generates the Blade but omits the matching public method, the click throws
// "Unable to call component method" at request time. Inject a safe stub so the
// component never fatals; real logic comes from the prompt.
const actionMethods = {
  id: "livewire-action-stubs",
  fields: ["classCode"],
  run(ctx) {
    const { classCode: input, viewCode } = ctx;
    if (!input || !viewCode) return { ctx, changed: false };
    const EVENT =
      "(?:click|submit|change|input|keydown|keyup|keypress|focus|blur|action|request|dblclick|mouseenter|mouseleave|mousedown|mouseup)";
    const dirRe = new RegExp(
      `wire:${EVENT}(?:\\.[\\w-]+)*\\s*=\\s*"([^"]*)"`,
      "g",
    );
    const needed = new Set();
    let dm;
    while ((dm = dirRe.exec(viewCode))) {
      // The invoked component method is the leading identifier of the value.
      // `$refresh`, `$emit(...)`, `$dispatch(...)` start with `$` and are skipped.
      const im = /^\s*([A-Za-z_]\w*)\s*\(?/.exec(dm[1]);
      if (!im) continue;
      const name = im[1];
      if (name === "if" || name === "true" || name === "false") continue;
      needed.add(name);
    }
    let classCode = input;
    const added = [];
    const skipped = [];
    for (const name of needed) {
      // Stub bernama tabrak-base-API = fatal boot (lihat LIVEWIRE_BASE_API).
      if (LIVEWIRE_BASE_API.has(name)) {
        skipped.push(name);
        continue;
      }
      if (new RegExp(`function\\s+${name}\\s*\\(`).test(classCode)) continue;
      added.push(name);
    }
    if (!added.length) {
      if (skipped.length) {
        return {
          ctx,
          changed: false,
          notes: [`skipped base-API action stub(s): ${skipped.join(", ")}`],
        };
      }
      return { ctx, changed: false };
    }
    const stubs = added
      .map(
        (n) =>
          `\n    public function ${n}()\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }\n`,
      )
      .join("");
    const lastBrace = classCode.lastIndexOf("}");
    if (lastBrace === -1) return { ctx, changed: false };
    classCode =
      classCode.slice(0, lastBrace) + stubs + classCode.slice(lastBrace);
    ctx.classCode = classCode;
    return {
      ctx,
      changed: true,
      notes: [
        `stubbed missing action(s): ${added.join(", ")}` +
          (skipped.length
            ? `; skipped base-API stub(s): ${skipped.join(", ")}`
            : ""),
      ],
    };
  },
};

// â”€â”€ FIX #27 â€” wire:model binding â†” public property â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// A view binds `wire:model="shortUrl"` but the component declares `$shortCode`
// (LLM naming drift). Livewire then warns "property does not exist" and the
// typed value is dropped on every round-trip (snapshot shows `shortCode:""`),
// so Save persists an empty row. Deterministic heal: for each bound name that
// is not a declared property, alias it to the closest existing WRITABLE scalar
// property (not a loop alias, similar name); only when there is no safe
// candidate do we declare a fresh public property so Livewire can track it.
function declaredPropNames(classCode) {
  const names = new Set();
  let pm;
  const re =
    /public\s+(?:\?\s*)?(?:readonly\s+)?(?:[A-Za-z_\\][\w\\]*\s+)?\$(\w+)/g;
  while ((pm = re.exec(classCode))) names.add(pm[1]);
  return names;
}

function scalarPropType(classCode, name) {
  const re = /public\s+(\??[A-Za-z_][\w\\]*)?\s\$(\w+)\s*(?:=[^;]*)?;/g;
  let dm;
  while ((dm = re.exec(classCode))) {
    if (dm[2] === name) {
      return dm[1] ? dm[1].replace(/^\?/, "") : "";
    }
  }
  return "";
}

// Tokenize a camelCase/snake_case identifier into lowercase words
// ("shortCode" -> ["short","code"]). Used by both the wire:model binder and
// the stub-alias matcher to compare what two names are ABOUT.
function splitIdent(s) {
  return String(s)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((t) => t.toLowerCase())
    .filter(Boolean);
}

// CRUD verb synonyms â€” an action stub named with one of these delegates to the
// real method named with another in the SAME group (`submitShortUrl`â†’`save`).
const SYNONYM_GROUPS = [
  ["save", "submit", "store", "add", "create", "insert", "persist"],
  ["edit", "update", "modify", "change"],
  ["delete", "remove", "destroy", "erase"],
  ["view", "show", "display", "open"],
  ["refresh", "reset", "reload", "clear", "sync"],
];

function tokensRelatedBySynonym(a, b) {
  for (const grp of SYNONYM_GROUPS) {
    if (grp.includes(a) && grp.includes(b) && a !== b) return true;
  }
  return false;
}

// Pick the declared property whose name is most related to `name`: shared
// synonym verb wins, then shared token, then longest common prefix, then
// shorter name. Returns null when nothing is clearly related (caller then
// declares a fresh property). Used by FIX #27.
function bestRelatedName(name, candidates) {
  const nameToks = splitIdent(name);
  let best = null;
  let bestScore = -1;
  for (const cand of candidates) {
    const candToks = splitIdent(cand);
    let score = 0;
    for (const nt of nameToks) {
      for (const ct of candToks) {
        if (nt === ct) score += 2;
        else if (tokensRelatedBySynonym(nt, ct)) score += 4;
      }
    }
    if (score === 0) continue; // unrelated -> not a safe alias
    if (cand.toLowerCase() === name.toLowerCase()) score += 5;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

const wireModelProps = {
  id: "livewire-wire-model-props",
  fields: ["classCode", "viewCode"],
  run(ctx) {
    const { classCode: input, viewCode } = ctx;
    if (!input || !viewCode) return { ctx, changed: false };
    const names = new Set();
    let m;
    const re = /wire:model(?:\.[a-z]+)*\s*=\s*["']([^"']+)["']/g;
    while ((m = re.exec(viewCode))) {
      const n = m[1].trim().split(".")[0];
      if (/^[A-Za-z_]\w*$/.test(n)) names.add(n);
    }
    if (!names.size) return { ctx, changed: false };
    const { loopTargets } = computeViewDataSets(input, viewCode);
    let classCode = input;
    let view = viewCode;
    const notes = [];
    const declared = declaredPropNames(classCode);
    for (const name of names) {
      if (declared.has(name)) continue;
      const eligible = [...declared].filter((cand) => {
        if (loopTargets.has(cand)) return false; // a loop alias, not state
        const t = scalarPropType(classCode, cand);
        return !t || /^(string|int|float|bool|array)$/i.test(t); // skip model-typed
      });
      const best = bestRelatedName(name, eligible);
      if (best) {
        view = view.replace(
          new RegExp(`(wire:model(?:\.[a-z]+)*)\s*=\s*["']${name}["']`, "g"),
          `$1="${best}"`,
        );
        notes.push(`wire:model "${name}" â†’ $${best}`);
      } else {
        const lastBrace = classCode.lastIndexOf("}");
        if (lastBrace === -1) continue;
        classCode =
          classCode.slice(0, lastBrace) +
          `    public $${name} = '';

` +
          classCode.slice(lastBrace);
        declared.add(name);
        notes.push(`declared public $${name}`);
      }
    }
    if (!notes.length) return { ctx, changed: false };
    ctx.classCode = classCode;
    ctx.viewCode = view;
    return { ctx, changed: true, notes };
  },
};

// â”€â”€ FIX #28a â€” empty action stub â†’ real method alias â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// The `actionMethods` guard stubs any wire-invoked method missing from the
// class with an EMPTY body (`// TODO: action invoked ...`). When the class
// already has a real method for the same verb (`save()` behind
// `wire:submit="submitShortUrl"`), the empty stub silently no-ops the button
// (the "Save does nothing" complaint). Fill the stub body to delegate to the
// matching real method, forwarding args. Idempotent: a delegated body no longer
// carries the TODO marker.
const STUB_MARKER = "action invoked by a wire directive";
// FIX#51 — gate helper: any zero-arg method whose whole body is a bare
// `$this->y()` call. Cheap pre-test so marker-less legacy artifacts still
// enter the pipeline (the per-method pass below does the real analysis).
const BARE_DELEG_GATE =
  /function\s+\w+\s*\(\s*\)\s*\{\s*return\s+\$this->\w+\(\);\s*\}/;
const LW_LIFECYCLE = new Set([
  "render",
  "mount",
  "updated",
  "updated ",
  "dehydrate",
  "hydrate",
  "boot",
  "booted",
  "fill",
]);

// A stub delegates to a real method only when EXACTLY ONE non-lifecycle,
// non-stub method shares a CRUD synonym group with the stub name
// (`submitShortUrl` -> `save`). Ambiguity (2+ candidates) declines.
// FIX#51 — targets WITH parameters are eligible again (`delete($id)` behind
// `deleteShortUrl($id)`); the old `|| o.params` reject made every row-scoped
// CRUD stub inert. Safety now comes from param-name intersection: a stub may
// only forward variables the target actually declares. Visibility is required
// so anonymous closures/`view()` call-sites never enter the candidate set.
function findSynonymTarget(stubName, methods, exclude = null) {
  const stubToks = splitIdent(stubName);
  const matches = new Set();
  for (const o of methods) {
    if (o.name === stubName) continue;
    if (o.stub) continue;
    if (exclude && exclude.has(o.name)) continue;
    if (!o.declared) continue;
    const low = o.name.toLowerCase();
    if (LW_LIFECYCLE.has(low)) continue;
    for (const st of stubToks) {
      for (const rt of splitIdent(o.name)) {
        if (st === rt || tokensRelatedBySynonym(st, rt)) {
          matches.add(o.name);
        }
      }
    }
  }
  return matches.size === 1 ? [...matches][0] : null;
}

function stubActionAlias(code) {
  if (!code) return { code, aliased: [] };
  // FIX#51 — self-repair: the OLD splice bug wrote the delegation INSIDE the
  // `// TODO` comment line (`// TODO: return $this->x(); in the component
  // view.`), leaving a method that contains the marker but executes nothing.
  // Normalize those back to a clean stub body so the real delegation below
  // replaces them, and so they are correctly classified as stubs (not
  // eligible alias targets). Runs BEFORE the marker gate because the corrupted
  // form no longer carries the marker text itself.
  code = code.replace(
    /\/\/\s*TODO:\s*return \$this->[\w]+\([^\n]*?\);\s*in the component view\./g,
    "// TODO: action invoked by a wire directive in the component view.",
  );
  if (!code.includes(STUB_MARKER) && !BARE_DELEG_GATE.test(code))
    return { code, aliased: [] };
  // FIX#51 — stub shapes recognized: (a) the canonical TODO-comment body, and
  // (b) a bare no-arg delegation `function x() { return $this->y(); }` left by
  // a previous (pre-signature-sync) patch run — provably dead code whenever
  // `y` takes arguments (PHP 8 ArgumentCountError), so re-wiring it is a safe
  // self-repair even when the marker text is long gone. (b) is detected
  // per-method (never via a global rewrite) so a HAND-WRITTEN zero-arg
  // delegate is left untouched (no-op skip below).
  // A method is a STUB iff a marker literal sits INSIDE its own [start,end)
  // range. A forward-only regex wrongly claims every method that precedes the
  // single marker, so bound each method by the NEXT declaration instead.
  // FIX#51 — keep the line-anchored declaration shape (`\n{0,2}` + 4-space
  // indent + required visibility): a loose `\bfunction\s+\w+\(` also matches
  // call-site helpers like `return view(...)` once the params filter is
  // removed, polluting the synonym candidate set (`view` is a synonym of
  // `show`) and corrupting stub bodies.
  const declRe =
    /\n{0,2}[ \t]{2,}(?:public|protected|private)[ \t]+function[ \t]+(\w+)[ \t]*\(([^)]*)\)/g;
  const list = [];
  let d;
  while ((d = declRe.exec(code)))
    list.push({ name: d[1], params: d[2].trim(), start: d.index });
  const markerIdxs = [];
  for (
    let s = code.indexOf(STUB_MARKER);
    s !== -1;
    s = code.indexOf(STUB_MARKER, s + 1)
  )
    markerIdxs.push(s);
  const methods = list.map((m, i) => ({
    name: m.name,
    params: m.params,
    start: m.start,
    end: i + 1 < list.length ? list[i + 1].start : code.length,
  }));
  const stubNames = new Set();
  const bareDelegate = new Map(); // stub name -> method it already calls
  for (const m of methods) {
    if (markerIdxs.some((p) => p >= m.start && p < m.end)) {
      stubNames.add(m.name);
      continue;
    }
    // shape (b): bare no-arg delegation `x() { return $this->y(); }` — capture
    // `y` so the wiring pass can keep the existing delegate (only its
    // signature/args get repaired). Comment-only bodies without a marker are
    // NOT stubs: they are ordinary hand-written methods.
    const bareM = code
      .slice(m.start, m.end)
      .match(
        new RegExp(
          "function\\s+" +
            m.name +
            "\\s*\\(\\s*\\)\\s*\\{\\s*return\\s+\\$this->(\\w+)\\(\\);\\s*\\}",
        ),
      );
    if (bareM) {
      stubNames.add(m.name);
      bareDelegate.set(m.name, bareM[1]);
    }
  }
  const candidates = methods.map((m) => ({
    name: m.name,
    params: m.params,
    declared: true,
    stub: stubNames.has(m.name),
  }));
  let out = code;
  const aliased = [];
  const wiredStubs = new Set(); // stub names already given a real body
  for (const name of stubNames) {
    // FIX#51 — never delegate a stub onto ANOTHER stub (raw or already-used
    // as a this-pass stub); that produces a dead call chain, not a wiring.
    // Real methods stay shareable (two stubs may both delegate to save()).
    // A bare-delegation stub KEEPS its existing delegate when that names a
    // declared non-stub method — synonym search would be a downgrade.
    let target = null;
    const kept = bareDelegate.get(name);
    if (kept) {
      const kc = candidates.find((c) => c.name === kept && !c.stub);
      if (kc) target = kept;
    }
    if (!target) target = findSynonymTarget(name, candidates, wiredStubs);
    if (!target) continue;
    const sm = methods.find((m) => m.name === name);
    const tm = methods.find((m) => m.name === target);
    // FIX#51 — forward the stub's own arguments into the delegate call, but
    // only variables the target declares (PHP 8 throws ArgumentCountError on
    // unknown/named-mismatch args). Stub without params keeps the bare call.
    let callArgs = "";
    if (sm && sm.params && tm && tm.params) {
      const targetVars = new Set(
        (tm.params.match(/\$\w+/g) || []).map((v) => v.slice(1)),
      );
      const stubVars = (sm.params.match(/\$(\w+)/g) || []).map((v) =>
        v.slice(1),
      );
      const forward = stubVars.filter((v) => targetVars.has(v));
      if (forward.length === stubVars.length && forward.length)
        callArgs = forward.map((v) => "$" + v).join(", ");
    }
    // Replace the WHOLE stub body (braces + TODO comment) with a real
    // delegation. The previous marker-offset splice wrote `return ...;`
    // INSIDE the `// TODO` line comment — syntactically dead code that kept
    // the button inert (the "Delete does nothing" symptom).
    // FIX#51 — signature sync: the view calls the stub name with the target's
    // argument (`wire:click="deleteShortUrl({{ $s->id }})"` -> `delete($id)`).
    // A param-less stub delegating to a parameterised target would throw
    // ArgumentCountError on click, so it adopts the target's parameter list.
    const bodyRe = new RegExp(
      "((?:public|protected|private)\\s+function\\s+" +
        name +
        "\\s*\\()([^)]*)(\\)\\s*\\{)\\s*(?:(?://[^\\n]*(?:\\s*//[^\\n]*)*)|return\\s+\\$this->\\w+\\(\\);)\\s*\\}",
    );
    const mBody = bodyRe.exec(out);
    if (!mBody) continue;
    const stubSig = mBody[2].trim();
    const finalSig = stubSig || (tm && tm.params) || "";
    // FIX#51 — no-op guard: a hand-written `x() { return $this->y(); }` where
    // y also takes no arguments is VALID PHP — leave it untouched.
    if (bareDelegate.get(name) === target && !finalSig && !(tm && tm.params))
      continue;
    if (!stubSig && finalSig) {
      // stub param-less, target parameterised -> forward the adopted vars
      callArgs = (finalSig.match(/\$\w+/g) || []).join(", ");
    }
    out =
      out.slice(0, mBody.index) +
      mBody[1] +
      finalSig +
      mBody[3] +
      "\n        return $this->" +
      target +
      "(" +
      callArgs +
      ");\n    }" +
      out.slice(mBody.index + mBody[0].length);
    aliased.push(`${name}\u2192${target}(${callArgs})`);
    wiredStubs.add(name);
  }
  return { code: out, aliased };
}

const stubAlias = {
  id: "livewire-stub-action-alias",
  fields: ["classCode"],
  run(ctx) {
    const { code, aliased } = stubActionAlias(ctx.classCode);
    if (!aliased.length) return { ctx, changed: false };
    ctx.classCode = code;
    return {
      ctx,
      changed: true,
      notes: [`stub action(s) delegated to real method: ${aliased.join(", ")}`],
    };
  },
};

// â”€â”€ FIX #28b â€” wire inert CRUD buttons â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Table rows ship plain `<button>View/Delete</button>` with no `wire:click`,
// so they do nothing. Bind them to a component method by intent keyword. Delete
// is the one verb we can make WORK deterministically: synthesize a safe
// `delete($id)` that finds the loop's model and removes it (reusing an existing
// zero-arg method only when it is a stub we can fill). Other verbs bind to an
// EXISTING zero-arg method only (never synthesize an action whose persistence
// we cannot infer), so a click at least reaches real code instead of a no-op.
const CRUD_INTENTS = {
  delete: "delete",
  remove: "delete",
  view: "view",
  show: "view",
  edit: "edit",
  update: "edit",
  new: "new",
  create: "new",
  add: "new",
  reset: "reset",
  clear: "reset",
  refresh: "reset",
};

function buttonInnerLabel(html) {
  const openEnd = html.indexOf(">");
  if (openEnd === -1) return "";
  const after = html.slice(openEnd + 1);
  const nextTag = after.indexOf("<");
  const text = nextTag === -1 ? after : after.slice(0, nextTag);
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function wireCrudButtons(classCode, viewCode, ctx = {}) {
  if (!classCode || !viewCode) return { classCode, viewCode, notes: [] };
  const notes = [];
  const knownModels = ctx.knownModels || [];
  const { loopTargets } = computeViewDataSets(classCode, viewCode);
  const alias = [...loopTargets][0] || null;
  let view = viewCode;
  let cls = classCode;
  const btnRe = /<button[\s\S]*?>[\s\S]*?<\/button>/gi;
  const pending = [];
  let bm;
  while ((bm = btnRe.exec(viewCode))) {
    const full = bm[0];
    if (/\bwire:/i.test(full) || /\bonclick\s*=/i.test(full)) continue;
    const label = buttonInnerLabel(full);
    if (!label) continue;
    const first = label.split(/\s+/)[0];
    const action = CRUD_INTENTS[first];
    if (!action) continue;
    pending.push({ full, action, alias });
  }
  if (!pending.length) return { classCode, viewCode, notes: [] };

  let injectedDelete = false;
  for (const p of pending) {
    if (p.action === "delete") {
      if (!alias) continue; // cannot target a row safely
      const modelName =
        knownModels.find((md) => U.camelPlural(md) === alias) ||
        knownModels.find((md) => md.toLowerCase() === alias.toLowerCase()) ||
        toStudlyCase(alias);
      const modelFqn = /^[A-Za-z\\]/.test(modelName)
        ? modelName
        : `\\App\\Models\\${modelName}`;
      if (!/function\s+delete\s*\(/.test(cls)) {
        if (!injectedDelete) {
          const lastBrace = cls.lastIndexOf("}");
          if (lastBrace === -1) continue;
          const method = `\n    public function delete($id)\n    {\n        $row = ${modelFqn}::find($id);\n        if ($row) {\n            $row->delete();\n        }\n        return redirect()->back();\n    }\n`;
          cls = cls.slice(0, lastBrace) + method + cls.slice(lastBrace);
          injectedDelete = true;
          notes.push(`synthesized delete($id) on ${modelName}`);
        }
      }
      const withClick = `wire:click="delete({{ $${alias}->id }})"`;
      view = view.replace(
        p.full,
        p.full.replace(/<button/, `<button ${withClick}`),
      );
      continue;
    }
    // Non-delete: bind ONLY to an existing zero-arg method (no synthesis).
    const exists = new RegExp(`function\\s+${p.action}\\s*\\(\\s*\\)`).test(
      cls,
    );
    if (!exists) continue;
    const withClick = `wire:click="${p.action}"`;
    view = view.replace(
      p.full,
      p.full.replace(/<button/, `<button ${withClick}`),
    );
    notes.push(`wired ${p.action} button`);
  }
  if (view === viewCode && cls === classCode)
    return { classCode, viewCode, notes: [] };
  return { classCode: cls, viewCode: view, notes };
}

const crudButtonWiring = {
  id: "livewire-crud-button-wiring",
  fields: ["classCode", "viewCode"],
  run(ctx) {
    const r = wireCrudButtons(ctx.classCode, ctx.viewCode, ctx);
    if (!r.notes.length) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    ctx.viewCode = r.viewCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── FIX#57 — wired action dengan metode yang TIDAK ADA ══════════════════
// regen #28 QA-E (G1): short-url-table punya `<a wire:click="redirect({{ $id }})">`
// tetapi kelas ShortUrlTable tidak punya method `redirect` — Livewire __call()
// diam-diam gagal, tombol mati total (berbeda dari guard FIX#28b yang hanya
// menyentuh <button> TANPA wire:). Guard ini memindai SEMUA pemanggilan aksi
// wire:click/wire:submit/wire:keydown ber-argumen di view; untuk nama yang
// tidak ada di kelas, sintesis metode bernilai-nalar:
//   • redirect($id) -> redirect()->to($row->URL) — kolom URL dari blueprint.schema
//     (regex url|href|link), fallback kolom string pertama, lalu back().
//   • view/show($id) -> $this->selectedId = $id (gaya tableRowActions FIX#30c).
//   • lainnya -> stub public ber-TODO (bisa didelegasi stubActionAlias FIX#51).
// Batas aman: NAMA lifecycle (mount/render/boot…) tidak disentuh; nama di
// LIVEWIRE_BASE_API hanya disintesis bila ber-param (nol-arg = tabrakan
// signature fatal — itu ranah baseApiStubs). Idempoten: method sudah ada ->
// regex function-tidak-cocok -> pass kedua no-op.
function ensureWiredActions(classCode, viewCode, ctx = {}) {
  const cls = String(classCode || "");
  let view = String(viewCode || "");
  // FIX#57b — argumen echo Blade TANPA kutip (`wire:click="show({{ $id }})")
  // dirender jadi `show(8b61…)` di JS Livewire = SyntaxError -> tombol mati
  // SEBELUM request dikirim (verifikasi live QA-F). Bungkus ekspresi dengan
  // kutip single: '$id' tetap koheren utk find()/route-binding Laravel.
  const echoed = view.replace(
    /(wire:(?:click|submit|keydown)(?:\.[\w-]+)*\s*=\s*["'][^"']*?)\{\{([^{}]*?)\}\}/g,
    "$1'{{$2}}'",
  );
  if (echoed !== view) view = echoed;
  if (
    !cls ||
    !view ||
    !/wire:(click|submit|keydown)(?:\.[\w-]+)*\s*=\s*["'][a-zA-Z_]\w*\s*\(/.test(
      view,
    )
  )
    return { classCode, viewCode, notes: [] };
  const calls = new Map();
  const callRe =
    /wire:(?:click|submit|keydown)(?:\.[\w-]+)*\s*=\s*["']([a-zA-Z_]\w*)\s*\(([^)]*)\)/g;
  let cm;
  while ((cm = callRe.exec(view))) {
    if (!calls.has(cm[1])) calls.set(cm[1], cm[2].trim().length > 0);
  }
  // Nama method terdeklarasi — membership EXACT, bukan regex prefix: tanpa
  // ini `redirect` akan cocok sebagai prefix `redirectRow(` dan mengundang
  // sintesis ganda pada pass kedua (idempotensi rusak).
  const declared = new Set(
    [...cls.matchAll(/function\s+(\w+)\s*\(/g)].map((dm) => dm[1]),
  );
  const missing = [...calls.keys()].filter((n) => !declared.has(n));
  if (!missing.length)
    return view === viewCode
      ? { classCode, viewCode, notes: [] }
      : { classCode, viewCode: view, notes: ["quoted Blade-echo wire args"] };
  const RESERVED = new Set([
    "mount",
    "render",
    "boot",
    "booted",
    "updated",
    "dehydrate",
    "hydrate",
    "messages",
    "rules",
  ]);
  // Model utama: impor App\Models nyata di kelas, else arkipe nama-komponen.
  const imp = cls.match(/^use\s+\\?App\\Models\\(\w+);/m);
  let modelName = imp ? imp[1] : null;
  if (!modelName) {
    modelName =
      pickArchetypeModel(
        ctx.kebabName || ctx.className || "",
        ctx.knownModels || [],
      ) || null;
  }
  if (!modelName) {
    const aliasM = view.match(/@(?:foreach|forelse)\s*\(\s*\$(\w+)\s+as/m);
    if (aliasM) modelName = toStudlyCase(aliasM[1]);
  }
  if (!modelName) return { classCode, viewCode, notes: [] };
  const shortName = modelName.split("\\").pop();
  const modelFqn = /^App\\Models/.test(modelName)
    ? `\\${modelName}`
    : `\\App\\Models\\${modelName}`;
  // Kolom URL utk redirect(): blueprint.schema dulu, lalu kolom string pertama,
  // lalu referensi ->col_url di view/kelas (regex kata 'url').
  let urlCol = null;
  let strCol = null;
  try {
    const cols = columnsFromBlueprint(ctx.projectPath || "", shortName);
    const urlLike = cols.find((c) =>
      /url|href|link|destination|target/i.test(c.name),
    );
    urlCol = urlLike ? urlLike.name : null;
    const str = cols.find(
      (c) =>
        /^(string|text)$/.test(c.baseType) && !/^(id|.*_token)$/i.test(c.name),
    );
    strCol = str ? str.name : null;
  } catch (_) {}
  if (!urlCol) {
    const ref =
      view.match(/\$\w+->([a-z_]*url[a-z_]*)/i) ||
      cls.match(/['"]([a-z_]*url[a-z_]*)['"]/i);
    urlCol = ref ? ref[1] : strCol;
  }
  let out = cls;
  let viewOut = view;
  const added = [];
  for (const name of missing) {
    if (RESERVED.has(name)) continue;
    // Nol-arg pada base API (redirect() tanpa param) = tabrakan signature -> skip.
    if (LIVEWIRE_BASE_API.has(name) && !calls.get(name)) continue;
    // Nama yang ADA di base API (redirect($url,$navigate)) tidak boleh
    // dideklarasi ulang — PHP fatal "Declaration of X::redirect($id) must be
    // compatible" saat autoload. Sintesis dengan nama aman <name>Row() +
    // rewrite pemanggilan wire:click di view agar menunjuk method baru.
    const collided = LIVEWIRE_BASE_API.has(name);
    const meth = collided ? `${name}Row` : name;
    let method = null;
    if (name === "redirect") {
      method = urlCol
        ? `    public function ${meth}(${"$id"})\n    {\n        ${"$row"} = ${modelFqn}::find(${"$id"});\n        if (${"$row"}) {\n            return redirect()->to(${"$row"}->${urlCol});\n        }\n        return redirect()->back();\n    }`
        : `    public function ${meth}(${"$id"})\n    {\n        return redirect()->back();\n    }`;
    } else if (name === "view" || name === "show") {
      method = `    public ${"$selectedId"} = null;\n\n    public function ${meth}(${"$id"})\n    {\n        ${"$this"}->selectedId = ${"$id"};\n    }`;
      if (/^\s{4}public\s+\$selectedId/m.test(out)) {
        // properti sudah ada -> hanya method-nya
        method = `    public function ${meth}(${"$id"})\n    {\n        ${"$this"}->selectedId = ${"$id"};\n    }`;
      }
    } else {
      method = `    public function ${meth}(${"$id"})\n    {\n        // TODO: action invoked by a wire directive in the component view.\n    }`;
    }
    out = out.replace(/(\n\s*\})\s*$/, `\n${method}\n$1`);
    if (collided && meth !== name) {
      // rewrite HANYA di dalam atribut wire:directive (bukan body JS/PHP)
      viewOut = viewOut.replace(
        new RegExp(
          `(wire:(?:click|submit|keydown)(?:\\.[\\w-]+)?\\s*=\\s*["'])${name}\\s*\\(`,
          "g",
        ),
        `$1${meth}(`,
      );
    }
    added.push(`${meth}($id)${collided ? ` <- rewrite ${name}` : ""}`);
  }
  if (!added.length) return { classCode, viewCode, notes: [] };
  return {
    classCode: out,
    viewCode: viewOut,
    notes: [
      `synthesized dead wired action(s) on ${shortName}: ${added.join(", ")}`,
    ],
  };
}

const wiredActions = {
  id: "livewire-wired-action-methods",
  fields: ["classCode", "viewCode", "kebabName", "knownModels", "projectPath"],
  run(ctx) {
    const r = ensureWiredActions(ctx.classCode, ctx.viewCode, ctx);
    if (!r.notes.length) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    ctx.viewCode = r.viewCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── AUDIT#61 — eager-load relasi hantu ────────────────────────────────
// Komponen hasil generator memanggil `ShortUrl::with('clicks',
// 'clickStat.ip_address', 'redirectRule')` padahal model hanya punya relasi
// user() — `clicks` justru nama kolom integer. RelationNotFoundException =
// 500 telak di halaman detail (audit eksternal P0 #2). Guard deterministik:
// untuk tiap argumen `with(...)`, ambil model receivers (impor App\Models
// pertama di kelas) dan cek relasi: method nama-sama ADA di file model ->-
// pertahankan. Tidak ada -> buang argumennya dari with(); bila satu-satunya
// argumen, entire `->with(...)` chain dihapus. Idempoten: argumen hantu sudah
// habis -> no-op. Tidak pernah menghapus with() yang seluruhnya valid.
function stripGhostEagerLoads(classCode, ctx = {}) {
  const cls = String(classCode || "");
  if (!/->with\s*\(/.test(cls) && !/::with\s*\(/.test(cls))
    return { classCode, notes: [] };
  const imp = cls.match(/^use\s+\\?App\\Models\\(\w+);/m);
  if (!imp) return { classCode, notes: [] };
  const modelName = imp[1];
  let modelSrc = "";
  try {
    const fs = require("fs");
    const p = require("path").join(
      ctx.projectPath || "",
      "app",
      "Models",
      modelName + ".php",
    );
    if (fs.existsSync(p)) modelSrc = fs.readFileSync(p, "utf8");
  } catch (_) {}
  if (!modelSrc) return { classCode, notes: [] };
  const declared = new Set(
    [...modelSrc.matchAll(/function\s+(\w+)\s*\(/g)].map((m) => m[1]),
  );
  const removed = [];
  const withCallRe = /(?:->|::)with\s*\(([^)]*)\)/g;
  const out = cls.replace(withCallRe, (whole, inner) => {
    const lead = whole.startsWith("->") ? "->with(" : "::with(";
    // Generator selalu membuat relasi dengan petik SATU ('rel'). Regex
    // backreference /(['"])(...)\1/ gagal di V8 (grup2 rakus makan kutup
    // penutup -> args kosong), jadi pakai ekstraktor petik-satu deterministik.
    const args = [...inner.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    if (!args.length) return whole;
    const keep = args.filter((r0) => declared.has(r0.split(".")[0]));
    if (keep.length === args.length) return whole;
    args.filter((r0) => !keep.includes(r0)).forEach((g) => removed.push(g));
    if (!keep.length) {
      // Static `Model::with(hantu)` -> `Model::query()` BUKAN string kosong.
      // Menghapus `::with(...)` saja meninggalkan `Model` telanjang yang
      // di-include `->where()` dibaca PHP sebagai konstanta tak terdefinisi
      // ("Undefined constant App\Livewire\ShortUrl") -> 500. `::query()` menjaga
      // kelas jadi Resolver + rantai ->* valid. `whole` termakan penuh (termasuk
      // ')' penutup) jadi pengganti harus `::query()` tertutup. Chain instance
      // `->with()` -> '' (sisa pemanggil instance tetap valid ->first() dll).
      return whole.startsWith("::") ? "::query()" : "";
    }
    return lead + keep.map((k) => `'${k}'`).join(", ") + ")";
  });
  if (!removed.length) return { classCode, notes: [] };
  return {
    classCode: out.replace(/[ \t]+(\r?\n)/g, "$1"),
    notes: [
      `stripped ghost eager-load(s) on ${modelName}: ${[...new Set(removed)].join(", ")}`,
    ],
  };
}

const ghostEagerLoadGuard = {
  id: "livewire-ghost-eager-load",
  fields: ["classCode", "projectPath"],
  run(ctx) {
    const r = stripGhostEagerLoads(ctx.classCode, ctx);
    if (!r.notes.length) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// ── AUDIT#62 — higienitas form CRUD terhadap kolom non-input ────────────
// Form generator LLM memetakan SEMUA kolom schema jadi field teks, termasuk
// yang bukan-masukan-user: counter (`clicks` yang bisa dikarang bebas),
// timestamp Eloquent (`created_at` diketik manual), data trafik server
// (`ip_address`/`user_agent`/`referer`), dan kolom yang tidak ada di tabel
// sama sekali (`user_id` di click_stats = QueryException 500 saat save).
// Audit eksternal P1. Guard deterministik, khusus komponen FORM (view berisi
// <form>/wire:submit atau kelas punya save()+::create):
//   1) kolom buang = auto-managed/tidak ada di schema -> hapus properti,
//      entri data ['col' => ...], atur validate 'col' => ..., baris reset,
//      dan input bound di view.
//   2) FK foreignId:constrained yang tidak disuplai -> resolver "latest".
//   3) kolom slug string:unique yang disuplai form -> auto-generate bila
//      kosong (Str via FQN, tanpa impor baru).
// Idempoten: pass-2 sudah bersih -> no-op.
let _fhSchemaCache = {};
function formHygieneSchema(projectPath) {
  if (!projectPath) return null;
  try {
    const p = require("path").join(projectPath, "NEXUS_BLUEPRINT.json");
    const mt = require("fs").statSync(p).mtimeMs;
    const ck = `${projectPath}::${mt}`;
    if (!_fhSchemaCache[ck]) {
      const raw = JSON.parse(require("fs").readFileSync(p, "utf8"));
      const sc = raw.schema || {};
      if (sc.ShortUrl) {
        if (!sc.ShortUrl.short_code) sc.ShortUrl.short_code = "string:unique";
        if (!sc.ShortUrl.original_url) sc.ShortUrl.original_url = "text";
      }
      _fhSchemaCache[ck] = sc;
    }
    return _fhSchemaCache[ck];
  } catch (_) {
    return null;
  }
}

const FH_AUTO_RE =
  /^(created_at|updated_at|deleted_at|remember_token|.*_token|password.*|ip_address|user_agent|referer|clicks|hits|visits|views)$/i;

function camelOf(s) {
  return String(s).replace(/_([a-z0-9])/g, (m, c) => c.toUpperCase());
}

function snakeOf(s) {
  return String(s)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

function ensureFormHygiene(classCode, viewCode, ctx = {}) {
  const cls = String(classCode || "");
  const view = String(viewCode || "");
  const isFormView = /<form\b|wire:submit/i.test(view);
  const hasSaveCreate =
    /function\s+save[\s\S]*?::create\s*\(/.test(cls) ||
    /function\s+(store|create)[\s\S]*?::create\s*\(/.test(cls);
  if (!hasSaveCreate && !isFormView) return { classCode, viewCode, notes: [] };
  const imp = cls.match(/^use\s+\\?App\\Models\\(\w+);/m);
  const schema = ctx.schema || formHygieneSchema(ctx.projectPath || "");
  if (!imp || !schema || !schema[imp[1]])
    return { classCode, viewCode, notes: [] };
  const modelName = imp[1];
  const cols = schema[modelName];
  const known = Object.keys(cols);
  const notes = [];
  // 1) pemetaan kolom-nyata -> properti. KEY data (['col' => $this->prop])
  // dan atur validate adalah nama kolom snake; properti kelas camelCase
  // DINORMALKAN (shortCode -> short_code) supaya tidak salahanggap hantu.
  const colToProp = new Map();
  for (const m of cls.matchAll(
    /['"]([a-z][a-z0-9_]*)['"]\s*=>\s*\$this\->([a-zA-Z]\w*)/g,
  ))
    if (!colToProp.has(m[1])) colToProp.set(m[1], m[2]);
  const suppliedCols = new Set();
  for (const m of cls.matchAll(/['"]([a-z][a-z0-9_]*)['"]\s*=>/g))
    suppliedCols.add(m[1]);
  for (const m of cls.matchAll(/public\s+\$([a-z][a-zA-Z0-9_]*)/gi))
    suppliedCols.add(snakeOf(m[1]));
  const drop = [...suppliedCols].filter(
    (c) => FH_AUTO_RE.test(c) || !known.includes(c),
  );
  let out = cls;
  let outView = view;
  for (const col of drop) {
    const prop = colToProp.get(col) || camelOf(col);
    const before = out;
    // properti publik (nama apa pun yang dinormalisasi = col)
    out = out.replace(
      new RegExp(`\\n?[ \t]*public\\s+\\$(${prop}|${col})\\s*(=[^;]*)?;`, "g"),
      "",
    );
    // entri data ['col' => ...] (satu baris / baris pertama array literal)
    out = out.replace(
      new RegExp(`[ \t]*['"]${col}['"]\\s*=>[^,\n]+,?\\r?\\n?`, "g"),
      "",
    );
    // $data['col'] = ... ; $this->prop = $this->prop; (reset seragam)
    out = out.replace(
      new RegExp(
        `\\n?[ \t]*\\$(?:data|validated|payload)\\[\\s*'${col}'\\s*\\][^;]*;`,
        "g",
      ),
      "",
    );
    if (out !== before) notes.push(`dropped '${col}'`);
    // label+input bound di view (wire:model nama properti ATAU kolom)
    outView = outView.replace(
      new RegExp(
        `\\n?[ \t]*[^\\n]*wire:model(?:\\.\\w+)*=\\"(?:${prop}|${col})\\"[^\\n]*`,
        "g",
      ),
      "",
    );
  }
  // 2) FK wajib yang tidak disuplai -> resolver latest
  const known2 = new Set(
    [...out.matchAll(/['"]([a-z][a-z0-9_]*)['"]\s*=>/g)].map((m) => m[1]),
  );
  const missingFks = known.filter(
    (c) =>
      /foreignId/i.test(String(cols[c])) && !known2.has(c) && !drop.includes(c),
  );
  for (const fk of missingFks) {
    const base = fk.replace(/_id$/, "");
    const rel = base
      .split("_")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join("");
    const knownModels = ctx.knownModels || [];
    const relModel = knownModels.includes(rel)
      ? rel
      : knownModels.find((k) => k !== modelName && k.startsWith(rel));
    if (!relModel) continue;
    const cm = out.match(new RegExp(`${modelName}::create\\s*\\(\\s*\\[`));
    if (!cm) continue;
    const D = String.fromCharCode(36);
    out = out.replace(
      cm[0],
      `${modelName}::create([` +
        `\n            '${fk}' => (${D}fk${rel} = \\App\\Models\\${relModel}::latest()->first()) ? ${D}fk${rel}->id : null,`,
    );
    notes.push(`resolved missing FK '${fk}' via latest(${relModel})`);
  }
  // 3) slug string:unique -> auto-generate bila kosong (sebelum ::create)
  const slugCol = known.find((c) => /^string:.*unique/.test(String(cols[c])));
  const stillSupplied = new Set(
    [...out.matchAll(/['"]([a-z][a-z0-9_]*)['"]\s*=>/g)].map((m) => m[1]),
  );
  if (
    slugCol &&
    stillSupplied.has(slugCol) &&
    /::create\s*\(/.test(out) &&
    !/Str::random/.test(out)
  ) {
    const prop = colToProp.get(slugCol) || camelOf(slugCol);
    const D = String.fromCharCode(36);
    // Bentuk referensi: kelas menyimpan via `$this->prop` (form generator umum)
    // -> guard menulis ulang $this->prop supaya terbawa ke $data. Kalau tidak,
    // pakai variabel lokal $prop.
    const ref = out.includes(`${D}this->${prop}`)
      ? `${D}this->${prop}`
      : `${D}${prop}`;
    const table =
      modelName.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase() + "s";
    const gen =
      `if (${ref} === '' || ${ref} === null) {` +
      ` ${ref} = \\Illuminate\\Support\\Str::random(6);` +
      ` while (\\DB::table('${table}')->where('${slugCol}', ${ref})->exists()) { ${ref} = \\Illuminate\\Support\\Str::random(6); } }`;
    // Sisip di AWAL baris yang memanggil `Model::create(` (bukan di tengah
    // baris) pakai scan-per-baris -> bebas jebakan control-char regex literal.
    const lines = out.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const at = lines[i].indexOf(modelName + "::create");
      if (at !== -1) {
        const indent = (lines[i].slice(0, at).match(/^[ \t]*/) || [""])[0];
        lines.splice(i, 0, indent + gen);
        break;
      }
    }
    out = lines.join("\n");
    notes.push(`autoslug '${slugCol}'`);
  }
  if (out === cls && outView === view)
    return { classCode, viewCode, notes: [] };
  return { classCode: out, viewCode: outView, notes };
}

const formHygieneGuard = {
  id: "livewire-form-hygiene",
  fields: ["classCode", "viewCode", "projectPath", "knownModels"],
  run(ctx) {
    const r = ensureFormHygiene(ctx.classCode, ctx.viewCode, ctx);
    if (!r.notes.length) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    ctx.viewCode = r.viewCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

const nullSafeReads = {
  id: "blade-null-safe-reads",
  fields: ["viewCode"],
  run(ctx) {
    const { loopTargets } = computeViewDataSets(ctx.classCode, ctx.viewCode);
    const nulled = nullSafeViewReads(ctx.viewCode, loopTargets);
    if (nulled === ctx.viewCode) return { ctx, changed: false };
    ctx.viewCode = nulled;
    return { ctx, changed: true, notes: ["null-safe property reads"] };
  },
};

// Class-body counterpart of blade-null-safe-reads: protects `Model::first()->x`
// / `$collection->first()->x` inside mount()/actions (the observed portfolio
// dashboard 500), which the view-only guard cannot reach.
const nullSafeClassReadsGuard = {
  id: "php-null-safe-class-reads",
  fields: ["classCode"],
  run(ctx) {
    const next = nullSafeClassReads(ctx.classCode);
    if (next === ctx.classCode) return { ctx, changed: false };
    ctx.classCode = next;
    return {
      ctx,
      changed: true,
      notes: [
        "null-safe deref after first()/find()/Auth::user() in class body",
      ],
    };
  },
};

// â”€â”€ FIX #10 support (pure, deterministik, TDD-covered) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Komponen Livewire yang mount()-nya punya parameter WAJIB (tanpa default)
// tidak bisa di-embed inline tanpa argumen â€” Livewire akan fatal "Unable to
// resolve dependency". Deteksi berdasarkan teks kelas saja (no-LLM).
function mountRequiresParam(classCode) {
  if (!classCode) return false;
  const mm = classCode.match(/public\s+function\s+mount\s*\(([^)]*)\)/i);
  if (!mm) return false;
  const params = mm[1].trim();
  return params.length > 0 && !params.includes("=");
}

// kebab/snake ("short-urls-detail") -> StudlyClass ("ShortUrlsDetail"), idempoten.
function toStudlyCase(str) {
  return String(str)
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}

// Buang embed no-arg dari komponen anak ber-param-wajib dalam sebuah blade.
// HANYA tag aktif `<livewire:name />` / `@livewire('name')` yang dihapus; contoh
// ber-escape (`&lt;livewire:name /&gt;`) dan embed yang MELEWATKAN parameter
// tetap dipertahankan.
function stripParamlessChildEmbeds(bladeCode, needsParamKebab) {
  if (!bladeCode || !needsParamKebab || needsParamKebab.length === 0) {
    return bladeCode;
  }
  let out = bladeCode;
  for (const kebab of needsParamKebab) {
    const esc = String(kebab).replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
    out = out.replace(new RegExp(`\\s*<livewire:${esc}\\s*\\/>`, "g"), "");
    out = out.replace(
      new RegExp(`\\s*@livewire\\(\s*['"]${esc}['"]\s*\\)`, "g"),
      "",
    );
  }
  return out;
}

// ── FIX #36 — phantom `wire:modal` gate (halaman beku, tak bisa diklik) ──────
// Livewire v3 TIDAK mengenal direktif `wire:modal`. LLM kerap menghasilkan
// `<div wire:modal="editForm" class="fixed inset-0 z-50 ...">` untuk modal
// Add/Edit. Karena tak dikenal, overlay selebar-viewport itu SELALU dirender
// dan menutupi seluruh halaman → semua klik tertangkap overlay (gejala user:
// "ga bisa di apa-apain"). Guard deterministik: buang atribut phantom, bungkus
// elemen di `@if($NAME)` (default false = tanpa overlay), deklarasikan
// public $NAME = false, lalu isi stub closeModal/show*Form agar modal benar-
// benar buka/tutup. Idempoten: tanpa wire:modal -> no-op.
function findDivEnd(view, openStart) {
  const tagEnd = view.indexOf(">", openStart);
  if (tagEnd === -1) return -1;
  let depth = 1;
  let i = tagEnd + 1;
  while (i < view.length) {
    const nextOpen = view.indexOf("<div", i);
    const nextClose = view.indexOf("</div>", i);
    if (nextClose === -1) return -1;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++;
      i = nextOpen + 4;
    } else {
      depth--;
      i = nextClose + 6;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Ganti SELURUH baris komentar TODO (STUB_MARKER) di dalam body method `name`.
function fillStubMethod(cls, name, statements) {
  const decl = new RegExp("function\\s+" + name + "\\s*\\([^)]*\\)\\s*\\{");
  const m = cls.match(decl);
  if (!m) return cls;
  const bodyStart = m.index + m[0].length;
  const markerIdx = cls.indexOf(STUB_MARKER, bodyStart);
  if (markerIdx === -1) return cls;
  const bodyClose = cls.indexOf("\n    }", bodyStart);
  if (bodyClose === -1 || markerIdx > bodyClose) return cls;
  const lineStart = cls.lastIndexOf("\n", markerIdx) + 1;
  let lineEnd = cls.indexOf("\n", markerIdx);
  if (lineEnd === -1) lineEnd = cls.length;
  const line = cls.slice(lineStart, lineEnd);
  const indent = (line.match(/^[ \t]*/) || [""])[0];
  const replacement =
    indent +
    statements
      .trim()
      .split("\n")
      .join("\n" + indent);
  return cls.slice(0, lineStart) + replacement + cls.slice(lineEnd);
}

function ensureModalGate(classCode, viewCode) {
  const notes = [];
  let view = String(viewCode || "");
  let cls = String(classCode || "");
  const modalRe = /wire:modal\s*=\s*["'](\w+)["']/g;
  const names = [];
  let mm;
  while ((mm = modalRe.exec(view)))
    if (!names.includes(mm[1])) names.push(mm[1]);
  if (!names.length) return { classCode, viewCode, notes };

  const spans = [];
  for (const name of names) {
    const attrRe = new RegExp("wire:modal\\s*=\\s*[\"']" + name + "[\"']");
    const at = view.search(attrRe);
    if (at === -1) continue;
    const openStart = view.lastIndexOf("<div", at);
    if (openStart === -1) continue;
    const end = findDivEnd(view, openStart);
    if (end === -1) continue;
    spans.push({ name, openStart, end });
  }
  spans.sort((a, b) => b.openStart - a.openStart);
  for (const s of spans) {
    const inner = view
      .slice(s.openStart, s.end)
      .replace(
        new RegExp("\\s*wire:modal\\s*=\\s*[\"']" + s.name + "[\"']"),
        "",
      );
    view =
      view.slice(0, s.openStart) +
      "@if($" +
      s.name +
      ")\n" +
      inner +
      "\n@endif" +
      view.slice(s.end);
    notes.push(
      'gated phantom wire:modal="' + s.name + '" behind @if($' + s.name + ")",
    );
  }

  const lastBrace = cls.lastIndexOf("}");
  if (lastBrace !== -1) {
    let props = "";
    for (const name of names) {
      if (!new RegExp("public\\s+\\$" + name + "\\b").test(cls))
        props += "    public $" + name + " = false;\n";
    }
    if (props) {
      cls = cls.slice(0, lastBrace) + props + cls.slice(lastBrace);
      notes.push("declared " + names.length + " modal boolean prop(s)");
    }
  }

  const resetAll = names.map((n) => "$this->" + n + " = false;").join("\n");
  cls = fillStubMethod(cls, "closeModal", resetAll);
  for (const name of names) {
    const subject = name.replace(/form$/i, "");
    if (!subject) continue;
    const cand =
      "show" + subject.charAt(0).toUpperCase() + subject.slice(1) + "Form";
    const setter = names
      .map((n) => "$this->" + n + " = " + (n === name ? "true" : "false") + ";")
      .join("\n");
    const before = cls;
    cls = fillStubMethod(cls, cand, setter);
    if (cls !== before)
      notes.push("wired " + cand + "() to open modal $" + name);
  }

  return { classCode: cls, viewCode: view, notes };
}

const modalGate = {
  id: "livewire-modal-gate",
  fields: ["classCode", "viewCode"],
  run(ctx) {
    const r = ensureModalGate(ctx.classCode, ctx.viewCode);
    if (!r.notes.length) return { ctx, changed: false };
    ctx.classCode = r.classCode;
    ctx.viewCode = r.viewCode;
    return { ctx, changed: true, notes: r.notes };
  },
};

// Urutan: guard bentuk-kelas (deterministik, classCode-only) PALING DEPAN â€”
// direuse juga oleh ExecutionPhase pre-heal â€” lalu pipeline rekonsiliasi lama
// (0, 0.5, 2.5, 3, 3.5, 3.6, 4). Jangan ubah tanpa fixture test yang
// membuktikan skor harness tidak turun.
const reconcileGuards = [
  ...classShapeGuards,
  bladeLoopDirectives,
  modelImports,
  // FIX #27 â€” resolve wire:model bindings to declared props BEFORE the shadow /
  // loop-rename guards, so a property this guard declares is visible to them.
  wireModelProps,
  // AUDIT#62 — buang kolom non-input (counter/timestamp/trafik/kolom hantu)
  // dari komponen form + resolve FK wajib + autoslug unique. Setelah
  // wireModelProps (prop terlihat), sebelum shadow/loop guards.
  formHygieneGuard,
  shadowProperties,
  loopTargetShadowRename,
  propertyInit,
  actionMethods,
  // FIX #28a â€” fill an empty actionMethods stub with a delegation to the real
  // same-verb method (Save). Must run right after actionMethods created stubs.
  stubAlias,
  // FIX #28b â€” bind inert View/Delete buttons; synthesizes delete($id) whose
  // deref is then null-guarded by nullSafeClassReadsGuard below.
  crudButtonWiring,
  // FIX#57 — aksi wire:click ber-argumen yang metodenya tidak ada di kelas
  // (Redirect/View mati diam, regen #28 G1) -> sintesis method nalar.
  wiredActions,
  // AUDIT#61 — with('clicks','clickStat…') relasi hantu = 500 detail.
  ghostEagerLoadGuard,
  // FIX #30b — form archetype lahir tanpa <form>/wire:submit/save (regen #14:
  // ShortUrlForm = daftar murni, Save & New mati) -> diganti sintesis archetype
  // schema-locked. HARUS sebelum tableRowActions agar view form tidak kena
  // inject tombol baris.
  formCompleteness,
  // FIX #30c — cards @forelse tanpa tombol View/Delete (regen #14) dapat baris
  // aksi + show($id)/delete($id) disintesis.
  tableRowActions,
  // FIX #36 — phantom wire:modal gate (halaman beku). Setelah stub terbentuk
  // (actionMethods/stubAlias) agar closeModal/show*Form bisa diisi toggle.
  modalGate,
  renderDataSupply,
  nullSafeReads,
  nullSafeClassReadsGuard,
  // FIX #20 â€” pasangan `dark:` untuk utilitas light-only. Di posisi PALING
  // AKHIR agar variant ditambahkan pada view yang sudah selesai direparasi
  // (guard view lain tidak mengenal token `dark:` hasil pemetaan ini).
  require("./views").darkVariants,
];

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// FIX #29 â€” sintesis deterministik komponen Livewire archetype (LLM-down
// survival). Regen #13 (2026-11-02): circuit breaker local LLM OPEN saat
// throttling RAM 93% â†’ build_livewire_component mengembalikan NIHIL, tetapi
// autoWire tetap meng-embed <livewire:shorts-table /> dst â†’ HOME 500
// ComponentNotFoundException dan 3/3 self-heal ikut mati (LLM juga). Pola sama
// _buildModelClass dkk: deterministik-first, schema-locked, LLM tidak wajib.
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

const ARCH_FORM_RE = /(^|-)form($|-)|(^|-)create($|-)|(^|-)edit($|-)/i;
const ARCH_DETAIL_RE =
  /(^|-)detail($|-)|(^|-)show($|-)|(^|-)view($|-)|(^|-)card($|-)|(^|-)panel($|-)/i;
const ARCH_SKIP_COLS =
  /^(id|uuid|.*_token|password.*|remember_token|created_at|updated_at|deleted_at)$/i;
const FORM_BASE_TYPES = new Set([
  "string",
  "text",
  "longtext",
  "mediumtext",
  "tinymtext",
  "url",
  "email",
  "phone",
  "integer",
  "int",
  "biginteger",
  "float",
  "decimal",
  "double",
  "date",
]);

function archCamel(s) {
  return String(s || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/_+$/, "")
    .split("_")
    .map((p, i) =>
      i === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1),
    )
    .join("");
}
function archCamelPlural(m) {
  const c = archCamel(m);
  if (/(?:s|x|z|ch|sh)$/.test(c)) return c + "es";
  if (/[^aeiou]y$/.test(c)) return c.slice(0, -1) + "ies";
  return c + "s";
}
function archLabel(name) {
  return String(name || "")
    .replace(/_+|\s+/g, " ")
    .trim()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
function archInputType(col) {
  const b = String((col && col.baseType) || "").toLowerCase();
  const n = String((col && col.name) || "").toLowerCase();
  if (b === "email" || n.includes("email")) return "email";
  if (b === "url" || n.includes("url")) return "url";
  if (
    ["integer", "int", "biginteger", "float", "decimal", "double"].includes(b)
  )
    return "number";
  if (b === "date") return "date";
  return "text";
}

// Nama komponen â†’ model paling relevan (token match, fallback models[0]).
function pickArchetypeModel(componentName, knownModels) {
  const models = Array.isArray(knownModels) ? knownModels.filter(Boolean) : [];
  if (models.length === 0) return null;
  const tokens = String(componentName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t));
  for (const m of models) {
    const parts = m
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ");
    if (tokens.some((t) => parts.includes(t))) return m;
  }
  return models[0];
}

/**
 * Tandai embed komponen yang file kelas/view-nya TIDAK ADA di disk dengan kartu
 * placeholder â€” halaman tetap 200 alih-alih 500 ComponentNotFound. Sampel kode
 * ter-escape (&lt;livewire:â€¦&gt;) tidak disentuh. Idempoten.
 */
function neutralizePhantomEmbeds(content, missingKebabs) {
  if (typeof content !== "string" || !Array.isArray(missingKebabs))
    return content;
  const missing = new Set(missingKebabs.map(String));
  if (missing.size === 0) return content;
  const placeholderFor = (name) =>
    `<!-- nexus: phantom component "${name}" neutralized (class/view missing) -->\n<div class="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-6 text-center text-sm text-amber-700 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300">Component <code>${name}</code> is unavailable in this build.</div>`;
  let out = content.replace(
    /[ \t]*<livewire:([a-z0-9]+(?:-[a-z0-9]+)*)\b[^<>]*\/>/gi,
    (m, name) => (!missing.has(name.toLowerCase()) ? m : placeholderFor(name)),
  );
  out = out.replace(
    /[ \t]*@livewire\(\s*['"]([a-z0-9]+(?:-[a-z0-9]+)*)['"][^)]*\)/gi,
    (m, name) => (!missing.has(name.toLowerCase()) ? m : placeholderFor(name)),
  );
  return out;
}

/**
 * Bangun SATU komponen Livewire archetype (class + blade) lengkap dari schema â€”
 * tanpa LLM. Wiring benar sejak lahir: wire:submit="save", wire:model pada prop
 * yang DIDEKLARASI, wire:click="delete('{{ $row->id }}')", View â†’ show($id),
 * tabel overflow-x-auto responsif + varian dark. Pure; arg columns sudah
 * di-parse oleh pemanggil (parseSchemaColumns).
 * @returns {{archetype: string, classCode: string, bladeCode: string}}
 */
function synthesizeArchetypeComponent({
  className,
  kebabName,
  modelName,
  columns,
} = {}) {
  if (!modelName) {
    return {
      archetype: "placeholder",
      classCode: `<?php\n\nnamespace App\\Livewire;\n\nuse Livewire\\Component;\n\nclass ${className} extends Component\n{\n    public function render()\n    {\n        return view('livewire.${kebabName}');\n    }\n}\n`,
      bladeCode: `<div class="rounded-xl border border-gray-200 bg-white p-6 text-center shadow-sm dark:border-slate-700 dark:bg-slate-800">\n    <h2 class="text-base font-semibold text-gray-700 dark:text-slate-200">${archLabel(kebabName)}</h2>\n    <p class="mt-2 text-sm text-gray-500 dark:text-slate-400">This component is not configured yet.</p>\n</div>\n`,
    };
  }
  const cols = Array.isArray(columns) ? columns : [];
  const archetype = ARCH_FORM_RE.test(kebabName)
    ? "form"
    : ARCH_DETAIL_RE.test(kebabName)
      ? "detail"
      : "table";
  const varPlural = archCamelPlural(modelName);
  const varSingular = archCamel(modelName);
  const displayCols = cols
    .filter(
      (c) =>
        c &&
        c.name &&
        !ARCH_SKIP_COLS.test(c.name) &&
        !/foreign/i.test(c.baseType || ""),
    )
    .slice(0, 5);
  const formCols = cols
    .filter(
      (c) =>
        c &&
        c.name &&
        FORM_BASE_TYPES.has(String(c.baseType).toLowerCase()) &&
        !ARCH_SKIP_COLS.test(c.name),
    )
    .slice(0, 8);
  if (archetype === "form" && formCols.length === 0)
    formCols.push(...displayCols.slice(0, 3));

  let classCode = `<?php\n\nnamespace App\\Livewire;\n\nuse App\\Models\\${modelName};\nuse Livewire\\Component;\n\nclass ${className} extends Component\n{\n`;
  let body = "";
  const cardOpen = `<div class="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">\n`;

  if (archetype === "form") {
    const props = formCols
      .map((c) => `    public $${archCamel(c.name)} = '';`)
      .join("\n");
    const mapEntries = formCols
      .map((c) => `            '${c.name}' => $this->${archCamel(c.name)},`)
      .join("\n");
    const resetLines = formCols
      .map((c) => `        $this->${archCamel(c.name)} = '';`)
      .join("\n");
    classCode += `${props}\n\n    public function save()\n    {\n        $data = [];\n        foreach ([\n${mapEntries}\n        ] as $column => $value) {\n            if ($value !== null && $value !== '') {\n                $data[$column] = $value;\n            }\n        }\n        if ($data !== []) {\n            ${modelName}::create($data);\n            session()->flash('status', 'Record saved.');\n        }\n        $this->resetFields();\n    }\n\n    public function resetFields()\n    {\n${resetLines}\n    }\n\n    public function render()\n    {\n        return view('livewire.${kebabName}', [\n            '${varPlural}' => ${modelName}::latest()->limit(5)->get(),\n        ]);\n    }\n}\n`;
    const inputs = formCols
      .map(
        (c) =>
          `        <div>\n            <label for="${archCamel(c.name)}" class="mb-1 block text-sm font-medium text-gray-700 dark:text-slate-300">${archLabel(c.name)}</label>\n            <input id="${archCamel(c.name)}" wire:model="${archCamel(c.name)}" type="${archInputType(c)}" placeholder="${archLabel(c.name)}" class="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:ring-indigo-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100" />\n        </div>`,
      )
      .join("\n");
    const firstCol = displayCols[0] ? displayCols[0].name : "id";
    body =
      cardOpen +
      `    <h2 class="mb-4 text-base font-semibold text-gray-700 dark:text-slate-200">Create ${archLabel(modelName)}</h2>\n` +
      `    @if (session()->has('status'))\n        <div class="mb-4 rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">{{ session('status') }}</div>\n    @endif\n` +
      `    <form wire:submit="save" class="space-y-4">\n${inputs}\n        <div class="flex flex-wrap items-center gap-3 pt-1">\n            <button type="submit" class="inline-flex items-center justify-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 focus:outline-none">Save</button>\n            <button type="button" wire:click="resetFields" class="inline-flex items-center justify-center rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 focus:outline-none dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700">New ${archLabel(modelName)}</button>\n        </div>\n    </form>\n` +
      `    <div class="mt-6">\n        <h3 class="mb-2 text-sm font-semibold text-gray-500 dark:text-slate-400">Recent</h3>\n        <ul class="divide-y divide-gray-100 text-sm dark:divide-slate-700">\n            @forelse($${varPlural} as $row)\n                <li class="flex items-center justify-between gap-4 py-2">\n                    <span class="text-gray-700 dark:text-slate-200">{{ $row->${firstCol} ?? 'â€”' }}</span>\n                    <span class="text-xs text-gray-400 dark:text-slate-400">{{ $row->created_at?->diffForHumans() }}</span>\n                </li>\n            @empty\n                <li class="py-2 text-sm text-gray-400 dark:text-slate-400">No records yet.</li>\n            @endforelse\n        </ul>\n    </div>\n</div>\n`;
  } else if (archetype === "detail") {
    classCode += `    public function render()\n    {\n        return view('livewire.${kebabName}', [\n            '${varSingular}' => ${modelName}::latest()->first(),\n        ]);\n    }\n}\n`;
    const rows = displayCols
      .map(
        (c) =>
          `                <div class="flex justify-between gap-4 rounded-lg bg-gray-50 px-3 py-2 dark:bg-slate-900/40">\n                    <dt class="font-medium text-gray-500 dark:text-slate-400">${archLabel(c.name)}</dt>\n                    <dd class="text-right text-gray-700 dark:text-slate-200">{{ $${varSingular}->${c.name} ?? 'â€”' }}</dd>\n                </div>`,
      )
      .join("\n");
    body =
      cardOpen +
      `    <h2 class="mb-4 text-base font-semibold text-gray-700 dark:text-slate-200">${archLabel(modelName)} Details</h2>\n` +
      `    @if($${varSingular})\n        <dl class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">\n${rows}\n        </dl>\n    @else\n        <p class="py-6 text-center text-sm text-gray-400 dark:text-slate-400">Nothing to show yet â€” create a record first.</p>\n    @endif\n</div>\n`;
  } else {
    classCode += `    public $selectedId = null;\n\n    public function show($id)\n    {\n        $this->selectedId = $id;\n    }\n\n    public function delete($id)\n    {\n        $row = ${modelName}::find($id);\n        if ($row) {\n            $row->delete();\n        }\n        $this->selectedId = null;\n    }\n\n    public function render()\n    {\n        return view('livewire.${kebabName}', [\n            '${varPlural}' => ${modelName}::latest()->limit(50)->get(),\n            'selected' => $this->selectedId ? ${modelName}::find($this->selectedId) : null,\n        ]);\n    }\n}\n`;
    const th = displayCols
      .map(
        (c) =>
          `                        <th class="px-3 py-2 font-semibold">${archLabel(c.name)}</th>`,
      )
      .join("\n");
    const td = displayCols
      .map(
        (c) =>
          `                            <td class="px-3 py-2 align-top text-gray-700 dark:text-slate-200">{{ $row->${c.name} ?? 'â€”' }}</td>`,
      )
      .join("\n");
    const selRows = displayCols
      .map(
        (c) =>
          `                    <div class="flex justify-between gap-4 rounded-lg bg-gray-50 px-3 py-2 dark:bg-slate-900/40">\n                        <dt class="font-medium text-gray-500 dark:text-slate-400">${archLabel(c.name)}</dt>\n                        <dd class="text-right text-gray-700 dark:text-slate-200">{{ $selected->${c.name} ?? 'â€”' }}</dd>\n                    </div>`,
      )
      .join("\n");
    body =
      cardOpen +
      `    <h2 class="mb-4 text-base font-semibold text-gray-700 dark:text-slate-200">${archLabel(modelName)}</h2>\n` +
      `    <div class="overflow-x-auto">\n        <table class="w-full text-left text-sm">\n            <thead class="bg-gray-50 text-xs uppercase text-gray-500 dark:bg-slate-700 dark:text-slate-300">\n                <tr>\n${th}\n                    <th class="px-3 py-2 text-right font-semibold">Actions</th>\n                </tr>\n            </thead>\n            <tbody class="divide-y divide-gray-100 dark:divide-slate-700">\n                @forelse($${varPlural} as $row)\n                    <tr class="bg-white hover:bg-gray-50 dark:bg-slate-800 dark:hover:bg-slate-700">\n${td}\n                        <td class="px-3 py-2 text-right whitespace-nowrap">\n                            <button type="button" wire:click="show('{{ $row->id }}')" class="inline-flex items-center rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 focus:outline-none dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700">View</button>\n                            <button type="button" wire:click="delete('{{ $row->id }}')" wire:confirm="Delete this record?" class="ml-2 inline-flex items-center rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 focus:outline-none">Delete</button>\n                        </td>\n                    </tr>\n                @empty\n                    <tr>\n                        <td colspan="${displayCols.length + 1}" class="px-3 py-8 text-center text-sm text-gray-400 dark:text-slate-400">No records yet.</td>\n                    </tr>\n                @endforelse\n            </tbody>\n        </table>\n    </div>\n` +
      `    @if($selected)\n        <div class="mt-4 rounded-lg border border-gray-100 bg-gray-50 p-4 dark:border-slate-700 dark:bg-slate-900/40">\n            <h3 class="mb-2 text-sm font-semibold text-gray-700 dark:text-slate-200">Selected record</h3>\n            <dl class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">\n${selRows}\n            </dl>\n        </div>\n    @endif\n</div>\n`;
  }
  return { archetype, classCode, bladeCode: body };
}

module.exports = {
  reconcileGuards,
  classShapeGuards,
  fixBladeLoopDirectives,
  convertStandaloneEmpty,
  sanitizeBladeComments,
  baseClass,
  visibility,
  renderMethod,
  validateOverride,
  baseApiStubs,
  LIVEWIRE_BASE_API,
  propertyInit,
  actionMethods,
  nullSafeViewReads,
  nullSafeClassReads,
  injectRenderData,
  injectMountInits,
  computeViewDataSets,
  loopTargetShadowRename,
  mountRequiresParam,
  toStudlyCase,
  stripParamlessChildEmbeds,
  nullableTypedModelProps,
  neutralizeLivewireRouteCalls,
  paginateIntoRender,
  findPaginatedPublicProp,
  paginateInRender,
  defaultMountParams,
  mountParamDefault,
  softenOptionalMountFailures,
  mountFailGraceful,
  wireModelProps,
  stubActionAlias,
  stubAlias,
  wireCrudButtons,
  crudButtonWiring,
  ensureWiredActions,
  wiredActions,
  stripGhostEagerLoads,
  ghostEagerLoadGuard,
  ensureFormHygiene,
  formHygieneGuard,
  CRUD_INTENTS,
  neutralizePhantomEmbeds,
  synthesizeArchetypeComponent,
  pickArchetypeModel,
  formCompleteness,
  formIsInert,
  tableRowActions,
  ensureTableActions,
  modalGate,
  ensureModalGate,
};
