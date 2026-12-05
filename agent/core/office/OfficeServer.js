// agent/core/office/OfficeServer.js
// NEXUS OFFICE — server dashboard 3D read-only + kontrol sandbox.
//
// Prinsip keamanan (terinspirasi yugienugraha/ruang):
//  - Bind 127.0.0.1 saja; token lokal wajib untuk semua /api/* kecuali /api/health.
//  - Tidak pernah menulis ke tests/sandboxes/ — hanya membaca artefak pipeline.
//  - Input browser tidak pernah masuk ke string shell: hanya integer tervalidasi.
//  - Log di-redaksi (API key / token) sebelum dikirim ke browser.

const http = require("node:http");
const fs = require("fs-extra");
const fsp = require("node:fs").promises; // FileHandle read — fs-extra.open tidak menyediakan .read()
const path = require("path");
const crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");

const ROOT_PATH = path.join(__dirname, "..", "..", "..");
const SANDBOXES_DIR = path.join(ROOT_PATH, "tests", "sandboxes");
const UI_DIST_DIR = path.join(__dirname, "..", "..", "office", "dist");
const RUNNER_PATH = path.join(
  ROOT_PATH,
  "tests",
  "TDD",
  "sandbox-master-runner.js",
);
const DEFAULT_CATALOG = require(
  path.join(ROOT_PATH, "tests", "TDD", "sandbox-projects-catalog.js"),
);

const WORKING_WINDOW_MS = 180 * 1000; // NDJSON mtime < 3 menit => working
const STATE_CACHE_TTL_MS = 5000;

// ── Redaksi secret sederhana utk pesan log yang dikirim ke browser
function redact(text) {
  if (typeof text !== "string") return text;
  return text
    .replace(/sk-[A-Za-z0-9_-]{20,}/g, "[REDACTED_KEY]")
    .replace(
      /(api[_-]?key|token|secret|password)["']?\s*[:=]\s*["']?[^\s"',}]{8,}/gi,
      "$1=[REDACTED]",
    );
}

/**
 * Baca N baris terakhir file NDJSON (chunked, cap 256 KB).
 * @param {string} file
 * @param {number} n
 * @returns {Promise<{lines: object[], mtimeMs: number}>}
 */
async function tailNdjson(file, n = 3) {
  const out = { lines: [], mtimeMs: 0 };
  try {
    const stat = await fs.stat(file);
    out.mtimeMs = stat.mtimeMs;
    const size = stat.size;
    const CAP = 256 * 1024;
    const start = size > CAP ? size - CAP : 0;
    const fh = await fsp.open(file, "r");
    try {
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      const raw = buf.toString("utf8").split("\n");
      // buang baris paling awal kalau terpotong di tengah
      if (start > 0 && raw.length > 0) raw.shift();
      const parsed = [];
      for (const line of raw.slice(-n * 4)) {
        const t = line.trim();
        if (!t) continue;
        try {
          const obj = JSON.parse(t);
          if (obj && typeof obj === "object") parsed.push(obj);
        } catch (_) {
          /* baris rusak — skip */
        }
      }
      out.lines = parsed.slice(-n).map((o) => ({
        ...o,
        message: redact(o.message),
      }));
    } finally {
      await fh.close();
    }
  } catch (_) {
    /* file tidak ada / tidak terbaca */
  }
  return out;
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (_) {
    return false;
  }
}

// Perintah cli.js/main.js yang NON-INTERAKTIF (tidak memanggil ask()) sehingga
// aman dijalankan headless dari Command Console. Dikecualikan: run, office,
// help, install, update, dell/uninstall (interaktif/destruktif).
const NON_INTERACTIVE_COMMANDS = [
  { name: "audit", hint: "audit repo/target (--root, --target)" },
  { name: "skills", hint: "daftar skill agent" },
  { name: "agents", hint: "daftar agent spesialis" },
  { name: "harvest", hint: "panen knowledge sandbox" },
  { name: "refactor", hint: "fase refactor (--target)" },
  { name: "update-skills", hint: "sinkron skill ke HUB" },
  { name: "distill", hint: "distilasi knowledge ke HUB" },
  {
    name: "forge",
    hint: "re-forge scanner existing per-rak (dry-run; --apply untuk eksekusi)",
  },
  {
    name: "prune-scanners",
    hint: "arsipkan scanner yatim (dry-run; --apply untuk hapus)",
  },
  { name: "status", hint: "tampilkan status engine" },
  { name: "dlq", hint: "tampilkan Dead Letter Queue" },
  { name: "sandbox", hint: "sandal TDD (--section N, --project nama)" },
  { name: "train", hint: "pipeline dataset+training" },
  { name: "vault", hint: "sinkronisasi Obsidian vault" },
  { name: "graph", hint: "bangun knowledge graph" },
  { name: "dataset", hint: "ekstraksi dataset" },
  { name: "colab", hint: "bahan siap-Colab (--general|--scanner|--all)" },
  { name: "blueprint", hint: "generate blueprint project" },
  { name: "lessons", hint: "daftar lesson tersimpan" },
  { name: "gaps", hint: "ringkasan semua gap lintas keahlian" },
  { name: "doc-gaps", hint: "bucket materi/doc yang dibutuhkan (--all)" },
  { name: "qa-gaps", hint: "bucket mutu halaman (error/route/view)" },
  { name: "research", hint: "serap artikel riset (--url|--ingest)" },
  { name: "harness", hint: "loop refinement guard (status|probe|propose|compose)" },
  { name: "guard-dataset", hint: "rakit dataset LoRA perbaikan guard" },
  { name: "guard-forge-dataset", hint: "rakit dataset LoRA guard-forge" },
  { name: "scan-dataset", hint: "rakit dataset LoRA khusus scanner" },
  { name: "scan-train", hint: "latih adapter LoRA + GGUF per-scanner" },
  { name: "clear-cache", hint: "bersihkan+backup cache" },
  { name: "extract-dataset", hint: "ekstraktor dataset" },
  { name: "retro-extract", hint: "ekstraksi retro dataset" },
];
const ALLOWED_COMMANDS = new Set(NON_INTERACTIVE_COMMANDS.map((c) => c.name));

// Validasi argumen: hanya token "bersih" tanpa spasi/kutip/metachar shell.
// Karena spawn memakai argv array + shell:false, ini lapisan pertahanan kedua.
const SAFE_ARG_RE = /^[A-Za-z0-9_.,:\/=/-]+$/;
function validateCommandArgs(command, args) {
  if (typeof command !== "string" || !ALLOWED_COMMANDS.has(command)) {
    return "command tidak ada dalam daftar yang diperbolehkan";
  }
  if (!Array.isArray(args) || args.length > 12) {
    return "args harus array (maks 12)";
  }
  for (const a of args) {
    if (typeof a !== "string" || a.length === 0 || a.length > 64) {
      return "setiap arg harus string 1-64 char";
    }
    if (!SAFE_ARG_RE.test(a)) {
      return `arg tidak aman: ${a.slice(0, 24)}`;
    }
  }
  return null; // ok
}

// Baca N baris terakhir file plain-text (bukan NDJSON), cap 256 KB.
async function tailPlain(file, n = 40) {
  try {
    const stat = await fs.stat(file);
    const size = stat.size;
    const CAP = 256 * 1024;
    const start = size > CAP ? size - CAP : 0;
    const fh = await fsp.open(file, "r");
    try {
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      let lines = buf.toString("utf8").split("\n");
      if (start > 0 && lines.length > 0) lines.shift(); // buang baris terpotong
      lines = lines.filter((l) => l.trim() !== "");
      return lines.slice(-n).map(redact);
    } finally {
      await fh.close();
    }
  } catch (_) {
    return [];
  }
}

class OfficeServer {
  /**
   * @param {object} options
   * @param {string} options.rootPath
   * @param {number} options.port
   * @param {object} options.catalog — section -> {label, projects}
   * @param {function} options.spawner — injectable utk test (default child_process.spawn)
   */
  constructor(options = {}) {
    this.rootPath = options.rootPath || ROOT_PATH;
    this.port = Number.isInteger(options.port) ? options.port : 3001; // 0 = port acak (test)
    this.catalog = options.catalog || DEFAULT_CATALOG;
    this.spawner = options.spawner || spawn;
    this.officeDir = path.join(this.rootPath, "logs", "office");
    this.sandboxesDir = options.sandboxesDir || SANDBOXES_DIR;
    this.runnerPath = options.runnerPath || RUNNER_PATH;
    this.tokenPath = path.join(this.officeDir, "token.json");
    this.pidPath = path.join(this.officeDir, "runner.pid");
    this.statusPath = path.join(this.officeDir, "runner_status.json");
    this.activePath = path.join(this.officeDir, "active_project.json");
    // Direktori job Command Console: tiap perintah CLI = <id>.json + <id>.log
    this.jobsDir = path.join(this.officeDir, "jobs");
    // Direktori telemetri GuardRunner (dinding guard) — best-effort read-only.
    this.guardDir = path.join(this.rootPath, "logs", "guard-telemetry");
    this.mainScript =
      options.mainScript || path.join(ROOT_PATH, "agent", "main.js");
    this.startedAt = Date.now();
    this._stateCache = null;
    this.server = null;
  }

  // ── Token ────────────────────────────────────────────────────────────────
  async ensureToken() {
    try {
      const saved = await fs.readJson(this.tokenPath);
      if (saved && typeof saved.token === "string") {
        this.token = saved.token;
        return this.token;
      }
    } catch (_) {
      /* generate baru */
    }
    await fs.ensureDir(this.officeDir);
    this.token = crypto.randomBytes(16).toString("hex");
    await fs
      .writeJson(this.tokenPath, {
        token: this.token,
        at: new Date().toISOString(),
      })
      .catch(() => {});
    try {
      await fs.chmod(this.tokenPath, 0o600);
    } catch (_) {
      /* windows: chmod best-effort */
    }
    return this.token;
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────
  async start() {
    await this.ensureToken();
    this.server = http.createServer((req, res) => this._dispatch(req, res));
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, "127.0.0.1", resolve);
    });
    this.port = this.server.address().port;
    return { url: `http://127.0.0.1:${this.port}`, token: this.token };
  }

  async stop() {
    if (this.server) {
      // Bun/Node: fetch memakai keep-alive socket. server.close() tidak resolve
      // sampai koneksi aktif habis, sehingga test yang memanggil stop() lalu
      // await tahap berikutnya bisa tertahan. Paksa tutup koneksi (idle+aktif).
      if (typeof this.server.closeAllConnections === "function") {
        this.server.closeAllConnections();
      }
      await new Promise((res) => this.server.close(res));
      this.server = null;
    }
  }

  // ── Routing ──────────────────────────────────────────────────────────────
  async _dispatch(req, res) {
    const url = new URL(req.url, `http://127.0.0.1:${this.port}`);
    const p = url.pathname;
    try {
      if (p === "/api/health")
        return this._json(res, 200, {
          ok: true,
          version: this._version(),
          uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
        });
      if (p.startsWith("/api/")) {
        if (req.headers["x-office-token"] !== this.token)
          return this._json(res, 401, { error: "Invalid office token" });
        if (p === "/api/state")
          return this._json(res, 200, await this.collectState());
        if (p === "/api/activity")
          return this._json(
            res,
            200,
            await this.collectActivity(
              Number(url.searchParams.get("limit")) || 20,
            ),
          );
        if (p === "/api/dlq")
          return this._json(res, 200, await this.collectDlq());
        if (p === "/api/guards")
          return this._json(res, 200, await this.collectGuardTelemetry());
        if (p === "/api/quality-dashboard") {
          const { collectQualityDashboard } = require("../audit/QualityDashboard");
          const projParam = url.searchParams.get("project");
          const projectPath = projParam
            ? path.join(this.rootPath, "tests", "sandboxes", path.basename(projParam))
            : this.rootPath;
          return this._json(
            res,
            200,
            await collectQualityDashboard({
              rootPath: this.rootPath,
              projectPath,
            }),
          );
        }
        if (p === "/api/control/status")
          return this._json(res, 200, await this.controlStatus());
        if (req.method === "POST" && p === "/api/control/start")
          return await this._handleStart(req, res);
        if (req.method === "POST" && p === "/api/control/stop")
          return await this._handleStop(req, res);
        // ── Command Console (jalankan perintah cli.js non-interaktif) ──
        if (p === "/api/command/commands")
          return this._json(res, 200, {
            commands: NON_INTERACTIVE_COMMANDS,
          });
        if (p === "/api/command/jobs")
          return this._json(res, 200, await this._handleCommandJobs());
        if (p === "/api/command/log")
          return await this._handleCommandLog(url, res);
        if (req.method === "POST" && p === "/api/command/start")
          return await this._handleCommandStart(req, res);
        if (req.method === "POST" && p === "/api/command/stop")
          return await this._handleCommandStop(req, res);
        return this._json(res, 404, { error: "Unknown API route" });
      }
      return this._serveStatic(res, p);
    } catch (err) {
      return this._json(res, 500, { error: err.message });
    }
  }

  _version() {
    try {
      return (
        require(path.join(this.rootPath, "package.json")).version || "0.0.0"
      );
    } catch (_) {
      return "0.0.0";
    }
  }

  _json(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(body);
    return undefined;
  }

  // ── State agregasi ───────────────────────────────────────────────────────
  async collectState() {
    if (
      this._stateCache &&
      Date.now() - this._stateCache.at < STATE_CACHE_TTL_MS
    ) {
      return this._stateCache.data;
    }
    const [runnerStatus, activeProject, pidRaw, distillRaw, forgeRaw] =
      await Promise.all([
        fs.readJson(this.statusPath).catch(() => null),
        fs.readJson(this.activePath).catch(() => null),
        fs.readFile(this.pidPath, "utf8").catch(() => ""),
        fs
          .readJson(path.join(this.officeDir, "distill_status.json"))
          .catch(() => null),
        fs
          .readJson(path.join(this.officeDir, "forge_status.json"))
          .catch(() => null),
      ]);
    const runnerPid = parseInt(pidRaw.trim(), 10) || null;
    const runnerAlive = isPidAlive(runnerPid);
    const taskAlive = (t) =>
      t && t.phase === "running" && isPidAlive(t.pid)
        ? { ...t, active: true }
        : t
          ? { ...t, active: false }
          : null;

    const sections = [];
    const hud = {
      working: 0,
      done: 0,
      built: 0,
      failed: 0,
      idle: 0,
      totalProjects: 0,
    };
    let dlqTotal = 0;
    for (const [id, cfg] of Object.entries(this.catalog)) {
      const projects = [];
      for (const name of cfg.projects) {
        const info = await this._projectState(name, {
          runnerStatus,
          activeProject,
        });
        projects.push(info);
        hud[info.state] = (hud[info.state] || 0) + 1;
        hud.totalProjects += 1;
        dlqTotal += info.dlqCount || 0;
      }
      sections.push({ id: Number(id), label: cfg.label, projects });
    }

    // 🧑‍🔧 Kru = agen scanner (representasi nyata agen di kantor).
    // Sumber kebenaran: agent/tools/scanners/manifest.json. Liveness diambil dari
    // SELURUH event SCANNER_TRIGGERED hari ini lintas project (bukan hanya event
    // terakhir) — lihat collectScannerActivity(); agent = scanner id.
    const scannerAct = await this.collectScannerActivity();
    const scanners = await this.collectScanners(scannerAct.byId);

    // 🛡️ ringkasan guard (chip HUD + papan dinding) dari telemetri GuardRunner.
    const gt = await this.collectGuardTelemetry();
    const guards = {
      firedTotal: gt.summary.firedTotal,
      pairsToday: gt.pairs.today,
      topGuard: gt.topFired[0]?.guard || null,
    };

    // 🧭 ringkasan aktivitas RAG (vault → kantor) dari telemetri SemanticEngine
    const ragTail = await tailNdjson(
      path.join(this.officeDir, "rag_activity.jsonl"),
      60,
    );
    const ragLast = ragTail.lines[ragTail.lines.length - 1] || null;
    const rag = {
      perMin: ragTail.lines.filter(
        (l) => l.at && Date.now() - new Date(l.at).getTime() < 60_000,
      ).length,
      lastAt: ragLast?.at || null,
      lastQuery: ragLast?.query || null,
      lastHits:
        ragLast && typeof ragLast.hits === "number" ? ragLast.hits : null,
    };

    const data = {
      at: new Date().toISOString(),
      runner: {
        pid: runnerPid,
        alive: runnerAlive,
        status: runnerStatus,
        statusAgeSec: runnerStatus?.at
          ? Math.round(
              (Date.now() - new Date(runnerStatus.at).getTime()) / 1000,
            )
          : null,
      },
      tasks: { distill: taskAlive(distillRaw), forge: taskAlive(forgeRaw) },
      rag,
      guards,
      dlq: { count: dlqTotal },
      activeProject,
      hud,
      sections,
      scanners,
    };
    this._stateCache = { at: Date.now(), data };
    return data;
  }

  /**
   * Daftar Kru (agen scanner) dari manifest + header file scanner.
   * focus & kind diturunkan dari penanda `Source Theme:`/`Source Wisdom:`;
   * `active`/`activeOn` dari peta agen yang sedang bekerja.
   * Best-effort: manifest hilang ⇒ daftar kosong (bukan error).
   * @param {{[agentId:string]: string}} [activeMap]
   */
  async collectScanners(activeMap = {}) {
    const dir = path.join(this.rootPath, "agent", "tools", "scanners");
    const man = await fs
      .readJson(path.join(dir, "manifest.json"))
      .catch(() => null);
    const entries = Array.isArray(man && man.scanners) ? man.scanners : [];
    const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
    const out = [];
    for (const s of entries) {
      const id = String(s.name || (s.entrypoint || "").replace(/\.js$/, ""));
      if (!id) continue;
      const file = s.entrypoint || `${id}.js`;
      let theme = null;
      let wisdom = null;
      try {
        const head = await fs.readFile(path.join(dir, file), "utf8");
        const t = head.match(/Source Theme:\s*(\S+)/);
        const w = head.match(/Source Wisdom:\s*(\S+)/);
        theme = t ? t[1] : null;
        wisdom = w ? w[1] : null;
      } catch (_) {
        /* file hilang — tetap tampilkan dari manifest */
      }
      const isThemed = !!theme || /-themed-scanner$/.test(id);
      const base = theme || id.replace(/-themed-scanner$/, "");
      const pretty = String(base).split("-").map(cap).join(" ");
      const focus = isThemed ? `${pretty} · tema` : `${pretty} Verification`;
      const v = activeMap[id];
      const rec =
        typeof v === "string" ? { working: true, workingOn: v } : v || {};
      out.push({
        id,
        file,
        theme,
        wisdom,
        kind: isThemed ? "themed" : "manual",
        focus,
        active: !!rec.working,
        activeOn: rec.workingOn || null,
        lastAt: rec.lastAt || null,
        runsToday: rec.runsToday || 0,
      });
    }
    out.sort((a, b) =>
      a.kind === b.kind
        ? a.id.localeCompare(b.id)
        : a.kind === "themed"
          ? -1
          : 1,
    );
    return out;
  }

  /**
   * Liveness Kru: scan SELURUH event `SCANNER_*` pada NDJSON terbaru tiap project
   * (tail terukur, bukan cuma event terakhir) dan agregasi per scanner id.
   *   • working   → ada SCANNER_TRIGGERED berumur < windowMs (proxy "sedang jalan";
   *                 scanner timeouts ~30 dtk, jadi window pendek cukup akurat)
   *   • workingOn → project tempat trigger terbaru
   *   • lastAt    → timestamp SCANNER_* terbaru
   *   • runsToday → jumlah SCANNER_TRIGGERED ber-tanggal (UTC) hari ini
   * SCANNER_EXECUTED dikecualikan dari atribusi (agent-nya "Orchestrator").
   * Semua best-effort: project tanpa log dilewati.
   * @param {number} [windowMs=90000]
   * @returns {Promise<{byId: Object, windowMs: number}>}
   */
  async collectScannerActivity(windowMs = 90_000) {
    const byId = {};
    const bump = (id) =>
      (byId[id] ||= {
        working: false,
        workingOn: null,
        lastAt: null,
        runsToday: 0,
      });
    const today = new Date().toISOString().slice(0, 10);
    const now = Date.now();
    for (const cfg of Object.values(this.catalog)) {
      for (const name of cfg.projects) {
        const orchDir = path.join(
          this.sandboxesDir,
          name,
          "logs",
          "orchestration",
        );
        let files;
        try {
          files = (await fs.readdir(orchDir))
            .filter((f) => f.endsWith(".ndjson"))
            .sort();
        } catch (_) {
          continue;
        }
        if (!files.length) continue;
        const tail = await tailNdjson(
          path.join(orchDir, files[files.length - 1]),
          200,
        );
        for (const e of tail.lines) {
          const ev = e.event;
          if (typeof ev !== "string" || !ev.startsWith("SCANNER_")) continue;
          const id = e.agent;
          if (!id || id === "Orchestrator") continue;
          const ts = Date.parse(e.timestamp || "");
          if (Number.isNaN(ts)) continue;
          const g = bump(id);
          if (!g.lastAt || ts > Date.parse(g.lastAt)) g.lastAt = e.timestamp;
          if (ev === "SCANNER_TRIGGERED") {
            if (now - ts < windowMs) {
              g.working = true;
              g.workingOn = name;
            }
            if (new Date(ts).toISOString().slice(0, 10) === today)
              g.runsToday++;
          }
        }
      }
    }
    return { byId, windowMs };
  }

  async _projectState(name, { runnerStatus, activeProject }) {
    const dir = path.join(this.sandboxesDir, name);
    const exists = await fs.pathExists(dir);
    const base = {
      name,
      dir,
      exists,
      state: "idle",
      cycleCount: 0,
      cycleMs: null,
      dlqCount: 0,
      lastEvent: null,
      logAgeSec: null,
      phase: null,
    };
    if (!exists) return base;

    // cycle summary
    const reportsDir = path.join(
      dir,
      "nexus",
      "docs",
      "memory",
      "raw",
      "reports",
    );
    let cycleMs = 0;
    try {
      const files = (await fs.readdir(reportsDir)).filter(
        (f) => f.startsWith("cycle_summary") && f.endsWith(".json"),
      );
      base.cycleCount = files.length;
      for (const f of files) {
        const j = await fs.readJson(path.join(reportsDir, f)).catch(() => null);
        const ms =
          j && (j.duration_ms ?? j.total_duration_ms ?? j.cycle_duration_ms);
        if (typeof ms === "number") cycleMs += ms;
      }
      base.cycleMs = base.cycleCount > 0 ? cycleMs : null;
    } catch (_) {
      /* belum ada reports */
    }

    // DLQ per project
    try {
      const dlq = await fs.readJson(
        path.join(dir, "logs", "dead_letter_queue.json"),
      );
      base.dlqCount = Array.isArray(dlq) ? dlq.length : 0;
    } catch (_) {
      /* DLQ kosong */
    }

    // orchestration NDJSON terbaru
    const orchDir = path.join(dir, "logs", "orchestration");
    try {
      const files = (await fs.readdir(orchDir))
        .filter((f) => f.endsWith(".ndjson"))
        .sort();
      if (files.length > 0) {
        const latest = path.join(orchDir, files[files.length - 1]);
        const tail = await tailNdjson(latest, 1);
        if (tail.lines.length > 0) {
          const e = tail.lines[tail.lines.length - 1];
          base.lastEvent = {
            timestamp: e.timestamp,
            agent: e.agent,
            event: e.event,
            level: e.level,
            message: redact(e.message),
            duration_ms: e.duration_ms,
          };
        }
        base.logAgeSec = Math.round((Date.now() - tail.mtimeMs) / 1000);
        if (tail.mtimeMs && Date.now() - tail.mtimeMs < WORKING_WINDOW_MS)
          base.state = "working";
      }
    } catch (_) {
      /* belum ada log */
    }

    // fase dari heartbeat active_project (hanya untuk project ini & masih segar)
    if (
      activeProject &&
      activeProject.project === name &&
      activeProject.at &&
      Date.now() - new Date(activeProject.at).getTime() < 10 * 60 * 1000
    ) {
      base.phase = activeProject.phase;
      if (activeProject.phase !== "done") base.state = "working";
    }

    if (base.state === "idle") {
      if (base.cycleCount > 0) base.state = "done";
      else if (base.dlqCount > 0) base.state = "failed";
      else base.state = "built";
    }
    return base;
  }

  // ── Aktivitas lintas project (event terbaru) ─────────────────────────────
  async collectActivity(limit = 20) {
    const events = [];
    for (const cfg of Object.values(this.catalog)) {
      for (const name of cfg.projects) {
        const orchDir = path.join(
          this.sandboxesDir,
          name,
          "logs",
          "orchestration",
        );
        try {
          const files = (await fs.readdir(orchDir))
            .filter((f) => f.endsWith(".ndjson"))
            .sort();
          if (files.length === 0) continue;
          const tail = await tailNdjson(
            path.join(orchDir, files[files.length - 1]),
            10,
          );
          for (const e of tail.lines) {
            events.push({ project: name, ...e, message: redact(e.message) });
          }
        } catch (_) {
          /* project belum punya log */
        }
      }
    }
    events.sort((a, b) =>
      String(b.timestamp || "").localeCompare(String(a.timestamp || "")),
    );
    return { events: events.slice(0, limit) };
  }

  // ── DLQ gabungan semua sandbox ───────────────────────────────────────────
  async collectDlq() {
    const all = [];
    for (const cfg of Object.values(this.catalog)) {
      for (const name of cfg.projects) {
        try {
          const dlq = await fs.readJson(
            path.join(
              this.sandboxesDir,
              name,
              "logs",
              "dead_letter_queue.json",
            ),
          );
          if (Array.isArray(dlq)) {
            for (const t of dlq) all.push({ project: name, ...t });
          }
        } catch (_) {
          /* kosong */
        }
      }
    }
    return { count: all.length, tasks: all.slice(0, 100) };
  }

  // ── Dinding Guard: telemetri GuardRunner (frekuensi + pasangan rusak→fix) ──
  // Baca logs/guard-telemetry/guard-telemetry-YYYY-MM-DD.json (totals/summary)
  // + tally pairs.jsonl utk hari ini. Semua best-effort: folder/file boleh
  // belum ada (belum pernah build) => hasil kosong, bukan error.
  async collectGuardTelemetry() {
    const today = new Date().toISOString().slice(0, 10);
    const empty = {
      date: today,
      totals: [],
      summary: { runs: 0, firedRuns: 0, firedTotal: 0 },
      pairs: { today: 0, byGuard: [] },
      topFired: [],
    };
    let doc = null;
    try {
      doc = await fs.readJson(
        path.join(this.guardDir, `guard-telemetry-${today}.json`),
      );
    } catch (_) {
      /* belum ada telemetri hari ini */
    }
    if (!doc || typeof doc !== "object") return empty;

    const totals = Object.entries(doc.totals || {})
      .map(([key, v]) => {
        const [pipeline, ...rest] = key.split("/");
        return {
          pipeline,
          guard: rest.join("/"),
          runs: v.runs || 0,
          fired: v.fired || 0,
        };
      })
      .sort((a, b) => b.fired - a.fired || b.runs - a.runs);

    // Tally pasangan rusak→terperbaiki hari ini dari pairs.jsonl (baca tail).
    const byGuard = new Map();
    let pairsToday = 0;
    try {
      const file = path.join(this.guardDir, "pairs.jsonl");
      const stat = await fs.stat(file);
      const CAP = 256 * 1024;
      const start = stat.size > CAP ? stat.size - CAP : 0;
      const fh = await fsp.open(file, "r");
      try {
        const buf = Buffer.alloc(stat.size - start);
        await fh.read(buf, 0, buf.length, start);
        const raw = buf.toString("utf8").split("\n");
        if (start > 0 && raw.length > 0) raw.shift();
        for (const line of raw) {
          const t = line.trim();
          if (!t) continue;
          let e;
          try {
            e = JSON.parse(t);
          } catch (_) {
            continue;
          }
          if (!e || !e.ts || !String(e.ts).startsWith(today)) continue;
          pairsToday++;
          const g = e.guard || "unknown";
          byGuard.set(g, (byGuard.get(g) || 0) + 1);
        }
      } finally {
        await fh.close();
      }
    } catch (_) {
      /* pairs.jsonl belum ada */
    }
    const pairsByGuard = [...byGuard.entries()]
      .map(([guard, count]) => ({ guard, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    const firedTotal = totals.reduce((s, t) => s + (t.fired || 0), 0);
    return {
      date: today,
      totals,
      summary: {
        runs: doc.summary?.runs ?? doc.runs?.length ?? 0,
        firedRuns: doc.summary?.firedRuns ?? 0,
        firedTotal,
      },
      pairs: { today: pairsToday, byGuard: pairsByGuard },
      topFired: totals.slice(0, 8),
    };
  }

  // ── Kontrol runner ───────────────────────────────────────────────────────
  async _readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 16 * 1024) throw new Error("Body too large");
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch (_) {
      throw new Error("Invalid JSON body");
    }
  }

  async _handleStart(req, res) {
    const body = await this._readBody(req).catch((e) => {
      this._json(res, 400, { error: e.message });
      return null;
    });
    if (body === null) return undefined;

    const section = Number(body.section);
    const maxMinutes =
      body.maxMinutes === undefined ||
      body.maxMinutes === null ||
      body.maxMinutes === ""
        ? null
        : Number(body.maxMinutes);
    if (!Number.isInteger(section) || section < 1 || section > 10) {
      return this._json(res, 400, { error: "section harus integer 1..10" });
    }
    if (
      maxMinutes !== null &&
      (!Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 600)
    ) {
      return this._json(res, 400, {
        error: "maxMinutes harus integer 1..600 (atau kosong)",
      });
    }

    const pidRaw = await fs.readFile(this.pidPath, "utf8").catch(() => "");
    const existing = parseInt(pidRaw.trim(), 10);
    if (isPidAlive(existing)) {
      return this._json(res, 409, {
        error: `Runner sudah aktif dengan PID ${existing}`,
      });
    }

    // Hanya integer tervalidasi yang masuk argv — tidak ada string user.
    const argv = [this.runnerPath, "--section", String(section)];
    if (maxMinutes !== null) argv.push("--max-minutes", String(maxMinutes));

    await fs.ensureDir(this.officeDir);
    const fh = await fsp.open(
      path.join(this.officeDir, "runner_output.log"),
      "a",
    );
    let child;
    try {
      child = this.spawner(process.execPath, argv, {
        cwd: this.rootPath,
        stdio: ["ignore", fh.fd, fh.fd],
        shell: false,
        windowsHide: true,
      });
    } finally {
      await fh.close().catch(() => {});
    }
    if (!child || !child.pid) {
      return this._json(res, 500, { error: "Gagal spawn runner" });
    }
    await fs.writeFile(this.pidPath, String(child.pid));
    await fs
      .writeJson(this.statusPath, {
        phase: "requested-by-office",
        sectionId: section,
        maxMinutes,
        pid: child.pid,
        at: new Date().toISOString(),
      })
      .catch(() => {});
    child.on("error", async () => {
      await fs.writeFile(this.pidPath, "").catch(() => {});
    });
    child.unref();
    return this._json(res, 200, {
      started: true,
      pid: child.pid,
      section,
      maxMinutes,
    });
  }

  async _handleStop(req, res) {
    const pidRaw = await fs.readFile(this.pidPath, "utf8").catch(() => "");
    const pid = parseInt(pidRaw.trim(), 10);
    if (!isPidAlive(pid)) {
      await fs.writeFile(this.pidPath, "").catch(() => {});
      return this._json(res, 409, { error: "Tidak ada runner aktif" });
    }
    try {
      if (process.platform === "win32") {
        // pid sudah integer tervalidasi (isPidAlive) — argv array, tanpa shell
        execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
          stdio: "ignore",
        });
      } else {
        process.kill(-pid, "SIGTERM");
        setTimeout(() => {
          try {
            process.kill(-pid, "SIGKILL");
          } catch (_) {
            /* sudah mati */
          }
        }, 5000).unref();
      }
    } catch (err) {
      return this._json(res, 500, { error: `Kill gagal: ${err.message}` });
    }
    await fs.writeFile(this.pidPath, "").catch(() => {});
    return this._json(res, 200, { stopped: true, pid });
  }

  async controlStatus() {
    const pidRaw = await fs.readFile(this.pidPath, "utf8").catch(() => "");
    const pid = parseInt(pidRaw.trim(), 10) || null;
    const status = await fs.readJson(this.statusPath).catch(() => null);
    return { pid, alive: isPidAlive(pid), status };
  }

  // ── Command Console: jalankan perintah cli.js non-interaktif ────────────
  // Keamanan: command wajib allowlist; tiap arg divalidasi SAFE_ARG_RE; spawn
  // memakai argv array + shell:false sehingga string user tak pernah masuk shell.
  _jobPath(id) {
    return path.join(this.jobsDir, `${id}.json`);
  }
  _jobLogPath(id) {
    return path.join(this.jobsDir, `${id}.log`);
  }

  async _handleCommandStart(req, res) {
    const body = await this._readBody(req).catch((e) => {
      this._json(res, 400, { error: e.message });
      return null;
    });
    if (body === null) return undefined;
    const command = body.command;
    const args = Array.isArray(body.args) ? body.args : [];
    const invalid = validateCommandArgs(command, args);
    if (invalid) return this._json(res, 400, { error: invalid });

    await fs.ensureDir(this.jobsDir);
    const id = `${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
    const logFile = this._jobLogPath(id);
    const fh = await fsp.open(logFile, "a");
    let child;
    try {
      child = this.spawner(
        process.execPath,
        [this.mainScript, command, ...args],
        {
          cwd: this.rootPath,
          detached: true,
          stdio: ["ignore", fh.fd, fh.fd],
          windowsHide: true,
          shell: false,
        },
      );
    } finally {
      await fh.close().catch(() => {});
    }
    if (!child || !child.pid) {
      return this._json(res, 500, { error: "Gagal spawn perintah" });
    }
    const record = {
      id,
      command,
      args,
      pid: child.pid,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      phase: "running",
      exitCode: null,
    };
    await fs.writeJson(this._jobPath(id), record);
    // Update fase saat anak selesai. Untuk proses terdetached, handler ini
    // hanya jalan bila parent masih memegang reference (spawn sinkron); job
    // yang yatim akan disenyapkan oleh _handleCommandJobs lewat isPidAlive.
    child.on("exit", (code) => {
      fs.readJson(this._jobPath(id))
        .then((r) => {
          if (!r || r.phase === "stopped") return;
          r.phase = "exited";
          r.exitCode = typeof code === "number" ? code : null;
          r.finishedAt = new Date().toISOString();
          return fs.writeJson(this._jobPath(id), r);
        })
        .catch(() => {});
    });
    child.unref();
    return this._json(res, 200, { id, pid: child.pid });
  }

  async _handleCommandJobs() {
    let files = [];
    try {
      files = (await fs.readdir(this.jobsDir)).filter((f) =>
        f.endsWith(".json"),
      );
    } catch (_) {
      return { jobs: [] };
    }
    const jobs = [];
    for (const f of files) {
      const r = await fs.readJson(path.join(this.jobsDir, f)).catch(() => null);
      if (!r || !r.id) continue;
      const alive = isPidAlive(r.pid);
      // Senyapkan fase: masih "running" tapi pid sudah mati => exited tak dikenal.
      const phase =
        r.phase === "running" && !alive ? "exited" : r.phase || "exited";
      const tail = await tailPlain(this._jobLogPath(r.id), 15);
      jobs.push({ ...r, alive, phase, tail });
    }
    jobs.sort((a, b) => String(b.id).localeCompare(String(a.id)));
    return { jobs };
  }

  async _handleCommandLog(url, res) {
    const id = String(url.searchParams.get("id") || "");
    // id = <epochMs>-<4hex> — tolak apa pun di luar bentuk itu (cegah traversal).
    if (!/^[0-9]+-[0-9a-f]{4}$/.test(id)) {
      return this._json(res, 400, { error: "id tidak valid" });
    }
    const limit = Math.min(
      2000,
      Math.max(1, Number(url.searchParams.get("limit")) || 400),
    );
    const lines = await tailPlain(this._jobLogPath(id), limit);
    return this._json(res, 200, { id, lines });
  }

  async _handleCommandStop(req, res) {
    const body = await this._readBody(req).catch((e) => {
      this._json(res, 400, { error: e.message });
      return null;
    });
    if (body === null) return undefined;
    const id = String(body.id || "");
    if (!/^[0-9]+-[0-9a-f]{4}$/.test(id)) {
      return this._json(res, 400, { error: "id tidak valid" });
    }
    const record = await fs.readJson(this._jobPath(id)).catch(() => null);
    if (!record) return this._json(res, 404, { error: "job tidak ditemukan" });
    const pid = record.pid;
    if (!isPidAlive(pid)) {
      record.phase = record.phase === "running" ? "exited" : record.phase;
      await fs.writeJson(this._jobPath(id), record).catch(() => {});
      return this._json(res, 409, { error: "job sudah berhenti" });
    }
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
          stdio: "ignore",
        });
      } else {
        process.kill(-pid, "SIGTERM");
        setTimeout(() => {
          try {
            process.kill(-pid, "SIGKILL");
          } catch (_) {
            /* sudah mati */
          }
        }, 5000).unref();
      }
    } catch (err) {
      return this._json(res, 500, { error: `Kill gagal: ${err.message}` });
    }
    record.phase = "stopped";
    record.finishedAt = new Date().toISOString();
    await fs.writeJson(this._jobPath(id), record).catch(() => {});
    return this._json(res, 200, { stopped: true, id, pid });
  }

  // ── Static (hasil build Vite) ────────────────────────────────────────────
  async _serveStatic(res, p) {
    let rel = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    const file = path.resolve(UI_DIST_DIR, rel);
    if (!file.startsWith(UI_DIST_DIR)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    const data = await fs.readFile(file).catch(() => null);
    if (!data) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(
        "<h1>Nexus Office</h1><p>Frontend belum di-build. Jalankan: <code>vite build --config agent/office/vite.config.js</code> lalu refresh.</p>",
      );
    }
    const type = file.endsWith(".html")
      ? "text/html; charset=utf-8"
      : file.endsWith(".js")
        ? "text/javascript; charset=utf-8"
        : file.endsWith(".css")
          ? "text/css; charset=utf-8"
          : "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(data);
    return undefined;
  }
}

module.exports = OfficeServer;
module.exports.tailNdjson = tailNdjson;
module.exports.tailPlain = tailPlain;
module.exports.redact = redact;
module.exports.isPidAlive = isPidAlive;
module.exports.NON_INTERACTIVE_COMMANDS = NON_INTERACTIVE_COMMANDS;
module.exports.ALLOWED_COMMANDS = ALLOWED_COMMANDS;
module.exports.validateCommandArgs = validateCommandArgs;
