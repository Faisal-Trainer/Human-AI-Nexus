const crypto = require("crypto");
const fs = require("fs-extra");
const path = require("path");
const { execSync } = require("child_process");

const VALID_SOURCES = new Set(["regex", "llm", "guard"]);

function normalizeSource(rawSource, message = "") {
  const s = String(rawSource || "").trim().toLowerCase();
  if (VALID_SOURCES.has(s)) return s;
  if (/-llm\]/i.test(message)) return "llm";
  if (/^\[(SchemaValidator|QueryOptimizer|A11yScanner)\]/i.test(message)) {
    return "guard";
  }
  return "regex";
}

function normalizeFileAndLine(rawFile, rawLine) {
  let file = String(rawFile || "project").trim().replace(/\\/g, "/");
  let line = Number.isInteger(rawLine) && rawLine > 0 ? rawLine : null;

  const lineMatch = file.match(/^(.*?):(\d+)$/);
  if (lineMatch && !line) {
    file = lineMatch[1] || "project";
    line = parseInt(lineMatch[2], 10);
  }
  return { file, line };
}

/**
 * Compute deterministic fingerprint ID so the same issue across audits
 * keeps the same ID.
 */
function computeFindingId({ source, kind, file, line, message }) {
  const cleanMsg = String(message || "")
    .replace(/^\[[^\]]+\]\s*/, "")
    .trim()
    .toLowerCase();
  const key = [
    source || "regex",
    String(kind || "").toLowerCase(),
    String(file || "project").replace(/\\/g, "/"),
    line ? String(line) : "",
    cleanMsg,
  ].join("|");
  const hash = crypto.createHash("sha256").update(key).digest("hex").slice(0, 8);
  return `FND-${hash.toUpperCase()}`;
}

/**
 * Normalize a raw finding into the unified audit finding schema:
 * ID · severity · file/baris · bukti · alasan · rekomendasi · sumber · status
 */
function normalizeFinding(raw = {}, defaults = {}) {
  const source = normalizeSource(
    raw.source || defaults.source,
    raw.message || "",
  );
  const { file, line } = normalizeFileAndLine(raw.file, raw.line);
  const location = line ? `${file}:${line}` : file;
  const severity = String(raw.severity || "INFO").toUpperCase();
  const kind = raw.kind ? String(raw.kind).toLowerCase() : null;
  const message = String(raw.message || "").trim();
  const evidence = String(raw.evidence || message || "N/A").trim();
  const rationale = String(raw.rationale || raw.reason || "N/A").trim();
  const recommendation = String(
    raw.recommendation || raw.suggestion || "N/A",
  ).trim();
  const id =
    raw.id || computeFindingId({ source, kind, file, line, message });

  return {
    ...raw,
    id,
    severity,
    file,
    line,
    location,
    evidence,
    rationale,
    recommendation,
    source,
    advisory: source === "llm" || Boolean(raw.advisory),
    status: raw.status || "new",
  };
}

/**
 * Format a standardized finding into a single-line human-readable summary:
 * ID · severity · file/baris · bukti · alasan · rekomendasi · sumber · status
 */
function formatFindingStandard(finding) {
  const f = normalizeFinding(finding);
  const srcLabel = f.advisory ? `${f.source} (advisory)` : f.source;
  return [
    f.id,
    f.severity,
    f.location,
    f.evidence,
    f.rationale,
    f.recommendation,
    srcLabel,
    f.status,
  ].join(" · ");
}

/**
 * Reconcile current findings against chronological previous audit reports
 * to assign lifecycle status: `new`, `recurring`, `reopened`, or `resolved`.
 *
 * @param {Array<{findings?: Array, resolvedFindings?: Array}>} previousReports
 * @param {Array<object>} currentRawFindings
 */
function reconcileAuditHistory(previousReports = [], currentRawFindings = []) {
  const everSeen = new Set();
  const lastOpenMap = new Map();
  const lastResolvedSet = new Set();

  for (const rep of previousReports) {
    if (!rep || typeof rep !== "object") continue;
    const list = Array.isArray(rep.findings) ? rep.findings : [];
    for (const item of list) {
      const nf = normalizeFinding(item);
      everSeen.add(nf.id);
    }
  }

  const prev =
    previousReports.length > 0
      ? previousReports[previousReports.length - 1]
      : null;
  if (prev && Array.isArray(prev.findings)) {
    for (const item of prev.findings) {
      const nf = normalizeFinding(item);
      if (nf.status !== "resolved") {
        lastOpenMap.set(nf.id, nf);
      } else {
        lastResolvedSet.add(nf.id);
      }
    }
  }
  if (prev && Array.isArray(prev.resolvedFindings)) {
    for (const item of prev.resolvedFindings) {
      const nf = normalizeFinding(item);
      lastResolvedSet.add(nf.id);
    }
  }

  const currentIds = new Set();
  const findings = [];
  const counts = {
    new: 0,
    recurring: 0,
    reopened: 0,
    resolved: 0,
    deterministic: 0,
    advisory: 0,
  };

  for (const raw of currentRawFindings) {
    const nf = normalizeFinding(raw);
    currentIds.add(nf.id);

    if (lastOpenMap.has(nf.id)) {
      nf.status = "recurring";
      counts.recurring++;
    } else if (lastResolvedSet.has(nf.id) || everSeen.has(nf.id)) {
      nf.status = "reopened";
      counts.reopened++;
    } else {
      nf.status = "new";
      counts.new++;
    }

    if (nf.advisory) counts.advisory++;
    else counts.deterministic++;

    findings.push(nf);
  }

  const resolvedFindings = [];
  for (const [id, prevFinding] of lastOpenMap.entries()) {
    if (!currentIds.has(id)) {
      resolvedFindings.push({
        ...prevFinding,
        status: "resolved",
      });
      counts.resolved++;
    }
  }

  return { findings, resolvedFindings, counts };
}

/**
 * Load chronological previous `audit_SUMMARY_*.json` reports from `auditDir`.
 */
async function loadPreviousAuditReports(auditDir) {
  if (!(await fs.pathExists(auditDir))) return [];
  const files = (await fs.readdir(auditDir))
    .filter((f) => f.startsWith("audit_SUMMARY_") && f.endsWith(".json"))
    .sort();
  const reports = [];
  for (const file of files) {
    try {
      const doc = await fs.readJson(path.join(auditDir, file));
      if (doc && Array.isArray(doc.findings)) {
        reports.push(doc);
      }
    } catch (_) {
      /* skip corrupt summary */
    }
  }
  return reports;
}

function sha256File(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return crypto
      .createHash("sha256")
      .update(fs.readFileSync(filePath))
      .digest("hex")
      .slice(0, 12);
  } catch {
    return null;
  }
}

/**
 * Build reproducibility metadata so an audit can be re-run with recorded
 * code version, manifest hashes, config, and command.
 */
function buildReproducibilityMetadata({
  targetPath,
  mode = "learning",
  readOnly = false,
  outputDir = null,
  repoRoot = path.resolve(__dirname, "..", "..", ".."),
} = {}) {
  let nexusVersion = "unknown";
  try {
    nexusVersion =
      fs.readJsonSync(path.join(repoRoot, "package.json")).version || "unknown";
  } catch (_) {}

  let gitCommit = null;
  try {
    gitCommit = execSync("git rev-parse --short HEAD", {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    })
      .toString()
      .trim();
  } catch (_) {}

  const scannerManifestHash = sha256File(
    path.join(repoRoot, "agent", "tools", "scanners", "manifest.json"),
  );
  const guardManifestHash = sha256File(
    path.join(repoRoot, "agent", "core", "guards", "guard-manifest.json"),
  );

  const cmdParts = [
    "bun",
    "agent/main.js",
    "audit",
    "--target",
    `"${targetPath}"`,
    "--mode",
    mode,
  ];
  if (readOnly) cmdParts.push("--read-only");
  if (outputDir) cmdParts.push("--output-dir", `"${outputDir}"`);

  return {
    nexusVersion,
    nodeVersion: process.version,
    gitCommit,
    scannerManifestHash,
    guardManifestHash,
    configSnapshot: {
      mode,
      readOnly: Boolean(readOnly),
      scannerLlmEnabled: process.env.NEXUS_SCANNER_LLM === "1",
      excludeSpecialists: process.env.NEXUS_EXCLUDE_SPECIALISTS || "",
    },
    reproduceCommand: cmdParts.join(" "),
  };
}

module.exports = {
  computeFindingId,
  normalizeFinding,
  formatFindingStandard,
  reconcileAuditHistory,
  loadPreviousAuditReports,
  buildReproducibilityMetadata,
};
