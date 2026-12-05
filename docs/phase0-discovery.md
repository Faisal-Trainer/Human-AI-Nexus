# Phase 0 — Repository & Architecture Discovery Report

> **Status:** Read-only discovery selesai (tidak ada file kode, manifest, atau konfigurasi yang diubah).  
> **Acuan Rencana:** `c:\Users\ACER\Documents\New folder\implementation_plan-3.md`

---

## 1. Dependency Map

### 1.1 `package.json` NEXUS
Sumber: [package.json](file:///c:/Users/ACER/Desktop/NEXUS-AI/package.json#L1-L64)
- **Identitas & Runtime:** `"name": "nexus"`, `"version": "3.6.0"`, `"type": "commonjs"`, `"engines": { "node": ">=24.0.0" }` (`package.json:2-3,20,61-63`). Script dijalankan via `bun` (`package.json:29-37`).
- **Scripts Validasi & Test:**
  - `test`: `bun tests/TDD/runner.js` (`package.json:32`)
  - `validate:manifests`: `bun agent/core/ManifestContractValidator.js` (`package.json:33`)
  - `lint`: `eslint agent/ cli.js tests/TDD/*.js` (`package.json:36`)
- **Dependencies (`package.json:40-50`):** `axios`, `chalk`, `dotenv`, `fast-glob`, `fs-extra`, `natural`, `node-llama-cpp`, `redis`, `three`. Tidak ada parser AST PHP pihak ketiga (seperti `php-parser`) di `package.json`.
- **DevDependencies (`package.json:51-60`):** `@playwright/test`, `@sentropic/graphify`, `@types/node`, `eslint` + `eslint-config-standard`.

### 1.2 Cara Membaca `composer.json` / `composer.lock` Target Laravel
- **Pembacaan `composer.json` (JSON parse):** [testing-e2e-scanner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/testing-e2e-scanner.js#L64-L76) membaca `composer.json` dengan `fs.readJson(composerPath)` lalu memeriksa `cj["require-dev"]` untuk `phpunit/phpunit` dan `pestphp/pest`.
- **Pembacaan `composer.lock` (MD5 hash untuk cache/bootstrap):** [ImplementationPhase.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/phases/ImplementationPhase.js#L305-L320) membaca `composer.lock` sebagai raw buffer untuk menghitung MD5 hash (`lock_hash`), bukan mem-parse JSON paket di dalamnya.
- **Deteksi package Laravel saat ini:**
  - `vendor/laravel/breeze`: dicek keberadaannya di [ImplementationPhase.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/phases/ImplementationPhase.js#L352).
  - `spatie/laravel-permission` dan `filament/filament`: **tidak ditemukan** pengecekan atau guard anti-leakage untuk keduanya di seluruh `agent/` (pencarian `spatie|filament|breeze|jetstream` hanya menemukan referensi komentar/RAG/rekomendasi sitemap di `NexusEngine.js:3287`, `SemanticEngine.js:161`, `seo-analyzer.js:344`, dan `route-breeze-auth` di `route.js:988`).

---

## 2. Architecture Map

### 2.1 Struktur `agent/core/guards/`, `guard-manifest.json`, `index.js`, dan `GuardRunner.js`
- **Daftar file di `agent/core/guards/`:** `blueprint.js`, `consolidation.js`, `crud-rules.js`, `ecommerce.js`, `EscapeRecorder.js`, `guard-manifest.json`, `GuardRunner.js`, `index.js`, `livewire.js`, `php.js`, `registry.js`, `route.js`, `schema.js`, `seo.js`, `utils.js`, `views.js`, `web-quality.js`, serta subdirektori `generated/`.
- **`guard-manifest.json`:** Berisi **102 entri guard** across 10 domain (`blueprint`: 2, `seo`: 1, `route`: 10, `php`: 2, `livewire`: 30, `schema`: 8, `views`: 17, `consolidation`: 2, `web-quality`: 13, `ecommerce`: 17) dan 16 pipeline ([guard-manifest.json](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/guard-manifest.json#L1-L100)).
  - Tiap entri memiliki `{ id, domain, file, pipeline, kind, enabled, description }` (`guard-manifest.json:2-12`).
  - `kind: "guard"` = objek `{ id, fields?, run(ctx, host) -> { ctx, changed, notes } }`; `kind: "function"` = dipanggil langsung oleh phase dan dicatat via `GuardRunner.record()`.
  - Validasi kontrak dijalankan oleh [ManifestContractValidator.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/ManifestContractValidator.js#L1-L512) (`bun agent/core/ManifestContractValidator.js` lulus: `8 scanners, 102 guards (runtime + UI aligned)`).
- **Toggle ON/OFF (`registry.js`):** [registry.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/registry.js#L45-L62) membaca `guard-manifest.json` dan mendukung override env `NEXUS_GUARD_<ID>` (`0` = mati, `1` = nyala).
- **Registrasi di `index.js`:** [index.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/index.js#L88-L171) merakit 3 array pipeline utama:
  1. `RECONCILE_LIVEWIRE` (`index.js:90-112`)
  2. `VIEW_PIPELINE` (`index.js:113-128`)
  3. `CRUD_CONSOLIDATION` (`index.js:129-146`)
  Serta mengekspor guard tunggal (`BLUEPRINT_PLACEHOLDER`, `SEO_HEAD`, dan namespace per domain) + helper `generatedFor(pipelineName)` untuk merge guard dari `generated/` (`index.js:70-86`).
- **Eksekusi & Telemetri (`GuardRunner.js`):** [GuardRunner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/GuardRunner.js#L125-L251) menjalankan daftar guard berurutan pada `ctx`, menghormati `registry.isEnabled(g.id)`, mendukung `dryRun` (dengan `computeUnifiedDiff`), dan mencatat telemetri harian ke `logs/guard-telemetry/guard-telemetry-YYYY-MM-DD.json` serta pasangan `before`/`after` ke `pairs.jsonl` (`GuardRunner.js:11-21,155-220`).

### 2.2 Alur `blueprintApp` (Phase 0.5)
1. **Cache & Skip Check:** [NexusEngine.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/NexusEngine.js#L1080-L1200) mengecek apakah target adalah framework NEXUS sendiri (skip), lalu memeriksa cache `memory/operational/blueprints/<projectName>.json` (dan fallback Obsidian Vault) berdasarkan MD5 `README.md` (`_readmeHash`).
2. **Domain Hints:** [blueprintHints.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/blueprintHints.js#L1-L120) menyediakan kamus `KEYWORD_ENTITIES` dan fungsi `domainHintsPrompt(projectName, readmeContent)` untuk menyuntikkan usulan model domain ke prompt `blueprintApp` (`NexusEngine.js:1277`).
3. **Generasi JSON + GBNF:** `NexusEngine.js:1273-1454` memanggil `localAI.generate(..., { schema: "blueprintApp", expectJson: false })` dengan loop retry hingga `MAX_BLUEPRINT_ATTEMPTS = 3` menggunakan `ReasoningLoop`. Skema JSON GBNF didefinisikan di [LocalIntelligence.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/LocalIntelligence.js#L270-L295).
4. **Guard & Shape Gate Sebelum Write Cache:** [NexusEngine.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/NexusEngine.js#L1894-L1958) menjalankan:
   - `blueprintPlaceholderGuard` (`guards/blueprint.js:152-181`) untuk substitusi token SLOT `<<...>>`.
   - `blueprintMetadataGuard` (`guards/blueprint.js:203-231`) untuk sanitasi `description` kosong atau bocor instruksi prompt.
   - `_validateBlueprintShape(blueprint)` (`NexusEngine.js:2339-2424`) yang memisahkan error `hard` vs `soft`. Jika `hard` gagal, `_mergeFallbackShape()` (`NexusEngine.js:2432`) menambal secara deterministik lalu memvalidasi ulang; jika tetap gagal, blueprint dikarantina tanpa menulis cache.
5. **Audit Cache Lama:** [blueprint-scanner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/blueprint-scanner.js#L15-L220) bersifat *advisory* (nol-LLM, nol-mutasi), membaca `memory/operational/blueprints/<project>.json` dan melaporkan 6 check deterministik (`bp-missing-schema`, `bp-placeholder-leak`, `bp-prompt-leak`, `bp-empty-description`, `bp-thin-models`, `bp-shallow-columns`) ke `memory/operational/gaps/blueprint/`.

### 2.3 Mekanisme Patch & Idempotensi
- Guard menerima `ctx` (mutable atau di-clone saat `dryRun`), mengecek kondisi terlebih dahulu (`detect`), memutasi hanya jika perlu (`fix`), dan mengembalikan `{ ctx, changed, notes }`.
- Pemanggil di [ExecutionPhase.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/phases/ExecutionPhase.js#L2138-L2165) dan [ImplementationPhase.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/phases/ImplementationPhase.js#L1601-L1622) hanya menulis file ke disk apabila `ctx.classCode !== classCode` atau `ctx.viewCode !== viewCode`.
- Idempotensi dijaga melalui marker komentar/atribut atau pengecekan eksistensi sebelum injeksi (contoh: marker `nexus:dashboard-cards` di `guard-manifest.json:317`, pengecekan koma di `consolidation.js:320`, dan pengecekan `findPlaceholderLeaks` di `blueprint.js:160-161`).

### 2.4 `ScannerLLMRunner.js`
Sumber: [ScannerLLMRunner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/phases/ScannerLLMRunner.js#L1-L150)
- Menjalankan LLM secara **serial** di proses utama dengan alur: (1) `cache lookup` di `memory/cache/scanners/<scannerId>/<md5>.json`; (2) `LLM generate` dengan GBNF `FINDINGS_SCHEMA` (`kind`, `severity`, `file`, `message`, `rationale`, `recommendation`); (3) `guard gate` (`validateCandidateSchema` + de-dup terhadap temuan regex deterministik; yang gagal dikarantina ke `logs/scanner-llm-rejects.json`); (4) `persist` ke cache & dataset LoRA (`memory/datasets/scanners/`).
- Bersifat **advisory** murni: tidak pernah memutasi kode target dan tidak menimpa temuan regex.

### 2.5 `ScannerQualityBenchmark.js`
Sumber: [ScannerQualityBenchmark.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/evaluation/ScannerQualityBenchmark.js#L1-L81)
- Mengekspor `evaluateScannerFixtures(fixtures, evaluateFn)` yang menghitung `tp`, `fp`, `fn`, `precision`, `recall`, `fpRate`, `fnRate`, dan `details` per fixture berdasarkan `expectedKinds` dan `forbiddenKinds`.
- **Catatan penting:** Jika `expected.size === 0 && !forbidden.size`, setiap temuan aktual dianggap FP (`ScannerQualityBenchmark.js:46`).

---

## 3. Tabel Guard/Scanner yang Sudah Mirip dengan Rencana

| Modul / Guard / Scanner | Lokasi Bukti | Apa yang Sudah Dicakup | Apa yang Belum Dicakup (Gap vs Rencana) |
| :--- | :--- | :--- | :--- |
| `ecommerce-admin-route-auth-guard` | [ecommerce.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/ecommerce.js#L294-L317) | Regex `Route::prefix('admin')` tanpa `->middleware(` → menyuntikkan `->middleware(['auth'])`. | Tidak sadar hierarki parent group / controller `__construct()` / Policy; tidak memeriksa role (`role:admin,staff`); hardcode `'admin'` (tidak membaca `admin_prefix` atau `has_admin_panel` dari blueprint); hanya cek `auth`, bukan role/permission. |
| `route-breeze-auth` | [route.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/route.js#L987-L1002) | Memulihkan `require __DIR__.'/auth.php';` dan rute Breeze auth. | **Berlawanan arah** dengan kebijakan Phase 2 (menghindari ketergantungan `laravel/breeze` & stub Breeze); belum ada guard anti-package-leakage untuk Breeze/Jetstream/Spatie/Filament. |
| `dashboard-summary-cards` | [views.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/views.js#L1339-L1395), [guard-manifest.json](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/guard-manifest.json#L317) | Menyuntikkan kartu ringkasan data (total + 3 record terbaru) ke dashboard yang masih berisi stub `"You're logged in!"` menggunakan marker `nexus:dashboard-cards`. | Tidak membedakan role/area akses (`access.admin_panel` vs non-admin); tidak memeriksa redirect pasca-login berbasis RoleClass (`/admin/dashboard` vs `/dashboard`). |
| `crud-form-hygiene` | [web-quality.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/web-quality.js#L136-L180) | Menyuntikkan `@csrf` pada `<form method="post">` non-Livewire, `wire:confirm` pada tombol delete Livewire, dan container flash feedback. | Tidak memeriksa `@method('PUT'|'PATCH'|'DELETE')` pada form non-GET; tidak memeriksa `old()` pada input form. |
| `form-a11y-error-feedback` | [web-quality.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/web-quality.js#L501-L556) | Menambah `autocomplete` dan menyuntikkan `@error('field')` untuk setiap `<input>` dengan `name`/`wire:model`. | **Non-kontekstual:** memicu pada semua input tanpa mengecek apakah field punya aturan validasi di Controller/`FormRequest` (potensi FP). |
| `security-owasp-hardening` | [web-quality.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/web-quality.js#L559-L603) | Mengganti `{!! $var !!}` menjadi `{{ $var }}` (kecuali `slot`, `__env`, `csrf_token`) dan mengubah `Model::create($request->all())` / `->update($request->all())` menjadi `$request->validated()`. | **Non-kontekstual:** tidak membedakan helper/HTML aman yang disanitasi; tidak mengecek `$fillable`/`$guarded` pada Model atau `authorize()`/Policy di controller admin. |
| `crud-ui-polish` | [views.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/views.js#L910-L960,L1000) | Memperbaiki styling Tailwind pada `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>`, dan tombol aksi tabel. | Tidak memeriksa UX parity ala Filament: sidebar/topbar/breadcrumbs/active-state (`request()->routeIs(...)`), search/filter tabel, status badge, pagination (`$items->links()`), `@forelse ... @empty`, atau `has_admin_panel` scoping. |
| `crud-consolidation` | [consolidation.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/consolidation.js#L1-L60,L364) | Sintesis cross-file migration/model/controller/view jika hilang. | Tidak memverifikasi relasi `with()` (N+1), `paginate()` vs tabel besar, atau pemisahan controller admin vs public. |
| `ux-engineer.js` | [ux-engineer.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/ux-engineer.js#L1-L100) | Cek warna, `href="#"`, `<img>` tanpa `alt`, `<meta viewport>`, `<html lang>`, label input, generic link text. | Tidak memeriksa UX admin panel (shell layout, breadcrumbs, empty-state CTA, form section card, grid responsif). |
| `qa-page-health-scanner.js` | [qa-page-health-scanner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/qa-page-health-scanner.js#L1-L100) | Cek log runtime, `missing-view`, `route-method-missing`, `undefined-route` (`route('x')` mati), `missing-component`, `wire-missing`, `form-missing-csrf`, `form-method-broken`. | Sudah mencakup `route('x')` mati dan `@csrf`/`@method` broken di level scanner, tetapi belum scoped ke `has_admin_panel` dan belum memeriksa authorization/role middleware pada route admin. |
| `cyber-security.js` | [cyber-security.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/cyber-security.js#L1-L100) | Cek `.env` gitignore, hardcoded secrets, private key file, `md5`/`sha1` password, `eval`/`shell_exec`. | Tidak memeriksa package leakage (`spatie`, `filament`, `breeze`, `jetstream`), IDOR/ownership scope, mass assignment, atau unprotected admin routes. |
| `testing-e2e-scanner.js` | [testing-e2e-scanner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/testing-e2e-scanner.js#L63-L82,L231-L257) | Deteksi `phpunit/phpunit` & `pestphp/pest` di `composer.json` serta parsing hasil `vendor/bin/pest` / `vendor/bin/phpunit` / `php artisan test`. | Belum ada matriks uji keamanan dinamis 10 skenario (IDOR, brute-force rate limit, role revocation, permission cache, dll.). |

---

## 4. Konfirmasi & Evaluasi Keputusan D1 dan D2

### 4.1 Keputusan D1 (Penamaan Resource)
- **Kondisi saat ini:**
  - Helper kanonik sudah ada di [utils.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/utils.js#L19-L41) (`toSnakePlural(modelName)` → `OrderItem` menjadi `order_items`) dan dipakai di [consolidation.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/consolidation.js#L28-L31).
  - [blueprint.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/blueprint.js#L28-L33) juga memiliki fungsi duplikat `snakePlural(name)`.
  - Namun pada `security_policies` di blueprint saat ini ([NexusEngine.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/NexusEngine.js#L1326,L3032)), `permissions` masih berupa array string kebab-case seperti `["manage-items", "view-dashboard"]` atau `["manage-short_urls", "view-dashboard"]`.
- **Kesimpulan D1:** **SESUAI & DIKONFIRMASI.** Menggunakan `snake_case` jamak huruf kecil (`orders`, `order_items`) selaras dengan `GUtils.toSnakePlural(modelName)` yang sudah menjadi standar tabel/migrasi di NEXUS. Implementasi Phase 1 harus menggunakan `GUtils.toSnakePlural` secara konsisten (tidak menduplikasi fungsi baru).

### 4.2 Keputusan D2 (Format Lama `resources: ["Order:own"]`)
- **Kondisi aktual di repository:**
  - Pencarian `":own"`, `":all"`, dan `"resources"` di `agent/` serta `memory/operational/blueprints/` menunjukkan bahwa format `resources: ["Order:own"]` **tidak ditemukan** di kode maupun di cache blueprint yang ada.
  - Format lama yang **sebenarnya** dipakai di seluruh codebase adalah blok `security_policies` ([LocalIntelligence.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/LocalIntelligence.js#L277-L285), [NexusEngine.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/NexusEngine.js#L1324-L1329,L1714-L1719,L3030-L3035), dan contoh cache nyata [admin-dashboard-analytics.json](file:///c:/Users/ACER/Desktop/NEXUS-AI/memory/operational/blueprints/admin-dashboard-analytics.json#L140-L160)):
    ```json
    "security_policies": {
      "roles": ["admin", "user"],
      "permissions": ["manage-items", "view-dashboard"],
      "rate_limiting": {"api": "60,1", "auth": "5,1"},
      "middleware_map": {"/admin/*": ["auth", "role:admin"], "/dashboard": ["auth", "verified"]}
    }
    ```
- **Evaluasi & Usulan Revisi D2:**
  - Aturan normalisasi di plan (`"*"`, `"Model"`, `"Model:own"`) **tidak cocok** dengan format lama aktual (`security_policies`) di cache blueprint NEXUS.
  - **Usulan Revisi D2:** Normalisasi *in-memory* pada Phase 1 harus mendukung **kedua** bentuk input lama:
    1. **Format lama aktual NEXUS (`security_policies`):** Jika `access_control` tidak ada tetapi `security_policies` ada, konversi *in-memory*:
       - `has_admin_panel`: `true` jika `middleware_map` memiliki prefix `/admin*` atau `roles` mengandung `"admin"` dan domain termasuk kategori admin; selain itu sesuai deteksi domain `blueprintHints.js`.
       - `roles`: petakan setiap role di `security_policies.roles` (mis. `"admin"` → `access.admin_panel: true`, `permissions: {"*": ["view","create","update","delete"]}`, `scope: {"*": "all"}`; `"user"`/`"customer"` → `access.admin_panel: false`, `permissions` diturunkan dari `models` non-User dengan aksi `["view","create"]`, `scope: "own"`).
    2. **Format ringkas `resources: ["Order:own"]` (opsional/defensif):** Tetap pertahankan aturan normalisasi D2 awal sebagai fallback jika ada input eksternal/fixture yang memakai format tersebut.
    - Keduanya memicu temuan `legacy_access_control` (severity `WARNING`) di `blueprint-scanner.js` tanpa menimpa file cache secara diam-diam.

---

## 5. Evaluasi Keputusan D3 (Lingkungan Uji Dinamis PHPUnit/Pest + SQLite)

- **Hasil pemeriksaan lingkungan:**
  - `php -v`: **PHP 8.4.27 (cli)** terpasang di `C:\xampp\php\php.exe`.
  - `php -m`: Ekstensi **`pdo_sqlite` aktif**.
  - `composer -V`: **Composer 2.9.5** terpasang.
  - Di sisi NEXUS, [testing-e2e-scanner.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/tools/scanners/testing-e2e-scanner.js#L64-L82,L254-L260) dan [EvaluationGate.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/evaluation/EvaluationGate.js#L7,L55-L57) sudah mendeteksi `phpunit`/`pest` dan menjalankan `php artisan test`.
- **Kesimpulan D3:** Runtime PHP 8.4 + `pdo_sqlite` + Composer **sudah tersedia** di mesin lokal. Yang **perlu disiapkan** pada Phase 4 adalah **template/generator Feature Test PHPUnit** (10 skenario keamanan dinamis + `RefreshDatabase` + `DB_CONNECTION=sqlite` `:memory:`) yang disuntikkan ke salinan proyek Laravel target saat pengujian.

---

## 6. Baseline FP/FN `ScannerQualityBenchmark` & Usulan Ambang DoD Phase 4

- **Baseline saat ini:**
  - `ScannerQualityBenchmark.js` hanya dipakai di satu test sintetis 2-fixture pada [QualityFoundationRegression.test.js](file:///c:/Users/ACER/Desktop/NEXUS-AI/tests/TDD/QualityFoundationRegression.test.js#L101-L128) yang menghasilkan `precision = 1`, `recall = 1`, `fpRate = 0`, `fnRate = 0`.
  - **Tidak ditemukan** corpus benchmark historis atau baseline FP/FN untuk scanner keamanan/admin/route yang ada di repository (`belum ada baseline nyata`).
- **Usulan Ambang FP/FN untuk DoD Phase 4:**
  - **Proyek non-admin (`has_admin_panel: false`) pada aturan admin:** `FP = 0` (`fpRate = 0.00`, syarat keras sesuai DoD Phase 3).
  - **Fixture statis keseluruhan (positif + negatif):**
    - `fpRate <= 0.05` (maksimal 5% False Positive, atau `precision >= 0.95`).
    - `fnRate <= 0.05` (maksimal 5% False Negative, atau `recall >= 0.95`), dengan **0 FN** untuk temuan `CRITICAL` (package leakage, unprotected `/admin` route, mass assignment `$request->all()`).

---

## 7. Impact Assessment (Phase 1 – Phase 4)

| Phase & Item | Keputusan | Modul Target | Alasan & Risiko Regresi |
| :--- | :--- | :--- | :--- |
| **1.1** Deteksi domain `has_admin_panel` & usulan `roles` | **Perluas modul** | `agent/core/blueprintHints.js` | Sudah menjadi satu-satunya sumber `domainHintsPrompt`. **Risiko:** rendah; pastikan `MIN_DOMAIN_MODELS`/`MIN_BLUEPRINT_SCORE` tidak berubah. |
| **1.2** Prompt, GBNF schema, & normalisasi `access_control` | **Perluas modul** | `agent/core/NexusEngine.js` & `agent/core/LocalIntelligence.js` | Prompt & fallback `blueprintApp` ada di `NexusEngine.js`; GBNF schema ada di `LocalIntelligence.js`. **Risiko:** sedang — perubahan GBNF schema harus tetap kompatibel dengan `repairAndParseJson` dan cache `_readmeHash` lama (harus dinormalisasi *in-memory* saat cache hit). |
| **1.3** Validasi `access_control` & `legacy_access_control` | **Perluas modul** | `agent/core/guards/blueprint.js` & `agent/tools/scanners/blueprint-scanner.js` | Guard & scanner blueprint sudah berbagi predikat deterministik. **Risiko:** rendah; jangan jadikan `legacy_access_control` sebagai `hard` error agar 100 cache lama tidak ditolak. |
| **2.1** Anti-Package-Leakage Guard (Spatie, Filament, Breeze, Jetstream) | **Buat modul baru** (atau fungsi di `php.js` + `cyber-security.js`) | **Baru:** `agent/core/guards/security.js` (atau `native-auth.js`) + perluas `cyber-security.js` | Belum ada guard yang memeriksa `composer.json`/`composer.lock` + PHP imports + Blade components lintas file. **Risiko:** sedang — **`route-breeze-auth` di `route.js:987` saat ini justru memulihkan `auth.php` Breeze**, perlu dinonaktifkan/diganti atau diselaraskan agar tidak konflik dengan anti-leakage Breeze. |
| **2.2** Auth MVC & Role Redirect Guard | **Perluas + selaraskan** | `agent/core/guards/route.js` & `agent/core/guards/views.js` | `views.js` (`dashboard-summary-cards`) sudah menangani stub `"You're logged in!"`. **Risiko:** sedang — pastikan `route-breeze-auth` tidak bertabrakan dengan Auth MVC murni. |
| **2.3** Hierarchy-Aware Route & Controller Authorization Analysis | **Perluas + ganti logika regex sempit** | Perluas `agent/core/guards/route.js` (gantikan/pensiunkan `ecommerce-admin-route-auth-guard` di `ecommerce.js:294` atau delegasikan) | `ecommerce-admin-route-auth-guard` hanya regex 1 baris (`Route::prefix('admin')`). **Risiko:** tinggi jika dua guard berjalan bersamaan dan saling menimpa `->middleware(...)`. |
| **3.1 – 3.2** Scoping `has_admin_panel` & Blade-Aware Contextual Rules | **Perluas modul** | `agent/core/guards/views.js`, `agent/core/guards/web-quality.js`, `agent/core/guards/consolidation.js` | `crud-form-hygiene`, `form-a11y-error-feedback`, `security-owasp-hardening` sudah ada di `web-quality.js` namun masih non-kontekstual. **Risiko:** sedang — memperketat aturan non-kontekstual dapat mengubah perilaku tes lama di `WebQualityGuards.test.js`; perlu gating berbasis `ctx.blueprint` (fallback aman bila `blueprint` tidak dikirim oleh unit test lama). |
| **3.3 – 3.4** Filament-Style UX Parity & Security Audit (Scanner) | **Buat modul scanner baru** (atau perluas `ux-engineer.js` + `qa-page-health-scanner.js`) | **Baru:** `agent/tools/scanners/admin-mvc-auditor.js` (didaftarkan di `manifest.json`) atau perluas `qa-page-health-scanner.js` + `cyber-security.js` | `qa-page-health-scanner.js` sudah cek `undefined-route` dan `form-missing-csrf`; `ux-engineer.js` cek HTML/a11y dasar. Memisahkan auditor admin MVC yang hanya aktif saat `has_admin_panel: true` menjaga 0 FP di proyek non-admin. **Risiko:** rendah, wajib lolos `validate-manifest.js` & `ManifestContractValidator.js`. |
| **4.1 – 4.4** Fixture, 10 Skenario Dinamis, Benchmark, Validasi Manifest | **Buat suite test baru + perluas benchmark** | **Baru:** `tests/TDD/NativeAdminSecurity.test.js` + fixture di `tests/TDD/` | Memakai `ScannerQualityBenchmark.js`, `GuardRunner`, dan runner PHPUnit SQLite `:memory:`. **Risiko:** rendah. |

---

## 8. Ringkasan Akhir & Pertanyaan Terbuka

### Apa yang Sudah Ada
- Sistem `GuardRunner` + `guard-manifest.json` (102 guard) + `ManifestContractValidator.js` yang ketat dan terhubung ke telemetri serta `ScannerQualityBenchmark.js`.
- Alur `blueprintApp` lengkap dengan `blueprintHints.js`, GBNF schema di `LocalIntelligence.js`, guard `blueprint.js`, dan `blueprint-scanner.js`.
- Guard parsial yang bersinggungan: `ecommerce-admin-route-auth-guard` (regex-only), `route-breeze-auth`, `dashboard-summary-cards` (mengganti stub `"You're logged in!"`), `crud-form-hygiene`, `form-a11y-error-feedback`, `security-owasp-hardening`, `crud-ui-polish`, serta scanner `qa-page-health-scanner.js` (`undefined-route`, `form-missing-csrf`, `form-method-broken`) dan `testing-e2e-scanner.js`.
- Runtime PHP 8.4.27 + `pdo_sqlite` + Composer 2.9.5 sudah tersedia lokal.

### Apa yang Benar-Benar Baru
1. Skema Blueprint `access_control` (`has_admin_panel`, `admin_prefix`, `roles.{role, access, permissions, scope}`) + normalisasi *in-memory* dari `security_policies` lama.
2. Anti-Package-Leakage Guard penuh untuk `spatie/laravel-permission`, `filament/filament`, `laravel/breeze`, dan `laravel/jetstream` lintas `composer.json`/`composer.lock`/PHP/Blade.
3. Analisis route & controller sadar-hierarki (parent `Route::prefix`/`group`, `__construct()`, `Policy`) dengan pemeriksaan role sesuai Blueprint.
4. Aturan Blade MVC kontekstual (`has_admin_panel`-scoped) + Filament-style UX parity & audit role/mass-assignment.
5. Matriks uji keamanan dinamis 10 skenario (PHPUnit + SQLite `:memory:`) dan corpus fixture FP/FN nyata untuk `ScannerQualityBenchmark`.

### Pertanyaan Terbuka yang Membutuhkan Keputusan Anda (Sebelum Phase 1)
1. **Konflik `route-breeze-auth` ([route.js:987](file:///c:/Users/ACER/Desktop/NEXUS-AI/agent/core/guards/route.js#L987)):** Guard ini saat ini aktif di `guard-manifest.json:761` dan memulihkan `require __DIR__.'/auth.php';` ala Breeze. Apakah pada Phase 2 guard ini **dinonaktifkan (`enabled: false`)** atau **di-refactor** menjadi `native-auth-route-heal` (MVC murni tanpa `auth.php` Breeze)?
2. **Revisi D2 (`security_policies` vs `resources`):** Apakah Anda menyetujui revisi D2 agar normalisasi *in-memory* memprioritaskan format lama aktual `security_policies` (seperti di `NexusEngine.js:1324` dan `memory/operational/blueprints/*.json`), sementara format `resources: ["Order:own"]` tetap didukung sebagai fallback opsional?
3. **Penempatan Scanner Admin MVC (Phase 3):** Apakah Anda memilih **membuat scanner baru** (`admin-mvc-auditor.js` di `agent/tools/scanners/manifest.json`) agar terisolasi saat `has_admin_panel: true`, atau **memperluas** `qa-page-health-scanner.js` + `ux-engineer.js` + `cyber-security.js`?
