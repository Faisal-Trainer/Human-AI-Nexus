# NEXUS Blueprint — Rencana Perbaikan Kualitas (Pra-Coding Gate)

> **Status**: 🟢 **SEDANG BERJALAN** — **P0 ✅** dan **P5 sebagian** (TDD + README/CHANGELOG) selesai 2026-10-24; **P1 ✅**, **P2 ✅**, **P2b ✅ (koreksi akar masalah, gratis)**, **P3 ✅ (filter biaya CLI + pilot regenerasi terukur)** — semuanya 2026-10-24. Rata-rata terukur **73 → 83,8 → 90,7** dengan **0 project turun**; blueprint tipis **55/75 → 0**. **P4 belum jalan**; W1/W2/W3 (inference massal) **opsional** setelah P2b menutup kedalaman secara deterministik.
> **Tanggal rencana**: 2026-10-24 · **Baseline versi**: v3.6.0 (freeze, **no-commit tanpa izin eksplisit**)
> **Prinsip**: perbaiki di **engine** (guard deterministik), bukan menambal file hasil di `tests/sandboxes/`; semua angka di dokumen ini **terukur** (`scripts/blueprint_score.js`), bukan klaim.

---

## 1. Baseline terukur (100 blueprint, `logs/scores/blueprints-v3.6.0-2026-10-24T07-51-49.json`)

Rata-rata **73/100** — A:11 B:39 C:32 D:14 E:4.

| Cacat (terukur)                             | Jumlah | Arti                                                     |
| :------------------------------------------ | :----- | :------------------------------------------------------- |
| Skor **< 60** (D/E)                         | **18** | tidak layak jadi acuan coding                            |
| Domain model **≤ 1** (User+1)               | **55** | blueprint "tipis" — arsitektur hampir kosong             |
| `schema` dimensional **= 0**                | **23** | kolom model kosong / nama key tak cocok dgn `models`     |
| `livewire` murni pola `-manager/-dashboard` | **82** | komponen generik, bukan nama fitur                       |
| `clean` < 20                                | **82** | kebocoran token / Forbidden / template livewire          |
| **Bocor token `<<…>>`**                     | **7**  | route `/<<domain-plural>>` ikut ter-cache ⚠              |
| `structure` < 20                            | **6**  | field wajib hilang → blueprint cacat bentuk              |
| `consistency` < 20                          | **47** | relationship target tak dikenal / migration tak menutupi |

**18 project skor < 60 (daftar regenerasi/repair):** dynamic-filtering-engine, enterprise-document-management, logistics-tracking-system, nested-comments-system, resume-builder-saas, admin-dashboard-analytics, internal-ticketing-system, media-uploader-with-preview, system-monitoring-dashboard, api-token-manager ⚠, device-activity-tracker ⚠, oauth-login-integration ⚠, openai-content-generator, secure-file-vault ⚠, reusable-datatable-package ⚠, two-factor-auth-system ⚠, multi-tenant-admin-panel ⚠, dynamic-form-generator.

**Yang sudah baik dan JANGAN disentuh**: 3 blueprint 100/100 (`membership-ecommerce`, `multi-vendor-marketplace`, `toko-online-lengkap`) + `crm-sederhana` (16 model domain) — mereka jadi **referensi bentuk** saat prompt diperbaiki.

> Catatan pengukuran: angka 55 di atas memakai predikat lama **≤ 1** model domain. Setelah
> ambang P2 dibekukan sebagai `MIN_DOMAIN_MODELS = 3`, predikat "tipis" menjadi **< 3** dan
> populasi yang sama terukur **75/100** — keduanya benar pada definisinya masing-masing.

---

## 2. Akar masalah (cacat → titik kode)

| #   | Akar masalah                                                                                                                                        | Lokasi                                                                                                                                           | Akibat                                 |
| :-- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------- |
| A1  | **Template SLOT prompt** memakai `<<domain>>`/`<<primary_models>>`/`<<PrimaryModel>>` sebagai contoh struktur; model 1.5B menyalinnya mentah-mentah | `agent/core/NexusEngine.js` blok contoh JSON `blueprintApp` (sekitar L1143–1154: `migrations`, `livewire_components`, `routes`, `api_endpoints`) | route `/<<domain-plural>>` (7 project) |
| A2  | **Tidak ada guard pasca-parse** yang menolak sisa token `<<`/`>>` sebelum blueprint diterima & ditulis ke cache                                     | `blueprintApp` jalur validasi hasil (sekitar L1243–1260) + tulis cache global                                                                    | cacat ikut **ter-cache permanen**      |
| A3  | **Tidak ada gerbang kualitas sebelum tulis cache**: blueprint apa pun (termasuk `structure=6`) disimpan & di-skip selamanya oleh resume-batch       | akhir `blueprintApp` (tulis `memory/operational/blueprints/<name>.json` + Vault)                                                                 | 30/47-score mengendap                  |
| A4  | **Prompt tidak meminta jumlah entitas domain minimum** maupun memberi kandidat entity per domain                                                    | instruksi prompt `blueprintApp` + seed README `SandboxProjectSetup` STEP 5                                                                       | 55 blueprint tipis                     |
| A5  | **Nama livewire dibakar ke pola `-manager`/`-dashboard`** di contoh prompt                                                                          | sama dgn A1                                                                                                                                      | 82 blueprint generik                   |
| A6  | **Kunci `schema` tidak dinormalisasi** ke nama model kanonik (Pascal/singular)                                                                      | pasca-parse `blueprintApp`                                                                                                                       | 23 `schema=0`                          |
| A7  | **`_generateFallbackBlueprint` deterministik terlalu minimal** (User + 1 model, kolom template) sehingga hasil fallback = tipis                     | `NexusEngine._generateFallbackBlueprint` (L1694+)                                                                                                | ikut menyumbang 55 tipis               |
| A8  | **TypeSafeValidator (OpenRouter) mati saat offline** → tidak ada validator bentuk sama sekali                                                       | jalur validator                                                                                                                                  | tak ada jaring pengaman                |

> Catatan: pipeline-nya **sehat** — 100/100 blueprint valid JSON, ter-cache, ter-sync Vault, tanpa duplikat, tanpa crash. Yang diperbaiki di sini adalah **kualitas isi**, bukan stabilitas.

---

## 3. Prinsip & batasan kerja

1. **Guard di engine, bukan tambal sandbox** (preferensi proyek: _Prefer Engine Guards over Sandbox Patches_).
2. Guard mengikuti kontrak yang sudah ada: `{ id, detect, fix, idempoten }` di `agent/core/guards/*.js`, didaftarkan di `guards/index.js`, dijalankan `GuardRunner` — **idempoten** (jalan dua kali = hasil sama).
3. **Jangan pernah menulis temuan/badge palsu**; angka target di §6 harus diverifikasi ulang dengan harness, bukan diasumsikan.
4. **Hemat waktu inference** (Vega 8, qwen2.5-coder-1.5b gpuLayers 28): terukur **226–268 detik/project** di pilot P3 (awalnya diestimasi ±2,9 menit; 100 project ≈ ±5–7 jam). Karena itu: **repair deterministik dulu, regenerasi LLM terakhir & selektif** — dan terbukti seluruh 100 cache bisa dinaikkan tanpa inference sama sekali.
5. Tulis-cache hanya boleh terjadi **setelah** blueprint lolos gerbang bentuk → cegah cacat mengendap.
6. Tetap **v3.6.0, tanpa commit** sampai user menyetujui.
7. Blueprint ber-score tinggi tidak diregenerasi (risiko turun mutu + biaya waktu).

---

## 4. Tahap kerja

### P0 — Gerbang bentuk: guard anti-`<<…>>` + validasi pra-cache

**Tujuan**: tidak ada lagi blueprint cacat yang **ditulis ke cache**. Ini prioritas tertinggi karena sekali bocor, ia mengendap dan di-skip selamanya oleh batch resume-friendly.

**Perubahan**:

- Guard baru `blueprintPlaceholderGuard` di `agent/core/guards/schemaGuards.js` (atau file baru `blueprintGuards.js` bila lebih rapi):
  - `detect`: string JSON blueprint memuat `<<` atau `>>`.
  - `fix`: **substitusi deterministik** memakai nama model domain utama — meniru yang sudah benar di `_generateFallbackBlueprint` (mis. `/<<domain-plural>>` → `/<tableName>`; `<<domain>>-manager` → nama fitur nyata), **bukan** menghapus baris. Bila tidak ada kandidat model → tandai **REJECT**, jangan tulis cache.
  - Idempoten: hasil bersih tidak tersentuh pada run kedua.
- Fungsi validasi bentuk baru di `blueprintApp`, mis. `_validateBlueprintShape(blueprint)`, dipanggil **setelah** parse JSON dan **sebelum** `fs.writeJson` cache global/Vault. Isinya (semua deterministik, tanpa LLM):
  1. tidak ada token `<<`/`>>` (alias panggil guard di atas);
  2. field wajib ada & tidak kosong: `models`, `schema`, `migrations`, `routes`, `livewire_components`, `seeders`, `relationships`;
  3. `models` ≥ 2 dan ada ≥ 1 model selain `User`;
  4. tiap model punya `schema` dengan ≥ 3 kolom (nama kunci disamakan dgn model, Pascal/singular);
  5. tiap `relationships[].model`/`target` ada di `models`;
  6. tiap `routes[]` diawali `/`, tanpa spasi, tanpa `<`.
- **Jalur gagal**: satu kali **retry tertahan** (prompt diulang dengan instruksi lebih keras, `MAX_BLUEPRINT_ATTEMPTS` yang sudah ada) → bila tetap gagal, pakai `_generateFallbackBlueprint` lalu jalankan lagi `_validateBlueprintShape`; hasil akhir yang masih gagal **tidak di-cache** dan dicatat ke `logs/guard-telemetry/` + DLQ, supaya `blueprint --all` melaporkannya sebagai `rejected` (bukan `✅ dibuat`).

**Kriteria terima**: unit-test guard (3 kasus: bocor→terbaiki bersih, tak ada kandidat→reject, idempoten); jalankan `blueprintApp` pada 1 project bocor (mis. `two-factor-auth-system`) → JSON tidak lagi mengandung `<<`.

> ✅ **P0 TERCAPAI (2026-10-24, tanpa inference).** Guard `blueprintPlaceholderGuard` + `_validateBlueprintShape()` + `_mergeFallbackShape()` + karantina `logs/blueprint-rejects.json` terpasang di `NexusEngine.blueprintApp` **sebelum** tulis cache; `blueprint --all` melaporkan `⛔ DITOLAK` terpisah dari `✅ dibuat`. Verifikasi di atas cache asli (read-only, file helper sudah dihapus): **7/7 blueprint bocor menjadi bersih** hanya dengan substitusi deterministik — temuan ini mengubah rencana: **W1 tidak perlu inference**, cukup P1 repair. `bun tests/TDD/runner.js` **13/13 lulus**; `scripts/blueprint_score.js --all` **tetap rata-rata 73** (cache lama sengaja tidak disentuh, jadi tidak ada skor yang turun).

**Estimasi**: ±40 menit kerja + 1 project regenerasi (±3 menit).

---

### P1 — Repair deterministik (tanpa LLM) untuk cacat bentuk ringan

> ✅ **TERCAPAI 2026-10-24** (`scripts/blueprint_repair.js` + helper engine
> `_ensureDeclaredModelSchemas()`). Eksekusi `--apply`: **93/100 cache diperbaiki, 0
> ditolak gerbang bentuk, 0 turun skor, rata-rata 73 → 81** (A:11→17, B:39→51, C:32→32,
> D:14→0, E:4→0); token bocor **7 → 0**, livewire generik **82 → 0**, `schema=0` (semua
> model kosong) **23 → 0**; dry-run kedua = `0 perlu diperbaiki` (idempoten); backup di
> `memory/operational/blueprints/backup/2026-10-24T08-36-24/`, laporan di
> `logs/blueprint-repair-2026-10-24T08-36-24.json`.
> **Koreksi asumsi rencana**: penyebab `schema=0` **bukan** kunci yang tak cocok — model
> domain memang tidak punya entri `schema` sama sekali. Karena itu aturan 1 berjalan
> tetapi tidak cukup, dan yang menaikkan skor adalah helper baru yang hanya menurunkan
> kolom **tersirat dari relasi yang sudah dideklarasikan** (+`User` kanonik) — tetap
> "tidak mengarang" sesuai aturan 5. Yang TIDAK bisa diperbaiki cara ini: kekayaan
> domain (`domainModels ≤ 1` tetap **55**) → itu tugas P2/P3.

**Tujuan**: menaikkan skor 30–50 project **gratis** (tanpa inference), karena kecacatannya struktural-kecil.

**Perubahan** — script sekali-pakai yang tahan-idempoten, atau guard yang sama dipakai ulang: `scripts/blueprint_repair.js` (mode `--dry-run` default, `--apply` untuk menulis; mencadangkan ke `memory/operational/blueprints/backup/<ts>/`):

1. **Normalisasi kunci `schema`** → Pascal/singular sesuai `models` (memperbaiki 23 `schema=0` karena key tak cocok).
2. **Isi schema kosong** dengan kolom fungsional yang **sudah diturunkan deterministik** dari konvensi proyek (reuse aturan `_ensureFunctionalColumns`/guard kolom fungsional yang ada — **tidak mengarang** kolom tanpa dasar nama field/domain).
3. **Lengkapi `migrations`** `create_<table>_table` per model yang belum tertutup (perbaiki `consistency`).
4. **Buang `<<…>>` sisa** memakai guard P0.
5. **Jangan** mengarang model baru — penambahan entitas itu urusan P2/P3 (LLM), bukan repair.

**Kriteria terima**: `node scripts/blueprint_score.js --all` sebelum vs sesudah disimpan di `logs/scores/`; rata-rata naik tanpa satu pun skor **turun**; JSON tetap valid & tidak ada model fiktif baru.

**Estimasi**: ±45 menit (tanpa inference).

---

### P2 — Perbaiki sumber "tipis": prompt + seed README (anti-A4/A5)

> ✅ **TERCAPAI 2026-10-24** (`agent/core/blueprintHints.js`, dipakai prompt
> `blueprintApp` + seed README `agent/main.js` + STEP 5 `SandboxProjectSetup.js`; 15
> pemeriksaan baru di `tests/TDD/BlueprintQuality.test.js`, runner **13/13**).
> Poin 1–4 dikerjakan; **deviasi sadar pada poin 1**: contoh SLOT `<<…>>` **dipertahankan**
> (bukan diganti konkret) karena (a) GBNF grammar Plan #5 tetap utuh, (b) substitusi guard P0
> sudah memetakan tiap token ke nama domain, dan (c) contoh konkret justru mengundang
> penyalinan buta — yang diubah adalah **isi yang mengajarkan pola terlarang**
> (`-manager/-dashboard` → `-table/-form/-detail`; routes 2 → 4 entri CRUD) plus aturan
> **5 ARCHITECTURE DEPTH** & **6 LIVEWIRE NAMING**. Verifikasi deterministik di 100 project
> nyata: **100/100 memperoleh ≥3 kandidat entitas spesifik-domain, 0 fallback generik**.
> Kriteria terima "regen 3 project acak" **sudah dijalankan di P3** (pilot 3 project): livewire &
> rute menjadi nama fitur nyata, tetapi **jumlah model domain tidak naik** — sumber tipis sejati
> ada di fallback deterministik, dikoreksi oleh **P2b** di bawah.

**Tujuan**: menurunkan 55 blueprint User+1 pada **generasi berikutnya**, bukan menambal hasil.

**Perubahan**:

1. **Ganti contoh SLOT** di prompt `blueprintApp` dari token mentah ke **contoh konkret ber-anotasi** (mis. `"routes": ["/dashboard", "/expenses"]` dengan catatan "contoh bentuk — ganti dengan entity domain project ini"), supaya model tak punya token untuk disalin. **Keputusan**: pertahankan Grammar/GBNF JSON constraint yang sudah ada (keputusan Plan #5: grammar-constrain, bukan sampling penalty) — yang diubah hanya **isi contoh**, bukan mekanisme.
2. **Instruksi jumlah minimum** di prompt: "minimal 3 model domain selain `User`; setiap model ≥ 4 kolom fungsional spesifik-domain".
3. **Kandidat entity deterministik** per tag/domain ditambahkan ke seed README (`SandboxProjectSetup` STEP 5 dan seed `blueprint --all`), **diturunkan dari nama+tags yang sudah ada** — contoh: tag `2fa` → `RecoveryCode`, `LoginAttempt`; tag `session` → `Session`, `Device`; tag `oauth` → `OAuthProvider`, `AccessToken`. Kandidat ditulis sebagai _usulan yang boleh diganti model_, bukan daftar wajib.
4. **Penamaan livewire** diminta dari nama model (mis. `ExpenseTable`, `ExpenseForm`) dan **melarang** pola `<domain>-manager`/`<domain>-dashboard` sebagai-satu-satunya komponen.
5. Guard koherensi livewire yang sudah ada (`livewireGuards.js`, konvensi _Livewire Component Coherence Guard_) dipakai ulang sebagai validator bentuk, tidak dibuat konsep baru.

**Kriteria terima**: regen 3 project acak (1 security, 1 CRUD, 1 SaaS) → `domainModels ≥ 3`, livewire tidak murni pola, tanpa `<<`.

**Estimasi**: ±40 menit + 3 × 3 menit verifikasi.

---

### P2b — Koreksi akar masalah: fallback deterministik + top-up domain

> ✅ **TERCAPAI 2026-10-24** (gratis, nol inference). **Koreksi asumsi §P2/A4**: sumber
> utama blueprint tipis **bukan** prompt, melainkan `_generateFallbackBlueprint()` yang
> membakar `models: [User, primaryModel]` + 4 kolom generik + livewire `-manager/-dashboard`
> **dikombinasikan** dengan ambang enrich `models.length <= 1` di `blueprintApp` — model 1,5B
> rutin menghasilkan 1–2 model domain, sehingga jalur itu selalu menimpa hasil LLM dengan
> fallback tipis. Bukti dari pilot P3: regen `url-shortener-app` **75 → 77** dan jumlah model
> domain justru **turun 2 → 1** — prompt memperbaiki **nama**, bukan **kedalaman**.

**Perubahan**:

1. `_generateFallbackBlueprint()` ditulis ulang deterministik: model domain dari `deriveDomainHints()` (cap `MIN_DOMAIN_MODELS + 2` sebagai slack), skema per model dari kolom hint (atau `OWNER_COLS` bila hint kosong, ditambal hanya dengan `created_at`/`updated_at` sampai `MIN_COLUMNS_PER_MODEL`), livewire `<primary>-table/-form/-detail`, 4 rute CRUD, migration/seeder/factory + relasi `hasMany`/`belongsTo` per model domain.
2. Ambang enrich disatukan jadi **satu rumus** dengan prompt & gerbang bentuk: `countDomainModels(blueprint) < MIN_DOMAIN_MODELS` — dan cabang baru `else { this._topUpDomainModels(...) }` sehingga **model hasil LLM tidak pernah dibuang**, hanya ditambah sampai ambang.
3. `_topUpDomainModels()` (method engine) menyaring kandidat kembar: duplikat normalisasi diabaikan, dan nama primer-turunan-README ditolak bila ia berbagi token non-stopword dengan model yang sudah ada (`UrlShortener` vs `ShortUrl` ditolak; `InvoiceLineItem` vs `Invoice` diterima).
4. `countDomainModels()`/`isThinBlueprint()` pindah ke `agent/core/blueprintHints.js` — satu sumber ambang untuk prompt, gerbang bentuk, fallback, top-up, harness repair, dan filter CLI.
5. Harness repair memakai method yang sama: langkah `domainTopUp` baru (`--skip-topup` untuk mematikan) supaya cache lama dan blueprint baru lewat jalur kode identik.

**Kriteria terima**: caches tipis → 0; idempoten; tidak ada project turun skor; TDD hijau.

> ✅ **TERUKUR**: `--apply` gelombang 1 menulis **72** cache, gelombang 2 (slack cap dinaikkan) **9** cache. Rata-rata **83,8 → 90,7** (A:24→50, B:46→50, C:30→0), **75 naik / 25 tetap / 0 turun**, **tipis 75 → 0**, leak 0, livewire generik 0, parse-gagal 0; dry-run berikutnya `0 perlu diperbaiki` (idempoten); `bun tests/TDD/runner.js` **13/13**. 15 pemeriksaan baru di kelompok 7 `BlueprintQuality.test.js` (termasuk guard sumber-agar regex `${projectName}-dashboard`/`-manager` tidak kembali).
> **Batas yang jujur**: top-up **menambah** entitas turunan kata-kunci README (keputusan engine yang disengaja, berbeda dari larangan "jangan mengarang model" di P1) — nama domain yang lebih baik tetap tugas prompt/inference.

---

### P3 — Regenerasi selektif + filter biaya di CLI

> ✅ **TERCAPAI 2026-10-24** (flag + pilot terukur; gelombang massal tidak dibayar).
> **Koreksi estimasi biaya**: terukur **226–268 detik/project** (±4 menit), bukan ±2,9 menit —
> 75 project tipis ≈ **5 jam** inference.

**Perubahan** di cabang batch `case "blueprint"` (`agent/main.js`):

- Flag baru **`--below N`**: hanya project dengan skor `< N` (dihitung in-process lewat `blueprint_score` yang kini bisa di-`require` — `if (require.main === module) main();` + `module.exports`), skip sisanya.
- Flag baru **`--thin`**: hanya project yang `isThinBlueprint()` (ambang sama dengan prompt/gerbang).
- Flag baru **`--only a,b,c`**: daftar nama eksplisit. ⚠ PowerShell memecah argumen berkoma — **wajib diapit kutip**: `--only "a,b,c"`.
- Flag baru **`--leaked`**: hanya yang mengandung `<<…>>` (7 project) — cepat untuk uji P0/P4.
- Laporan seleksi sebelum mulai: `✂️ Filter <label>: N/M project dipilih — estimasi ±X menit` + daftar project yang dibuang beserta alasannya, dan abort eksplisit bila tidak ada yang cocok (tidak membayar inference kosong).
- Ringkasan akhir menambahkan hitungan **`rejected`** (hasil P0) dan estimasi waktu berjalan; `scripts/blueprint_diff.js` (baru) membandingkan dua artefak skor dan mencetak project yang **turun** beserta dimensi & jumlah entitas.
- Setelah regen: jalankan harness dan bandingkan (`before/after`) — jangan lupa artefak lama. `blueprint_score.js` dapat **`--dir <folder>`** agar snapshot backup diukur dengan rumus yang sama.

**Rencana eksekusi (berjenjang, hentikan kalau mutu turun)**:

| Gelombang     | Target                                | Jumlah | Estimasi waktu |
| :------------ | :------------------------------------ | :----- | :------------- |
| W1            | `--leaked` (bocor `<<…>>`)            | 7      | ±21 menit      |
| W2            | sisanya skor < 60                     | 11     | ±32 menit      |
| W3 (opsional) | skor 60–74 **dan** `domainModels ≤ 1` | ±30    | ±1,5 jam       |

**Kriteria terima**: W1+W2 selesai → **NOL** blueprint dengan `<<`; tidak ada skor < 60 (kecuali yang secara jujur ditandai `rejected`); skor project yang tadinya A/B tidak turun.

> ✅ **TERUKUR 2026-10-24 (pilot 3 project, bukan gelombang massal)**: `nexus blueprint --all --regenerate --only "two-factor-auth-system,url-shortener-app,invoice-saas"` → **Batch selesai: 3 dibuat, 0 ditolak**; skor `75→77`, `67→77`, `67→81`; livewire menjadi nama fitur nyata (`login-form/login-verify/login-recovery`, `invoice-table/-form/-detail/-summary-cards`). Kriteria "NOL `<<`" dan "tidak ada A/B yang turun" **terpenuhi lewat jalur gratis** (P1+P2b, 0 turun di 100 cache), sehingga W1/W2/W3 tidak lagi wajib.

**Estimasi**: ±1 jam (W1+W2) setelah P0–P2 selesai → **tidak dipakai**; hasil setara tercapai tanpa inference.

---

### P4 — Jadikan skor sebagai gerbang, bukan laporan belaka

> ⏳→✅ **TERPASANG 2026-10-24** dengan persetujuan user. Prasyarat teknis **sudah tersedia** sejak P3:
> `scripts/blueprint_score.js` bisa di-`require` in-process (dipakai flag `--below`), sehingga
> poin "ekstrak ke modul bersama" **tidak lagi diperlukan** — gerbang bentuk cukup memanggil
> `scoreBlueprint()` yang sama. Yang tersisa hanyalah ambang `MIN_BLUEPRINT_SCORE` + aksi
> `kept-better`/`rejected` dan rata-rata di ringkasan `blueprint --all`.

> ✅ **TERCAPAI 2026-10-24** (`_scoreBlueprintQuality()` + `_blueprintQualityDecision()` +
> `MIN_BLUEPRINT_SCORE = 65`). Keputusannya **murni** (tanpa fs/LLM) sehingga tabel kasusnya
> diuji langsung: **11 pemeriksaan baru di kelompok 9 `BlueprintQuality.test.js`**, runner
> **13/13**. Yang terpasang: skor kandidat < ambang → **DITOLAK** tanpa tulis cache + karantina
>
> - telemetri guard `BLUEPRINT_QUALITY/blueprint-quality-gate` (satu-satunya tempat ambang
>   skor diuji, sesuai kriteria terima §P5); `--regenerate` dengan skor lebih buruk → **kept-better**
>   (blueprint lama dipertahankan, sesuai penangkal risiko §7); di luar regen → peringatan +
>   telemetri; modul skor gagal dimuat → **fail-open**. **Deviasi sadar dari rencana**: poin
>   "ekstrak ke `scripts/lib/blueprintScore.js`" **tidak dikerjakan** — sejak P3 scorer sudah
>   bisa di-`require`, jadi engine memakainya langsung (satu rumus tanpa file baru). Ambang 65
>   dipilih dari data: pasca-P2b skor terendah cache nyata 82 (rata-rata 90,7).
>   Ringkasan `blueprint --all` kini mencetak `📐 Rata-rata skor mutu batch ini: …`.

**Perubahan yang terpasang**:

1. Konstanta `MIN_BLUEPRINT_SCORE = 65` di `agent/core/blueprintHints.js` (satu sumber ambang bersama `MIN_DOMAIN_MODELS`/`MIN_COLUMNS_PER_MODEL`/`MIN_LIVEWIRE_COMPONENTS`).
2. `NexusEngine._scoreBlueprintQuality(bp, name)` — panggil `scoreBlueprint()` dari harness yang sama; fail-open (`null`) bila modul gagal dimuat.
3. `NexusEngine._blueprintQualityDecision({newScore, oldScore, forceRegen, minScore})` → `{action: write|keep-better|reject, score, regressedNotRegen}` — murni dan diuji per kasus.
4. Dipanggil di `blueprintApp` **setelah** shape gate dan **sebelum** `fs.writeJson` (cache global, Vault, dan `NEXUS_BLUEPRINT.json`); tolak → karantina `logs/blueprint-rejects.json` + telemetri `BLUEPRINT_QUALITY/blueprint-quality-gate` (tab Guard Office).
5. Ringkasan CLI: skor per project + rata-rata mutu batch + jumlah kept-better; `return {ok:true, score, keptBetter}`.

**Kriteria terima**: sebuah blueprint sengaja-dirusak (temp) ditolak dan tidak menyentuh cache; run ulang tidak menambah entri telemetri ganda (idempoten).

**Estimasi**: ±30 menit.

---

### P5 — Tes, dokumentasi, dan rasuk belajar

- **TDD**: `tests/TDD/BlueprintQuality.test.js` (baru) — guard placeholder (bocor→bersih / tak-kandidat→reject / idempoten), validator bentuk (6 aturan §P0), normalisasi kunci schema, ambang skor. Semua di folder temp; **cache asli tak tersentuh**. ✅ **SUDAH ADA** (**9 kelompok**, termasuk kelompok 7 untuk §P2b: fallback ≥ambang model/kolom, tanpa `-manager/-dashboard`, rute CRUD, artefak per model, lolos gerbang keras tanpa peringatan lembut, invarian nama tak dikenal, pemeriksaan sumber-agar pola lama tidak kembali, flag CLI P3, dan `require`-safety scorer; kelompok 9 untuk §P4: tabel keputusan gerbang skor + telemetri `BLUEPRINT_QUALITY` + urutan gerbang sebelum tulis-cache). ✅ Ambang skor §P4 **sudah diuji** (runner 13/13).
- **Harness tetap sumber angka**: jalankan `node scripts/blueprint_score.js --all` sebelum & sesudah tiap tahap; simpan dua artefak untuk perbandingan jujur.
- **README** (§ Metrics Harness): tambah baris "Blueprint Quality Gate" + ambang; **CHANGELOG** di bawah v3.6.0 → _Added/Changed_ sesuai konvensi proyek (**diisi sebelum commit**).
- **Memory**: perbarui "Blueprint Generation Status and Quality Profile" setelah hasil baru terukur (jangan tulis angka sebelum diukur).

---

## 5. Matriks keputusan: repair vs regenerasi

| Kondisi blueprint                                       | Aksi                                                          | Kenapa                                                                                  |
| :------------------------------------------------------ | :------------------------------------------------------------ | :-------------------------------------------------------------------------------------- |
| Mengandung `<<…>>`                                      | P0 guard → kalau gagal, regen                                 | token tidak boleh masuk cache                                                           |
| `schema=0` karena key tak cocok, model sudah benar      | **P1 repair** (normalisasi)                                   | deterministik, gratis, aman                                                             |
| `consistency<20` (migration/relationship kurang)        | **P1 repair**                                                 | bisa dilengkapi secara pasti                                                            |
| `domainModels ≤ 1` padahal domain kaya (ecommerce dll.) | **P2b top-up** (gratis) → regen hanya bila namanya juga jelek | terukur: regen tidak menambah model; hint README bisa menurunkan kandidat deterministik |
| Nama livewire/rute generik pada blueprint **baru**      | **P3 regen** (prompt P2)                                      | penamaan itu tugas imajinasi LLM, bukan tambalan                                        |
| `structure<20` / field wajib hilang                     | **P3 regen**                                                  | bentuk rusak, tak layak ditambal                                                        |
| Skor ≥ 85 dengan `domainModels ≥ 3`                     | **JANGAN disentuh**                                           | sudah jadi referensi                                                                    |

---

## 6. Target numerik (harus diverifikasi harness, bukan diasumsikan)

| Metrik                                    | Sekarang  |  Setelah P0+P1  |    Setelah P2b (2026-10-24, terukur)    | Target akhir P0–P4 |
| :---------------------------------------- | :-------: | :-------------: | :-------------------------------------: | :----------------: |
| Rata-rata skor                            |    73     | 81 → **83,8**\* |                **90,7**                 |    **≥ 82** ✅     |
| Distribusi A/B/C                          | 11/39/32  |    17/51/32     |               **50/50/0**               |         —          |
| Blueprint skor < 60                       |    18     |        0        |                  **0**                  |      **0** ✅      |
| Blueprint bocor `<<…>>`                   |     7     |        0        |                  **0**                  |      **0** ✅      |
| `schema=0`                                |    23     |        0        |                  **0**                  |      **0** ✅      |
| Domain model < 3 (tipis)                  |   55–75   |       75        |                  **0**                  |    **≤ 35** ✅     |
| Livewire murni pola `-manager/-dashboard` |    82     |        0        |                  **0**                  |    **≤ 40** ✅     |
| Skor project turun setelah perubahan      |     —     |   0 dari 100    |             **0 dari 100**              |    **wajib** ✅    |
| Gerbang skor tulis-cache (P4)             | tidak ada |    tidak ada    | **aktif: `< 65` ditolak + kept-better** |    **aktif** ✅    |

\* Angka 81 dilaporkan sebelum sebuah **bug alat ukur** ditemukan: pencocokan migration di
`blueprint_score.js` menormalkan nama ke lowercase **sebelum** regex camelCase, sehingga
`AuditLog` tidak pernah cocok dengan `create_audit_logs_table` dan project dihukum meski
migrasinya ada (terlihat sebagai regresi palsu `role-permission-manager` 84 → 81). Setelah
`tableOf()` diperbaiki, snapshot pra-gelombang dan pasca-gelombang **diukur dengan alat yang
sama** via `node scripts/blueprint_score.js --all --dir <backup>`: **83,8 → 90,7**, artifact
`logs/scores/blueprints-v3.6.0-2026-10-24T09-23-52-2026-10-24T15-53-55-pre-wave.json` (sebelum)
vs `...T09-24-46.json` (sesudah); daftar project yang turun dicetak oleh `scripts/blueprint_diff.js`.

Angka kolom "Setelah" berasal dari `node scripts/blueprint_score.js --all` + pindaan cache
lewat `blueprint_repair.js --apply` (artefak `logs/scores/`). Baris **tipis** yang dulu
stagnan di 55/75 kini **0** karena P2b memindahkan penambahan entitas dari larangan "jangan
mengarang" ke keputusan engine yang eksplisit (`_topUpDomainModels`, bisa dimatikan dengan `--skip-topup`).

**Total estimasi waktu kerja**: ±2,5 jam pengerjaan + ±1,3 jam inference (W1+W2) ≈ **4 jam** → **terpakai ±2,5 jam, 0 jam inference**; pilot 3 project memakan ±13 menit dan memberi bukti bahwa gelombang massal (≈5 jam) tidak diperlukan untuk kedalaman arsitektur.

---

## 7. Risiko & penangkal

| Risiko                                                             | Penangkal                                                                                                                                                                                                                                                                                                                                                                            |
| :----------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regenerasi menghasilkan blueprint **lebih buruk** (LLM fluktuatif) | Simpan skor lama per project; **tolak hasil baru bila skor turun** (pertahankan yang lama), laporkan sebagai `kept-better`                                                                                                                                                                                                                                                           |
| Repair deterministik **mengarang kolom**                           | Hanya kolom yang **tersirat dari data yang sudah ada**: keyword-driven `_ensureFunctionalColumns`, FK dari relasi yang sudah dideklarasikan (`_ensureDeclaredModelSchemas`), dan `User` kanonik; tidak ada field/nama model baru tanpa dasar. Terukur: `richness` project tipis tidak naik karena repair — bukti tidak ada entitas karangan                                          |
| Top-up domain (P2b) menambah entitas yang **tidak diminta user**   | Ini **disengaja** dan menyimpang dari aturan "jangan mengarang" di P1: kandidat berasal dari kata-kunci README project itu sendiri (bukan nama acak), penyaring kembar menolak `UrlShortener` vs `ShortUrl`, artefak (`migration/seeder/factory/relasi`) selalu menutup model yang ditambahkan, dan bisa dimatikan dengan `--skip-topup` / tidak ada sama sekali pada regenerasi LLM |
| Guard substitusi salah tebak nama tabel                            | Fallback = **reject** (jangan tulis cache), bukan tebak                                                                                                                                                                                                                                                                                                                              |
| Cache cadangan menumpuk                                            | Cadangan repair ke `memory/operational/blueprints/backup/<ts>/` (subfolder ber-stamp waktu, mengikuti pola `clear-cache`)                                                                                                                                                                                                                                                            |
| Waktu inference memotong pekerjaan lain                            | Jalankan berjenjang W1 → cek → W2; bisa dihentikan kapan saja (batch sudah resume-friendly)                                                                                                                                                                                                                                                                                          |
| Ada jalur `blueprintApp` lain yang menulis cache tanpa gerbang     | Saat memasang P0, grepseluruh titik tulis `memory/operational/blueprints` dan pastikan **satu** pintu tulis                                                                                                                                                                                                                                                                          |

---

## 8. Urutan eksekusi yang saya sarankan

`P0 → P5(tes) → P1 → P2 → W1 → P4 → W2 → verifikasi akhir`

> Status jalan: **P0 ✅ · P5(tes+docs) ✅ · P1 ✅ · P2 ✅ · P2b ✅ · P3 ✅ · P4 ✅** → sisa:
> **verifikasi akhir** (gelombang W1/W2/W3 menjadi **opsional**; sampel 10 project terendah
> dijalankan sebagai uji jujur apakah regen menaikkan `richness`/`schema` atau tidak). Dua koreksi rute yang
> terukur sepanjang jalan: (1) **W1 tidak pernah perlu inference** — 7 project bocor beres
> lewat P1 (gratis, 0 token sisa); (2) **W3 juga tidak perlu** — kedalaman arsitektur ditutup
> deterministik oleh P2b, dan pilot P3 membuktikan regen justru **tidak** menambah model
> domain (`url-shortener-app` 2 → 1). Prompt P2 tetap bernilai untuk **penamaan** livewire/rute
> pada generasi baru, bukan untuk kedalaman.

Alasan: gerbang bentuk (P0) harus lebih dulu supaya tidak ada cacat baru yang masuk cache; repair gratis (P1) sebelum bayar inference; prompt (P2) sebelum regen supaya regenerasi tidak mengulang kesalahan yang sama; ambang skor (P4) belakangan karena bergantung skor yang sudah stabil — dan skor **baru saja** stabil di 90,7 setelah koreksi alat ukur.

**Gate persetujuan user**: P0–P2 (perubahan engine + tes) disetujui dulu; **W1/W2/W3 (inference berbayar waktu)** dijalankan terpisah dan sampai kini **tidak pernah dibayar massal** — yang jalan hanya pilot 3 project + sampel 10 project terendah atas perintah user. **P4 ✅ dipasang** (2026-10-24) dengan persetujuan eksplisit. Tidak ada commit tanpa perintah eksplisit.
