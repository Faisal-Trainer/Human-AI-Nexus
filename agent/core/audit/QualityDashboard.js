const fs = require("fs-extra");
const path = require("path");
const {
  normalizeFinding,
  loadPreviousAuditReports,
} = require("./AuditFindingTracker");

/**
 * Resolve possible audit report directories for a project.
 */
function candidateAuditDirs(projectPath) {
  return [
    path.join(projectPath, "nexus", "docs", "memory", "raw", "audits"),
    path.join(projectPath, "nexus", "memory", "raw", "audits"),
    path.join(projectPath, "memory", "raw", "audits"),
  ];
}

/**
 * Aggregate per-project quality metrics:
 * - Audit status & trend (deterministic vs LLM advisory separated)
 * - Most frequently active/fired/failed guards + execution timings
 * - Latest test status (best-effort)
 */
async function collectQualityDashboard({
  rootPath,
  projectPath = rootPath,
  telemetryDir = path.join(rootPath, "logs", "guard-telemetry"),
} = {}) {
  // 1. Audit status & trend
  let reports = [];
  for (const dir of candidateAuditDirs(projectPath)) {
    const loaded = await loadPreviousAuditReports(dir);
    if (loaded.length > 0) {
      reports = loaded;
      break;
    }
  }

  const trend = reports.map((r) => {
    const findings = (r.findings || []).map((f) => normalizeFinding(f));
    const deterministic = findings.filter((f) => !f.advisory).length;
    const advisory = findings.filter((f) => f.advisory).length;
    return {
      id: r.id,
      timestamp: r.timestamp,
      deterministic,
      advisory,
      resolved: Array.isArray(r.resolvedFindings) ? r.resolvedFindings.length : 0,
      tracking: (r.metadata && r.metadata.tracking) || null,
    };
  });

  const latestReport = reports.length ? reports[reports.length - 1] : null;
  const latestFindings = latestReport
    ? (latestReport.findings || []).map((f) => normalizeFinding(f))
    : [];

  const auditSummary = {
    totalAudits: reports.length,
    latestAuditId: latestReport ? latestReport.id : null,
    latestTimestamp: latestReport ? latestReport.timestamp : null,
    reproducibility:
      (latestReport &&
        latestReport.metadata &&
        latestReport.metadata.reproducibility) ||
      null,
    deterministicFindings: latestFindings.filter((f) => !f.advisory),
    advisoryFindings: latestFindings.filter((f) => f.advisory),
    counts: {
      deterministic: latestFindings.filter((f) => !f.advisory).length,
      advisory: latestFindings.filter((f) => f.advisory).length,
      resolved:
        latestReport && Array.isArray(latestReport.resolvedFindings)
          ? latestReport.resolvedFindings.length
          : 0,
    },
    trend,
  };

  // 2. Guard telemetry summary
  const guardStats = {
    manifestVersion: null,
    harnessDigest: null,
    totalRuns: 0,
    topGuards: [],
  };
  if (await fs.pathExists(telemetryDir)) {
    const files = (await fs.readdir(telemetryDir))
      .filter((f) => f.startsWith("guard-telemetry-") && f.endsWith(".json"))
      .sort();
    if (files.length > 0) {
      try {
        const latestTel = await fs.readJson(
          path.join(telemetryDir, files[files.length - 1]),
        );
        guardStats.manifestVersion = latestTel.manifestVersion || null;
        guardStats.harnessDigest = latestTel.harnessDigest || null;
        guardStats.totalRuns = Array.isArray(latestTel.runs)
          ? latestTel.runs.length
          : 0;
        const totals = latestTel.totals || {};
        guardStats.topGuards = Object.entries(totals)
          .map(([key, v]) => ({
            guard: key,
            runs: v.runs || 0,
            executed: v.executed || 0,
            fired: v.fired || 0,
            skipped: v.skipped || 0,
            failed: v.failed || 0,
            totalDurationMs: v.totalDurationMs || 0,
          }))
          .sort((a, b) => b.fired - a.fired || b.runs - a.runs)
          .slice(0, 15);
      } catch (_) {
        /* ignore corrupt telemetry */
      }
    }
  }

  // 3. Test results (best-effort)
  const testStatus = { available: false, passed: null, details: null };
  const phpunitCache = path.join(projectPath, ".phpunit.result.cache");
  if (await fs.pathExists(phpunitCache)) {
    try {
      const cache = await fs.readJson(phpunitCache);
      const def = cache && cache.defects ? Object.keys(cache.defects) : [];
      testStatus.available = true;
      testStatus.passed = def.length === 0;
      testStatus.details = { defectCount: def.length };
    } catch (_) {}
  }

  return {
    project: path.basename(String(projectPath).replace(/[\\/]+$/, "")),
    projectPath,
    audit: auditSummary,
    guards: guardStats,
    tests: testStatus,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  collectQualityDashboard,
};
