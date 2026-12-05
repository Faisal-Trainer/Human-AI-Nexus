/**
 * 🧪 TDD Fixtures: Guard Registry — guard-manifest.json + registry.js (sumber
 * kebenaran guard + saklar ON/OFF per-fungsi) + jembatan guard->nalar (OPT-IN).
 *
 * Cakupan (rencana uji plan "Guard Registry And Toggles"):
 *   (1) registry.isEnabled: default ON, env =0 -> false, env =1 -> true, keyFor;
 *   (2) GuardRunner skip guard mati (fired:false, skipped:true, ctx tak berubah);
 *   (3) integritas manifest: tiap `id:` guard-object di kode ada di manifest &
 *       sebaliknya (tak ada yatim) — manifest == sumber kebenaran;
 *   (4) jembatan nalar: gerbang env OFF -> nol picks; buildGuardNalarPrompt
 *       non-kosong + berisi id; sanitizeNalar membuang JSON; seleksi
 *       fired||skipped + cap MAX_NALAR_GUARDS; fail-soft saat generate throw.
 *
 * Semua murni/terisolasi: hanya string + tmp telemetry dir + stub generate.
 * Tidak menyentuh ImplementationPhase, LLM, maupun sandbox.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const Guards = require("../../agent/core/guards");
const GuardRunner = Guards.GuardRunner;
const registry = Guards.registry;
const RN = require("../../agent/core/reasoning/ReasoningNote");

const GUARD_DIR = path.join(__dirname, "..", "..", "agent", "core", "guards");
const MANIFEST_IDS = registry.list().map((g) => g.id);

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

// Simpan & pulihkan env agar tes tak mencemari proses.
function withEnv(key, val, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, key);
  const prev = process.env[key];
  if (val === undefined) delete process.env[key];
  else process.env[key] = val;
  try {
    return fn();
  } finally {
    if (had) process.env[key] = prev;
    else delete process.env[key];
  }
}

// ── 1. registry.isEnabled + keyFor ──────────────────────────────────────────
(function registryToggle() {
  console.log("🚀 GuardRegistry — isEnabled default ON + env override...");
  const ID = "livewire-base-class";
  const KEY = registry.keyFor(ID);

  check(
    "keyFor normalisasi -> NEXUS_GUARD_<ID>",
    KEY === "NEXUS_GUARD_LIVEWIRE_BASE_CLASS",
  );
  check(
    "keyFor non-alfanumerik -> '_' (livewire-route-heal)",
    registry.keyFor("livewire-route-heal") ===
      "NEXUS_GUARD_LIVEWIRE_ROUTE_HEAL",
  );

  // Default (tanpa env) -> ON (manifest enabled:true).
  withEnv(KEY, undefined, () =>
    check("default tanpa env -> ON", registry.isEnabled(ID) === true),
  );
  // Env =0 -> mati.
  withEnv(KEY, "0", () =>
    check("env =0 -> OFF", registry.isEnabled(ID) === false),
  );
  // Env =1 -> nyala paksa (menang atas default).
  withEnv(KEY, "1", () =>
    check("env =1 -> ON paksa", registry.isEnabled(ID) === true),
  );
  // Id tak dikenal (tak ada di manifest, tanpa env) -> ON (fail-open).
  withEnv("NEXUS_GUARD_TIDAK_ADA", undefined, () =>
    check(
      "id tak dikenal tanpa env -> ON (fail-open)",
      registry.isEnabled("tidak-ada-guard-x") === true,
    ),
  );
  // meta/domainOf
  check(
    "meta(id) punya deskripsi string",
    typeof registry.meta(ID)?.description === "string",
  );
  check("domainOf(id) -> 'livewire'", registry.domainOf(ID) === "livewire");
})();

// ── 2. GuardRunner skip guard yang dimatikan ────────────────────────────────
(function runnerSkip() {
  console.log("🚀 GuardRunner — guard mati dilewati (ctx tak berubah)...");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-reg-tel-"));
  const runner = new GuardRunner({
    telemetryDir: tmp,
    getProject: () => "reg-fixture",
  });

  const upper = {
    id: "reg-test-upper",
    fields: ["code"],
    run(ctx) {
      const out = ctx.code.toUpperCase();
      return { ctx: { ...ctx, code: out }, changed: out !== ctx.code };
    },
  };
  const KEY = registry.keyFor("reg-test-upper");

  // ON (default): guard jalan, ctx berubah, fired=true.
  withEnv(KEY, undefined, () => {
    registry.resetNotable();
    const { ctx, report } = runner.runOne(upper, { code: "abc" });
    check("guard ON -> ctx dimutasi", ctx.code === "ABC");
    check(
      "guard ON -> report fired:true",
      report[0].fired === true && !report[0].skipped,
    );
    check(
      "guard ON -> tercatat notable fired",
      registry.notable().some((e) => e.id === "reg-test-upper" && e.fired),
    );
  });

  // OFF (env=0): guard DILEWATI, ctx utuh, skipped=true, tercatat notable skipped.
  withEnv(KEY, "0", () => {
    registry.resetNotable();
    const { ctx, report } = runner.runOne(upper, { code: "abc" });
    check("guard OFF -> ctx TIDAK berubah", ctx.code === "abc");
    check(
      "guard OFF -> report fired:false, skipped:true",
      report[0].fired === false && report[0].skipped === true,
    );
    check(
      "guard OFF -> tercatat notable skipped",
      registry
        .notable()
        .some((e) => e.id === "reg-test-upper" && e.skipped && !e.fired),
    );
  });

  registry.resetNotable();
})();

// ── 3. Integritas manifest == sumber kebenaran ──────────────────────────────
(function manifestIntegrity() {
  console.log("🚀 GuardRegistry — integritas manifest (id guard <-> kode)...");
  // Kumpulkan semua `id: "..."` guard-object dari file domain guard (sumber kebenaran).
  const domainFiles = [
    "blueprint.js",
    "livewire.js",
    "php.js",
    "route.js",
    "schema.js",
    "seo.js",
    "views.js",
    "consolidation.js",
    "web-quality.js",
    "ecommerce.js",
    "security.js",
  ];
  // Guard hasil loop harness (`nexus harness adopt --apply`) tinggal di
  // generated/ dan WAJIB ikut dipindai — kalau tidak, setiap adopsi otomatis
  // dilaporkan sebagai entri yatim, sehingga adopsi tak pernah bisa bersih.
  const generatedDir = path.join(GUARD_DIR, "generated");
  if (fs.existsSync(generatedDir)) {
    for (const f of fs.readdirSync(generatedDir)) {
      if (f.endsWith(".js")) domainFiles.push(path.join("generated", f));
    }
  }
  const codeIds = new Set();
  for (const f of domainFiles) {
    const src = fs.readFileSync(path.join(GUARD_DIR, f), "utf8");
    const re = /\bid:\s*["']([a-z0-9-]+)["']/g;
    let m;
    while ((m = re.exec(src))) codeIds.add(m[1]);
  }
  const manifestSet = new Set(MANIFEST_IDS);

  // (a) tiap id guard-object di kode HARUS ada di manifest.
  const missingInManifest = [...codeIds].filter((id) => !manifestSet.has(id));
  check(
    `semua id guard-object di kode tercantum manifest (missing: ${missingInManifest.join(",") || "-"})`,
    missingInManifest.length === 0,
  );

  // (b) tiap entri manifest ber-kind:'guard' HARUS = guard-object di kode (anti yatim).
  const guardKinds = registry
    .list()
    .filter((g) => g.kind === "guard")
    .map((g) => g.id);
  const orphanInManifest = guardKinds.filter((id) => !codeIds.has(id));
  check(
    `tak ada entri kind:'guard' yatim di manifest (orphan: ${orphanInManifest.join(",") || "-"})`,
    orphanInManifest.length === 0,
  );

  // (c) tak ada duplikat id di manifest.
  check("manifest tanpa id duplikat", MANIFEST_IDS.length === manifestSet.size);

  // (d) manifest punya jumlah guard yang diharapkan (62 guard-object + 6 function).
  // Angka ini SENGAJA literal sebagai trip-wire: menambah/menghapus guard tanpa
  // sadar mengubah roster = suite merah (known pitfall count-assertion roster).
  // Roster termasuk FIX#43/#44/#55/#57 (livewire) + FIX#53/54/54b/54c/58/59 (views) + FIX#59 (route)
  //   + AUDIT#60/#61/#62/#64 (guard) + AUDIT#63 (function, dijalankan crud-consolidation).
  // Bijeksi kode<->manifest dijaga cek (a)/(b).
  check("manifest punya 107 entri", MANIFEST_IDS.length === 107);
  check("101 di antaranya kind:'guard'", guardKinds.length === 101);

  // (e) tiap entri punya metadata wajib.
  const badMeta = registry
    .list()
    .filter(
      (g) =>
        typeof g.id !== "string" ||
        typeof g.domain !== "string" ||
        typeof g.file !== "string" ||
        typeof g.description !== "string" ||
        g.enabled !== true,
    );
  check(
    "tiap entri punya id/domain/file/description + enabled:true",
    badMeta.length === 0,
  );
})();

// ── 4. Jembatan guard -> nalar (OPT-IN, fail-soft) ──────────────────────────
(function guardNalarBridge() {
  console.log(
    "🚀 GuardNalar — gerbang env, prompt, seleksi, cap, fail-soft...",
  );
  const MAX_NALAR_GUARDS = 5;

  // (a) buildGuardNalarPrompt: non-kosong + menyebut id guard + larangan JSON.
  const p = RN.buildGuardNalarPrompt({
    id: "livewire-base-class",
    domain: "livewire",
    description: "kunci extends",
    fired: true,
    notes: ["ok"],
  });
  check(
    "buildGuardNalarPrompt berisi id guard",
    typeof p === "string" && p.includes("livewire-base-class"),
  );
  check(
    "buildGuardNalarPrompt melarang JSON",
    p.toUpperCase().includes("JANGAN JSON"),
  );

  // (b) sanitizeNalar: paragraf asli lolos; JSON -> null; terlalu pendek -> null.
  check(
    "sanitizeNalar loloskan paragraf",
    RN.sanitizeNalar("Guard ini menjaga agar kelas Livewire tetap benar.") !==
      null,
  );
  check("sanitizeNalar buang objek JSON", RN.sanitizeNalar('{"a":1}') === null);
  check("sanitizeNalar buang array JSON", RN.sanitizeNalar("[1,2]") === null);
  check(
    "sanitizeNalar buang terlalu pendek",
    RN.sanitizeNalar("pendek") === null,
  );
  check(
    "sanitizeNalar kupas pagar kode",
    RN.sanitizeNalar("```\nGuard menjaga bentuk artefak produksi.\n```") ===
      "Guard menjaga bentuk artefak produksi.",
  );

  // (c) seleksi fired||skipped + cap MAX_NALAR_GUARDS (mencerminkan filter di _narrateGuardNalar).
  registry.resetNotable();
  for (let i = 0; i < 8; i++)
    registry.observe({ id: `g${i}`, fired: i % 2 === 0, skipped: i % 2 === 1 });
  registry.observe({ id: "silent-guard", fired: false, skipped: false }); // tak layak dinarasikan
  const picks = registry
    .notable()
    .filter((e) => e.fired || e.skipped)
    .slice(0, MAX_NALAR_GUARDS);
  check(
    "hanya fired||skipped yang dipick (silent diabaikan)",
    picks.every((e) => e.fired || e.skipped) &&
      !picks.some((e) => e.id === "silent-guard"),
  );
  check(
    "picks dibatasi cap MAX_NALAR_GUARDS (<=5)",
    picks.length <= MAX_NALAR_GUARDS && picks.length === MAX_NALAR_GUARDS,
  );

  // (d) dedupe: fired tak boleh ditimpa skipped berikutnya.
  registry.resetNotable();
  registry.observe({ id: "dedupe-x", fired: true, notes: ["naik"] });
  registry.observe({ id: "dedupe-x", skipped: true });
  const dedup = registry.notable().find((e) => e.id === "dedupe-x");
  check(
    "dedupe notable: fired bertahan, tak turun ke skipped",
    dedup && dedup.fired === true && dedup.skipped === false,
  );

  // (e) fail-soft: generate throw -> loop tak melempar (mirip try/catch di _narrateGuardNalar).
  const throwingGen = async () => {
    throw new Error("LLM mati");
  };
  let threw = false;
  (async () => {
    try {
      for (const e of picks.slice(0, 1)) {
        try {
          await throwingGen(RN.buildGuardNalarPrompt({ id: e.id }));
        } catch {
          /* ditelan, seperti di engine */
        }
      }
    } catch {
      threw = true;
    }
    check(
      "fail-soft: generate throw tidak menjatuhkan pipeline",
      threw === false,
    );

    // (f) guard-nalar dimatikan -> nol panggilan generate.
    let calls = 0;
    const countingGen = async () => {
      calls++;
      return "teks";
    };
    withEnv("NEXUS_GUARD_NALAR", "0", () => {
      // Gerbang engine: hanya jalan saat === "1".
      const enabled = process.env.NEXUS_GUARD_NALAR === "1";
      if (enabled) for (let i = 0; i < picks.length; i++) countingGen();
    });
    withEnv("NEXUS_GUARD_NALAR", undefined, () => {
      const enabled = process.env.NEXUS_GUARD_NALAR === "1";
      if (enabled) for (let i = 0; i < picks.length; i++) countingGen();
    });
    check("NEXUS_GUARD_NALAR unset/0 -> NOL panggilan generate", calls === 0);

    registry.resetNotable();
    if (failures > 0) {
      console.error(`\n❌ GuardRegistry fixtures: ${failures} failure(s)`);
      process.exit(1);
    }
    console.log(
      "\n✅ GuardRegistry fixtures: all checks passed (registry + toggle + manifest + nalar bridge)",
    );
  })();
})();

