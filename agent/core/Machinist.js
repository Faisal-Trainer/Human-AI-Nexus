const fs = require("fs-extra");
const path = require("path");

// ⛔ PAGAR 3 — PATH WHITELIST: Hanya folder ini yang boleh di-write Machinist
const FORGE_ALLOWED_PATHS = [
  "agent/tools/scanners/", // ✅ Scanner plugins — aman
];

// ⛔ BLACKLIST ABSOLUT: Tidak pernah boleh disentuh Machinist
const FORGE_FORBIDDEN_PATHS = [
  "agent/core/", // ❌ Core engine
  "agent/main.js", // ❌ Entry point
  "cli.js", // ❌ CLI
  "agent/prompts/", // ❌ Agent prompts (bisa manipulasi behavior)
  "memory/distilled/", // ❌ Knowledge HUB (hanya lewat Distiller)
];

// ⛔ Modul core yang TIDAK boleh di-import oleh scanner yang di-forge
const FORBIDDEN_CORE_IMPORTS = [
  "NexusEngine",
  "MemoryPipeline",
  "Orchestrator",
  "EvolutionPiper",
  "Distiller",
  "Machinist",
  "RedisMemory",
  "LocalIntelligence",
];

// ✅ F2 — kata yang terlalu umum untuk dijadikan checkpoint kepatuhan.
// Scanner hasil tempaan tidak boleh bergantung pada kata-kata ini.
const CHECKPOINT_STOPWORDS = new Set([
  "verify",
  "validate",
  "ensure",
  "check",
  "with",
  "within",
  "without",
  "from",
  "into",
  "onto",
  "over",
  "under",
  "above",
  "below",
  "should",
  "must",
  "need",
  "needs",
  "when",
  "while",
  "where",
  "which",
  "then",
  "than",
  "this",
  "that",
  "these",
  "those",
  "them",
  "they",
  "there",
  "here",
  "every",
  "each",
  "all",
  "any",
  "some",
  "more",
  "most",
  "less",
  "other",
  "another",
  "before",
  "after",
  "general",
  "generally",
  "adherence",
  "standard",
  "standards",
  "knowledge",
  "source",
  "sources",
  "wisdom",
  "proper",
  "properly",
  "correct",
  "correctly",
  "incorrect",
  "wrong",
  "bad",
  "good",
  "well",
  "make",
  "makes",
  "making",
  "made",
  "create",
  "creates",
  "created",
  "creating",
  "apply",
  "applies",
  "applied",
  "based",
  "given",
  "also",
  "maybe",
  "will",
  "would",
  "could",
  "appropriate",
  "appropriately",
  "case",
  "cases",
  "lack",
  "found",
  "implement",
  "implementation",
  "implemented",
  "implementing",
  "code",
  "codes",
  "file",
  "files",
  "system",
  "systems",
  "data",
  "input",
  "output",
  "user",
  "users",
  "app",
  "apps",
  "application",
  "applications",
  "project",
  "projects",
  "website",
  "sites",
  "page",
  "pages",
  "logic",
  "function",
  "functions",
  "method",
  "methods",
  "class",
  "classes",
  "error",
  "errors",
  "test",
  "tests",
  "testing",
  "review",
  "reviews",
  "reviewed",
  "document",
  "docs",
  "stuff",
  "things",
  "thing",
  "point",
  "points",
  "step",
  "steps",
  "rule",
  "rules",
  "line",
  "lines",
  "part",
  "parts",
  "side",
  "sides",
  "way",
  "ways",
  "time",
  "times",
  "often",
  "always",
  "never",
  "instead",
  "consider",
  "considered",
  "require",
  "requires",
  "required",
  "request",
  "requests",
  "action",
  "occurred",
  // ✅ Loop#4 — metadata makalah akademik (bukan lesson coding, checkpoint buruk)
  "corresponding",
  "acknowledgement",
  "acknowledgements",
  "abstract",
  "conclusions",
  "conclusion",
  "citation",
  "cited",
  "references",
  "appendix",
  "keywords",
]);

/**
 * Machinist - The Evolution Engine.
 * Handles the physical registration and integration of new core machines.
 * ⛔ GUARDRAIL v2.0: Path whitelist + forbidden import check enforced.
 */
class Machinist {
  constructor(rootPath, tddScaffolder) {
    this.rootPath = rootPath;
    this.enginePath = path.join(this.rootPath, "agent/core/NexusEngine.js");
    this.tddScaffolder = tddScaffolder;
    this.wisdomPath = path.join(this.rootPath, "memory", "distilled");
  }

  /**
   * ⛔ INTERNAL GUARD: Validate output path sebelum forge.
   * @param {string} outputPath - Relative path dari rootPath.
   * @throws {Error} jika path tidak di whitelist atau di blacklist.
   */
  _validateForgePath(outputPath) {
    // Resolve absolute path to prevent ../../ traversal
    const absoluteResolved = path.resolve(this.rootPath, outputPath);
    const normalizedPath = path
      .relative(this.rootPath, absoluteResolved)
      .replace(/\\/g, "/");

    // Ensure it doesn't escape the rootPath
    if (normalizedPath.startsWith("..")) {
      throw new Error(`Machinist: Path traversal detected: ${outputPath}`);
    }

    const isAllowed = FORGE_ALLOWED_PATHS.some((p) =>
      normalizedPath.startsWith(p),
    );
    const isForbidden = FORGE_FORBIDDEN_PATHS.some((p) =>
      normalizedPath.startsWith(p),
    );

    if (!isAllowed || isForbidden) {
      throw new Error(
        `🚧 MACHINIST BOUNDARY VIOLATION: ` +
          `Attempted to forge into forbidden path: "${normalizedPath}". ` +
          `Forge is restricted to: [${FORGE_ALLOWED_PATHS.join(", ")}]`,
      );
    }
  }

  /**
   * ⛔ INTERNAL GUARD: Validate wisdom source harus dari memory/distilled/.
   * @param {string} wisdomPath - Path ke file wisdom.
   * @throws {Error} jika bukan dari HUB resmi.
   */
  _validateWisdomSource(wisdomPath) {
    const absoluteWisdom = path.resolve(wisdomPath);
    const absoluteHub = path.resolve(this.wisdomPath);

    if (!absoluteWisdom.startsWith(absoluteHub)) {
      throw new Error(
        `🚧 MACHINIST BOUNDARY VIOLATION: ` +
          `Wisdom source must come from memory/distilled/. ` +
          `Got: "${wisdomPath}"`,
      );
    }
  }

  /**
   * ⛔ INTERNAL GUARD: Check generated code tidak import modul core.
   * ✅ F2 — hanya periksa require() sungguhan; substring murni akan salah
   * menandai teks aturan (prosa) yang memuat nama modul.
   * @param {string} generatedCode - Source code yang akan ditulis.
   * @param {string} scannerName - Nama scanner untuk pesan error.
   * @throws {Error} jika ada forbidden import.
   */
  _validateGeneratedCode(generatedCode, scannerName) {
    const requireRe = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = requireRe.exec(generatedCode)) !== null) {
      const mod = path
        .basename(String(m[1]).replace(/\\/g, "/"))
        .replace(/\.js$/i, "")
        .toLowerCase();
      for (const forbidden of FORBIDDEN_CORE_IMPORTS) {
        if (mod === forbidden.toLowerCase()) {
          throw new Error(
            `🚧 MACHINIST BOUNDARY VIOLATION: ` +
              `Scanner "${scannerName}" tried to import core module: "${forbidden}". ` +
              `Forged scanners must be fully isolated. Remove the import and retry.`,
          );
        }
      }
    }
  }

  /**
   * ✅ F1 — Ekstraksi rule TOLERAN EMOJI ("#### 🛠 Actionable Steps:") dan
   * menerima format bullet MAUPUN paragraf. Regex literal lama = 0 match
   * di HUB nyata sehingga forge selalu menghasilkan stub kosong.
   */
  _extractRules(content) {
    const rules = [];
    const headerRe =
      /^#{1,6}\s*(?:\S+\s+)?(?:Actionable\s+Steps|Core\s+Insights\s*\(Distilled\))\s*:/i;
    let inSection = false;
    let buffer = [];
    const flush = () => {
      if (!buffer.length) return;
      const text = buffer.join(" ").trim();
      text
        .split(/(?<=[.!?])\s+/)
        .forEach((p) => p.trim().length >= 15 && rules.push(p.trim()));
      buffer = [];
    };
    for (const line of String(content).split(/\r?\n/)) {
      const isHeader = /^#{1,6}\s/.test(line);
      if (isHeader && headerRe.test(line)) {
        inSection = true;
        continue;
      }
      if (inSection && (isHeader || /^---\s*$/.test(line))) {
        flush();
        inSection = false;
        continue;
      }
      if (!inSection) continue;
      const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)/);
      if (bullet) {
        flush();
        rules.push(bullet[1].trim());
      } else if (line.trim()) {
        buffer.push(line.trim().replace(/^>\s?/, ""));
      }
    }
    if (inSection) flush();
    return [
      ...new Set(
        rules
          .map((r) => r.replace(/\s+/g, " ").replace(/[*_`]/g, "").trim())
          .filter((r) => r.length >= 15),
      ),
    ];
  }

  /**
   * ✅ F2 — Ambil maksimal 3 term diskriminatif per rule (bukan 2 kata
   * acak seperti template lama). Rule yang isinya cuma stopword → []
   * dan di-skip, tidak menghasilkan checkpoint hampa.
   */
  _significantTerms(rule) {
    const tokens = String(rule)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter(
        (w) =>
          w.length > 3 &&
          /^\D/.test(w) &&
          !/\d/.test(w) && // ✅ Loop#4 — tolak ID model/paper (nrf2016r1c1b2015924)
          !CHECKPOINT_STOPWORDS.has(w.replace(/-/g, "")),
      );
    const seen = new Set();
    const terms = [];
    for (const w of tokens.sort((a, b) => b.length - a.length)) {
      const clean = w.replace(/^-+|-+$/g, "");
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      terms.push(clean);
      if (terms.length >= 3) break;
    }
    return terms;
  }

  /**
   * ✅ F4 — Daftarkan scanner hasil tempa ke manifest SandboxExecutor agar
   * bisa dieksekusi lewat kedua jalur (AuditPhase loader & SandboxExecutor).
   */
  async _registerInManifest(scannerName) {
    const manifestPath = path.join(
      this.rootPath,
      "agent",
      "tools",
      "scanners",
      "manifest.json",
    );
    const manifest = (await fs.pathExists(manifestPath))
      ? await fs.readJson(manifestPath)
      : { scanners: [] };
    if (!Array.isArray(manifest.scanners)) manifest.scanners = [];
    const entrypoint = `${scannerName}.js`;
    if (!manifest.scanners.some((s) => s.entrypoint === entrypoint)) {
      manifest.scanners.push({
        name: scannerName,
        version: "1.0.0",
        permissions: ["read_files"],
        entrypoint,
        execution_timeout: 30000,
        output_schema: "findings[]",
      });
      await fs.writeJson(manifestPath, manifest, { spaces: 2 });
      console.log(
        `   📦 Registered '${scannerName}' in manifest.json (SandboxExecutor allowlist).`,
      );
    }
  }

  /**
   * Machinist 2.0: Analyze findings to identify recurring patterns for skill forging.
   */
  analyzePatterns(findings) {
    const patternMap = new Map();
    findings.forEach((f) => {
      const key = f.message.split(":")[0];
      patternMap.set(key, (patternMap.get(key) || 0) + 1);
    });
    return Array.from(patternMap.entries())
      .filter(([, count]) => count >= 2)
      .map(([key]) => key);
  }

  /**
   * Integrate a new machine into the core engine.
   */
  async integrate(name, type = "auditor") {
    console.log(`🦾 Machinist: Integrating new ${type} component '${name}'...`);

    if (type === "auditor") {
      console.log(
        `🦾 Machinist: Dynamic Plugin System Active. '${name}' is registered as a scanner and will be auto-loaded during scan phases.`,
      );
      return;
    }

    let content = await fs.readFile(this.enginePath, "utf8");
    const instanceName = name.charAt(0).toLowerCase() + name.slice(1);
    const relPath =
      type === "orchestrator" ? `./${name}` : `./../tools/scanners/${name}`;

    if (!content.includes(`require('${relPath}')`)) {
      const requireAnchor = "const Distiller = require('./Distiller');";
      if (content.includes(requireAnchor)) {
        content = content.replace(
          requireAnchor,
          `${requireAnchor}\nconst ${name} = require('${relPath}');`,
        );
      } else {
        // FIX #24 — Warn instead of silently failing
        console.warn(
          `⚠️ Machinist: Require anchor not found in NexusEngine.js. ` +
            `Dynamic fallback will be used. ` +
            `If integration fails, manually add: const ${name} = require('${relPath}');`,
        );
      }
    }

    if (!content.includes(`this.${instanceName} = new ${name}`)) {
      const initAnchor = "this.distiller = new Distiller(this.knowledgePath);";
      if (content.includes(initAnchor)) {
        content = content.replace(
          initAnchor,
          `${initAnchor}\n        this.${instanceName} = new ${name}(this.rootPath);`,
        );
      } else {
        // FIX #24 — Warn instead of silently failing
        console.warn(
          `⚠️ Machinist: Instantiation anchor not found in NexusEngine.js. ` +
            `Dynamic fallback will be used. ` +
            `If integration fails, manually add: this.${instanceName} = new ${name}(this.rootPath);`,
        );
      }
    }

    // FIX #24 — Validate that the file was actually modified
    const originalContent = await fs.readFile(this.enginePath, "utf8");
    await fs.writeFile(this.enginePath, content);
    if (content === originalContent) {
      console.warn(
        `⚠️ Machinist: No changes were made to NexusEngine.js for '${name}'. ` +
          `The integration anchors may have shifted. Manual integration required.`,
      );
    } else {
      console.log(`✅ Machinist: ${name} successfully integrated.`);
    }
  }

  /**
   * Forge a new scanner machine based on HUB knowledge.
   * ⛔ All guards run before any file is written.
   * ✅ F1-F4: ekstraksi tahan-emoji, checkpoint diskriminatif, anti-timpa,
   * auto-registrasi manifest. Tanpa rules terbaca → ABORT (bukan stub hampa).
   * @param {string} name - Nama mesin (PascalCase/camelCase di-kebab-kan).
   * @param {string} knowledgeFilePath - File wisdom resmi dari memory/distilled/.
   * @param {{force?: boolean}} [options] - force = boleh menimpa scanner existing.
   */
  async forge(name, knowledgeFilePath, options = {}) {
    console.log(
      `🔥 Machinist Forge: Building '${name}' from ${path.basename(knowledgeFilePath)}...`,
    );

    // ⛔ GUARD 1: Validate wisdom source path
    this._validateWisdomSource(knowledgeFilePath);

    if (!(await fs.pathExists(knowledgeFilePath))) {
      throw new Error(`Wisdom not found at ${knowledgeFilePath}`);
    }

    const content = await fs.readFile(knowledgeFilePath, "utf8");
    const rules = this._extractRules(content);
    if (rules.length === 0) {
      throw new Error(
        `🚫 FORGE ABORTED: "${path.basename(knowledgeFilePath)}" tidak memuat bagian ` +
          `"Actionable Steps" / "Core Insights (Distilled)" yang terbaca. ` +
          `Jalankan \`nexus distill\` dulu agar HUB terstruktur, lalu retry.`,
      );
    }

    // ✅ Loop#3 — anti-bloat: dedup label, utamakan checkpoint SEIMBANG, cap 20.
    const lean = this._buildCheckpoints(rules, 20);

    if (lean.length === 0) {
      throw new Error(
        `🚫 FORGE ABORTED: tidak ada checkpoint diskriminatif dari ` +
          `${path.basename(knowledgeFilePath)} (semua rule hanya kata generik).`,
      );
    }

    const res = await this._writeScanner(name, lean, {
      source: path.basename(knowledgeFilePath),
      force: options.force,
    });
    if (res.skipped) {
      console.log(
        `   ⏭️  '${name}' sudah ada — lewati (pakai --force untukimpa).`,
      );
      return res;
    }
    return res;
  }

  /**
   * Tulis satu scanner dari checkpoint yang sudah disiapkan (dipakai forge()
   * manual & autoForgeThemed). Semua guard (path, anti-timpa, no-core-import,
   * manifest, TDD) terpusat di sini. skipExisting=true → lewati tanpa error.
   */
  async _writeScanner(name, lean, opts = {}) {
    const {
      source = "",
      theme = "",
      docsCount = 0,
      force,
      skipExisting,
    } = opts;
    const scannerName = this.toKebabCase(name);
    const outputRelPath = `agent/tools/scanners/${scannerName}.js`;
    this._validateForgePath(outputRelPath);
    const scannerPath = path.join(this.rootPath, outputRelPath);

    // ⛔ GUARD 3 (F3): jangan timpa diam-diam; skipExisting → lewati halus.
    if (await fs.pathExists(scannerPath)) {
      if (skipExisting && !force) return { skipped: true, scannerPath };
      if (!force)
        throw new Error(
          `💥 MACHINIST COLLISION: '${scannerName}.js' sudah ada di agent/tools/scanners/. ` +
            `Pakai nama lain atau pass { force: true } untuk menimpa.`,
        );
    }

    const scannerContent = this.getScannerTemplate(scannerName, lean, {
      source,
      theme,
      docsCount,
    });
    // ⛔ GUARD 4: Validate generated code (no core imports)
    this._validateGeneratedCode(scannerContent, scannerName);

    await fs.ensureDir(path.dirname(scannerPath));
    await fs.writeFile(scannerPath, scannerContent);
    console.log(`   📂 File forged: ${scannerPath}`);

    await this._registerInManifest(scannerName);
    if (this.tddScaffolder) {
      const relScannerPath = path.relative(this.rootPath, scannerPath);
      await this.tddScaffolder.generate(relScannerPath);
      console.log(`   🧪 Auto-TDD: Test scaffolded for ${scannerName}.`);
    }
    console.log(
      `✅ Machinist Forge: '${scannerName}' hidup dengan ${lean.length} checkpoint.`,
    );
    return { scannerPath, checkpointCount: lean.length };
  }

  /**
   * Bangun checkpoint (rule→terms) ter-dedup & ter-rank dari sekumpulan rule.
   * Dipakai oleh forge() (satu doc) & autoForgeThemed (banyak doc per tema).
   */
  _buildCheckpoints(rules, max) {
    const MAX = max || 20;
    const cps = rules
      .map((rule) => {
        const terms = this._significantTerms(rule);
        return { rule, terms, label: terms.join(" ") };
      })
      .filter((cp) => cp.terms.length > 0);
    const seen = new Set();
    const rank = (cp) =>
      cp.terms.length === 2 ? 0 : cp.terms.length === 1 ? 1 : 2;
    return cps
      .filter((cp) => {
        if (seen.has(cp.label)) return false;
        seen.add(cp.label);
        return true;
      })
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, MAX);
  }

  /**
   * Nama mesin auto dari nama dokumen wisdom: NEXUS_DISTILLATION_API.md → ApiWisdomScanner.
   * Token generik dibuang; tiap kata di-Capitalize supaya toKebabCase rapi.
   */
  _deriveMachineName(filename) {
    const drop = new Set([
      "nexus",
      "distillation",
      "wisdom",
      "doc",
      "document",
      "md",
      "index",
    ]);
    const words = path
      .basename(filename)
      .replace(/^NEXUS[_-]?/i, "")
      .replace(/\.(md|MD)$/, "")
      .split(/[^A-Za-z0-9]+/)
      .filter((w) => w && !/^\d+$/.test(w) && !drop.has(w.toLowerCase()))
      .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
    return (words.join("") || "Hub") + "WisdomScanner";
  }

  /**
   * nexus forge --auto — tempa SEMUA dokumen wisdom di HUB yang belum punya mesin.
   * Kriteria "wisdom doc": punya bagian Actionable Steps / Core Insights dengan
   * ≥ minRules rule terbaca ( pakai _extractRules yang sama dgn forge manual, jadi
   * guard & anti-stub tetap penuh — forge() dipanggil apa adanya per dokumen).
   * @param {{minRules?:number,dryRun?:boolean,force?:boolean}} [options]
   */
  async autoForge(options = {}) {
    const {
      minRules = 3,
      dryRun = false,
      force = false,
      limit = Infinity,
    } = options;
    console.log(`🔨 Machinist Auto-Forge: memindai HUB ${this.wisdomPath} ...`);

    // Kumpulkan file md (walk manual — aman nama berspasi/karakter glob)
    const hubAbs = path.resolve(this.wisdomPath);
    const docs = [];
    const SKIP_DIRS = new Set(["short_term", "cache", "raw", "archived"]);
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) walk(path.join(d, e.name));
        } else if (/\.(md|MD)$/.test(e.name)) {
          docs.push(path.join(d, e.name));
        }
      }
    })(hubAbs);

    // Index scanner yang SUDAH ada: nama file + "Source Wisdom" di dalamnya,
    // supaya doc yang dulu ditempa dgn nama mesin berbeda tidak ditempa dua kali.
    const scannersDir = path.join(this.rootPath, "agent", "tools", "scanners");
    const existingNames = new Set();
    const existingSources = new Set();
    if (fs.existsSync(scannersDir)) {
      for (const f of fs.readdirSync(scannersDir)) {
        if (!f.endsWith(".js")) continue;
        existingNames.add(f.replace(/\.js$/, ""));
        try {
          const src = fs.readFileSync(path.join(scannersDir, f), "utf8");
          const mm = src.match(/Source Wisdom:\s*(\S+)/);
          if (mm) existingSources.add(mm[1].toLowerCase());
        } catch (_) {}
      }
    }

    const forged = [];
    const already = [];
    const skipped = [];
    const failed = [];
    const namesInBatch = new Set();
    let candidates = 0;

    for (const doc of docs) {
      const content = fs.readFileSync(doc, "utf8");
      const rules = this._extractRules(content);
      if (rules.length < minRules) continue; // bukan dokumen wisdom
      candidates++;

      const name = this._deriveMachineName(doc);
      if (namesInBatch.has(name)) {
        skipped.push({
          doc,
          reason: `nama '${name}' bentrok dgn dokumen lain di batch ini`,
        });
        continue;
      }
      namesInBatch.add(name);

      const kebab = this.toKebabCase(name);
      if (
        !force &&
        (existingNames.has(kebab) ||
          existingSources.has(path.basename(doc).toLowerCase()))
      ) {
        already.push({ doc, name });
        continue;
      }

      if (forged.length >= limit) {
        skipped.push({ doc, reason: "limit tercapai" });
        continue;
      }

      if (dryRun) {
        console.log(
          `   🧪 [dry-run] ${path.relative(hubAbs, doc)} → '${name}' (${rules.length} rules)`,
        );
        forged.push({ doc, name, rules: rules.length });
        continue;
      }

      try {
        const res = await this.forge(name, doc, { force });
        forged.push({
          doc,
          name,
          rules: rules.length,
          checkpoints: res.checkpointCount,
        });
      } catch (e) {
        failed.push({ doc, error: e.message });
      }
    }

    console.log("\n════ AUTO-FORGE SUMMARY ════");
    console.log(`  Dokumen dipindai   : ${docs.length}`);
    console.log(`  Kandidat wisdom    : ${candidates} (≥${minRules} rules)`);
    console.log(
      `  ${dryRun ? "Akan ditempa (dry)" : "Ditempa"}           : ${forged.length}`,
    );
    console.log(
      `  Sudah punya mesin  : ${already.length} (lewati; pakai --force untuk tempa ulang)`,
    );
    console.log(`  Dilewati           : ${skipped.length}`);
    console.log(`  Gagal/abort        : ${failed.length}`);
    forged.forEach((f) =>
      console.log(
        `   ✅ ${f.name} ← ${path.basename(f.doc)} (${f.rules} rules${
          f.checkpoints ? `, ${f.checkpoints} checkpoints` : ", dry" /*dry*/
        })`,
      ),
    );
    failed.forEach((f) =>
      console.log(`   ❌ ${path.basename(f.doc)}: ${f.error}`),
    );
    return {
      scanned: docs.length,
      candidates,
      forged,
      already,
      skipped,
      failed,
    };
  }

  /**
   * Nama scanner bertema: theme "security" → "SecurityThemedScanner".
   */
  _themeScannerName(theme) {
    const cap = String(theme)
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
      .join("");
    return `${cap || "Hub"}ThemedScanner`;
  }

  /**
   * nexus forge --themed — KONSOLIDASI: satu scanner per tema (rak HUB),
   * bukan satu per dokumen. Rules dari SEMUA doc di rak yang sama digabung
   * → checkpoint dedup (cap maxCheckpoints) → 1 scanner bertema. Hasilnya
   * sedikit scanner, masing-masing fokus satu tema materi.
   * @param {{minRules?:number,dryRun?:boolean,force?:boolean,maxCheckpoints?:number}} [options]
   */
  async autoForgeThemed(options = {}) {
    const {
      minRules = 3,
      dryRun = false,
      force = false,
      maxCheckpoints = 24,
    } = options;
    console.log(
      `🧩 Machinist Themed-Forge: menyatukan wisdom per rak ${this.wisdomPath} ...`,
    );

    const hubAbs = path.resolve(this.wisdomPath);
    const SKIP_DIRS = new Set(["short_term", "cache", "raw", "archived"]);
    // Kelompokkan doc per tema (rak langsung di bawah memory/distilled).
    const themes = new Map(); // theme -> { docs:[], rules:[] }
    (function walk(d, theme) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name)) continue;
          walk(path.join(d, e.name), theme || e.name);
        } else if (/\.(md|MD)$/.test(e.name)) {
          const t = theme || "general";
          if (!themes.has(t)) themes.set(t, { docs: [], rules: [] });
          themes.get(t).docs.push(path.join(d, e.name));
        }
      }
    })(hubAbs, "");

    // Kumpulkan SEMUA rule per tema (gabung antar-doc) — ambang minRules
    // diberlakukan ke TOTAL tema, bukan per dokumen, agar doc kecil yang
    // seraku tetap menyumbang checkpoint selama temanya cukup berisi.
    for (const [, grp] of themes) {
      for (const doc of grp.docs) {
        grp.rules.push(...this._extractRules(fs.readFileSync(doc, "utf8")));
      }
    }

    const forged = [];
    const already = [];
    const skipped = [];
    const failed = [];

    for (const [theme, grp] of [...themes.entries()].sort()) {
      const lean = this._buildCheckpoints(grp.rules, maxCheckpoints);
      if (grp.rules.length < minRules || lean.length === 0) {
        if (grp.docs.length)
          skipped.push({
            theme,
            reason: `rule tema kurang dari ${minRules} / tanpa checkpoint`,
          });
        continue;
      }
      const name = this._themeScannerName(theme);
      if (dryRun) {
        forged.push({ theme, name, checkpoints: lean.length });
        continue;
      }
      const res = await this._writeScanner(name, lean, {
        theme,
        docsCount: grp.docs.length,
        force,
        skipExisting: true,
      });
      if (res.skipped) already.push({ theme, name });
      else if (res.checkpointCount != null)
        forged.push({ theme, name, checkpoints: res.checkpointCount });
      else failed.push({ theme, error: "write failed" });
    }

    console.log("\n════ THEMED-FORGE SUMMARY ════");
    console.log(`  Tema (rak)         : ${themes.size}`);
    console.log(
      `  ${dryRun ? "Akan ditempa" : "Ditempa"}         : ${forged.length}`,
    );
    console.log(`  Sudah ada (skip)   : ${already.length}`);
    console.log(`  Dilewati           : ${skipped.length}`);
    console.log(`  Gagal/abort        : ${failed.length}`);
    forged.forEach((f) =>
      console.log(
        `   ✅ ${f.name} ← tema '${f.theme}' (${f.checkpoints} ckpt)`,
      ),
    );
    return { themes: themes.size, forged, already, skipped, failed };
  }

  // Jalan rekursif pengumpulan .md (nama file bisa berspasi/karakter glob).
  _walkMd(dir, rel, out, SKIP) {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (SKIP.has(e.name)) continue;
        this._walkMd(
          path.join(dir, e.name),
          rel ? `${rel}/${e.name}` : e.name,
          out,
          SKIP,
        );
      } else if (/\.(md|MD)$/.test(e.name)) {
        out.push(rel ? `${rel}/${e.name}` : e.name);
      }
    }
  }

  // Buang satu entri scanner dari manifest.json (best-effort).
  async _removeFromManifest(name) {
    const manifestPath = path.join(
      this.rootPath,
      "agent",
      "tools",
      "scanners",
      "manifest.json",
    );
    if (!(await fs.pathExists(manifestPath))) return false;
    const man = await fs.readJson(manifestPath);
    if (!Array.isArray(man.scanners)) return false;
    const before = man.scanners.length;
    man.scanners = man.scanners.filter(
      (s) => String(s.entrypoint || "").replace(/\.js$/, "") !== name,
    );
    if (man.scanners.length === before) return false;
    await fs.writeJson(manifestPath, man, { spaces: 2 });
    return true;
  }

  /**
   * PERILAKU BARU `nexus forge`: KONSOLIDASI & UPDATE scanner yang SUDAH ada,
   * bukan membuat scanner baru. Pemetaan:
   *   • scanner 'Source Theme: T'    → rak T
   *   • scanner 'Source Wisdom: X'   → rak tempat doc X berada (cari rekursif)
   *   • scanner manual (tanpa penanda) → tidak disentuh, selalu disimpan
   * Untuk setiap rak yang ADA scanner pemetaannya DAN punya rule terbaca:
   * tulis ulang scanner bertema rak tsb (satu per rak). Beberapa scanner per-doc
   * pada rak yang sama MERGER jadi satu scanner bertema; scanner per-doc lama
   * yang tergantikan diarsipkan ke archived/. Jumlah scanner tidak bertambah —
   * justru merampingkan. Default DRY-RUN (hanya laporan); --apply mengesekusi.
   * @param {{dryRun?:boolean,force?:boolean,minRules?:number,maxCheckpoints?:number}} [options]
   */
  async reforgeThemed(options = {}) {
    const {
      dryRun = true,
      force = false,
      minRules = 3,
      maxCheckpoints = 24,
    } = options;
    console.log(
      `🔧 Machinist Re-Forge (per-rak, update scanner existing) ${this.wisdomPath} ...`,
    );
    const hubAbs = path.resolve(this.wisdomPath);
    const scannersDir = path.join(this.rootPath, "agent", "tools", "scanners");
    const archiveDir = path.join(scannersDir, "archived");
    const SKIP = new Set(["short_term", "cache", "raw", "archived"]);

    // rak -> daftar doc (relatif hub); plus index basename(lower) -> rel untuk
    // resolusi 'Source Wisdom' ke rak pemiliknya.
    const rackDocs = new Map();
    const docIndex = new Map();
    const allRel = [];
    this._walkMd(hubAbs, "", allRel, SKIP);
    for (const rel of allRel) {
      const rack = rel.includes("/")
        ? rel.split("/")[0].toLowerCase()
        : "general";
      if (!rackDocs.has(rack)) rackDocs.set(rack, []);
      rackDocs.get(rack).push(path.join(hubAbs, rel));
      const bn = path.basename(rel).toLowerCase();
      if (!docIndex.has(bn)) docIndex.set(bn, rel);
    }

    // Peta scanner existing → rak (via theme atau resolusi doc sumber).
    const coveredRacks = new Set();
    const perDocToRack = new Map(); // file .js per-doc -> rack (kandidat konsolidasi)
    let manualCount = 0;
    const existingFiles = new Set(
      fs.existsSync(scannersDir)
        ? fs.readdirSync(scannersDir).filter((x) => x.endsWith(".js"))
        : [],
    );
    const themedFileFor = (r) =>
      `${this.toKebabCase(this._themeScannerName(r))}.js`;
    for (const f of existingFiles) {
      let src;
      try {
        src = fs.readFileSync(path.join(scannersDir, f), "utf8");
      } catch (_) {
        continue;
      }
      const tM = src.match(/Source Theme:\s*(\S+)/);
      const wM = src.match(/Source Wisdom:\s*(\S+)/);
      if (tM) {
        coveredRacks.add(String(tM[1]).toLowerCase());
      } else if (wM) {
        const rel = docIndex.get(wM[1].toLowerCase());
        const rack = rel
          ? rel.includes("/")
            ? rel.split("/")[0].toLowerCase()
            : "general"
          : null;
        if (rack) {
          coveredRacks.add(rack);
          perDocToRack.set(f, rack);
        } else {
          manualCount++; // doc tak ditemukan → anggap manual, simpan
        }
      } else {
        manualCount++;
      }
    }

    const forged = [];
    const skipped = [];
    const replaced = [];
    for (const rack of [...coveredRacks].sort()) {
      const docs = rackDocs.get(rack) || [];
      const rules = [];
      for (const d of docs)
        rules.push(...this._extractRules(fs.readFileSync(d, "utf8")));
      const lean = this._buildCheckpoints(rules, maxCheckpoints);
      if (rules.length < minRules || lean.length === 0) {
        skipped.push({
          rack,
          reason: "tidak ada rule terbaca — scanner existing dipertahankan",
        });
        continue;
      }
      const name = this._themeScannerName(rack);
      const oldDocs = [...perDocToRack.entries()]
        .filter(([, r]) => r === rack)
        .map(([f]) => f);
      replaced.push(...oldDocs);
      if (dryRun) {
        forged.push({
          rack,
          name,
          checkpoints: lean.length,
          mergedDocs: oldDocs.length,
        });
        continue;
      }
      await this._writeScanner(name, lean, {
        theme: rack,
        docsCount: docs.length,
        force,
        skipExisting: !force,
      });
      forged.push({
        rack,
        name,
        checkpoints: lean.length,
        mergedDocs: oldDocs.length,
      });
    }

    // Arsipkan scanner per-doc yang tergantikan scanner bertema (beda nama file).
    const archived = [];
    if (!dryRun) {
      await fs.ensureDir(archiveDir);
      for (const f of replaced) {
        const target = themedFileFor(perDocToRack.get(f));
        if (!target || target === f) continue;
        if (!(await fs.pathExists(path.join(scannersDir, f)))) continue;
        await fs.move(path.join(scannersDir, f), path.join(archiveDir, f), {
          overwrite: true,
        });
        await this._removeFromManifest(f.replace(/\.js$/, ""));
        archived.push(f);
      }
    }

    const nowCount = fs.existsSync(scannersDir)
      ? fs.readdirSync(scannersDir).filter((x) => x.endsWith(".js")).length
      : 0;
    let afterCount;
    if (dryRun) {
      const finalSet = new Set(existingFiles);
      for (const f of replaced) {
        const t = themedFileFor(perDocToRack.get(f));
        if (t && t !== f) finalSet.delete(f);
      }
      for (const fg of forged) finalSet.add(`${this.toKebabCase(fg.name)}.js`);
      afterCount = finalSet.size;
    } else {
      afterCount = nowCount; // sudah mencerminkan tulis + arsip
    }
    console.log("\n════ RE-FORGE (per-rak) SUMMARY ════");
    console.log(`  Rak tercakup     : ${coveredRacks.size}`);
    console.log(
      `  Scanner existing : ${existingFiles.size} (+${manualCount} manual tak disentuh)`,
    );
    console.log(
      `  ${dryRun ? "Akan di-reforge" : "Di-reforge"}    : ${forged.length}`,
    );
    console.log(`  Dilewati         : ${skipped.length}`);
    console.log(
      `  tergantikan→arsip: ${replaced.length}${dryRun ? " (dry)" : ` → ${archived.length} diarsipkan`}`,
    );
    console.log(`  Perkiraan sesudah: ${afterCount} scanner`);
    forged.forEach((f) =>
      console.log(
        `   ✅ ${f.name} ← rak '${f.rack}' (${f.checkpoints} ckpt, gabung ${f.mergedDocs} doc)`,
      ),
    );
    return {
      coveredRacks: coveredRacks.size,
      existingCount: existingFiles.size,
      afterCount,
      forged,
      skipped,
      replaced,
      archived,
      dryRun,
    };
  }

  /**
   * Arsipkan scanner YATIM — hanya scanner HASIL TEMPA yang sumbernya hilang:
   *  • 'Source Wisdom: X'  tapi X tidak ada lagi di HUB (cari rekursif per rak).
   *  • 'Source Theme: T'   tapi rak T kosong/hilang.
   * Scanner MANUAL tanpa penanda (cyber-security.js, ux-engineer.js, dst)
   * SELALU disimpan. Default dry-run agar tidak menghapus diam-diam.
   * @param {{dryRun?:boolean}} [options]
   */
  async pruneOrphanScanners(options = {}) {
    const { dryRun = true } = options;
    const scannersDir = path.join(this.rootPath, "agent", "tools", "scanners");
    const archiveDir = path.join(scannersDir, "archived");
    const hubAbs = path.resolve(this.wisdomPath);
    if (!fs.existsSync(scannersDir))
      return { orphans: [], archived: [], manifestRemoved: [] };

    const manifestPath = path.join(scannersDir, "manifest.json");
    const manifest = (await fs.pathExists(manifestPath))
      ? await fs.readJson(manifestPath)
      : { scanners: [] };
    if (!Array.isArray(manifest.scanners)) manifest.scanners = [];
    const manifestNames = new Set(
      manifest.scanners.map((s) =>
        String(s.entrypoint || "").replace(/\.js$/, ""),
      ),
    );

    // Indeks SEMUA doc HUB (rekursif) → basename(lower) -> abs path. Doc wisdom
    // disimpan DI DALAM rak (mis. security/NEXUS_X.MD), jadi pengecekan flat
    // hubAbs/<basename> akan salah menyebut scanner yatim. Index ini memper-
    // bolehkan pemindaian 'Source Wisdom' di rak mana pun. Rangkai tema sekaligus.
    const docIndex = new Map();
    const themeDirs = new Set();
    const SKIP_SCAN = new Set(["short_term", "cache", "raw", "archived"]);
    (function idx(d, top) {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) {
          const t = top || e.name;
          if (!SKIP_SCAN.has(e.name)) {
            if (!top) themeDirs.add(e.name.toLowerCase());
            idx(path.join(d, e.name), t);
          }
        } else if (/\.(md|MD)$/.test(e.name) && !SKIP_SCAN.has(top || "")) {
          if (!docIndex.has(e.name.toLowerCase()))
            docIndex.set(e.name.toLowerCase(), path.join(d, e.name));
        }
      }
    })(hubAbs, "");

    const themeHasDocs = (t) => {
      const pre = path
        .join(hubAbs, String(t))
        .replace(/\\/g, "/")
        .toLowerCase();
      return [...docIndex.values()].some((p) =>
        p.replace(/\\/g, "/").toLowerCase().startsWith(pre),
      );
    };

    const orphans = [];
    for (const f of fs.readdirSync(scannersDir)) {
      if (!f.endsWith(".js")) continue;
      let src;
      try {
        src = fs.readFileSync(path.join(scannersDir, f), "utf8");
      } catch (_) {
        continue;
      }
      const mTheme = src.match(/Source Theme:\s*(\S+)/);
      const mWis = src.match(/Source Wisdom:\s*(\S+)/);
      let reason = "";
      if (mTheme) {
        if (!themeHasDocs(mTheme[1]))
          reason = `tema '${mTheme[1]}' kosong/hilang`;
      } else if (mWis) {
        // yatim hanya bila doc sumbernya benar-benar tak ada di HUB (rak mana pun)
        if (!docIndex.has(mWis[1].toLowerCase()))
          reason = `doc '${mWis[1]}' hilang dari HUB`;
      }
      // tanpa kedua penanda = scanner manual → selalu disimpan
      if (reason)
        orphans.push({ file: f, name: f.replace(/\.js$/, ""), reason });
    }

    const archived = [];
    const manifestRemoved = [];
    if (!dryRun && orphans.length) {
      await fs.ensureDir(archiveDir);
      for (const o of orphans) {
        await fs.move(
          path.join(scannersDir, o.file),
          path.join(archiveDir, o.file),
          { overwrite: true },
        );
        archived.push(o.file);
        if (manifestNames.has(o.name)) {
          manifest.scanners = manifest.scanners.filter(
            (s) => String(s.entrypoint || "").replace(/\.js$/, "") !== o.name,
          );
          manifestRemoved.push(o.name);
        }
      }
      await fs.writeJson(manifestPath, manifest, { spaces: 2 });
    }

    console.log("\n════ PRUNE SCANNER ════");
    console.log(`  Scanner yatim   : ${orphans.length}`);
    console.log(
      `  Mode            : ${dryRun ? "DRY-RUN (tidak menghapus)" : "ARSIPKAN"}`,
    );
    orphans.forEach((o) => console.log(`   🗂  ${o.file} — ${o.reason}`));
    if (!dryRun && archived.length)
      console.log(
        `   ✅ Diarsipkan ${archived.length}, manifest dibersihkan ${manifestRemoved.length}.`,
      );
    return { orphans, archived, manifestRemoved, dryRun };
  }

  getScannerTemplate(name, checkpoints, meta = {}) {
    const builtAt = new Date().toISOString();
    const { source = "", theme = "", docsCount = 0 } = meta;
    // Baris sumber: tema memakai 'Source Theme' (dipakai prune), dokumen lama
    // tetap 'Source Wisdom' agar scanner existing/selaras tetap terbaca.
    const sourceLine = theme
      ? ` * Source Theme: ${theme}\n * Forged from ${docsCount} docs in rak '${theme}'`
      : ` * Source Wisdom: ${source}`;
    // NOTE: Template sengaja TIDAK import modul core — GUARD 4 menegakkan ini.
    // ✅ F2: deteksi pelanggaran (checkpoint TANPA bukti → WARNING), bukan lagi
    // sekadar "kata ditemukan = SUCCESS". Matching pakai word-boundary regex.
    return `const fs = require('fs-extra');
const path = require('path');
const fg = require('fast-glob');

/**
 * ${name} - Automatically Forged by Nexus Machinist
${sourceLine}
 * Built At: ${builtAt}
 * Wisdom checkpoints: ${checkpoints.length}
 */
const SCANNER_NAME = '${name}';
const CHECKPOINTS = ${JSON.stringify(checkpoints, null, 4)};
const COMPILED = CHECKPOINTS.map((cp) =>
    cp.terms.map((t) => new RegExp('\\\\b' + t + '\\\\w*', 'i'))
);

const IGNORES = [
    'node_modules/**', 'vendor/**', 'nexus/**', 'memory/**',
    'documentation/**', '.git/**', 'tests/sandboxes/**', 'golden/**', 'archived/**'
];

async function scan(targetPath) {
    const findings = [];
    const normalizedTarget = String(targetPath).replace(/\\\\/g, '/');

    console.log(\`🔍 Forged machine '\${SCANNER_NAME}' scanning for wisdom adherence...\`);

    try {
        const files = fg.sync('**/*.{js,php,html,css,md,json,py}', {
            cwd: normalizedTarget,
            ignore: IGNORES,
            onlyFiles: true
        });

        const evidence = CHECKPOINTS.map(() => []);
        for (const file of files) {
            const content = await fs.readFile(path.join(targetPath, file), 'utf8').catch(() => '');
            if (!content) continue;
            CHECKPOINTS.forEach((cp, i) => {
                if (evidence[i].length >= 3) return;
                if (COMPILED[i].every((re) => re.test(content))) evidence[i].push(file);
            });
        }

        let covered = 0;
        CHECKPOINTS.forEach((cp, i) => {
            if (evidence[i].length > 0) {
                covered++;
                findings.push({
                    severity: 'INFO',
                    message: \`Adherence evidenced: wisdom point '\${cp.label}' found in \${evidence[i].join(', ')}\`,
                    file: evidence[i][0]
                });
            } else {
                findings.push({
                    severity: 'WARNING',
                    message: \`Wisdom point not evidenced anywhere: '\${cp.rule}'\`,
                    file: 'system',
                    rationale: 'Forged scanner found no trace that this distilled lesson is applied in the project.',
                    recommendation: 'Review the source wisdom and apply it, or document why it does not apply.'
                });
            }
        });

        const coverage = Math.round((covered / CHECKPOINTS.length) * 100);
        findings.push({
            severity: coverage >= 60 ? 'SUCCESS' : coverage > 0 ? 'WARNING' : 'CRITICAL',
            message: \`Machine '\${SCANNER_NAME}' completed. Wisdom coverage: \${covered}/\${CHECKPOINTS.length} (\${coverage}%).\`,
            file: 'system'
        });
    } catch (err) {
        findings.push({
            severity: 'ERROR',
            message: \`Forged Machine Error: \${err.message}\`,
            file: 'system'
        });
    }

    return findings;
}

module.exports = { scan };
`;
  }

  toKebabCase(str) {
    return str.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
  }
}

module.exports = Machinist;
