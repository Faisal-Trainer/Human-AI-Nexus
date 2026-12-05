const crypto = require("crypto");
const fs = require("fs-extra");
const os = require("os");
const path = require("path");
const readline = require("readline");

const DEFAULT_IGNORE_DIRS = new Set(["node_modules", "vendor", ".git"]);

/**
 * Recursively snapshot all files in `rootDir` with SHA-256 content hashes.
 * Used to prove that read-only audit paths never mutate the target project.
 *
 * @param {string} rootDir
 * @param {object} [options]
 * @param {string[]} [options.ignoreDirs]
 * @returns {Promise<{rootDir: string, fileCount: number, files: Map<string, string>, rootHash: string}>}
 */
async function snapshotInventory(rootDir, options = {}) {
  const ignoreDirs = new Set(options.ignoreDirs || DEFAULT_IGNORE_DIRS);
  const files = new Map();

  if (!(await fs.pathExists(rootDir))) {
    return {
      rootDir,
      fileCount: 0,
      files,
      rootHash: crypto.createHash("sha256").update("").digest("hex"),
    };
  }

  async function walk(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (ignoreDirs.has(entry.name)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
        const buf = await fs.readFile(fullPath);
        const hash = crypto.createHash("sha256").update(buf).digest("hex");
        files.set(relPath, hash);
      }
    }
  }

  await walk(rootDir);

  const sortedEntries = [...files.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  const rootHasher = crypto.createHash("sha256");
  for (const [relPath, hash] of sortedEntries) {
    rootHasher.update(`${relPath}:${hash}\n`);
  }

  return {
    rootDir,
    fileCount: files.size,
    files,
    rootHash: rootHasher.digest("hex"),
  };
}

/**
 * Compare two inventory snapshots to verify zero filesystem mutation.
 *
 * @param {{files: Map<string, string>, rootHash: string}} beforeSnap
 * @param {{files: Map<string, string>, rootHash: string}} afterSnap
 * @returns {{intact: boolean, added: string[], modified: string[], removed: string[]}}
 */
function diffInventories(beforeSnap, afterSnap) {
  const added = [];
  const modified = [];
  const removed = [];

  for (const [relPath, beforeHash] of beforeSnap.files.entries()) {
    if (!afterSnap.files.has(relPath)) {
      removed.push(relPath);
    } else if (afterSnap.files.get(relPath) !== beforeHash) {
      modified.push(relPath);
    }
  }

  for (const relPath of afterSnap.files.keys()) {
    if (!beforeSnap.files.has(relPath)) {
      added.push(relPath);
    }
  }

  const intact =
    added.length === 0 &&
    modified.length === 0 &&
    removed.length === 0 &&
    beforeSnap.rootHash === afterSnap.rootHash;

  return { intact, added, modified, removed };
}

/**
 * Check whether `candidate` is the same as or nested inside `parentDir`.
 */
function isPathInside(candidate, parentDir) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Resolve an explicit, isolated output directory outside `targetPath`.
 *
 * @param {object} params
 * @param {string} params.targetPath
 * @param {string} [params.projectName]
 * @param {string} [params.outputDir]
 * @param {boolean} [params.isolated]
 * @param {boolean} [params.readOnly]
 * @returns {string|null}
 */
function resolveIsolatedOutputDir({
  targetPath,
  projectName,
  outputDir,
  isolated = false,
  readOnly = false,
}) {
  const safeName = (
    projectName ||
    path.basename(String(targetPath || "project").replace(/[\\/]+$/, "")) ||
    "project"
  ).replace(/[^a-zA-Z0-9._-]/g, "_");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  if (outputDir) {
    const resolved = path.resolve(outputDir);
    if (readOnly && targetPath && isPathInside(resolved, targetPath)) {
      throw new Error(
        `Read-only outputDir (${resolved}) must not be inside targetPath (${targetPath}).`,
      );
    }
    return resolved;
  }

  if (readOnly) {
    return path.join(os.tmpdir(), "nexus-audit-readonly", `${safeName}-${stamp}`);
  }

  if (isolated) {
    return path.join(os.tmpdir(), "nexus-sandbox-runs", `${safeName}-${stamp}`);
  }

  return null;
}

/**
 * Build a preview of paths that write-mode sandbox setup will create, modify, or delete.
 *
 * @param {object} params
 * @param {string} params.targetPath
 * @param {boolean} params.targetExists
 * @returns {Promise<{targetPath: string, targetExists: boolean, create: string[], modify: string[], delete: string[]}>}
 */
async function planWriteOperations({ targetPath, targetExists }) {
  const create = [];
  const modify = [];
  const del = [];

  if (targetExists) {
    del.push(targetPath);
    const blueprintPath = path.join(targetPath, "NEXUS_BLUEPRINT.json");
    if (await fs.pathExists(blueprintPath)) {
      del.push(blueprintPath);
    }
    const dbPath = path.join(targetPath, "database", "database.sqlite");
    if (await fs.pathExists(dbPath)) {
      del.push(dbPath);
    }
  } else {
    create.push(targetPath);
  }

  create.push(
    path.join(targetPath, "README.md"),
    path.join(targetPath, "database", "database.sqlite"),
    path.join(targetPath, "routes", "api.php"),
    path.join(targetPath, "nexus"),
  );

  modify.push(
    path.join(targetPath, ".env"),
    path.join(targetPath, "bootstrap", "app.php"),
  );

  return {
    targetPath,
    targetExists,
    create,
    modify,
    delete: del,
  };
}

/**
 * Format a write plan for terminal display.
 */
function formatWritePlan(plan) {
  const lines = [
    `\n📋 Rencana Operasi Penulisan Sandbox (${plan.targetPath}):`,
  ];
  if (plan.delete.length > 0) {
    lines.push("   🗑️  AKAN DIHAPUS / DITIMPA:");
    for (const p of plan.delete) lines.push(`      - ${p}`);
  }
  if (plan.modify.length > 0) {
    lines.push("   ✏️  AKAN DIUBAH:");
    for (const p of plan.modify) lines.push(`      ~ ${p}`);
  }
  if (plan.create.length > 0) {
    lines.push("   📄 AKAN DIBUAT:");
    for (const p of plan.create) lines.push(`      + ${p}`);
  }
  return lines.join("\n");
}

/**
 * Print the write plan and require confirmation before mutating targetPath.
 *
 * @param {object} plan
 * @param {object} [options]
 * @param {boolean} [options.autoConfirm]
 * @param {Function} [options.confirmWrite]
 * @param {Function} [options.logger]
 * @returns {Promise<{confirmed: boolean, reason: string}>}
 */
async function confirmWritePlan(plan, options = {}) {
  const log = options.logger || console.log;
  log(formatWritePlan(plan));

  if (typeof options.confirmWrite === "function") {
    const ok = await options.confirmWrite(plan);
    return {
      confirmed: Boolean(ok),
      reason: ok ? "callback-confirmed" : "callback-declined",
    };
  }

  if (options.autoConfirm) {
    log("   ✅ Auto-confirmed (--yes / autoConfirm).");
    return { confirmed: true, reason: "auto-confirmed" };
  }

  if (process.stdin && process.stdin.isTTY) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await new Promise((resolve) => {
      rl.question("   ❓ Lanjutkan operasi penulisan di atas? [y/N]: ", resolve);
    });
    rl.close();
    const ok = /^y(es)?$/i.test(String(answer || "").trim());
    return {
      confirmed: ok,
      reason: ok ? "interactive-confirmed" : "interactive-declined",
    };
  }

  log(
    "   ⛔ Mode non-interaktif tanpa --yes: penulisan dibatalkan demi keamanan. Gunakan --yes untuk menyetujui atau --read-only untuk audit aman.",
  );
  return { confirmed: false, reason: "non-interactive-no-confirm" };
}

module.exports = {
  snapshotInventory,
  diffInventories,
  isPathInside,
  resolveIsolatedOutputDir,
  planWriteOperations,
  formatWritePlan,
  confirmWritePlan,
};
