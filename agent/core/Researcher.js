const fs = require("fs-extra");
const path = require("path");
const http = require("http");
const https = require("https");
const fg = require("fast-glob");
const Distiller = require("./Distiller");

/**
 * Researcher — agen penyerap ilmu (tambahan di luar roster scanner, NON-scanner).
 *
 * Beda dari ketujuh bot pemeriksa (scanner): ia TIDAK menulis gap ledger, melainkan MENYIAPKAN
 * artikel (wisdom) lalu mendayagunakan ulang `Distiller.distillAcademics()` untuk
 * mencernanya ke rak `academics/`. Tidak ada logika ekstraksi baru di sini —
 * kontraknya: tulis file `.md` ber-prefiks `artikel-` (keyword yang sudah dikenali
 * distillAcademics) dengan marker `**Origin**` (dedupe), lalu serahkan ke Distiller.
 *
 * Tiga pasok:
 *   · ingest(folder)  — serap artikel .md/.txt lokal (BOLEH baca Vault eksternal,
 *     tapi TULIS hanya ke memory/raw/ — tidak pernah menulis balik ke sumber).
 *   · researchUrl(u)  — fetch-by-URL deterministik (IPv4 dipaksa, timeout, http/https
 *     saja) → normalisasi HTML→md → simpan. Tanpa key, tanpa pencarian otomatis.
 *   · researchTopic(t) — pencarian pluggable, DEFAULT OFF (butuh NEXUS_SEARCH_API).
 *
 * Semua murni & offline-testable: fetch/normalisasi bisa di-inject/di-override.
 */

const ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

function decodeEntities(s) {
  return String(s).replace(
    /&(?:amp|lt|gt|quot|#39|nbsp);/g,
    (m) => ENTITIES[m] || m,
  );
}

class Researcher {
  constructor(rootPath) {
    this.rootPath = path.resolve(rootPath);
    this.memoryPath = path.join(this.rootPath, "memory");
    this.knowledgePath = path.join(this.memoryPath, "distilled");
    this.rawDir = path.join(this.memoryPath, "raw");
  }

  /** judul → nama file slug (lowercase, alnum + dash). */
  slugify(title) {
    const s = String(title || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    return s || "tanpa-judul";
  }

  /** Buang tag dari sepotong teks (untuk judul heading). */
  stripTags(s) {
    return decodeEntities(String(s).replace(/<[^>]+>/g, " ")).replace(
      /\s+/g,
      " ",
    );
  }

  /**
   * Normalisasi HTML → { title, body } secara deterministik.
   * Buang script/style/noscript, ubah heading jadi markdown, luruhkan tag lain.
   */
  normalizeHtml(html) {
    let s = String(html || "");
    const titleM = s.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    let title = titleM ? this.stripTags(titleM[1]).trim() : "";
    s = s
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ");
    s = s.replace(
      /<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi,
      (_, tag, txt) =>
        `\n${"#".repeat(Number(tag[1]))} ${this.stripTags(txt).trim()}\n`,
    );
    s = s
      .replace(/<\/(?:p|div|li|tr|section|article)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n");
    s = s.replace(/<[^>]+>/g, " ");
    s = decodeEntities(s)
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!title) {
      const h = s.match(/^#\s+(.+)$/m);
      if (h) title = h[1].trim();
    }
    return { title, body: s };
  }

  /** Susun markdown artikel dengan marker Origin (dipakai dedupe distillAcademics). */
  toArticleMarkdown({ title, body, origin }) {
    return `# ${title || "Artikel"}\n\n> **Origin**: \`${origin || "manual"}\`\n\n${body}\n`;
  }

  /** Simpan artikel ke memory/raw/ ber-prefiks 'artikel-' agar dikenali distill. */
  async saveArticle({ title, body, origin }) {
    const name = `artikel-${this.slugify(title)}.md`;
    const file = path.join(this.rawDir, name);
    await fs.ensureDir(this.rawDir);
    await fs.writeFile(
      file,
      this.toArticleMarkdown({ title, body, origin: origin || name }),
      "utf8",
    );
    return file;
  }

  /** Serap artikel .md/.txt dari folder (eksternal boleh dibaca, tak ditulis balik). */
  async ingestLocal(folder) {
    const abs = path.resolve(folder);
    const files = fg.sync("**/*.{md,txt}", {
      cwd: abs.replace(/\\/g, "/"),
      onlyFiles: true,
      ignore: ["node_modules/**", "vendor/**", ".git/**"],
    });
    const saved = [];
    for (const f of files) {
      let content;
      try {
        content = await fs.readFile(path.join(abs, f), "utf8");
      } catch (_) {
        continue;
      }
      const title =
        (content.match(/^#+\s+(.*)$/m) || [])[1] ||
        path.basename(f, path.extname(f));
      const origin = `${path.basename(abs)}/${f}`;
      saved.push(await this.saveArticle({ title, body: content, origin }));
    }
    return saved;
  }

  /**
   * Fetch-by-URL deterministik: paksa IPv4, timeout, redirect di-ikuti (max 3),
   * hanya skema http/https. Dipisah agar TDD bisa meng-override tanpa jaringan.
   */
  fetchUrl(url, depth = 0) {
    return new Promise((resolve, reject) => {
      if (!/^https?:\/\//i.test(url))
        return reject(new Error(`Skema harus http/https: ${url}`));
      if (depth > 3)
        return reject(new Error(`Terlalu banyak redirect: ${url}`));
      const mod = /^https:/i.test(url) ? https : http;
      const req = mod.get(
        url,
        {
          family: 4,
          timeout: 8000,
          headers: { "user-agent": "NexusResearcher/1.0" },
        },
        (res) => {
          const loc = res.headers && res.headers.location;
          if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
            res.resume();
            return this.fetchUrl(new URL(loc, url).href, depth + 1).then(
              resolve,
              reject,
            );
          }
          let data = "";
          res.setEncoding("utf8");
          res.on("data", (c) => (data += c));
          res.on("end", () => resolve(data));
        },
      );
      req.on("error", reject);
      req.on("timeout", () => {
        req.destroy();
        reject(new Error(`Timeout: ${url}`));
      });
    });
  }

  /** Ambil satu URL → artikel tersimpan di memory/raw/. */
  async researchUrl(url) {
    const html = await this.fetchUrl(url);
    const { title, body } = this.normalizeHtml(html);
    return this.saveArticle({ title: title || url, body, origin: url });
  }

  /**
   * Riset topik via penyedia pencarian — DEFAULT OFF. Provider = template URL
   * (mis. "https://api.example/search?q={query}&fmt=json") via env NEXUS_SEARCH_API.
   * Tanpa env → informatif, kembalikan [] (mendorong --url seed).
   */
  async researchTopic(topic) {
    const template = process.env.NEXUS_SEARCH_API;
    if (!template) {
      console.log(
        "ℹ️  Pencarian web dimatikan (NEXUS_SEARCH_API tidak diset). " +
          "Pakai `nexus research --url <alamat>` sebagai seed, atau aktifkan penyedia pencarian.",
      );
      return [];
    }
    const endpoint = template.replace("{query}", encodeURIComponent(topic));
    const raw = await this.fetchUrl(endpoint);
    let urls = [];
    try {
      const j = JSON.parse(raw);
      urls = (j.results || j.items || [])
        .map((x) => x.url || x.link)
        .filter(Boolean);
    } catch (_) {
      urls = (raw.match(/https?:\/\/[^\s"']+/g) || []).slice(0, 5);
    }
    return urls.slice(0, 5);
  }

  /** Jalankan distilasi akademis atas memory/ saat ini. */
  async runDistill() {
    const d = new Distiller(this.knowledgePath);
    await d.distillAcademics();
    return d;
  }

  /** Orkestrasi untuk CLI: ingest + url + topic → lalu distill bila ada artikel. */
  async run({ ingest, urls = [], topic } = {}) {
    const report = {
      ingested: [],
      fetched: [],
      topicResults: [],
      distilled: false,
    };
    if (ingest) report.ingested = await this.ingestLocal(ingest);
    for (const u of urls) {
      try {
        report.fetched.push(await this.researchUrl(u));
      } catch (e) {
        console.error(`   ❌ ${u}: ${e.message}`);
      }
    }
    if (topic) {
      const found = await this.researchTopic(topic);
      for (const u of found) {
        try {
          report.fetched.push(await this.researchUrl(u));
        } catch (e) {
          console.error(`   ⚠️ ${u}: ${e.message}`);
        }
      }
      report.topicResults = found;
    }
    if (report.ingested.length + report.fetched.length > 0) {
      console.log(
        `📥 ${report.ingested.length + report.fetched.length} artikel disiapkan → distilasi akademis...`,
      );
      await this.runDistill();
      report.distilled = true;
    } else {
      console.log("Tidak ada artikel untuk didistilasi.");
    }
    return report;
  }
}

module.exports = Researcher;
module.exports.decodeEntities = decodeEntities;
