// agent/office/ui/src/rpg/dataAdapter.js — adapter data NEXUS → model kartu RPG.
//
// PRINSIP (read-only, jujur):
//   • Semua angka berasal dari state NEXUS yang SUDAH ada (dipakai badge/panel sekarang).
//   • Field yang belum tersedia bernilai `null` → UI menampilkan "belum ada data",
//     BUKAN nilai karangan.
//   • Aturan turunan (level/EXP/HP) ditulis transparan & ber-dokumen di bawah.
//   • Mode Demo (default MATI) menghasilkan angka contoh yang diberi label DEMO.
//
// Modul ini TIDAK menyentuh scene 3D, backend, atau logika NEXUS. Mudah dimatikan
// lewat `RPG_UI.enabled = false`.

// Saklar master lapisan RPG UI (dihormati oleh modul UI di tahap berikutnya).
export const RPG_UI = { enabled: true };

// Nilai pengganti untuk "field tidak tersedia". UI menampilkannya sbg "belum ada data".
export const NO_DATA = null;

// ── Label peran RPG (HANYA label tampilan — bukan data) ──────────────────────────
export const ROLE_LABEL = {
  runner: "Ksatria",
  distiller: "Alkemis",
  machinist: "Perajin",
  rag: "Pustakawan",
  guard: "Penjaga",
  scanner: "Analis",
  project: "Prajurit",
};

// Skill per peran = label tampilan (deskripsi flavor), bukan angka. Aman.
const SKILL_LABEL = {
  runner: ["Eksekusi sandbox", "Siklus build", "Triase runner"],
  distiller: ["Distilasi knowledge", "Tagging semantis", "HUB curation"],
  machinist: ["Menempa scanner", "Refoge bertema", "Audit kualitas"],
  rag: ["Retrieval semantis", "Vault → kantor", "Konteks RAG"],
  guard: ["Deteksi cacat", "Perbaiki rusak→sehat", "Tally telemetri"],
};

// ── Aturan turunan (transparan) ──────────────────────────────────────────────────
// 1) LEVEL & EXP dihitung dari JUMLAH TUGAS SELESAI (deterministik, linear):
//    satu level naik tiap `TASKS_PER_LEVEL` tugas selesai; level mulai dari 1.
//    exp.points = posisi dalam level berjalan (0..need-1); pct untuk bar.
const TASKS_PER_LEVEL = 5;
function levelFromDone(done) {
  if (done == null || Number.isNaN(done)) return { level: null, exp: null };
  const level = 1 + Math.floor(done / TASKS_PER_LEVEL);
  const points = done % TASKS_PER_LEVEL;
  return {
    level,
    exp: {
      points,
      need: TASKS_PER_LEVEL,
      total: done,
      pct: Math.round((points / TASKS_PER_LEVEL) * 100),
    },
  };
}
// 2) HP/energi dari RASIO GAGAL terhadap total usaha: total = selesai + gagal;
//    failRatio = gagal/total; hp = 100·(1−failRatio). Tanpa usaha (total 0) → null.
function hpFromFail(done, failed) {
  const total = (done || 0) + (failed || 0);
  if (total <= 0) return null;
  return Math.max(0, Math.round(100 * (1 - (failed || 0) / total)));
}

// Peta status project (state.state) → enum lencana badge atas (konsisten ui.js).
function mapState(s) {
  return ["working", "done", "failed", "built", "idle"].includes(s) ? s : null;
}

// ── Pabrik kartu ─────────────────────────────────────────────────────────────────
function card(o) {
  // Model kartu kanonik sesuai spesifikasi. Field tak terisi = null.
  return {
    id: o.id,
    nama: o.nama,
    peran: o.peran, // label RPG (tampilan)
    peranReal: o.peranReal ?? null,
    status: o.status ?? null, // 'working'|'idle'|'failed'|'done'|'built'|null
    level: o.level ?? null,
    exp: o.exp ?? null, // {points,need,total,pct} | null
    hp: o.hp ?? null, // 0..100 | null
    stat: o.stat ?? {}, // angka mentah yang tersedia (label→nilai)
    skill: o.skill ?? null, // label tampilan | null
    questAktif: o.questAktif ?? null, // {type,label} | null
    riwayat: o.riwayat ?? null, // [{at,text}] | null
    demo: !!o.demo,
  };
}

// ── Lima agen utama (sistem) dari state ──────────────────────────────────────────
function mainCards(state) {
  const r = state.runner || {};
  const tasks = state.tasks || {};
  const rg = state.rag || null;
  const g = state.guards || null;

  const runner = card({
    id: "runner",
    nama: "Runner",
    peran: ROLE_LABEL.runner,
    peranReal: "Eksekutor sandbox",
    status: r.alive ? "working" : "idle",
    // Tidak ada penghitung tugas selesai per-runner di state → level/exp/hp null.
    level: null,
    exp: null,
    hp: null,
    stat: {
      fase: r.status?.phase ?? null,
      section: r.status?.sectionId ?? null,
      pid: r.pid ?? null,
      "umur status (dtk)": r.statusAgeSec ?? null,
    },
    skill: SKILL_LABEL.runner,
    questAktif:
      r.alive && r.status?.sectionId != null
        ? {
            type: "section",
            label: `Section ${r.status.sectionId}${
              r.status.label ? " — " + r.status.label : ""
            }`,
          }
        : null,
    riwayat: r.status?.at
      ? [{ at: r.status.at, text: `fase ${r.status.phase || "?"}` }]
      : null,
  });

  const mkWorker = (id, name, role, t) =>
    card({
      id,
      nama: name,
      peran: ROLE_LABEL[role],
      peranReal: t ? `task:${role}` : null,
      status: !t
        ? null
        : t.active
          ? "working"
          : t.phase === "failed"
            ? "failed"
            : "idle",
      level: null,
      exp: null,
      hp: null,
      stat: { fase: t?.phase ?? null, pid: t?.pid ?? null },
      skill: SKILL_LABEL[role],
      questAktif: null,
      riwayat: null,
    });

  const distiller = mkWorker(
    "distiller",
    "Distiller",
    "distiller",
    tasks.distill,
  );
  const machinist = mkWorker(
    "machinist",
    "Machinist",
    "machinist",
    tasks.forge,
  );

  const rag = card({
    id: "rag",
    nama: "RAG Engine",
    peran: ROLE_LABEL.rag,
    peranReal: "Semantic retrieval",
    status: rg ? (rg.perMin > 0 ? "working" : "idle") : null,
    level: null,
    exp: null,
    hp: null,
    stat: {
      "per menit": rg?.perMin ?? null,
      "doc hit terakhir": rg?.lastHits ?? null,
      "query terakhir": rg?.lastQuery ?? null,
    },
    skill: SKILL_LABEL.rag,
    questAktif: null,
    riwayat: rg?.lastAt
      ? [{ at: rg.lastAt, text: `retrieval ${rg.lastHits ?? "?"} doc` }]
      : null,
  });

  // Guard tidak memancarkan sinyal "sedang bekerja/gagal" saat ini → status null.
  // "Tugas selesai" guard = pairsToday (rusak→terperbaiki hari ini) → level/exp dari sana.
  const gDone = g ? (g.pairsToday ?? null) : null;
  const gLv = levelFromDone(gDone);
  const guard = card({
    id: "guard",
    nama: "Guard",
    peran: ROLE_LABEL.guard,
    peranReal: "Quality guards",
    status: null, // belum ada data status live guard
    level: gLv.level,
    exp: gLv.exp,
    hp: null, // tidak ada rasio gagal per-guard di state
    stat: {
      "menyala (kumulatif)": g?.firedTotal ?? null,
      "fix hari ini": g?.pairsToday ?? null,
      "guard tersering": g?.topGuard ?? null,
    },
    skill: SKILL_LABEL.guard,
    questAktif: null,
    riwayat: null,
  });

  return [runner, distiller, machinist, rag, guard];
}

// ── Agen scanner (kru nyata) — tersedia, dipakai opsional UI ──────────────────────
function scannerCards(state) {
  return (state.scanners || []).map((s) => {
    const lv = levelFromDone(s.runsToday ?? null);
    return card({
      id: `scanner:${s.id}`,
      nama: s.id,
      peran: ROLE_LABEL.scanner,
      peranReal: s.kind === "themed" ? "scanner tema" : "scanner manual",
      status: s.active ? "working" : "idle",
      level: lv.level,
      exp: lv.exp,
      hp: null,
      stat: {
        fokus: s.focus ?? null,
        "runs hari ini": s.runsToday ?? null,
        terakhir: s.lastAt ?? null,
      },
      skill: s.focus ? [s.focus] : null,
      questAktif:
        s.active && s.activeOn ? { type: "project", label: s.activeOn } : null,
      riwayat: s.lastAt ? [{ at: s.lastAt, text: "trigger scanner" }] : null,
    });
  });
}

// ── Project = agent "Prajurit" (idle 100/101 dsb). Angka nyata per project. ───────
function projectCards(state) {
  const out = [];
  for (const sec of state.sections || []) {
    for (const p of sec.projects || []) {
      const done = p.cycleCount ?? null;
      const failed = p.dlqCount ?? null;
      const lv = levelFromDone(done);
      out.push(
        card({
          id: `project:${sec.id}:${p.name}`,
          nama: p.name,
          peran: ROLE_LABEL.project,
          peranReal: `Section ${sec.id} — ${sec.label}`,
          status: mapState(p.state),
          level: lv.level,
          exp: lv.exp,
          hp: hpFromFail(done, failed),
          stat: {
            section: `Section ${sec.id}`,
            "cycle selesai": p.cycleCount ?? null,
            "waktu cycle": p.cycleMs ?? null,
            "task DLQ": p.dlqCount ?? null,
            fase: p.phase ?? null,
          },
          skill: null,
          questAktif:
            p.state === "working"
              ? { type: "phase", label: `${p.name} · ${p.phase || "bekerja"}` }
              : null,
          riwayat: p.lastEvent
            ? [
                {
                  at: p.lastEvent.timestamp || null,
                  text: `${p.lastEvent.agent || "?"}: ${p.lastEvent.message || ""}`,
                },
              ]
            : null,
        }),
      );
    }
  }
  return out;
}

// ── Model lengkap dari state ─────────────────────────────────────────────────────
export function buildRpgModel(state, opts = {}) {
  if (opts.demo) return buildDemoModel();
  const s = state || {};
  return {
    demo: false,
    hud: s.hud || null, // {working,done,failed,idle,totalProjects} utk HUD widget
    main: mainCards(s),
    scanners: scannerCards(s),
    projects: projectCards(s),
  };
}

// ── Mode Demo (default MATI) — angka CONTOH, tiap kartu berlabel demo:true ───────
// Hanya untuk menguji tampilan saat data nyata belum ada. Tidak dipakai di luar demo.
export function buildDemoModel() {
  const d = (o) => card({ ...o, demo: true });
  const mk = (done, failed) => {
    const lv = levelFromDone(done);
    return { level: lv.level, exp: lv.exp, hp: hpFromFail(done, failed) };
  };
  const r1 = mk(12, 2);
  const r2 = mk(31, 5);
  const r3 = mk(7, 1);
  const r4 = mk(48, 3);
  const r5 = mk(2, 0);
  return {
    demo: true,
    hud: { working: 1, done: 42, failed: 3, idle: 56, totalProjects: 101 },
    main: [
      d({
        id: "runner",
        nama: "Runner (demo)",
        peran: ROLE_LABEL.runner,
        status: "working",
        ...r1,
        stat: { fase: "cycle", section: 3, pid: 4242 },
        skill: SKILL_LABEL.runner,
        questAktif: { type: "section", label: "Section 3 — demo" },
      }),
      d({
        id: "distiller",
        nama: "Distiller (demo)",
        peran: ROLE_LABEL.distiller,
        status: "idle",
        ...r2,
        stat: { fase: "done" },
        skill: SKILL_LABEL.distiller,
      }),
      d({
        id: "machinist",
        nama: "Machinist (demo)",
        peran: ROLE_LABEL.machinist,
        status: "working",
        ...r3,
        stat: { fase: "running" },
        skill: SKILL_LABEL.machinist,
        questAktif: { type: "forge", label: "menempa scanner (demo)" },
      }),
      d({
        id: "rag",
        nama: "RAG Engine (demo)",
        peran: ROLE_LABEL.rag,
        status: "idle",
        ...r4,
        stat: { "per menit": 0, "doc hit terakhir": 5 },
        skill: SKILL_LABEL.rag,
      }),
      d({
        id: "guard",
        nama: "Guard (demo)",
        peran: ROLE_LABEL.guard,
        status: "idle",
        ...r5,
        stat: { "menyala (kumulatif)": 20, "fix hari ini": 2 },
        skill: SKILL_LABEL.guard,
      }),
    ],
    scanners: [],
    projects: [
      d({
        id: "project:demo:1",
        nama: "url-shortener-app (demo)",
        peran: ROLE_LABEL.project,
        status: "working",
        ...mk(9, 1),
        stat: { section: "Section 1", "cycle selesai": 9, "task DLQ": 1 },
        questAktif: { type: "phase", label: "ExecutionPhase" },
        riwayat: [{ text: "Coder: menambah migrasi" }],
      }),
      d({
        id: "project:demo:2",
        nama: "notes-app-tagging (demo)",
        peran: ROLE_LABEL.project,
        status: "failed",
        ...mk(4, 4),
        stat: { section: "Section 2", "cycle selesai": 4, "task DLQ": 4 },
        riwayat: [{ text: "QA: schema tidak valid" }],
      }),
    ],
  };
}
