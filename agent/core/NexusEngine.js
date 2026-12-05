const fs = require("fs-extra");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const Modifier = require("./Modifier");
const LaravelArchitect = require("./LaravelArchitect");
const MemoryPipeline = require("./MemoryPipeline");
const TDDValidator = require("./../tools/TDDValidator");
const AssetEngine = require("./../tools/AssetEngine");
const Validator = require("./../tools/Validator");
const TypeSafeValidator = require("./../tools/TypeSafeValidator");
const BugHunter = require("./../tools/BugHunter");
const Designer = require("./../tools/Designer");
const AccessibilityScanner = require("./../tools/AccessibilityScanner");
const SchemaValidator = require("./../tools/SchemaValidator");
const QueryOptimizer = require("./../tools/QueryOptimizer");
const WorktreeManager = require("./WorktreeManager");
const RootCauseAnalyzer = require("./../tools/RootCauseAnalyzer");
const Machinist = require("./Machinist");
const Distiller = require("./Distiller");
const TDDScaffolder = require("./../tools/TDDScaffolder");
const Logger = require("./Logger");
const MemoryGovernor = require("./MemoryGovernor");
const SandboxExecutor = require("./SandboxExecutor");
const NexusClock = require("./NexusClock");
const Orchestrator = require("./Orchestrator");
const ResourceMonitor = require("./ResourceMonitor");
const EvolutionPiper = require("./EvolutionPiper");
const DecisionEngine = require("./DecisionEngine");
const SemanticEngine = require("./SemanticEngine");
// 🛡️ Blueprint shape gate (plan_BLUEPRINT_QUALITY_FIX P0) — guard deterministik,
// tanpa LLM: substitusi token SLOT <<...>> + validasi bentuk sebelum tulis cache.
const GuardRunner = require("./guards/GuardRunner");
const {
  blueprintPlaceholderGuard,
  blueprintMetadataGuard,
  blueprintAccessControlGuard,
  validateAccessControl,
  findPlaceholderLeaks,
} = require("./guards/blueprint");
// 💡 P2: usulan entitas domain deterministik (satu rumus dengan seed README).
const {
  domainHintsPrompt,
  deriveDomainHints,
  countDomainModels,
  MIN_DOMAIN_MODELS,
  MIN_COLUMNS_PER_MODEL,
  MIN_BLUEPRINT_SCORE,
  buildModelSchema,
  hintColumnsMap,
  detectAdminPanelRequirement,
  buildDefaultAccessControl,
} = require("./blueprintHints");
const redis = require("./RedisMemory");
const localAI = require("./LocalIntelligence");
const AgentRegistry = require("./AgentRegistry");
const NexusError = require("./NexusError");
const CoreUtils = require("./phases/CoreUtils");
const ParallelRunner = require("./ParallelRunner");
const NativeBridge = require("./NativeBridge");
const ObsidianBridge = require("./ObsidianBridge");

const AuditPhase = require("./phases/AuditPhase");
const PlanningPhase = require("./phases/PlanningPhase");
const ImplementationPhase = require("./phases/ImplementationPhase");
const ExecutionPhase = require("./phases/ExecutionPhase");
const KnowledgePhase = require("./phases/KnowledgePhase");

/**
 * Lifecycle States as per system-spec.md
 */
const STATES = {
  INIT: "INIT",
  PROCESSING: "PROCESSING",
  EXECUTING: "EXECUTING",
  LOGGING: "LOGGING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
};

/**
 * Robust JSON parser with auto-bracket repair for truncated LLM responses.
 */
function repairAndParseJson(raw) {
  if (!raw || typeof raw !== "string") return null;
  let str = raw.trim();

  // Strip TRUNCATED boundary guard if present
  str = str.replace(/\n?\.\.\.\[TRUNCATED BY BOUNDARY GUARD\]/g, "");

  // Strip markdown fences
  const codeBlockMatch = str.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch) {
    str = codeBlockMatch[1].trim();
  } else {
    str = str
      .replace(/^```(?:json|JSON)?\s*\n?/, "")
      .replace(/\n?```\s*$/, "")
      .trim();
  }

  // Find first {
  const firstBrace = str.indexOf("{");
  if (firstBrace === -1) return null;
  str = str.slice(firstBrace);

  // 1. Direct parse attempt
  try {
    return JSON.parse(str);
  } catch (_) {}

  // Strip line comments & block comments that LLMs sometimes insert
  str = str.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

  // Clean LLM ellipses (dots) that break JSON syntax
  str = str.replace(/,\s*\.\.\.\s*(?=[}\]])/g, "");
  str = str.replace(/(?<=[{\[])\s*\.\.\.\s*,?/g, "");
  str = str.replace(/,\s*\.\.\./g, "");
  str = str.replace(/\.\.\./g, "");
  str = str.replace(/,\s*([}\]])/g, "$1");

  try {
    return JSON.parse(str);
  } catch (_) {}

  // 2. Regex matching attempt
  const match = str.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      return JSON.parse(match[0]);
    } catch (_) {}
  }

  // 3. Auto-balancer & structure repair for truncated JSON
  let inString = false;
  let escape = false;
  let cleaned = "";
  const stack = [];

  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (escape) {
      escape = false;
      cleaned += char;
      continue;
    }
    if (char === "\\") {
      escape = true;
      cleaned += char;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      cleaned += char;
      continue;
    }
    if (inString) {
      cleaned += char;
      continue;
    }

    // Outside string
    if (char === "{" || char === "[") {
      stack.push(char);
      cleaned += char;
    } else if (char === "}") {
      if (stack.length && stack[stack.length - 1] === "{") {
        stack.pop();
        cleaned += char;
      } else if (stack.length && stack[stack.length - 1] === "[") {
        // LLM emitted '}' while inside array '[' -> close array first
        stack.pop();
        cleaned += "]";
        if (stack.length && stack[stack.length - 1] === "{") {
          stack.pop();
          cleaned += "}";
        }
      }
    } else if (char === "]") {
      if (stack.length && stack[stack.length - 1] === "[") {
        stack.pop();
        cleaned += char;
      } else if (stack.length && stack[stack.length - 1] === "{") {
        // LLM emitted ']' while inside object '{' -> close object first
        stack.pop();
        cleaned += "}";
        if (stack.length && stack[stack.length - 1] === "[") {
          stack.pop();
          cleaned += "]";
        }
      }
    } else {
      cleaned += char;
    }
  }

  // If truncated inside string, close the quote
  if (inString) {
    cleaned += '"';
  }

  // Clean trailing incomplete tokens before closing (e.g. trailing comma or `"key": ` without value)
  cleaned = cleaned.replace(/,\s*$/g, "");
  cleaned = cleaned.replace(/(?:,\s*)?"[^"]*"\s*:\s*$/g, "");
  cleaned = cleaned.replace(/,\s*$/g, "");

  // Recompute accurate unclosed bracket stack on cleaned string
  const finalStack = [];
  inString = false;
  escape = false;
  for (let i = 0; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (c === "\\") {
      escape = true;
      continue;
    }
    if (c === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (c === "{" || c === "[") finalStack.push(c);
      else if (
        c === "}" &&
        finalStack.length &&
        finalStack[finalStack.length - 1] === "{"
      )
        finalStack.pop();
      else if (
        c === "]" &&
        finalStack.length &&
        finalStack[finalStack.length - 1] === "["
      )
        finalStack.pop();
    }
  }

  // Strip trailing commas before closing brackets
  cleaned = cleaned.replace(/,\s*([}\]])/g, "$1").replace(/,\s*$/, "");

  // Close remaining brackets in reverse order
  while (finalStack.length > 0) {
    const last = finalStack.pop();
    if (last === "{") cleaned += "}";
    else if (last === "[") cleaned += "]";
  }

  cleaned = cleaned.replace(/,\s*([}\]])/g, "$1");

  try {
    return JSON.parse(cleaned);
  } catch (err) {
    // Aggressive cleanup: progressively drop to the last valid closing bracket
    let lastValidIdx = Math.max(
      cleaned.lastIndexOf("}"),
      cleaned.lastIndexOf("]"),
    );
    while (lastValidIdx > 0) {
      let sub = cleaned.slice(0, lastValidIdx + 1);
      if (!sub.endsWith("}")) sub += "}";
      try {
        return JSON.parse(sub);
      } catch (_) {
        lastValidIdx = Math.max(
          cleaned.lastIndexOf("}", lastValidIdx - 1),
          cleaned.lastIndexOf("]", lastValidIdx - 1),
        );
      }
    }
    throw err;
  }
}

/**
 * NexusEngine - Core Orchestrator for the Human-AI Nexus Framework.
 */
class NexusEngine {
  // ⚡ OPTIMIZATION: Static caches shared across all NexusEngine instances
  // Persists across 100 sandbox projects within the same process
  static _globalMemoryCache = null;
  static _globalMemoryCacheExpiry = 0;
  static _skillContentCache = null;

  getEngineRoot() {
    let currentDir = path.resolve(this.rootPath);
    while (currentDir !== path.parse(currentDir).root) {
      if (
        fs.existsSync(path.join(currentDir, "agent", "core", "NexusEngine.js"))
      ) {
        return currentDir;
      }
      currentDir = path.resolve(currentDir, "..");
    }
    return path.resolve(process.cwd());
  }

  constructor(config = {}) {
    this.rootPath = config.rootPath || process.cwd();
    this.readOnly = Boolean(config.readOnly);
    this.outputDir = config.outputDir || null;
    // Flag VRAM guard: false → jangan warm-up LLM lokal di initRedis().
    this.preloadModel = config.preloadModel !== false;

    const possibleNexusPath = path.join(this.rootPath, "nexus");
    this.nexusDataPath = fs.pathExistsSync(possibleNexusPath)
      ? possibleNexusPath
      : this.rootPath;

    const hasDocsFolder = fs.pathExistsSync(
      path.join(this.nexusDataPath, "docs"),
    );
    const docsBase = hasDocsFolder
      ? path.join(this.nexusDataPath, "docs")
      : this.nexusDataPath;

    // 🛡️ INTERNAL RESOURCE PATHS
    const engineBase = path.join(__dirname, "..");
    this.agentPath = path.join(engineBase, "prompts");
    this.skillPath = path.join(engineBase, "workflows");

    if (!fs.existsSync(this.agentPath)) {
      this.agentPath = path.join(this.nexusDataPath, "agent", "prompts");
      this.skillPath = path.join(this.nexusDataPath, "workflow");
    }

    // 📂 PROJECT DATA PATHS
    this.auditPath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "memory",
      "raw",
      "audits",
    );
    this.logPath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "logs",
    );
    this.planningPath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "planning",
    );
    this.recordsPath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "memory",
      "operational",
      "records",
    );
    this.summaryPath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "memory",
      "raw",
      "reports",
    );
    this.knowledgePath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "memory",
      "distilled",
    );
    this.algorithmsPath = CoreUtils.resolvePath(
      this.rootPath,
      this.nexusDataPath,
      docsBase,
      "algorithms",
    );

    this.architect = new LaravelArchitect(this.rootPath);
    this.activeAgents = new Set();
    this.skillRegistry = {};
    this.memory = [];
    this.metrics = {};
    this.state = STATES.INIT;

    this.modifier = new Modifier(this.rootPath);
    this.memoryPipeline = new MemoryPipeline(
      this.rootPath,
      this.knowledgePath,
      this.auditPath,
      this.planningPath,
    );
    this.tddValidator = new TDDValidator(this.rootPath);
    this.tddScaffolder = new TDDScaffolder(this.rootPath);
    this.assetEngine = new AssetEngine(this.rootPath);
    this.validator = new Validator(this.rootPath);
    this.bugHunter = new BugHunter(this.rootPath);
    // FIX #07 — Komponen mahal/jarang dipakai TIDAK diinstansiasi di constructor
    // Gunakan lazy getter di bawah class: designer, a11yScanner, queryOptimizer,
    // worktreeManager, evolutionPiper, native
    this.schemaValidator = new SchemaValidator(this.rootPath);
    this.rcAnalyzer = new RootCauseAnalyzer();
    this.machinist = new Machinist(this.rootPath, this.tddScaffolder);
    this.distiller = new Distiller(this.knowledgePath);
    this.decisionEngine = new DecisionEngine();
    this.parallel = ParallelRunner;

    this.currentAudit = null;
    this.currentPlan = null;
    this.activeRack = null;
    const effectiveLogRoot = this.readOnly
      ? this.outputDir || path.join(os.tmpdir(), "nexus-audit-readonly-logs")
      : this.rootPath;
    this.orchestrator = new Orchestrator(this.rootPath, {
      readOnly: this.readOnly,
      outputDir: effectiveLogRoot,
    });
    this.redisConnected = false;
    this.ollamaAvailable = false;

    this.logger = new Logger(effectiveLogRoot);
    this.memoryGovernor = new MemoryGovernor(this.rootPath);
    this.currentCorrelationId = `CORR-${Date.now()}`;
    this.resourceMonitor = new ResourceMonitor();
    this.sandbox = new SandboxExecutor();
    this.semanticEngine = new SemanticEngine(this.knowledgePath);
    this.localAI = localAI;
    this.agentRegistry = AgentRegistry;

    // 🧠 OBSIDIAN VAULT BRIDGE — Read-only knowledge integration
    this.obsidianBridge = new ObsidianBridge(this.rootPath);
    if (this.obsidianBridge.isActive()) {
      this.log(
        `🔗 Obsidian Vault connected: ${this.obsidianBridge.vaultPath}`,
        "info",
      );
      // Pass all configured vault read sources to SemanticEngine for dual-source indexing & graph
      const addedPaths = new Set();
      for (const sourceKey of Object.keys(
        this.obsidianBridge.readSources || {},
      )) {
        const resolved = this.obsidianBridge.resolveSource(sourceKey);
        if (resolved && !addedPaths.has(resolved)) {
          addedPaths.add(resolved);
          this.semanticEngine.addAdditionalPath(resolved);
        }
      }
    }

    // 🧠 Index .agents/skills for RAG-based architectural knowledge retrieval
    const engineSkillsDir = path.join(
      this.getEngineRoot(),
      ".agents",
      "skills",
    );
    if (fs.existsSync(engineSkillsDir)) {
      this.semanticEngine.addAdditionalPath(engineSkillsDir);
    }

    // Initialize Specialized Phases
    this.auditPhase = new AuditPhase(this);
    this.planningPhase = new PlanningPhase(this);
    this.implementationPhase = new ImplementationPhase(this);
    this.executionPhase = new ExecutionPhase(this);
    this.knowledgePhase = new KnowledgePhase(this);

    this.initRedis().catch((err) =>
      this.log(`⚠️ Redis init error: ${err.message}`, "warning"),
    );
  }

  // FIX #07 — Lazy-init getters: komponen hanya dibuat saat pertama kali diakses
  get designer() {
    if (!this._designer) this._designer = new Designer();
    return this._designer;
  }
  get a11yScanner() {
    if (!this._a11yScanner)
      this._a11yScanner = new AccessibilityScanner(this.rootPath);
    return this._a11yScanner;
  }
  get queryOptimizer() {
    if (!this._queryOptimizer)
      this._queryOptimizer = new QueryOptimizer(this.rootPath);
    return this._queryOptimizer;
  }
  get worktreeManager() {
    if (!this._worktreeManager)
      this._worktreeManager = new WorktreeManager(this.rootPath);
    return this._worktreeManager;
  }
  get evolutionPiper() {
    if (!this._evolutionPiper) this._evolutionPiper = new EvolutionPiper(this);
    return this._evolutionPiper;
  }
  get native() {
    if (!this._native) this._native = new NativeBridge(this.rootPath);
    return this._native;
  }
  get typeSafeValidator() {
    if (!this._typeSafeValidator) {
      this._typeSafeValidator = new TypeSafeValidator({ logger: this });
    }
    return this._typeSafeValidator;
  }

  async initRedis() {
    try {
      await redis.connect();
      this.redisConnected = true;
      this.log("✅ Redis connected.", "success");
    } catch (e) {
      this.log(
        `⚠️ Redis unavailable: ${e.message}. Running in file-only mode.`,
        "warning",
      );
    }

    // 🔧 VRAM GUARD — warm-up model lokal hanya jika diminta. checkAvailability()
    // memuat model penuh ke VRAM/GPU; proses lama yang tidak pernah inferensi
    // (office server) atau yang dibuat berulang (engine sandbox per-project)
    // tidak boleh menahan salinan model idle. LocalIntelligence tetap lazy-load
    // lewat generate() → checkAvailability() saat pertama kali dibutuhkan.
    if (this.preloadModel) {
      try {
        await localAI.checkAvailability();
        this.ollamaAvailable = true;
      } catch (e) {
        this.log(
          `⚠️ Ollama unavailable: ${e.message}. AI features disabled.`,
          "warning",
        );
      }
    }
  }

  setRack(rackName) {
    if (rackName) {
      this.activeRack = rackName;
      this.log(`🎯 Engine Focus Shifted to Rack: ${rackName}`, "info");
    }
  }

  async discoverSkills() {
    this.log("📚 Discovering Skill Registry...", "info");
    const scanDir = async (dir, prefix = "") => {
      if (!(await fs.pathExists(dir))) return;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await scanDir(
            fullPath,
            prefix ? `${prefix}/${entry.name}` : entry.name,
          );
        } else if (entry.name === "SKILL.md" || entry.name.endsWith(".md")) {
          const category = prefix || "uncategorized";
          if (!this.skillRegistry[category]) this.skillRegistry[category] = [];
          // Handle special SKILL.md convention from skills-lock.json
          const skillName =
            entry.name === "SKILL.md"
              ? prefix.split("/").pop()
              : entry.name.replace(".md", "");
          if (!this.skillRegistry[category].includes(skillName)) {
            this.skillRegistry[category].push(skillName);
          }
        }
      }
    };
    await scanDir(this.skillPath);

    // Load skills from .agents/skills (e.g. from skills-lock.json)
    const agentSkillsPath = path.join(this.rootPath, ".agents", "skills");
    if (await fs.pathExists(agentSkillsPath)) {
      await scanDir(agentSkillsPath, "external-skills");
    }

    return this.skillRegistry;
  }

  async discoverAgents() {
    this.log("🤖 Discovering Agent Registry...", "info");
    const agentRegistry = {};
    const scanDir = async (dir, prefix = "") => {
      if (!(await fs.pathExists(dir))) return;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await scanDir(
            fullPath,
            prefix ? `${prefix}/${entry.name}` : entry.name,
          );
        } else if (entry.name.endsWith(".md")) {
          const category = prefix || "uncategorized";
          if (!agentRegistry[category]) agentRegistry[category] = [];
          agentRegistry[category].push(entry.name.replace(".md", ""));
        }
      }
    };
    await scanDir(this.agentPath);
    return agentRegistry;
  }

  async readMemory() {
    this.log("🧠 Accessing Memory HUB...", "info");

    // ⚡ OPTIMIZATION: Use cached memory if available and fresh (within 10 minutes)
    // Avoids 100× redundant vault scans + fast-glob during sandbox runs
    if (
      NexusEngine._globalMemoryCache &&
      Date.now() < NexusEngine._globalMemoryCacheExpiry
    ) {
      this.memory = NexusEngine._globalMemoryCache;
      this.log(
        `   ⚡ Memory loaded from cache (${this.memory.lessons.length} lessons)`,
        "success",
      );
      return this.memory;
    }

    try {
      const sessionPath = path.join(
        this.rootPath,
        "memory",
        "short_term",
        "sessions",
      );
      await fs.ensureDir(sessionPath);
      await fs.ensureDir(this.knowledgePath);
      const records = await fs.readdir(sessionPath);

      // 🧠 OBSIDIAN BRIDGE: Merge local + vault knowledge files
      let allLessons = [];
      if (this.obsidianBridge.isActive()) {
        const merged = await this.obsidianBridge.getMergedFiles(
          this.knowledgePath,
          "knowledge",
          ["NEXUS_HUB_INDEX.md", "NEXUS_NEURAL_MAP.md"],
        );
        allLessons = merged;
        this.log(
          `   🔗 Vault merge: ${merged.filter((f) => f.source === "obsidian-vault").length} vault + ${merged.filter((f) => f.source === "local").length} local files`,
          "info",
        );
      } else {
        const fg = require("fast-glob");
        const localFiles = await fg("**/*.{md,MD}", {
          cwd: this.knowledgePath.replace(/\\/g, "/"),
          ignore: ["NEXUS_HUB_INDEX.md", "NEXUS_NEURAL_MAP.md"],
          onlyFiles: true,
        });
        allLessons = localFiles.map((f) => ({
          file: f,
          fullPath: path.join(this.knowledgePath, f),
          source: "local",
        }));
      }

      const semanticIndex = {};
      const lessonNames = [];
      for (const entry of allLessons) {
        const tags = await this.getSemanticTags(entry.fullPath);
        tags.forEach((tag) => {
          if (!semanticIndex[tag]) semanticIndex[tag] = [];
          semanticIndex[tag].push(entry.file);
        });
        lessonNames.push(entry.file);
      }
      this.memory = {
        pastCycles: records.length,
        lessons: lessonNames,
        semanticIndex: semanticIndex,
      };
      this.log(
        `✅ Memory loaded: ${lessonNames.length} lessons indexed.`,
        "success",
      );

      // Cache for subsequent projects (10 min TTL)
      NexusEngine._globalMemoryCache = this.memory;
      NexusEngine._globalMemoryCacheExpiry = Date.now() + 600000;
    } catch (e) {
      this.log(`⚠️ Memory access issue: ${e.message}.`, "warning");
      this.memory = { pastCycles: 0, lessons: [], semanticIndex: {} };
    }
    return this.memory;
  }

  async getSemanticTags(filePath) {
    try {
      const content = await fs.readFile(filePath, "utf8");
      const regex =
        />\s*\*\*METADATA\s*\(NEXUS\s*SEMANTIC\s*TAGS\)\*\*:\s*\[(.*?)\]/gi;
      const matches = [...content.matchAll(regex)];
      const tags = new Set();
      for (const match of matches) {
        if (match[1]) {
          match[1].split(",").forEach((t) => tags.add(t.trim().toLowerCase()));
        }
      }
      return Array.from(tags);
    } catch (e) {}
    return [];
  }

  async searchKnowledge(query, topK = 5) {
    try {
      const results = await this.semanticEngine.search(query, topK);
      if (results.length > 0) return results.map((r) => r.file);
    } catch (e) {
      this.log(`⚠️ Vector search failed: ${e.message}`, "warning");
    }
    if (!this.memory.semanticIndex) await this.readMemory();
    return this.memory.semanticIndex[query.toLowerCase()] || [];
  }

  async searchKnowledgeGraph(query, options = {}) {
    try {
      return await this.semanticEngine.searchWithGraph(query, options);
    } catch (e) {
      this.log(`⚠️ Graph search failed: ${e.message}`, "warning");
      return { query, seeds: [], connectedNotes: [], graphContextString: "" };
    }
  }

  async searchKnowledgeHyde(query, options = {}) {
    try {
      return await this.semanticEngine.searchWithHyDE(query, options);
    } catch (e) {
      this.log(`⚠️ HyDE search failed: ${e.message}`, "warning");
      return [];
    }
  }

  async searchKnowledgeCrag(query, options = {}) {
    try {
      return await this.semanticEngine.searchWithCrag(query, options);
    } catch (e) {
      this.log(`⚠️ CRAG search failed: ${e.message}`, "warning");
      return {
        query,
        confidenceScore: 0,
        cragAction: "FALLBACK",
        documents: [],
        finalContext: "",
      };
    }
  }

  async loadAgent(agentName) {
    const findAgent = async (dir) => {
      if (!dir || !(await fs.pathExists(dir))) return null;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const res = path.resolve(dir, entry.name);
        if (entry.isDirectory()) {
          const found = await findAgent(res);
          if (found) return found;
        } else if (entry.name === `${agentName}.md`) {
          return res;
        }
      }
      return null;
    };
    const filePath = await findAgent(this.agentPath);
    if (filePath) {
      this.activeAgents.add(agentName);
      return await fs.readFile(filePath, "utf8");
    }
    throw new Error(`Agent ${agentName} not found.`);
  }

  log(message, type = "info") {
    const colors = {
      info: "\x1b[36m",
      success: "\x1b[32m",
      warning: "\x1b[33m",
      error: "\x1b[31m",
      reset: "\x1b[0m",
    };
    console.log(`${colors[type]}${message}${colors.reset}`);
    const level =
      type.toUpperCase() === "SUCCESS" ? "INFO" : type.toUpperCase();
    this.logger
      .log(
        "orchestration",
        level,
        "NexusEngine",
        "N/A",
        "SYSTEM_LOG",
        message,
        0,
        {},
        this.currentCorrelationId,
      )
      .catch(() => {});
  }

  // Modularized Delegation Methods
  async audit(targetPath = this.rootPath, options = {}) {
    return await this.auditPhase.run({
      targetPath,
      readOnly: this.readOnly,
      outputDir: this.outputDir,
      ...options,
    });
  }

  /**
   * 🛡️ Jembatan Guard->Nalar (OPT-IN, default OFF). Setelah fase guard deterministik
   * menuntaskan kerjanya, sadap KEPUTUSAN guard yang fired/dimatikan user ke nalar
   * model ASLI (task "reasoning_nalar" — sudah di-whitelist), tulis ke Think Stream
   * + blok Nalar Guard di Thought Note. Hemat Vega 8: hanya saat NEXUS_GUARD_NALAR=1,
   * maks 5 guard/run, fail-soft. Guard-nya tetap deterministik — ini lapisan penjelasan.
   */
  async _narrateGuardNalar() {
    if (process.env.NEXUS_GUARD_NALAR !== "1") return;
    const t = this._r2Think;
    if (!t || !t.dir || !localAI?.generate) return;
    const GReg = require("./guards/registry");
    const picks = GReg.notable()
      .filter((e) => e.fired || e.skipped)
      .slice(0, 5);
    if (!picks.length) return;
    const lines = [];
    for (const e of picks) {
      try {
        const meta = GReg.meta(e.id) || {};
        const raw = await localAI.generate(
          t.RN.buildGuardNalarPrompt({
            id: e.id,
            domain: e.domain || meta.domain,
            description: meta.description,
            fired: e.fired,
            skipped: e.skipped,
            notes: e.notes,
          }),
          "reasoning_nalar",
          t.RN.NALAR_SYSTEM,
          { expectJson: false },
        );
        const clean = t.RN.sanitizeNalar(raw);
        if (!clean) continue;
        const tag = e.skipped ? "OFF" : "ON";
        lines.push({ id: e.id, tag, text: clean });
        // 🧬 Flywheel (WS b): pancarkan nalar guard jadi pasangan TERSTRUKTUR ke
        // logs/guard-telemetry/pairs.jsonl → dibaca ScannerDatasetExtractor
        // (sumber C). Blok ini HANYA jalan di balik NEXUS_GUARD_NALAR=1 (default
        // OFF, guard L802), jadi run default tidak menulis apa pun (byte-identical).
        try {
          const metaG = GReg.meta(e.id) || {};
          const pairPath = path.join(
            this.rootPath || process.cwd(),
            "logs",
            "guard-telemetry",
            "pairs.jsonl",
          );
          fs.mkdirSync(path.dirname(pairPath), { recursive: true });
          fs.appendFileSync(
            pairPath,
            JSON.stringify({
              ts: new Date().toISOString(),
              project: t.project,
              pipeline: "guard-nalar",
              guard: e.id,
              domain: e.domain || metaG.domain || "guard",
              tag,
              nalar: String(clean).slice(0, 1200),
              rule: metaG.description || "",
              source: "guard-nalar",
              key: `${e.id}|${t.stamp}`,
            }) + "\n",
          );
        } catch {
          /* penulisan pairs best-effort — tak pernah menjatuhkan run */
        }
        t.RN.appendThink({
          dir: t.dir,
          project: t.project,
          stamp: t.stamp,
          line: t.RN.thinkLine({
            at: new Date(),
            event: "guard_nalar",
            detail: `🛡️[${tag}] ${e.id} — ${clean}`,
          }),
        });
      } catch (eGN) {
        this.log(
          `   ⚠️ Guard-nalar dilewati (${e.id}): ${String(eGN.message).slice(0, 80)}`,
          "warning",
        );
      }
    }
    const n = this._r2Note;
    if (lines.length && n && this.obsidianBridge?.isActive?.()) {
      try {
        n.envelope.guardNalar = lines;
        const noteMd = t.RN.renderNote({
          envelope: n.envelope,
          trail: n.trail,
          projectName: n.projectName,
          savedAt: new Date().toISOString(),
        });
        if (noteMd)
          await this.obsidianBridge.saveRewrite(
            `NEXUS_THOUGHT_${n.projectName}__${n.stamp}`,
            noteMd,
            "Reasoning/Thoughts",
          );
      } catch {
        /* re-render note best-effort */
      }
    }
  }

  async plan(auditReport) {
    return await this.planningPhase.run(auditReport);
  }

  async implement() {
    return await this.implementationPhase.run();
  }

  async execute(plan) {
    return await this.executionPhase.run(plan);
  }

  async verify(plan) {
    return await this.executionPhase.verify(plan);
  }

  async cleanCodeAndVerify(projectPath = this.rootPath) {
    return await this.executionPhase.cleanCodeAndVerify(projectPath);
  }

  async harvest(sourcePath) {
    return await this.knowledgePhase.harvest(sourcePath);
  }

  async distill() {
    return await this.knowledgePhase.run();
  }

  async updateStatus() {
    return await this.knowledgePhase.updateStatus();
  }

  // TypeSafe Evaluation Gate Methods (fail-open)
  async validateBlueprint(blueprint, options) {
    return await this.typeSafeValidator.validateBlueprint(blueprint, options);
  }

  async validateMigrationOutput(logText, options) {
    return await this.typeSafeValidator.validateMigrationOutput(
      logText,
      options,
    );
  }

  async routeSkill(task, skills) {
    return await this.typeSafeValidator.routeSkill(task, skills);
  }

  async scoreSample(sample) {
    return await this.typeSafeValidator.scoreSample(sample);
  }

  // FIX #17 — Global timeout 90 menit per cycle (ditingkatkan untuk local AI generation)
  // Jika audit/planning/execution hang (Ollama lambat dll), cycle di-abort otomatis
  async runCycle(options = {}) {
    const CYCLE_TIMEOUT_MS = 90 * 60 * 1000; // 90 menit
    const cyclePromise = this._doRunCycle(options);
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(
        () =>
          reject(
            new NexusError(
              "TIMEOUT",
              "Cycle exceeded 90 minutes — aborting to prevent permanent hang",
            ),
          ),
        CYCLE_TIMEOUT_MS,
      ),
    );
    return Promise.race([cyclePromise, timeoutPromise]);
  }

  async _doRunCycle(options = {}) {
    const startTime = Date.now();
    this.state = STATES.INIT;
    this.log(`\n--- Nexus Engine: Modularized Cycle Start ---`, "info");

    try {
      this.state = STATES.PROCESSING;
      await this.discoverSkills();
      await this.readMemory();

      require("./guards/registry").resetNotable();
      await this.blueprintApp(options);

      const report = await this.audit(this.rootPath, options);
      const plan = await this.plan(report);

      this.state = STATES.EXECUTING;
      await this.implement();
      await this.execute(plan);

      const r3Verdict = await this.cleanCodeAndVerify();
      // 🧾 R3 SURFACING (catat-saja / fail-soft): verdict agregat dibaca, TIDAK
      // mengubah keputusan — siklus tetap jalan seperti sedia kala. r3Verdict
      // adalah kontrak EvaluationResult (null bila flag OFF / gate tak jalan);
      // diproyeksikan via readinessFromGate agar SATU formula "siap" (reuse isReady).
      let readiness = null;
      if (r3Verdict) {
        const EG = require("./evaluation/EvaluationGate");
        readiness =
          EG.readinessFromGate(r3Verdict) || this.lastReadiness || null;
      } else {
        readiness = this.lastReadiness || null;
      }
      if (readiness && readiness.ready === false) {
        this.log(
          `   🧾 [R3] App belum sepenuhnya SIAP (status=${readiness.status}; gagal=${
            (readiness.failedCriteria || []).join(",") || "-"
          }; tanpa-bukti=${
            (readiness.unknownCriteria || []).join(",") || "-"
          }) — dicatat, siklus tak digagalkan.`,
          "warning",
        );
      }
      // 🛡️ Nalar keputusan guard (opt-in) — setelah semua fase guard selesai.
      await this._narrateGuardNalar();

      const cycleID = `CYCLE-${Date.now()}`;
      this.state = STATES.LOGGING;
      await this.verify(plan);
      await this.record(cycleID);

      this.state = STATES.COMPLETED;
      await this.generateCycleSummary(cycleID);
      this.log(
        `\n--- Nexus Engine: Cycle Complete (${Date.now() - startTime}ms) ---`,
        "info",
      );
    } catch (error) {
      this.state = STATES.FAILED;
      const nexusErr =
        error instanceof NexusError
          ? error
          : new NexusError("RUNTIME", error.message);
      this.log(`❌ Engine Critical Failure: ${nexusErr.message}`, "error");
      await this.logError(nexusErr);
    }
  }

  async _preloadSkillContents(skillNames) {
    if (NexusEngine._skillContentCache) return NexusEngine._skillContentCache;

    const cache = {};
    const engineRoot = this.getEngineRoot();
    for (const name of skillNames) {
      const skillPath = path.join(
        engineRoot,
        ".agents",
        "skills",
        name,
        "SKILL.md",
      );
      if (await fs.pathExists(skillPath)) {
        cache[name] = await fs.readFile(skillPath, "utf8");
      }
    }
    NexusEngine._skillContentCache = cache;
    this.log(
      `   ⚡ Preloaded ${Object.keys(cache).length}/${skillNames.length} skill contents into memory cache.`,
      "info",
    );
    return cache;
  }

  async blueprintApp(options = {}) {
    this.log(`🏗️ Phase 0.5: Blueprint & Scaffolding...`, "info");
    const readmePath = path.join(this.rootPath, "README.md");
    const blueprintPath = path.join(this.rootPath, "NEXUS_BLUEPRINT.json");

    const projectName = path.basename(this.rootPath);
    const globalCacheDir = path.join(
      this.getEngineRoot(),
      "memory",
      "operational",
      "blueprints",
    );
    const cachePath = path.join(globalCacheDir, `${projectName}.json`);

    let readmeContent = "";
    if (await fs.pathExists(readmePath)) {
      readmeContent = await fs.readFile(readmePath, "utf8");
    }

    const isNexusManaged =
      readmeContent.includes("Generated by Nexus") ||
      readmeContent.includes("Laravel") ||
      (options && options.isNewProject);
    if (!isNexusManaged) return;

    // FIX: Skip blueprint generation for the Nexus framework itself
    // Nexus is a Node.js AI framework, not a Laravel app — generating
    // Laravel migrations/seeders for it causes hallucinated output.
    const packageJsonPath = path.join(this.rootPath, "package.json");
    if (await fs.pathExists(packageJsonPath)) {
      try {
        const pkg = await fs.readJson(packageJsonPath);
        if (pkg.name === "nexus" || pkg.name === "nexus-ai") {
          this.log(
            `   ⏭️  Skipping blueprint generation — Nexus framework detected (not a Laravel target).`,
            "info",
          );
          return;
        }
      } catch (_) {}
    }

    // ⚡ SMART CACHE: Skip LLM generation if cached blueprint exists and README has not changed
    const readmeHash = crypto
      .createHash("md5")
      .update(readmeContent)
      .digest("hex");
    if (!options.forceRegen) {
      let cached = null;
      if (await fs.pathExists(cachePath)) {
        try {
          cached = await fs.readJson(cachePath);
        } catch (_) {}
      }

      // Fallback: check Obsidian Vault cache if local cache missed
      if (
        (!cached || cached._readmeHash !== readmeHash) &&
        this.obsidianBridge &&
        this.obsidianBridge.vaultPath
      ) {
        const vaultCachePaths = [
          path.join(
            this.obsidianBridge.vaultPath,
            "chace nexus",
            "V1",
            "blueprints",
            `${projectName}.json`,
          ),
          path.join(
            this.obsidianBridge.vaultPath,
            "chace nexus",
            "blueprints",
            `${projectName}.json`,
          ),
          path.join(
            this.obsidianBridge.vaultPath,
            "NEXUS AI",
            "BLUEPRINT",
            "100 project",
            `${projectName}.json`,
          ),
        ];
        for (const vPath of vaultCachePaths) {
          if (await fs.pathExists(vPath)) {
            try {
              const vCached = await fs.readJson(vPath);
              if (
                vCached &&
                (vCached._readmeHash === readmeHash ||
                  (vCached.models && vCached.schema))
              ) {
                cached = vCached;
                cached._readmeHash = readmeHash;
                await fs.ensureDir(globalCacheDir);
                await fs.writeJson(cachePath, cached, { spaces: 2 });
                this.log(
                  `   🏛️ Blueprint restored from Obsidian Vault cache for ${projectName}.`,
                  "success",
                );
                break;
              }
            } catch (_) {}
          }
        }
      }

      if (
        cached &&
        cached._readmeHash === readmeHash &&
        cached.models &&
        cached.schema
      ) {
        this.log(
          `   ⚡ Blueprint cache HIT for ${projectName} (README unchanged) — skipping regeneration.`,
          "success",
        );
        // D2: normalisasi access_control in-memory saat dibaca tanpa menimpa cache global.
        const runtimeBlueprint = JSON.parse(JSON.stringify(cached));
        blueprintAccessControlGuard.run(
          { blueprint: runtimeBlueprint, projectName, readmeContent },
          { log: (m) => this.log(m, "info") },
        );
        await fs.writeJson(blueprintPath, runtimeBlueprint, { spaces: 2 });

        // 🧠 Sync cached blueprint to Obsidian Vault (100 project & new)
        if (this.obsidianBridge && this.obsidianBridge.isActive()) {
          await this.obsidianBridge.saveBlueprint(projectName, cached, {
            readmeContent,
            isSandboxProject: true,
          });
        }
        return;
      }
    }

    if (await fs.pathExists(blueprintPath)) {
      this.log(
        `   🔄 Blueprint regeneration started for ${projectName}...`,
        "info",
      );
    }

    // 🌐 GRAPHRAG & SEMANTIC RAG: Retrieve connected architectural patterns & skills
    let graphContextSection = "";
    try {
      if (this.semanticEngine) {
        if (!this.semanticEngine.graphEngine.isBuilt) {
          await this.semanticEngine.buildGraphOnly();
        }
        const graphQuery = `${projectName} ${readmeContent.slice(0, 300)}`;
        const graphResult = await this.searchKnowledgeGraph(graphQuery, {
          topK: 3,
          maxHops: 1,
          maxNeighborsPerSeed: 3,
          maxTotalChars: 2500,
        });

        if (graphResult && graphResult.graphContextString) {
          this.log(
            `   🌐 GraphRAG: Injected ${graphResult.seeds.length} seed notes & ${graphResult.connectedNotes.length} relational notes from Obsidian Vault.`,
            "info",
          );
          graphContextSection = `\n${graphResult.graphContextString}\n\n`;
        }

        // 📚 SEMANTIC RAG: Supplement with relevant architectural skills and schema patterns
        if (graphContextSection.length < 1500) {
          const semanticHits = await this.semanticEngine.search(
            `${projectName} architecture tall stack schema routes`,
            3,
          );
          if (semanticHits && semanticHits.length > 0) {
            let extraRagText = "";
            for (const hit of semanticHits) {
              if (hit.fullPath && (await fs.pathExists(hit.fullPath))) {
                const fileContent = await fs.readFile(hit.fullPath, "utf8");
                const snippet = fileContent.slice(0, 600).trim();
                extraRagText += `\n[Pattern: ${path.basename(hit.fullPath)}]\n${snippet}\n`;
              }
            }
            if (extraRagText) {
              graphContextSection += `\n### Architectural Reference Patterns (RAG):\n${extraRagText}\n\n`;
              this.log(
                `   📚 Semantic RAG: Injected ${semanticHits.length} architectural reference patterns into prompt.`,
                "info",
              );
            }
          }
        }
      }
    } catch (graphErr) {
      this.log(
        `   ⚠️ RAG context retrieval skipped: ${graphErr.message}`,
        "warning",
      );
    }

    const designRec = this.designer.recommend(`${projectName} ${readmeContent}`);
    const defaultHasAdmin = detectAdminPanelRequirement(projectName, readmeContent);
    const prompt = `You are a Senior Software Architect. We are building a Laravel TALL Stack application.
Analyze the following project README carefully (paying attention to the project name, description, and tags):

${readmeContent}
${graphContextSection}${domainHintsPrompt(projectName, readmeContent)}
Identify all the essential features this application MUST have based on its name, tags, and the architectural context above.
For a 100% complete web app, you must generate a comprehensive architecture.

CRITICAL ARCHITECTURAL RULES:
1. STRICTLY FORBIDDEN placeholder or generic names -- never output any of: "YourRealModelName", "ModelName", "your-real-component", "user-profile", "your-real-route", "ResourceController", "DomainSpecificModel", "FeatureController", "feature-manager", "feature-dashboard". Every <<TOKEN>> in the structure below is a SLOT you MUST replace with a real domain-specific name derived from the project "${projectName}"; never leave the literal "<<", ">>", "PrimaryModel", or "domain" anywhere in your output.
2. Tailor ALL models, livewire_components, migrations, seeders, and routes specifically to the domain of "${projectName}".
   Examples:
   - For personal-portfolio: models=["User", "PortfolioProject", "SkillTag"], livewire_components=["project-showcase", "skills-matrix", "contact-inquiry"]
   - For url-shortener-app: models=["User", "ShortUrl", "ClickStat"], schema ShortUrl={"short_code":"string:unique","original_url":"text","title":"string:nullable","clicks":"integer","user_id":"foreignId:constrained"} and ClickStat={"short_url_id":"foreignId:constrained","ip_address":"string:nullable","user_agent":"text:nullable"}, livewire_components=["url-shortener-box", "link-analytics-table"]
   - For todo-app-realtime: models=["User", "TodoItem", "Category"], livewire_components=["task-board", "task-input"]
   - For expense-tracker: models=["User", "Expense", "BudgetCategory"], livewire_components=["expense-summary-cards", "expense-entry-form"]
3. RELATIONSHIP COMPLETENESS (MANDATORY): every model referenced by a relationship — either as a schema value like "click_stats": "hasMany:ClickStat" / "author": "belongsTo:Author", OR as a "relationships[].target" — MUST ALSO appear in "models" AND have its own concrete "schema" entry (with at least a foreign key back to its parent plus timestamps). NEVER reference a model you did not define. Example: if ShortUrl has "click_stats": "hasMany:ClickStat", then "ClickStat" must be in models with schema {"short_url_id": "foreignId:constrained", "created_at": "datetime", "updated_at": "datetime"} and a create_click_stats_table migration.
4. FUNCTIONAL COLUMNS (MANDATORY — DO NOT COPY THE TEMPLATE): the columns shown under "<<PrimaryModel>>" in the JSON template below (title/description/user_id) are a SHAPE EXAMPLE, NOT the answer. Every primary model MUST carry the columns its core feature actually reads and writes — its identity/lookup key PLUS the value the feature operates on — in ADDITION TO (not instead of) descriptive fields. A primary model whose schema is ONLY title/description/user_id is an incomplete placeholder and will be rejected. Concrete minimums: url/short-link/redirect entity → "short_code": "string:unique" AND "original_url": "text" (+ "clicks": "integer" if it tracks analytics); todo/task → "completed": "boolean" or "status": "string"; expense/transaction → "amount": "decimal"; post/article → "slug": "string:unique" + "body": "text". Use the SAME column names as the rules above (short_code / original_url) so the generated model, migration, seeder and redirect route all agree.
5. ARCHITECTURE DEPTH (MANDATORY — a two-model blueprint is NOT a complete app): "models" MUST list at least 3 domain models BESIDES "User" (use the DOMAIN ENTITY HINTS above as starting candidates, renamed if you have a better domain word). Every domain model needs its own "schema" entry with at least 4 columns, of which at least 2 are domain-specific (NOT from the generic set title/description/user_id/is_active). Every model you list needs a create_<plural_table>_table migration, a <Model>Seeder and a <Model>Factory.
6. LIVEWIRE NAMING (MANDATORY): "livewire_components" MUST contain at least 3 components named after real SCREENS/ACTIONS of this app (e.g. "<entity>-table", "<entity>-form", "<entity>-detail", "<entity>-summary-cards"). It is FORBIDDEN for every component to end in "-manager" or "-dashboard" — that pattern is a template leftover, not a design. Routes must also cover the CRUD surface of the primary entity (index + create/edit), not just "/dashboard".
7. UI COLOR CALIBRATION: Tailor "ui_design_system.color_palette" to the domain (${designRec.industry}, neutral family "${designRec.neutralFamily}", look "${designRec.look}") using 60-30-10 balance (60% background/surface, 30% secondary/neutral, 10% single accent). Pick max 1 accent color (saturation < 80%), avoid generic AI purple/neon defaults unless requested by the domain, and ensure >=4.5:1 WCAG contrast between foreground/text and background/surface.

Output strictly JSON with this exact structure (do not add any other keys, explanation, or markdown):
{
  "project_name": "${projectName}",
  "models": ["User", "<<PrimaryModel>>"],
  "schema": {
    "User": {
      "name": "string",
      "email": "string:unique",
      "password": "text",
      "role": "string:default(user)"
    },
    "<<PrimaryModel>>": {
      "title": "string",
      "description": "text:nullable",
      "user_id": "foreignId:constrained"
    }
  },
  "migrations": ["create_users_table", "create_<<primary_models>>_table"],
  "livewire_components": ["<<domain>>-table", "<<domain>>-form", "<<domain>>-detail"],
  "seeders": ["UserSeeder", "<<PrimaryModel>>Seeder"],
  "factories": ["UserFactory", "<<PrimaryModel>>Factory"],
  "routes": ["/dashboard", "/<<domain-plural>>", "/<<domain-plural>>/create", "/<<domain-plural>>/{id}"],
  "pivot_tables": [],
  "relationships": [{"model": "User", "type": "hasMany", "target": "<<PrimaryModel>>"}],
  "middleware": ["auth", "verified", "throttle:60,1"],
  "api_endpoints": [
    {"method": "GET", "path": "/api/v1/<<domain-plural>>", "controller": "<<PrimaryModel>>Controller@index", "middleware": ["auth:sanctum"]},
    {"method": "POST", "path": "/api/v1/<<domain-plural>>", "controller": "<<PrimaryModel>>Controller@store", "middleware": ["auth:sanctum"]}
  ],
  "access_control": {
    "has_admin_panel": ${defaultHasAdmin},
    "admin_prefix": "${defaultHasAdmin ? "/admin" : ""}",
    "roles": {
      "admin": {
        "role": "admin",
        "access": {"admin_panel": ${defaultHasAdmin}},
        "permissions": {"*": ["view", "create", "update", "delete"]},
        "scope": {"*": "all"}
      },
      "user": {
        "role": "user",
        "access": {"admin_panel": false},
        "permissions": {"<<primary_models>>": ["view", "create"]},
        "scope": {"<<primary_models>>": "own"}
      }
    }
  },
  "security_policies": {
    "roles": ["admin", "user"],
    "permissions": ["manage-items", "view-dashboard"],
    "rate_limiting": {"api": "60,1", "auth": "5,1"},
    "middleware_map": {"/admin/*": ["auth", "role:admin"], "/dashboard": ["auth", "verified"]}
  },
  "async_jobs": [
    {"name": "ProcessDomainTask", "queue": "default", "retry": 3, "backoff": 60}
  ],
  "ui_design_system": {
    "color_palette": ${JSON.stringify({
      primary: designRec.light.primary,
      secondary: designRec.light.secondary,
      accent: designRec.light.accent,
      background: designRec.light.background,
      surface: designRec.light.surface,
      foreground: designRec.light.foreground,
    })},
    "typography": {"heading_font": "${designRec.fonts[0] || "Inter"}", "body_font": "${designRec.fonts[1] || designRec.fonts[0] || "Inter"}", "scale": "1.25"},
    "layout": "sidebar-main",
    "theme": "light",
    "component_style": "rounded-2xl shadow-sm border border-slate-200"
  }
}`;
    let blueprint = null;
    const MAX_BLUEPRINT_ATTEMPTS = 3;
    // 🧠 R2 CLOSED-LOOP (default ON pascapromosi 29 Okt; NEXUS_REASONING=0 = mati): retry membawa ERROR SEBELUMNYA
    // (prompt repair, dibatasi karakter) dan berhenti lebih awal saat fingerprint
    // kegagalan identik 2× — bukan mengulang prompt yang sama selama 3×226 detik.
    // Flag OFF → policy null → perilaku lama byte-identik.
    const r2RC = require("./reasoning/ReasoningContract");
    const r2RL = require("./reasoning/ReasoningLoop");
    const r2policy = r2RC.isEnabled()
      ? r2RL.createAttemptPolicy({
          taskId: projectName,
          maxAttempts: MAX_BLUEPRINT_ATTEMPTS,
        })
      : null;
    // 📏 R5 BenchMetrics — rekaman per-attempt HANYA saat dua flag ON
    // (NEXUS_BENCH=1 — tetap opt-in eksplisit; REASONING kini default ON). Pengukuran murni: tidak mengubah
    // satu pun keputusan loop; appendAttempt fail-soft, jadi catatan yang
    // gagal tulis tidak pernah menjatuhkan generasi blueprint.
    const r2BM = require("./reasoning/BenchMetrics");
    const benchOn = r2BM.isBenchEnabled();
    const benchRunT0 = Date.now();
    let benchFinalAttempt = 0;
    let benchLastPromptChars = 0;
    let benchGatePassed = false;
    const benchNote = (outcome, attempt, t0) => {
      if (!benchOn) return;
      r2BM.appendAttempt({
        project: projectName,
        attempt,
        outcome,
        seconds: Math.round((Date.now() - t0) / 100) / 10,
        promptChars: benchLastPromptChars,
        rssMB: Math.round(process.memoryUsage().rss / 1048576),
        ts: Date.now(),
      });
    };
    // ⏳ Think Stream — tiap event berpikir ditulis REAL-TIME ke markdown
    // (vault NEXUS Update/Reasoning bila aktif; fallback logs/thinking/).
    // Filosofi sama benchNote: observasi murni, tidak menyentuh satu pun
    // keputusan loop; gagal tulis → diam, pipeline lanjut (fail-soft).
    const r2RN = require("./reasoning/ReasoningNote");
    const thinkOn = r2RC.isEnabled();
    // Stempel waktu SATU run ini — dipakai menamai Stream & Thought Note agar tiap
    // run jadi file BARU (project yang sama di-run ulang menyimpan sejarah, tak
    // menimpa run sebelumnya). Format YYYYMMDD-HHMMSS, jam dinding lokal.
    const r2RunStamp = r2RN.runStamp();
    const thinkDir = thinkOn
      ? this.obsidianBridge?.isActive?.()
        ? path.join(
            this.obsidianBridge.getUpdateVaultPath(),
            "Reasoning",
            "Streams",
          )
        : path.join(this.rootPath, "logs", "thinking")
      : null;
    const think = (event, data = {}) => {
      if (!thinkOn) return;
      r2RN.appendThink({
        dir: thinkDir,
        project: projectName,
        stamp: r2RunStamp,
        line: r2RN.thinkLine({
          at: new Date(),
          event,
          maxAttempts: MAX_BLUEPRINT_ATTEMPTS,
          ...data,
        }),
      });
    };
    // Konteks Think Stream run ini disimpan di instance agar _narrateGuardNalar()
    // (jalan setelah implement) bisa menulis ke file stamped yang sama.
    this._r2Think = thinkOn
      ? { RN: r2RN, dir: thinkDir, project: projectName, stamp: r2RunStamp }
      : null;
    // 🧠 Akumulator native thinking — kumpulkan isi <think> dari tiap attempt
    // blueprint; attempt terakhir yang lolos gerbang jadi sumber kebenaran.
    let nativeThinking = null;
    for (let attempt = 1; attempt <= MAX_BLUEPRINT_ATTEMPTS; attempt++) {
      const activePrompt = r2policy ? r2policy.repairPromptFor(prompt) : prompt;
      const attemptT0 = Date.now();
      benchFinalAttempt = attempt;
      benchLastPromptChars = activePrompt.length;
      const lastFailure =
        r2policy && r2policy.state.history.length
          ? r2policy.state.history[r2policy.state.history.length - 1]
          : null;
      think("attempt-start", {
        attempt,
        promptChars: activePrompt.length,
        repair: lastFailure ? lastFailure.errors.join(", ") : undefined,
      });
      try {
        this.log(
          `   🧠 Blueprint generation attempt ${attempt}/${MAX_BLUEPRINT_ATTEMPTS} via LocalIntelligence...`,
          "info",
        );
        const systemPrompt =
          "You are an elite TALL Stack Architect for the NEXUS AI framework. Output ONLY raw JSON.";
        const response = await localAI.generate(
          activePrompt,
          "generate_architecture",
          systemPrompt,
          // Grammar GBNF constrained-decoding (plan #5): paksakan bentuk JSON
          // blueprint sehingga gagal-parse/truncation berkurang. expectJson:false
          // menjaga jalur retry+repairAndParseJson bila grammar di-skip/meleset.
          { schema: "blueprintApp", expectJson: false },
        );
        // 🧠 Tangkap native thinking dari <think> block (Qwen3+). Disimpan
        // per-attempt; attempt terakhir yang lolos gerbang menang. Model yang
        // tidak mengeluarkan <think> (Qwen 2.5 dsb) → null, tidak ada efek.
        const attemptThinking = localAI.consumeThinking();
        if (attemptThinking) {
          nativeThinking = attemptThinking;
          think("native-thinking", {
            attempt,
            blocks: attemptThinking.length,
            chars: attemptThinking.reduce((a, b) => a + b.length, 0),
          });
        }
        if (!response) {
          this.log(
            `   ⚠️ LLM returned empty response on attempt ${attempt}.`,
            "warning",
          );
          if (r2policy) r2policy.noteFailure("empty-response");
          benchNote(r2BM.OUTCOMES.EMPTY, attempt, attemptT0);
          think("empty", { attempt });
          continue;
        }
        blueprint = repairAndParseJson(response);
        if (!blueprint || typeof blueprint !== "object") {
          throw new Error(
            "Failed to parse or repair blueprint JSON from LLM response",
          );
        }

        // 🛡️ P0: pulihkan token SLOT `<<…>>` sedini mungkin lewat substitusi
        // deterministik (nama model domain utama) SEBELUM sanitizer di bawah
        // membuang entri. Sanitizer lama tidak menyentuh `routes` — itulah
        // jalur yang membuat `/<<domain-plural>>` mengendap sampai ke cache.
        if (findPlaceholderLeaks(blueprint).length) {
          const early = new GuardRunner({
            getProject: () => projectName,
          }).runOne(
            blueprintPlaceholderGuard,
            { blueprint },
            {
              names: this._blueprintNames(blueprint),
              log: (m) => this.log(m, "info"),
            },
            "BLUEPRINT_PARSE",
          );
          blueprint = early.ctx?.blueprint || blueprint;
        }

        // Anti-placeholder guardrail: sanitize blueprint against hallucinated/generic placeholders
        const placeholderRegex =
          /your[-_]?real|modelname1?|user-profile$|domainspecificmodel|domain[-_]specific[-_]model|featurecontroller|feature[-_]controller|feature[-_]manager|feature[-_]dashboard|primarymodel|<<|>>/i;
        if (Array.isArray(blueprint.models)) {
          blueprint.models = blueprint.models.filter(
            (m) => !placeholderRegex.test(m),
          );
        }
        if (Array.isArray(blueprint.livewire_components)) {
          blueprint.livewire_components = blueprint.livewire_components.filter(
            (c) => !placeholderRegex.test(c),
          );
        }
        for (const arrKey of ["migrations", "seeders", "factories"]) {
          if (Array.isArray(blueprint[arrKey])) {
            blueprint[arrKey] = blueprint[arrKey].filter(
              (x) => !placeholderRegex.test(x),
            );
          }
        }
        if (blueprint.schema && typeof blueprint.schema === "object") {
          for (const k of Object.keys(blueprint.schema)) {
            if (placeholderRegex.test(k)) delete blueprint.schema[k];
          }
        }
        if (Array.isArray(blueprint.relationships)) {
          blueprint.relationships = blueprint.relationships.filter(
            (r) =>
              !placeholderRegex.test(r.model || "") &&
              !placeholderRegex.test(r.target || ""),
          );
        }
        if (Array.isArray(blueprint.api_endpoints)) {
          blueprint.api_endpoints = blueprint.api_endpoints.filter(
            (e) =>
              !placeholderRegex.test((e.controller || "") + (e.path || "")),
          );
        }
        // If models or components were stripped or too few, enrich with deterministic fallback.
        // 📏 P2b: ambangnya MIN_DOMAIN_MODELS — satu angka dengan prompt & gerbang bentuk,
        // bukan "≤ 1 model". Dengan ambang lama, hasil 1.5B berupa User + 1 model lolos
        // diam-diam, sehingga regenerasi berbayar tidak pernah memperbaiki kedalaman
        // (terukur: url-shortener-app 75 → 77 dan justru kehilangan model ClickStat).
        if (
          countDomainModels(blueprint) < MIN_DOMAIN_MODELS ||
          !blueprint.livewire_components ||
          blueprint.livewire_components.length === 0
        ) {
          const fallback = this._generateFallbackBlueprint(
            projectName,
            readmeContent,
          );
          if (!blueprint.models || blueprint.models.length <= 1) {
            blueprint.models = fallback.models;
            blueprint.schema = {
              ...fallback.schema,
              ...(blueprint.schema || {}),
            };
            blueprint.migrations = fallback.migrations;
            blueprint.seeders = fallback.seeders;
            blueprint.factories = fallback.factories;
            if (
              !Array.isArray(blueprint.relationships) ||
              blueprint.relationships.length === 0
            ) {
              blueprint.relationships = fallback.relationships;
            }
            if (
              !Array.isArray(blueprint.api_endpoints) ||
              blueprint.api_endpoints.length === 0
            ) {
              blueprint.api_endpoints = fallback.api_endpoints;
            }
          } else {
            // Ada model hasil LLM → JANGAN dibuang; top-up sampai ambang.
            this._topUpDomainModels(blueprint, fallback);
          }
          if (
            !blueprint.livewire_components ||
            blueprint.livewire_components.length === 0
          ) {
            blueprint.livewire_components = fallback.livewire_components;
          }
        }

        // 🧠 R2 EvaluationGate-lite: bentuk divalidasi BERBUKTI sebelum break
        // sukses — gagal → catat & lanjut percobaan berikut dengan prompt repair.
        if (r2policy) {
          const gateEval = r2RL.evaluateCandidate(blueprint, {
            taskId: `${projectName}-a${attempt}`,
          });
          if (gateEval.status !== "passed") {
            const np = r2policy.noteEvaluation(gateEval);
            const failedCrits = (gateEval.criteria || [])
              .filter((c) => !c.passed)
              .map((c) => c.name);
            this.log(
              `   🧠 [R2] Percobaan ${attempt} gagal gerbang bentuk: ${gateEval.failure_summary}` +
                (np.noProgress
                  ? " — fingerprint identik 2×, berhenti dini (hemat CPU)."
                  : " — retry berikutnya membawa umpan balik error."),
              "warning",
            );
            if (np.noProgress) {
              benchNote(r2BM.OUTCOMES.FALLBACK_NO_PROGRESS, attempt, attemptT0);
              think("no-progress", {
                attempt,
                detail: gateEval.failure_summary,
                fp: np.fp,
              });
              blueprint = this._generateFallbackBlueprint(
                projectName,
                readmeContent,
              );
              break;
            }
            benchNote(r2BM.OUTCOMES.GATE_FAIL, attempt, attemptT0);
            think("gate-fail", {
              attempt,
              detail: gateEval.failure_summary,
              fp: np.fp,
              criteria: failedCrits,
            });
            continue;
          }
        }

        this.log(
          `   ✅ Blueprint JSON parsed and validated on attempt ${attempt}.`,
          "success",
        );
        benchGatePassed = true;
        benchNote(r2BM.OUTCOMES.PASS, attempt, attemptT0);
        think("pass", { attempt });
        break; // Success — exit retry loop
      } catch (e) {
        this.log(
          `   ⚠️ Blueprint attempt ${attempt} failed: ${e.message}`,
          "warning",
        );
        benchNote(r2BM.OUTCOMES.EXCEPTION, attempt, attemptT0);
        think("exception", { attempt, detail: e.message });
        // R2 no-progress: exception yang sama 2× berturut-turut → jangan bakar
        // sisa percobaan; fallback deterministik tetap menangani.
        const npExc = r2policy ? r2policy.noteFailure(e.message) : null;
        if (npExc && npExc.noProgress && attempt < MAX_BLUEPRINT_ATTEMPTS) {
          this.log(
            `   🔁 [R2] No-progress (error identik 2×) — berhenti dini, jatuh ke fallback deterministik.`,
            "warning",
          );
          benchNote(r2BM.OUTCOMES.FALLBACK_NO_PROGRESS, attempt, attemptT0);
          think("no-progress", { attempt, detail: e.message, fp: npExc.fp });
          blueprint = this._generateFallbackBlueprint(
            projectName,
            readmeContent,
          );
          break;
        }
        if (attempt === MAX_BLUEPRINT_ATTEMPTS) {
          this.log(
            `   🛟 All ${MAX_BLUEPRINT_ATTEMPTS} attempts failed. Generating fallback blueprint...`,
            "warning",
          );
          benchNote(r2BM.OUTCOMES.FALLBACK_EXHAUSTED, attempt, attemptT0);
          think("exhausted", { attempt });
          blueprint = this._generateFallbackBlueprint(
            projectName,
            readmeContent,
          );
        }
      }
    }

    if (!blueprint) return;

    try {
      this.log(
        `   ✨ Blueprint generated via RAG architecture context. Validating schema...`,
        "info",
      );

      // Schema Validation (G2-02) — Extended for enriched blueprint fields
      const BLUEPRINT_SCHEMA = {
        required: [
          "project_name",
          "models",
          "schema",
          "migrations",
          "livewire_components",
          "seeders",
          "factories",
        ],
        arrays: [
          "models",
          "migrations",
          "livewire_components",
          "seeders",
          "factories",
        ],
        // Optional array fields — injected with defaults if missing
        optionalArrays: [
          "routes",
          "middleware",
          "api_endpoints",
          "async_jobs",
          "controllers",
        ],
        // Optional string fields — injected with default if missing
        optionalStrings: { architecture: "auto" },
        // Optional object fields — injected with defaults if missing
        optionalObjects: {
          security_policies: {
            roles: ["admin", "user"],
            permissions: [],
            rate_limiting: { api: "60,1", auth: "5,1" },
            middleware_map: {},
          },
          ui_design_system: {
            color_palette: {
              primary: "#1e40af",
              secondary: "#64748b",
              accent: "#f59e0b",
              background: "#f8fafc",
              surface: "#ffffff",
            },
            typography: {
              heading_font: "Inter",
              body_font: "Inter",
              scale: "1.25",
            },
            layout: "sidebar-main",
            theme: "light",
            component_style: "rounded-xl shadow-sm border border-gray-200",
          },
        },
        strings: ["project_name"],
      };

      // Inject defaults for optional arrays if missing
      for (const key of BLUEPRINT_SCHEMA.optionalArrays) {
        if (!(key in blueprint)) {
          blueprint[key] = [];
        }
      }
      // Inject defaults for optional strings if missing
      for (const [key, defaultValue] of Object.entries(
        BLUEPRINT_SCHEMA.optionalStrings,
      )) {
        if (!(key in blueprint) || typeof blueprint[key] !== "string") {
          blueprint[key] = defaultValue;
        }
      }
      // Inject defaults for optional objects if missing
      for (const [key, defaultValue] of Object.entries(
        BLUEPRINT_SCHEMA.optionalObjects,
      )) {
        if (!(key in blueprint) || typeof blueprint[key] !== "object") {
          blueprint[key] = defaultValue;
        }
      }

      // Normalize & WCAG-validate ui_design_system.color_palette via Designer
      const designEval = this.designer.validateAndNormalizePalette(
        blueprint.ui_design_system?.color_palette,
        `${projectName} ${readmeContent}`,
      );
      blueprint.ui_design_system = {
        ...(blueprint.ui_design_system || {}),
        industry: designEval.industry,
        neutral_family: designEval.neutralFamily,
        color_palette: designEval.palette,
        dark_palette: designEval.dark,
        semantic_colors: designEval.semantic,
      };
      if (designEval.adjustments.length > 0) {
        this.log(
          `   🎨 [Designer] Adjusted palette for WCAG/token integrity: ${designEval.adjustments.join("; ")}`,
          "info",
        );
      }

      for (const key of BLUEPRINT_SCHEMA.required) {
        if (!(key in blueprint))
          throw new Error(`Blueprint missing required key: ${key}`);
      }
      for (const key of BLUEPRINT_SCHEMA.arrays) {
        if (!Array.isArray(blueprint[key]))
          throw new Error(`Blueprint key "${key}" must be array`);
        // Sanitize: allow alphanumeric + underscore + hyphen for Livewire components, strict alphanumeric + underscore for models/migrations
        const isComponent = key === "livewire_components";
        const regex = isComponent
          ? /^[a-zA-Z0-9_-]+$/
          : /^[a-zA-Z_][a-zA-Z0-9_]*$/;
        blueprint[key] = blueprint[key].filter(
          (v) => typeof v === "string" && regex.test(v),
        );
      }
      if (typeof blueprint.project_name !== "string") {
        blueprint.project_name = String(blueprint.project_name || "nexus_app");
      }
      blueprint.project_name = blueprint.project_name.replace(
        /[^a-zA-Z0-9_-]/g,
        "",
      );

      // Domain-specific schema validations
      if (
        blueprint.project_name.includes("url-shortener") ||
        blueprint.project_name.includes("url_shortener")
      ) {
        const hasRedirectRoute =
          blueprint.routes &&
          blueprint.routes.some(
            (r) =>
              r.includes("{shortCode}") ||
              r.includes("{code}") ||
              r.includes("{short_code}"),
          );
        if (!hasRedirectRoute) {
          this.log(
            `   ⚠️ Domain Validation Warning: URL Shortener is missing a /{shortCode} redirect route. Injecting fallback...`,
            "warning",
          );
          blueprint.routes.push("/{shortCode}");
        }
      }

      // 🔗 GENERIC RELATIONSHIP CLOSURE — if the blueprint references a model
      // (via schema hasMany/belongsTo value or relationships[].target) that is
      // not declared in models, materialise it with a minimal valid schema.
      // This is name-agnostic (works for ClickStat or any child model) so the
      // engine never hardcodes per-project fixes — the LLM still owns quality.
      this._ensureRelationshipClosure(blueprint);

      // Model yang ada di `models` tapi tidak punya entri schema sama sekali (P1)
      // — FK yang tersirat dari relasi + kanonik User; bukan karangan kolom.
      const schemaNotes = this._ensureDeclaredModelSchemas(blueprint);

      // Guard kolom fungsional (mis. short-link tanpa short_code/original_url) —
      // deterministik & keyword-driven, supaya generator schema menurunkan kolom inti.
      const functionalNotes = this._ensureFunctionalColumns(blueprint);

      // TypeSafe Blueprint Gate (Optional & fail-open)
      if (this.typeSafeValidator && this.typeSafeValidator.enabled) {
        this.log(
          `   🛡️ TypeSafeValidator: Evaluating blueprint gate...`,
          "info",
        );
        try {
          const tvResult =
            await this.typeSafeValidator.validateBlueprint(blueprint);
          if (!tvResult.skipped) {
            if (!tvResult.ok) {
              this.log(
                `   ⚠️ TypeSafeValidator flagged blueprint issues: ${tvResult.issues.join("; ")}`,
                "warning",
              );
              blueprint._typeSafeIssues = tvResult.issues;
              blueprint._typeSafeScores = tvResult.scores;
            } else {
              this.log(
                `   ✅ TypeSafeValidator: Blueprint passed gate validation.`,
                "success",
              );
            }
          }
        } catch (tvErr) {
          this.log(
            `   ⚠️ TypeSafeValidator check skipped: ${tvErr.message}`,
            "warning",
          );
        }
      }

      const allSchemaNotes = [
        ...(schemaNotes || []),
        ...(functionalNotes || []),
      ];
      if (allSchemaNotes.length) {
        blueprint._typeSafeIssues = [
          ...(blueprint._typeSafeIssues || []),
          ...allSchemaNotes,
        ];
      }

      // 🛡️ P0 — GATE BENTUK SEBELUM TULIS CACHE (plan_BLUEPRINT_QUALITY_FIX).
      // Blueprint cacat tidak boleh masuk cache global: sekali ter-cache, batch
      // resume-friendly `nexus blueprint --all` melewatinya selamanya.
      // Urutan: (1) guard substitusi token SLOT deterministik → (2) validasi
      // bentuk → (3) kalau masih gagal, tambal dari fallback deterministik dan
      // validasi ulang → (4) tetap gagal = DITOLAK, tanpa tulis cache.
      const shapeRunner = new GuardRunner({ getProject: () => projectName });
      const applyPlaceholderGuard = (bp) => {
        if (!findPlaceholderLeaks(bp).length) return bp;
        const gres = shapeRunner.runOne(
          blueprintPlaceholderGuard,
          { blueprint: bp },
          {
            names: this._blueprintNames(bp),
            log: (m) => this.log(m, "info"),
          },
          "BLUEPRINT_SHAPE",
        );
        return gres.ctx?.blueprint || bp;
      };
      const applyMetadataGuard = (bp) => {
        const gres = shapeRunner.runOne(
          blueprintMetadataGuard,
          { blueprint: bp, projectName },
          { log: (m) => this.log(m, "info") },
          "BLUEPRINT_SHAPE",
        );
        return gres.ctx?.blueprint || bp;
      };
      const applyAccessControlGuard = (bp) => {
        const gres = shapeRunner.runOne(
          blueprintAccessControlGuard,
          { blueprint: bp, projectName, readmeContent },
          { log: (m) => this.log(m, "info") },
          "BLUEPRINT_SHAPE",
        );
        return gres.ctx?.blueprint || bp;
      };

      blueprint = applyPlaceholderGuard(blueprint);
      blueprint = applyMetadataGuard(blueprint);
      blueprint = applyAccessControlGuard(blueprint);
      let shape = this._validateBlueprintShape(blueprint);

      if (!shape.ok) {
        this.log(
          `   🛟 Shape gate menolak (${shape.hard.length} cacat) — menambal dari fallback deterministik...`,
          "warning",
        );
        blueprint = this._mergeFallbackShape(
          blueprint,
          projectName,
          readmeContent,
        );
        blueprint = applyPlaceholderGuard(blueprint);
        blueprint = applyMetadataGuard(blueprint);
        blueprint = applyAccessControlGuard(blueprint);
        shape = this._validateBlueprintShape(blueprint);
      }

      if (shape.soft.length) blueprint._shapeIssues = shape.soft;

      if (!shape.ok) {
        this.log(
          `   ⛔ Blueprint DITOLAK oleh shape gate: ${shape.hard.join("; ")}`,
          "error",
        );
        this.log(
          `   ⛔ Tidak ditulis ke cache / Vault — perbaiki sumber generate, lalu jalankan ulang dengan --regenerate.`,
          "warning",
        );
        shapeRunner.record("BLUEPRINT_SHAPE", "blueprint-shape-gate", {
          fired: true,
          notes: shape.hard,
        });
        await this._quarantineBlueprintReject(
          projectName,
          blueprint,
          shape.hard,
        );
        return { ok: false, rejected: true, problems: shape.hard, blueprint };
      }

      // Attach README hash for smart caching
      blueprint._readmeHash = readmeHash;

      // 📐 P4 — SKOR SEBAGAI GERBANG TULIS-CACHE (plan_BLUEPRINT_QUALITY_FIX).
      // Shape gate (P0) hanya menjamin BETUK; yang menjamin MUTU adalah skor
      // harness — dihitung in-process dengan RUMUS YANG SAMA (module skor yang
      // sama dipakai `blueprint_score.js`/`--below`), bukan angka kedua.
      const newScore = this._scoreBlueprintQuality(blueprint, projectName);
      const cachedBp = (await fs.pathExists(cachePath))
        ? await fs.readJson(cachePath).catch(() => null)
        : null;
      const oldScore = cachedBp
        ? this._scoreBlueprintQuality(cachedBp, projectName)
        : null;
      let candidate = blueprint;
      let keptBetter = false;
      const decision = this._blueprintQualityDecision({
        newScore,
        oldScore,
        forceRegen: !!options.forceRegen,
        minScore: MIN_BLUEPRINT_SCORE,
      });
      // `score` = skor KANDIDAT akhir (bisa skor cache lama bila keep-better),
      // supaya log dan field hasil selalu menyebut angka yang benar-benar dipakai.
      let score = decision.score;

      if (decision.regressedNotRegen) {
        // Bukan regen (README berubah / cache belum ada saat start) — tetap catat
        // kemunduran supaya terlihat di telemetri, tapi hasil baru dipakai karena
        // itu memang permintaan terbaru.
        this.log(
          `   ⚠️ Skor baru ${newScore.total} lebih rendah dari cache sebelumnya ${oldScore.total} (bukan jalur --regenerate; hasil baru tetap dipakai).`,
          "warning",
        );
        shapeRunner.record("BLUEPRINT_QUALITY", "blueprint-quality-gate", {
          fired: true,
          notes: [`regressed-not-regen ${newScore.total}<${oldScore.total}`],
        });
      }

      // Keep-better (§7): hasil REGENERASI yang lebih buruk tidak menggusur yang
      // lama. Hanya di jalur forceRegen — di jalur normal cache-hit sudah return
      // lebih awal, jadi tidak ada yang bisa "tidak sengaja" dimundurkan.
      if (decision.action === "keep-better") {
        this.log(
          `   🛡️ KEPT-BETTER: hasil baru skor ${newScore.total} < cache lama ${oldScore.total} — blueprint lama DIPERTAHANKAN (${projectName}).`,
          "warning",
        );
        shapeRunner.record("BLUEPRINT_QUALITY", "blueprint-quality-gate", {
          fired: true,
          notes: [`kept-better ${newScore.total}<${oldScore.total}`],
        });
        candidate = { ...cachedBp, _readmeHash: readmeHash };
        keptBetter = true;
      }

      // Ambang terima dipakai ke KANDIDAT AKHIR (setelah keep-better), supaya tidak
      // ada jalur yang mengizinkan blueprint di bawah ambang ikut ter-cache.
      if (decision.action === "reject") {
        this.log(
          `   ⛔ Blueprint DITOLAK oleh quality gate: skor ${score.total} < ${MIN_BLUEPRINT_SCORE} (structure ${score.dims.structure}, richness ${score.dims.richness}, schema ${score.dims.schema}, consistency ${score.dims.consistency}, clean ${score.dims.clean}).`,
          "error",
        );
        this.log(
          `   ⛔ Tidak ditulis ke cache / Vault — perbaiki sumber generate, lalu jalankan ulang dengan --regenerate.`,
          "warning",
        );
        shapeRunner.record("BLUEPRINT_QUALITY", "blueprint-quality-gate", {
          fired: true,
          notes: [`score ${score.total} < ${MIN_BLUEPRINT_SCORE}`],
        });
        await this._quarantineBlueprintReject(projectName, candidate, [
          `skor ${score.total} < ambang terima ${MIN_BLUEPRINT_SCORE}`,
        ]);
        benchNote(r2BM.OUTCOMES.REJECTED, benchFinalAttempt, benchRunT0);
        think("rejected", {
          score: score.total,
          threshold: MIN_BLUEPRINT_SCORE,
          dims: score.dims,
        });
        return {
          ok: false,
          rejected: true,
          reason: "low-score",
          score: score.total,
          problems: [`skor ${score.total} < ${MIN_BLUEPRINT_SCORE}`],
          blueprint: candidate,
        };
      }

      blueprint = candidate;
      think("accepted", {
        score: score ? score.total : null,
        keptBetter,
        threshold: MIN_BLUEPRINT_SCORE,
      });
      // Run diterima TANPA pernah lulus gerbang bentuk R2 (edge case loop habis
      // dengan kandidat cacat tapi lolos validasi hilir) — dicatat jujur.
      if (!benchGatePassed)
        benchNote(r2BM.OUTCOMES.ACCEPTED, benchFinalAttempt, benchRunT0);

      await fs.writeJson(blueprintPath, blueprint, { spaces: 2 });

      // Cache globally for future runs
      await fs.ensureDir(globalCacheDir);
      await fs.writeJson(cachePath, blueprint, { spaces: 2 });

      // 🧩 R1 KONTRAK DATA: selubungi hasil GENERATE yang lolos guard sebagai
      // ReasoningResult tervalidasi (default ON pascapromosi; NEXUS_REASONING=0 → legacy, fail-soft —
      // kontrak tidak boleh menjatuhkan generasi). Jalur cache-HIT sengaja
      // TIDAK dibungkus: tidak ada penalaran baru di sana (pola flywheel).
      if (require("./reasoning/ReasoningContract").isEnabled()) {
        try {
          const RC = require("./reasoning/ReasoningContract");
          const envelope = RC.wrapBlueprintAsResult(blueprint, {
            taskId: projectName,
            goal: (readmeContent || "").slice(0, 300),
            score: score ? score.total : null,
            attempts: r2policy ? r2policy.state.history.length + 1 : 1,
          });
          // 🧠 Native Thinking: bila model mengeluarkan blok <think> (Qwen3+),
          // simpan rantai penalaran ASLI model di envelope.nativeThinking.
          // Ini BUKAN nalar elicitation (panggilan kedua) — ini pemikiran yang
          // dihasilkan model SAAT membangun blueprint. Keduanya saling melengkapi.
          if (nativeThinking && nativeThinking.length) {
            envelope.nativeThinking = nativeThinking;
            this.log(
              `   💭 Native thinking tersimpan di envelope (${nativeThinking.length} blok, ${nativeThinking.reduce((a, b) => a + b.length, 0)} char)`,
              "info",
            );
          }
          // 🧠 Nalar (DEFAULT ON sejak 29 Okt): sadap nalar model ASLI lewat SATU
          // panggilan inferensi TERISOLASI (mode bebas-grammar, bukan jalur
          // blueprint). RC.isNalarEnabled() → true kecuali NEXUS_NALAR=0 → isi
          // envelope.nalar (teks asli); gagal / kosong / model balas JSON →
          // dilewati diam, note tetap jujur.
          if (RC.isNalarEnabled() && localAI?.generate) {
            try {
              const RNb = require("./reasoning/ReasoningNote");
              const rawNalar = await localAI.generate(
                RNb.buildNalarPrompt(
                  projectName,
                  (readmeContent || "").slice(0, 300),
                ),
                "reasoning_nalar",
                RNb.NALAR_SYSTEM,
                { expectJson: false },
              );
              const cleanNalar = RNb.sanitizeNalar(rawNalar);
              if (cleanNalar) envelope.nalar = cleanNalar;
            } catch (eNalar) {
              this.log(
                `   ⚠️ Nalar model dilewati: ${eNalar.message}`,
                "warning",
              );
            }
          }
          const saved = await RC.persistEnvelope(envelope);
          // 💭 Simpan native thinking ke file tersendiri agar mudah dibaca.
          // File: logs/thinking/<project>__<stamp>__native.md
          if (nativeThinking && nativeThinking.length) {
            try {
              const thinkLogDir = path.join(this.rootPath, "logs", "thinking");
              fs.mkdirSync(thinkLogDir, { recursive: true });
              const thinkFile = path.join(
                thinkLogDir,
                `${projectName}__${r2RunStamp}__native.md`,
              );
              const thinkContent = [
                `# 💭 Native Thinking — ${projectName}`,
                `> Model: ${localAI?.modelName || "?"} · ${new Date().toISOString()}`,
                "",
                ...nativeThinking.map(
                  (block, i) =>
                    `## Blok ${i + 1}\n\n${block}\n`,
                ),
              ].join("\n");
              fs.writeFileSync(thinkFile, thinkContent, "utf8");
              this.log(
                `   💭 Native thinking log: ${path.relative(this.rootPath, thinkFile)}`,
                "info",
              );
            } catch (eThinkLog) {
              this.log(
                `   ⚠️ Gagal menulis thinking log: ${eThinkLog.message}`,
                "warning",
              );
            }
          }
          // Trail R2: kegagalan percobaan TIDAK disembunyikan — EvaluationResult
          // per-error disimpan sbg bukti (pola quarantine-before-trust).
          let reasoningTrail = null;
          if (r2policy && r2policy.state.history.length) {
            const trail = RC.makeEvaluationResult({
              task_id: `${projectName}.attempts`,
              status: r2policy.state.noProgress ? "blocked" : "partial",
              criteria: r2policy.state.history.flatMap((h, i) =>
                h.errors.map((e) => ({
                  name: `attempt${i + 1}:${e}`,
                  passed: false,
                  evidence_ref: h.fp,
                })),
              ),
              failure_summary: `${r2policy.state.history.length} percobaan gagal sebelum hasil akhir`,
            });
            await RC.persistEnvelope(trail, { taskId: trail.task_id });
            reasoningTrail = trail;
          }
          if (saved) {
            this.log(
              `   🧩 ReasoningResult tersimpan (kontrak R1): ${path.relative(this.rootPath, saved) || saved}`,
              "info",
            );
          }
          // 📝 Thought Note — proyeksi baca-manusia ke vault (NEXUS Update/Reasoning).
          // Sumber kebenaran tetap JSON repo; vault mati / render gagal tidak boleh
          // menjatuhkan pipeline (pola fail-soft saveLesson).
          if (saved && this.obsidianBridge?.isActive?.()) {
            try {
              const RN = require("./reasoning/ReasoningNote");
              // Stash argumen note agar _narrateGuardNalar bisa menulis ulang
              // file stamped yang sama dengan blok Nalar Guard (best-effort).
              this._r2Note = {
                envelope,
                trail: reasoningTrail,
                projectName,
                stamp: r2RunStamp,
              };
              const noteMd = RN.renderNote({
                envelope,
                trail: reasoningTrail,
                projectName,
                savedAt: new Date().toISOString(),
              });
              if (noteMd) {
                const notePath = await this.obsidianBridge.saveRewrite(
                  `NEXUS_THOUGHT_${projectName}__${r2RunStamp}`,
                  noteMd,
                  "Reasoning/Thoughts",
                );
                if (notePath)
                  this.log(
                    `   📝 Thought note terkirim ke vault: ${path.relative(this.rootPath, notePath) || notePath}`,
                    "info",
                  );
              }
            } catch (eNote) {
              this.log(
                `   ⚠️ Thought note dilewati: ${eNote.message}`,
                "warning",
              );
            }
          }
        } catch (e) {
          this.log(`   ⚠️ Kontrak reasoning dilewati: ${e.message}`, "warning");
        }
      }

      // 🧠 VAULT SYNC: Save to Obsidian Vault (new, archive, 100 project, 3 qwen for CUDA Google Colab)
      if (this.obsidianBridge && this.obsidianBridge.isActive()) {
        const modelName = process.env.NEXUS_MODEL_NAME || "qwen2.5-coder-3b";
        await this.obsidianBridge.saveBlueprint(projectName, blueprint, {
          modelName,
          readmeContent,
          isSandboxProject: true,
        });
        this.log(
          `   🧠 Blueprint synced to Obsidian Vault (new, archive, 100 project, 3 qwen for CUDA Colab).`,
          "success",
        );
      }

      this.log(
        `   ✅ Blueprint generated, validated, and cached globally${
          score ? ` (skor mutu ${score.total}/100 ${score.grade})` : ""
        }${keptBetter ? " — kept-better dari cache lama" : ""}.`,
        "success",
      );
      return {
        ok: true,
        rejected: false,
        blueprint,
        problems: shape.soft,
        score: score ? score.total : null,
        keptBetter,
      };
    } catch (e) {
      this.log(`   ❌ Blueprint failed: ${e.message}`, "error");
    }
  }

  /**
   * 🧮 P4 — Skor mutu blueprint memakai RUMUS HARNESS yang sama sekali.
   * `scripts/blueprint_score.js` sudah dibuat bisa di-`require` (P3), jadi engine
   * tidak punya perumusan kedua. Fail-open: kalau modul skor gagal termuat,
   * gerbang ini tidak boleh menghentikan pipeline (return null).
   * @returns {{total:number, grade:string, dims:object}|null}
   */
  _scoreBlueprintQuality(blueprint, projectName) {
    try {
      const { scoreBlueprint } = require("../../scripts/blueprint_score.js");
      return scoreBlueprint(blueprint, projectName);
    } catch (e) {
      this.log(
        `   ⚠️ Skor mutu tidak tersedia (gerbang dilewati): ${e.message}`,
        "warning",
      );
      return null;
    }
  }

  /**
   * 📐 P4 — Keputusan tulis-cache berdasarkan skor (MURNI, tanpa fs/LLM, supaya
   * tabel kasusnya bisa diuji langsung). Prioritas: keep-better dulu (jalur regen
   * memilih kandidat terbaik), BARU ambang terima diterapkan ke kandidat akhir —
   * jadi tidak ada cabang yang mengizinkan skor di bawah ambang ikut ter-cache.
   * @returns {{action:"write"|"keep-better"|"reject", score:object|null, regressedNotRegen:boolean}}
   */
  _blueprintQualityDecision({
    newScore,
    oldScore,
    forceRegen,
    minScore = MIN_BLUEPRINT_SCORE,
  }) {
    let score = newScore;
    let regressedNotRegen = false;
    let keptBetter = false;
    if (newScore && oldScore && newScore.total < oldScore.total) {
      if (forceRegen) {
        score = oldScore;
        keptBetter = true;
      } else {
        regressedNotRegen = true;
      }
    }
    const action =
      score && score.total < minScore
        ? "reject"
        : keptBetter
          ? "keep-better"
          : "write";
    return { action, score, regressedNotRegen };
  }

  /**
   * Nama kanonik untuk mengisi token SLOT `<<...>>` pada blueprint.
   * Sumber = model domain utama (model pertama selain User) — memakai helper
   * penamaan engine yang sama dengan migrasi (`_pluralSnakeLocal`) supaya route
   * hasil substitusi konsisten dengan tabel yang benar-benar dibuat.
   * @returns {{primary:string, table:string, kebabModel:string}|null}
   */
  _blueprintNames(blueprint) {
    const models =
      blueprint && Array.isArray(blueprint.models) ? blueprint.models : [];
    const primary =
      models.find(
        (m) =>
          typeof m === "string" &&
          m.toLowerCase() !== "user" &&
          !/<<|>>/.test(m),
      ) || null;
    if (!primary) return null;
    return {
      primary,
      table: this._pluralSnakeLocal(primary),
      kebabModel: String(primary)
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
        .toLowerCase(),
    };
  }

  /**
   * 🛡️ Gerbang bentuk blueprint (plan_BLUEPRINT_QUALITY_FIX P0).
   * MURNI (tidak memanggil LLM, tidak menyentuh fs) supaya bisa diuji langsung.
   * `hard` = cacat yang membuat blueprint TIDAK LAYAK di-cache (bocor token SLOT,
   * field wajib kosong, model tipis, route rusak) — kalau ada, tulis cache ditolak.
   * `soft` = peringatan yang sudah ditambal guard lain (closure relationship,
   * kolom fungsional) — dicatat ke `_shapeIssues`, tidak memblokir.
   */
  _validateBlueprintShape(blueprint) {
    const hard = [];
    const soft = [];
    if (!blueprint || typeof blueprint !== "object")
      return { ok: false, hard: ["blueprint bukan objek"], soft: [] };

    const REQUIRED = [
      "models",
      "schema",
      "migrations",
      "routes",
      "livewire_components",
      "seeders",
      "relationships",
    ];
    for (const k of REQUIRED) {
      const v = blueprint[k];
      const filled = Array.isArray(v)
        ? v.length > 0
        : v && typeof v === "object" && Object.keys(v).length > 0;
      if (!filled) hard.push(`field wajib kosong/hilang: ${k}`);
    }

    const models = Array.isArray(blueprint.models) ? blueprint.models : [];
    const domain = models.filter((m) => String(m).toLowerCase() !== "user");
    if (models.length < 2 || domain.length < 1) {
      hard.push(
        `model domain kurang (total=${models.length}, non-User=${domain.length})`,
      );
    }

    const leaks = findPlaceholderLeaks(blueprint);
    if (leaks.length)
      hard.push(`token SLOT masih ada: ${leaks.slice(0, 5).join(", ")}`);

    const routes = Array.isArray(blueprint.routes) ? blueprint.routes : [];
    const badRoutes = routes.filter(
      (r) => typeof r !== "string" || !r.startsWith("/") || /\s/.test(r),
    );
    if (badRoutes.length)
      hard.push(`route tidak valid: ${badRoutes.slice(0, 3).join(", ")}`);

    // ── soft (sudah ada penambalnya, cukup dicatat) ─────────────────────────
    if (new Set(models).size !== models.length) soft.push("ada model dobel");

    const schema =
      blueprint.schema && typeof blueprint.schema === "object"
        ? blueprint.schema
        : {};
    const noSchema = models.filter(
      (m) =>
        !schema[m] ||
        (typeof schema[m] === "object" && Object.keys(schema[m]).length === 0),
    );
    // KELAS A (keras): model yang dideklarasikan tapi TAK punya entri schema
    // akan menjadi migrasi/model kosong kolom di runtime. `_mergeFallbackShape`
    // menambal deterministik; bila masih kosong setelah tambal = DITOLAK.
    if (noSchema.length)
      hard.push(`model tanpa schema: ${noSchema.slice(0, 5).join(", ")}`);
    const thin = models.filter(
      (m) => schema[m] && Object.keys(schema[m]).length < 3,
    );
    if (thin.length)
      soft.push(`schema tipis (<3 kolom): ${thin.slice(0, 5).join(", ")}`);

    const mset = new Set(models);
    const badRel = (
      Array.isArray(blueprint.relationships) ? blueprint.relationships : []
    ).filter((r) => r && (!mset.has(r.model) || !mset.has(r.target)));
    if (badRel.length)
      soft.push(`relationship merujuk model tak dikenal: ${badRel.length}`);

    // 📏 P2: ambang "aplikasi utuh" belum keras — tercatat supaya terlihat di
    // `_shapeIssues` dan di skor harness, tanpa menolak hasil yang sudah sah.
    if (domain.length < MIN_DOMAIN_MODELS)
      soft.push(
        `model domain ${domain.length} < ${MIN_DOMAIN_MODELS} usulan arsitektur lengkap`,
      );
    const lw = Array.isArray(blueprint.livewire_components)
      ? blueprint.livewire_components.map(String)
      : [];
    if (lw.length && lw.every((c) => /-(manager|dashboard)$/.test(c)))
      soft.push("livewire seluruhnya berpola -manager/-dashboard");

    const acCheck = validateAccessControl(blueprint);
    if (acCheck.isLegacy) {
      soft.push(
        `legacy_access_control: ${acCheck.legacyReasons.join("; ")}`,
      );
    }
    if (blueprint.access_control && !acCheck.ok) {
      hard.push(...acCheck.issues);
    }

    return { ok: hard.length === 0, hard, soft };
  }

  /**
   * 🛟 Jalan pemulihan terakhir sebelum sebuah blueprint ditolak (P0).
   * Hanya MENAMBAH field yang terbukti cacat/ kosong memakai `_generateFallbackBlueprint`
   * yang sudah deterministik — tidak pernah mengarang nama model baru dan tidak
   * menimpa bagian yang sudah benar. Idempoten: blueprint sehat keluar utuh.
   */
  _mergeFallbackShape(blueprint, projectName, readmeContent) {
    if (!blueprint || typeof blueprint !== "object") return blueprint;
    const fallback = this._generateFallbackBlueprint(
      projectName,
      readmeContent,
    );
    const isFilled = (v) =>
      Array.isArray(v)
        ? v.length > 0
        : v && typeof v === "object" && Object.keys(v).length > 0;

    const models = Array.isArray(blueprint.models) ? blueprint.models : [];
    const domain = models.filter((m) => String(m).toLowerCase() !== "user");
    // Model domain hilang -> pakai set fallback lengkap (schema/migrations/
    // seeders/factories ikut diganti supaya konsisten).
    if (models.length < 2 || domain.length < 1) {
      blueprint.models = fallback.models;
      blueprint.schema = { ...fallback.schema, ...(blueprint.schema || {}) };
      blueprint.migrations = fallback.migrations;
      blueprint.seeders = fallback.seeders;
      blueprint.factories = fallback.factories;
    }

    for (const k of [
      "schema",
      "migrations",
      "routes",
      "livewire_components",
      "seeders",
      "relationships",
    ]) {
      if (!isFilled(blueprint[k]) && isFilled(fallback[k]))
        blueprint[k] = fallback[k];
    }

    // Route rusak (non-string / tanpa leading "/" / ber-spasi) dibuang, lalu
    // dilengkapi dari fallback bila jadi kosong.
    if (Array.isArray(blueprint.routes)) {
      blueprint.routes = blueprint.routes.filter(
        (r) => typeof r === "string" && r.startsWith("/") && !/\s/.test(r),
      );
      if (!blueprint.routes.length) blueprint.routes = fallback.routes;
    }

    // Relationship yang merujuk model tak dikenal -> pakai relasi fallback.
    if (Array.isArray(blueprint.relationships)) {
      const mset = new Set(blueprint.models || []);
      const validRel = blueprint.relationships.filter(
        (r) => r && mset.has(r.model) && mset.has(r.target),
      );
      blueprint.relationships = validRel.length
        ? validRel
        : fallback.relationships;
    }

    // KELAS A: isi entri schema yang hilang/kosong per model memakai template
    // kanonik (deriveDomainHints -> OWNER -> pad). Tidak pernah menimpa schema
    // yang sudah ada, jadi idempoten untuk blueprint sehat.
    this._ensureModelSchemas(blueprint, projectName, readmeContent);

    if (blueprint.access_control && !validateAccessControl(blueprint).ok) {
      blueprintAccessControlGuard.run(
        { blueprint, projectName, readmeContent },
        { log: (m) => this.log(m, "info") },
      );
    }
    return blueprint;
  }

  /**
   * KELAS A — tambal deterministic `schema[model]` yang hilang/kosong untuk tiap
   * model yang sudah dideklarasikan di `blueprint.models`. Memakai SATU rumus
   * dengan fallback (`buildModelSchema`), tidak mengarang nama domain baru, dan
   * tidak menyentuh entri yang sudah terisi. Mutasi in-place; mengembalikan
   * jumlah model yang ditambal.
   */
  _ensureModelSchemas(blueprint, projectName, readmeContent) {
    if (!blueprint || typeof blueprint !== "object") return 0;
    const models = Array.isArray(blueprint.models) ? blueprint.models : [];
    if (!models.length) return 0;
    if (!blueprint.schema || typeof blueprint.schema !== "object")
      blueprint.schema = {};
    const hintCols = hintColumnsMap(projectName, readmeContent);
    let filled = 0;
    for (const m of models) {
      const name = String(m);
      if (/<<|>>/.test(name)) continue; // jangan bikin schema untuk token SLOT
      const cur = blueprint.schema[name];
      if (cur && typeof cur === "object" && Object.keys(cur).length) continue;
      blueprint.schema[name] = buildModelSchema(
        name,
        hintCols,
        MIN_COLUMNS_PER_MODEL,
      );
      filled++;
    }
    if (filled) {
      this.log(
        `   🛡️ blueprint-schema: menambal ${filled} model tanpa schema`,
        "info",
      );
    }
    return filled;
  }

  /**
   * Karantina blueprint yang ditolak shape gate — supaya `rejected` bisa dibaca
   * kembali tanpa mengotori cache. Best-effort: gagal fs tidak boleh membatalkan pipeline.
   */
  async _quarantineBlueprintReject(projectName, blueprint, problems) {
    try {
      const file = path.join(
        this.getEngineRoot(),
        "logs",
        "blueprint-rejects.json",
      );
      await fs.ensureDir(path.dirname(file));
      const list = (await fs.pathExists(file))
        ? await fs.readJson(file).catch(() => [])
        : [];
      const rows = Array.isArray(list)
        ? list.filter((r) => r?.project !== projectName)
        : [];
      rows.push({
        ts: new Date().toISOString(),
        project: projectName,
        problems,
        models: Array.isArray(blueprint?.models) ? blueprint.models : [],
      });
      await fs.writeJson(file, rows.slice(-200), { spaces: 2 });
    } catch (e) {
      this.log(
        `   ⚠️ Gagal menulis karantina blueprint: ${e.message}`,
        "warning",
      );
    }
  }

  /**
   * GENERIC RELATIONSHIP CLOSURE.
   * Scans blueprint.schema relationship values + relationships[].target for
   * model references that are not declared in `models`. For each dangling
   * target it materialises a minimal, structurally-correct model (child of a
   * hasMany/hasOne gets a foreign key back to its parent; plus timestamps) and
   * registers its migration + factory. Name-agnostic: never special-cases a
   * concrete model like ClickStat.
   */
  _ensureRelationshipClosure(blueprint) {
    if (!blueprint || typeof blueprint !== "object") return blueprint;
    blueprint.models = Array.isArray(blueprint.models) ? blueprint.models : [];
    blueprint.schema =
      blueprint.schema && typeof blueprint.schema === "object"
        ? blueprint.schema
        : {};
    blueprint.migrations = Array.isArray(blueprint.migrations)
      ? blueprint.migrations
      : [];
    blueprint.factories = Array.isArray(blueprint.factories)
      ? blueprint.factories
      : [];

    const modelSet = new Set(blueprint.models);
    const REL = [
      "hasmany",
      "hasone",
      "belongsto",
      "belongstomany",
      "morphmany",
      "morphone",
    ];
    const referenced = new Map(); // target -> { parent, type }

    const consider = (target, parent, type) => {
      if (!target || typeof target !== "string") return;
      const t = target.trim();
      if (!/^[A-Z][A-Za-z0-9]*$/.test(t)) return; // must look like a model class
      if (modelSet.has(t) || referenced.has(t)) return;
      referenced.set(t, { parent, type });
    };

    for (const [m, cols] of Object.entries(blueprint.schema)) {
      if (!cols || typeof cols !== "object") continue;
      for (const rawType of Object.values(cols)) {
        const [base, ...mods] = String(rawType || "").split(":");
        if (REL.includes(base.toLowerCase()) && mods[0]) {
          consider(mods[0], m, base.toLowerCase());
        }
      }
    }
    for (const r of blueprint.relationships || []) {
      if (r && r.target)
        consider(r.target, r.model, String(r.type || "").toLowerCase());
    }

    if (referenced.size === 0) return blueprint;

    for (const [target, info] of referenced) {
      const childSchema = {};
      if ((info.type === "hasmany" || info.type === "hasone") && info.parent) {
        childSchema[`${this._singularSnake(info.parent)}_id`] =
          "foreignId:constrained";
      }
      childSchema["created_at"] = "datetime";
      childSchema["updated_at"] = "datetime";
      blueprint.schema[target] = childSchema;
      blueprint.models.push(target);
      modelSet.add(target);
      const table = this._pluralSnakeLocal(target);
      if (!blueprint.migrations.includes(`create_${table}_table`)) {
        blueprint.migrations.push(`create_${table}_table`);
      }
      if (!blueprint.factories.includes(`${target}Factory`)) {
        blueprint.factories.push(`${target}Factory`);
      }
      this.log(
        `      🔗 Relationship closure: materialised missing model '${target}' (referenced by ${info.parent || "blueprint"}).`,
        "warning",
      );
    }
    return blueprint;
  }

  /**
   * MATERIALISASI SKEMA UNTUK MODEL YANG DIDEKLARASIKAN TAPI KOSONG (plan P1).
   * Model kecil sering menuliskan nama di `models` + `relationships` tetapi lupa
   * membuat entri `schema`-nya — generator deterministik lalu menurunkan tabel
   * tanpa kolom. Aturan yang dipakai IDENTIK dengan closure pass 1 (satu rumus
   * untuk generate dan `scripts/blueprint_repair.js`): hanya kolom yang memang
   * TERSIRAT dari relasi yang sudah dideklarasikan (FK `has_many`/`belongs_to`)
   * + bentuk kanonik `User` milik engine. Timestamp TIDAK ditambahkan — migrasi
   * generator selalu menempel `$table->timestamps()` sendiri.
   * Kolom DOMAIN spesifik tetap tugas prompt/regenerasi (P2/P3), bukan repair.
   * @returns {string[]} catatan deterministik (aman: tanpa token `<<`/`>>`)
   */
  _ensureDeclaredModelSchemas(blueprint) {
    const notes = [];
    if (!blueprint || typeof blueprint !== "object") return notes;
    blueprint.models = Array.isArray(blueprint.models) ? blueprint.models : [];
    blueprint.schema =
      blueprint.schema && typeof blueprint.schema === "object"
        ? blueprint.schema
        : {};
    const rels = Array.isArray(blueprint.relationships)
      ? blueprint.relationships
      : [];

    for (const m of blueprint.models) {
      if (typeof m !== "string" || !m) continue;
      const existing = blueprint.schema[m];
      if (existing && Object.keys(existing).length) continue;

      const cols = {};
      let why = "relasi";
      if (/^user$/i.test(m)) {
        Object.assign(cols, {
          name: "string",
          email: "string:unique",
          password: "text",
          role: "string:default(user)",
        });
        why = "kanonik User";
      } else {
        for (const r of rels) {
          if (!r || typeof r !== "object") continue;
          const type = String(r.type || "");
          // Child (hasMany/hasOne): FK tinggal di sisi model ini, merujuk induk.
          if (/^has(many|one)$/i.test(type) && r.target === m && r.model) {
            cols[`${this._singularSnake(r.model)}_id`] =
              "foreignId:constrained";
          }
          // Parent (belongsTo): FK merujuk target. belongsToMany memakai pivot,
          // bukan kolom tunggal -> dilewati.
          if (/^belongsTo$/i.test(type) && r.model === m && r.target) {
            cols[`${this._singularSnake(r.target)}_id`] =
              "foreignId:constrained";
          }
        }
      }
      if (!Object.keys(cols).length) continue; // jangan mengarang
      blueprint.schema[m] = cols;
      notes.push(`schema model '${m}' dimaterialisasi dari ${why}`);
    }
    return notes;
  }

  /**
   * Guard kolom fungsional blueprint (keyword-driven, name-agnostic).
   * Model kecil (0.8B) sering MENYALIN template <<PrimaryModel>>
   * (title/description/user_id) tanpa kolom yang sebenarnya dibutuhkan fitur inti
   * — mis. url-shortener kehilangan short_code/original_url. Karena generator
   * model/migration/seeder menurunkan kolom SECARA DETERMINISTIK dari
   * blueprint.schema, kolom yang hilang tak akan pernah muncul di kode. Deteksi
   * kapabilitas dari nama+deskripsi, lalu INJEKSI kolom fungsional yang hilang
   * memakai kosakata kanonik engine (short_code + original_url — sudah dikenali
   * seeder) agar route redirect & seeder tetap konsisten. Mengembalikan daftar
   * catatan untuk digabung ke blueprint._typeSafeIssues (agar tidak senyap).
   */
  _ensureFunctionalColumns(blueprint) {
    const notes = [];
    if (!blueprint || typeof blueprint !== "object") return notes;
    blueprint.schema =
      blueprint.schema && typeof blueprint.schema === "object"
        ? blueprint.schema
        : {};
    const schema = blueprint.schema;
    const text =
      `${blueprint.project_name || ""} ${blueprint.description || ""}`.toLowerCase();
    const isUser = (m) => /^user$/i.test(m);
    const hasCol = (cols, re) =>
      Object.keys(cols || {}).some((k) => re.test(k));

    const nonUser = Object.keys(schema).filter((m) => !isUser(m));
    const pickPrimary = (nameRe) =>
      nonUser.find((m) => nameRe.test(m.toLowerCase())) || nonUser[0];

    // 1) Short-link / redirect / permalink → butuh kunci pendek + URL tujuan.
    if (
      /shortener|short.?link|short.?url|url.?short|redirect|permalink|tiny.?url|deep.?link/.test(
        text,
      )
    ) {
      const m = pickPrimary(
        /url|link|short|redirect|slug|page|destination|target/,
      );
      if (m) {
        const cols = (schema[m] = schema[m] || {});
        if (
          !hasCol(
            cols,
            /(^|_)(short_?code|code|slug|hash|token|key)(_|$)|shortened/i,
          )
        ) {
          cols.short_code = "string:unique";
          notes.push(
            `Kolom fungsional di-inject: '${m}' (short-link) kehilangan kunci pendek → 'short_code: string:unique'.`,
          );
        }
        if (
          !hasCol(
            cols,
            /(^|_)(original_?url|long_?url|destin|target|origin|source|location)(_|$)|url|link|href/i,
          )
        ) {
          cols.original_url = "text";
          notes.push(
            `Kolom fungsional di-inject: '${m}' (short-link) kehilangan tujuan → 'original_url: text'.`,
          );
        }
        if (
          /analytic|track|statistic|\bstats?\b|metric|click|visit|counter/.test(
            text,
          ) &&
          !hasCol(cols, /click|count|visit|hit|metric|total|track/i)
        ) {
          cols.clicks = "integer";
          notes.push(
            `Kolom fungsional di-inject: '${m}' butuh penghitung analitik → 'clicks: integer'.`,
          );
        }
        this.log(
          `      \u{1F9E9} Functional-column guard: entity short-link '${m}' diperiksa/diperbaiki.`,
          "warning",
        );
      }
    }
    return notes;
  }

  // PascalCase -> snake_case singular (ShortUrl -> short_url)
  _singularSnake(name) {
    return String(name)
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase();
  }

  // PascalCase -> snake_case plural (ClickStat -> click_stats)
  _pluralSnakeLocal(name) {
    const snake = this._singularSnake(name);
    if (snake.endsWith("y") && !/[aeiou]y$/.test(snake))
      return snake.slice(0, -1) + "ies";
    if (/(s|sh|ch|x|z)$/.test(snake)) return snake + "es";
    return snake + "s";
  }

  /**
   * 🧩 P2b — Top-up domain: tambah model domain dari usulan kata-kunci SAMPAI
   * ambang MIN_DOMAIN_MODELS terpenuhi, TANPA membuang model hasil LLM.
   * Aturan anti-duplikat:
   *   • nama kembar setelah dinormalisasi (Short_url ≡ shortUrl) → lewati;
   *   • model primary turunan nama project (UrlShortener) dianggap kembar bila
   *     berbagi kata dengan model yang sudah ada (ShortUrl) → lewati;
   *   • anak yang beda konsep (InvoiceLineItem vs Invoice) tetap boleh masuk.
   * Deterministik & gratis: dipakai `blueprintApp` dan `scripts/blueprint_repair.js`.
   */
  _topUpDomainModels(blueprint, fallback) {
    if (!blueprint || typeof blueprint !== "object" || !fallback) return [];
    blueprint.models = Array.isArray(blueprint.models)
      ? blueprint.models
      : ["User"];
    if (!blueprint.schema || typeof blueprint.schema !== "object")
      blueprint.schema = {};
    for (const k of ["migrations", "seeders", "factories", "relationships"]) {
      if (!Array.isArray(blueprint[k])) blueprint[k] = [];
    }
    const norm = (s) => this._singularSnake(String(s).replace(/[-\s]+/g, "_"));
    const STOP = new Set([
      "app",
      "system",
      "platform",
      "manager",
      "tool",
      "ui",
      "web",
      "saas",
      "site",
      "module",
    ]);
    const tokensOf = (s) =>
      norm(s)
        .split("_")
        .filter((t) => t && !STOP.has(t));
    const domainCandidates = (fallback.models || []).filter(
      (m) => String(m).toLowerCase() !== "user",
    );
    const primaryDerived = domainCandidates[0];
    const added = [];
    for (const cand of domainCandidates) {
      if (countDomainModels(blueprint) >= MIN_DOMAIN_MODELS) break;
      const cols = fallback.schema && fallback.schema[cand];
      if (!cols || !Object.keys(cols).length) continue;
      if (blueprint.models.some((m) => norm(m) === norm(cand))) continue;
      if (
        cand === primaryDerived &&
        blueprint.models.some((m) =>
          tokensOf(cand).some((t) => tokensOf(m).includes(t)),
        )
      )
        continue;
      blueprint.models.push(cand);
      blueprint.schema[cand] = { ...cols };
      const table = this._pluralSnakeLocal(cand);
      if (!blueprint.migrations.includes(`create_${table}_table`)) {
        blueprint.migrations.push(`create_${table}_table`);
      }
      if (!blueprint.seeders.includes(`${cand}Seeder`))
        blueprint.seeders.push(`${cand}Seeder`);
      if (!blueprint.factories.includes(`${cand}Factory`))
        blueprint.factories.push(`${cand}Factory`);
      if (
        !blueprint.relationships.some(
          (r) => r && r.model === "User" && r.target === cand,
        )
      )
        blueprint.relationships.push({
          model: "User",
          type: "hasMany",
          target: cand,
        });
      if (
        !blueprint.relationships.some(
          (r) => r && r.model === cand && r.target === "User",
        )
      )
        blueprint.relationships.push({
          model: cand,
          type: "belongsTo",
          target: "User",
        });
      added.push(cand);
      this.log(
        `      🧩 Domain top-up: '${cand}' ditambahkan dari usulan kata-kunci (arsitektur belum utuh).`,
        "warning",
      );
    }
    return added;
  }

  /**
   * FIX #30 — Generate a minimal fallback blueprint when LLM fails to produce valid JSON.
   * Ensures pipeline can continue even if AI generation is unavailable.
   */
  _generateFallbackBlueprint(projectName, readmeContent) {
    this.log(
      `   🛟 Generating deterministic fallback blueprint for: ${projectName}`,
      "warning",
    );

    // Derive sensible model names from project name
    const cleanName = projectName
      .replace(/-/g, " ")
      .replace(/_/g, " ")
      .split(" ")
      .filter(
        (w) =>
          !["app", "system", "platform", "ui", "web"].includes(w.toLowerCase()),
      );

    let primaryModel =
      cleanName
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join("") || "Item";

    if (
      primaryModel.toLowerCase() === "user" ||
      primaryModel.toLowerCase() === "users"
    ) {
      primaryModel = "UserProfile";
    }

    const tableName = this._pluralSnakeLocal(primaryModel);

    // 💡 P2b: FALLBACK adalah sumber blueprint tipis terbanyak, bukan prompt.
    // Model 1.5B sering mengembalikan ≤ 1 model domain, lalu jalur enrich di
    // atas menimpa dengan fallback ini — jadi selama fallback berisi 2 model +
    // nama "-manager"/"-dashboard", regenerasi mahal apa pun tidak akan pernah
    // memenuhi ambang P2. Kandidat domain diambil dari blueprintHints (satu
    // rumus dengan prompt, seed README, dan gerbang bentuk), bukan angka kedua.
    const hints = deriveDomainHints(projectName, readmeContent);
    const hintCols = new Map(hints.models.map((m) => [m.name, m.cols]));
    const domainModels = [primaryModel];
    for (const m of hints.models) {
      const name = String(m.name);
      if (name.toLowerCase() === "user") continue;
      if (domainModels.includes(name)) continue;
      // +2 sebagai SLACK: top-up akan membuang kandidat yang kembar dengan model
      // hasil LLM; tanpa slack, 9/100 cache berhenti di 2 model domain (terukur).
      if (domainModels.length >= MIN_DOMAIN_MODELS + 2) break;
      domainModels.push(name);
    }

    // Kolom kanonik tiap model: SATU rumus lewat buildModelSchema (hint ->
    // OWNER -> pad timestamps). User selalu basis auth.
    const schema = {
      User: buildModelSchema("User", hintCols, MIN_COLUMNS_PER_MODEL),
    };
    for (const m of domainModels) {
      schema[m] = buildModelSchema(m, hintCols, MIN_COLUMNS_PER_MODEL);
    }

    const models = Array.from(new Set(["User", ...domainModels]));
    const migrations = Array.from(
      new Set([
        "create_users_table",
        ...domainModels.map((m) => `create_${this._pluralSnakeLocal(m)}_table`),
      ]),
    );
    const seeders = Array.from(
      new Set(["UserSeeder", ...domainModels.map((m) => `${m}Seeder`)]),
    );
    const factories = Array.from(
      new Set(["UserFactory", ...domainModels.map((m) => `${m}Factory`)]),
    );
    const kebabPrimary = primaryModel
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase();

    return {
      project_name: projectName,
      models,
      schema,
      migrations,
      // 🚫 Pola "<nama>-dashboard"/"<nama>-manager" dibuang: dulu fallback inilah
      // yang menutupi livewire hasil LLM sehingga nama generik selalu menang.
      // Nama layar nyata (table/form/detail) mengikuti template prompt P2.
      livewire_components: [
        `${kebabPrimary}-table`,
        `${kebabPrimary}-form`,
        `${kebabPrimary}-detail`,
      ],
      seeders,
      factories,
      routes: [
        "/dashboard",
        `/${tableName}`,
        `/${tableName}/create`,
        `/${tableName}/{id}`,
      ],
      pivot_tables: [],
      relationships: [
        ...domainModels.map((m) => ({
          model: "User",
          type: "hasMany",
          target: m,
        })),
        ...domainModels.map((m) => ({
          model: m,
          type: "belongsTo",
          target: "User",
        })),
      ],
      middleware: ["auth", "verified"],
      api_endpoints: [
        {
          method: "GET",
          path: `/api/v1/${tableName}`,
          controller: `${primaryModel}Controller@index`,
          middleware: ["auth:sanctum"],
        },
        {
          method: "POST",
          path: `/api/v1/${tableName}`,
          controller: `${primaryModel}Controller@store`,
          middleware: ["auth:sanctum"],
        },
      ],
      access_control: buildDefaultAccessControl({
        projectName,
        readmeContent,
        models: ["User", ...domainModels],
      }),
      security_policies: {
        roles: ["admin", "user"],
        permissions: [`manage-${tableName}`, "view-dashboard"],
        rate_limiting: { api: "60,1", auth: "5,1" },
        middleware_map: {},
      },
      async_jobs: [],
      ui_design_system: {
        color_palette: {
          primary: "#1e40af",
          secondary: "#64748b",
          accent: "#f59e0b",
          background: "#f8fafc",
          surface: "#ffffff",
        },
        typography: {
          heading_font: "Inter",
          body_font: "Inter",
          scale: "1.25",
        },
        layout: "sidebar-main",
        theme: "light",
        component_style: "rounded-xl shadow-sm border border-gray-200",
      },
    };
  }

  async record(cycleID) {
    this.log("📝 Phase 4: Finalization & Records...", "info");
    const sessionPath = path.join(
      this.rootPath,
      "memory",
      "short_term",
      "sessions",
    );
    await fs.ensureDir(sessionPath);
    const sessionFile = path.join(sessionPath, `session_${Date.now()}.json`);
    await fs.writeJson(
      sessionFile,
      {
        cycle: cycleID,
        audit: this.currentAudit?.id,
        plan: this.currentPlan?.id,
        timestamp: NexusClock.getISOTimestamp(),
      },
      { spaces: 2 },
    );
    await this.memoryPipeline.optimize();
  }

  async generateCycleSummary(cycleID) {
    const summary = {
      cycleID,
      timestamp: NexusClock.getISOTimestamp(),
      finalState: this.state,
      metrics: this.metrics,
      agentsInvolved: Array.from(this.activeAgents),
    };
    // 🧾 R3 SURFACING: verdict agregat (lastReadiness) ikut ditulis HANYA saat
    // NEXUS_REASONING=1 — flag OFF ⇒ shape JSON persis seperti dulu (byte-identik).
    // Fallback jujur "unknown" bila siklus mati sebelum cleanCodeAndVerify.
    if (require("./reasoning/ReasoningContract").isEnabled()) {
      summary.readiness = this.lastReadiness || {
        ready: false,
        status: "unknown",
        failedCriteria: [],
        unknownCriteria: [],
        note: "gate tidak jalan (siklus berhenti sebelum cleanCodeAndVerify)",
      };
    }
    await fs.ensureDir(this.summaryPath);
    await fs.writeJson(
      path.join(this.summaryPath, `cycle_summary_${cycleID}.json`),
      summary,
      { spaces: 2 },
    );
  }

  async logError(err) {
    const errorLog = path.join(this.summaryPath, "error_log.json");
    let logs = [];
    try {
      if (await fs.pathExists(errorLog)) logs = await fs.readJson(errorLog);
      logs.push({
        phase: err.phase,
        state: this.state,
        message: err.message,
        timestamp: err.timestamp,
        stack: err.stack,
      });
      await fs.writeJson(errorLog, logs, { spaces: 2 });
    } catch (e) {}
  }

  async getSystemStatus() {
    const stress = await this.resourceMonitor.checkStress();
    const agentHealth = this.agentRegistry
      ? this.agentRegistry.getHealthReport()
      : null;
    const typeSafeStatus = {
      enabled: this.typeSafeValidator.enabled,
      endpoint: this.typeSafeValidator.endpoint,
      model: this.typeSafeValidator.model,
    };
    console.log(
      `\n--- NEXUS STATUS: ${stress.metrics.mem_usage_pct}% RAM | ${stress.metrics.cpu_usage_pct}% CPU ---`,
    );
    console.log(
      `--- TypeSafe Gate: ${typeSafeStatus.enabled ? "ACTIVE (" + typeSafeStatus.model + ")" : "DISABLED (no TYPESAFE_API_KEY)"} ---\n`,
    );
    return { stress, agentHealth, typeSafeStatus };
  }

  wrapAsConditional(existing, added, context = "Nexus Knowledge") {
    const similarity = this.calculateSimilarity(existing, added);

    if (similarity > 0.75) {
      return `\n# NEXUS KNOWLEDGE CONSOLIDATED: ${context}\n${added}\n`;
    }

    // G2-03: Collision Accumulation Prevention
    if (
      existing.includes("NEXUS COLLISION RESOLVED") ||
      existing.includes("Opsi A:")
    ) {
      const regexA = /Opsi A:\s*\n([\s\S]*?)(?=\nOpsi B:)/i;
      const regexB = /Opsi B:\s*\n([\s\S]*?)(?=\n#|$)/i;
      const matchA = existing.match(regexA);
      const matchB = existing.match(regexB);

      const optA = matchA ? matchA[1].trim() : "";
      const optB = matchB ? matchB[1].trim() : "";
      const optC = added.trim();

      const scoreOption = (content) => {
        if (!content) return 0;
        let score = content.length * 0.1;
        if (content.includes("**METADATA")) score += 100;
        if (content.includes("# ")) score += 50;
        return score;
      };

      const options = [
        { id: "A", content: optA, score: scoreOption(optA) },
        { id: "B", content: optB, score: scoreOption(optB) },
        { id: "C", content: optC, score: scoreOption(optC) },
      ];

      options.sort((x, y) => y.score - x.score);
      const winnerContent = options[0].content;

      return `\n# NEXUS KNOWLEDGE CONSOLIDATED: ${context}\n${winnerContent}\n`;
    }

    return `\n# NEXUS COLLISION RESOLVED: ${context}\nOpsi A:\n${existing}\nOpsi B:\n${added}\n`;
  }

  /**
   * Extract domain tags from an agent prompt file by analyzing:
   * - The agent's filename (e.g., 'cyber-security' → ['cyber', 'security'])
   * - The # ROLE heading
   * - The ## Fokus / Focus section content
   * - Known keyword patterns in the first 2000 chars
   */
  _extractAgentTags(agentName, promptContent) {
    const tags = new Set();

    // 1. Tags from filename (split on hyphens)
    agentName.split("-").forEach((part) => {
      if (part.length > 1) tags.add(part.toLowerCase());
    });

    // 2. Tags from ROLE heading
    const roleMatch = promptContent.match(/^#\s+ROLE:\s*(.+)/im);
    if (roleMatch) {
      roleMatch[1]
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/[\s-]+/)
        .filter((w) => w.length > 2)
        .forEach((w) => tags.add(w));
    }

    // 3. Tags from Focus/Fokus section
    const focusRegex = new RegExp(
      "##\\s*(?:\\d+\\.\\s*)?(?:Fokus|Focus(?:\\s+(?:Utama|Area))?)\\s*\\n([\\s\\S]*?)(?=\\n##|\\n---|\\n$)",
      "i",
    );
    const focusMatch = promptContent.match(focusRegex);
    if (focusMatch) {
      focusMatch[1]
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/[\s-]+/)
        .filter((w) => w.length > 2)
        .forEach((w) => tags.add(w));
    }

    // 4. Keyword extraction from content (first 2000 chars)
    const snippet = promptContent.substring(0, 2000).toLowerCase();
    const DOMAIN_KEYWORDS = [
      "security",
      "cyber",
      "auth",
      "cryptography",
      "protection",
      "permission",
      "encryption",
      "database",
      "migration",
      "eloquent",
      "sql",
      "query",
      "schema",
      "model",
      "documentation",
      "readme",
      "doc",
      "tdd",
      "testing",
      "test",
      "sandbox",
      "assertion",
      "qa",
      "performance",
      "seo",
      "speed",
      "optimization",
      "cache",
      "cdn",
      "lighthouse",
      "ui",
      "ux",
      "frontend",
      "blade",
      "design",
      "tailwind",
      "responsive",
      "accessibility",
      "a11y",
      "css",
      "html",
      "javascript",
      "typescript",
      "react",
      "vue",
      "angular",
      "svelte",
      "git",
      "vcs",
      "version",
      "branch",
      "worktree",
      "commit",
      "laravel",
      "livewire",
      "inertia",
      "filament",
      "alpine",
      "api",
      "rest",
      "graphql",
      "websocket",
      "streaming",
      "docker",
      "devops",
      "ci",
      "deployment",
      "nginx",
      "apache",
      "ssl",
      "mobile",
      "android",
      "ios",
      "capacitor",
      "pwa",
      "email",
      "notification",
      "sms",
      "whatsapp",
      "payment",
      "midtrans",
      "subscription",
      "monetization",
      "image",
      "media",
      "upload",
      "asset",
      "optimization",
      "branding",
      "brand",
      "creative",
      "copywriter",
      "marketing",
      "chrome",
      "extension",
      "web3",
      "blockchain",
      "wasm",
      "redis",
      "caching",
      "queue",
      "job",
      "event",
      "log",
      "monitoring",
      "sentry",
      "error",
      "debug",
      "refactor",
      "architecture",
      "pattern",
      "component",
      "oauth",
      "jwt",
      "sanctum",
      "passport",
      "role",
      "i18n",
      "timezone",
      "locale",
      "currency",
      "search",
      "algolia",
      "elasticsearch",
      "fulltext",
    ];
    DOMAIN_KEYWORDS.forEach((kw) => {
      if (snippet.includes(kw)) tags.add(kw);
    });

    // Remove overly generic words
    [
      "yang",
      "dan",
      "untuk",
      "dari",
      "dengan",
      "ini",
      "anda",
      "akan",
      "human",
      "nexus",
      "agent",
      "role",
      "senior",
      "specialist",
      "engineer",
    ].forEach((w) => tags.delete(w));

    return Array.from(tags);
  }

  /**
   * Extract metadata from a skill file (workflow .md or SKILL.md)
   * Returns { name, description, tags, source }
   */
  _extractSkillMeta(filePath, content) {
    const name = path
      .basename(filePath, ".md")
      .replace(/^SKILL$/i, path.basename(path.dirname(filePath)));
    const tags = new Set();

    // 1. Tags from filename and parent directory names
    const relParts = filePath.replace(/\\/g, "/").split("/");
    relParts.forEach((part) => {
      part
        .replace(/\.md$/i, "")
        .split("-")
        .forEach((seg) => {
          if (seg.length > 2) tags.add(seg.toLowerCase());
        });
    });

    // 2. Parse YAML frontmatter (for .agents/skills SKILL.md files)
    let description = "";
    const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---/);
    if (fmMatch) {
      const nameMatch = fmMatch[1].match(/^name:\s*(.+)/m);
      const descMatch = fmMatch[1].match(/^description:\s*(.+)/m);
      if (nameMatch) {
        nameMatch[1]
          .trim()
          .split(/[-\s]+/)
          .forEach((w) => {
            if (w.length > 2) tags.add(w.toLowerCase());
          });
      }
      if (descMatch) {
        description = descMatch[1].trim();
        // Extract keywords from description
        description
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, " ")
          .split(/[\s-]+/)
          .filter((w) => w.length > 3)
          .forEach((w) => tags.add(w));
      }
    }

    // 3. Extract from NEXUS SEMANTIC TAGS
    const tagRegex =
      />\s*\*\*METADATA\s*\(NEXUS\s*SEMANTIC\s*TAGS\)\*\*:\s*\[(.*?)\]/gi;
    const tagMatches = [...content.matchAll(tagRegex)];
    for (const match of tagMatches) {
      if (match[1]) {
        match[1].split(",").forEach((t) => {
          const tt = t.trim().toLowerCase();
          if (tt.length > 1) tags.add(tt);
        });
      }
    }

    // 4. Extract from first heading for summary if no frontmatter description
    if (!description) {
      const headingMatch = content.match(/^#\s+(.+)/m);
      if (headingMatch) description = headingMatch[1].trim();
    }

    // 5. Extract meaningful keywords from the first 1000 chars of content
    const snippet = content.substring(0, 1000).toLowerCase();
    const SKILL_KEYWORDS = [
      "security",
      "database",
      "testing",
      "performance",
      "seo",
      "ui",
      "ux",
      "frontend",
      "backend",
      "design",
      "branding",
      "brand",
      "css",
      "html",
      "javascript",
      "react",
      "tailwind",
      "animation",
      "motion",
      "responsive",
      "mobile",
      "chrome",
      "extension",
      "devops",
      "docker",
      "deployment",
      "api",
      "graphql",
      "rest",
      "websocket",
      "laravel",
      "livewire",
      "blade",
      "eloquent",
      "image",
      "visual",
      "creative",
      "typography",
      "layout",
      "accessibility",
      "a11y",
      "marketing",
      "copywriter",
      "monetization",
      "payment",
      "subscription",
      "git",
      "vcs",
      "version",
      "architecture",
      "pattern",
      "component",
      "email",
      "notification",
      "search",
      "cache",
      "redis",
      "queue",
      "web3",
      "blockchain",
      "wasm",
      "pwa",
      "android",
      "ios",
      "auth",
      "oauth",
      "jwt",
      "role",
      "permission",
      "encryption",
      "monitoring",
      "logging",
      "error",
      "debug",
      "refactor",
      "i18n",
      "timezone",
      "currency",
      "locale",
    ];
    SKILL_KEYWORDS.forEach((kw) => {
      if (snippet.includes(kw)) tags.add(kw);
    });

    // Remove overly generic words
    [
      "the",
      "and",
      "for",
      "with",
      "that",
      "this",
      "from",
      "your",
      "skill",
      "nexus",
      "human",
      "yang",
      "dan",
      "untuk",
      "dari",
      "dengan",
    ].forEach((w) => tags.delete(w));

    return {
      name: name,
      description: description.substring(0, 500),
      tags: Array.from(tags),
      source: filePath,
    };
  }

  /**
   * Scan all skill sources and return an array of skill metadata objects.
   * Sources: agent/workflows/, .agents/skills/, memory/distilled/
   */
  async _scanAllSkillSources() {
    const fg = require("fast-glob");
    const skills = [];

    // Source 1: agent/workflows/ (internal + external skill files)
    const workflowBasePath = this.skillPath;
    if (await fs.pathExists(workflowBasePath)) {
      const normalizedWf = workflowBasePath.replace(/\\/g, "/");
      const wfFiles = fg.sync("**/*.{md,MD}", {
        cwd: normalizedWf,
        onlyFiles: true,
      });
      for (const file of wfFiles) {
        try {
          const fullPath = path.join(workflowBasePath, file);
          const content = await fs.readFile(fullPath, "utf8");
          const meta = this._extractSkillMeta(fullPath, content);
          meta.sourceType = "workflow";
          meta.relativePath = `agent/workflows/${file}`;
          skills.push(meta);
        } catch (err) {
          this.log(
            `   ⚠️ Failed to read workflow skill ${file}: ${err.message}`,
            "warning",
          );
        }
      }
    }

    // Source 2: .agents/skills/ (external SKILL.md files)
    const externalSkillsPath = path.join(this.rootPath, ".agents", "skills");
    if (await fs.pathExists(externalSkillsPath)) {
      // Only scan top-level SKILL.md per skill folder
      const extDirs = await fs.readdir(externalSkillsPath, {
        withFileTypes: true,
      });
      for (const dir of extDirs) {
        if (!dir.isDirectory()) continue;
        const skillMdPath = path.join(externalSkillsPath, dir.name, "SKILL.md");
        if (await fs.pathExists(skillMdPath)) {
          try {
            const content = await fs.readFile(skillMdPath, "utf8");
            const meta = this._extractSkillMeta(skillMdPath, content);
            meta.sourceType = "external-skill";
            meta.relativePath = `.agents/skills/${dir.name}/SKILL.md`;
            skills.push(meta);
          } catch (err) {
            this.log(
              `   ⚠️ Failed to read external skill ${dir.name}: ${err.message}`,
              "warning",
            );
          }
        }
      }
    }

    // Source 3: memory/distilled/ (wisdom nodes) — merged with Obsidian Vault
    const mergedDistilled = this.obsidianBridge.isActive()
      ? await this.obsidianBridge.getMergedFiles(
          this.knowledgePath,
          "knowledge",
          ["NEXUS_HUB_INDEX.md", "NEXUS_NEURAL_MAP.md"],
        )
      : (await fs.pathExists(this.knowledgePath))
        ? fg
            .sync("**/*.{md,MD}", {
              cwd: this.knowledgePath.replace(/\\/g, "/"),
              ignore: ["NEXUS_HUB_INDEX.md", "NEXUS_NEURAL_MAP.md"],
              onlyFiles: true,
            })
            .map((f) => ({
              file: f,
              fullPath: path.join(this.knowledgePath, f),
              source: "local",
            }))
        : [];

    for (const entry of mergedDistilled) {
      try {
        const content = await fs.readFile(entry.fullPath, "utf8");
        const meta = this._extractSkillMeta(entry.fullPath, content);
        meta.sourceType =
          entry.source === "obsidian-vault" ? "vault-knowledge" : "distilled";
        meta.relativePath =
          entry.source === "obsidian-vault"
            ? `vault://${entry.file}`
            : `memory/distilled/${entry.file}`;
        skills.push(meta);
      } catch (err) {
        this.log(
          `   ⚠️ Failed to read distilled node ${entry.file}: ${err.message}`,
          "warning",
        );
      }
    }

    return skills;
  }

  /**
   * Recursively find all agent .md files in a directory.
   * Returns array of { name, fullPath, relativePath }
   */
  async _findAllAgentFiles(dir, prefix = "") {
    const results = [];
    if (!(await fs.pathExists(dir))) return results;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.name.startsWith("_")) continue;

      if (entry.isDirectory()) {
        const subResults = await this._findAllAgentFiles(fullPath, relPath);
        results.push(...subResults);
      } else if (entry.name.endsWith(".md")) {
        results.push({
          name: entry.name.replace(".md", ""),
          fullPath: fullPath,
          relativePath: relPath,
        });
      }
    }
    return results;
  }

  async massUpdateSkills() {
    this.log(
      "📚 Initiating Semantic Mass Update (HUB ➔ Skills + Skill Registry)...",
      "info",
    );

    // ═══════════════════════════════════════════════════════════
    // PHASE 1: Scan all skill sources
    // ═══════════════════════════════════════════════════════════
    const allSkills = await this._scanAllSkillSources();
    const workflowSkills = allSkills.filter((s) => s.sourceType === "workflow");
    const externalSkills = allSkills.filter(
      (s) => s.sourceType === "external-skill",
    );
    const distilledSkills = allSkills.filter(
      (s) => s.sourceType === "distilled",
    );

    this.log(
      `   🔍 Found ${workflowSkills.length} workflow skills, ${externalSkills.length} external skills, ${distilledSkills.length} distilled wisdom nodes.`,
      "info",
    );

    // ═══════════════════════════════════════════════════════════
    // PHASE 2: Discover ALL agent prompt files (recursive)
    // ═══════════════════════════════════════════════════════════
    const allAgentFiles = await this._findAllAgentFiles(this.agentPath);
    this.log(`   🤖 Found ${allAgentFiles.length} agent prompt files.`, "info");
    if (allAgentFiles.length === 0) {
      this.log("   ℹ️ No agent prompt files found to update.", "info");
      return;
    }

    // Wildcard agents — these receive ALL skills
    const WILDCARD_AGENTS = ["guru", "orchestrator", "pipeline-architect"];

    let updatedAgentsCount = 0;
    let totalSkillsInjected = 0;

    // ═══════════════════════════════════════════════════════════
    // PHASE 3: For each agent, extract tags & match skills
    // ═══════════════════════════════════════════════════════════
    const MAX_SKILLS_PER_AGENT = Infinity; // Tanpa batas
    const MAX_SKILL_SUMMARY_CHARS = 500;
    const MAX_INJECT_SKILL_KB = 5000; // Tanpa batas (5MB)

    // LEGACY: Read distilled wisdom for DEEP WISDOM INJECTION (preserved)
    const wisdomNodes = [];
    for (const skill of distilledSkills) {
      try {
        const content = await fs.readFile(skill.source, "utf8");
        const tags = await this.getSemanticTags(skill.source);
        wisdomNodes.push({ name: path.basename(skill.source), content, tags });
      } catch (err) {
        /* already logged during scan */
      }
    }

    // Legacy tag mappings for DEEP WISDOM INJECTION (preserved for backward compat).
    // Kunci untuk scanner yang sudah diarsipkan (database-architect, documentation-
    // architect, seo-performance-specialist, vcs-architect) dihapus saat pembersihan
    // tools — nama tsb tak lagi menjadi agen aktif.
    const legacyAgentMappings = {
      "cyber-security": [
        "security",
        "cyber",
        "auth",
        "cryptography",
        "protection",
        "htaccess",
        "permission",
      ],
      "looping-tester": ["tdd", "testing", "test", "sandbox", "assertion"],
      "ux-engineer": [
        "ui",
        "ux",
        "frontend",
        "blade",
        "design",
        "tailwind",
        "responsive",
        "a11y",
        "accessibility",
        "chrome-extensions",
        "chrome",
        "extension",
      ],
      guru: ["*"],
      orchestrator: ["*"],
      "pipeline-architect": ["*"],
    };

    // ─── NEW: Backup Mechanism for Rollback ───
    const backupDir = path.join(
      this.rootPath,
      ".nexus_backup_prompts_" + Date.now(),
    );
    try {
      this.log(
        `   📦 Creating backup of prompt files at ${backupDir}...`,
        "info",
      );
      await fs.copy(this.agentPath, backupDir);
    } catch (err) {
      this.log(
        `   ❌ Failed to create backup: ${err.message}. Aborting.`,
        "error",
      );
      return;
    }

    try {
      for (const agent of allAgentFiles) {
        let promptContent;
        try {
          promptContent = await fs.readFile(agent.fullPath, "utf8");
        } catch (err) {
          this.log(
            `   ⚠️ Failed to read agent ${agent.name}: ${err.message}`,
            "warning",
          );
          continue;
        }

        const isWildcard = WILDCARD_AGENTS.includes(agent.name);

        // ─── NEW: Dynamic Skill Registry Injection ───
        const agentTags = this._extractAgentTags(agent.name, promptContent);

        // Match skills (workflow + external) to this agent
        const nonDistilledSkills = [...workflowSkills, ...externalSkills];
        let matchedSkills;
        if (isWildcard) {
          matchedSkills = nonDistilledSkills;
        } else {
          matchedSkills = nonDistilledSkills.filter((skill) => {
            const overlap = skill.tags.filter((t) => agentTags.includes(t));
            return overlap.length >= 1;
          });
        }

        // Sort by match score (most matching tags first), then limit
        if (!isWildcard) {
          matchedSkills.sort((a, b) => {
            const scoreA = a.tags.filter((t) => agentTags.includes(t)).length;
            const scoreB = b.tags.filter((t) => agentTags.includes(t)).length;
            return scoreB - scoreA;
          });
        }
        if (MAX_SKILLS_PER_AGENT !== Infinity) {
          matchedSkills = matchedSkills.slice(0, MAX_SKILLS_PER_AGENT);
        }

        // ─── LEGACY: Deep Wisdom Injection (preserved) ───
        const legacyTags = legacyAgentMappings[agent.name];
        let wisdomInjection = "";
        if (legacyTags && wisdomNodes.length > 0) {
          const MAX_NODES_PER_AGENT = 30;
          const MAX_INJECT_KB = 200;

          const matchingWisdom = wisdomNodes
            .filter((node) => {
              if (legacyTags.includes("*")) return true;
              return node.tags.some((tag) => legacyTags.includes(tag));
            })
            .slice(0, MAX_NODES_PER_AGENT);

          if (matchingWisdom.length > 0) {
            wisdomInjection = `## 🧠 DEEP WISDOM INJECTION (Phase 5 Institutionalization)\n> Data ini adalah bagian dari memori inti agen yang diserap dari Knowledge Base.\n\n`;
            for (const node of matchingWisdom) {
              wisdomInjection += `### 📘 KNOWLEDGE: ${node.name.toUpperCase()}\n\n${node.content.trim()}\n\n`;
            }
            const injectionKB =
              Buffer.byteLength(wisdomInjection, "utf8") / 1024;
            if (injectionKB > MAX_INJECT_KB) {
              wisdomInjection =
                wisdomInjection.substring(0, MAX_INJECT_KB * 1024) +
                "\n\n...[truncated]";
              this.log(
                `   ⚠️ Wisdom injection truncated at ${MAX_INJECT_KB}KB for ${agent.name}`,
                "warning",
              );
            }
          }
        }

        // Skip if nothing to inject
        if (matchedSkills.length === 0 && !wisdomInjection) continue;

        // ─── Build Skill Registry section ───
        let skillRegistryContent = "";
        if (matchedSkills.length > 0) {
          skillRegistryContent = `## 🎯 SKILL REGISTRY (Auto-Injected)\n> Skills ini diinjeksikan secara otomatis berdasarkan kecocokan domain agent.\n> Total: ${matchedSkills.length} skills matched untuk agent "${agent.name}"\n\n`;
          for (const skill of matchedSkills) {
            const desc = skill.description
              ? skill.description.substring(0, MAX_SKILL_SUMMARY_CHARS)
              : "(No description)";
            skillRegistryContent += `### 📦 SKILL: ${skill.name}\n> ${desc}\n> Source: \`${skill.relativePath}\`\n\n`;
          }

          // Enforce size limit
          const skillKB =
            Buffer.byteLength(skillRegistryContent, "utf8") / 1024;
          if (skillKB > MAX_INJECT_SKILL_KB) {
            skillRegistryContent =
              skillRegistryContent.substring(0, MAX_INJECT_SKILL_KB * 1024) +
              "\n\n...[truncated]";
            this.log(
              `   ⚠️ Skill registry truncated at ${MAX_INJECT_SKILL_KB}KB for ${agent.name}`,
              "warning",
            );
          }
        }

        // ─── Assemble final prompt content ───
        // Clean out old injected sections
        let cleanPrompt = promptContent
          .replace(
            /\n*## 🎯 SKILL REGISTRY[\s\S]*?(?=\n## 🧠 DEEP WISDOM|$)/,
            "",
          )
          .replace(/\n*## 🧠 DEEP WISDOM INJECTION[\s\S]*/, "")
          .trimEnd();

        // Append new sections
        let newPromptContent = cleanPrompt;
        if (skillRegistryContent) {
          newPromptContent += "\n\n" + skillRegistryContent;
        }
        if (wisdomInjection) {
          newPromptContent += "\n\n" + wisdomInjection;
        }

        await fs.writeFile(agent.fullPath, newPromptContent, "utf8");

        const parts = [];
        if (matchedSkills.length > 0)
          parts.push(`${matchedSkills.length} skills`);
        if (wisdomInjection) parts.push("wisdom");
        this.log(
          `   ✅ Updated agent: ${agent.name} (${parts.join(" + ")})`,
          "success",
        );
        updatedAgentsCount++;
        totalSkillsInjected += matchedSkills.length;
      }

      this.log(
        `✨ Mass Update Complete: ${updatedAgentsCount} agent prompts updated, ${totalSkillsInjected} total skill references injected.`,
        "success",
      );
    } catch (fatalError) {
      this.log(
        `   ❌ Fatal error during update: ${fatalError.message}. Rolling back...`,
        "error",
      );
      try {
        await fs.emptyDir(this.agentPath);
        await fs.copy(backupDir, this.agentPath);
        this.log(`   ✅ Rollback successful. Prompts restored.`, "success");
      } catch (rollbackErr) {
        this.log(
          `   🚨 CRITICAL: Rollback failed: ${rollbackErr.message}. Manual recovery from ${backupDir} required.`,
          "error",
        );
      }
    } finally {
      await fs.remove(backupDir).catch(() => {});
    }
  }

  async massRefactor() {
    this.log("🔄 Initiating Semantic Mass Refactor (Golden ➔ HUB)...", "info");

    const goldenDir = path.join(this.rootPath, "golden");
    if (!(await fs.pathExists(goldenDir))) {
      this.log(
        "⚠️ Golden directory does not exist. Skipping refactor.",
        "warning",
      );
      return;
    }

    // 1. Scan golden/ for all .md files recursively
    const fg = require("fast-glob");
    const normalizedGolden = goldenDir.replace(/\\/g, "/");
    const goldenFiles = fg.sync("**/*.{md,MD}", {
      cwd: normalizedGolden,
      ignore: ["harvest/**"], // ignore harvested project outputs, only process golden templates/standards
      onlyFiles: true,
    });

    this.log(
      `   🔍 Found ${goldenFiles.length} golden template files.`,
      "info",
    );

    let refactoredCount = 0;

    for (const file of goldenFiles) {
      const goldenFullPath = path.join(goldenDir, file);
      const goldenContent = await fs.readFile(goldenFullPath, "utf8");
      const basename = path.basename(file);

      // Standardize name (NEXUS_ prefix and uppercase)
      const cleanBasename = basename
        .replace(/^NEXUS_/i, "")
        .replace(".md", "")
        .toUpperCase();
      const standardizedName = `NEXUS_${cleanBasename}.md`;

      // 2. Search for a matching file in memory/distilled/ recursively
      const normalizedDistilled = this.knowledgePath.replace(/\\/g, "/");
      const distilledFiles = fg.sync("**/*.{md,MD}", {
        cwd: normalizedDistilled,
        ignore: ["NEXUS_HUB_INDEX.md", "NEXUS_NEURAL_MAP.md"],
        onlyFiles: true,
      });

      // Find matching distilled file (by name comparison ignoring NEXUS_ prefix and case)
      let matchedRelPath = null;
      for (const df of distilledFiles) {
        const dfBasename = path
          .basename(df)
          .replace(/^NEXUS_/i, "")
          .replace(".md", "")
          .toUpperCase();
        if (dfBasename === cleanBasename) {
          matchedRelPath = df;
          break;
        }
      }

      const calculateMetrics = (content) => {
        let security = 0.5;
        let stability = 0.5;
        let performance = 0.5;
        let readability = 0.5;

        const headingsCount = (content.match(/^#+ /gm) || []).length;
        if (headingsCount > 5) readability += 0.2;
        const boldCount = (content.match(/\*\*.*?\*\*/g) || []).length;
        if (boldCount > 10) readability += 0.2;

        if (
          /security|guardrail|allow|protect|sanitize|permission|auth|role/i.test(
            content,
          )
        )
          security += 0.3;
        if (/test|tdd|verify|assert|stable|error|exception/i.test(content))
          stability += 0.3;
        if (/performance|speed|optimize|cache|fast|latency/i.test(content))
          performance += 0.3;

        return {
          security: Math.min(1.0, security),
          stability: Math.min(1.0, stability),
          performance: Math.min(1.0, performance),
          readability: Math.min(1.0, readability),
        };
      };

      if (matchedRelPath) {
        const distilledFullPath = path.join(this.knowledgePath, matchedRelPath);
        const distilledContent = await fs.readFile(distilledFullPath, "utf8");

        // 3. Compare them using DecisionEngine resolve
        const options = [
          {
            id: "existing",
            scores: calculateMetrics(distilledContent),
            content: distilledContent,
          },
          {
            id: "golden",
            scores: calculateMetrics(goldenContent),
            content: goldenContent,
          },
        ];

        const result = this.decisionEngine.resolve(options, "refactor");
        this.log(
          `   ⚖️ DecisionEngine: Comparing existing vs golden for ${basename} (Winner: ${result.winner.id})`,
          "info",
        );

        // 4. Merge safely using wrapAsConditional
        const mergedContent = this.wrapAsConditional(
          distilledContent,
          goldenContent,
          `Refactor from Golden: ${basename}`,
        );

        // Update file
        await this.distiller.updateVersionHeader(
          distilledFullPath,
          mergedContent,
        );
        this.log(
          `   🔄 Safely merged and updated: ${matchedRelPath}`,
          "success",
        );
        refactoredCount++;
      } else {
        // 5. No match: Copy to distilled/standards/ (or default distilled category)
        const standardsDir = path.join(this.knowledgePath, "standards");
        await fs.ensureDir(standardsDir);
        const destPath = path.join(standardsDir, standardizedName);

        await fs.writeFile(destPath, goldenContent, "utf8");
        await this.distiller.updateVersionHeader(destPath, goldenContent);
        this.log(
          `   📂 Copied new golden standard: standards/${standardizedName}`,
          "success",
        );
        refactoredCount++;
      }
    }

    // 6. Regenerate index files
    if (refactoredCount > 0) {
      this.log("   📚 Regenerating HUB Master Index & Neural Map...", "info");
      await this.distiller.generateHubIndex();
      await this.distiller.generateNeuralMap();
      // Rebuild vector index
      await this.semanticEngine.invalidateCache();
      await this.semanticEngine.buildIndex();
    }

    this.log(
      `✨ Mass Refactor Complete: ${refactoredCount} files refactored successfully.`,
      "success",
    );
  }

  calculateSimilarity(str1, str2) {
    if (!str1 || !str2) return 0;
    if (str1 === str2) return 1;

    // Fix BUG-13 & BUG-21: Pre-truncate strings by bytes safely to prevent JaroWinklerDistance OOM/hang on huge files
    const len1 = Buffer.byteLength(str1, "utf8");
    const len2 = Buffer.byteLength(str2, "utf8");
    const safe1 =
      len1 > 10000
        ? Buffer.from(str1, "utf8").subarray(0, 10000).toString("utf8")
        : str1;
    const safe2 =
      len2 > 10000
        ? Buffer.from(str2, "utf8").subarray(0, 10000).toString("utf8")
        : str2;

    const natural = require("natural");
    const rawSimilarity = natural.JaroWinklerDistance(safe1, safe2);
    return Math.pow(rawSimilarity, 2);
  }
}

module.exports = NexusEngine;
