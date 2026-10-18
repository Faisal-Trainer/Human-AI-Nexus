const fs = require("fs-extra");
const path = require("path");
const NexusClock = require("./NexusClock");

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

    const checkpoints = rules
      .map((rule) => {
        const terms = this._significantTerms(rule);
        return { rule, terms, label: terms.join(" ") };
      })
      .filter((cp) => cp.terms.length > 0);

    // ✅ Loop#3 — anti-bloat: dedup label, utamakan checkpoint SEIMBANG
    // (2 term = paling diskriminatif sekaligus bisa dibuktikan; 3 term AND
    // terlalu strict sehingga scanner tak pernah menemukan evidence), cap 20.
    const MAX_CHECKPOINTS = 20;
    const seenLabels = new Set();
    const rank = (cp) =>
      cp.terms.length === 2 ? 0 : cp.terms.length === 1 ? 1 : 2;
    const lean = checkpoints
      .filter((cp) => {
        if (seenLabels.has(cp.label)) return false;
        seenLabels.add(cp.label);
        return true;
      })
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, MAX_CHECKPOINTS);

    if (lean.length === 0) {
      throw new Error(
        `🚫 FORGE ABORTED: tidak ada checkpoint diskriminatif dari ` +
          `${path.basename(knowledgeFilePath)} (semua rule hanya kata generik).`,
      );
    }

    // ⛔ GUARD 2: Validate output path
    const scannerName = this.toKebabCase(name);
    const outputRelPath = `agent/tools/scanners/${scannerName}.js`;
    this._validateForgePath(outputRelPath);

    const scannerPath = path.join(this.rootPath, outputRelPath);

    // ⛔ GUARD 3 (F3): jangan pernah menimpa scanner existing secara diam-diam
    if ((await fs.pathExists(scannerPath)) && !options.force) {
      throw new Error(
        `💥 MACHINIST COLLISION: '${scannerName}.js' sudah ada di agent/tools/scanners/. ` +
          `Pakai nama lain atau pass { force: true } untuk menimpa.`,
      );
    }

    const scannerContent = this.getScannerTemplate(
      name,
      lean,
      path.basename(knowledgeFilePath),
    );

    // ⛔ GUARD 4: Validate generated code (no core imports)
    this._validateGeneratedCode(scannerContent, name);

    // All guards passed — safe to write
    await fs.ensureDir(path.dirname(scannerPath));
    await fs.writeFile(scannerPath, scannerContent);
    console.log(`   📂 File forged: ${scannerPath}`);

    // ✅ F4: daftarkan ke allowlist SandboxExecutor
    await this._registerInManifest(scannerName);

    if (this.tddScaffolder) {
      const relScannerPath = path.relative(this.rootPath, scannerPath);
      await this.tddScaffolder.generate(relScannerPath);
      console.log(`   🧪 Auto-TDD: Test scaffolded for ${name}.`);
    }

    console.log(
      `✅ Machinist Forge: '${name}' is now alive with ${lean.length} wisdom checkpoints.`,
    );
    return { scannerPath, checkpointCount: lean.length };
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

      const scannerFile = `${this.toKebabCase(name)}.js`;
      if (
        !force &&
        (existingNames.has(scannerFile.replace(/\.js$/, "")) ||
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

  getScannerTemplate(name, checkpoints, source) {
    const builtAt = new Date().toISOString();
    // NOTE: Template sengaja TIDAK import modul core — GUARD 4 menegakkan ini.
    // ✅ F2: deteksi pelanggaran (checkpoint TANPA bukti → WARNING), bukan lagi
    // sekadar "kata ditemukan = SUCCESS". Matching pakai word-boundary regex.
    return `const fs = require('fs-extra');
const path = require('path');
const fg = require('fast-glob');

/**
 * ${name} - Automatically Forged by Nexus Machinist
 * Source Wisdom: ${source}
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
