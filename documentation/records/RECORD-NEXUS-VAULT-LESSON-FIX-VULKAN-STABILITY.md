# RECORD: REWRITE LESSON KE VAULT & STABILITAS VULKAN SANDBOX

**Date:** 20/10/2026
**Tags:** [obsidian-vault, lesson-pipeline, vulkan, sandbox, vram, debug]
**Status:** Perbaikan selesai di sisi engine (belum di-commit — versi ditahan v3.6.0)

## 1. Masalah Awal (laporan user)

> "Dari kemarin-kemarin tidak mendapatkan rewrite lesson yang masuk ke Obsidian vault."

Dua gejala terpisah ditemukan saat menjalankan `nexus sandbox` Section 1 khusus `url-shortener-app`:

1. **Lesson tidak pernah tertulis ke Vault** — folder `NEXUS Update\Lessons\` kosong total.
2. **Run sandbox crash di tengah jalan** — `Bun v1.3.14 panic: Segmentation fault at address 0x34` di `ggml-vulkan.dll` / `llama.vulkan.b8390.dll`, berulang kali (3x), sehingga cycle tidak pernah mencapai tahap penulisan lesson.

## 2. Analisis & Akar Masalah

### 2.1 Lesson tidak masuk Vault — ROOT CAUSE

Alur penulisan lesson:
`ExecutionPhase` (BUILD_SUCCESS / TDD_FAILURE) → `obsidianBridge.saveRewrite(title, content, "Lessons")` → **hanya jalan jika `isActive()` bernilai true**.

`ObsidianBridge` hanya membaca `.nexus-vault.json` **dari `rootPath` engine itu sendiri**. Ternyata engine sandbox dibuat dengan `rootPath = tests/sandboxes/<proj>` (lihat `SandboxProjectSetup.js` STEP 9), dan **tidak ada** `.nexus-vault.json` di sana (template juga tidak membawanya).

Akibatnya: `isActive()` = **false** → `saveRewrite()` **return null secara diam-diam** (tanpa error, tanpa log) → lesson hilang dan tidak ada yang tahu. Ini menjelaskan "dari kemarin-kemarin" — selama sandbox dijalankan, tidak pernah ada jembatan ke Vault.

### 2.2 Crash Vulkan — ROOT CAUSE

`agent/main.js` L49 mengonstruksi `new NexusEngine(...)` untuk **setiap** perintah CLI, termasuk `office`. Constructor `NexusEngine` memanggil `initRedis()` yang di dalamnya memanggil `localAI.checkAvailability()` — dan fungsi ini **memuat model penuh (qwen3.5-0.8b, gpuLayers 24) ke VRAM**.

Bukti terkonfirmasi:

- Log server office: `🧠 LocalIntelligence: Loading model ... (gpuLayers: 24)`.
- Daftar modul proses office (pid 10668) memuat `llama.vulkan.b8390.dll`, `ggml-vulkan.dll`, `vulkan-1.dll`.

Server office (yang **tidak pernah** melakukan inferensi — hanya baca file) menahan satu salinan model idle di VRAM Vega 8 2GB. Engine sandbox memuat salinan kedua → **dua konteks Vulkan berebut VRAM 2GB** → use-after-free / segfault saat rotasi context.

## 3. Implementasi Solusi (semua di sisi engine, bukan patch sandbox)

### 3.1 Pewarisan konfigurasi Vault (`agent/core/ObsidianBridge.js`)

Method `_locateConfig()` baru: mencari `.nexus-vault.json` **naik ke folder induk (maks 8 level)**. Engine sandbox di `tests/sandboxes/<proj>` kini otomatis menemukan konfigurasi di root repo. Fallback tetap ke perilaku lama bila tidak ketemu.

### 3.2 VRAM guard (`agent/core/NexusEngine.js`, `agent/main.js`, `tests/TDD/SandboxProjectSetup.js`)

- `NexusEngine` menerima flag `config.preloadModel` (default true). `initRedis()` hanya memanggil `checkAvailability()` bila flag aktif.
- `agent/main.js`: engine untuk perintah `office` dibuat dengan `preloadModel: false` (office tak butuh LLM).
- Engine sandbox (`SandboxProjectSetup.js` STEP 9): `preloadModel: false` — model tetap lazy-load lewat `generate()` saat inferensi pertama, tetapi **tidak** menahan salinan idle sejak constructor.

### 3.3 Reuse context LLM (`agent/core/LocalIntelligence.js`) — inti perbaikan crash

Ditemukan bahwa **`createContext`/`dispose` yang berulang** (pola lama: 1 context per generasi, dibuang di `finally`) memicu use-after-free di driver Vulkan AMD setelah ±3–4 rotasi.

Pergeseran strategi:

- `_getSharedContext()`: context dibuat **sekali**, disimpan di `this._sharedContext`, dan **direuse** antar generasi (dan antar project dalam satu proses).
- `_acquireSequence()`: tiap generasi ambil **sequence baru** dari pool internal context lewat API resmi `context.getSequence()` — riwayat antar task tetap terisolasi **tanpa** alloc/free buffer Vulkan. Reclaim `sequenceId` bersifat asinkron (±50 ms), jadi ada retry loop `[0,100,250,500,1000,2000]` ms sebelum fallback rotasi context.
- `disposeSharedContext({native})`: **default HANYA detach referensi JS**, tidak memanggil dispose native. `LlamaContext.dispose()` pada context besar (16k) di Vulkan terbukti memicu segfault; OS yang mereclaim saat proses berganti.
- `_reloadModel()`: ikut menyetel `this._sharedContext = null` agar tidak menggantung ke model lama.

### 3.4 Filter project tunggal (`tests/TDD/phase1_testing.js`)

Penambahan `--project <name>` untuk menjalankan satu project saja dari Section 1 (mempercepat iterasi debug), dengan pesan error berisi daftar opsi bila nama tidak dikenal.

## 4. Bukti Keberhasilan

- **Jembatan Vault hidup:** log engine sandbox kini menampilkan `🔗 Obsidian Vault connected: C:\Users\ACER\Documents\Obsidian Vault` dan `🧠 Blueprint synced to Obsidian Vault`. 4 file blueprint tertulis ke Vault (BLUEPRINT\new, 100 project, 3 qwen, colab dataset) pada 15:16.
- **Stabilitas Vulkan:** run `8192` menembus 5 generasi (281 s Livewire, 220 s layout, dst) **tanpa crash** — sebelumnya selalu segfault sebelum inferensi ke-4. Smoke test 3 generasi beruntun lolos bersih (exit 0).
- **Regression:** `office.test.js` 24/24 assertion lolos.

## 5. Status Terkini & Tindak Lanjut

- **TERKONFIRMASI (run lanjutan 20/10):** cycle Section 1 `url-shortener-app` **tembus sampai ExecutionPhase dan menuliskan lesson ke Vault** — `NEXUS Update\Lessons\NEXUS_LESSON_URL-SHORTENER-APP_TDD_FAILURE.md` (ter-write lalu ter-update lagi saat run berikutnya). **Komplain inti user ("lesson tidak pernah masuk vault") SELESAI dan terbukti.** Tidak ada lagi segfault Vulkan sepanjang cycle.
- Hasil build-nya **TDD_FAILURE**, bukan sukses — penyebabnya bug code-generation Livewire yang berdiri sendiri (lihat §7), tidak terkait Vault/Vulkan.
- **Belum di-commit** sesuai kebijakan: versi ditahan di **v3.6.0**, CHANGELOG masuk di bawah header `[v3.6.0]` yang sudah ada.
- **Langkah berikutnya:** tuntas — guard class-shape Livewire (§7) sudah dibuat dan run ulang menghasilkan `BUILD_SUCCESS` (tercatat di §7).

## 6. Catatan Penting

- `.env` memakai `NEXUS_CONTEXT_SIZE=16384`; percobaan turun ke `8192` **bukan** penyebab crash (crash tetap terjadi) — jadi 16k dipertahankan. Akar masalahnya rotasi context, bukan ukuran.
- `checkAvailability()` cache-nya membuat flag `ollamaAvailable` di engine tidak andal bila preload dimatikan; namun nilai itu hanya dipakai gerbang Ollama lama dan **tidak** memengaruhi alur lesson, jadi diabaikan.

## 7. Perbaikan Lanjutan — Guard Base-Class Livewire (20/10 lanjutan)

Run lanjutan membuktikan lesson masuk Vault, sekaligus mengungkap kelas bug baru yang bikin build gagal:

**Gejala:** `php artisan test` fatal `Class "App\Livewire\Livewire" not found` (dan `extends Admin`). LLM mengarang **base class** komponen Livewire yang salah (`extends Livewire` / `extends Admin`, bukan `extends Component`), plus **nama class ≠ nama file** (`class UrlShortenerApp` di dalam `UrlShortenerAppDashboard.php` → autoload PSR-4 gagal). Keduanya valid secara sintaks sehingga lolos `php -l` dan audit statis, tapi meledak di runtime.

**Kenapa lolos ke ExecutionPhase:** rekonsiliasi `_reconcileLivewireOnDisk` (tempat guard Livewire hidup) hanya jalan saat `generateLivewireComponent` dipanggil. Ketika hasil generasi kena **cache-hit**, rekonsiliasi di-skip → file lama yang rusak bertahan sampai tahap eksekusi, lalu cuma di-andalkan self-healing AI 0.8b (gagal 3/3, `php -l` pun timeout karena beban sistem).

**Solusi engine-side (bukan patch sandbox) — kumpulan guard "class-shape":**

Keempat guard (di `agent/core/guards/livewireGuards.js`) hanya butuh `classCode` + `className`/`kebabName` (tanpa view), diekspor sebagai `classShapeGuards`, dipasang **paling depan** pipeline `reconcileGuards`, DAN dijalankan berurutan oleh **FIX 7** di `ExecutionPhase._deterministicPreHeal()` untuk semua file `app/Livewire/*` (className = basename file). Karena pre-heal selalu jalan (tak terpengaruh cache-hit), bug tak bisa lagi lolos ke self-healing AI:

1. `baseClass` (`livewire-base-class`) — rename class → `className` (PSR-4), paksa base → `Component`, sisip `use Livewire\Component;`.
2. `visibility` (`livewire-public-visibility`) — promosi `protected`/`private` → `public` untuk properti & method Livewire (butuh public agar state ter-track & method bisa dipanggil framework).
3. `renderMethod` (`livewire-render-method`) — jamin `render()` public ada: rename method yang sudah `return view('livewire.…')` (mis. `renderView`) → `render` (ikut call-site-nya), atau sintesis `render()` minimum.
4. `validateOverride` (`livewire-validate-override`) — rename override `validate()` bawaan Livewire → `nexusValidate()` (call-site `$this->validate()` dibiarkan agar mengikat ke validate asli Livewire); memutus rekursi tak-berhenti.

Semua idempoten. Fixture `tests/TDD/guards.test.js` diperbarui: assert urutan pipeline (4 class-shape pertama) + penyembuhan `UrlShortenerAppManager` rusak (extends Admin → Component, protected → public, renderView → render, validate → nexusValidate) + idempoten. `guards.test.js` & `office.test.js` hijau.

**HASIL TERBUKTI (run ulang 20/10):** `php artisan test` **lolos** — `UrlShortenerAppManager.php` di disk kini `extends Component`, seluruh member `public`, `render()` ada, `validate` tak lagi rekursif. Cycle selesai dalam ~8 menit (vs ~17 menit saat AI self-healing gagal) dan menuliskan **`NEXUS_LESSON_URL-SHORTENER-APP_BUILD_SUCCESS.md`** ke Vault. Kedua jalur lesson kini terbukti: **GAGAL → lesson TDD_FAILURE**, **SUKSES → lesson BUILD_SUCCESS**.
