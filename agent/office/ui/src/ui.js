// agent/office/ui/src/ui.js — HUD, panel, dialog, kontrol (DOM)
const $ = (sel) => document.querySelector(sel);

export function toast(msg, ms = 3200) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), ms);
}

export function renderHud(state) {
  const h = state.hud;
  $("#chip-working").textContent = `${h.working || 0} bekerja`;
  $("#chip-working").className = "chip working-chip";
  $("#chip-done").textContent = `${h.done || 0} selesai`;
  const chipBuilt = $("#chip-built");
  if (chipBuilt) {
    chipBuilt.textContent = `${h.built || 0} terbangun`;
    chipBuilt.style.display = h.built ? "inline-flex" : "none";
  }
  $("#chip-failed").textContent = `${h.failed || 0} gagal`;
  $("#chip-idle").textContent = `${h.idle || 0} idle / ${h.totalProjects}`;
  const r = state.runner;
  const chip = $("#chip-runner");
  if (r.alive) {
    const ph = r.status?.phase || "running";
    chip.textContent = `runner: ${ph} (pid ${r.pid})`;
    chip.className = "chip runner active";
    $("#stale-banner").classList.toggle(
      "hidden",
      !(r.statusAgeSec != null && r.statusAgeSec > 300),
    );
  } else {
    chip.textContent = "runner: berhenti";
    chip.className = "chip runner";
    $("#stale-banner").classList.add("hidden");
  }
  // chip pekerja back-office: Distiller (perpustakaan HUB) & Machinist (tempa)
  const mkChip = (id, task, activeTxt, idleTxt) => {
    const el = $(id);
    if (!el) return;
    if (task && task.active) {
      el.textContent = activeTxt;
      el.className = "chip working-chip";
    } else if (task && task.phase === "failed") {
      el.textContent = idleTxt + " ⚠ gagal";
      el.className = "chip bad";
    } else {
      el.textContent = idleTxt;
      el.className = "chip";
    }
  };
  const tasks = state.tasks || {};
  mkChip(
    "#chip-distill",
    tasks.distill,
    "📚 distiller: bekerja",
    "📚 distiller: standby",
  );
  mkChip(
    "#chip-forge",
    tasks.forge,
    "⚒️ machinist: menempa",
    "⚒️ machinist: standby",
  );
  const ragEl = $("#chip-rag");
  if (ragEl && state.rag) {
    const busy = state.rag.perMin > 0;
    ragEl.textContent = busy
      ? `🧭 RAG: ${state.rag.perMin}/mnt · ${state.rag.lastHits ?? 0} doc`
      : "🧭 RAG: idle";
    ragEl.className = busy ? "chip working-chip" : "chip";
    ragEl.title = state.rag.lastQuery
      ? `query terakhir: "${state.rag.lastQuery}"`
      : "";
  }
  // chip guard (telemetri GuardRunner) + DLQ total lintas project
  const guardEl = $("#chip-guard");
  if (guardEl && state.guards) {
    const g = state.guards;
    guardEl.textContent = g.firedTotal
      ? `🛡️ guard: ${g.firedTotal} · ${g.pairsToday || 0} fix`
      : "🛡️ guard: 0";
    guardEl.className = g.firedTotal ? "chip built-chip" : "chip";
    guardEl.title = g.topGuard ? `guard tersering: ${g.topGuard}` : "";
  }
  const dlqEl = $("#chip-dlq");
  if (dlqEl && state.dlq) {
    const n = state.dlq.count || 0;
    dlqEl.textContent = `📥 DLQ: ${n}`;
    dlqEl.className = n ? "chip bad" : "chip";
  }
  // indikator agregat "Sistem": satu titik yang meringkas kesibukan/error agen
  const dot = $("#sys-dot");
  if (dot) {
    const busy =
      (r.alive ? 1 : 0) +
      (tasks.distill && tasks.distill.active ? 1 : 0) +
      (tasks.forge && tasks.forge.active ? 1 : 0) +
      (state.rag && state.rag.perMin > 0 ? 1 : 0);
    const err =
      (state.dlq && state.dlq.count > 0 ? 1 : 0) +
      (tasks.distill && tasks.distill.phase === "failed" ? 1 : 0) +
      (tasks.forge && tasks.forge.phase === "failed" ? 1 : 0);
    dot.className = "sys-dot" + (err ? " err" : busy ? " busy" : "");
    dot.title = err
      ? "Terdapat error (DLQ/failed) pada agen"
      : busy
        ? `${busy} agen aktif`
        : "Semua agen idle";
  }
}

const STATE_LABEL = {
  working: "bekerja",
  done: "selesai",
  failed: "gagal",
  built: "terbangun",
  idle: "idle",
};

export function fmtMs(ms) {
  if (ms == null) return "—";
  const m = ms / 60000;
  return m >= 1 ? `${m.toFixed(1)} mnt` : `${Math.round(ms / 1000)} dtk`;
}

export function renderCrew(state, _onPick, filter = "", onPickAgent = null) {
  const list = $("#crew-list");
  if (!list) return;
  list.innerHTML = "";
  const f = filter.toLowerCase();

  // 🧑‍🔧 Kru = hanya agen scanner (pekerja nyata). Project pindah ke tab sendiri.
  const scanners = state.scanners || [];
  const crewRows = scanners.filter((s) =>
    `${s.id} ${s.focus || ""}`.toLowerCase().includes(f),
  );
  if (!crewRows.length) {
    list.innerHTML = `<p class="hint">Belum ada agen scanner.</p>`;
    return;
  }
  const active = scanners.filter((s) => s.active).length;
  const title = document.createElement("div");
  title.className = "crew-section-title";
  title.textContent = `🧑‍🔧 Agen Scanner (${scanners.length} · ${active} bekerja)`;
  list.appendChild(title);
  for (const s of crewRows) {
    const row = document.createElement("div");
    row.className = "crew-item" + (s.active ? " crew-active" : "");
    const note = s.active
      ? " · " + escapeHtml(s.activeOn || "bekerja")
      : s.runsToday
        ? ` · ${s.runsToday}× hari ini`
        : "";
    row.innerHTML = `<span class="dot ${s.active ? "working" : "idle"}"></span><span class="crew-name"></span><span class="sub"><span class="badge-kind ${s.kind === "themed" ? "themed" : "manual"}">${escapeHtml(
      s.kind === "themed" ? "tema" : "manual",
    )}</span>${note}</span><span class="crew-focus-btn" title="Fokus kamera">🎯</span>`;
    row.children[1].textContent = s.id;
    row.style.cursor = "pointer";
    row.title = `${s.focus || s.id}${s.lastAt ? " · terakhir " + String(s.lastAt).slice(0, 19) : ""} · klik untuk fokus kamera`;
    row.addEventListener("click", () => onPickAgent && onPickAgent(s.id));
    list.appendChild(row);
  }
}

// Daftar project per section (tab terpisah dari Kru) — klik → dialog/fokus kamera.
export function renderProjects(state, onPick, filter = "") {
  const list = $("#project-list");
  if (!list) return;
  list.innerHTML = "";
  const f = filter.toLowerCase();
  let any = false;
  for (const sec of state.sections) {
    const projects = sec.projects.filter((p) =>
      p.name.toLowerCase().includes(f),
    );
    if (projects.length === 0) continue;
    any = true;
    const title = document.createElement("div");
    title.className = "crew-section-title";
    title.textContent = `Section ${sec.id} — ${sec.label} (${sec.projects.length})`;
    list.appendChild(title);
    for (const p of projects) {
      const row = document.createElement("div");
      row.className = "crew-item project-item";
      row.innerHTML = `<span class="dot ${p.state}"></span><span class="project-name"></span><span class="sub">${escapeHtml(
        p.state === "working" && p.phase
          ? p.phase
          : STATE_LABEL[p.state] || p.state,
      )}${p.cycleMs != null ? " · <span class='time-pill'>" + fmtMs(p.cycleMs) + "</span>" : ""}</span>`;
      row.children[1].textContent = p.name;
      row.addEventListener("click", () => onPick(sec.id, p.name));
      list.appendChild(row);
    }
  }
  if (!any) list.innerHTML = `<p class="hint">Tidak ada project cocok.</p>`;
}

export function renderStats(state, filter = "") {
  const h = state.hud;
  $("#stats-summary").innerHTML = `
    <div class="stat-grid">
      <div class="stat-tile stat-done">
        <div class="stat-tile-top">
          <span class="stat-badge">✓ Selesai</span>
        </div>
        <div class="v">${h.done || 0}</div>
        <div class="k">Cycle summary</div>
      </div>
      <div class="stat-tile stat-built">
        <div class="stat-tile-top">
          <span class="stat-badge">🛠️ Terbangun</span>
        </div>
        <div class="v">${h.built || 0}</div>
        <div class="k">Sandbox siap</div>
      </div>
      <div class="stat-tile stat-working">
        <div class="stat-tile-top">
          <span class="stat-badge">● Bekerja</span>
        </div>
        <div class="v">${h.working || 0}</div>
        <div class="k">Sedang diproses</div>
      </div>
      <div class="stat-tile stat-failed">
        <div class="stat-tile-top">
          <span class="stat-badge">⚠ Gagal</span>
        </div>
        <div class="v">${h.failed || 0}</div>
        <div class="k">Dalam antrean DLQ</div>
      </div>
      <div class="stat-tile stat-idle">
        <div class="stat-tile-top">
          <span class="stat-badge">○ Idle</span>
        </div>
        <div class="v">${h.idle || 0}</div>
        <div class="k">Belum dimulai</div>
      </div>
    </div>`;
  const rows = [];
  let max = 1;
  const f = (filter || "").toLowerCase();
  for (const sec of state.sections) {
    for (const p of sec.projects) {
      if (p.cycleMs != null && p.cycleMs > 0) {
        if (!f || p.name.toLowerCase().includes(f)) {
          rows.push({ name: p.name, ms: p.cycleMs });
          max = Math.max(max, p.cycleMs);
        }
      }
    }
  }
  rows.sort((a, b) => b.ms - a.ms);
  if (rows.length === 0) {
    $("#stats-bars").innerHTML =
      `<p class="hint" style="margin-top: 10px;">Belum ada cycle summary tersimpan (${h.built || 0} project telah terbangun di sandbox, siap untuk dijalankan siklusnya).</p>`;
    return;
  }
  $("#stats-bars").innerHTML =
    rows
      .map(
        (r, idx) => `
    <div class="bar-row">
      <span class="bar-rank ${idx < 3 ? `rank-${idx + 1}` : ""}">#${idx + 1}</span>
      <span class="bar-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, (r.ms / max) * 100)}%"></div></div>
      <span class="bar-time">${fmtMs(r.ms)}</span>
    </div>`,
      )
      .join("") ||
    `<p class="hint">${f ? "Tidak ada project benchmark yang cocok." : "Belum ada cycle summary tersimpan."}</p>`;
}

export function renderActivity(events) {
  $("#activity-list").innerHTML =
    (events || [])
      .map(
        (e) => `
    <div class="act-item">
      <div class="meta">${escapeHtml(String(e.project || "?"))} · ${escapeHtml(String(e.agent || "?"))} · ${escapeHtml(String(e.event || ""))} · ${escapeHtml((e.timestamp || "").replace("T", " ").slice(0, 19))}</div>
      <div class="msg">${escapeHtml(String(e.message || "")).slice(0, 300)}</div>
    </div>`,
      )
      .join("") || `<p class="hint">Belum ada aktivitas.</p>`;
}

// Dinding Guard: ringkasan + bar frekuensi menyala per guard hari ini.
export function renderGuardWall(gt) {
  const sum = $("#guard-summary");
  const bars = $("#guard-bars");
  if (!sum || !bars) return;
  const s = gt.summary || {};
  const pairs = gt.pairs?.today || 0;
  const recoveryRate =
    s.firedTotal > 0
      ? Math.min(100, Math.round((pairs / s.firedTotal) * 100))
      : 100;
  sum.innerHTML = `
    <div class="guard-hero-card">
      <div class="guard-hero-header">
        <span class="guard-hero-icon">🛡️</span>
        <div class="guard-hero-info">
          <div class="guard-hero-title">Continuous Learning Loop</div>
          <div class="guard-hero-sub">Penyembuhan kode mandiri via GuardRunner</div>
        </div>
        <span class="guard-rate-pill">${recoveryRate}% Pulih</span>
      </div>
    </div>
    <div class="stat-grid">
      <div class="stat-tile stat-built">
        <div class="v">${s.firedTotal || 0}</div>
        <div class="k">Guard menyala (total)</div>
      </div>
      <div class="stat-tile stat-done">
        <div class="v">${pairs}</div>
        <div class="k">Rusak→fix (hari ini)</div>
      </div>
      <div class="stat-tile stat-working">
        <div class="v">${s.firedRuns || 0}</div>
        <div class="k">Run menyembuhkan</div>
      </div>
      <div class="stat-tile stat-idle">
        <div class="v">${s.runs || 0}</div>
        <div class="k">Total pipeline run</div>
      </div>
    </div>`;
  const list = gt.totals || [];
  const max = Math.max(1, ...list.map((t) => t.fired));
  bars.innerHTML =
    list
      .slice(0, 16)
      .map(
        (t, idx) => `
    <div class="bar-row guard-bar-row">
      <span class="bar-rank ${idx < 3 ? `rank-${idx + 1}` : ""}">#${idx + 1}</span>
      <span class="bar-name" title="${escapeHtml(t.guard)}">${escapeHtml(t.guard)}</span>
      <div class="bar-track"><div class="bar-fill guard-bar-fill" style="width:${Math.max(4, (t.fired / max) * 100)}%"></div></div>
      <span class="bar-time">${t.fired}/${t.runs}</span>
    </div>`,
      )
      .join("") || `<p class="hint">Belum ada telemetri guard hari ini.</p>`;
}

// Kotak DLQ: keranjang merah berisi task gagal permanen per project.
export function renderDlq(dlq, onInspectProject = null) {
  const sum = $("#dlq-summary");
  const list = $("#dlq-list");
  if (!sum || !list) return;
  const count = dlq.count || 0;
  sum.innerHTML = count
    ? `<div class="dlq-basket alert-danger">
        <div class="dlq-basket-head">
          <span class="dlq-basket-icon">🧺</span>
          <span class="dlq-basket-txt"><strong>${count} Task Gagal Permanen</strong> — Perlu triase sebelum melanjutkan section</span>
        </div>
      </div>`
    : `<div class="dlq-basket alert-success">
        <div class="dlq-basket-head">
          <span class="dlq-basket-icon">✅</span>
          <span class="dlq-basket-txt"><strong>Keranjang DLQ Bersih</strong> — Semua pipeline beroperasi tanpa kegagalan permanen</span>
        </div>
      </div>`;
  list.innerHTML = (dlq.tasks || [])
    .slice(0, 60)
    .map(
      (t) => `
    <div class="dlq-card" data-project="${escapeHtml(String(t.project || ""))}">
      <div class="dlq-card-head">
        <span class="dlq-tag proj">📁 ${escapeHtml(String(t.project || "?"))}</span>
        <span class="dlq-tag agent">🤖 ${escapeHtml(String(t.error?.agent || t.agent || "?"))}</span>
        <span class="dlq-tag task">#${escapeHtml(String(t.task_id || "")).slice(0, 16)}</span>
      </div>
      <pre class="dlq-msg">${escapeHtml(String(t.error?.message || t.error || "")).slice(0, 300)}</pre>
    </div>`,
    )
    .join("");

  if (onInspectProject) {
    list.querySelectorAll(".dlq-card").forEach((card) => {
      card.addEventListener("click", () => {
        const proj = card.getAttribute("data-project");
        if (proj) onInspectProject(proj);
      });
    });
  }
}

function escapeHtml(s) {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

export function renderControl(status, sections) {
  const sel = $("#ctl-section");
  if (sel.options.length === 0) {
    sel.innerHTML = sections
      .map(
        (s) =>
          `<option value="${s.id}">Section ${s.id} — ${s.label} (${s.projects.length})</option>`,
      )
      .join("");
  }
  const st = $("#control-status");
  if (status.alive) {
    st.innerHTML = `🟢 Runner <b>aktif</b> — PID ${status.pid}<br>Fase: ${escapeHtml(status.status?.phase || "?")} · section ${status.status?.sectionId ?? "?"}`;
  } else {
    st.innerHTML = `⚪ Runner <b>berhenti</b>${status.status ? ` · terakhir: ${escapeHtml(status.status.phase || "?")} (${escapeHtml(String(status.status.label || status.status.sectionId || ""))})` : ""}`;
  }
}

const PHASE_LABEL = {
  running: "● berjalan",
  exited: "✓ selesai",
  stopped: "■ dihentikan",
};

// Daftar job Command Console: tiap baris = command + fase + tombol Stop aktif.
export function renderCommandJobs(jobs, { selectedId, onStop, onPick } = {}) {
  const wrap = $("#cmd-jobs");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!jobs || jobs.length === 0) {
    wrap.innerHTML = `<p class="hint">Belum ada job. Pilih perintah lalu Jalankan.</p>`;
    return;
  }
  for (const j of jobs) {
    const row = document.createElement("div");
    row.className = "cmd-job" + (j.id === selectedId ? " selected" : "");
    const phaseCls =
      j.phase === "running"
        ? "working"
        : j.phase === "exited"
          ? "done"
          : "idle";
    const argTxt = j.args && j.args.length ? ` ${j.args.join(" ")}` : "";
    const last = j.tail && j.tail.length ? j.tail[j.tail.length - 1] : "";
    row.innerHTML = `<span class="dot ${phaseCls}"></span>`;
    const main = document.createElement("span");
    main.className = "cmd-job-main";
    main.textContent = `${j.command}${argTxt}`;
    const sub = document.createElement("span");
    sub.className = "sub";
    sub.innerHTML = `<span class="job-phase-badge ${phaseCls}">${escapeHtml(PHASE_LABEL[j.phase] || j.phase)}</span> <span class="job-pid-badge">PID ${j.pid}</span>${last ? " · " + escapeHtml(String(last).slice(0, 50)) : ""}`;
    const btns = document.createElement("span");
    btns.className = "cmd-job-btns";
    if (j.alive) {
      const stop = document.createElement("button");
      stop.className = "danger small stop-job-btn";
      stop.textContent = "■ Stop";
      stop.title = "Hentikan job ini";
      stop.addEventListener("click", (e) => {
        e.stopPropagation();
        onStop && onStop(j.id);
      });
      btns.appendChild(stop);
    }
    row.appendChild(main);
    row.appendChild(sub);
    row.appendChild(btns);
    row.addEventListener("click", () => onPick && onPick(j.id));
    wrap.appendChild(row);
  }
}

// Isi <pre id="cmd-out"> dengan baris log plain-text (sudah di-redaksi server).
export function renderCommandLog(lines) {
  const out = $("#cmd-out");
  if (!out) return;
  const wasAtBottom =
    out.scrollHeight - out.clientHeight <= out.scrollTop + 50 ||
    out.scrollTop === 0;
  out.textContent = (lines || []).join("\n");
  if (wasAtBottom) {
    out.scrollTop = out.scrollHeight;
  }
}

export function openDialog(project, sectionLabel, onCopied) {
  $("#dlg-title").textContent = project.name;
  const badge = `<span class="state-badge state-${project.state}">${STATE_LABEL[project.state] || project.state}</span>`;
  const ev = project.lastEvent;
  $("#dlg-body").innerHTML = `
    <div class="kv">
      <span class="k">Section</span><span>${escapeHtml(sectionLabel)}</span>
      <span class="k">Status</span><span>${badge}${project.phase ? ` · fase: ${escapeHtml(project.phase)}` : ""}</span>
      <span class="k">Cycle selesai</span><span>${project.cycleCount}</span>
      <span class="k">Total waktu cycle</span><span>${fmtMs(project.cycleMs)}</span>
      <span class="k">Task di DLQ</span><span>${project.dlqCount}</span>
      <span class="k">Log berumur</span><span>${project.logAgeSec != null ? project.logAgeSec + " dtk" : "—"}</span>
      <span class="k">Event terakhir</span><span>${ev ? `${escapeHtml(ev.agent || "")} · ${escapeHtml(String(ev.message || "").slice(0, 160))}` : "—"}</span>
      <span class="k">Folder</span><span style="font-size:11px;word-break:break-all">${escapeHtml(project.dir)}</span>
    </div>`;
  $("#dialog").classList.remove("hidden");
  void onCopied;
}

export function closeDialog() {
  $("#dialog").classList.add("hidden");
}

const TAB_NAMES = [
  "crew",
  "project",
  "stats",
  "activity",
  "guard",
  "dlq",
  "control",
  "cli",
];

// ── Status buka/tutup Panel (pakai kelas .open + body.panel-open, bukan .hidden) ──
export function setPanel(open) {
  const panel = $("#panel");
  if (!panel) return;
  panel.classList.toggle("open", open);
  document.body.classList.toggle("panel-open", open);
  $("#btn-panel")?.setAttribute("aria-expanded", String(open));
  if (open) {
    const active = $("#panel-tabs .tab.active");
    active?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }
}
export function togglePanel() {
  setPanel(!$("#panel")?.classList.contains("open"));
}
export function isPanelOpen() {
  return !!$("#panel")?.classList.contains("open");
}

function setSys(open) {
  const pop = $("#sys-pop");
  if (!pop) return;
  if (open) {
    const btn = $("#btn-sys");
    const r = btn && btn.getBoundingClientRect();
    pop.removeAttribute("hidden");
    if (r) {
      // posisi fixed di bawah tombol; geser ke kiri bila melewati tepi kanan
      const pw = pop.offsetWidth || 240;
      let left = r.left;
      if (left + pw > window.innerWidth - 8)
        left = Math.max(8, window.innerWidth - pw - 8);
      pop.style.top = r.bottom + 8 + "px";
      pop.style.left = left + "px";
    }
  } else {
    pop.setAttribute("hidden", "");
  }
  $("#btn-sys")?.setAttribute("aria-expanded", String(open));
}
function setMore(open) {
  $("#hud")?.classList.toggle("more-open", open);
  $("#btn-more")?.setAttribute("aria-expanded", String(open));
}
export function setHelp(open) {
  $("#help-modal")?.classList.toggle("hidden", !open);
}

// Aktifkan satu tab: sinkronkan kelas, aria-selected, gulir ke tab aktif.
export function activateTab(name) {
  document.querySelectorAll("#panel-tabs .tab").forEach((b) => {
    const on = b.dataset.tab === name;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
    if (on) b.scrollIntoView({ inline: "nearest", block: "nearest" });
  });
  for (const t of TAB_NAMES)
    $(`#tab-${t}`)?.classList.toggle("hidden", t !== name);
}

export function bindChrome({
  onReset,
  onRefresh,
  onTheme,
  onPanel,
  onFloor,
} = {}) {
  const doReset = () => onReset && onReset();
  const doRefresh = () => onRefresh && onRefresh();
  const doPanel = () => (onPanel ? onPanel() : togglePanel());

  $("#btn-reset")?.addEventListener("click", doReset);
  $("#btn-refresh")?.addEventListener("click", doRefresh);
  $("#btn-theme").addEventListener("click", () => {
    document.body.classList.toggle("day");
    onTheme && onTheme(!document.body.classList.contains("day"));
    $("#btn-theme").textContent = document.body.classList.contains("day")
      ? "☀️"
      : "🌙";
  });
  $("#btn-panel")?.addEventListener("click", doPanel);
  $("#panel-close")?.addEventListener("click", () => setPanel(false));
  // ── Horizontal mouse-wheel scroll untuk panel-tabs ──
  const panelTabs = $("#panel-tabs");
  if (panelTabs) {
    panelTabs.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          panelTabs.scrollLeft += e.deltaY;
        }
      },
      { passive: false },
    );
  }
  $("#dialog-close").addEventListener("click", closeDialog);

  // Popover "Sistem": buka/tutup, tutup saat klik di luar.
  const btnSys = $("#btn-sys");
  btnSys?.addEventListener("click", (e) => {
    e.stopPropagation();
    const pop = $("#sys-pop");
    setSys(pop ? pop.hasAttribute("hidden") : false);
    setMore(false);
  });
  // Menu "Lainnya" (⋮) pada layar sempit.
  const btnMore = $("#btn-more");
  btnMore?.addEventListener("click", (e) => {
    e.stopPropagation();
    setMore(!$("#hud")?.classList.contains("more-open"));
    setSys(false);
  });
  document.addEventListener("click", (e) => {
    const t = e.target;
    const isEl = t instanceof Element;
    if (!isEl || !t.closest(".hud-sys")) setSys(false);
    if (!isEl || !t.closest("#hud")) setMore(false);
  });
  // resize → tutup popover (posisi fixed perlu dihitung ulang)
  window.addEventListener("resize", () => {
    setSys(false);
    setMore(false);
  });

  // Bantuan ("?") + tutup.
  $("#btn-help")?.addEventListener("click", () => setHelp(true));
  $("#help-close")?.addEventListener("click", () => setHelp(false));
  $("#help-modal")?.addEventListener("click", (e) => {
    if (e.target.id === "help-modal") setHelp(false);
  });

  // Pesan pembuka sekali: tampil bila belum pernah ditutup.
  const INTRO_KEY = "nexusOffice.introSeen";
  let seen = false;
  try {
    seen = localStorage.getItem(INTRO_KEY) === "1";
  } catch (_) {
    seen = false;
  }
  const dismissIntro = () => {
    $("#intro")?.classList.add("hidden");
    try {
      localStorage.setItem(INTRO_KEY, "1");
    } catch (_) {}
  };
  if (!seen) $("#intro")?.classList.remove("hidden");
  $("#intro-ok")?.addEventListener("click", dismissIntro);
  $("#intro-close")?.addEventListener("click", dismissIntro);

  // ── Pemilih lantai (floor-switcher): tombol + pintasan angka 1/2/3 ──
  const floorBtns = [
    ...document.querySelectorAll("#floor-switcher .floor-btn"),
  ];
  const pickFloor = (n) => {
    floorBtns.forEach((b) =>
      b.classList.toggle("active", Number(b.dataset.floor) === n),
    );
    onFloor && onFloor(n);
  };
  floorBtns.forEach((btn) =>
    btn.addEventListener("click", () => pickFloor(Number(btn.dataset.floor))),
  );

  // Tab panel: gulir horizontal, aktif otomatis terlihat.
  document
    .querySelectorAll("#panel-tabs .tab")
    .forEach((btn) =>
      btn.addEventListener("click", () => activateTab(btn.dataset.tab)),
    );

  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") {
      if (e.key === "Escape") {
        e.target.blur();
        if (isPanelOpen()) setPanel(false);
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      // prioritas: bantuan → dialog → popover sistem → menu lainnya → panel
      if (!$("#help-modal")?.classList.contains("hidden"))
        return setHelp(false);
      if (!$("#dialog")?.classList.contains("hidden")) return closeDialog();
      if (!$("#sys-pop")?.hasAttribute("hidden")) return setSys(false);
      if ($("#hud")?.classList.contains("more-open")) return setMore(false);
      if (isPanelOpen()) return setPanel(false);
      return;
    }
    if (e.key === "?" || e.key.toLowerCase() === "h") {
      e.preventDefault();
      return setHelp($("#help-modal")?.classList.contains("hidden"));
    }
    if (e.key.toLowerCase() === "r") doReset();
    if (e.key.toLowerCase() === "p") doPanel();
    if (e.key === "1" || e.key === "2" || e.key === "3")
      pickFloor(Number(e.key));
  });
}
