const fs = require("fs-extra");
const path = require("path");
const { ImplementationPlan } = require("../Contract");
const BasePhase = require("./BasePhase");
const NexusError = require("../NexusError");

// ── Gerbang sinyal perencanaan (default ON; escape hatch NEXUS_PLAN_SIGNAL=0) ──
// Temuan ber-status (INFO/SUCCESS) yang TAK punya konten actionable (tanpa
// recommendation/rationale/action) hanyalah baris status — bukan pekerjaan bagi
// Coder. Saat flag ON, baris ini tidak dijadikan task (mematikan noise "1 task
// ringkasan coverage"). Saat =0, perilaku lama byte-identik (hanya "Audit
// completed" yang disaring). INFO ACTIONABLE (mis. "regen blueprint" yang punya
// rationale+recommendation) TETAP jadi task — filter dibidik ke konten, bukan label.
function planSignalEnabled() {
  return process.env.NEXUS_PLAN_SIGNAL !== "0";
}

function isStatusOnlyFinding(f) {
  if (!f) return false;
  const sev = String(f.severity || "").toUpperCase();
  if (sev !== "INFO" && sev !== "SUCCESS") return false;
  const rec = f.recommendation && String(f.recommendation).trim();
  const rat = f.rationale && String(f.rationale).trim();
  const act = f.action && typeof f.action === "object";
  return !(rec || rat || act);
}

class PlanningPhase extends BasePhase {
  async run(auditReport) {
    const report = auditReport || this.engine.currentAudit;
    if (!report) {
      throw new NexusError(
        "PLANNING",
        "Pipeline Violation: Planning requires a valid Audit Report.",
      );
    }

    this.log(`📅 Phase 2: Planning based on ${report.id}...`, "info");

    const planID = `PLAN-${Date.now()}`;

    // DEDUP: temuan identik (severity + message sama) dikonsolidasikan menjadi SATU task.
    // Contoh: 26 finding "File has over 50 lines but no documentation" dari file berbeda
    // dulu menjadi 26 task duplikat → 26x lookup knowledge yang sama. Daftar file
    // tetap dipertahankan di rationale agar informasi tidak hilang.
    const uniqueFindings = [];
    const findingsByKey = new Map();
    const signalOn = planSignalEnabled();
    let statusDropped = 0;
    for (const f of report.findings) {
      if (f.severity === "INFO" && f.message.includes("Audit completed"))
        continue;
      // 🧹 Gerbang sinyal: baris status murni (INFO/SUCCESS tanpa isi actionable)
      // tidak menjadi task. Digerbang flag; =0 => lewati (perilaku lama persis).
      if (signalOn && isStatusOnlyFinding(f)) {
        statusDropped++;
        continue;
      }
      const key = `${f.severity}|${f.message}`;
      const existing = findingsByKey.get(key);
      if (existing) {
        if (f.file) existing._files.push(f.file);
        continue;
      }
      const clone = { ...f, _files: f.file ? [f.file] : [] };
      findingsByKey.set(key, clone);
      uniqueFindings.push(clone);
    }
    if (report.findings.length > uniqueFindings.length) {
      this.log(
        `   🧮 Deduplicated ${report.findings.length} findings → ${uniqueFindings.length} unique tasks`,
        "info",
      );
    }
    if (statusDropped) {
      this.log(
        `   🧹 Menyaring ${statusDropped} temuan status-only (INFO/SUCCESS tanpa isi actionable) — tidak dijadikan task`,
        "info",
      );
    }

    const tasks = uniqueFindings.map((f, i) => {
      let rationale = f.rationale || "Tidak ada keterangan tambahan.";
      if (f._files.length > 1) {
        const preview = f._files.slice(0, 5).join(", ");
        const more = f._files.length > 5 ? ", …" : "";
        rationale = `Berlaku untuk ${f._files.length} file: ${preview}${more}. ${rationale}`;
      }
      const task = {
        id: i + 1,
        description: `${f.severity}: ${f.message}`,
        status: "pending",
        rationale,
        recommendation:
          f.recommendation || "Gunakan praktik terbaik standar industri.",
      };

      // AUTO-ACTION GENERATION
      if (f.message.includes(".env detected")) {
        task.action = {
          type: "FILE_APPEND",
          target: ".gitignore",
          content: ".env",
        };
        task.description += " (Auto-fix enabled)";
      }

      return task;
    });

    // 🌐 GRAPHRAG ENRICHMENT: Ground planning recommendations with Obsidian knowledge
    for (const task of tasks) {
      try {
        if (this.engine.searchKnowledgeGraph) {
          const query = task.description
            .replace(/^(CRITICAL|WARNING|ERROR|INFO):\s*/i, "")
            .slice(0, 80);
          const graphMatch = await this.engine.searchKnowledgeGraph(query, {
            topK: 1,
            maxHops: 1,
            maxNeighborsPerSeed: 2,
            maxTotalChars: 800,
          });
          if (graphMatch && graphMatch.seeds && graphMatch.seeds.length > 0) {
            const seed = graphMatch.seeds[0];
            const relNote = graphMatch.connectedNotes?.[0]?.node?.title;
            const relText = relNote ? ` ➔ linked to [[${relNote}]]` : "";
            task.recommendation += ` [Vault: [[${seed.title}]]${relText}]`;
          }
        }
      } catch (_) {}
    }

    const plan = new ImplementationPlan(planID, report.id, tasks);
    this.engine.currentPlan = plan;

    await fs.ensureDir(this.engine.planningPath);
    await fs.writeJson(
      path.join(this.engine.planningPath, `plan_${planID}.json`),
      plan.toJSON(),
      { spaces: 2 },
    );

    const mdPlan = `
# 🛠 Implementation Plan: ${planID}
**Ref Audit**: [${report.id}](../audit/audit_SUMMARY_${report.id}.md)
**Status**: Ready for Execution

---

## 📋 Task List & Learning Insights
${tasks
  .map(
    (t) => `
### [ ] Task ${t.id}: ${t.description}
- **🧐 Why?**: ${t.rationale}
- **💡 Action**: ${t.recommendation}
`,
  )
  .join("\n")}

---
*Generated by Nexus Orchestrator*
        `;
    await fs.writeFile(
      path.join(this.engine.planningPath, `plan_${planID}.md`),
      mdPlan,
    );

    this.log(`✅ Plan Created: ${planID}`, "success");
    return plan;
  }
}

// diekspos untuk TDD: predikat gerbang sinyal harus teruji terpisah dari alur run.
PlanningPhase.planSignalEnabled = planSignalEnabled;
PlanningPhase.isStatusOnlyFinding = isStatusOnlyFinding;

module.exports = PlanningPhase;
