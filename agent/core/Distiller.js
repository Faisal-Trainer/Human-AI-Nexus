const fs = require("fs-extra");
const path = require("path");
const crypto = require("crypto");
const NexusClock = require("./NexusClock");
const SemanticEngine = require("./SemanticEngine");
// FIX #25 — NativeBridge masih dipakai di applySemanticLinking, tapi tidak diinstansiasi di constructor
// Import tetap ada karena diperlukan saat native binary tersedia
const NativeBridge = require("./NativeBridge");

class Distiller {
  constructor(knowledgePath) {
    this.knowledgePath = knowledgePath;
    // Determine root and memory directory. In production `knowledgePath` points to
    // <memory>/distilled, sehingga memory dir sebenarnya satu level di atasnya.
    // Re-root ke <possibleRoot>/memory HANYA bila knowledgePath memang berada di
    // dalam memory production itu. Untuk folder lain (mis. temp test di scratch/ yang
    // kebetulan punya sibling <root>/memory), gunakan knowledgePath langsung -
    // kalau tidak, getFiles() memindai memory asli dan melewatkan target test.
    const possibleRoot = path.resolve(knowledgePath, "..", "..");
    const possibleMemory = path.join(possibleRoot, "memory");
    const relToMemory = path.relative(
      possibleMemory,
      path.resolve(knowledgePath),
    );
    const insideMemory =
      relToMemory === "" ||
      (!!relToMemory &&
        !relToMemory.startsWith("..") &&
        !path.isAbsolute(relToMemory));
    if (fs.pathExistsSync(possibleMemory) && insideMemory) {
      this._rootPath = possibleRoot;
      this.memoryPath = possibleMemory;
    } else {
      // Test / standalone environment - treat the given path as the memory directory
      this._rootPath = possibleRoot;
      this.memoryPath = knowledgePath;
    }
    this.prefix = "NEXUS_";
    this.semanticEngine = new SemanticEngine(this.memoryPath);
  }

  /**
   * Get all knowledge files recursively
   */
  getFiles() {
    const fg = require("fast-glob");
    const normalizedPath = this.memoryPath.replace(/\\/g, "/");
    return fg.sync("**/*.{md,MD}", {
      cwd: normalizedPath,
      ignore: [
        "INDEX.md",
        "NEXUS_HUB_INDEX.md",
        "NEXUS_NEURAL_MAP.md",
        "INDEX_NEURAL_MAP.md",
        "short_term/**",
        "cache/**",
        "operational/indexes/**",
        "references/**",
      ],
      onlyFiles: true,
    });
  }

  /**
   * Standardize all filenames in HUB to NEXUS_ prefix recursively
   */
  async standardizeNames() {
    console.log("🏷️ Distiller: Standardizing HUB filenames recursively...");
    const files = this.getFiles();

    for (const file of files) {
      const basename = path.basename(file);
      if (basename === ".gitkeep") continue;

      if (
        this.activeRack &&
        !file.replace(/\\/g, "/").includes(`distilled/${this.activeRack}/`)
      ) {
        continue;
      }

      if (!basename.startsWith(this.prefix)) {
        const oldPath = path.join(this.memoryPath, file);
        const newBasename = this.prefix + basename.toUpperCase();
        const newPath = path.join(path.dirname(oldPath), newBasename);

        if (!(await fs.pathExists(newPath))) {
          await fs.move(oldPath, newPath);
          console.log(`   ✅ Renamed: ${basename} ➔ ${newBasename}`);
        } else {
          const oldContent = await fs.readFile(oldPath, "utf8");
          const existingContent = await fs.readFile(newPath, "utf8");

          const merged = `
# 🛠 NEXUS AUTO-MERGE: ${newBasename}
> Gabungan otomatis antara file lama (${basename}) dan file eksisting.

### 🧩 Pilihan Opsi Tak Terbatas:

#### Opsi A: Konten Eksisting
${existingContent.trim()}

---

#### Opsi B: Konten Baru (${basename})
${oldContent.trim()}

---
*Merged by Nexus Distiller | Protokol: Multi-Option | Date: ${new Date().toLocaleDateString()}*
`;
          await this.updateVersionHeader(newPath, merged);
          await fs.remove(oldPath);
          console.log(
            `   🔄 Multi-Option Merge: ${basename} into ${newBasename}`,
          );
        }
      }
    }
  }

  /**
   * Distill JSON agent logs from logs/agents/ into Markdown audit reports.
   */
  async distillJSONLogs() {
    console.log(
      "📊 Distiller: Distilling JSON Agent Logs into Audit Reports...",
    );
    const fg = require("fast-glob");
    const logsDir = path.join(this._rootPath, "logs", "agents");

    if (!(await fs.pathExists(logsDir))) return;

    const jsonFiles = fg.sync("*.json", { cwd: logsDir, onlyFiles: true });

    for (const file of jsonFiles) {
      const filePath = path.join(logsDir, file);
      let logs;
      try {
        logs = await fs.readJson(filePath);
      } catch (e) {
        console.warn(`   ⚠️ Failed to read ${file}: ${e.message}`);
        continue;
      }

      if (!Array.isArray(logs) || logs.length === 0) continue;

      const timestamp = new Date().toLocaleDateString();
      const dateStr = path.basename(file, ".json");

      let mdContent = `# 📊 NEXUS AGENT PERFORMANCE LOG: ${dateStr}\n`;
      mdContent += `> **Protocol**: Autonomous Log Distillation | **Source**: \`logs/agents/${file}\` | **Distilled At**: ${timestamp}\n\n`;

      // Group by trace_id
      const traces = {};
      for (const log of logs) {
        if (!log.trace_id) continue;
        if (!traces[log.trace_id]) traces[log.trace_id] = [];
        traces[log.trace_id].push(log);
      }

      let totalAgents = new Set();
      let fastestAgent = { agent: "-", duration: Infinity };
      let slowestAgent = { agent: "-", duration: 0 };
      let totalDuration = 0;
      let logCount = 0;

      for (const [traceId, events] of Object.entries(traces)) {
        mdContent += `## ⏱️ Trace: \`${traceId}\`\n`;
        let traceDuration = 0;
        for (const event of events) {
          if (event.duration_ms !== undefined) {
            mdContent += `- **${event.agent || "Unknown"}**: ${event.duration_ms}ms\n`;
            if (event.agent) totalAgents.add(event.agent);
            traceDuration += event.duration_ms;
            totalDuration += event.duration_ms;
            logCount++;

            if (event.duration_ms < fastestAgent.duration)
              fastestAgent = {
                agent: event.agent,
                duration: event.duration_ms,
              };
            if (event.duration_ms > slowestAgent.duration)
              slowestAgent = {
                agent: event.agent,
                duration: event.duration_ms,
              };
          }
        }
        mdContent += `- **Total Trace Duration**: ${traceDuration}ms\n\n`;
      }

      mdContent += `## 📈 Performance Summary\n`;
      mdContent += `- **Total Agents Involved**: ${totalAgents.size}\n`;
      mdContent += `- **Total Log Entries Processed**: ${logCount}\n`;
      mdContent += `- **Total Combined Execution Time**: ${totalDuration}ms\n`;
      mdContent += `- **Fastest Agent**: ${fastestAgent.agent} (${fastestAgent.duration === Infinity ? 0 : fastestAgent.duration}ms)\n`;
      mdContent += `- **Slowest Agent**: ${slowestAgent.agent} (${slowestAgent.duration}ms)\n\n`;

      const targetPath = path.join(
        this.knowledgePath,
        "audit",
        `NEXUS_DISTILLATION_LOGS_${dateStr}.md`,
      );
      await fs.ensureDir(path.dirname(targetPath));

      const existing = (await fs.pathExists(targetPath))
        ? await fs.readFile(targetPath, "utf8")
        : "";
      await this.updateVersionHeader(targetPath, mdContent);
      if (!existing) {
        console.log(
          `   ✅ Distilled JSON Log: ${file} ➔ audit/NEXUS_DISTILLATION_LOGS_${dateStr}.md`,
        );
      } else {
        console.log(
          `   ✅ Updated Distilled JSON Log: ${file} ➔ audit/NEXUS_DISTILLATION_LOGS_${dateStr}.md`,
        );
      }
    }
  }

  /**
   * Distill academic papers into category-specific knowledge files.
   */
  async distillAcademics() {
    console.log(
      "📚 Distiller: Distilling academic documents into Category-Based Wisdom...",
    );

    const monolithicFile = path.join(
      this.knowledgePath,
      "NEXUS_ACADEMIC_DISTILLATION.md",
    );
    if (await fs.pathExists(monolithicFile)) await fs.remove(monolithicFile);

    const academicKeywords = [
      "paper",
      "optimizing",
      "experience",
      "ux",
      "dba2aea",
      "artikel",
      "journal",
    ];
    const files = this.getFiles();

    const timestamp = new Date().toLocaleDateString();
    const version = `v${Date.now().toString().slice(-4)}`;
    const categoryData = {}; // { category: content }

    const filteredFiles = files.filter((file) => {
      // FIX: keyword hanya dicocokkan ke BASENAME — sebelumnya whole rel path,
      // sehingga semua file di rack "ui-ux/" ikut kena keyword "ux" dan didistil
      // berulang-ulang setiap run.
      const lowerBase = path.basename(file).toLowerCase();
      return (
        academicKeywords.some((kw) => lowerBase.includes(kw)) &&
        !lowerBase.startsWith("nexus_distillation") &&
        !file.replace(/\\/g, "/").includes("/academics/")
      );
    });

    // FIX distill-effectiveness — dedupe: sumber yang sudah pernah didistilasi (dikenali
    // dari marker **Origin** di output eksisting) dilewati, supaya tidak append membengkak.
    // Kunci = basename ternormalisasi (buang prefix NEXUS_ & ekstensi, lowercase) agar tetap
    // kena walau standardizeNames me-rename file.
    const normKey = (p) =>
      path
        .basename(p)
        .replace(/^NEXUS_/i, "")
        .replace(/\.md$/i, "")
        .toLowerCase();
    const academicsDir = path.join(this.knowledgePath, "academics");
    const alreadyDistilled = new Set();
    if (await fs.pathExists(academicsDir)) {
      for (const of of await fs.readdir(academicsDir)) {
        if (!of.startsWith("NEXUS_DISTILLATION") || !of.endsWith(".md"))
          continue;
        const oc = await fs.readFile(path.join(academicsDir, of), "utf8");
        for (const mm of oc.matchAll(/\*\*Origin\*\*: `([^`]+)`/g)) {
          alreadyDistilled.add(normKey(mm[1]));
        }
      }
    }
    const pendingFiles = filteredFiles.filter(
      (f) => !alreadyDistilled.has(normKey(f)),
    );
    if (filteredFiles.length - pendingFiles.length > 0) {
      console.log(
        `   ♻️ Skipping ${filteredFiles.length - pendingFiles.length} academic source(s) already distilled.`,
      );
    }

    const chunkArray = (arr, size) =>
      Array.from({ length: Math.ceil(arr.length / size) }, (v, i) =>
        arr.slice(i * size, i * size + size),
      );
    const CONCURRENCY = 2;

    for (const chunk of chunkArray(pendingFiles, CONCURRENCY)) {
      await Promise.all(
        chunk.map(async (file) => {
          const filePath = path.join(this.memoryPath, file);
          const content = await fs.readFile(filePath, "utf8");

          const category = this.identifyCategory(content);
          if (!categoryData[category]) {
            categoryData[category] =
              `\n\n## 🎓 ${category.toUpperCase()} WISDOM DISTILLATION [${version}] - ${timestamp}\n`;
            categoryData[category] +=
              `> **Protocol**: Autonomous Intelligence Extraction | **Focus**: Actionable Tech Insights\n\n`;
          }

          const headerMatch = content.match(/^#+\s+(.*)$/m);
          const title = headerMatch
            ? headerMatch[1]
            : path.basename(file).replace(this.prefix, "").replace(".md", "");

          let block = `### 📄 ${title}\n`;
          block += `> **Origin**: \`${file}\` | **Distilled At**: ${timestamp}\n\n`;

          // Try Python-based AI Distillation first
          try {
            console.log(`   🧠 AI Distilling: ${file}...`);
            if (!this._native) this._native = new NativeBridge(this._rootPath);
            const distillerScript = path.join(
              this._native.binPath,
              "distiller.py",
            );
            if (!(await fs.pathExists(distillerScript)))
              throw new Error("distiller.py binary not found");
            const aiResult = await this._native.callPython(distillerScript, [
              filePath,
            ]);
            block += aiResult + "\n\n";
          } catch (e) {
            console.warn(
              `   ⚠️ AI Distillation failed, falling back to Regex: ${e.message}`,
            );
            const insights = content.match(
              /(?:insight|temuan|hasil|conclusion|key point)[\s\S]*?(?=\n#|\n---|\n\Z)/i,
            );
            const recs = content.match(
              /(?:recommendation|saran|pembelajaran|lesson|action)[\s\S]*?(?=\n#|\n---|\n\Z)/i,
            );
            const body = content.replace(/^#+.*$/gm, "").trim();

            if (insights)
              block += `#### 🧐 Core Insights (Distilled):\n${insights[0].trim().substring(0, 1000)}\n\n`;
            if (recs)
              block += `#### 🛠 Actionable Steps:\n${recs[0].trim().substring(0, 800)}\n\n`;
            if (!insights && !recs)
              block += `#### 💡 Content Summary:\n${body.substring(0, 1200)}...\n\n`;
          }

          // FIX: jangan tautkan Traceability ke file sumber yang sama dengan file
          // output (menimbulkan self-link di rack academics).
          const srcBase = path.basename(file);
          const outBase = `NEXUS_DISTILLATION_${category.toUpperCase()}.md`;
          block += `#### 🔗 Traceability:\n`;
          if (srcBase.toUpperCase() !== outBase.toUpperCase()) {
            block += `- [Source Context](${srcBase})\n`;
          }
          block += `- [Related Standards](NEXUS_CORE_PRINCIPLES.md)\n\n---\n`;

          categoryData[category] += block;
        }),
      );
    }

    for (const [cat, distilled] of Object.entries(categoryData)) {
      // Distilled files go to academics rack
      const targetFile = path.join(
        this.knowledgePath,
        "academics",
        `NEXUS_DISTILLATION_${cat.toUpperCase()}.md`,
      );
      await fs.ensureFile(targetFile);
      const existing = (await fs.pathExists(targetFile))
        ? await fs.readFile(targetFile, "utf8")
        : "";
      await this.updateVersionHeader(targetFile, existing + distilled);
      console.log(
        `   ✅ Distilled into: academics/NEXUS_DISTILLATION_${cat.toUpperCase()}.md`,
      );
    }
  }

  /**
   * Identify category based on content keywords
   */
  identifyCategory(content) {
    const tagScores = this.semanticEngine.extractMultiTagsWithScores(content);
    const primary =
      tagScores.sort((a, b) => b.score - a.score)[0]?.tag || "other";
    return (
      primary
        .replace(/[<>:"/\\|?*\[\]'=$(){}@#%^&+,;]/g, "")
        .replace(/\s+/g, "-")
        .substring(0, 32)
        .toLowerCase()
        .trim() || "other"
    );
  }

  /**
   * Return semua tags (multi-label) — dipakai untuk semantic tagging
   */
  identifyCategories(content) {
    return this.semanticEngine.extractMultiTags(content);
  }

  /**
   * Shelve files into semantic subfolders (Phase 5)
   */
  async shelve() {
    console.log("📂 Distiller: Shelving knowledge into semantic racks...");
    const files = this.getFiles();

    const VALID_RACKS = new Set([
      "core",
      "laravel",
      "frontend",
      "api",
      "database",
      "security",
      "tdd",
      "devops",
      "performance",
      "planning",
      "audit",
      "academics",
      // FIX distill-effectiveness — "ui-ux" dan "vcs" adalah tag utama hasil semantic
      // tagging tapi belum terdaftar sebagai rack, sehingga file terkait selalu dibuang
      // ke rack "other".
      "ui-ux",
      "vcs",
    ]);

    for (const file of files) {
      const parts = file.replace(/\\/g, "/").split("/");
      const rootFolder = parts[0];

      if (["raw", "operational", "archived"].includes(rootFolder)) {
        continue; // Do not shelve files that belong in raw or operational
      }

      // FIX distill-effectiveness — artefak hasil distilasi (NEXUS_DISTILLATION_*)
      // adalah OUTPUT, bukan knowledge mentah. Dulu ikut di-shelve berdasarkan isi
      // sehingga tersebar ke banyak rack dengan basename senama (menyulitkan link).
      // Sekarang dibiarkan di rack tempat generator menaruhnya (academics/audit).
      if (/^NEXUS_DISTILLATION_/i.test(path.basename(file))) {
        continue;
      }

      if (
        rootFolder === "distilled" &&
        parts.length > 2 &&
        VALID_RACKS.has(parts[1])
      ) {
        continue; // Skip files already shelved in a valid rack
      }

      const filePath = path.join(this.memoryPath, file);
      const content = await fs.readFile(filePath, "utf8");

      // Standards stay in standards rack
      const isStandard = [
        "PRINCIPLES",
        "STANDARDS",
        "LAWS",
        "PROTOCOL",
        "CONTRACT",
        "ALGORITHM",
        "WORKFLOW",
      ].some((kw) => file.includes(kw));
      const rawCategory = isStandard
        ? "standards"
        : this.identifyCategory(content);
      const category = VALID_RACKS.has(rawCategory) ? rawCategory : "other";

      if (this.activeRack && category !== this.activeRack) {
        continue;
      }

      const targetDir = path.join(this.knowledgePath, category);
      const targetPath = path.join(targetDir, path.basename(file));

      if (filePath !== targetPath) {
        await fs.ensureDir(targetDir);
        await fs.move(filePath, targetPath, { overwrite: true });
        console.log(`   📂 Shelved: ${path.basename(file)} ➔ ${category}/`);
      }
    }
  }

  /**
   * Add semantic tags recursively
   */
  async applySemanticTagging() {
    console.log(
      "🏷️ Distiller: Applying Multi-Label Semantic Tagging (Vector-Enhanced)...",
    );
    const files = this.getFiles();

    for (const file of files) {
      if (
        this.activeRack &&
        !file.replace(/\\/g, "/").includes(`distilled/${this.activeRack}/`)
      ) {
        continue;
      }

      const filePath = path.join(this.memoryPath, file);
      let content = await fs.readFile(filePath, "utf8");

      // Gunakan multi-label detection
      let foundTags = this.identifyCategories(content);

      if (foundTags.length === 0) {
        // FALLBACK tagging — ada file (catatan pendek, translasi, log) yang
        // tidak memuat keyword domain apa pun sehingga selamanya tak ter-tag,
        // padahal ia sudah berada di rack valid. Rack itu sendiri adalah
        // kategori semantik yang sah → pakai sebagai tag agar file tidak jadi
        // yatim (mustahil dapat Related Knowledge / ikut graph clustering).
        const parts = file.replace(/\\/g, "/").split("/");
        if (parts.length > 2 && parts[0] === "distilled") {
          const rackTag = parts[1].toLowerCase();
          const RACK_TAGS = new Set([
            "core",
            "laravel",
            "frontend",
            "api",
            "database",
            "security",
            "tdd",
            "devops",
            "performance",
            "planning",
            "audit",
            "academics",
            "ui-ux",
            "vcs",
            "other",
          ]);
          if (RACK_TAGS.has(rackTag)) foundTags = [rackTag];
        }
      }

      if (foundTags.length > 0) {
        const tagStr = `\n\n---\n> **METADATA (NEXUS SEMANTIC TAGS)**: [${foundTags.join(", ")}]\n`;
        if (!content.includes("METADATA (NEXUS SEMANTIC TAGS)")) {
          content += tagStr;
          await this.updateVersionHeader(filePath, content);
          console.log(`   ✅ Tagged: ${file} with [${foundTags.join(", ")}]`);
        }
      }
    }
  }

  /**
   * Optimized Semantic Linking with Native C++ Power (SSD-Aware)
   */
  async applySemanticLinking() {
    console.log(
      "🔗 Distiller: Applying Path-Aware Semantic Cross-Linking (Native C++ Optimized)...",
    );
    // FIX #25 — Lazy-init NativeBridge hanya saat benar-benar dibutuhkan
    if (!this._native) {
      this._native = new NativeBridge(this._rootPath);
    }
    try {
      const ext = process.platform === "win32" ? ".exe" : "";
      const fastLinkerBin = path.join(
        this._native.binPath,
        "fast_linker" + ext,
      );
      if (!(await fs.pathExists(fastLinkerBin)))
        throw new Error("fast_linker binary not found");

      // ✅ Timeout dinaikkan 60s→300s: first run native harus me-link ribuan
      // file yang belum pernah diproses; 60s default bikin timeout → JS fallback.
      const output = await this._native.callCpp(
        "fast_linker",
        [this.memoryPath],
        300000,
      );
      console.log(output);
      // FIX distill-effectiveness — native linker tidak menulis link_cache.json,
      // sehingga fallback JS mengulang semua file di run berikutnya. Persist
      // timestamp setelah native sukses agar cache tetap akurat.
      await this.persistLinkCache();
    } catch (e) {
      console.warn(
        `   ⚠️ Native linking failed, falling back to JS: ${e.message}`,
      );
      await this.applySemanticLinkingJS();
    }
  }

  /**
   * BUG-3-JS — Range teks yang tidak boleh disentuh linker (padan dengan
   * collectProtected() di fast_linker.cpp v2.1):
   *   URL link ](...), teks link [..], inline code `..`, blok kode ```..```,
   *   dan blok Related Knowledge (artefak generated yang sudah berisi link).
   */
  getProtectedLinkRanges(text) {
    const ranges = [];
    const push = (a, b) => {
      for (const r of ranges) if (a < r[1] && b > r[0]) return; // hindari tumpang tindih
      ranges.push([a, b]);
    };
    let i = 0;
    let openFence = -1;
    while (i < text.length) {
      const ch = text[i];
      if (ch === "`") {
        if (text.startsWith("```", i)) {
          if (openFence < 0) openFence = i;
          else {
            push(openFence, i + 3);
            openFence = -1;
          }
          i += 3;
          continue;
        }
        if (openFence < 0) {
          const close = text.indexOf("`", i + 1);
          const end = close < 0 ? text.length : close + 1;
          push(i, end);
          i = end;
          continue;
        }
      }
      if (ch === "<" && text.startsWith("<!-- NEXUS_RELATED_START", i)) {
        const e = text.indexOf("NEXUS_RELATED_END", i);
        const stop =
          e < 0 ? text.length : text.indexOf("-->", e) + 3 || text.length;
        push(i, stop);
        i = stop;
        continue;
      }
      if (ch === "]" && text[i + 1] === "(") {
        const close = text.indexOf(")", i + 2);
        const end = close < 0 ? text.length : close + 1;
        push(i, end);
        i = end;
        continue;
      }
      if (ch === "[") {
        const close = text.indexOf("]", i + 1);
        let end = close < 0 ? i + 1 : close + 1;
        // Konsumsi link UTUH [text](url) — kalau tidak, kata di dalam (url)
        // ikut ter-link dan menumpuk (bug yang sama seperti native pra-2.1).
        if (close >= 0 && text[close + 1] === "(") {
          const paren = text.indexOf(")", close + 2);
          end = paren < 0 ? text.length : paren + 1;
        }
        push(i, end);
        i = end;
        continue;
      }
      i++;
    }
    if (openFence >= 0) push(openFence, text.length); // blok kode tak tertutup
    return ranges;
  }

  isPositionProtected(start, end, text, ranges) {
    for (const [a, b] of ranges) if (start < b && end > a) return true;
    const prev = text[start - 1];
    const next = text[end];
    if (prev === "[" || next === "]" || next === "(") return true; // sudah ter-link
    return false;
  }

  /** Terapkan suntingan per-posisi (buang yang tumpang tindih, urut dari kiri). */
  applyLinkEdits(text, edits) {
    const sorted = edits.slice().sort((a, b) => a.s - b.s || b.e - a.e);
    let out = "";
    let last = 0;
    for (const e of sorted) {
      if (e.s < last) continue;
      out += text.slice(last, e.s) + e.rep;
      last = e.e;
    }
    return out + text.slice(last);
  }

  /**
   * BUG-3 (repair) — Bongkar ekor sampah warisan linker lama. Linker pra-2.1
   * ikut me-link kata di DALAM target link, sehingga kurung penutup link lebih
   * dulu bertemu path baru:
   *      [agent](../database/NEXUS_DATABASE.MD)/NEXUS_AGENT.MD)/NEXUS_AGENT.MD)
   * Link-nya tetap valid, tapi ekornya menumpuk tiap `nexus distill` dan bikin
   * salinan file di berbagai rak punya isi berbeda. Ekor dibuang; nama file
   * terakhir dibiarkan polos supaya repairBrokenLinks / re-shelve yang
   * memutuskan, bukan linker menebak-nebak.
   */
  async repairLinkStacks() {
    console.log("🧵 Distiller: Unraveling stacked markdown links...");
    const files = this.getFiles();
    const STACK_RE = new RegExp(
      "(\\[[^\\]\\n]*\\]\\([^()\\n]*?\\.(?:md|MD)\\))((?:/[^()\\n\\s\\]]{2,}\\.)+(?:md|MD)\\))",
      "g",
    );
    let fixedFiles = 0,
      fixedLinks = 0;

    for (const file of files) {
      if (
        /^(raw|archived|short_term|cache|references|datasets|normalized|semantic|operational)[/]/i.test(
          file,
        )
      )
        continue;
      if (
        this.activeRack &&
        !file.replace(/\\/g, "/").includes(`distilled/${this.activeRack}/`)
      )
        continue;
      const filePath = path.join(this.memoryPath, file);
      const content = await fs.readFile(filePath, "utf8");
      if (!content.includes("])") && !content.includes("](")) continue;

      let hits = 0;
      let out = content;
      // Ulangi sampai stabil: aman untuk bentuk rantai yang belum ketangkap
      // sekali jalan (idempoten, maksimal 5 pass).
      for (let pass = 0; pass < 5; pass++) {
        const before = out;
        out = out.replace(STACK_RE, (_whole, link) => {
          hits++;
          return link;
        });
        if (out === before) break;
      }
      if (hits > 0) {
        await fs.writeFile(filePath, out);
        fixedFiles++;
        fixedLinks += hits;
      }
    }
    console.log(
      `   🧵 Selesai: ${fixedLinks} link ditambal di ${fixedFiles} file.`,
    );
    return { fixedFiles, fixedLinks };
  }

  async applySemanticLinkingJS() {
    console.log("🔗 Distiller: Falling back to JS Semantic Linking...");

    const cachePath = path.join(
      this.memoryPath,
      "short_term",
      "cache",
      "link_cache.json",
    );
    let cache = {};
    if (await fs.pathExists(cachePath)) {
      try {
        cache = await fs.readJson(cachePath);
      } catch (e) {
        cache = {};
      }
    }

    const files = this.getFiles();

    // ✅ Incremental linking — folder non-HUB tidak boleh di-link (raw = sumber
    // asli, archived = backup, Obsidian Vault = salinan backup). Samakan scope
    // dengan native fast_linker v2. CATATAN PENTING: path dari getFiles() relatif
    // terhadap memoryPath, jadi file vault bisa berbunyi "distilled/Obsidian
    // Vault/..." → prefix startsWith saja TIDAK cukup, harus juga includes('/'+s).
    const SKIP_LINK_SCOPES = [
      "raw/",
      "archived/",
      "datasets/",
      "normalized/",
      "semantic/",
      "references/",
      "operational/",
      "short_term/",
      "cache/",
      "Obsidian Vault/",
      "obsidian/",
    ];
    // Artefak generated tidak boleh jadi target/sumber link, di mana pun ia
    // duduk (termasuk NEXUS_HUB_INDEX.md hasil distill di dalam rack).
    const SKIP_LINK_ARTIFACTS =
      /^(INDEX.*|NEXUS_HUB_INDEX|NEXUS_NEURAL_MAP)\.md$/i;
    const isSkipLinkPath = (rel) => {
      const base = rel.slice(rel.lastIndexOf("/") + 1);
      if (SKIP_LINK_ARTIFACTS.test(base)) return true;
      return SKIP_LINK_SCOPES.some(
        (s) => rel.startsWith(s) || rel.includes("/" + s),
      );
    };

    // FIX #26 — Pre-compile keyword→file map AND keyword regexes ONCE
    // Eliminates O(n²) by avoiding per-file regex construction
    const linkMap = new Map();
    files.forEach((f) => {
      const rel = f.replace(/\\/g, "/");
      if (isSkipLinkPath(rel)) return;
      const clean = path
        .basename(f)
        .replace(this.prefix, "")
        .replace(/\.md$/i, "") // BUG-3-JS: 3453/3536 file HUB ber-ekstensi ".MD" —
        .toLowerCase(); // case-sensitive ".md" bikin mereka tak pernah jadi target link
      if (clean.length > 3) linkMap.set(clean, f);
    });

    // Pre-compile all keyword regexes once (saves ~80% time on 500+ files)
    const compiledKeywords = [];
    for (const keyword of linkMap.keys()) {
      compiledKeywords.push({
        keyword,
        simple: /^[a-z0-9_-]+$/.test(keyword), // bisa dicek via token prefilter
        targetRelPath: linkMap.get(keyword),
        // BUG-3-JS — pola lama `(?![\]\(])` hanya melarang karakter tepat setelah
        // kata, sehingga kata di DALAM URL link "](../api/NEXUS_API.md)" tetap
        // kena replace → target rusak dan menumpuk tiap distill. Sekarang regex
        // cuma jadi detektor, penggantiannya berbasis posisi + range terlindungi.
        regex: new RegExp(`\\b${this.escapeRegExp(keyword)}\\b`, "gi"),
      });
    }

    // Sort by keyword length descending (longer matches first = more specific)
    compiledKeywords.sort((a, b) => b.keyword.length - a.keyword.length);

    let totalLinked = 0;

    for (const file of files) {
      const fileRel = file.replace(/\\/g, "/");
      if (isSkipLinkPath(fileRel)) continue;
      if (
        this.activeRack &&
        !fileRel.includes(`distilled/${this.activeRack}/`)
      ) {
        continue;
      }

      const filePath = path.join(this.memoryPath, file);
      const stats = await fs.stat(filePath);
      const lastLinked = cache[file] || 0;

      if (stats.mtimeMs <= lastLinked) continue;

      let content = await fs.readFile(filePath, "utf8");
      let modified = false;

      // ✅ Token prefilter (sama seperti native v2): kumpulkan kata sekali,
      // lewati regex mahal untuk keyword yang jelas tidak ada di file.
      const tokens = new Set(
        (content.match(/[a-z0-9][a-z0-9_-]{3,}/gi) || []).map((t) =>
          t.toLowerCase(),
        ),
      );
      const protectedRanges = this.getProtectedLinkRanges(content);

      // FIX #26 + BUG-3-JS — regex pre-compiled, tapi penggantian dilakukan
      // per-posisi supaya bagian yang sudah berbentuk link / code bisa dilewati.
      for (const {
        keyword,
        simple,
        targetRelPath,
        regex,
      } of compiledKeywords) {
        if (file === targetRelPath) continue;
        if (simple && !tokens.has(keyword)) continue;

        const relativeTarget = this.getRelativePath(file, targetRelPath);
        if (!relativeTarget) continue;
        regex.lastIndex = 0;
        let m;
        const edits = [];
        while ((m = regex.exec(content)) !== null) {
          if (m[0].length === 0) {
            regex.lastIndex++;
            continue;
          }
          const s = m.index,
            e = s + m[0].length;
          if (this.isPositionProtected(s, e, content, protectedRanges))
            continue;
          edits.push({ s, e, rep: `[${m[0]}](${relativeTarget})` });
          regex.lastIndex = e;
        }
        if (edits.length) {
          content = this.applyLinkEdits(content, edits);
          modified = true;
        }
      }

      if (modified) {
        await this.updateVersionHeader(filePath, content);
        console.log(`   🔗 Linked: ${file} ➔ modules`);
        totalLinked++;
      }
      cache[file] = Date.now();
    }

    // FIX: ensureDir sebelum writeJson — kalau folder cache tidak ada, seluruh kerja
    // linking sebelumnya akan gagal ditulis ke cache (throw ENOENT di akhir loop).
    await fs.ensureDir(path.dirname(cachePath));
    await fs.writeJson(cachePath, cache, { spaces: 2 });
  }

  /**
   * INCR-3 — Sinkronkan link_cache_native.json (milik fast_linker) di akhir
   * pipeline TANPA me-link, supaya step post-link tidak membuat seluruh HUB
   * dianggap berubah pada run berikutnya. Best-effort: tanpa native = no-op.
   */
  async syncNativeLinkCache() {
    try {
      if (!this._native) {
        this._native = new NativeBridge(this._rootPath);
      }
      const ext = process.platform === "win32" ? ".exe" : "";
      const bin = path.join(this._native.binPath, "fast_linker" + ext);
      if (!(await fs.pathExists(bin))) return;
      await this._native.callCpp("fast_linker", [
        this.memoryPath,
        "--sync-cache",
      ]);
      console.log(
        "   💾 link_cache_native disinkronkan (mode sync, tanpa linking).",
      );
    } catch (e) {
      console.warn(`   (sync native cache dilewati: ${e.message})`);
    }
  }

  /**
   * Tulis/refresh link_cache.json untuk semua file HUB (dipakai guard mtime JS linker).
   */
  async persistLinkCache() {
    const cachePath = path.join(
      this.memoryPath,
      "short_term",
      "cache",
      "link_cache.json",
    );
    let cache = {};
    if (await fs.pathExists(cachePath)) {
      try {
        cache = await fs.readJson(cachePath);
      } catch (_) {
        cache = {};
      }
    }
    const now = Date.now();
    for (const f of this.getFiles()) cache[f] = now;
    await fs.ensureDir(path.dirname(cachePath));
    await fs.writeJson(cachePath, cache, { spaces: 2 });
    console.log(
      `   💾 link_cache persisted for ${Object.keys(cache).length} files.`,
    );
  }

  /**
   * FIX distill-effectiveness — Cross-linking berbasis overlap METADATA TAGS.
   * Linking keyword-by-nama-file sangat sparses (~20% file terhubung), dan native
   * fast_linker sering tidak tersedia. Metode ini menjamin setiap file bertag punya
   * tetangga semantic lewat blok "Related Knowledge" yang idempoten (di-regenerate
   * antar marker, bukan append terus-menerus).
   */
  async applyRelatedKnowledgeLinks() {
    console.log("🕸️ Distiller: Weaving tag-based Related Knowledge links...");
    const START = "<!-- NEXUS_RELATED_START -->";
    const END = "<!-- NEXUS_RELATED_END -->";
    const TAG_RE = /\*\*METADATA \(NEXUS SEMANTIC TAGS\)\*\*: \[(.*?)\]/i;

    const files = this.getFiles();
    const docs = [];
    for (const file of files) {
      if (
        this.activeRack &&
        !file.replace(/\\/g, "/").includes(`distilled/${this.activeRack}/`)
      ) {
        continue;
      }
      const content = await fs.readFile(
        path.join(this.memoryPath, file),
        "utf8",
      );
      const m = content.match(TAG_RE);
      const tags = m
        ? m[1]
            .split(",")
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean)
        : [];
      docs.push({ file, content, tags });
    }

    let linked = 0;
    for (const doc of docs) {
      if (doc.tags.length === 0) continue;

      const scored = docs
        .filter((d) => d !== doc && d.tags.length > 0)
        .map((d) => ({
          d,
          overlap: d.tags.filter((t) => doc.tags.includes(t)).length,
        }))
        .filter((x) => x.overlap >= 2)
        .sort(
          (a, b) => b.overlap - a.overlap || a.d.file.localeCompare(b.d.file),
        )
        .slice(0, 3);
      if (scored.length === 0) continue;

      const lines = scored.map(
        (x) =>
          `- [${path
            .basename(x.d.file, path.extname(x.d.file))
            .replace(/^NEXUS_/i, "")}](${this.getRelativePath(
            doc.file,
            x.d.file,
          )}) \`${x.overlap} tags\``,
      );
      const inner = `## 🕸️ Related Knowledge (Auto-Linked)\n${lines.join("\n")}`;
      const newBlock = `${START}\n${inner}\n${END}`;

      let content = doc.content;
      const si = content.indexOf(START);
      const ei = content.indexOf(END);
      if (si !== -1 && ei !== -1 && ei > si) {
        const current = content.slice(si, ei + END.length);
        if (current === newBlock) continue; // sudah sama → tidak tulis, hindari version churn
        content =
          content.slice(0, si) + newBlock + content.slice(ei + END.length);
      } else {
        content = `${content.trimEnd()}\n\n${newBlock}\n`;
      }

      await this.updateVersionHeader(
        path.join(this.memoryPath, doc.file),
        content,
      );
      linked++;
    }
    console.log(`   🕸️ Related-Knowledge sections written: ${linked}`);
  }

  /**
   * FIX distill-effectiveness — Repair tautan .md yang patah (ghost links).
   * Terjadi saat file dipindah/di-rename antar rack: link lama masih menunjuk
   * path lama. Strategi: resolve ulang berdasarkan basename di seluruh HUB;
   * kalau target benar-benar tidak ditemukan, tautan diluruhkan menjadi teks
   * biasa (label dipertahankan) supaya index/graph tidak terpolusi link hantu.
   */
  async repairBrokenLinks() {
    console.log("🔧 Distiller: Repairing broken markdown links...");
    const files = this.getFiles();

    // Peta basename-lowercase → relPath (file pertama menang; deterministik)
    const byBasename = new Map();
    for (const f of files) {
      const key = path.basename(f).toLowerCase();
      if (!byBasename.has(key)) byBasename.set(key, f);
    }

    let repaired = 0;
    let pruned = 0;

    for (const file of files) {
      if (
        this.activeRack &&
        !file.replace(/\\/g, "/").includes(`distilled/${this.activeRack}/`)
      ) {
        continue;
      }
      const filePath = path.join(this.memoryPath, file);
      const content = await fs.readFile(filePath, "utf8");

      const linkRe = /\[([^\]]*)\]\(([^)]+?\.md)( "[^\"]*")?\)/gi;
      let modified = false;
      const newContent = content.replace(
        linkRe,
        (whole, label, target, title) => {
          // Lewati link yang memang valid (relatif terhadap file ini), kecuali
          // self-link sejati (target resolve ke file yang SAMA). Perbandingan pakai
          // path penuh — bukan basename — agar link sah ke file beda-rack yang
          // kebetulan senama tidak salah dibuang.
          const resolved = path.resolve(path.dirname(filePath), target);
          if (fs.existsSync(resolved)) {
            if (resolved.toLowerCase() === filePath.toLowerCase()) {
              modified = true;
              pruned++;
              return label;
            }
            return whole;
          }

          modified = true;
          const hit = byBasename.get(path.basename(target).toLowerCase());
          if (hit && hit !== file) {
            repaired++;
            return `[${label}](${this.getRelativePath(file, hit)}${title || ""})`;
          }
          if (hit && hit === file) {
            // Self-link — luruhkan jadi teks biasa
            pruned++;
            return label;
          }
          pruned++;
          return label; // target tidak ada lagi → pertahankan teks, buang link
        },
      );

      if (modified) {
        await this.updateVersionHeader(filePath, newContent);
      }
    }
    console.log(
      `   🔧 Repaired: ${repaired} link(s) re-pointed | Pruned: ${pruned} ghost link(s)`,
    );
  }

  getRelativePath(fromFile, toFile) {
    const fromDir = path.dirname(fromFile);
    const toDir = path.dirname(toFile);
    if (fromDir === toDir) return path.basename(toFile);

    const rel = path.relative(fromDir, toDir);
    return path.join(rel, path.basename(toFile)).replace(/\\/g, "/");
  }

  escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  async updateVersionHeader(filePath, content) {
    const versionRegex =
      /> \*\*VERSION\*\*: v(\d+) \| \*\*Last Updated\*\*: .*/;
    const timestamp = new Date().toLocaleDateString();

    let newContent = content;
    const match = content.match(versionRegex);

    if (match) {
      const currentVersion = parseInt(match[1]);
      const newVersion = currentVersion + 1;
      newContent = content.replace(
        versionRegex,
        `> **VERSION**: v${newVersion} | **Last Updated**: ${timestamp}`,
      );
    } else {
      const header = `> **VERSION**: v1 | **Last Updated**: ${timestamp}\n\n`;
      if (content.startsWith("# ")) {
        const lines = content.split("\n");
        lines.splice(1, 0, header);
        newContent = lines.join("\n");
      } else {
        newContent = header + content;
      }
    }
    await fs.writeFile(filePath, newContent);
  }

  async generateHubIndex() {
    console.log("📚 Distiller: Generating HUB Master Index recursively...");
    const files = this.getFiles();
    const semanticData = [];

    let indexContent = `# 🧠 NEXUS KNOWLEDGE HUB: Master Index\n`;
    indexContent += `> **Generated At**: ${NexusClock.getLocalTimestamp()} | **Total Knowledge Nodes**: ${files.length}\n\n`;
    indexContent += `| Rack | Knowledge Node | Size (KB) | Last Updated |\n`;
    indexContent += `| :--- | :--- | :--- | :--- |\n`;

    for (const file of files) {
      const filePath = path.join(this.memoryPath, file);
      const content = await fs.readFile(filePath, "utf8");
      const stats = await fs.stat(filePath);
      const rack =
        path.dirname(file) === "."
          ? "root"
          : path.dirname(file).replace(/\\/g, "/");
      const size = (stats.size / 1024).toFixed(1);
      const updated = stats.mtime.toLocaleDateString();

      // Extract tags for semantic index
      const tagMatch = content.match(
        /> \*\*Metadata \(NEXUS SEMANTIC TAGS\)\*\*: \[(.*)\]/i,
      );
      const tags = tagMatch ? tagMatch[1].split(",").map((t) => t.trim()) : [];

      indexContent += `| \`${rack}\` | [${path.basename(file)}](${file.replace(/\\/g, "/")}) | ${size} | ${updated} |\n`;

      semanticData.push({
        node: path.basename(file),
        path: file,
        rack: rack,
        tags: tags,
        last_updated: updated,
        checksum: crypto.createHash("sha256").update(content).digest("hex"),
      });
    }

    const indexPath = path.join(this.memoryPath, "INDEX.md");
    await fs.writeFile(indexPath, indexContent);

    const semanticPath = path.join(
      this.memoryPath,
      "operational",
      "indexes",
      "semantic_tag_index.json",
    );
    await fs.writeJson(semanticPath, semanticData, { spaces: 2 });

    console.log(`   ✅ HUB Master Index & Semantic JSON generated.`);
  }

  async generateNeuralMap() {
    console.log("🧠 Distiller: Generating Neural Map recursively...");
    const files = this.getFiles();

    let mermaid = "graph TD\n";
    let connections = 0;

    for (const file of files) {
      const filePath = path.join(this.memoryPath, file);
      const content = await fs.readFile(filePath, "utf8");
      const nodeName = path
        .basename(file)
        .replace(this.prefix, "")
        .replace(".md", "")
        .replace(/-/g, "_");

      const linkRegex = /\[.*?\]\((.*?\.md)\)/g;
      let match;
      const seenLinks = new Set();

      while ((match = linkRegex.exec(content)) !== null) {
        const targetPath = match[1];
        // Hapus pengecekan .includes('/') agar link dalam folder yang sama tetap terpetakan
        const targetNode = path
          .basename(targetPath)
          .replace(this.prefix, "")
          .replace(".md", "")
          .replace(/-/g, "_");

        if (nodeName === targetNode) continue;
        const linkKey = `${nodeName}->${targetNode}`;
        if (!seenLinks.has(linkKey)) {
          mermaid += `    ${nodeName} --> ${targetNode}\n`;
          seenLinks.add(linkKey);
          connections++;
        }
      }
    }

    const mapPath = path.join(this.memoryPath, "INDEX_NEURAL_MAP.md");
    const finalContent = `# 🧠 NEXUS AI: Neural Knowledge Map\n\n\`\`\`mermaid\n${mermaid}\`\`\`\n\n> **Stats**: ${files.length} Nodes | ${connections} Connections | **Generated**: ${NexusClock.getLocalTimestamp()}\n`;

    await fs.writeFile(mapPath, finalContent);
  }

  async run(rack = null) {
    this.activeRack = rack;

    if (!this.activeRack || this.activeRack === "audit") {
      await this.distillJSONLogs();
    }
    if (!this.activeRack || this.activeRack === "academics") {
      await this.distillAcademics();
    }

    await this.standardizeNames();
    await this.applySemanticTagging();
    await this.shelve();
    await this.applySemanticLinking();
    // BUG-3 — Bongkar dulu sisa link bertumpuk warisan linker lama, baru
    // rapikan link yang patah/ghost.
    await this.repairLinkStacks();
    // Repair dijalankan SETELAH semua linker (native/JS) agar self-link & ghost link
    // yang baru saja ditambahkan linker ikut dibersihkan.
    await this.repairBrokenLinks();
    await this.applyRelatedKnowledgeLinks();
    await this.generateHubIndex();
    await this.generateNeuralMap();

    // ✅ INCREMENTAL: step post-link (repair, related-blocks, tagging header)
    // mengubah mtime file SETELAH linker jalan, sehingga run berikutnya
    // mengira semua file "baru" dan me-link ulang dari nol. Refresh cache
    // di akhir pipeline supaya guard mtime linker (JS & persist native)
    // akurat: file yang tidak berubah sejak distill terakhir = dilewati.
    await this.syncNativeLinkCache();
    await this.persistLinkCache();

    // BARU: Rebuild vector index setelah distillation selesai
    await this.semanticEngine.invalidateCache();
    await this.semanticEngine.buildIndex();
    console.log("🧠 Vector index rebuilt after distillation.");
  }
}

module.exports = Distiller;

module.exports = Distiller;
