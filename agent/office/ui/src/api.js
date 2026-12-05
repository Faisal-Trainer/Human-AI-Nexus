// agent/office/ui/src/api.js — klien API Nexus Office
const TOKEN_KEY = "nexus-office-token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}
export function setToken(t) {
  localStorage.setItem(TOKEN_KEY, t.trim());
}
export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function req(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      "X-Office-Token": getToken(),
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (res.status === 401) {
    const err = new Error("Invalid office token");
    err.code = 401;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.code = res.status;
    throw err;
  }
  return data;
}

export const api = {
  health: () => fetch("/api/health").then((r) => r.json()),
  state: () => req("/api/state"),
  activity: (limit = 20) => req(`/api/activity?limit=${limit}`),
  dlq: () => req("/api/dlq"),
  guards: () => req("/api/guards"),
  controlStatus: () => req("/api/control/status"),
  start: (section, maxMinutes) =>
    req("/api/control/start", {
      method: "POST",
      body: JSON.stringify({ section, maxMinutes: maxMinutes || null }),
    }),
  stop: () => req("/api/control/stop", { method: "POST", body: "{}" }),
  // ── Command Console ──
  commandCommands: () => req("/api/command/commands"),
  commandStart: (command, args = []) =>
    req("/api/command/start", {
      method: "POST",
      body: JSON.stringify({ command, args }),
    }),
  commandJobs: () => req("/api/command/jobs"),
  commandLog: (id, limit = 400) =>
    req(`/api/command/log?id=${encodeURIComponent(id)}&limit=${limit}`),
  commandStop: (id) =>
    req("/api/command/stop", { method: "POST", body: JSON.stringify({ id }) }),
};
