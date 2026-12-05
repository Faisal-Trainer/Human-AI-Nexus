// agent/core/office/ragTelemetry.js
// Catatan fail-silent tiap retrieval RAG nyata (bukan cache-hit) ke
// logs/office/rag_activity.jsonl — dibaca OfficeServer untuk animasi "surat terbang"
// di Nexus Office. Jangan pernah await/menjatuhkan caller: append fire-and-forget.

const fs = require("fs");
const path = require("path");

const RAG_LOG = path.join(
  __dirname,
  "..",
  "..",
  "..",
  "logs",
  "office",
  "rag_activity.jsonl",
);

function redact(s) {
  return String(s)
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[REDACTED]")
    .replace(/(key|token|secret|password)[=:]\S+/gi, "$1=[REDACTED]");
}

/**
 * @param {string} query — teks query RAG (dipotong + diredaksi)
 * @param {Array} results — hasil retrieval final
 * @param {number} topK
 */
module.exports = function ragTelemetry(query, results, topK) {
  try {
    const line = JSON.stringify({
      at: new Date().toISOString(),
      query: redact(String(query).slice(0, 90)),
      hits: Array.isArray(results) ? results.length : 0,
      bestScore:
        results && results[0] && typeof results[0].score === "number"
          ? Math.round(results[0].score * 1000) / 1000
          : null,
      topK: topK || null,
    });
    fs.mkdirSync(path.dirname(RAG_LOG), { recursive: true });
    fs.appendFile(RAG_LOG, line + "\n", () => {});
  } catch (_) {
    /* telemetri saja — abaikan */
  }
};

module.exports.RAG_LOG = RAG_LOG;
module.exports.redact = redact;
