# 🩺 NEXUS QA Page-Health Bucket

> Gejala yang membuat halaman **gagal dibuka / marah saat disentuh**: error runtime dari log, view/method/rute/komponen yang hilang, `wire:*` tanpa pasangan, `dd()`/`env()` tertinggal.
> **Sumber mesin:** `qa.jsonl` di folder ini — jangan edit file ini manual; isian/centangan **ditimpa tiap audit**.
> 🟡 **Penanda STALE (🕒)** = error log yang lebih tua dari kode project (kemungkinan sudah teratasi). Baris tetap tampil tapi turun dari kritis ke info; audit ulang menegaskannya.
> Dirender 2026-12-02 07:30 UTC · **13 gejala** di **11 project** · 10 kritis.

## Cara menutup satu gejala

Perbaiki kodenya (lihat `Lokasi`), lalu **audit ulang** project-nya (`nexus audit <project>`) — gejala hilang sendiri begitu tak lagi terdeteksi. Riwayat: `resolved.jsonl`.

## Prioritas

| # | Gejala | Jenis | Berat | Project | Terakhir |
|---:|---|---|---|---:|---|
| 1 | `Error@log` | Error Runtime | 🔴 kritis | 11 | 2026-12-02 |
| 2 | `ErrorException@log` | Error Runtime | 🔴 kritis | 11 | 2026-12-02 |
| 3 | `profile.destroy` | Rute Tak Terdaftar | 🔴 kritis | 5 | 2026-10-27 |
| 4 | `profile.edit` | Rute Tak Terdaftar | 🔴 kritis | 5 | 2026-10-27 |
| 5 | `profile.update` | Rute Tak Terdaftar | 🔴 kritis | 5 | 2026-10-27 |
| 6 | `dashboard` | Rute Tak Terdaftar | 🔴 kritis | 2 | 2026-10-27 |
| 7 | `Error@app/Livewire/PasswordForm.php:8` | Error Runtime | 🔴 kritis | 1 | 2026-10-27 |
| 8 | `Error@app/Livewire/TaskTable.php:7` | Error Runtime | 🔴 kritis | 1 | 2026-10-27 |
| 9 | `portfolio-project.show` | Rute Tak Terdaftar | 🔴 kritis | 1 | 2026-10-27 |
| 10 | `task-form::description` | wire:* Tak Punya Pasangan | 🟠 warning | 1 | 2026-10-27 |
| 11 | `task-form::name` | wire:* Tak Punya Pasangan | 🟠 warning | 1 | 2026-10-27 |
| 12 | `task-form::status` | wire:* Tak Punya Pasangan | 🟠 warning | 1 | 2026-10-27 |
| 13 | `user.show` | Rute Tak Terdaftar | 🔴 kritis | 1 | 2026-10-27 |

## Error Runtime — 4

### `Error@log`

- **Berat:** 🔴 kritis · **Dipantau di:** bookmark-manager, contact-manager, daily-journal, expense-tracker, habit-tracker, notes-app-tagging, …
- **Gejala:** ERROR ×1 — Class "Livewire\LivewireServiceProvider" not found
- **Lokasi:** `storage/logs/laravel.log`
- **Betulkan di:** Buka file lokasi pada baris `Lokasi` — ini error yang SUNGUH tercatat di log run terakhir. Perbaiki penyebabnya, lalu jalankan ulang app.
- **Status:** tercatat sejak 2026-10-25, terakhir dicek 2026-12-02.

### `ErrorException@log`

- **Berat:** 🔴 kritis · **Dipantau di:** bookmark-manager, contact-manager, daily-journal, expense-tracker, habit-tracker, notes-app-tagging, …
- **Gejala:** ERROR ×1 — require(C:\Users\ACER\Desktop\NEXUS-AI\tests\sandboxes\laravel-fresh-template\bootstrap/../routes/api.php): Failed to open stream: No such file or directory
- **Lokasi:** `storage/logs/laravel.log`
- **Betulkan di:** Buka file lokasi pada baris `Lokasi` — ini error yang SUNGUH tercatat di log run terakhir. Perbaiki penyebabnya, lalu jalankan ulang app.
- **Status:** tercatat sejak 2026-10-25, terakhir dicek 2026-12-02.

### `Error@app/Livewire/PasswordForm.php:8`

- **Berat:** 🔴 kritis · **Dipantau di:** password-manager-ui
- **Gejala:** ERROR ×10 — Class "App\Livewire\Component" not found (di app/Livewire/PasswordForm.php:8)
- **Lokasi:** `app/Livewire/PasswordForm.php`
- **Betulkan di:** Buka file lokasi pada baris `Lokasi` — ini error yang SUNGUH tercatat di log run terakhir. Perbaiki penyebabnya, lalu jalankan ulang app.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `Error@app/Livewire/TaskTable.php:7`

- **Berat:** 🔴 kritis · **Dipantau di:** habit-tracker
- **Gejala:** ERROR ×10 — Class "App\Livewire\Component" not found (di app/Livewire/TaskTable.php:7)
- **Lokasi:** `app/Livewire/TaskTable.php`
- **Betulkan di:** Buka file lokasi pada baris `Lokasi` — ini error yang SUNGUH tercatat di log run terakhir. Perbaiki penyebabnya, lalu jalankan ulang app.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

## Rute Tak Terdaftar — 6

### `profile.destroy`

- **Berat:** 🔴 kritis · **Dipantau di:** contact-manager, daily-journal, habit-tracker, password-manager-ui, personal-portfolio
- **Gejala:** Blade resources/views/profile/partials/delete-user-form.blade.php memanggil route('profile.destroy') tapi nama itu tidak terdaftar di routes/.
- **Lokasi:** `resources/views/profile/partials/delete-user-form.blade.php`
- **Betulkan di:** Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `profile.edit`

- **Berat:** 🔴 kritis · **Dipantau di:** contact-manager, daily-journal, habit-tracker, password-manager-ui, personal-portfolio
- **Gejala:** Blade resources/views/layouts/navigation.blade.php memanggil route('profile.edit') tapi nama itu tidak terdaftar di routes/.
- **Lokasi:** `resources/views/layouts/navigation.blade.php`
- **Betulkan di:** Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `profile.update`

- **Berat:** 🔴 kritis · **Dipantau di:** contact-manager, daily-journal, habit-tracker, password-manager-ui, personal-portfolio
- **Gejala:** Blade resources/views/profile/partials/update-profile-information-form.blade.php memanggil route('profile.update') tapi nama itu tidak terdaftar di routes/.
- **Lokasi:** `resources/views/profile/partials/update-profile-information-form.blade.php`
- **Betulkan di:** Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `dashboard`

- **Berat:** 🔴 kritis · **Dipantau di:** daily-journal, habit-tracker
- **Gejala:** Blade resources/views/layouts/navigation.blade.php memanggil route('dashboard') tapi nama itu tidak terdaftar di routes/.
- **Lokasi:** `resources/views/layouts/navigation.blade.php`
- **Betulkan di:** Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `portfolio-project.show`

- **Berat:** 🔴 kritis · **Dipantau di:** personal-portfolio
- **Gejala:** Blade resources/views/livewire/portfolio-project-table.blade.php memanggil route('portfolio-project.show') tapi nama itu tidak terdaftar di routes/.
- **Lokasi:** `resources/views/livewire/portfolio-project-table.blade.php`
- **Betulkan di:** Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `user.show`

- **Berat:** 🔴 kritis · **Dipantau di:** personal-portfolio
- **Gejala:** Blade resources/views/livewire/portfolio-project-table.blade.php memanggil route('user.show') tapi nama itu tidak terdaftar di routes/.
- **Lokasi:** `resources/views/livewire/portfolio-project-table.blade.php`
- **Betulkan di:** Daftarkan rute dengan `->name('nama')` tersebut, atau betulkan pemanggilan `route('nama')` di Blade.
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

## wire:* Tak Punya Pasangan — 3

### `task-form::description`

- **Berat:** 🟠 warning · **Dipantau di:** habit-tracker
- **Gejala:** View resources/views/livewire/task-form.blade.php memakai wire:model="description" tapi property $description tak ada di kelas TaskForm.
- **Lokasi:** `resources/views/livewire/task-form.blade.php`
- **Betulkan di:** Tambahkan method/property publik yang cocok di kelas Livewire pemilik view ini (attribute `wire:*` memanggil langsung member kelas).
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `task-form::name`

- **Berat:** 🟠 warning · **Dipantau di:** habit-tracker
- **Gejala:** View resources/views/livewire/task-form.blade.php memakai wire:model="name" tapi property $name tak ada di kelas TaskForm.
- **Lokasi:** `resources/views/livewire/task-form.blade.php`
- **Betulkan di:** Tambahkan method/property publik yang cocok di kelas Livewire pemilik view ini (attribute `wire:*` memanggil langsung member kelas).
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.

### `task-form::status`

- **Berat:** 🟠 warning · **Dipantau di:** habit-tracker
- **Gejala:** View resources/views/livewire/task-form.blade.php memakai wire:model="status" tapi property $status tak ada di kelas TaskForm.
- **Lokasi:** `resources/views/livewire/task-form.blade.php`
- **Betulkan di:** Tambahkan method/property publik yang cocok di kelas Livewire pemilik view ini (attribute `wire:*` memanggil langsung member kelas).
- **Status:** tercatat sejak 2026-10-27, terakhir dicek 2026-10-27.
