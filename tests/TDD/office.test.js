// tests/TDD/office.test.js
// 🧪 TDD Test: Nexus Office — tail NDJSON, agregasi state, auth token, validasi kontrol.
// Jalan via: bun tests/TDD/runner.js  (atau langsung: bun tests/TDD/office.test.js)

const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const fs = require("fs-extra");

const OfficeServer = require("../../agent/core/office/OfficeServer");
const { tailNdjson, redact } = OfficeServer;

const tmpRoot = path.join(os.tmpdir(), `nexus-office-test-${Date.now()}`);
const sandboxesDir = path.join(tmpRoot, "tests", "sandboxes");

function section(name, projects) {
  return { 1: { label: name, projects } };
}

async function assertEqual(actual, expected, label) {
  assert.strictEqual(
    actual,
    expected,
    `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
  console.log(`   ✅ ${label}`);
}

async function testTailNdjson() {
  console.log("   — tailNdjson & redaction");
  const file = path.join(tmpRoot, "tail.ndjson");
  const good = {
    trace_id: "T1",
    timestamp: "2026-10-20T00:00:00+08:00",
    level: "INFO",
    agent: "NexusEngine",
    event: "SYSTEM_LOG",
    message: "hello 🧪",
    duration_ms: 5,
  };
  await fs.writeFile(
    file,
    [
      JSON.stringify(good),
      "BARIS RUSAK {{{",
      JSON.stringify({
        ...good,
        message: "using sk-abcdefghij0123456789ABCDEFGH key",
      }),
    ].join("\n"),
  );
  const tail = await tailNdjson(file, 5);
  assertEqual(
    tail.lines.length,
    2,
    "tailNdjson skip baris rusak (2 baris valid)",
  );
  assertEqual(tail.lines[0].message, "hello 🧪", "emoji utuh terbaca");
  assert.ok(
    !tail.lines[1].message.includes("sk-abcdefghij"),
    "API key terredaksi",
  );
  console.log("   ✅ redact(): " + redact("token=supersecretvalue123"));
}

async function testCollectState() {
  console.log("   — agregasi state per project");
  // proj-done: punya cycle summary
  const doneDir = path.join(sandboxesDir, "proj-done");
  await fs.outputJson(
    path.join(
      doneDir,
      "nexus",
      "docs",
      "memory",
      "raw",
      "reports",
      "cycle_summary_1.json",
    ),
    { duration_ms: 488673 },
  );
  // proj-working: NDJSON hari ini, mtime baru
  const workDir = path.join(sandboxesDir, "proj-working");
  const orchFile = path.join(
    workDir,
    "logs",
    "orchestration",
    "2026-10-20.ndjson",
  );
  await fs.outputFile(
    orchFile,
    JSON.stringify({
      timestamp: "2026-10-20T00:00:00+08:00",
      agent: "CoderAgent",
      event: "TASK_DONE",
      message: "generating",
      duration_ms: 10,
    }),
  );
  const now = new Date();
  await fs.utimes(orchFile, now, now);
  // proj-failed: DLQ tanpa summary
  await fs.outputJson(
    path.join(sandboxesDir, "proj-failed", "logs", "dead_letter_queue.json"),
    [{ task_id: "X", error: { agent: "QA" } }],
  );
  // proj-bare: folder kosong = built
  await fs.ensureDir(path.join(sandboxesDir, "proj-bare"));

  const server = new OfficeServer({
    rootPath: tmpRoot,
    sandboxesDir,
    catalog: section("Test Section", [
      "proj-done",
      "proj-working",
      "proj-failed",
      "proj-bare",
      "proj-missing",
    ]),
  });
  // heartbeat task back-office: distill berjalan (pid test ini hidup), forge sudah selesai
  const officeDir = path.join(tmpRoot, "logs", "office");
  await fs.outputJson(path.join(officeDir, "distill_status.json"), {
    task: "distill",
    phase: "running",
    pid: process.pid,
    at: new Date().toISOString(),
  });
  await fs.outputJson(path.join(officeDir, "forge_status.json"), {
    task: "forge",
    phase: "done",
    pid: 999997,
    at: new Date().toISOString(),
  });
  // telemetri RAG: 1 baris valid segar + 1 baris rusak
  await fs.outputFile(
    path.join(officeDir, "rag_activity.jsonl"),
    JSON.stringify({
      at: new Date().toISOString(),
      query: "livewire route repair",
      hits: 3,
      bestScore: 0.812,
    }) + "\n{rusak\n",
  );
  const state = await server.collectState();
  const byName = Object.fromEntries(
    state.sections[0].projects.map((p) => [p.name, p]),
  );
  assertEqual(byName["proj-done"].state, "done", "proj-done => done");
  assertEqual(
    byName["proj-done"].cycleMs,
    488673,
    "cycleMs dibaca dari summary",
  );
  assertEqual(
    byName["proj-working"].state,
    "working",
    "proj-working => working (mtime segar)",
  );
  assertEqual(
    byName["proj-failed"].state,
    "failed",
    "proj-failed => failed (DLQ)",
  );
  assertEqual(byName["proj-bare"].state, "built", "proj-bare => built");
  assertEqual(byName["proj-missing"].state, "idle", "proj-missing => idle");
  assertEqual(state.tasks.distill.active, true, "distill aktif (pid hidup)");
  assertEqual(state.tasks.forge.active, false, "forge tidak aktif (done)");
  assertEqual(state.rag.perMin, 1, "rag.perMin hitung baris valid");
  assertEqual(state.rag.lastHits, 3, "rag.lastHits dari query terakhir");
  await server.stop();
}

async function testHttpAuthAndControl() {
  console.log("   — HTTP: auth token + validasi kontrol");
  // spawner stub: pid tidak hidup, jadi tak ada proses asli yang spawn
  const stubSpawner = () => ({ pid: 999998, on() {}, unref() {} });
  const server = new OfficeServer({
    rootPath: tmpRoot,
    sandboxesDir,
    port: 0,
    catalog: section("Test Section", ["proj-done"]),
    spawner: stubSpawner,
  });
  const { token } = await server.start();
  const base = `http://127.0.0.1:${server.port}`;

  // health tanpa token => 200
  const health = await fetch(`${base}/api/health`);
  assertEqual(health.status, 200, "/api/health tanpa token => 200");

  // state tanpa token => 401
  const noTok = await fetch(`${base}/api/state`);
  assertEqual(noTok.status, 401, "/api/state tanpa token => 401");

  // state dengan token => 200 + struktur valid
  const ok = await fetch(`${base}/api/state`, {
    headers: { "X-Office-Token": token },
  });
  assertEqual(ok.status, 200, "/api/state dengan token => 200");
  const json = await ok.json();
  assert.ok(
    Array.isArray(json.sections) &&
      json.sections[0].projects[0].name === "proj-done",
    "struktur state valid",
  );

  const postJson = (p, body) =>
    fetch(`${base}${p}`, {
      method: "POST",
      headers: { "X-Office-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  // validasi kontrol
  assertEqual(
    (await postJson("/api/control/start", { section: 11 })).status,
    400,
    "section 11 => 400",
  );
  assertEqual(
    (await postJson("/api/control/start", { section: "1; rm" })).status,
    400,
    "section string => 400",
  );
  assertEqual(
    (await postJson("/api/control/start", { section: 1, maxMinutes: 0 }))
      .status,
    400,
    "maxMinutes 0 => 400",
  );

  // start sukses (stub) => 200, pid tercatat
  const started = await postJson("/api/control/start", {
    section: 3,
    maxMinutes: 60,
  });
  assertEqual(started.status, 200, "start valid => 200 (spawner stub)");
  const sJson = await started.json();
  assertEqual(sJson.pid, 999998, "pid stub tercatat");

  // stop tanpa runner hidup => 409 (pid stub tidak ada di OS)
  assertEqual(
    (await postJson("/api/control/stop", {})).status,
    409,
    "stop tanpa runner hidup => 409",
  );

  await server.stop();
}

async function testCommandConsole() {
  console.log("   — Command Console: allowlist, validasi arg, job store");
  const { validateCommandArgs, NON_INTERACTIVE_COMMANDS } = OfficeServer;

  // Validasi level fungsi (tanpa HTTP).
  assertEqual(validateCommandArgs("status", []), null, "status [] => ok");
  assert.ok(
    validateCommandArgs("run", []),
    "run (interaktif) ditolak => pesan error",
  );
  assert.ok(
    validateCommandArgs("sandbox", ["--target", "a; rm -rf /"]),
    "arg dgn metachar shell ditolak",
  );
  assert.ok(validateCommandArgs("sandbox", ['a"b']), "arg dgn kutip ditolak");
  assert.ok(
    validateCommandArgs(
      "sandbox",
      Array.from({ length: 13 }, (_, i) => `a${i}`),
    ),
    ">12 arg ditolak",
  );
  assertEqual(
    NON_INTERACTIVE_COMMANDS.some((c) => c.name === "office"),
    false,
    "office tidak ada di allowlist",
  );

  // HTTP end-to-end dgn spawner stub (pid 999998 tidak hidup => tak ada proses asli).
  let lastArgv = null;
  const stubSpawner = (execPath, argv) => {
    lastArgv = argv;
    return { pid: 999998, on() {}, unref() {} };
  };
  const server = new OfficeServer({
    rootPath: tmpRoot,
    sandboxesDir,
    port: 0,
    catalog: section("Test Section", ["proj-done"]),
    spawner: stubSpawner,
  });
  const { token } = await server.start();
  const base = `http://127.0.0.1:${server.port}`;
  const H = { "X-Office-Token": token, "Content-Type": "application/json" };

  // Semua /api/command/* menolak tanpa token.
  assertEqual(
    (await fetch(`${base}/api/command/jobs`)).status,
    401,
    "/api/command/jobs tanpa token => 401",
  );
  assertEqual(
    (
      await fetch(`${base}/api/command/start`, {
        method: "POST",
        body: "{}",
      })
    ).status,
    401,
    "/api/command/start tanpa token => 401",
  );

  // Daftar perintah => 200 + berisi allowlist.
  const cmds = await (
    await fetch(`${base}/api/command/commands`, { headers: H })
  ).json();
  assert.ok(
    Array.isArray(cmds.commands) &&
      cmds.commands.some((c) => c.name === "sandbox"),
    "/api/command/commands => list sandbox tersedia",
  );

  // Command non-allowlist => 400.
  assertEqual(
    (
      await fetch(`${base}/api/command/start`, {
        method: "POST",
        headers: H,
        body: JSON.stringify({ command: "run", args: [] }),
      })
    ).status,
    400,
    "command 'run' (non-allowlist) => 400",
  );
  // Arg tidak aman => 400.
  assertEqual(
    (
      await fetch(`${base}/api/command/start`, {
        method: "POST",
        headers: H,
        body: JSON.stringify({ command: "sandbox", args: ["a && evil"] }),
      })
    ).status,
    400,
    "arg tidak aman => 400",
  );

  // Command valid => 200 + job tercatat + argv bersih (shell:false, main.js entry).
  const started = await fetch(`${base}/api/command/start`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      command: "sandbox",
      args: ["--section", "1", "--project", "url-shortener-app"],
    }),
  });
  assertEqual(started.status, 200, "command valid => 200 (spawner stub)");
  const sJson = await started.json();
  assert.ok(sJson.id && sJson.pid === 999998, "respon berisi id + pid stub");
  assert.equal(
    lastArgv[1],
    "sandbox",
    "argv[1] = command; args diteruskan tanpa string user ke shell",
  );
  assert.deepEqual(
    lastArgv.slice(2),
    ["--section", "1", "--project", "url-shortener-app"],
    "args dipass-through utuh",
  );

  // Jobs => menemukan job barusan, ditandai tidak hidup (pid stub) => phase exited.
  const jobs = await (
    await fetch(`${base}/api/command/jobs`, { headers: H })
  ).json();
  const job = jobs.jobs.find((j) => j.id === sJson.id);
  assert.ok(job, "/api/command/jobs memuat job baru");
  assertEqual(job.alive, false, "job pid stub => alive false");
  assertEqual(job.phase, "exited", "running+pid-mati dinormalkan => exited");

  // Log => 200 + id valid; id jahat (traversal) => 400.
  assertEqual(
    (await fetch(`${base}/api/command/log?id=${sJson.id}`, { headers: H }))
      .status,
    200,
    "/api/command/log id valid => 200",
  );
  assertEqual(
    (
      await fetch(`${base}/api/command/log?id=../../etc/passwd`, {
        headers: H,
      })
    ).status,
    400,
    "/api/command/log idTraversal => 400",
  );

  // Stop job yang pid-nya tidak hidup => 409 (sudah berhenti).
  assertEqual(
    (
      await fetch(`${base}/api/command/stop`, {
        method: "POST",
        headers: H,
        body: JSON.stringify({ id: sJson.id }),
      })
    ).status,
    409,
    "stop job mati => 409",
  );

  await server.stop();
}

async function testGuardWall() {
  console.log("   — Dinding Guard: collectGuardTelemetry + /api/guards");
  const today = new Date().toISOString().slice(0, 10);
  const gdir = path.join(tmpRoot, "logs", "guard-telemetry");
  await fs.outputJson(path.join(gdir, `guard-telemetry-${today}.json`), {
    version: 1,
    updatedAt: new Date().toISOString(),
    totals: {
      "nexus-php-guard/undef-symbol": { runs: 10, fired: 4 },
      "nexus-php-guard/sql-inject": { runs: 8, fired: 2 },
    },
    runs: [],
    summary: { runs: 6, firedRuns: 3 },
  });
  await fs.outputFile(
    path.join(gdir, "pairs.jsonl"),
    [
      JSON.stringify({
        ts: `${today}T01:00:00.000Z`,
        project: "p",
        pipeline: "nexus-php-guard",
        guard: "undef-symbol",
        before: "x",
        after: "y",
      }),
      JSON.stringify({
        ts: `${today}T02:30:00.000Z`,
        guard: "undef-symbol",
      }),
      JSON.stringify({ ts: "2000-01-01T00:00:00.000Z", guard: "stale" }),
      "{rusak",
    ].join("\n") + "\n",
  );

  const server = new OfficeServer({
    rootPath: tmpRoot,
    sandboxesDir,
    port: 0,
    catalog: section("Test Section", ["proj-done", "proj-failed"]),
  });

  // Unit: tallies totals + pairs hari ini saja, baris rusak diabaikan.
  const gt = await server.collectGuardTelemetry();
  assertEqual(gt.totals[0].guard, "undef-symbol", "totals terurut fired desc");
  assertEqual(gt.totals[0].fired, 4, "fired undef-symbol = 4");
  assertEqual(gt.summary.firedTotal, 6, "firedTotal = 4+2");
  assertEqual(gt.pairs.today, 2, "pairs hari ini = 2 (stale+rusak dibuang)");
  assert.deepEqual(
    gt.pairs.byGuard[0],
    { guard: "undef-symbol", count: 2 },
    "byGuard tally undef-symbol=2",
  );

  // State ringkas: guards + dlq ikut terbaca utk chip HUD.
  const state = await server.collectState();
  assertEqual(state.guards.firedTotal, 6, "state.guards.firedTotal");
  assertEqual(state.guards.topGuard, "undef-symbol", "state.guards.topGuard");
  assertEqual(state.dlq.count, 1, "state.dlq.count dari project failed");

  // Endpoint /api/guards: auth + struktur.
  const { token } = await server.start();
  const base = `http://127.0.0.1:${server.port}`;
  assertEqual(
    (await fetch(`${base}/api/guards`)).status,
    401,
    "/api/guards tanpa token => 401",
  );
  const ok = await fetch(`${base}/api/guards`, {
    headers: { "X-Office-Token": token },
  });
  assertEqual(ok.status, 200, "/api/guards dengan token => 200");
  const gj = await ok.json();
  assert.ok(
    gj.summary.firedTotal === 6 && Array.isArray(gj.totals),
    "respon /api/guards berisi summary + totals",
  );
  await server.stop();

  // Best-effort: tanpa telemetri (folder tak ada) => kosong, bukan error.
  const empty = new OfficeServer({
    rootPath: path.join(tmpRoot, "kosong-" + Date.now()),
    sandboxesDir,
    catalog: section("S", []),
  });
  const eg = await empty.collectGuardTelemetry();
  assertEqual(eg.summary.firedTotal, 0, "tanpa file => firedTotal 0");
  assertEqual(eg.totals.length, 0, "tanpa file => totals kosong");
  await empty.stop();
}

async function testCrewScanners() {
  console.log("   — Kru: collectScanners dari manifest (scanner = agen)");
  const dir = path.join(tmpRoot, "agent", "tools", "scanners");
  await fs.outputJson(path.join(dir, "manifest.json"), {
    scanners: [
      { name: "cyber-security", entrypoint: "cyber-security.js" },
      {
        name: "academics-themed-scanner",
        entrypoint: "academics-themed-scanner.js",
      },
      { name: "gone-scanner", entrypoint: "gone-scanner.js" }, // file hilang
    ],
  });
  await fs.outputFile(
    path.join(dir, "cyber-security.js"),
    "// manual\nmodule.exports={};\n",
  );
  await fs.outputFile(
    path.join(dir, "academics-themed-scanner.js"),
    "/*\n * x\n * Source Theme: academics\n */\nmodule.exports={};\n",
  );

  const server = new OfficeServer({
    rootPath: tmpRoot,
    sandboxesDir,
    catalog: section("S", []),
  });
  const crew = await server.collectScanners({
    "academics-themed-scanner": "proj-x",
  });
  await assertEqual(crew.length, 3, "3 scanner dari manifest");
  const themed = crew.find((c) => c.id === "academics-themed-scanner");
  await assertEqual(themed.kind, "themed", "kind themed via Source Theme");
  await assertEqual(
    themed.active,
    true,
    "active bila id jadi agent project working",
  );
  await assertEqual(themed.activeOn, "proj-x", "activeOn = nama project");
  assert(themed.focus.includes("Academics"), "focus memuat nama tema");
  const man = crew.find((c) => c.id === "cyber-security");
  await assertEqual(man.kind, "manual", "kind manual (tanpa penanda)");
  await assertEqual(man.active, false, "idle bila bukan agent aktif");
  const gone = crew.find((c) => c.id === "gone-scanner");
  await assertEqual(
    gone.kind,
    "manual",
    "file hilang tetap tampil dari manifest (dianggap manual)",
  );
  await assertEqual(
    crew[0].id,
    "academics-themed-scanner",
    "themed diurut ke depan",
  );

  // Best-effort: tanpa manifest => kosong, bukan error.
  const noMan = new OfficeServer({
    rootPath: path.join(tmpRoot, "kosong-crew-" + Date.now()),
    sandboxesDir,
    catalog: section("S", []),
  });
  const empty = await noMan.collectScanners({});
  await assertEqual(empty.length, 0, "tanpa manifest => kru kosong");
  await server.stop();
  await noMan.stop();
}

async function testScannerActivity() {
  console.log(
    "   — Liveness kru: collectScannerActivity (SCANNER_* lintas project)",
  );
  const now = Date.now();
  const recent = new Date(now).toISOString(); // < window → working
  const stale = new Date(now - 120000).toISOString(); // 2 mnt → lewat window
  const name = "proj-scan";
  const orchDir = path.join(sandboxesDir, name, "logs", "orchestration");
  const line = (o) => JSON.stringify(o);
  await fs.outputFile(
    path.join(orchDir, "run.ndjson"),
    [
      line({
        timestamp: stale,
        level: "INFO",
        agent: "academics-themed-scanner",
        event: "SCANNER_TRIGGERED",
        message: "x",
      }),
      line({
        timestamp: recent,
        level: "INFO",
        agent: "cyber-security",
        event: "SCANNER_TRIGGERED",
        message: "x",
      }),
      line({
        timestamp: recent,
        level: "INFO",
        agent: "Orchestrator",
        event: "SCANNER_EXECUTED",
        message: "x",
      }),
      line({
        timestamp: recent,
        level: "INFO",
        agent: "cyber-security",
        event: "SCANNER_FINISHED",
        message: "x",
      }),
    ].join("\n") + "\n",
  );

  const server = new OfficeServer({
    rootPath: tmpRoot,
    sandboxesDir,
    catalog: section("Scan", [name]),
  });
  const act = await server.collectScannerActivity();
  const cs = act.byId["cyber-security"];
  await assertEqual(cs.working, true, "trigger baru → working");
  await assertEqual(cs.workingOn, name, "workingOn = project");
  await assertEqual(cs.runsToday, 1, "1 trigger hari ini");
  await assertEqual(
    act.byId["Orchestrator"],
    undefined,
    "SCANNER_EXECUTED (agent=Orchestrator) diabaikan",
  );
  const db = act.byId["academics-themed-scanner"];
  await assertEqual(db.working, false, "trigger usang → tak working");
  await assertEqual(db.runsToday, 1, "tetap terhitung runsToday");
  assert(!!db.lastAt, "lastAt terisi");

  // Terapkan ke daftar kru (collectScanners pakai objek per-id).
  const crew = await server.collectScanners(act.byId);
  const crewCs = crew.find((c) => c.id === "cyber-security");
  await assertEqual(crewCs.active, true, "kru: cyber-security aktif");
  await assertEqual(crewCs.activeOn, name, "kru: activeOn project");
  const crewDb = crew.find((c) => c.id === "academics-themed-scanner");
  await assertEqual(crewDb.runsToday, 1, "kru: runsToday tersalur");
  await server.stop();
}

async function run() {
  console.log("🧪 Running office.test.js...");
  await fs.ensureDir(tmpRoot);
  try {
    await testTailNdjson();
    await testCollectState();
    await testGuardWall();
    await testCrewScanners();
    await testScannerActivity();
    await testHttpAuthAndControl();
    await testCommandConsole();
    console.log("✅ Nexus Office tests passed!\n");
  } finally {
    await fs.remove(tmpRoot).catch(() => {});
  }
}

run().catch((err) => {
  console.error("❌ office.test.js Failed:", err.message);
  fs.remove(tmpRoot).catch(() => {});
  process.exit(1);
});
