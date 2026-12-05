# 📐 Rencana Arsitektur Pipeline: Guard-Guided Scanner, LLM & Grouped Cache

Dokumen ini mendefinisikan arsitektur dan tahapan implementasi pipeline terpadu antara **Scanner**, **Guard**, **LLM Models**, dan **Grouped Cache** untuk ekosistem **NEXUS-AI**.

---

## 1. Ringkasan Eksekutif & Prinsip Desain

Tujuan dari pipeline ini adalah mengubah scanner dari sekadar *analisis pasif regex/AST* menjadi *agen proaktif yang mampu menghasilkan kode/perbaikan secara terarah*, dengan batasan ketat:
1. **Guard as Rule Maker (Pre-generation)**: Aturan guard diekstrak menjadi batasan eksplisit (*prompt constraints*) untuk memandu LLM saat men-generate kode.
2. **Guard as Final Gatekeeper (Post-generation)**: LLM **tidak boleh** menggantikan peran guard. Hasil generate LLM wajib diverifikasi ulang oleh `GuardRunner` deterministik.
3. **Grouped & Deterministic Cache**: Hasil generate yang lolos disimpan ke folder per-domain/scanner dengan format kunci `md5(rulesHash + targetHash)`. Jika aturan berubah, cache otomatis *miss* dan memicu regenerasi.
4. **LoRA Flywheel**: Pelanggaran yang diperbaiki oleh guard tetap dicatat ke `logs/guard-telemetry/pairs.jsonl` sebagai dataset fine-tuning LoRA di masa mendatang.

---

## 2. Diagram Alur Pipeline (End-to-End Workflow)

```mermaid
flowchart TD
    subgraph S1 ["1. Pre-Generation & Context Setup"]
        A["Target File / Gap Analysis"] --> B["Scanner Engine"]
        G["Guard Ruleset (e.g. phpGuards, securityGuards)"] -->|"Extract System Rules"| B
    end

    subgraph S2 ["2. Cache Lookup (Hit or Miss)"]
        B -->|"Hitung Hash: md5(scannerId + rulesHash + targetHash)"| C{"Cek Grouped Cache"}
        C -->|"HIT (Cache Valid)"| Z["Gunakan Hasil Cache (Instant)"]
        C -->|"MISS"| D["Bentuk Prompt (Input + Guard Guidelines)"]
    end

    subgraph S3 ["3. LLM Generation"]
        D --> E["LocalIntelligence / LLM Model"]
        E -->|"Generate Code (JSON/Draft)"| F["Raw Output LLM"]
    end

    subgraph S4 ["4. Quality Gate & Quarantine"]
        F --> H["GuardRunner.run(guards, ctx)"]
        H --> I{"Lolos Guard?"}
        I -->|"TIDAK (Error fatal / shape rusak)"| J["Karantina: logs/scanner-rejects.json<br/>& Trigger Regen/Fallback"]
        I -->|"YA (atau Auto-Fixed)"| K["Verified Deliverable"]
        H -.->|"Log Perbaikan"| L["logs/guard-telemetry/pairs.jsonl<br/>(LoRA Dataset)"]
    end

    subgraph S5 ["5. Grouped Storage"]
        K --> M["Tulis ke memory/cache/scanners/<scanner-id>/"]
        M --> Z
    end
```

---

## 3. Komponen Inti & Kontrak Antar Modul

### 3.1. Modul Baru: `ScannerLLMRunner` (`agent/core/ScannerLLMRunner.js`)
Modul perekat yang membungkus siklus hidup eksekusi:
```javascript
class ScannerLLMRunner {
  /**
   * @param {Object} options
   * @param {string} options.scannerId       // misal: 'cyber-security', 'seo-analyzer'
   * @param {Array}  options.guards          // daftar objek guard deterministik
   * @param {string} options.taskType        // whitelist task LocalIntelligence
   * @param {Object} [options.schema]        // GBNF grammar / JSON Schema untuk output
   */
  constructor(options) {}

  /**
   * Eksekusi alur penuh: Cache check -> LLM generate -> Guard gate -> Cache persist
   * @param {string} targetKey               // path file atau identifier target
   * @param {string} targetContent           // isi file atau konteks target
   * @param {Object} contextPayload          // data tambahan untuk prompt
   * @returns {Promise<{ status: 'HIT'|'GENERATED'|'REJECTED', data: any, notes: string[] }>}
   */
  async run(targetKey, targetContent, contextPayload = {}) {}

  // Helper internal
  extractGuardRulesText() {}                 // Mengubah guard ke teks prompt
  computeCacheHash(rulesHash, contentHash) {}// Menghitung hash md5
}
```

### 3.2. Ekstraksi Aturan Guard ke Prompt
Tiap paket guard (misal: `phpGuards`, `securityGuards`, `livewireGuards`) dilengkapi metadata teks `promptRules`:
```javascript
// Contoh: agent/core/guards/securityGuards.js
module.exports = {
  rules: [/* guard objects */],
  promptRules: [
    "- Jangan pernah menyimpan rahasia/kunci secara hardcode.",
    "- Gunakan parameterized queries / Eloquent bindings untuk mencegah SQL injection.",
    "- Selalu verifikasi token CSRF pada form POST/PUT/DELETE.",
    "- Hindari pemanggilan dangerous-exec (eval, shell_exec, system)."
  ]
};
```

### 3.3. Struktur Penyimpanan Grouped Cache
Penyimpanan dipisah secara tegas per scanner dan per identifier di direktori:
```text
memory/cache/scanners/
├── cyber-security/
│   ├── index.json                        <-- Index hash target -> filename
│   ├── e3b0c44298fc1c149afbf4c8996fb924.json
│   └── 8f14e45fceea167a5a36dedd4bea2543.json
├── seo-analyzer/
│   ├── index.json
│   └── 4f53cda18c2baa0c0354bb5f9a3ecbe5.json
└── ux-engineer/
    └── ...
```

**Format Payload Cache File (`<hash>.json`):**
```json
{
  "hash": "e3b0c44298fc1c149afbf4c8996fb924",
  "scanner": "cyber-security",
  "target_file": "app/Http/Controllers/AuthController.php",
  "rules_hash": "a1b2c3d4",
  "content_hash": "9f8e7d6c",
  "guard_report": [
    { "id": "csrf_protection", "fired": false, "notes": [] }
  ],
  "generated_at": "2026-10-26T17:15:00.000Z",
  "output": {
    "patch": "...",
    "explanation": "..."
  }
}
```

---

## 4. Mekanisme Karantina & Fallback

1. **Rejection & Quarantine**:
   - Jika output LLM rusak fatal (syntax parse error atau melanggar guard fundamental yang tidak bisa di-auto-fix), record disimpan ke `logs/scanner-rejects/rejects-YYYY-MM-DD.json`.
   - File tersebut **tidak dimasukkan ke cache valid**, mencegah cache poisoning.
2. **Circuit Breaker / Fallback**:
   - Jika model lokal (Ollama/Tier-1) mati atau timeout, scanner otomatis fallback ke **jalur deterministik murni (regex/AST)** tanpa merusak pipeline.

---

## 5. Rencana Tahapan Eksekusi (Roadmap)

### Fase 1: Standarisasi Metadata Guard & Task Registry
- [ ] Daftarkan task type baru (misal: `"scanner_generation"`) ke dalam `ALLOWED_TASKS` dan `BUILDER_TASKS` di `agent/core/LocalIntelligence.js`.
- [ ] Tambahkan properti `promptRules` pada file guard yang relevan (`agent/core/guards/`).

### Fase 2: Implementasi `ScannerLLMRunner` (TDD)
- [ ] Buat unit test `tests/unit/ScannerLLMRunner.test.js`:
  - Test 1: Menghitung hash rules + content dengan benar.
  - Test 2: Mengembalikan status `HIT` saat cache file sudah ada.
  - Test 3: Memanggil LLM + memvalidasi via `GuardRunner` saat `MISS`.
  - Test 4: Memasukkan ke karantina jika guard menolak.
- [ ] Implementasikan modul `agent/core/ScannerLLMRunner.js`.

### Fase 3: Integrasi Grouped Cache ke `CacheManager`
- [ ] Perbarui `agent/tools/CacheManager.js` untuk menyertakan `memory/cache/scanners` dalam alur sinkronisasi Obsidian Vault dan backup/clear cache.

### Fase 4: Pilot Project (Scanner Pertama)
- [ ] Pilih satu scanner awal: **`cyber-security.js`** atau **`seo-analyzer.js`**.
- [ ] Hubungkan scanner dengan `ScannerLLMRunner`.
- [ ] Update `agent/tools/scanners/manifest.json` dengan metadata `"llm_enabled": true`.
- [ ] Jalankan uji verifikasi end-to-end.

---

## 6. Pertimbangan Teknis & Kepatuhan Konvensi

1. **Bot vs Guard Separation**: Guard tidak boleh digantikan oleh LLM. Guard bertindak sebagai evaluator deterministik yang tidak membiarkan output sembarangan tembus.
2. **Resource Throttling**: Scanner dipanggil secara berkala atau multi-file. `ScannerLLMRunner` harus memanfaatkan cache hit agar tidak membakar CPU/VRAM untuk file-file yang tidak berubah.
3. **Idempotensi**: Cache yang tersimpan harus dapat dibaca ulang berkali-kali dengan output yang identik.
