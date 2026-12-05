/**
 * 🧪 TDD Fixtures: Reasoning stream per-artefak (ImplementationPhase + ReasoningNote).
 *
 * Target: `_traceArtifact` (event deterministik gratis), `_traceArtifactNalar`
 * (narasi WHY per-artefak di balik NEXUS_IMPL_NALAR), `buildImplNalarPrompt`,
 * dan render `thinkLine` untuk event impl/impl_nalar.
 *
 * Sepenuhnya OFFLINE & deterministik: semua tulis ke os.tmpdir(), localAI.generate
 * di-stub (tak ada model dimuat). TIDAK menyentuh tests/sandboxes maupun jalur
 * bentuk blueprint — hanya membuktikan lapisan penjelasan fail-soft.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const RN = require("../../agent/core/reasoning/ReasoningNote");
const IP = require("../../agent/core/phases/ImplementationPhase");
const localAI = require("../../agent/core/LocalIntelligence");

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.log(`  ❌ ${name}`);
  }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "nexus-impl-think-"));
const readStream = (dir, project, stamp) =>
  fs.readFileSync(path.join(dir, `${project}__${stamp}.thinking.md`), "utf8");
// Instance nyata (mewarisi IP.prototype) — karena _traceArtifact memanggil
// this._implThinkCtx, pola call(plainObj) shim tidak berlaku di jalur run()
// produksi (run() sudah memanggil banyak this.generateX pada instance asli).
const ctx = (dir, project, stamp) => {
  const self = Object.create(IP.prototype);
  self.engine = { _r2Think: { RN, dir, project, stamp } };
  return self;
};
const bare = (engine) => {
  const self = Object.create(IP.prototype);
  if (engine !== undefined) self.engine = engine;
  return self;
};

// ── 1. buildImplNalarPrompt — murni, memuat konteks, tegaskan BUKAN JSON ──
console.log("🚀 buildImplNalarPrompt (murni)...");
(function prompt() {
  const p = RN.buildImplNalarPrompt({
    kind: "Livewire",
    name: "TaskBoard",
    project: "todo-app",
    detail: "4 properti",
  });
  check(
    "memuat kind+name+project",
    p.includes("Livewire") && p.includes("TaskBoard") && p.includes("todo-app"),
  );
  check("memuat konteks detail", p.includes("4 properti"));
  check(
    "minta MENGAPA + JANGAN JSON",
    /MENGAPA/.test(p) && /JANGAN JSON/.test(p),
  );
  const min = RN.buildImplNalarPrompt({});
  check(
    "sah tanpa argumen (fallback, deterministik)",
    typeof min === "string" && min.includes("kode"),
  );
})();

// ── 2. thinkLine event impl / impl_nalar — ikon + nama + detail ──
console.log("\n— 2. thinkLine impl & impl_nalar —");
(function thinkLine() {
  const at = new Date(0);
  const impl = RN.thinkLine({
    at,
    event: "impl",
    kind: "Model",
    name: "Post",
    detail: "2 kolom/field",
  });
  check(
    "impl punya ikon 🧱 + nama + detail",
    impl.includes("🧱") &&
      impl.includes("`Post`") &&
      impl.includes("2 kolom/field"),
  );
  const nalar = RN.thinkLine({
    at,
    event: "impl_nalar",
    kind: "Livewire",
    name: "TaskBoard",
    detail: "alasan singkat",
  });
  check(
    "impl_nalar punya ikon 💭 + kind",
    nalar.includes("💭") &&
      nalar.includes("Livewire") &&
      nalar.includes("alasan singkat"),
  );
})();

// ── 3. _traceArtifact — tulis baris impl ke stream run yang sama; no-op tanpa ctx ──
console.log("\n— 3. _traceArtifact (event gratis) —");
(function traceArtifact() {
  const dir = tmp();
  const project = "tdd-app";
  const stamp = "20261030-000000";
  const self = ctx(dir, project, stamp);
  IP.prototype._traceArtifact.call(self, "Model", {
    name: "Post",
    columns: ["id", "title"],
  });
  IP.prototype._traceArtifact.call(self, "Livewire", { name: "TaskBoard" });
  const out = readStream(dir, project, stamp);
  check(
    "baris Model ditulis dengan jumlah kolom",
    out.includes("🧱 Model `Post`") && out.includes("2 kolom/field"),
  );
  check(
    "baris Livewire ditulis (tanpa detail kosong)",
    out.includes("🧱 Livewire `TaskBoard`"),
  );

  // tanpa ctx (reasoning OFF / cache-HIT) → no-op, tak menulis apa pun, tak melempar
  const before = fs.readdirSync(dir).length;
  IP.prototype._traceArtifact.call(bare({}), "Model", { name: "X" });
  IP.prototype._traceArtifact.call(bare(), "Model", { name: "X" });
  check(
    "tanpa engine._r2Think → no-op (tak buat file)",
    fs.readdirSync(dir).length === before,
  );
})();

// ── 4. _traceArtifactNalar — gated flag, cap, fail-soft, sanitasi JSON ──
console.log("\n— 4. _traceArtifactNalar (nalar LLM per-artefak) —");
(async function traceNalar() {
  const origGen = localAI.generate;
  const dir = tmp();
  const project = "tdd-nalar";
  const stamp = "20261030-000001";
  const makeSelf = () => ctx(dir, project, stamp);
  try {
    // (a) flag=0 → TIDAK panggil generate sama sekali, tak tulis baris.
    process.env.NEXUS_IMPL_NALAR = "0";
    let calls = 0;
    localAI.generate = async () => {
      calls++;
      return "Sebuah alasan yang cukup panjang untuk lolos sanitasi.";
    };
    await IP.prototype._traceArtifactNalar.call(makeSelf(), "Model", {
      name: "Post",
    });
    check("NEXUS_IMPL_NALAR=0 → tak panggil LLM", calls === 0);

    // (b) default ON → panggil LLM, tulis baris impl_nalar.
    delete process.env.NEXUS_IMPL_NALAR;
    const self2 = makeSelf();
    await IP.prototype._traceArtifactNalar.call(self2, "Model", {
      name: "Post",
      columns: ["id"],
    });
    check("default ON → 1 panggilan LLM", calls === 1);
    check(
      "baris impl_nalar ditulis ke stream",
      readStream(dir, project, stamp).includes("💭 nalar Model `Post`"),
    );

    // (c) cap NEXUS_IMPL_NALAR_MAX=2 → maks 2 panggilan walau dipanggil 5×.
    process.env.NEXUS_IMPL_NALAR_MAX = "2";
    const self3 = makeSelf();
    calls = 0;
    for (let i = 0; i < 5; i++) {
      await IP.prototype._traceArtifactNalar.call(self3, "Livewire", {
        name: `C${i}`,
      });
    }
    check("cap MAX=2 → hanya 2 panggilan (bukan 5)", calls === 2);
    delete process.env.NEXUS_IMPL_NALAR_MAX;

    // (d) sanitasi: model keluar JSON → diabaikan (tak ditulis sebagai pikiran).
    const self4 = makeSelf();
    localAI.generate = async () => '{"a":1}';
    const beforeJson = readStream(dir, project, stamp);
    await IP.prototype._traceArtifactNalar.call(self4, "Model", {
      name: "Jsonia",
    });
    check(
      "keluaran JSON → tak ditulis sebagai nalar",
      readStream(dir, project, stamp) === beforeJson,
    );

    // (e) fail-soft: generate melempar → tak crash, tak tulis.
    const self5 = makeSelf();
    localAI.generate = async () => {
      throw new Error("model offline");
    };
    const beforeErr = readStream(dir, project, stamp);
    let threw = false;
    try {
      await IP.prototype._traceArtifactNalar.call(self5, "Model", {
        name: "Boom",
      });
    } catch {
      threw = true;
    }
    check(
      "generate error → fail-soft (tak melempar ke pemanggil)",
      !threw && readStream(dir, project, stamp) === beforeErr,
    );

    // (f) tanpa ctx → no-op walau flag ON.
    localAI.generate = async () => "alasan cukup panjang untuk lolos sanitasi.";
    const selfNoCtx = bare({});
    const save = process.env.NEXUS_IMPL_NALAR;
    delete process.env.NEXUS_IMPL_NALAR;
    await IP.prototype._traceArtifactNalar.call(selfNoCtx, "Model", {
      name: "Ghost",
    });
    check(
      "tanpa ctx → no-op meski flag ON",
      !readStream(dir, project, stamp).includes("Ghost"),
    );
    if (save !== undefined) process.env.NEXUS_IMPL_NALAR = save;
  } finally {
    localAI.generate = origGen;
    delete process.env.NEXUS_IMPL_NALAR;
    delete process.env.NEXUS_IMPL_NALAR_MAX;
  }
})().then(() => {
  if (failures) {
    console.error(`\n❌ ImplReasoningStream fixtures: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log(
    "\n✅ ImplReasoningStream fixtures: all checks passed (stream per-artefak + nalar opt-in)",
  );
});
