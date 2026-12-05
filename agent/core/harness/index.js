/**
 * 🔁 HarnessLoop — orkestrator loop Propose-Probe-Compose (adaptasi Harness²).
 *
 * Sengaja BERJALAN DI LUAR jalur pipeline: dipanggil lewat `nexus harness ...`
 * sebagai analitik offline terhadap telemetry yang sudah ada. Tidak mengubah
 * perilaku build apa pun, tidak menulis ke sandbox, dan tidak menyentuh LLM
 * kecuali langkah Propose dengan opt-in eksplisit (NEXUS_HARNESS_LLM=1).
 *
 * Peta konsep ke Harness²:
 *   task-level recursion  -> probe() + propose() atas cluster kontrast
 *   harnessing-level      -> proposals.jsonl + adoption state lesson (candidate
 *   recursion                -> verified) lewat ExperienceRecorder yang sudah ada
 *   adopted harness       -> HarnessManifest.digest
 */

const fs = require("fs");
const path = require("path");

const EvidenceStore = require("./EvidenceStore");
const { readJsonlTolerant } = EvidenceStore;
const HarnessManifest = require("./HarnessManifest");
const { probe, summarize } = require("./CounterfactualProbe");
const registry = require("../guards/registry");

// Propose (LLM) dan Compose (adopsi) di-require saat dipakai saja: `harness
// status`/`probe` tidak boleh menarik LocalIntelligence atau ExperienceRecorder.
function loadProposer() {
  return require("./GuardProposer");
}
function loadComposer() {
  return require("./HarnessComposer");
}

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const TELEMETRY_REL = path.join("logs", "guard-telemetry");
const PROPOSALS_FILE = "proposals.jsonl";

// Guard object di-load dari file domain; hanya entri manifest kind='guard'
// yang punya objek {id, run} (kind='function' diterapkan langsung fase).
function loadGuardObject(entry) {
  if (!entry || entry.kind === "function") return null;
  try {
    const mod = require(path.join(__dirname, "..", "guards", entry.file));
    for (const v of Object.values(mod || {})) {
      if (
        v &&
        typeof v === "object" &&
        v.id === entry.id &&
        typeof v.run === "function"
      ) {
        return v;
      }
    }
  } catch {
    /* modul guard tak terbaca -> diperlakukan sebagai tidak ada */
  }
  return null;
}

class HarnessLoop {
  constructor(opts = {}) {
    this.rootPath = opts.rootPath || REPO_ROOT;
    this.telemetryDir =
      opts.telemetryDir || path.join(this.rootPath, TELEMETRY_REL);
    this.evidence = new EvidenceStore({
      rootPath: this.rootPath,
      telemetryDir: this.telemetryDir,
    });
    this.log = opts.log || ((msg) => console.log(msg));
    this._guardCache = null;
  }

  proposalsFile() {
    return path.join(this.telemetryDir, PROPOSALS_FILE);
  }

  /** Guard enabled yang punya objek run — bahan uji redundancy Probe. */
  enabledGuards() {
    if (this._guardCache) return this._guardCache;
    const out = [];
    for (const entry of registry.list()) {
      if (!registry.isEnabled(entry.id)) continue;
      const g = loadGuardObject(entry);
      if (g) out.push(g);
    }
    this._guardCache = out;
    return out;
  }

  /** Snapshot ringkas keadaan harness + evidence — bahan `harness status`. */
  status(filter = {}) {
    const st = HarnessManifest.state({ rootPath: this.rootPath });
    const clusters = this.evidence.corpus(filter);
    const contrasts = clusters.reduce((n, c) => n + c.hits, 0);
    const perGuard = {};
    for (const c of clusters) {
      perGuard[c.guard] = (perGuard[c.guard] || 0) + c.hits;
    }
    return {
      harnessDigest: st.digest8,
      harnessVersion: st.version,
      guardCount: st.guards.length,
      enabledCount: st.guards.filter((g) => g.enabled).length,
      disabledCount: st.guards.filter((g) => !g.enabled).length,
      uniqueDefects: clusters.length,
      contrastRecords: contrasts,
      defectsPerGuard: Object.entries(perGuard)
        .sort((a, b) => b[1] - a[1])
        .map(([guard, hits]) => ({ guard, hits })),
      topFiring: this.evidence.topFiring(8),
      proposals: this.readProposals().length,
    };
  }

  /** Baris proposals.jsonl (bahan Phase 2/3) — fail-soft, toleran BOM. */
  readProposals() {
    return readJsonlTolerant(this.proposalsFile());
  }

  /** Append satu record loop (Propose/Probe/Compose/Adopt) ke proposals.jsonl. */
  appendProposal(record) {
    try {
      fs.mkdirSync(this.telemetryDir, { recursive: true });
      fs.appendFileSync(this.proposalsFile(), JSON.stringify(record) + "\n");
      return true;
    } catch {
      return false; // loop tetap jalan; catatanProposal bersifat best-effort
    }
  }

  /**
   * PROPOSE: model lokal mengusulkan descriptor atas cluster kontrast terbanyak.
   * Tanpa `NEXUS_HARNESS_LLM=1` fungsi ini jatuh ke rencana deterministik
   * (nol panggilan model) supaya tetap bisa dites offline.
   * @param {{k?:number, filter?:object, llm?:object}} [opts]
   */
  async propose(opts = {}) {
    const GuardProposer = loadProposer();
    const gated = GuardProposer.isEnabled();
    const proposer = new GuardProposer({
      evidence: this.evidence,
      llm: gated ? opts.llm || require("../LocalIntelligence") : null,
      rootPath: this.rootPath,
      log: this.log,
      onProposal: (rec) =>
        this.appendProposal({
          ...rec,
          harnessDigest: HarnessManifest.digest8(),
        }),
    });
    if (!gated) {
      return {
        gated: false,
        plan: proposer.plan({ k: opts.k, filter: opts.filter }),
      };
    }
    const records = await proposer.run({
      k: opts.k,
      filter: opts.filter,
      existingGuards: this.enabledGuards(),
    });
    return { gated: true, records };
  }

  /** COMPOSE: proposal + stub staging + lesson `candidate` (tanpa sentuh manifest). */
  compose(opts = {}) {
    const HarnessComposer = loadComposer();
    const composer = new HarnessComposer({
      rootPath: this.rootPath,
      telemetryDir: this.telemetryDir,
      harnessDigest: HarnessManifest.digest8(),
      log: this.log,
      readProposals: () => this.readProposals(),
    });
    return composer.compose(opts);
  }

  /** ADOPSI: default dry-run (checklist); `apply:true` menulis guard+manifest+test. */
  adopt(id, opts = {}) {
    const HarnessComposer = loadComposer();
    const composer = new HarnessComposer({
      rootPath: this.rootPath,
      telemetryDir: this.telemetryDir,
      harnessDigest: HarnessManifest.digest8(),
      log: this.log,
      readProposals: () => this.readProposals(),
    });
    const res = composer.adopt(id, opts);
    this.appendProposal({
      ts: new Date().toISOString(),
      kind: "adopt",
      candidateId: id,
      applied: !!res.applied,
      ok: !!res.ok,
      blockers: res.blockers || [],
      harnessDigest: HarnessManifest.digest8(),
    });
    return { ...res, composer };
  }

  /**
   * PROBE sebuah descriptor terhadap korpus nyata. Return scorecard.
   * Yang dipakai `contrasts()` (bukan `corpus()`): yang dibutuhkan Probe adalah
   * artefak before/after per kontras, sedangkan cluster hanya ringkasan fingerprint.
   * @param {object} descriptor { id, detect_regex, positive_samples, negative_samples }
   * @param {object} [filter] teruskan ke EvidenceStore.contrasts
   */
  probeDescriptor(descriptor, filter = {}) {
    const records = this.evidence.contrasts(filter);
    const scorecard = probe(descriptor, records, this.enabledGuards());
    return { scorecard, corpusSize: records.length };
  }

  /** Muat descriptor dari file JSON (untuk `harness probe <file>`). */
  readDescriptor(file) {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!doc || typeof doc.detect_regex !== "string") {
      throw new Error(
        "descriptor butuh field `detect_regex` (string). Lihat `harness probe --example`.",
      );
    }
    return doc;
  }

  /** Template descriptor — supaya CLI bisa dipakai tanpa menghafal skema. */
  static exampleDescriptor() {
    return {
      id: "contoh-guard-baru",
      domain: "livewire",
      file: "livewire.js",
      pipeline: "RECONCILE_LIVEWIRE",
      description: "Tangkap directive Blade di dalam komentar HTML.",
      detect_regex: "<!--[^>]*@[a-z]+",
      detect_flags: "m",
      positive_samples: ["<!-- @vite(['resources/css/app.css']) -->"],
      negative_samples: ["<!-- blok biasa tanpa directive -->"],
    };
  }

  /** Cetak ringkasan scorecard satu baris. */
  printScorecard(scorecard) {
    this.log(summarize(scorecard));
    if (scorecard.reasons && scorecard.reasons.length) {
      for (const r of scorecard.reasons) this.log(`   • ${r}`);
    }
  }
}

module.exports = HarnessLoop;
module.exports.HarnessLoop = HarnessLoop;
module.exports.TELEMETRY_REL = TELEMETRY_REL;
module.exports.PROPOSALS_FILE = PROPOSALS_FILE;
module.exports.loadGuardObject = loadGuardObject;
