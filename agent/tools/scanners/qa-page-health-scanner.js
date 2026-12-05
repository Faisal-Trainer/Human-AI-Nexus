const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const gap = require("../lib/gapBucket");

/**
 * qa-page-health-scanner — auditor "halaman mana yang bikin Laravel marah".
 *
 * Ini menjawab lubang yang TIDAK ditutup scanner mana pun selama ini: pre-heal
 * (di ExecutionPhase) memperbaiki kode RUSAK tapi tidak pernah MELAPORKAN apa pun,
 * dan tidak ada scanner yang memeriksa apakah app bisa DIBUKA. Jadi kerusakan
 * yang sama tidak terlihat saat audit — baru ketahuan nanti saat server dinyalakan.
 *
 * Tiga lapis (semua deterministik; tanpa LLM):
 *   L1 · Forensik log (murah, selalu jalan) — baca `storage/logs/*.log`, kelompokkan
 *       per sidik-jari (level + kelas exception + lokasi aplikasi), laporkan gejala
 *       NYATA dari run sebelumnya tanpa menyalakan apa pun.
 *   L2 · Peramal risiko halaman (murah, selalu jalan) — cocokkan rute ↔ view ↔
 *       komponen Livewire SEBELUM ada yang membuka halaman: view tak ada, method
 *       controller tak ada, route('x') tak terdaftar, komponen tak ada, wire:click/
 *       model tanpa pasangan, dd()/dump() tertinggal, env() di luar config.
 *   L3 · Probe halaman nyata (mahal, OPT-IN) — hanya bila NEXUS_QA_PROBE=1: nyalakan
 *       `php artisan serve` sekali, GET rute statis, tandai HTTP≥400 / penanda error.
 *       Default MATI supaya kecepatan 100 project tidak berubah.
 *
 * Wewenang (per decisions): temuan ke audit (→ task PlanningPhase, dibatasi agar tak
 * membanjiri) PLUS bucket sendiri `memory/operational/gaps/qa/` (qa.jsonl mesin +
 * qa.md bacaan + resolved.jsonl riwayat), direkonsiliasi per project lewat
 * lib/gapBucket — gap yang hilang tertutup sendiri, terurut prioritas project.
 *
 * MANUAL scanner: tanpa penanda `Source Theme:`/`Source Wisdom:` → selalu dipertahankan
 * Machinist.reforgeThemed()/pruneOrphanScanners().
 */
const SCANNER_NAME = "qa-page-health-scanner";

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const QA_DIR_REL = path.join("memory", "operational", "gaps", "qa");
const QA_JSONL_REL = path.join(QA_DIR_REL, "qa.jsonl");
const QA_MD_REL = path.join(QA_DIR_REL, "qa.md");
const RESOLVED_REL = path.join(QA_DIR_REL, "resolved.jsonl");

const IGNORES = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/.git/**",
  "**/tests/**",
  "**/golden/**",
];

// Level log yang dianggap masalah (DEBUG/INFO dilewati → noise).
const PROBLEM_LEVELS = {
  EMERGENCY: "CRITICAL",
  ALERT: "CRITICAL",
  CRITICAL: "CRITICAL",
  ERROR: "CRITICAL",
  WARNING: "WARNING",
  NOTICE: "WARNING",
};

// Saran lokasi perbaikan per jenis gejala (analog WHERE_TO_WRITE di bucket doc).
const FIX_HINT = {
  "runtime-error":
    "Buka file lokasi pada baris `Lokasi` — ini error yang SUNGUH tercatat di log run terakhir. Perbaiki penyebabnya, lalu jalankan ulang app.",
  "missing-view":
    "Buat file Blade-nya di `resources/views/<titik→slash>.blade.php`, atau betulkan nama view di rute/komponen yang memanggilnya.",
  "route-method-missing":
    "Tambahkan method tersebut di controller-nya, atau betulkan target rute (class@method) di `routes/`.",
  "undefined-route":
    "Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.",
  "missing-component":
    "Buat kelas Livewire-nya di `app/Livewire/` (nama kelas = kebab tag) atau betulkan `<livewire:…/>`/`@livewire(…)`.",
  "wire-missing":
    "Tambahkan method/property publik yang cocok di kelas Livewire pemilik view ini (attribute `wire:*` memanggil langsung member kelas).",
  "debug-leftover":
    "Hapus `dd()`/`dump()` — eksekusi berhenti/output mentah bocor begitu halaman dibuka.",
  "env-in-code":
    "Pindahkan bacaan `env()` ke `config/*.php` — `env()` di luar config pecah begitu `config:cache` dijalankan.",
  "page-probe-fail":
    "Halaman ini benar-benar dibuka dan mengembalikan error — lihat body response / log untuk stack trace-nya.",
  "form-missing-csrf":
    'Tambahkan `@csrf` di dalam <form method="post"> — tanpanya Laravel menolak submit dengan HTTP 419 (Page Expired).',
  "form-method-broken":
    'Browser hanya mendukung GET/POST. Ganti `method="put|patch|delete"` menjadi `method="post"` + `@method(\'PUT\')` (atau PATCH/DELETE) di dalam form.',
  "controller-view-missing":
    "Method controller memanggil `view('<nama>')` yang tak ada file-nya. Buat Blade di `resources/views/<titik→slash>.blade.php` atau betulkan nama view-nya.",
};

const KIND_LABEL = {
  "runtime-error": "Error Runtime",
  "missing-view": "View Hilang",
  "route-method-missing": "Method Rute Hilang",
  "undefined-route": "Rute Tak Terdaftar",
  "missing-component": "Komponen Livewire Hilang",
  "wire-missing": "wire:* Tak Punya Pasangan",
  "debug-leftover": "dd()/dump() Tertinggal",
  "env-in-code": "env() di Luar Config",
  "page-probe-fail": "Probe Halaman Gagal",
  "form-missing-csrf": "Form POST Tanpa @csrf",
  "form-method-broken": "Form method PUT/PATCH/DELETE",
  "controller-view-missing": "View Controller Hilang",
};

function toKebab(s) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

/* ─────────────────────────────── L1 · log forensics ───────────────────────── */

// Header satu entri log Laravel: [waktu] channel.LEVEL: pesan {konteks}
const LOG_HEADER =
  /^\[(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})[^\]]*\]\s+([\w.-]+)\.(DEBUG|INFO|NOTICE|WARNING|ERROR|CRITICAL|ALERT|EMERGENCY):\s+([\s\S]*)$/;
const EXC_CLASS = /\(\s*([A-Za-z0-9_\\]+)\((?:code: \d+)?\)/;

/** Normalisasi pesan jadi sidik-jari stabil (buang path absolut, angka, kutip). */
function normalizeMessage(msg) {
  return String(msg || "")
    .replace(/["'`]/g, "")
    .replace(/[A-Za-z]:[\\/][^\s:,)]+/g, "<path>") // C:\... / /abs/...
    .replace(/\/[^\s:,)]+\.(?:php|blade\.php)/g, "<file>")
    .replace(/\b\d+\b/g, "N")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .toLowerCase();
}

/** Ambil lokasi file:line aplikasi (bukan vendor) dari stack/pesan, direlatifkan. */
function extractAppLocation(text, projNorm) {
  const re = /([A-Za-z]:[\\/][^\s"'()]+\.php|[^\s"'()]+\.php)[(:](\d+)/g;
  let m;
  let best = null;
  while ((m = re.exec(text)) !== null) {
    let p = m[1].replace(/\\/g, "/");
    if (/\/vendor\//.test(p)) continue;
    const line = m[2];
    // utamakan frame yang jelas punya project (app/resources/routes/database).
    const isApp =
      /\/(app|resources|routes|database|bootstrap)\/|\/(app|resources|routes|database)\//.test(
        p,
      );
    const rel = p.startsWith(projNorm)
      ? p.slice(projNorm.length).replace(/^\/+/, "")
      : p.replace(/^.*?\/(app|resources|routes|database)\//, "$1/");
    if (!best || (isApp && !best.isApp)) best = { rel, line, isApp };
    if (isApp) break;
  }
  return best ? `${best.rel}:${best.line}` : null;
}

/** URL dari jejak log (mis. `GET /tokens/create`), kalau ada. */
function extractUrl(text) {
  const m = text.match(/\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s"']*)/);
  return m ? `${m[1]} ${m[2]}` : null;
}

/**
 * Parse teks log Laravel → daftar gejala teragregasi.
 * @returns {Array<{level,severity,exceptionClass,message,location,url,count,last}>}
 */
function parseLaravelLog(logText, projNorm) {
  const lines = String(logText).split(/\r?\n/);
  const records = [];
  let cur = null;
  for (const line of lines) {
    const h = line.match(LOG_HEADER);
    if (h) {
      if (cur) records.push(cur);
      cur = { time: h[1], channel: h[2], level: h[3], head: h[4], body: [] };
    } else if (cur) {
      cur.body.push(line);
    }
  }
  if (cur) records.push(cur);

  const agg = new Map();
  for (const r of records) {
    const severity = PROBLEM_LEVELS[r.level];
    if (!severity) continue; // INFO/DEBUG dilewati
    const msgOnly = r.head.split(/\s*\{\s*"/)[0].trim();
    const full = r.head + "\n" + r.body.join("\n");
    let excClass = null;
    const e = full.match(EXC_CLASS);
    if (e) excClass = e[1].split("\\").pop();
    const location = extractAppLocation(full, projNorm);
    const url = extractUrl(full);
    const norm = normalizeMessage(msgOnly);
    const fp = `${r.level}|${excClass || "msg"}|${norm}|${location || "-"}`;
    const key = `${excClass || "msg"}|${norm}|${location || "-"}`; // lintas-level gabung
    if (!agg.has(key)) {
      agg.set(key, {
        fingerprint: fp,
        level: r.level,
        severity,
        exceptionClass: excClass,
        message: msgOnly.slice(0, 200),
        location,
        url,
        count: 0,
        last: r.time,
      });
    }
    const g = agg.get(key);
    g.count++;
    if (r.time > g.last) {
      g.last = r.time;
      if (!g.url && url) g.url = url;
    }
  }
  // CRITICAL dulu, lalu paling sering.
  return [...agg.values()].sort(
    (a, b) =>
      (b.severity === "CRITICAL" ? 1 : 0) -
        (a.severity === "CRITICAL" ? 1 : 0) || b.count - a.count,
  );
}

/**
 * Waktu "build" project = mtime terbaru dari berkas sumber yang menentukan
 * perilaku runtime (composer/artisan/bootstrap/app/routes/config). Sebuah entri
 * log yang LEBIH TUA dari batas ini berasal dari run sebelum kode diubah —
 * kemungkinan besar gejalanya sudah teratasi, bukan kegagalan aktif. Ini dasar
 * penanda STALE (recency filter). Return 0 bila tak ada acuan (→ jangan pernah
 * menandai stale; lebih baik alarm palsu daripada menutupi bug nyata).
 */
async function computeBuildBaselineMs(norm) {
  let files = [];
  try {
    files = fg.sync(
      [
        "composer.json",
        "artisan",
        "bootstrap/**/*.php",
        "app/**/*.php",
        "routes/**/*.php",
        "config/**/*.php",
      ],
      { cwd: norm, onlyFiles: true, absolute: true, ignore: IGNORES },
    );
  } catch (_) {
    return 0;
  }
  if (files.length > 600) files = files.slice(0, 600); // batas biaya di mesin kecil
  let max = 0;
  for (const f of files) {
    try {
      const st = await fs.stat(f);
      if (st.mtimeMs > max) max = st.mtimeMs;
    } catch (_) {}
  }
  return max;
}

/* ────────────────────────────── L2 · risiko halaman ───────────────────────── */

/** Inventaris view Blade: nama titik (tanpa .blade.php) → path relatif. */
function viewInventory(norm) {
  const inv = new Map();
  let files = [];
  try {
    files = fg.sync("resources/views/**/*.blade.php", {
      cwd: norm,
      ignore: IGNORES,
      onlyFiles: true,
    });
  } catch (_) {
    return inv;
  }
  for (const rel of files) {
    const dotted = rel
      .replace(/^resources\/views\//, "")
      .replace(/\.blade\.php$/, "")
      .replace(/\//g, ".");
    inv.set(dotted, rel);
  }
  return inv;
}

/** Komponen Livewire: kebab(name) → { class, rel, props:Set, methods:Set }. */
async function livewireInventory(norm) {
  const inv = new Map();
  let files = [];
  try {
    files = fg.sync("app/Livewire/**/*.php", {
      cwd: norm,
      ignore: IGNORES,
      onlyFiles: true,
    });
  } catch (_) {
    return inv;
  }
  for (const rel of files) {
    const cls = path.basename(rel).replace(/\.php$/, "");
    if (!cls || cls === "Component") continue;
    const src = await fs.readFile(path.join(norm, rel), "utf8").catch(() => "");
    const props = new Set();
    const methods = new Set();
    for (const m of src.matchAll(/public\s+\$([A-Za-z0-9_]+)\s*(?:=|;)/g))
      props.add(m[1]);
    for (const m of src.matchAll(/public\s+function\s+(\w+)\s*\(/g))
      if (m[1] !== "__construct") methods.add(m[1]);
    inv.set(toKebab(cls), { class: cls, rel, props, methods });
  }
  return inv;
}

/** controller class (basename) → rel path. */
async function controllerIndex(norm) {
  const idx = new Map();
  let files = [];
  try {
    files = fg.sync("app/Http/Controllers/**/*.php", {
      cwd: norm,
      ignore: IGNORES,
      onlyFiles: true,
    });
  } catch (_) {
    return idx;
  }
  for (const rel of files) {
    const cls = path.basename(rel).replace(/\.php$/, "");
    if (cls && cls !== "Controller") idx.set(cls, rel);
  }
  return idx;
}

/**
 * Ekstrak permukaan rute dari routes/*.php: nama rute, target class@method,
 * `Route::view('uri','template')`.
 * @returns {{names:Set, actions:Array<{cls:string,method:string,rel:string}>, views:Array<{template:string,rel:string}>, source:string}}
 */
async function analyzeRoutes(norm) {
  const names = new Set();
  const actions = [];
  const views = [];
  let srcAll = "";
  let files = [];
  try {
    files = fg.sync("routes/*.php", { cwd: norm, onlyFiles: true });
  } catch (_) {
    return { names, actions, views, source: "" };
  }
  for (const rel of files) {
    const src = await fs.readFile(path.join(norm, rel), "utf8").catch(() => "");
    if (!src) continue;
    srcAll += "\n" + src;
    for (const m of src.matchAll(/->name\(\s*['"]([^'"]+)['"]/g))
      names.add(m[1]);
    // Route::resource / apiResource → 7 nama turunan.
    for (const m of src.matchAll(
      /Route::(resource|apiResource)\(\s*['"]([^'"]+)['"]/g,
    )) {
      const base = m[2].replace(/\//g, ".");
      ["index", "create", "store", "show", "edit", "update", "destroy"].forEach(
        (a) => names.add(`${base}.${a}`),
      );
    }
    // class@method string form.
    for (const m of src.matchAll(/['"](\w[\w\\]*)@(\w+)['"]/g))
      actions.push({ cls: m[1].split("\\").pop(), method: m[2], rel });
    // [Class::class, 'method'] array form.
    for (const m of src.matchAll(
      /\[\s*([\w\\]+)::class\s*,\s*['"](\w+)['"]\s*\]/g,
    ))
      actions.push({ cls: m[1].split("\\").pop(), method: m[2], rel });
    // Route::view('uri','template').
    for (const m of src.matchAll(
      /Route::view\(\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]/g,
    ))
      views.push({ template: m[1], rel });
  }
  return { names, actions, views, source: srcAll };
}

/**
 * Kumpulkan gejala risiko halaman statis (L2). Mengembalikan gap siap-reconcile.
 */
async function collectPageRisks(norm, ctx) {
  const {
    views: viewInv,
    livewire,
    controllers,
    routeNames,
    routeActions,
  } = ctx;
  const risks = [];
  const push = (kind, topic, sev, codeFile, detail) =>
    risks.push({ topic, kind, severity: sev, codeFile, detail });

  const definedViewNames = new Set(viewInv.keys());
  // view livewire:<x> = sumber komponen x.
  const componentViewName = (kebab) => `livewire.${kebab}`;

  // 1) action rute → method controller ada?
  for (const a of routeActions) {
    const rel = controllers.get(a.cls);
    if (!rel) {
      push(
        "route-method-missing",
        `${a.cls}@${a.method}`,
        "CRITICAL",
        a.rel,
        `Rute menunjuk ${a.cls}@${a.method} tapi kelas ${a.cls} tidak ditemukan di app/Http/Controllers.`,
      );
      continue;
    }
    const src = await fs.readFile(path.join(norm, rel), "utf8").catch(() => "");
    if (src && !new RegExp(`function\\s+${a.method}\\s*\\(`).test(src))
      push(
        "route-method-missing",
        `${a.cls}@${a.method}`,
        "CRITICAL",
        a.rel,
        `Rute menunjuk ${a.cls}@${a.method} tapi method ${a.method}() tidak ada di ${rel}.`,
      );
  }

  // 2) Route::view target ada?
  for (const v of routeActionsViews(ctx)) {
    if (!definedViewNames.has(v.template))
      push(
        "missing-view",
        v.template,
        "CRITICAL",
        v.rel,
        `Route::view menunjuk view '${v.template}' tapi tidak ada resources/views/${v.template.replace(/\./g, "/")}.blade.php.`,
      );
  }

  // 3) Blade: @extends/@include/@component, route('x'), <livewire:x>, wire:*.
  for (const [dotted, rel] of viewInv.entries()) {
    const src = await fs.readFile(path.join(norm, rel), "utf8").catch(() => "");
    if (!src) continue;
    // 3a) <form method="post"> tanpa @csrf → 419 saat submit.
    if (
      /<form\b[^>]*method\s*=\s*["']post["']/i.test(src) &&
      !/@csrf|csrf_field|@method/i.test(src)
    )
      push(
        "form-missing-csrf",
        rel,
        "WARNING",
        rel,
        `${rel} punya <form method="post"> tanpa @csrf — submit akan ditolak HTTP 419.`,
      );
    // 3b) method="put|patch|delete" literal → browser tak dukung, wajib @method spoofing.
    if (/<form\b[^>]*method\s*=\s*["'](put|patch|delete)["']/i.test(src))
      push(
        "form-method-broken",
        rel,
        "WARNING",
        rel,
        `${rel} memakai <form method="…"> untuk verb non-POST — browser tak bisa mengirim PUT/PATCH/DELETE; route tak tersentuh. Pakai method="post" + @method().`,
      );
    for (const m of src.matchAll(
      /@(?:extends|include|includeIf|each|component)\(\s*['"]([^'"]+)['"]/g,
    )) {
      const t = m[1];
      if (t.startsWith("partials.") || definedViewNames.has(t)) continue;
      if (!definedViewNames.has(t))
        push(
          "missing-view",
          t,
          "CRITICAL",
          rel,
          `Blade ${rel}@include/@extends view '${t}' yang tidak ada.`,
        );
    }
    // Helper route('x') GLOBAL saja. Lookbehind mengecualikan `$request->route('token')`
    // (aksesor parameter rute Breeze) dan `Route::route(...)` — keduanya BUKAN generator URL.
    for (const m of src.matchAll(/(?<![\w$:>-])route\(\s*['"]([^'"]+)['"]/g)) {
      const n = m[1];
      if (routeNames.size && !routeNames.has(n))
        push(
          "undefined-route",
          n,
          "CRITICAL",
          rel,
          `Blade ${rel} memanggil route('${n}') tapi nama itu tidak terdaftar di routes/.`,
        );
    }
    // komponen Livewire dirender dari view  → cek tag di blade induk juga
    for (const m of src.matchAll(/<livewire:([a-z0-9-]+)/g)) {
      if (!livewire.has(m[1]))
        push(
          "missing-component",
          m[1],
          "CRITICAL",
          rel,
          `Blade ${rel} memakai <livewire:${m[1]}> tapi komponen ${m[1]} tak terdaftar di app/Livewire.`,
        );
    }
    for (const m of src.matchAll(/@livewire\(\s*['"]([a-z0-9-]+)['"]/g)) {
      if (!livewire.has(m[1]))
        push(
          "missing-component",
          m[1],
          "CRITICAL",
          rel,
          `Blade ${rel} memakai @livewire('${m[1]}') tapi komponen ${m[1]} tak terdaftar di app/Livewire.`,
        );
    }
    // wire:* milik komponen yang view-nya = livewire.<kebab>
    if (dotted.startsWith("livewire.")) {
      for (const m of src.matchAll(
        /@(?:extends|include)\(\s*['"](layouts\.[\w.]+)['"]/g,
      )) {
        push(
          "livewire-layout-directive",
          `${dotted}:${m[1]}`,
          "CRITICAL",
          rel,
          `Partial Livewire ${rel} memuat @extends/@include('${m[1]}') yang memicu MultipleRootElementsDetectedException / navbar ganda.`,
        );
      }
      const kebab = dotted.slice("livewire.".length);
      const comp = livewire.get(kebab);
      if (comp) {
        for (const m of src.matchAll(
          /wire:(?:click|submit|keydown(?:\.\w+)?|change|blur)="([a-zA-Z_]\w*)/g,
        )) {
          if (!comp.methods.has(m[1]))
            push(
              "wire-missing",
              `${kebab}::${m[1]}()`,
              "WARNING",
              rel,
              `View ${rel} memakai wire:...="${m[1]}" tapi method ${m[1]}() tak ada di kelas ${comp.class}.`,
            );
        }
        for (const m of src.matchAll(
          /wire:model(?:\.\w+)?="([a-zA-Z_]\w*)"/g,
        )) {
          if (!comp.props.has(m[1]))
            push(
              "wire-missing",
              `${kebab}::${m[1]}`,
              "WARNING",
              rel,
              `View ${rel} memakai wire:model="${m[1]}" tapi property \$${m[1]} tak ada di kelas ${comp.class}.`,
            );
        }
      }
    }
  }
  // 4) komponen dengan view() yang tak ada.
  for (const [kebab, comp] of livewire.entries()) {
    const src = await fs
      .readFile(path.join(norm, comp.rel), "utf8")
      .catch(() => "");
    const vm = src && src.match(/\bview\(\s*['"]([^'"]+)['"]/);
    if (vm && !definedViewNames.has(vm[1]))
      push(
        "missing-view",
        vm[1],
        "CRITICAL",
        comp.rel,
        `Komponen ${comp.class} merender view('${vm[1]}') yang tidak ada (harap ${componentViewName(kebab)}).`,
      );
  }

  // 5) dd()/dump() & env() tertinggal di app/ + routes/.
  let suspects = [];
  try {
    suspects = fg.sync(
      ["app/**/*.php", "routes/**/*.php", "database/**/*.php"],
      { cwd: norm, ignore: IGNORES, onlyFiles: true },
    );
  } catch (_) {
    suspects = [];
  }
  for (const rel of suspects.slice(0, 200)) {
    const src = await fs.readFile(path.join(norm, rel), "utf8").catch(() => "");
    if (!src) continue;
    const dbg = src.match(/\b(dd|dump)\s*\(/);
    if (dbg)
      push(
        "debug-leftover",
        rel,
        "WARNING",
        rel,
        `${rel} memanggil ${dbg[1]}() — halaman yang menyentuh jalur ini berhenti / mencetak mentah.`,
      );
    if (!/^config\//.test(rel)) {
      const envm = src.match(/\benv\s*\(\s*['"]/);
      if (envm)
        push(
          "env-in-code",
          rel,
          "WARNING",
          rel,
          `${rel} memakai env() langsung — akan null/pecah setelah config:cache.`,
        );
    }
  }
  // 6) controller: return view('x') yang tak ada file-nya (belum dicek di L2 lain).
  for (const rel of [...controllers.values()].slice(0, 200)) {
    const src = await fs.readFile(path.join(norm, rel), "utf8").catch(() => "");
    if (!src) continue;
    for (const m of src.matchAll(
      /\b(?:view|View::make|view)\(\s*['"]([\w.]+)['"]/g,
    )) {
      const t = m[1];
      if (t.startsWith("partials.") || definedViewNames.has(t)) continue;
      push(
        "controller-view-missing",
        t,
        "CRITICAL",
        rel,
        `${rel} memanggil view('${t}') tapi resources/views/${t.replace(/\./g, "/")}.blade.php tidak ada.`,
      );
    }
  }
  return risks;
}

// helper: Route::view target (dipisah agar mudah dibaca).
function routeActionsViews(ctx) {
  return ctx.routeViews || [];
}

/* ────────────────────────────── L3 · probe nyata ──────────────────────────── */

/**
 * (OPT-IN, NEXUS_QA_PROBE=1) Nyalakan `php artisan serve`, GET rute statis, tandai error.
 * Best-effort: kalau PHP/artisan tak ada, kembalikan [] (bukan error).
 */
async function probePages(norm) {
  if (process.env.NEXUS_QA_PROBE !== "1") return [];
  const { spawn } = require("child_process");
  const http = require("http");
  const port = 8_000 + ((Date.now() % 1000) | 0);
  const base = `http://127.0.0.1:${port}`;
  let uris = [];
  try {
    const src = await fs
      .readFile(path.join(norm, "routes", "web.php"), "utf8")
      .catch(() => "");
    for (const m of src.matchAll(
      /Route::(?:get|view|any)\(\s*['"]([^'"]*)['"]/g,
    ))
      if (!m[1].includes("{")) uris.push("/" + m[1].replace(/^\/+/, ""));
  } catch (_) {}
  uris = [...new Set(uris)].slice(0, 10);
  if (!uris.length) return [];

  const srv = spawn("php", ["artisan", "serve", `--port=${port}`], {
    cwd: norm,
    windowsHide: true,
  });
  const out = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const get = (p) =>
    new Promise((resolve) => {
      const req = http
        .get(base + p, { timeout: 4000 }, (res) => {
          let body = "";
          res.on("data", (d) => (body += d));
          res.on("end", () =>
            resolve({ status: res.statusCode, body: body.slice(0, 4000) }),
          );
        })
        .on("error", () => resolve(null));
      req.on("timeout", () => {
        req.destroy();
        resolve(null);
      });
    });
  try {
    await wait(6000); // beri waktu boot
    for (const p of uris) {
      const r = await get(p);
      if (!r) {
        out.push({
          topic: p,
          detail: `Tidak bisa terhubung ke ${p} (server tak angkat).`,
        });
        continue;
      }
      const looksBroken =
        r.status >= 400 ||
        /Whoops|Stack trace|\bException\b|Call to (?:undefined|fatal)|Undefined (?:variable|array key)|Deprecated:/.test(
          r.body,
        );
      if (looksBroken)
        out.push({
          topic: p,
          detail:
            `GET ${p} → HTTP ${r.status}` +
            (r.status >= 400 ? "" : " (error pada halaman 200)"),
        });
    }
  } catch (_) {
    /* best-effort */
  } finally {
    try {
      srv.kill();
    } catch (_) {}
  }
  return out;
}

/* ─────────────────────────────── bucket · render ──────────────────────────── */

function qaKeyOf(x) {
  return `${x.topic}|${x.kind}`;
}

async function reconcileQa(project, risks, at, root = REPO_ROOT) {
  return gap.reconcile({
    root,
    bucketRel: QA_JSONL_REL,
    resolvedRel: RESOLVED_REL,
    project,
    gaps: risks,
    closed: [],
    at,
    keyOf: qaKeyOf,
    makeRow: (g, prior, c) => ({
      at: prior ? prior.at : c.at,
      lastSeen: c.at,
      project: c.project,
      topic: g.topic,
      kind: g.kind,
      severity: g.severity,
      stale: !!g.stale,
      codeFile: g.codeFile || null,
      code: g.detail || null,
      reason: `Risiko mutu halaman: ${g.topic} (${g.kind}).`,
      suggestion: FIX_HINT[g.kind] || FIX_HINT["runtime-error"],
    }),
    makeResolved: (key, atMs, prj) => {
      const [topic, kind] = key.split("|");
      return { at: atMs, project: prj, topic, kind };
    },
  });
}

async function renderQaView(root = REPO_ROOT) {
  const jsonlPath = path.join(root, QA_JSONL_REL);
  const mdPath = path.join(root, QA_MD_REL);
  if (!(await fs.pathExists(jsonlPath))) return;
  const entries = await gap.readJsonl(jsonlPath);
  const raw = gap.groupEntries(entries, { keyOf: qaKeyOf });
  const groups = gap
    .sortGroupsByPriority(raw, (a, b) => a.key.localeCompare(b.key))
    .map((g) => {
      const rep = g.entries[0];
      const worst = g.entries.some((e) => e.severity === "CRITICAL")
        ? "CRITICAL"
        : rep.severity || "WARNING";
      return {
        topic: rep.topic,
        kind: rep.kind,
        severity: worst,
        stale: g.entries.every((e) => e.stale === true),
        projects: g.projects,
        first: g.first,
        last: g.last,
        detail: rep.code || "",
        files: [...new Set(g.entries.map((e) => e.codeFile).filter(Boolean))],
      };
    });

  const d = (s) => (s ? String(s).slice(0, 10) : "–");
  const byKind = {};
  for (const g of groups) (byKind[g.kind] ||= []).push(g);
  const crit = groups.filter((g) => g.severity === "CRITICAL").length;
  const staleCount = groups.filter((g) => g.stale).length;
  // Label berat: kritis merah; temuan berpenanda stale (severity turun INFO)
  // memakai 🟡 agar tak disangka bug aktif; sisanya oranye.
  const sevLabel = (g) =>
    g.severity === "CRITICAL"
      ? "🔴 kritis"
      : g.stale || g.severity === "INFO"
        ? "🟡 info"
        : "🟠 warning";

  const lines = [];
  lines.push("# 🩺 NEXUS QA Page-Health Bucket");
  lines.push("");
  lines.push(
    "> Gejala yang membuat halaman **gagal dibuka / marah saat disentuh**: error runtime dari log, view/method/rute/komponen yang hilang, `wire:*` tanpa pasangan, `dd()`/`env()` tertinggal.",
  );
  lines.push(
    "> **Sumber mesin:** `qa.jsonl` di folder ini — jangan edit file ini manual; isian/centangan **ditimpa tiap audit**.",
  );
  lines.push(
    "> 🟡 **Penanda STALE (🕒)** = error log yang lebih tua dari kode project (kemungkinan sudah teratasi). Baris tetap tampil tapi turun dari kritis ke info; audit ulang menegaskannya.",
  );
  lines.push(
    `> Dirender ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · **${
      groups.length
    } gejala** di **${new Set(entries.map((e) => e.project)).size} project** · ${crit} kritis${staleCount ? ` · ${staleCount} 🕒 teratasi` : ""}.`,
  );
  lines.push("");
  if (!groups.length) {
    lines.push("## Status: sehat ✅");
    lines.push("");
    lines.push(
      "_Tidak ada gejala terbuka — log bersih & semua halaman ber-rute punya view/method/rute yang lengkap._",
    );
    lines.push("");
    await fs.ensureDir(path.dirname(mdPath));
    await fs.writeFile(mdPath, lines.join("\n"), "utf8");
    return;
  }
  lines.push("## Cara menutup satu gejala");
  lines.push("");
  lines.push(
    "Perbaiki kodenya (lihat `Lokasi`), lalu **audit ulang** project-nya (`nexus audit <project>`) — gejala hilang sendiri begitu tak lagi terdeteksi. Riwayat: `resolved.jsonl`.",
  );
  lines.push("");
  lines.push("## Prioritas");
  lines.push("");
  lines.push("| # | Gejala | Jenis | Berat | Project | Terakhir |");
  lines.push("|---:|---|---|---|---:|---|");
  groups.slice(0, 30).forEach((g, i) => {
    lines.push(
      `| ${i + 1} | \`${g.topic}\`${g.stale ? " 🕒" : ""} | ${
        KIND_LABEL[g.kind] || g.kind
      } | ${sevLabel(g)} | ${g.projects.size} | ${d(g.last)} |`,
    );
  });
  lines.push("");
  for (const kind of Object.keys(byKind)) {
    lines.push(`## ${KIND_LABEL[kind] || kind} — ${byKind[kind].length}`);
    lines.push("");
    for (const g of byKind[kind]) {
      lines.push(`### \`${g.topic}\``);
      lines.push("");
      lines.push(
        `- **Berat:** ${sevLabel(g)} · **Dipantau di:** ${[...g.projects]
          .sort()
          .slice(0, 6)
          .join(", ")}${g.projects.size > 6 ? ", …" : ""}`,
      );
      if (g.stale)
        lines.push(
          `- **🕒 Penanda:** entri log lebih tua dari kode project — kemungkinan **sudah teratasi**; jalankan ulang app untuk memastikan (bukan bug aktif bila tak muncul lagi).`,
        );
      if (g.detail) lines.push(`- **Gejala:** ${g.detail}`);
      if (g.files.length)
        lines.push(
          `- **Lokasi:** ${g.files
            .slice(0, 4)
            .map((f) => `\`${f}\``)
            .join(", ")}`,
        );
      if (FIX_HINT[kind]) lines.push(`- **Betulkan di:** ${FIX_HINT[kind]}`);
      lines.push(
        `- **Status:** tercatat sejak ${d(g.first)}, terakhir dicek ${d(g.last)}.`,
      );
      lines.push("");
    }
  }
  await fs.ensureDir(path.dirname(mdPath));
  await fs.writeFile(mdPath, lines.join("\n"), "utf8");
}

/* ────────────────────────────────── scan() ────────────────────────────────── */

async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const findings = [];
  const norm = String(targetPath).replace(/\\/g, "/").replace(/\/+$/, "");
  const project = path.basename(String(targetPath));

  console.log(
    `🩺 '${SCANNER_NAME}' auditing page health (log + static risks)...`,
  );

  try {
    // ── L1: forensik log ──
    let logGaps = [];
    let logFiles = [];
    try {
      logFiles = fg.sync("storage/logs/*.log", { cwd: norm, onlyFiles: true });
    } catch (_) {}
    // Batas waktu build project — entri log lebih tua darinya dianggap basi.
    const buildMs = await computeBuildBaselineMs(norm);
    for (const rel of logFiles) {
      let text = "";
      try {
        text = await fs.readFile(path.join(norm, rel), "utf8");
      } catch (_) {
        continue;
      }
      if (text.length > 2_000_000) text = text.slice(-2_000_000); // hanya 2MB terakhir
      for (const g of parseLaravelLog(text, norm)) {
        // Recency: entri lebih tua dari sumber project → STALE (turun ke INFO +
        // penanda), bukan kritis. Baris tetap tampil agar mudah diverifikasi.
        const entryMs = Date.parse(String(g.last).replace(" ", "T"));
        const stale = buildMs > 0 && entryMs > 0 && entryMs < buildMs;
        logGaps.push({
          topic: `${g.exceptionClass || g.message.slice(0, 40)}@${g.location || "log"}`,
          kind: "runtime-error",
          severity: stale ? "INFO" : g.severity,
          stale,
          codeFile: g.location ? g.location.split(":")[0] : rel,
          detail:
            `${g.level} ×${g.count}${g.url ? ` · ${g.url}` : ""} — ${g.message}` +
            (g.location ? ` (di ${g.location})` : "") +
            (stale
              ? ` · 🕒 STALE: entri terakhir ${g.last} lebih tua dari sumber project (${new Date(buildMs).toISOString().slice(0, 10)}) — kemungkinan sudah teratasi.`
              : ""),
        });
      }
    }

    // ── L2: risiko statis ──
    const [viewInv, livewire, controllers, routeInfo] = await Promise.all([
      Promise.resolve(viewInventory(norm)),
      livewireInventory(norm),
      controllerIndex(norm),
      analyzeRoutes(norm),
    ]);
    const ctx = {
      views: viewInv,
      livewire,
      controllers,
      routeNames: routeInfo.names,
      routeActions: routeInfo.actions,
      routeViews: routeInfo.views,
    };
    let riskGaps = await collectPageRisks(norm, ctx);

    // ── L3: probe (opt-in) ──
    let probeGaps = [];
    const probe = await probePages(norm);
    for (const p of probe)
      probeGaps.push({
        topic: p.topic,
        kind: "page-probe-fail",
        severity: "CRITICAL",
        codeFile: "routes/web.php",
        detail: p.detail,
      });

    const allGaps = [...logGaps, ...riskGaps, ...probeGaps];

    // rekonsiliasi bucket per project + render view.
    const at = new Date().toISOString();
    const rec = await reconcileQa(project, allGaps, at, root);
    await renderQaView(root).catch(() => {});

    const critCount = allGaps.filter((g) => g.severity === "CRITICAL").length;

    // Temuan untuk audit: 1 ringkasan + maksimal 8 item teratas (tak membanjiri PlanningPhase).
    const top = [...allGaps]
      .sort(
        (a, b) =>
          (a.severity === "CRITICAL" ? 0 : 1) -
          (b.severity === "CRITICAL" ? 0 : 1),
      )
      .slice(0, 8);
    for (const g of top) {
      findings.push({
        severity: g.severity === "CRITICAL" ? "CRITICAL" : "WARNING",
        message: `[QA/${g.kind}] ${g.topic} — ${g.detail}`,
        file: g.codeFile || "system",
        rationale:
          "Halaman berisiko gagal dibuka; gejala ini terdeteksi deterministik dari log & kode, tanpa menebak.",
        recommendation:
          FIX_HINT[g.kind] +
          ` Daftar lengkap: ${path.join(QA_DIR_REL, "qa.md")} / \`nexus qa-gaps\`.`,
      });
    }

    if (!allGaps.length) {
      findings.push({
        severity: "SUCCESS",
        message: `QA ${project}: halaman sehat — tanpa gejala runtime/statis${
          rec.resolved ? ` (${rec.resolved} gejala lama tertutup)` : ""
        }.`,
        file: "system",
      });
    } else {
      findings.push({
        severity: critCount ? "CRITICAL" : "WARNING",
        message:
          `QA ${project}: ${allGaps.length} gejala mutu halaman` +
          ` (${critCount} kritis). ${top.length < allGaps.length ? `Ditampilkan ${top.length} teratas; ` : ""}` +
          `daftar + cara betulkan: ${path.join(QA_DIR_REL, "qa.md")}`,
        file: "system",
      });
    }
  } catch (err) {
    findings.push({
      severity: "ERROR",
      message: `qa-page-health-scanner error: ${err.message}`,
      file: "system",
    });
  }

  return findings;
}

module.exports = {
  scan,
  // Pipeline Scanner LLM (Tahap 2): manifest `llm:true` + id rulebook ini.
  getRulebookId: () => "qa",
  // diekspos untuk TDD — ini bagian paling mudah salah:
  parseLaravelLog,
  normalizeMessage,
  extractAppLocation,
  analyzeRoutes,
  viewInventory,
  livewireInventory,
  collectPageRisks,
  reconcileQa,
  renderQaView,
  REPO_ROOT,
  QA_JSONL_REL,
  QA_MD_REL,
  RESOLVED_REL,
};
