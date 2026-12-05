// agent/office/ui/src/rpg/rpgUi.js — lapisan UI RPG (overlay di atas 3D).
//
// Read-only: hanya MENAMPILKAN hasil dataAdapter. Tidak mengubah scene 3D, backend,
// atau badge/toolbar (kecuali satu tombol pembuka yang di-wire di main.js).
// Mudah dimatikan: set `RPG_UI.enabled = false` (main.js tak akan memasang overlay).
// HP & level DI-SKIP sesuai permintaan (tidak dirender).
//
// Prinsip angka: semua dari state NEXUS nyata; field tak tersedia → "belum ada data";
// angka contoh hanya saat mode Demo (default MATI), tiap kartu berlabel "DEMO".

import { buildRpgModel, ROLE_LABEL, RPG_UI } from "./dataAdapter.js";

const NO_DATA_TXT = "belum ada data";
const AVATAR = {
  [ROLE_LABEL.runner]: "⚔️",
  [ROLE_LABEL.distiller]: "⚗️",
  [ROLE_LABEL.machinist]: "🔨",
  [ROLE_LABEL.rag]: "📚",
  [ROLE_LABEL.guard]: "🛡️",
  [ROLE_LABEL.scanner]: "🔎",
  [ROLE_LABEL.project]: "🪖",
};
const ROLE_COLOR = {
  [ROLE_LABEL.runner]: "#f2c14e",
  [ROLE_LABEL.distiller]: "#4cc2ff",
  [ROLE_LABEL.machinist]: "#c58af0",
  [ROLE_LABEL.rag]: "#38d39f",
  [ROLE_LABEL.guard]: "#ff6b6b",
  [ROLE_LABEL.scanner]: "#8b98ab",
  [ROLE_LABEL.project]: "#a7b0c0",
};
const STATE_TXT = {
  working: "bekerja",
  done: "selesai",
  failed: "gagal",
  built: "terbangun",
  idle: "idle",
};

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

function badge(status) {
  if (!status) return `<span class="rpg-nodata">${NO_DATA_TXT}</span>`;
  return `<span class="state-badge state-${status}">${
    STATE_TXT[status] || status
  }</span>`;
}

// Baris statistik: tampilkan hanya nilai yang nyata; null → "belum ada data".
function statRows(stat) {
  const keys = Object.keys(stat || {});
  if (!keys.length) return `<div class="rpg-nodata">${NO_DATA_TXT}</div>`;
  return keys
    .map((k) => {
      const v = stat[k];
      const shown =
        v == null
          ? `<span class="rpg-nodata">${NO_DATA_TXT}</span>`
          : esc(
              typeof v === "number" && k.includes("waktu")
                ? `${Math.round(v / 60000)} mnt`
                : v,
            );
      return `<div class="rpg-kv"><span>${esc(k)}</span><span>${shown}</span></div>`;
    })
    .join("");
}

export function createRpgUi() {
  let demo = false;
  let hudOn = true;
  let model = null;
  let byId = new Map();
  let lastSig = null;
  let detailId = null;
  let open = false;
  let tab = "chars";
  let selectedInv = null; // 'skills' | 'assets' | 'blueprints' | 'rag' | null

  // ── Mount DOM ──────────────────────────────────────────────────────────────
  const root = document.createElement("div");
  root.id = "rpg-root";
  root.className = ""; // root selalu terpasang sbg lapisan transparan (pointer-events:none); anak yg mengontrol tampil
  root.innerHTML = `
    <div id="rpg-panel" class="rpg-panel" role="dialog" aria-label="Karakter NEXUS (RPG)" aria-modal="false">
      <header class="rpg-head">
        <span class="rpg-title">🎭 Karakter NEXUS</span>
        <label class="rpg-toggle"><input type="checkbox" id="rpg-demo" /> <span>DEMO</span></label>
        <label class="rpg-toggle"><input type="checkbox" id="rpg-hudck" checked /> <span>HUD</span></label>
        <button class="rpg-close" id="rpg-close" title="Tutup (Esc)">✕</button>
      </header>
      <nav class="rpg-tabs">
        <button class="rpg-tab active" data-tab="chars">Karakter</button>
        <button class="rpg-tab" data-tab="inv">Inventori</button>
        <button class="rpg-tab" data-tab="quest">Quest</button>
      </nav>
      <div class="rpg-body" id="rpg-body"></div>
    </div>
    <div id="rpg-detail" class="rpg-detail" role="dialog" aria-label="Detail karakter"></div>
  `;
  document.getElementById("app").appendChild(root);

  const hud = document.createElement("div");
  hud.id = "rpg-hud";
  hud.className = "hidden";
  document.getElementById("app").appendChild(hud);

  const $body = root.querySelector("#rpg-body");
  const $detail = root.querySelector("#rpg-detail");
  const $panel = root.querySelector("#rpg-panel");
  let onDockClose = null;
  // tooltip hover agen (mengikuti kursor; dibangun main.js via scene.onAgentHover)
  const tip = document.createElement("div");
  tip.id = "rpg-tip";
  tip.className = "rpg-tip hidden";
  document.getElementById("app").appendChild(tip);

  // ── Model & signature (render ulang hanya saat data berubah) ────────────────
  function setModel(state) {
    model = buildRpgModel(state, { demo });
    byId = new Map();
    for (const c of [...model.main, ...model.scanners, ...model.projects])
      byId.set(c.id, c);
  }
  function signature() {
    if (!model) return "";
    const h = model.hud || {};
    const m = model.main
      .map((c) => `${c.id}:${c.status}:${c.stat?.pid ?? ""}`)
      .join(",");
    const p = model.projects.map((c) => c.status).join(",");
    const sc = model.scanners
      .map((c) => (c.status === "working" ? 1 : 0))
      .join(",");
    return `${demo}|${h.working},${h.done},${h.failed},${h.idle}/${h.totalProjects}|${m}|${p}|${sc}`;
  }

  // ── Render roster ───────────────────────────────────────────────────────────
  function cardTile(c) {
    const col = ROLE_COLOR[c.peran] || "#888";
    return `<button class="rpg-card" data-card="${esc(c.id)}" style="--role:${col}">
      <span class="rpg-ava">${AVATAR[c.peran] || "🎖️"}</span>
      <span class="rpg-nm">${esc(c.nama)}${c.demo ? ' <i class="rpg-demo">DEMO</i>' : ""}</span>
      <span class="rpg-role">${esc(c.peran)}</span>
      <span class="rpg-badge">${badge(c.status)}</span>
    </button>`;
  }

  function renderChars() {
    const main = model.main.map(cardTile).join("");
    // Hanya tampilkan Agen Utama — Prajurit (100 project pill) dihilangkan dari UI
    return `<section class="rpg-sec"><div class="rpg-grp-title">⭐ Agen Utama (sistem)</div><div class="rpg-grid">${main}</div></section>`;
  }

  function renderInv() {
    const s = window.__rpgState || {};
    const scanners = model.scanners || [];
    const themed = scanners.filter(
      (c) => c.peranReal === "scanner tema",
    ).length;
    const manual = scanners.length - themed;
    const hud = model.hud || {};
    const rag = s.rag || {};

    // Jika user sedang menginspeksi sub-kategori inventori
    if (selectedInv === "skills") {
      const list = scanners
        .map((sc) => {
          const isThemed = sc.peranReal === "scanner tema";
          return `
          <div class="rpg-inv-subitem rarity-epic">
            <div class="rpg-inv-subhead">
              <span class="rpg-item-ico">🧠</span>
              <div class="rpg-inv-subinfo">
                <div class="rpg-inv-subnm">${esc(sc.nama)}</div>
                <div class="rpg-inv-subrole"><span class="rpg-badge-pill ${isThemed ? "themed" : "manual"}">${isThemed ? "TEMA" : "MANUAL"}</span> ${esc(sc.stat?.fokus || "Auditor Kode")}</div>
              </div>
              <span class="rpg-sub-runs">${sc.stat?.["runs hari ini"] || 0}× run</span>
            </div>
            <div class="rpg-inv-subactions">
              <button class="rpg-game-btn sm" data-card="${esc(sc.id)}">📋 Buka Dossier</button>
              <button class="rpg-game-btn sm accent" data-focus-agent="${esc(sc.nama)}">🎯 Fokus 3D</button>
            </div>
          </div>
        `;
        })
        .join("");

      return `
        <section class="rpg-sec">
          <div class="rpg-inv-detail-nav">
            <button class="rpg-game-btn ghost" id="rpg-inv-back">◀ KEMBALI KE TAS INVENTORI</button>
          </div>
          <div class="rpg-grp-title">⚔️ INVENTORI // SKILL & SCANNER DITEMPA (${scanners.length})</div>
          <div class="rpg-inv-sublist">${list || `<p class="rpg-nodata">Belum ada scanner terpasang.</p>`}</div>
        </section>
      `;
    }

    if (selectedInv === "assets") {
      const doneProjects = model.projects.filter(
        (p) => p.status === "done" || p.status === "working",
      );
      const list = (
        doneProjects.length ? doneProjects : model.projects.slice(0, 10)
      )
        .map((p) => {
          const sec = (p.stat?.section || "").replace("Section ", "S");
          const isDone = p.status === "done";
          return `
          <div class="rpg-inv-subitem ${isDone ? "rarity-rare" : "rarity-tactical"}">
            <div class="rpg-inv-subhead">
              <span class="rpg-item-ico">📦</span>
              <div class="rpg-inv-subinfo">
                <div class="rpg-inv-subnm">${esc(p.nama)}</div>
                <div class="rpg-inv-subrole">${esc(sec)} · ${badge(p.status)}</div>
              </div>
              ${p.stat?.["waktu cycle"] ? `<span class="rpg-sub-runs">${Math.round(p.stat["waktu cycle"] / 60000)} mnt</span>` : ""}
            </div>
            <div class="rpg-inv-subactions">
              <button class="rpg-game-btn sm" data-card="${esc(p.id)}">📋 Rincian</button>
              <button class="rpg-game-btn sm accent" data-focus-project="${esc(p.nama)}" data-sec="${esc((p.stat?.section || "").replace("Section ", ""))}">🎯 Lacak Pod 3D</button>
            </div>
          </div>
        `;
        })
        .join("");

      return `
        <section class="rpg-sec">
          <div class="rpg-inv-detail-nav">
            <button class="rpg-game-btn ghost" id="rpg-inv-back">◀ KEMBALI KE TAS INVENTORI</button>
          </div>
          <div class="rpg-grp-title">📦 INVENTORI // ASET MODUL APLIKASI (${doneProjects.length} AKTIF/SELESAI)</div>
          <div class="rpg-inv-sublist">${list}</div>
        </section>
      `;
    }

    if (selectedInv === "blueprints") {
      const sections = s.sections || [];
      const list = sections
        .map(
          (sec) => `
        <div class="rpg-inv-subitem rarity-legendary">
          <div class="rpg-inv-subhead">
            <span class="rpg-item-ico">📜</span>
            <div class="rpg-inv-subinfo">
              <div class="rpg-inv-subnm">Section ${sec.id} — ${esc(sec.label)}</div>
              <div class="rpg-inv-subrole">${sec.projects?.length || 0} Project Blueprint · Quality Gate P4</div>
            </div>
            <span class="rpg-tag-legendary">VERIFIED</span>
          </div>
        </div>
      `,
        )
        .join("");

      return `
        <section class="rpg-sec">
          <div class="rpg-inv-detail-nav">
            <button class="rpg-game-btn ghost" id="rpg-inv-back">◀ KEMBALI KE TAS INVENTORI</button>
          </div>
          <div class="rpg-grp-title">📜 ARSIP CETAK BIRU // 100 DOMAIN BLUEPRINT</div>
          <p class="rpg-mut">Semua cetak biru terlindungi oleh Blueprint Shape Gate P0 dan Quality Score Gate P4 (ambang mutu 65/100).</p>
          <div class="rpg-inv-sublist">${list}</div>
        </section>
      `;
    }

    if (selectedInv === "rag") {
      return `
        <section class="rpg-sec">
          <div class="rpg-inv-detail-nav">
            <button class="rpg-game-btn ghost" id="rpg-inv-back">◀ KEMBALI KE TAS INVENTORI</button>
          </div>
          <div class="rpg-grp-title">🧭 RAG ENGINE // TELEMETRI RETRIEVAL PENGETAHUAN</div>
          <div class="rpg-inv-subitem rarity-tactical" style="margin-top:10px;">
            <div class="rpg-inv-subhead">
              <span class="rpg-item-ico">🧭</span>
              <div class="rpg-inv-subinfo">
                <div class="rpg-inv-subnm">Vector Search Engine (Knowledge HUB)</div>
                <div class="rpg-inv-subrole">Kecepatan: <strong>${rag.perMin || 0} query/menit</strong> · Terakhir: <strong>${rag.lastHits ?? 0} dokumen cocok</strong></div>
              </div>
            </div>
            <div style="margin-top:10px; font-size:12px; color:var(--text); background:rgba(0,0,0,0.4); padding:8px 10px; border-radius:6px; font-family:ui-monospace, monospace;">
              ${rag.lastQuery ? `Query Terakhir: "${esc(rag.lastQuery)}"` : "Belum ada query RAG dalam window telemetri saat ini."}
            </div>
            <div style="margin-top:12px;">
              <button class="rpg-game-btn accent" id="rpg-goto-l3" style="width:100%;">🚀 Teleport Kamera ke Lantai 3 (Perpustakaan & Tempa)</button>
            </div>
          </div>
        </section>
      `;
    }

    // Default: Tampilan 4 Slot Utama RPG Inventory
    return `
      <section class="rpg-sec">
        <div class="rpg-grp-title">🎒 TAS INVENTORI OPERASIONAL (KLIK SLOT UNTUK MEMBUKA)</div>
        <div class="rpg-inv-slots">
          <button class="rpg-inv-slot rarity-legendary" data-inv-slot="blueprints">
            <div class="rpg-slot-header">
              <span class="rpg-slot-tag">[LEGENDARY]</span>
              <span class="rpg-slot-num">SLOT 01</span>
            </div>
            <div class="rpg-slot-main">
              <span class="rpg-slot-icon">📜</span>
              <div class="rpg-slot-info">
                <div class="rpg-slot-name">Blueprint Architecture (JSON)</div>
                <div class="rpg-slot-qty">100 Target Katalog (10 Section)</div>
                <div class="rpg-slot-desc">Cetak biru arsitektur Laravel + Livewire yang dijaga gerbang mutu P4.</div>
              </div>
            </div>
            <div class="rpg-slot-action">▶ KLIK UNTUK MEMERIKSA ARSIP ARSITEKTUR</div>
          </button>

          <button class="rpg-inv-slot rarity-epic" data-inv-slot="skills">
            <div class="rpg-slot-header">
              <span class="rpg-slot-tag">[EPIC ARTIFACT]</span>
              <span class="rpg-slot-num">SLOT 02</span>
            </div>
            <div class="rpg-slot-main">
              <span class="rpg-slot-icon">🧠</span>
              <div class="rpg-slot-info">
                <div class="rpg-slot-name">Skill & Scanner Ditempa</div>
                <div class="rpg-slot-qty">${scanners.length} Bot Aktif (${themed} Tema · ${manual} Manual)</div>
                <div class="rpg-slot-desc">Peralatan analisis statis & dinamis hasil tempa Machinist di Lantai 3.</div>
              </div>
            </div>
            <div class="rpg-slot-action">▶ KLIK UNTUK MEMILIH & INSPEKSI SKILL BOT</div>
          </button>

          <button class="rpg-inv-slot rarity-rare" data-inv-slot="assets">
            <div class="rpg-slot-header">
              <span class="rpg-slot-tag">[RARE ASSET]</span>
              <span class="rpg-slot-num">SLOT 03</span>
            </div>
            <div class="rpg-slot-main">
              <span class="rpg-slot-icon">📦</span>
              <div class="rpg-slot-info">
                <div class="rpg-slot-name">Modul Aplikasi Terbangun</div>
                <div class="rpg-slot-qty">${hud.done != null ? `${hud.done} Selesai` : "0 Selesai"} · ${hud.working || 0} Diproses</div>
                <div class="rpg-slot-desc">Proyek sandbox yang telah berhasil dikompilasi dan lolos verifikasi.</div>
              </div>
            </div>
            <div class="rpg-slot-action">▶ KLIK UNTUK MEMERIKSA STATUS APLIKASI</div>
          </button>

          <button class="rpg-inv-slot rarity-tactical" data-inv-slot="rag">
            <div class="rpg-slot-header">
              <span class="rpg-slot-tag">[TACTICAL TOOL]</span>
              <span class="rpg-slot-num">SLOT 04</span>
            </div>
            <div class="rpg-slot-main">
              <span class="rpg-slot-icon">🧭</span>
              <div class="rpg-slot-info">
                <div class="rpg-slot-name">Retrieval RAG Knowledge Compass</div>
                <div class="rpg-slot-qty">${rag.perMin != null ? `${rag.perMin}/mnt` : "0/mnt"} · ${rag.lastHits ?? 0} Dokumen</div>
                <div class="rpg-slot-desc">${rag.lastQuery ? `Query: "${esc(rag.lastQuery)}"` : "Pengambilan vektor dokumen otomatis ke proyek yang sedang aktif."}</div>
              </div>
            </div>
            <div class="rpg-slot-action">▶ KLIK UNTUK TELEMETRI & TELEPORT KE L3</div>
          </button>
        </div>
      </section>
    `;
  }

  function renderQuest() {
    const rows = model.projects
      .map((c) => {
        const sec = (c.stat?.section || "").replace("Section ", "S");
        const cyc = c.stat?.["cycle selesai"];
        const dlq = c.stat?.["task DLQ"];
        return `<button class="rpg-quest ${c.status ? "state-" + c.status : ""}" data-card="${esc(c.id)}">
          <span class="dot ${c.status || "idle"}"></span>
          <span class="rpg-q-n">${esc(c.nama)}</span>
          <span class="rpg-mut">${esc(sec)}${cyc != null ? " · " + cyc + " cycle" : ""}${dlq ? " · " + dlq + " DLQ" : ""}</span>
          ${badge(c.status)}
        </button>`;
      })
      .join("");
    return `<section class="rpg-sec"><div class="rpg-grp-title">📜 Quest Log (project)</div>
      <div class="rpg-quests">${rows || `<p class="rpg-mut">${NO_DATA_TXT}</p>`}</div>
      <p class="rpg-mut">Klik quest untuk membuka kartu agen yang terlibat.</p></section>`;
  }

  function renderBody() {
    $body.innerHTML =
      tab === "chars"
        ? renderChars()
        : tab === "inv"
          ? renderInv()
          : renderQuest();
    if (detailId != null) markSel(detailId); // jaga sorotan kartu terpilih saat re-render
  }

  // Sorot tile kartu yang sedang dibuka di dock (roster/pill/quest).
  function markSel(id) {
    root
      .querySelectorAll(".rpg-card,.rpg-pill,.rpg-quest")
      .forEach((b) =>
        b.classList.toggle("sel", b.getAttribute("data-card") === id),
      );
  }

  // ── Kartu detail ────────────────────────────────────────────────────────────
  function openDetail(id) {
    const c = byId.get(id);
    if (!c) return;
    detailId = id;
    const col = ROLE_COLOR[c.peran] || "#888";
    const skill = c.skill?.length
      ? c.skill
          .map((sk) => `<span class="rpg-skill">${esc(sk)}</span>`)
          .join("")
      : `<span class="rpg-nodata">${NO_DATA_TXT}</span>`;
    const quest = c.questAktif
      ? esc(c.questAktif.label)
      : `<span class="rpg-nodata">${NO_DATA_TXT}</span>`;
    const hist =
      c.riwayat && c.riwayat.length
        ? c.riwayat
            .map(
              (r) =>
                `<li>${r.at ? `<span class="rpg-mut">${esc(String(r.at).slice(0, 19).replace("T", " "))}</span> ` : ""}${esc(r.text)}</li>`,
            )
            .join("")
        : `<li class="rpg-nodata">${NO_DATA_TXT}</li>`;
    $detail.innerHTML = `
      <div class="rpg-dcard" style="--role:${col}">
        <button class="rpg-close" id="rpg-dclose" title="Tutup (Esc)">✕</button>
        <div class="rpg-dhead"><span class="rpg-dava">${AVATAR[c.peran] || "🎖️"}</span>
          <div><div class="rpg-dnm">${esc(c.nama)}${c.demo ? ' <i class="rpg-demo">DEMO</i>' : ""}</div>
          <div class="rpg-drole">${esc(c.peran)} · <span class="rpg-mut">${esc(c.peranReal || NO_DATA_TXT)}</span></div>
          <div class="rpg-dstatus">${badge(c.status)}</div></div></div>
        <h4>Status</h4><div class="rpg-stats">${statRows(c.stat)}</div>
        <h4>Skill</h4><div class="rpg-skills">${skill}</div>
        <h4>Quest aktif</h4><div>${quest}</div>
        <h4>Riwayat</h4><ul class="rpg-hist">${hist}</ul>
      </div>`;
    $detail.classList.add("open");
    markSel(id); // tandai kartu terpilih di roster
    $detail.querySelector("#rpg-dclose").addEventListener("click", closeDetail);
    $detail.querySelector("#rpg-dclose").focus();
  }
  function closeDetail() {
    detailId = null;
    $detail.classList.remove("open");
    markSel(null); // lepas sorotan
    if (onDockClose) onDockClose();
  }

  // ── HUD sudut ───────────────────────────────────────────────────────────────
  function renderHud() {
    if (!hudOn || !model) {
      hud.classList.add("hidden");
      return;
    }
    const active = model.main
      .filter((c) => c.status === "working")
      .map((c) => `${AVATAR[c.peran] || ""} ${esc(c.nama)}`);
    const scannersOn = model.scanners.filter(
      (c) => c.status === "working",
    ).length;
    if (scannersOn) active.push(`🔎 ${scannersOn} analis`);
    const quest = model.projects.find((c) => c.status === "working");
    const h = model.hud || {};
    hud.innerHTML = `<div class="rpg-hud-h">🎭 NEXUS Party</div>
      <div class="rpg-hud-l">⚔️ Aktif: ${active.length ? active.join(" · ") : `<span class="rpg-nodata">${NO_DATA_TXT}</span>`}</div>
      <div class="rpg-hud-l">📜 Quest: ${quest ? esc(quest.nama) : `<span class="rpg-nodata">tak ada yang berjalan</span>`}</div>
      <div class="rpg-hud-l rpg-mut">${h.done || 0}✓ · ${h.built || 0}🛠️ · ${h.failed || 0}✗ · ${h.idle || 0}/${h.totalProjects || 0} idle</div>
      ${model.demo ? `<div class="rpg-demo">DEMO</div>` : ""}`;
    hud.classList.remove("hidden");
  }

  // ── Wiring event sekali ──────────────────────────────────────────────────────
  root.addEventListener("click", (e) => {
    const invSlot = e.target.closest("[data-inv-slot]");
    if (invSlot) {
      selectedInv = invSlot.getAttribute("data-inv-slot");
      renderBody();
      return;
    }
    const invBack = e.target.closest("#rpg-inv-back");
    if (invBack) {
      selectedInv = null;
      renderBody();
      return;
    }
    const gotoL3 = e.target.closest("#rpg-goto-l3");
    if (gotoL3) {
      window.nexusOffice?.scene?.setFloor(3);
      document.querySelectorAll("#floor-switcher .floor-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.floor === "3");
      });
      return;
    }
    const focusAgent = e.target.closest("[data-focus-agent]");
    if (focusAgent) {
      const nm = focusAgent.getAttribute("data-focus-agent");
      if (nm) window.nexusOffice?.scene?.focusOnAgent(nm);
      return;
    }
    const focusProj = e.target.closest("[data-focus-project]");
    if (focusProj) {
      const nm = focusProj.getAttribute("data-focus-project");
      const sec = Number(focusProj.getAttribute("data-sec")) || 1;
      if (nm) window.nexusOffice?.scene?.focusOn(sec, nm);
      return;
    }
    const cardBtn = e.target.closest("[data-card]");
    if (cardBtn) {
      openDetail(cardBtn.getAttribute("data-card"));
      return;
    }
    const t = e.target.closest(".rpg-tab");
    if (t) {
      tab = t.dataset.tab;
      selectedInv = null; // reset sub-kategori saat ganti tab
      root
        .querySelectorAll(".rpg-tab")
        .forEach((b) => b.classList.toggle("active", b === t));
      renderBody();
    }
  });
  $detail.addEventListener("click", (e) => {
    if (e.target === $detail) closeDetail(); // klik backdrop detail
  });
  root.querySelector("#rpg-close").addEventListener("click", close);
  root.querySelector("#rpg-demo").addEventListener("change", (e) => {
    demo = e.target.checked;
    if (window.__rpgState) setModel(window.__rpgState);
    lastSig = null;
    renderAll();
  });
  root.querySelector("#rpg-hudck").addEventListener("change", (e) => {
    hudOn = e.target.checked;
    renderHud();
  });

  function renderAll() {
    renderBody();
    renderHud();
    if (detailId) openDetail(detailId);
  }

  function show() {
    open = true;
    $panel.classList.add("open");
    renderBody();
    root.querySelector(".rpg-close").focus();
  }
  function hide() {
    open = false;
    $panel.classList.remove("open");
    closeDetail();
  }

  return {
    enabled: RPG_UI.enabled,
    refresh(state) {
      window.__rpgState = state;
      setModel(state);
      const sig = signature();
      if (sig !== lastSig) {
        lastSig = sig;
        if (open) renderBody();
        if (hudOn) renderHud();
        if (detailId) openDetail(detailId);
      }
    },
    open() {
      show();
      renderHud();
    },
    close() {
      hide();
    },
    toggle() {
      open ? hide() : this.open();
    },
    isOpen() {
      return open;
    },
    // Dipanggil scene.onRpgPick(id) saat karakter 3D diklik → BUKA KARTU SAJA (dock
    // kanan), TANPA memaksa drawer roster terbuka. Klik agen lain mengganti kartu.
    openCard(id) {
      if (
        byId.has(id) ||
        id.startsWith("scanner:") ||
        ["runner", "distiller", "machinist", "rag", "guard"].includes(id)
      )
        openDetail(id);
    },
    // Esc: tutup kartu (dock) dulu; bila tak ada, baru tutup drawer roster.
    escape() {
      if (detailId != null) closeDetail();
      else if (open) hide();
    },
    anyOpen() {
      return open || detailId != null;
    },
    showTip(target, x, y) {
      if (!target) return;
      if (typeof target === "object" && target.type === "project") {
        const stateColorMap = {
          done: "#38d39f",
          working: "#ffb454",
          failed: "#ff6b6b",
          built: "#ce8af2",
          idle: "#a08c99",
        };
        const stateCol = stateColorMap[target.state] || "#38d39f";
        tip.innerHTML = `
          <div class="rpg-tip-tag" style="color: #00f0ff">// TARGET: PROJECT POD</div>
          <b class="rpg-tip-title">${esc(target.name)}</b>
          <div class="rpg-tip-sub">
            <span>SEC 0${target.sectionId}</span>
            <span class="rpg-tip-status" style="color: ${stateCol}; border-color: ${stateCol}">
              ${esc((target.state || "IDLE").toUpperCase())}
            </span>
          </div>
          <div class="rpg-tip-action">KLIK UNTUK INSPEKSI POD</div>
        `;
      } else {
        const id = typeof target === "string" ? target : target.id;
        const c = byId.get(id);
        tip.innerHTML = `
          <div class="rpg-tip-tag" style="color: #ff2a7a">// TARGET: OPERATIVE</div>
          <b class="rpg-tip-title">${esc(c ? c.nama : id)}</b>
          ${c && c.peran ? `<div class="rpg-tip-role">${esc(c.peran)}</div>` : ""}
          <div class="rpg-tip-action">KLIK UNTUK BUKA DOSSIER</div>
        `;
      }
      tip.style.left = x + 14 + "px";
      tip.style.top = y + 14 + "px";
      tip.classList.remove("hidden");
    },
    hideTip() {
      tip.classList.add("hidden");
    },
    setOnDockClose(fn) {
      onDockClose = fn;
    },
  };
}
