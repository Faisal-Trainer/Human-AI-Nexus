// agent/office/ui/src/main.js — wiring Nexus Office: unlock, scene 3D, polling, panel, kontrol
import { Office3D } from "./scene.js";
import { RPG_UI } from "./rpg/dataAdapter.js";
import { createRpgUi } from "./rpg/rpgUi.js";
import { api, getToken, setToken, clearToken } from "./api.js";
import {
  toast,
  renderHud,
  renderCrew,
  renderProjects,
  renderStats,
  renderActivity,
  renderControl,
  renderGuardWall,
  renderDlq,
  renderCommandJobs,
  renderCommandLog,
  openDialog,
  setPanel,
  togglePanel,
  bindChrome,
} from "./ui.js";

const $ = (s) => document.querySelector(s);
const scene = new Office3D($("#office-canvas"));
window.nexusOffice = { scene }; // handle debug: kamera/scene dari console
// Lapisan UI RPG (overlay read-only) — mudah dimatikan via RPG_UI.enabled.
const rpg = RPG_UI.enabled ? createRpgUi() : null;
if (rpg) window.nexusOffice.rpg = rpg;
let lastState = null;
let sceneBuilt = false;
let cameraFramed = false; // preset akurat disetel sekali setelah isi lengkap
let lastRagAt = null;

// ── Unlock flow ─────────────────────────────────────────────────────────────
async function tryUnlock(token) {
  setToken(token);
  try {
    await api.state();
    $("#unlock").classList.add("hidden");
    return true;
  } catch (e) {
    if (e.code === 401) clearToken();
    throw e;
  }
}

function showUnlock(hint) {
  $("#unlock").classList.remove("hidden");
  if (hint) $("#unlock-hint").textContent = hint;
}

$("#token-ok").addEventListener("click", async () => {
  const t = $("#token-input").value;
  if (!t.trim()) return;
  try {
    await tryUnlock(t);
    toast("🔓 Office terbuka");
    refreshAll();
  } catch (e) {
    showUnlock(`Token ditolak: ${e.message}`);
  }
});
$("#token-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("#token-ok").click();
});

// ── Polling state ───────────────────────────────────────────────────────────
async function refreshState() {
  try {
    const state = await api.state();
    lastState = state;
    if (!sceneBuilt) {
      scene.build(state.sections);
      sceneBuilt = true;
    }
    scene.update(state);
    scene.setLobbyStats(state.hud || {}); // angka real-time di layar besar lobi L1
    scene.setTasks(state.tasks || {});
    scene.setCrew(state.scanners || []);
    // Framing awal: setelah build + isi kru siap, hitung preset yang akurat (sekali).
    // Refresh berikutnya TIDAK menyentuh kamera (posisi user dipertahankan).
    if (!cameraFramed) {
      scene.frameCurrentFloor(false);
      cameraFramed = true;
    }
    // surat terbang tiap ada retrieval RAG baru (hanya yang masih segar < 20 dtk)
    const ragAt = state.rag?.lastAt;
    if (ragAt && ragAt !== lastRagAt) {
      if (Date.now() - new Date(ragAt).getTime() < 20_000)
        scene.spawnRagFlight();
      lastRagAt = ragAt;
    }
    renderHud(state);
    renderCrew(state, pickProject, $("#crew-search").value, (name) =>
      scene.focusOnAgent(name),
    );
    renderProjects(state, pickProject, $("#project-search").value);
    renderStats(state, $("#stats-search")?.value || "");
    if (rpg) rpg.refresh(state); // kartu RPG dari state yang sama (render ulang saat berubah)
    const ctl = await api.controlStatus();
    renderControl(ctl, state.sections);
  } catch (e) {
    if (e.code === 401) showUnlock();
    else toast(`Gagal memuat state: ${e.message}`);
  }
}

async function refreshActivity() {
  try {
    const { events } = await api.activity(20);
    renderActivity(events);
  } catch (_) {
    /* ditangani refreshState utk 401 */
  }
}

function inspectProjectByName(name) {
  if (!lastState || !name) return;
  for (const sec of lastState.sections) {
    const proj = sec.projects.find((p) => p.name === name);
    if (proj) {
      pickProject(sec.id, name);
      return;
    }
  }
}

// Dinding Guard + kotak DLQ (tab) — data ringan, ikut poll 5 dtk.
async function refreshGuardAndDlq() {
  try {
    const gt = await api.guards();
    renderGuardWall(gt);
    scene.setGuardInfo(gt);
  } catch (_) {
    /* ditangani refreshState utk 401 */
  }
  try {
    const dlq = await api.dlq();
    renderDlq(dlq, inspectProjectByName);
  } catch (_) {
    /* sama */
  }
}

function pickProject(sectionId, name) {
  scene.focusOn(sectionId, name);
  const sec = lastState?.sections.find((s) => s.id === sectionId);
  const proj = sec?.projects.find((p) => p.name === name);
  if (proj) openDialog(proj, `Section ${sec.id} — ${sec.label}`);
}

scene.onChairClick = (key) => {
  const [secId, ...rest] = key.split(":");
  pickProject(Number(secId), rest.join(":"));
};

// Klik karakter 3D ber-tag → kartu RPG (dock kanan). Hover → tooltip nama + kursor pointer.
if (rpg) {
  scene.onRpgPick = (id) => {
    setPanel(false); // Tutup panel biasa saat kartu karakter dibuka
    rpg.openCard(id);
  };
  scene.onAgentHover = (id, x, y) =>
    id ? rpg.showTip(id, x, y) : rpg.hideTip();
  // saat kartu ditutup (✕/Esc/ganti) → lepas penanda 'terpilih' di 3D
  rpg.setOnDockClose(() => scene.clearAgentSelection());
}

// ── Chrome (HUD buttons, tabs, keyboard) ────────────────────────────────────
async function refreshWithSpinner() {
  const btn = $("#btn-refresh");
  btn?.classList.add("loading");
  try {
    await refreshAll();
    toast("↻ Data diperbarui");
  } catch (_) {
    /* error sudah ditangani refreshState */
  } finally {
    btn?.classList.remove("loading");
  }
}

// Redup singkat saat pindah lantai (transisi kamera halus di scene).
function floorWithFade(n) {
  const fx = $("#fx-fade");
  if (fx) {
    fx.classList.add("on");
    setTimeout(() => fx.classList.remove("on"), 220);
  }
  scene.setFloor(n);
}

bindChrome({
  onReset: () => scene.resetView(),
  onRefresh: refreshWithSpinner,
  onTheme: (night) => scene.setTheme(night),
  onFloor: floorWithFade,
  onPanel: () => {
    // Tutup panel RPG bila sedang terbuka agar tidak bertabrakan di layar kanan
    if (rpg) {
      rpg.close();
      rpg.escape();
    }
    togglePanel();
  },
});

// ── Wiring lapisan RPG: tombol Karakter + pintasan C (buka/tutup) & Esc (tutup) ──
if (rpg) {
  const btnRpg = $("#btn-rpg");
  const syncBtn = () => btnRpg && btnRpg.classList.toggle("on", rpg.isOpen());
  btnRpg &&
    btnRpg.addEventListener("click", () => {
      setPanel(false); // Tutup panel biasa saat menu Karakter dibuka
      rpg.toggle();
      syncBtn();
    });
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // jangan rampas Ctrl+C (salin) dll
    if (e.key.toLowerCase() === "c") {
      setPanel(false);
      rpg.toggle();
      syncBtn();
    } else if (e.key === "Escape") {
      if (rpg && rpg.isOpen()) {
        rpg.escape(); // tutup kartu dock dulu, baru drawer roster
        rpg.hideTip && rpg.hideTip();
        syncBtn();
      }
      setPanel(false);
    }
  });
  // saat panel dibuka dari kartu 3D (openCard), sinkronkan gaya tombol tiap poll
  const _origRefresh = rpg.refresh.bind(rpg);
  rpg.refresh = (st) => {
    _origRefresh(st);
    syncBtn();
  };
}
$("#crew-search").addEventListener("input", () => {
  if (lastState)
    renderCrew(lastState, pickProject, $("#crew-search").value, (name) =>
      scene.focusOnAgent(name),
    );
});
$("#project-search").addEventListener("input", () => {
  if (lastState)
    renderProjects(lastState, pickProject, $("#project-search").value);
});
$("#stats-search")?.addEventListener("input", () => {
  if (lastState) renderStats(lastState, $("#stats-search").value);
});

// Dynamic argument presets per command
const CMD_ARG_PRESETS = {
  audit: [
    { label: "+ --section 1", val: "--section 1" },
    { label: "+ --section 2", val: "--section 2" },
    { label: "+ --all", val: "--all" },
    { label: "+ --dry-run", val: "--dry-run" },
    { label: "+ --target", val: "--target" },
  ],
  sandbox: [
    { label: "+ --section 1", val: "--section 1" },
    { label: "+ --project", val: "--project" },
    { label: "+ --all", val: "--all" },
  ],
  forge: [
    { label: "+ --apply", val: "--apply" },
    { label: "+ --dry-run", val: "--dry-run" },
  ],
  "prune-scanners": [
    { label: "+ --apply", val: "--apply" },
    { label: "+ --dry-run", val: "--dry-run" },
  ],
  "doc-gaps": [{ label: "+ --all", val: "--all" }],
  refactor: [{ label: "+ --target", val: "--target" }],
  dataset: [
    { label: "+ --section 1", val: "--section 1" },
    { label: "+ --all", val: "--all" },
  ],
};

function updateQuickArgs(command) {
  const container = $("#cli-quick-args");
  if (!container) return;
  const presets = CMD_ARG_PRESETS[command] || [
    { label: "+ --all", val: "--all" },
    { label: "+ --section 1", val: "--section 1" },
    { label: "+ --dry-run", val: "--dry-run" },
    { label: "+ --regenerate", val: "--regenerate" },
  ];
  container.innerHTML = presets
    .map(
      (p) => `<span class="cli-arg-pill" data-arg="${p.val}">${p.label}</span>`,
    )
    .join("");
  bindQuickArgPills();
}

function bindQuickArgPills() {
  document.querySelectorAll(".cli-arg-pill").forEach((pill) => {
    pill.onclick = () => {
      const input = $("#cmd-args");
      if (!input) return;
      const arg = pill.dataset.arg;
      if (!input.value.includes(arg)) {
        input.value =
          (input.value.trim() ? input.value.trim() + " " : "") + arg;
      }
      input.focus();
    };
  });
}
bindQuickArgPills();

// Quick Mission Presets (1-Click)
document.querySelectorAll(".cli-preset-card").forEach((card) => {
  card.addEventListener("click", () => {
    const cmd = card.dataset.cmd;
    const args = card.dataset.args || "";
    const sel = $("#cmd-name");
    const inp = $("#cmd-args");
    if (sel) {
      sel.value = cmd;
      updateQuickArgs(cmd);
    }
    if (inp) {
      inp.value = args;
    }
    document
      .querySelectorAll(".cli-preset-card")
      .forEach((c) => c.classList.remove("active"));
    card.classList.add("active");
    toast(`⚡ Misi siap: ${cmd} ${args}`);
    inp?.focus();
  });
});

// Salin, Unduh & Bersihkan output log terminal
$("#cmd-copy-log")?.addEventListener("click", () => {
  const out = $("#cmd-out");
  if (out && out.textContent) {
    navigator.clipboard?.writeText(out.textContent);
    toast("📋 Log disalin ke clipboard");
  }
});
$("#cmd-download-log")?.addEventListener("click", () => {
  const out = $("#cmd-out");
  if (!out || !out.textContent.trim()) {
    toast("Belum ada log untuk diunduh");
    return;
  }
  const blob = new Blob([out.textContent], {
    type: "text/plain;charset=utf-8",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `nexus-${cmdSelectedId || "log"}-${Date.now()}.log`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast("💾 Log tersimpan ke file");
});
$("#cmd-clear-log")?.addEventListener("click", () => {
  const out = $("#cmd-out");
  if (out) out.textContent = "";
});

// ── Kontrol runner ──────────────────────────────────────────────────────────
$("#ctl-start").addEventListener("click", async () => {
  const section = Number($("#ctl-section").value);
  const minRaw = $("#ctl-minutes").value;
  const maxMinutes = minRaw ? Number(minRaw) : null;
  if (
    !window.confirm(
      `Jalankan sandbox Section ${section}${maxMinutes ? ` (max ${maxMinutes} menit)` : ""}?`,
    )
  )
    return;
  try {
    const r = await api.start(section, maxMinutes);
    toast(`▶ Runner dimulai — PID ${r.pid}`);
    setTimeout(refreshAll, 1500);
  } catch (e) {
    toast(`Start gagal: ${e.message}`);
  }
});
$("#ctl-stop").addEventListener("click", async () => {
  if (!window.confirm("Hentikan runner aktif beserta seluruh child-nya?"))
    return;
  try {
    const r = await api.stop();
    toast(`■ Runner PID ${r.pid} dihentikan`);
    setTimeout(refreshAll, 1000);
  } catch (e) {
    toast(`Stop gagal: ${e.message}`);
  }
});

// ── Command Console ──────────────────────────────────────────
let cmdSelectedId = null;
let cmdJobsCache = [];

async function loadCommandList() {
  const sel = $("#cmd-name");
  if (sel && sel.options.length > 0) return;
  try {
    const { commands } = await api.commandCommands();
    sel.innerHTML = (commands || [])
      .map((c) => `<option value="${c.name}">${c.name}</option>`)
      .join("");
    sel.title = (commands || []).map((c) => `${c.name}: ${c.hint}`).join("\n");
    sel.addEventListener("change", () => updateQuickArgs(sel.value));
    if (sel.value) updateQuickArgs(sel.value);
  } catch (_) {
    /* 401 ditangani refreshState */
  }
}

async function refreshCommandJobs() {
  try {
    const { jobs } = await api.commandJobs();
    cmdJobsCache = jobs || [];
    renderCommandJobs(cmdJobsCache, {
      selectedId: cmdSelectedId,
      onStop: stopCommandJob,
      onPick: pickCommandJob,
    });
    // Update live terminal badge status
    const anyRunning = cmdJobsCache.some(
      (j) => j.alive && j.phase === "running",
    );
    const badge = $("#cmd-active-badge");
    if (badge) {
      if (anyRunning) {
        badge.className = "term-badge running";
        badge.textContent = "● RUNNING";
      } else {
        badge.className = "term-badge idle";
        badge.textContent = "IDLE";
      }
    }
    // Auto-refresh log job terpilih selama masih hidup.
    if (cmdSelectedId) {
      const sel = cmdJobsCache.find((j) => j.id === cmdSelectedId);
      if (sel && sel.alive) {
        const { lines } = await api.commandLog(cmdSelectedId);
        renderCommandLog(lines);
      }
    }
  } catch (_) {
    /* ditangani refreshState utk 401 */
  }
}

async function pickCommandJob(id) {
  cmdSelectedId = id;
  try {
    const { lines } = await api.commandLog(id);
    renderCommandLog(lines);
  } catch (e) {
    toast(`Gagal memuat log: ${e.message}`);
  }
  renderCommandJobs(cmdJobsCache, {
    selectedId: cmdSelectedId,
    onStop: stopCommandJob,
    onPick: pickCommandJob,
  });
}

async function stopCommandJob(id) {
  if (!window.confirm("Hentikan job ini?")) return;
  try {
    await api.commandStop(id);
    toast("■ Job dihentikan");
    setTimeout(refreshCommandJobs, 800);
  } catch (e) {
    toast(`Stop gagal: ${e.message}`);
  }
}

$("#cmd-run").addEventListener("click", async () => {
  const command = $("#cmd-name").value;
  const args = $("#cmd-args").value.trim().split(/\s+/).filter(Boolean);
  if (!command) return;
  try {
    const r = await api.commandStart(command, args);
    cmdSelectedId = r.id;
    renderCommandLog([
      `▶ ${command} ${args.join(" ")} dimulai (pid ${r.pid})…`,
    ]);
    toast(`▶ ${command} dimulai — pid ${r.pid}`);
    setTimeout(refreshCommandJobs, 1000);
  } catch (e) {
    toast(`Start gagal: ${e.message}`);
  }
});

// ── Boot ────────────────────────────────────────────────────────────────────
async function refreshAll() {
  await Promise.all([refreshState(), refreshActivity(), refreshGuardAndDlq()]);
}

(async function boot() {
  try {
    await api.health();
  } catch (_) {
    toast("Server office tidak terjangkau — jalankan: bun cli.js office");
    return;
  }
  // Probe API tanpa memaksa token tersimpan di browser:
  //   • `vite dev`: proxy menyuntik X-Office-Token dari .env → state() lolos → unlock.
  //   • produksi (OfficeServer serve dist): header kosong → 401 → minta tempel manual.
  try {
    await api.state();
    $("#unlock").classList.add("hidden");
  } catch (e) {
    if (e.code === 401) {
      if (getToken()) {
        clearToken();
        showUnlock(
          "Token lama tidak valid — tempel ulang dari logs/office/token.json.",
        );
      } else {
        showUnlock();
      }
    }
  }
  await refreshAll();
  await loadCommandList();
  await refreshCommandJobs();
  setInterval(refreshAll, 5000);
  setInterval(refreshCommandJobs, 3000);
})();
