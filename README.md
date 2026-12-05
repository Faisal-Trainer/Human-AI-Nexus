# 🤖 Human-AI Nexus

A modular semantic multi-agent operating framework  
with dynamic capability orchestration and production-grade stability guardrails.

> **Version**: v3.6.0 (Nexus Office 3D Dashboard)
> **Updated**: 20/10/2026

[![Quick Guide](https://img.shields.io/badge/PANDUAN-BACA%20DULU-blueviolet?style=for-the-badge)](documentation/nexus_rules/PANDUAN_CEPAT.md)
[![Status](https://img.shields.io/badge/STATUS-ACTIVE%20DEVELOPMENT-orange?style=for-the-badge)](<>)

---

## 📌 Pendahuluan: Mengapa Human-AI Nexus?

Banyak developer terjebak dalam alur kerja AI yang kacau: AI langsung menulis kode tanpa rencana, menghasilkan bug yang sulit dilacak, atau mengabaikan aspek keamanan dan hukum.

**Human-AI Nexus** hadir untuk mengatasi masalah tersebut. Ini adalah pusat kendali dan dokumentasi terstruktur yang dirancang untuk menjembatani kolaborasi antara **Human Developer** dan **AI Assistant**. Framework ini memastikan setiap tahap pengembangan terdokumentasi dengan ketat melalui prinsip **"Documentation-First"** sebelum satu baris kode pun ditulis.

### 🎯 Target Pengguna

- **Web Developers**: Untuk menjaga kualitas kode dan keamanan arsitektur.
- **Project Managers**: Untuk memantau progres dan dokumentasi teknis secara otomatis.
- **AI Enthusiasts**: Untuk bereksperimen dengan orkestrasi agent AI yang kompleks.
- **Trainers/Mentors**: Sebagai standar pembelajaran pengembangan perangkat lunak yang disiplin.

---

## 🗺️ Daftar Isi

- [⚙️ Core Machines](#️-core-machines--modul-utama)
- [🏛️ 5 Pilar Arsitektur LLM + RAG](#️-5-pilar-arsitektur-llm--rag-baru)
- [🛡️ Stability Guardrails v2.0](#️-stability-guardrails-v20-baru)
- [📊 Metrics Harness — Skor Objektif](#-metrics-harness--skor-objektif)
- [🏗️ Arsitektur Sistem](#️-arsitektur-sistem)
- [📂 Struktur Folder](#-struktur-folder)
- [🛠️ Cara Penggunaan & Perintah CLI](#️-cara-penggunaan)
- [🌟 Prinsip Utama](#-prinsip-utama)
- [📜 Changelog](CHANGELOG.md)
- [🤝 Cara Berkontribusi](#-cara-berkontribusi)

---

## ⚙️ Core Machines — Modul Utama

Sistem ditenagai oleh modul spesialis yang bekerja secara independen dan terkoordinasi:

| #   | Modul                     | Fungsi                                                               |
| --- | ------------------------- | -------------------------------------------------------------------- |
| 1   | `Validator.js`            | Verifikasi bukti fisik keberhasilan tugas                            |
| 2   | `BugHunter.js`            | Penegak "Aturan 3 Perbaikan" anti-loop halusinasi                    |
| 3   | `Designer.js`             | Automasi penalaran desain (Warna, Font, Style)                       |
| 4   | `AccessibilityScanner.js` | Pemindaian standar WCAG/A11y otomatis                                |
| 5   | `SchemaGuard.js`          | Penegak standar database (UUID/Fillable)                             |
| 6   | `QueryOptimizer.js`       | Deteksi foreign key tanpa index                                      |
| 7   | `WorktreeManager.js`      | Isolasi workspace via Git Worktree (**isActive guard**)              |
| 8   | `RootCauseAnalyzer.js`    | Analisis akar masalah dari stack trace                               |
| 9   | `LaravelArchitect.js`     | Spesialis otomasi Laravel (Traits, Migrations, Env)                  |
| 10  | `TDDScaffolder.js`        | Pembangun scaffold pengujian otomatis                                |
| 11  | `NexusClock.js`           | Penegak standarisasi waktu UTC+8 untuk Docker                        |
| 12  | `SemanticEngine.js`       | 🆕 Vector Search + Hybrid Seeding + CRAG & HyDE Engine               |
| 13  | `LocalIntelligence.js`    | 🆕 Fast Local GGUF Engine + GBNF Grammar Constrained Decoding        |
| 14  | `GraphEngine.js`          | 🆕 In-Memory Knowledge Graph & Wikilink-Aware Traversal              |
| 15  | `ObsidianBridge.js`       | 🆕 Bidirectional Vault Integration (Read & Self-Learning Write-Back) |
| 16  | `AgentRegistry.js`        | 🆕 Health monitor & stuck agent detection                            |
| 17  | `EventBus.js`             | Event bus dengan schema validation                                   |
| 18  | `ResourceMonitor.js`      | CPU + RAM monitor (real measurement, tiered alerts)                  |
| 19  | `MemoryGovernor.js`       | File locking dengan stale lock detection                             |
| 20  | `EvolutionPiper.js`       | Lab manager dengan cycle + session hard limits                       |
| 21  | `DecisionEngine.js`       | Conflict resolver dengan 7 context weight profiles                   |

---

## 🏛️ 5 Pilar Arsitektur LLM + RAG (Baru)

NEXUS AI v3.4.0 memperkenalkan **5 Pilar Arsitektur LLM + RAG** untuk menjamin penalaran kode lokal yang deterministik, self-learning, dan bebas halusinasi:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                               NEXUS AI ENGINE CORE                                     │
├───────────────────────────────┬───────────────────────────────┬────────────────────────┤
│ 1. GraphRAG Topology          │ 2. Continuous Learning Loop   │ 3. Tiered Model Router │
│  • Wikilinks & Backlinks      │  • TDD Failure Post-Mortem    │  • Tier 0: Heuristics  │
│  • Hybrid Seeding (RRF K=60)  │  • Obsidian Vault Write-Back  │  • Tier 1: Fast Local  │
│  • 3.5k-4.5k Token Budget     │  • Real-time Graph Re-index   │  • VRAM/CPU Fallback   │
├───────────────────────────────┴───────────────────────────────┴────────────────────────┤
│ 4. Agentic RAG (HyDE + CRAG)                                                           │
│  • HyDE: Zero-shot code expansion untuk query pendek                                   │
│  • CRAG: Confidence Guard (≥0.60 DIRECT | 0.35-0.60 ENRICH | <0.35 REFORMULATE)        │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 5. GBNF Grammar Constrained Decoding                                                   │
│  • LlamaJsonSchemaGrammar sampling layer (100% valid JSON guarantee)                   │
│  • Predefined schemas: blueprintApp, postMortem, codeReview, schemaValidation          │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### 1. GraphRAG (Wikilink & In-Memory Network Graph)

- **Komponen**: `GraphEngine.js` & `SemanticEngine.js`
- **Kapabilitas**:
  - Rekonstruksi topologi pengetahuan dari file markdown & Obsidian vault via parsing regex `[[Target|Alias]]`, resolusi alias, dan ekstraksi `#tags`.
  - 2-pass graph builder: pencatatan outlinks, backlinks, degree centrality, dan pembobotan edge dua arah (_bidirectional weight 2.0_).
  - **Hybrid Seeding**: Memadukan pencocokan entitas langsung (_Direct Entity Match_) dengan penelusuran semantik Vector / TF-IDF menggunakan algoritma _Reciprocal Rank Fusion_ (RRF, $K = 60$).
  - **Token Budget Protection**: Pembatasan ketat 3.500–4.500 karakter traversal context window, aman untuk environment RAM 8GB.

### 2. Continuous Learning Loop (Obsidian Write-Back v1.1)

- **Komponen**: `ExecutionPhase.js` & `ObsidianBridge.js`
- **Kapabilitas**:
  - **Automated TDD Feedback Loop**: Menjalankan test suite PHPUnit/Artisan otomatis. Jika terdeteksi failure, `RootCauseAnalyzer` memetakan koordinat file/line dan `LocalIntelligence` menghasilkan analisis post-mortem.
  - **Obsidian Vault Sync**: Menyimpan catatan post-mortem secara otomatis ke Obsidian Vault (`NEXUS Update/Lessons/NEXUS_LESSON_*.md`) lengkap dengan Frontmatter YAML, tags, dan `[[wikilinks]]`.
  - **Real-Time Graph Re-Indexing**: Memicu pembaruan inkremental Knowledge Graph secara real-time saat pelajaran baru tersimpan.
  - **CUDA Fine-Tuning Dataset**: Mencatat sampel self-correction ke file JSONL di `3 qwen/colab_cuda_training_dataset.jsonl` untuk fine-tuning Google Colab CUDA.

### 3. Hierarchical / Tiered Model Routing (Focused Local)

- **Komponen**: `LocalIntelligence.js` & `NexusEngine.js`
- **Kapabilitas**:
  - **Tier 0 (Instant Heuristic Engine)**: Eksekusi validator regex dan aturan AST statis (< 1ms, 0 MB VRAM) untuk skema migrasi database dan review sintaks umum tanpa membebani LLM.
  - **Tier 1 (Fast Local Model)**: Model Qwen GGUF via `node-llama-cpp` (Qwen3-4B / Qwen2.5-Coder-3B) dengan alokasi context dinamis (512–4096, fallback bertingkat `[4096, 2048, 1024, 768, 512]`; default 4096, override via env `NEXUS_CONTEXT_SIZE`), kontrol thread CPU, dan otomatisasi fallback dari GPU Vulkan ke pure CPU jika VRAM exhausted.
  - Fokus pada inferensi lokal cepat dan efisien tanpa latensi multi-tier cloud.

### 4. Agentic RAG (HyDE + Corrective RAG / CRAG)

- **Komponen**: `SemanticEngine.js`
- **Kapabilitas**:
  - **HyDE (Hypothetical Document Embeddings)**: Menghasilkan sintesis pseudo-code teknis zero-shot sesuai domain query untuk menjembatani _vocabulary gap_ antara pertanyaan singkat user dengan catatan codebase yang padat.
  - **CRAG Confidence Guard**: Evaluasi skor keyakinan retrieval berbasis bobot gabungan ranking dokumen dan rasio keyword coverage:
    - $\ge 0.60$ (**DIRECT**): Dokumen relevan langsung digunakan sebagai prompt context.
    - $0.35 - 0.60$ (**ENRICH_GRAPH_HYDE**): Ekspansi 1-hop GraphRAG + sintesis konteks HyDE.
    - $< 0.35$ (**REFORMULATE_EXPAND**): Pembersihan query + 2-hop Graph network expansion.

### 5. GBNF Grammar Constrained Decoding

- **Komponen**: `LocalIntelligence.js`
- **Kapabilitas**:
  - Injeksi constraint grammar pada sampling layer model lokal menggunakan `LlamaJsonSchemaGrammar`.
  - **100% Jaminan Validitas JSON**: Mencegah syntax error, trailing commas, atau markdown fences corrupt (` ```json `) yang sering merusak parsing downstream.
  - **Predefined Schemas**: Skema siap pakai untuk `blueprintApp`, `postMortem`, `codeReview`, dan `schemaValidation`.

---

## 🛡️ Stability Guardrails v2.0 (Baru)

Sejak v3.2.0 NEXUS mengimplementasikan **guardrail di level kode** — bukan hanya dokumentasi. Kini diperluas menjadi modul guard deterministik di `agent/core/guards/` (kontrak `{ id, detect, fix, idempoten }`) yang dijalankan berurutan oleh `GuardRunner` dengan telemetri frekuensi menyala ke `logs/guard-telemetry/`.

> **Guard vs Bot**: Guard = invariante deterministik yang **auto-perbaiki** (nol LLM, idempoten) — seperti mesin QC pabrik; Bot (`agent/tools/scanners/`) = peninjau berbasis penilaian yang hanya **menasih** tanpa memutasi kode. Contoh guard baru: **`agent/core/guards/seo.js` → `seo-head-dynamic`** yang menjamin setiap `<head>` layout hasil `generateLayout` membuka dengan SEO dinamis penuh (title/description/keywords/robots/canonical `@yield`, OG lengkap, Twitter card, `csrf-token`, kantung `structured_data`) — **non-destruktif, idempoten, tanpa JSON-LD penuh & tanpa PII**; hanya tag yang belum ada disuntik sebelum `</head>`. Pasangan rusak→fix tercatat ke `pairs.jsonl` (bahan LoRA).

### 🔴 Critical Fixes

| Masalah                                             | Fix                                                                        |
| --------------------------------------------------- | -------------------------------------------------------------------------- |
| `Promise.all` — 1 agent gagal = seluruh audit crash | **Circuit Breaker** via `Promise.allSettled` — partial failure dilanjutkan |
| `ResourceMonitor` CPU selalu 0%                     | Real CPU measurement via 2-snapshot delta                                  |
| `MemoryGovernor` stale lock = permanent deadlock    | Stale lock detection (30s threshold) + exponential backoff                 |

### 🛡️ Guardrail (Anti-Runaway)

| Modul                 | Pagar                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `LocalIntelligence`   | Task whitelist, locked system prompt, model auto-selection (Qwen 2.5/3), max 30k chars output                      |
| `ImplementationPhase` | Core Auth & `User` model preservation, integer `foreignId('user_id')` mapping, duplicate policy import elimination |
| `EvolutionPiper`      | Max 25 cycles/session, max 120 menit, auto-throw kalau batas tercapai                                              |
| `Machinist`           | Path whitelist (`agent/tools/scanners/` only), blacklist core folders, forbidden import check                      |
| `WorktreeManager`     | `isActive=false` — semua method return early dengan warning jelas                                                  |

### 🟡 Reliability

| Modul               | Fix                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `EventBus`          | Schema registry — event tidak terdaftar di-drop, missing fields throw error                                                                     |
| `Orchestrator`      | Dead Letter Queue — task gagal permanen disimpan ke `logs/dead_letter_queue.json`                                                               |
| `MemoryPipeline`    | `versionedWrite()` — backup otomatis ke `memory/archived/` sebelum overwrite                                                                    |
| `DecisionEngine`    | 7 weight profiles: default, saas, security, performance, refactor, api, learning                                                                |
| `LocalIntelligence` | Timeout inferensi configurable (`NEXUS_INFER_TIMEOUT_MS` / `NEXUS_BUILDER_TIMEOUT_MS`) + logging durasi — anti-hang blueprint di hardware lemah |
| `TypeSafeValidator` | Jev Evaluation Gate via OpenRouter (gratis) / TypeSafe native — validasi blueprint, migration, skill routing, dataset scoring (fail-open)       |

---

## 📊 Metrics Harness — Skor Objektif

Klaim kualitas tidak lagi berupa log pipeline, tapi **angka** yang diukur
`scripts/score_section.js` terhadap app hasil sandbox lewat 5 pemeriksaan berbobot:

| Aspek  | Bobot | Yang diukur                                                  |
| :----- | :---- | :----------------------------------------------------------- |
| lint   | 15    | `php -l` seluruh `app/`, `routes/`, `database/`              |
| boot   | 15    | `php artisan migrate:status` (aplikasi boot + DB sehat)      |
| routes | 10    | `php artisan route:list --json` (route ter-registrasi)       |
| views  | 15    | `php artisan view:cache` (seluruh Blade terkompilasi)        |
| http   | 45    | `artisan serve` + GET tiap route web — **5xx = error nyata** |

Ambang verdict: `FULL_READY ≥ 90` · `READY ≥ 70` · `PARTIAL ≥ 40` · `BROKEN < 40`.
Bobot `http` dominan karena insiden awal: app berstatus "FULL APP READY" tapi
`/dashboard` mengembalikan 500 — kelas kegagalan yang justru dicari harness ini.

### Hasil terukur — Section 1 (Fundamental CRUD & Auth) · v3.4.11 · 14/10/2026

| Proyek              | Skor | Verdict |
| :------------------ | :--- | :------ |
| bookmark-manager    | 89.8 | READY   |
| daily-journal       | 88.8 | READY   |
| todo-app-realtime   | 87.5 | READY   |
| contact-manager     | 87.5 | READY   |
| password-manager-ui | 84.3 | READY   |
| habit-tracker       | 80.3 | READY   |
| expense-tracker     | 80.3 | READY   |
| notes-app-tagging   | 75.3 | READY   |
| personal-portfolio  | 75.3 | READY   |
| url-shortener-app   | 70.8 | READY   |

**Rata-rata 82/100 — 10/10 READY** (rentang 70.8–89.8). JSON mentah tersimpan di
`logs/scores/`. Jalankan ulang: `node scripts/score_section.js --all`.

> Catatan jujur: belum ada proyek yang menembus `FULL_READY` (≥90). Pengurang skor
> utama adalah view Livewire component yang belum ter-resolve saat HTTP
> (`View [App\Livewire\X] not found`) — kelas bug yang sedang dijarangkan lewat
> guard pipeline. Angka ini mencerminkan kondisi app hasil generate, bukan klaim.

### Blueprint Quality Score — `scripts/blueprint_score.js`

Menilai **blueprint JSON sebelum coding** (source: `memory/operational/blueprints/`),
statis & tanpa LLM/PHP, supaya kelemahan arsitektur ketahuan sebelum sandbox makan
berjam-jam. Lima dimensi @20 poin (total 100), grade `A ≥ 90 · B ≥ 75 · C ≥ 60 · D ≥ 45`:

| Dimensi       | Bobot | Yang diukur                                                                     |
| :------------ | :---- | :------------------------------------------------------------------------------ |
| `structure`   | 20    | field wajib terisi (models/schema/migrations/routes/livewire/seeders/relations) |
| `richness`    | 20    | jumlah model domain di luar `User` (≥5 = penuh)                                 |
| `schema`      | 20    | cakupan kolom per model + kolom fungsional (bukan cuma title/description/…)     |
| `consistency` | 20    | target relationship ∈ models, migration menutupi model, route valid             |
| `clean`       | 20    | penalti token `<<…>>` bocor (−10), nama Forbidden (−6), livewire template (−4)  |

```bash
node scripts/blueprint_score.js --all                 # semua blueprint + tabel ranking
node scripts/blueprint_score.js crm-sederhana url-shortener-app
node scripts/blueprint_score.js --all --json          # JSON saja (artefak tetap disimpan)
```

**Bench pertama 100 blueprint (24/10/2026): rata‑rata 73/100** — A:11 B:39 C:32 D:14 E:4.
Tiga nilai 100 sempurna (`membership-ecommerce`, `multi-vendor-marketplace`,
`toko-online-lengkap`); `crm-sederhana` kaya 16 model domain. Pola yang terukur:
model kecil **subur di app domain‑kaya** (e‑commerce/enterprise) dan **tumpul di app
security/auth** yang memang butuh 1–2 entitas — 7 blueprint membocorkan route
`<<domain-plural>>` hasil echo template prompt. Artefak per‑dimensi di `logs/scores/`.
**Sesudah repair P1**: rata‑rata **83,8/100** — A:24 B:46 C:30, token bocor 0, livewire generik 0.
**Sesudah P2b (fallback kaya domain + top‑up)**: rata‑rata **90,7/100** — **A:50 B:50 C:0**,
75 project naik, **0 project turun**, yang tipis (< 3 model domain) **75 → 0**.

> Angka 83,8 di atas adalah snapshot yang sama yang pernah dilaporkan sebagai 81. Selisihnya
> bukan mutu yang berubah, melainkan **koreksi alat ukur**: pencocokan migration di
> `blueprint_score.js` menormalkan nama ke lowercase sebelum regex camelCase, sehingga
> `AuditLog` tidak pernah dianggap punya `create_audit_logs_table`. Sebelum vs sesudah selalu
> diukur dengan alat yang sama (`node scripts/blueprint_score.js --all --dir <backup>`).

### Blueprint Quality Gate — `agent/core/guards/blueprint.js`

Gerbang **pra‑tulis‑cache** di `NexusEngine.blueprintApp()` (plan `BLUEPRINT_QUALITY_FIX` P0).
Alasannya sederhana: blueprint cacat yang sekali masuk `memory/operational/blueprints/`
akan di‑skip selamanya oleh `nexus blueprint --all` yang resume‑friendly. Rantaiannya,
semua deterministik (nol LLM):

| Langkah           | Perilaku                                                                                                                                                                                                                                                                                    |
| :---------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Guard             | token SLOT `<<…>>` **disubstitusi** dari model domain utama (`/<<domain-plural>>` → `/tokens`), bukan dihapus buta; kunci `schema["<<PrimaryModel>>"]` ikut dibetuli                                                                                                                        |
| Validator         | `_validateBlueprintShape()` — 6 aturan keras: field wajib terisi, ≥1 model non‑`User`, tanpa token SLOT, route diawali `/` & tanpa spasi; sisanya (model dobel, schema tipis, relasi menggantung) jadi peringatan `_shapeIssues`                                                            |
| Pemulihan         | gagal → tambal dari `_generateFallbackBlueprint()` (hanya mengisi yang cacat/kosong), validasi ulang                                                                                                                                                                                        |
| Gerbang skor (P4) | skor harness dihitung **in‑process** dengan rumus yang sama, lalu jadi ambang tulis‑cache: `< MIN_BLUEPRINT_SCORE` (65) → **DITOLAK** + telemetri guard `BLUEPRINT_QUALITY`; jalur `--regenerate` yang skornya lebih buruk dari cache lama → **kept‑better** (blueprint lama dipertahankan) |
| Tolak             | masih gagal → **tidak ditulis ke cache/Vault**, dikarantina ke `logs/blueprint-rejects.json` + telemetri guard `BLUEPRINT_SHAPE`, dan batch melaporkan `⛔ DITOLAK` (bukan `✅ dibuat`)                                                                                                     |

Terukur di atas cache asli (read‑only): **7/7 blueprint bocor bersih** hanya dengan
substitusi deterministik — artinya perbaikan itu bisa gratis (P1 repair), tidak perlu
inference. Cache lama memang **tidak diubah** oleh gerbang ini; gerbang hanya menutup
pintu masuk cacat baru. Tes: `tests/TDD/BlueprintQuality.test.js` (`bun test`).

### Blueprint Repair Harness — `scripts/blueprint_repair.js` (plan P1)

Memperbaiki blueprint yang **sudah ter‑cache** tanpa memanggil LLM sama sekali —
pada AMD Vega 8 satu generasi ulang memakan 226–268 detik (±4 menit), jadi jalur gratis ini
dipakai lebih dulu. Harness **memakai ulang method engine** (`_ensureRelationshipClosure`,
`_ensureFunctionalColumns`, `_ensureDeclaredModelSchemas`, `_validateBlueprintShape`)
lewat facade `Object.create(NexusEngine.prototype)` — tidak ada rumus kedua antara
repair dan generate.

```bash
node scripts/blueprint_repair.js                    # DRY-RUN (default, tidak menulis)
node scripts/blueprint_repair.js --apply            # tulis + backup ke blueprints/backup/<ts>/
node scripts/blueprint_repair.js --apply --only crm-sederhana,url-shortener-app
node scripts/blueprint_repair.js --apply --skip-livewire
node scripts/blueprint_repair.js --apply --skip-topup   # jangan tambah model domain
```

| Langkah                | Perilaku                                                                                                                                                                         |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Substitusi SLOT        | guard P0 mengganti `<<…>>` dari model domain utama                                                                                                                               |
| Kunci `schema`         | alias (lower/singular/plural/kebab) dinormalkan ke nama model; kunci asing tidak dibuang                                                                                         |
| Relasi & closure       | `relationships` kosong diturunkan dari schema; model yang dirujuk tapi belum ada dimaterialisasi                                                                                 |
| Schema model deklarasi | kolom **hanya** yang tersirat dari relasi (`hasMany` → `<parent>_id`, `belongsTo` → `<target>_id`) + `User` kanonik — tidak pernah mengarang kolom                               |
| Artefak & rute         | migrations/seeders/factories per model; `<p>`→`{p}`, spasi→`-`, wajib `/`, isi `/dashboard` bila kosong                                                                          |
| Livewire               | seluruhnya `-manager`/`-dashboard` → nama layar dari model domain (`--skip-livewire` untuk mematikan)                                                                            |
| Top‑up domain (P2b)    | model domain < 3 → `engine._topUpDomainModels()` menambah kandidat dari kata‑kunci README, **tanpa membuang model hasil LLM**, penyaring kembar (`--skip-topup` untuk mematikan) |
| Gerbang                | hasil repair divalidasi `_validateBlueprintShape()`; yang masih cacat **tidak ditulis**                                                                                          |

Terukur: **93/100 cache diperbaiki, 0 ditolak, 89 naik / 0 turun / 11 tetap**,
dan dry‑run kedua melapor `0 perlu diperbaiki` (idempoten). Gelombang berikutnya
(72 + 9 project) menaikkan rata‑rata ke **90,7** lewat top‑up domain — tetap nol inference,
karena method yang dipanggil adalah method engine yang sama. Yang tetap tidak bisa
diperbaiki secara gratis: **nama domain yang lebih tepat** — itu tugas prompt + generasi ulang.
Jalur cache‑hit engine membaca ulang `NEXUS_BLUEPRINT.json` dari cache
global, sehingga hasil repair otomatis mengalir ke sandbox tanpa menyentuh `tests/sandboxes/`.

### Blueprint Domain Hints — `agent/core/blueprintHints.js` (plan P2)

Sumber blueprint tipis: seed README tidak pernah menyebut entitas apa pun, dan CETAKAN
prompt justru mengajarkan pola yang kemudian dilarang. Modul ini menurunkan **kandidat
entitas domain** dari nama project + kata‑kunci README (27 group: `2fa` →
`LoginAttempt/RecoveryCode/DeviceTrust`, `cqrs` → `Command/DomainEvent/ReadModelProjection`,
`url-short` → `ShortUrl/ClickStat/RedirectRule`, …) lengkap dengan contoh kolom fungsional —
**usulan yang boleh diganti**, bukan paksaan.

| Pemakai                                                          | Efek                                                                                                                                                                   |
| :--------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NexusEngine.blueprintApp()`                                     | blok `DOMAIN ENTITY HINTS` (±374 karakter) disisipkan ke prompt + aturan 5 (kedalaman arsitektur) & 6 (penamaan livewire)                                              |
| `_generateFallbackBlueprint()`                                   | fallback ikut memakai kandidat hint (≤ `MIN_DOMAIN_MODELS+2` model) — ini penambatan terbesar: dulu fallback menulis `User` + 1 model + livewire `-manager/-dashboard` |
| `_topUpDomainModels()`                                           | menambah model domain sampai ambang pada hasil LLM yang sudah punya model (tidak membuang yang ada)                                                                    |
| Seed README `agent/main.js` & STEP 5 `SandboxProjectSetup.js`    | dua baris kandidat + ambang minimum ditulis ke README scaffold baru                                                                                                    |
| `_validateBlueprintShape()`                                      | dua peringatan lembut baru: model domain < 3, livewire seluruhnya generik                                                                                              |
| CLI `nexus blueprint --all --regenerate --thin` & harness repair | ambang "tipis" (`isThinBlueprint`/`countDomainModels`) dibaca dari modul yang sama                                                                                     |

Ambang dipakai bersama dari satu sumber: `MIN_DOMAIN_MODELS=3`, `MIN_COLUMNS_PER_MODEL=4`,
`MIN_LIVEWIRE_COMPONENTS=3`. Terukur pada 100 project nyata: **100/100 memperoleh ≥3 kandidat
spesifik‑domain, 0 fallback generik**. Efeknya baru terlihat pada generasi berikutnya — README
sandbox lama tidak diubah (read‑only) dan tidak di‑invalidate secara sengaja.

### Regenerasi selektif & diff skor — `nexus blueprint --all --regenerate` (plan P3)

Inference lokal mahal, jadi hanya project yang perlu yang dibayar:

```bash
nexus blueprint --all --regenerate --thin        # hanya yang model domain-nya < 3
nexus blueprint --all --regenerate --leaked      # hanya yang masih menyimpan token SLOT
nexus blueprint --all --regenerate --below 80    # hanya yang skor harness-nya < 80
nexus blueprint --all --regenerate --only "a,b"  # nama eksplisit (quoted: PowerShell memecah koma)
node scripts/blueprint_score.js --all --dir memory/operational/blueprints/backup/<ts>  # skor snapshot lama
node scripts/blueprint_diff.js --latest          # siapa yang TURUN, bukan cuma rata-rata
```

Terukur di Vega 8 (pilot 3 project, `--only`): inference **226–268 detik/project** (bukan
2,9 menit), skor **75→77, 67→77, 67→81** — livewire menjadi nama layar nyata
(`invoice-table/-form/-detail/-summary-cards`), tetapi **jumlah model domain tetap 1–2**
dari model 1,5B. Kesimpulan yang mengubah urutan kerja: regenerasi bukan lever untuk
kedalaman — fallback + top‑up P2b yang menutupnya, gratis. Gelombang penuh (75 project,
≈5 jam) karena itu tidak dijalankan tanpa keputusan tersendiri.

### Blueprint Score Gate — skor sebagai gerbang tulis‑cache (plan P4)

Gerbang bentuk (P0) hanya menjamin **bentuk**; yang menjamin **mutu** adalah skor harness,
dihitung di dalam engine lewat `_scoreBlueprintQuality()` yang **memakai modul
`scripts/blueprint_score.js` yang sama** — tidak ada rumus kedua antara generate dan
diagnostik. Keputusannya ada di `_blueprintQualityDecision()` (murni, bisa diuji tanpa LLM):

| Kasus                                    | Aksi                                                                                                                                     |
| :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| skor kandidat ≥ `MIN_BLUEPRINT_SCORE`    | tulis cache + Vault, ringkasan CLI mencetak `skor mutu N/100 (grade)`                                                                    |
| skor < ambang (65)                       | **DITOLAK** — tidak ditulis ke cache, dikarantina ke `logs/blueprint-rejects.json`, telemetri `BLUEPRINT_QUALITY/blueprint-quality-gate` |
| `--regenerate` dan skor baru < skor lama | **kept‑better** — blueprint lama yang ditulis kembali, dicatat ke telemetri                                                              |
| bukan regen dan skor baru < lama         | hasil baru dipakai (itu permintaan terbaru) + peringatan + telemetri                                                                     |
| modul skor gagal dimuat                  | **fail‑open** — gerbang dilewati, pipeline tidak berhenti                                                                                |

Ambang 65 dipilih dari data, bukan kira‑kira: sesudah P2b skor terendah cache nyata
adalah **82** (rata‑rata 90,7), jadi 65 adalah lantai yang longgar namun tetap menahan
blueprint rusak. Ringkasan `nexus blueprint --all` kini mencetak
`📐 Rata-rata skor mutu batch ini: …` bersama jumlah `kept-better`. Tes: 11 pemeriksaan
P4 di `tests/TDD/BlueprintQuality.test.js` (kelompok 9).

---

## 🏗️ Arsitektur Sistem

```
nexus run
    │
    ▼
NexusEngine (Lazy-aware orchestrator)
    │
    ├── Orchestrator ──► EventBus [Schema-Validated] ──► SandboxExecutor
    │        │                                                │
    │        └── Dead Letter Queue                    6 Specialist Agents
    │                                                  (Circuit Breaker)
    ├── AgentRegistry [NEW] ── Health/Stuck Detection
    │
    ├── ResourceMonitor [Fixed] ── Real CPU + Tiered Alerts
    │
    ├── MemoryGovernor [Fixed] ── Stale Lock Detection
    │
    ├── MemoryPipeline [Fixed] ── Versioned Write
    │
    ├── SemanticEngine ── TF-IDF + Redis Cache
    │
    ├── LocalIntelligence [Guardrailed] ── Task Whitelist + Output Validation
    │
    └── TypeSafeValidator [NEW] ── Jev Evaluation Gate (OpenRouter, fail-open)
```

---

## 📂 Struktur Folder

| Folder                          | Deskripsi                                                                                                                                            |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| `📂 agent/core/`                | **Core Logic**: NexusEngine, Orchestrator, semua modul inti                                                                                          |
| `📂 agent/core/guards/`         | **Deterministic Guards**: kontrak `{id,detect,fix,idempoten}` + GuardRunner + telemetri (null-safe, facade-imports, schema-lock, route-heal)         |
| `📂 scripts/`                   | **Dev Tooling**: `version.js` (sinkron 4 file versi) + `score_section.js` (harness skor app sandbox) + `blueprint_score.js` (harness skor blueprint) |
| `📂 agent/tools/`               | **Tools & Specialists**: Auditor, TDDGuard, Machinist, Distiller                                                                                     |
| `📂 agent/tools/scanners/`      | **Forged Scanners**: Hanya folder ini yang boleh ditulis Machinist                                                                                   |
| `📂 agent/prompts/`             | **The Brain**: Library Agent MD (Internal & External)                                                                                                |
| `📂 workflow/`                  | **Skill Rack**: Aturan main berbasis kategori                                                                                                        |
| `📂 memory/distilled/`          | **Smart HUB**: Knowledge yang sudah distandarisasi                                                                                                   |
| `📂 memory/archived/`           | **Backup Zone**: Versioned write backups otomatis                                                                                                    |
| `📂 memory/short_term/`         | **Cache**: Vector index & session data                                                                                                               |
| `📂 logs/`                      | **Observability**: Agent logs, orchestration, errors, DLQ                                                                                            |
| `📂 documentation/nexus_rules/` | **Governance**: Instruksi operasional permanen                                                                                                       |
| `📂 tests/`                     | **TDD Lab**: Pengujian otomatis berbasis Iron Laws                                                                                                   |

---

## 🛠️ Cara Penggunaan

### 1. Instalasi

```bash
# Via NPM (direkomendasikan):
npx @faisal-trainer/human-ai-nexus

# Via GitHub:
npx github:Faisal-Trainer/Human-AI-Nexus

# Force update (jika sudah terinstall):
npx github:Faisal-Trainer/Human-AI-Nexus --force
```

### 2. PowerShell (Windows, tanpa Node.js):

```powershell
# Download dan jalankan installer PowerShell:
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/Faisal-Trainer/Human-AI-Nexus/main/install.ps1" -OutFile "install.ps1"
.\install.ps1
```

### 3. Perintah CLI Lengkap

> 💡 **Tip UX Ramah Pemula**: 
> Cukup jalankan **`nexus`** tanpa argumen di terminal untuk membuka **Menu Interaktif (Arrow-Key TUI)**. 
> Anda tidak perlu menghafal perintah, nomor section, ataupun nama project — sistem menyediakan daftar pilihan visual interaktif (`↑↓` pilih, `Enter` konfirmasi, `Esc` kembali/keluar).
> Anda juga dapat langsung melompat ke menu kelompok tertentu (misal: `nexus sandbox`, `nexus blueprint`, `nexus knowledge`, `nexus ai`, `nexus monitor`, `nexus manage`).

```bash
# ── MENU INTERAKTIF (PILIHAN RAMAH PEMULA) ────────────────
nexus                          # Buka Menu Interaktif (Pilih Kategori via panah ↑↓)
nexus <kelompok>               # Buka menu kelompok langsung: sandbox, blueprint, knowledge, ai, monitor, manage

# ── 1. SIKLUS UTAMA ───────────────────────────────────────
nexus run                      # Full cycle: Audit → Plan → Build → Record
nexus run --yes                # Auto-approve semua prompt (CI/CD mode)
nexus audit                    # Pindai project saat ini (Audit & findings)
nexus audit <path>             # Audit satu direktori target tertentu
nexus audit --section N        # Audit massal per section katalog (1-10)
nexus status                   # Real-time system health (CPU, RAM, agents, status)

# ── 2. SANDBOX & TESTING ──────────────────────────────────
nexus sandbox                  # Jalankan seluruh 100 project sandbox secara mandiri
nexus sandbox --section <1-10> # Jalankan section tertentu (e.g. Fundamental CRUD)
nexus sandbox --section N --project <nama> # Jalankan SATU project spesifik di section
nexus sandbox --regenerate     # Paksa blueprint dibuat ulang (bypass cache) lalu siklus penuh
nexus sandbox --max-minutes 60 # Hentikan paksa seluruh pipeline setelah N menit
nexus sandbox --distill        # Jalankan + distilasi otomatis ke Golden HUB
nexus view [project] [--port N] # Jalankan 'npm run dev' + 'php artisan serve' di sandbox

# ── 3. ARSITEKTUR & BLUEPRINT ─────────────────────────────
nexus blueprint [project]      # Preview arsitektur blueprint sebuah proyek
nexus blueprint <p> --regenerate # Paksa buat ulang blueprint JSON (bypass cache)
nexus blueprint --all [--section N] # Batch blueprint 100 project sandbox sebelum run
nexus blueprint --all --regenerate [--thin|--leaked|--below N|--only a,b] # Filter selektif batch P3

# ── 4. KNOWLEDGE & HUB ────────────────────────────────────
nexus learn <dir>              # (alias: harvest) Serap dokumen ke Golden HUB
nexus distill                  # Shelving → Linking → Repair → Standarisasi HUB
nexus distill --rack <name>    # Distilasi hanya pada rak tertentu (e.g. security)
nexus forge [--apply]          # Re-forge scanner per-rak (dry-run; --apply untuk simpan)
nexus forge <name> <file>      # Tempa scanner manual dari file wisdom
nexus prune-scanners [--apply] # Arsipkan scanner hasil tempa yang yatim
nexus refactor                 # Sinkronisasi massal Golden → HUB
nexus update-skills            # Sinkronisasi massal HUB → Agent Skills
nexus research --url <alamat>  # Bot Researcher: serap artikel online via URL
nexus research --ingest <dir>  # Bot Researcher: serap artikel dari folder lokal
nexus research --topic <topik> # Bot Researcher: riset via API pencarian

# ── 5. AI ASSISTANT & MODEL ───────────────────────────────
nexus ask <pertanyaan>         # (alias: think) Tanya saran arsitektur ke AI lokal
nexus review <file>            # Review kode spesifik via local AI (Qwen Coder)
nexus train [--rank N] [--epochs N] [--base-model M] [--output O] [--cpu] # Latih LoRA dari dataset → GGUF
nexus scan-dataset --scanner <id>|--all # Rakit dataset LoRA khusus scanner
nexus guard-dataset            # Rakit dataset LoRA perbaikan guard (guard-fixes.jsonl)
nexus guard-forge-dataset [--refresh] # Rakit dataset LoRA guard-forge
nexus scan-train --scanner <id> [--rank N] [--epochs N] [--dry-run] [--cpu] # Latih LoRA per-scanner
nexus dataset                  # Analitik dataset CUDA/Colab di 3 qwen/
nexus colab [--general|--scanner <id>|--all] [--rank N] [--epochs E] [--base-model M] # Bahan siap-Colab
nexus extract-dataset          # Ekstrak dataset percakapan dari memori agent
nexus retro-extract            # Ekstraksi dataset retroaktif
nexus harness <status|probe|propose|compose|adopt> # Loop refinement guard offline

# ── 6. MONITOR & GAP TRACKER ──────────────────────────────
nexus gaps                     # Ringkasan SEMUA gap lintas keahlian (payung gaps/)
nexus doc-gaps                 # Bucket materi/doc yang dibutuhkan tapi belum ada
nexus qa-gaps                  # Bucket mutu halaman: error runtime + view/rute hilang
nexus errors                   # (alias: dlq) Lihat task yang gagal permanen
nexus graph [query]            # Inspeksi Knowledge Graph (wikilink/backlink/GraphRAG)
nexus graph --rebuild          # Paksa bangun ulang graf dari Vault & Memory
nexus vault                    # Status Obsidian Vault + hitung blueprint
nexus lessons                  # Pelajaran self-correction dari feedback TDD otomatis
nexus skills                   # List semua skill yang tersedia
nexus agents                   # List agen internal & eksternal yang terdaftar

# ── 7. NEXUS OFFICE (3D DASHBOARD) ────────────────────────
nexus office                   # Menu antarmuka Office (Web UI / Terminal UI / Background)
nexus office [--port 3001]     # Dashboard 3D monitor sandbox + kontrol start/stop
nexus office --background      # Jalankan server office di background
nexus office status            # Cek status server office (PID/URL/token/uptime)
nexus office stop              # Hentikan server office

# ── 8. PENGELOLAAN SISTEM ─────────────────────────────────
nexus install [--target <dir>] # Install Nexus External Brain ke proyek
nexus update [--target <dir>]  # Sinkronkan prompt/workflow eksternal yang terpasang
nexus clear-cache              # Backup semua cache ke Vault & bersihkan cache lokal
nexus uninstall                # (alias: dell) Lepas Nexus Engine (dokumentasi aman)
nexus help                     # Tampilkan ringkasan panduan bantuan
```

### 🏢 Nexus Office — Mission Control 3D Sandbox

`bun cli.js office` (atau `npm run office`) menjalankan server lokal di `http://127.0.0.1:3001` dengan token akses yang dicetak ke konsol (juga tersimpan di `logs/office/token.json`).

- **Monitor read-only**: 10 meja (satu per section) dengan kursi per project; warna kursi = state (`working`/`done`/`failed`/`built`/`idle`) yang dibaca dari NDJSON orchestration log, cycle summary, DLQ, dan heartbeat `logs/office/`. Klik kursi untuk detail; panel Kru/Statistik/Aktivitas; tema hari/malam.
- **Pekerja back-office animatif**: saat `nexus distill` berjalan, pustakawan Distiller muncul mengawasi rak di zona "📚 Knowledge HUB"; saat `nexus forge` berjalan, Machinist mengayun palu di zona "⚒️ Tempa" (perapian + percikan). Deteksi via heartbeat `logs/office/{distill,forge}_status.json` — hanya aktif jika PID prosesnya masih hidup.
- **Animasi RAG Vault→Kantor**: tiap retrieval nyata dari Obsidian Vault (cache-miss `SemanticEngine.search`) tercatat ke `logs/office/rag_activity.jsonl` dan divisualkan sebagai surat terbang dari perpustakaan ke kursi pekerja yang sedang `working`; chip `🧭 RAG: N/mnt` menghitung intensitasnya.
- **Kamera & bayangan**: drag = orbit, scroll = zoom, klik-kanan/panah = geser, R = reset; bayangan lembut VSM dari satu matahari (mode siang lebih kontras, malam samar).
- **Kontrol aman**: tombol Start/Stop memicu `sandbox-master-runner` dengan validasi integer ketat (section 1–10, max-minutes 1–600) — input browser tidak pernah masuk ke string shell. Output runner: `logs/office/runner_output.log`.
- **Batas keamanan**: bind 127.0.0.1 saja; semua pesan log di-redaksi (API key/token); office tidak pernah menulis ke `tests/sandboxes/`.
- **Frontend**: source di `agent/office/ui` (Vite + three.js). Ubah UI lalu build ulang: `npm run office:build` (butuh vite — global atau `npm i -D vite`). Development: `vite --config agent/office/vite.config.mjs` (API ter-proxy ke :3001). Untuk dev, token bisa dipasang sekali di `.env` root repo (`NEXUS_OFFICE_TOKEN=<isi logs/office/token.json>`) — dev proxy menyisipkan header `x-office-token` otomatis dari sisi Node, jadi token TIDAK pernah ikut ke bundle browser (jangan pakai prefiks `VITE_`).

### 🪣 Doc/Materi Gap Bucket — `docs-coverage-scanner`

Scanner manual ini memeriksa arah yang terbalik dari scanner tema: bukan "dokumen apa yang harus diperbarui", tapi **kode apa yang sudah dibangun tapi belum dijelaskan** di dokumentasi project. Hasilnya tiga berkas di `memory/operational/gaps/doc/`:

| Berkas           | Peran                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------- |
| `bucket.jsonl`   | sumber mesin: satu baris per `(project, materi, jenis)` + fakta kode + `at`/`lastSeen` |
| `gaps.md`        | bacaan manusia, dirender ulang tiap audit (editan/centangan di file ini **ditimpa**)   |
| `resolved.jsonl` | riwayat materi yang sudah tertutup — dipakai untuk melihat progres                     |

Isi tiap entri dibuat supaya langsung bisa dikerjakan, bukan sekadar daftar nama:

- **Dibutuhkan di** — daftar project yang memintanya.
- **Kodenya** — path file artefak (mis. `app/Models/ShortUrl.php`).
- **Yang harus dijelaskan** — fakta yang dibaca scanner dari kode: kolom `$fillable` + relasi `belongsTo/hasMany` + `$table` (Model), properti publik + `view()` (Livewire), aksi publik (Controller). Tanpa ini sebuah gap cuma berbunyi "User belum ada doknya".
- **Tulis di mana** — saran lokasi per jenis: README bagian Model Data / Layar & Komponen / Endpoint & Rute (atau `docs/models.md`, `docs/ui.md`, `docs/api.md`).
- **Nama yang dicari di dokumentasi** — varian pencocokan (`ShortUrl` ≈ `short-url` ≈ `short url` ≈ `short_url`) sehingga penulis tahu kata apa yang membuat gap tertutup.
- **Status** — sejak kapan bolong dan kapan terakhir dicek.

Rekonsiliasi: tiap audit menulis ulang baris **project yang discan itu saja**, jadi materi yang sudah dijelaskan di README hilang dari daftar (pindah ke `resolved.jsonl`) alih-alih menumpuk selamanya. Urutan daftar mengikuti prioritas: materi yang diminta paling banyak project tampil lebih dulu; jenis yang tidak punya gap tidak dirender. Perintah `nexus doc-gaps` menampilkan ringkasan yang sama beserta jumlah yang sudah ditutup; gap lama (tercatat sebelum fitur fakta kode) menampilkan baris netral dan akan terlengkapi sendiri pada audit berikutnya.

### 🩺 QA Page-Health Bucket — `qa-page-health-scanner`

Ini **scanner auditor** (bukan pre-heal). Pre-heal di `ExecutionPhase` diam-diam memperbaiki kode rusak tanpa pernah melapor, dan tidak ada scanner yang memeriksa apakah halaman **bisa dibuka** — jadi kerusakan yang sama buta saat audit. Scanner ini menutup lubang itu dengan tiga lapis deterministik (tanpa LLM):

| Lapis                   | Biaya | Selalu jalan? | Isi                                                                                                                                                                                                                                   |
| ----------------------- | ----- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **L1 · Forensik log**   | murah | ✅            | Baca `storage/logs/*.log`, kelompokkan per sidik-jari (level + kelas exception + lokasi aplikasi), laporkan gejala NYATA dari run sebelumnya                                                                                          |
| **L2 · Peramal risiko** | murah | ✅            | Cocokkan rute ↔ view ↔ komponen Livewire SEBELUM dibuka: view tak ada, `class@method` tak ada, `route('x')` tak terdaftar, `<livewire:x>` tanpa kelas, `wire:click`/`wire:model` tanpa pasangan, `dd()`/`dump()` & `env()` tertinggal |
| **L3 · Probe nyata**    | mahal | ⛔ opt-in     | `NEXUS_QA_PROBE=1`: nyalakan `php artisan serve` sekali, GET tiap rute statis, tandai HTTP≥400 / penanda error. Default MATI agar kecepatan 100 project tidak berubah                                                                 |

Hasilnya tiga berkas di `memory/operational/gaps/qa/` (`qa.jsonl` mesin, `qa.md` bacaan yang **ditimpa tiap audit**, `resolved.jsonl` riwayat) dengan mekanik rekonsiliasi **sama persis** dengan bucket doc — keduanya memakai modul bersama `agent/tools/lib/gapBucket.js` supaya "rumus" dedup/prioritas/arsip tidak bercabang dua. Temuan yang masuk audit **dibatasi** (ringkasan + maksimal 8 item teratas) agar tidak membanjiri PlanningPhase. `nexus qa-gaps` menampilkan ringkasan berjenjang (🔴 kritis / 🟠 warning) beserta lokasi file dan cara membuka bucket.

### 🧪 Roster Bot Office & `testing-e2e-scanner`

Scanner yang **tampil sebagai agen ("Kru") di Nexus Office** kini diringkas ke **7 bot** sesuai peta keahlian yang benar-benar dibutuhkan pipeline:

| Bot                      | Peran                                                                                                                                                                                                                                       | Bucket            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `qa-page-health-scanner` | Auditor mutu halaman (L1 log + L2 statis: form `@csrf`/`@method` & view controller + L3 probe opt-in)                                                                                                                                       | `gaps/qa/`        |
| `docs-coverage-scanner`  | Kode dibangun tapi belum didokumentasi (Model/Livewire/Controller/Command; nol doc ⇒ CRITICAL)                                                                                                                                              | `gaps/doc/`       |
| `testing-e2e-scanner`    | Posture uji + perilaku (cakupan, test hampa/stale, runner opt-in `NEXUS_QA_TEST=1`)                                                                                                                                                         | `gaps/testing/`   |
| `cyber-security`         | `.env` tak ter-gitignore, `APP_DEBUG=true`, secret/kunci privat, md5-sha1 password, exec berbahaya                                                                                                                                          | `gaps/cyber/`     |
| `ux-engineer`            | Warna hardcoded, `href="#"`, `<img>` tanpa alt, viewport, `<html lang>`, label form, link generik                                                                                                                                           | `gaps/ux/`        |
| `seo-analyzer`           | `<title>`/`<h1>`/`noindex`, canonical, OpenGraph, JSON-LD, robots+sitemap; L3 probe opt-in `NEXUS_SEO_PROBE=1`                                                                                                                              | `gaps/seo/`       |
| `blueprint-scanner`      | Pindai cache blueprint lama (menoleh ke belakang): model tanpa schema, token SLOT bocor, `description` cacat/kosong, model tipis/kolom dangkal — **advisory**, perbaikan didelegasikan ke gerbang tulis/`scripts/repair-blueprint-cache.js` | `gaps/blueprint/` |

Scanner non-esensial (`seo-performance-specialist`, `database-architect`, `vcs-architect`, `documentation-architect`, `branding-scanner`, `academics-themed-scanner`, `database-themed-scanner`) dipindah ke `agent/tools/scanners/archived/` — validasi deterministik yang dulu mereka jaga tetap berjalan lewat **guard** (`schemaGuards`/`routeGuards`/`livewireGuards`), jadi tidak ada pemeriksaan yang hilang, hanya daftar "orang" yang diringkas.

Semua **7** bot pemeriksa di atas menulis bucket gap-nya sendiri lewat satu formula `lib/ledgerBucket.js` (di atas mekanik `lib/gapBucket.js`): temuan diagregasi per _checktype_, direkonsiliasi per project (gap yang hilang antar-run terarsip ke `resolved.jsonl`), lalu dirender ke `<bucket>/gaps.md`. Semua bucket berteduh di satu payung `memory/operational/gaps/<keahlian>/`; `nexus gaps` merangkum lintas keahlian, `nexus doc-gaps`/`nexus qa-gaps` tetap view per-keahlian.

Satu agen tambahan di luar ketujuh scanner pemeriksa, **Researcher** (`agent/core/Researcher.js`, CLI `nexus research`), bukan pemeriksa dan tidak menulis gap: ia menyerap ilmu dari artikel — `--ingest <folder>` (serap `.md`/`.txt` lokal, sumber eksternal dibaca-tulis-hanya-ke-memory), `--url <alamat>` (fetch-by-URL deterministik, IPv4), atau `--topic <t>` (pencarian pluggable, default OFF, butuh `NEXUS_SEARCH_API`) — lalu menyalurkannya ke `Distiller.distillAcademics()` (marker `**Origin**` untuk dedupe) → rak `academics/` di HUB. Inilah jembatan bot→wisdom→forge.

> **Arah jangka panjang:** tiap bot ini kelak punya "LLM sendiri" — di hardware ini diwujudkan sebagai **satu base model + LoRA adapter per scanner** (muat-on-demand), bukan banyak model resident. Fondasinya: menandai tiap sampel latihan dengan `source` sehingga kerja scanner jadi bahan latihannya sendiri.

### 4. Ikuti Alur Kerja

1. **Audit** → AI memeriksa kesehatan proyek
2. **Plan** → Setujui rencana di `documentation/planning/`
3. **Execute** → AI eksekusi sesuai rencana dengan TDD enforcement
4. **Verify** → Bukti fisik diverifikasi otomatis
5. **Record** → Hasil disimpan ke `memory/` dengan versioned backup

### 5. Uninstall

```bash
nexus dell        # Hapus engine, dokumentasi tetap ada
nexus dell --yes  # Non-interactive (untuk automation)
```

---

## 🌟 Prinsip Utama

| Prinsip                     | Deskripsi                                                                     |
| --------------------------- | ----------------------------------------------------------------------------- |
| **Documentation-First**     | Tidak ada kode tanpa rencana terdokumentasi                                   |
| **Deep Wisdom Injection**   | Setiap agent membawa workflow "buku saku" dalam system prompt                 |
| **Knowledge Portability**   | Skill dan pengetahuan institusional ikut ter-install via `workflow/`          |
| **Deterministic Contracts** | Interface data terstandar — AI bekerja konsisten                              |
| **Boundary by Code**        | Guardrail diimplementasi sebagai `throw new Error()`, bukan hanya dokumentasi |
| **Stability Rule #1**       | Satu agent gagal **TIDAK BOLEH** crash agent lain                             |
| **Stability Rule #2**       | Satu write gagal **TIDAK BOLEH** corrupt knowledge yang sudah ada             |
| **Stability Rule #3**       | Sistem **HARUS** bisa melaporkan kondisi dirinya sendiri kapanpun             |

---

## 🤝 Cara Berkontribusi

1. **Fork** repository ini.
2. Buat **Branch** baru (`git checkout -b feature/FiturKeren`).
3. **Commit** perubahan (`git commit -m 'feat: Menambahkan fitur keren'`).
4. **Push** ke branch (`git push origin feature/FiturKeren`).
5. Buat **Pull Request**.

---

_Dikelola oleh Faisal-Trainer & AI Assistant. Mari bangun masa depan kolaborasi Human-AI yang lebih disiplin dan stabil!_

---

_Terakhir Dioptimasi: 20/10/2026 (v3.6.0 - Nexus Office 3D Dashboard)_
