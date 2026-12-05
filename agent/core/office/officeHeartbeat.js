// agent/core/office/officeHeartbeat.js
// Helper heartbeat gagal-diam utk perintah engine (distill/forge) → logs/office/<task>_status.json.
// Dibaca OfficeServer untuk menganimasikan zona kerja di Nexus Office.
// Aditif: kegagalan tulis tidak pernah menjatuhkan perintah engine.

const fs = require("fs-extra");
const path = require("path");

/**
 * @param {string} task — "distill" | "forge"
 * @param {string} phase — "running" | "done" | "failed"
 * @param {object} extra — metadata bebas (mode, rack, error, dsb.)
 * @param {string} rootPath — default root repo
 */
module.exports = async function officeHeartbeat(
  task,
  phase,
  extra = {},
  rootPath,
) {
  try {
    const root = rootPath || path.join(__dirname, "..", "..", "..");
    const dir = path.join(root, "logs", "office");
    await fs.ensureDir(dir);
    await fs.writeJson(
      path.join(dir, `${task}_status.json`),
      { task, phase, pid: process.pid, at: new Date().toISOString(), ...extra },
      { spaces: 2 },
    );
  } catch (_) {
    /* telemetry saja — abaikan error */
  }
};
