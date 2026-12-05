# NEXUS Office — Rencana Deploy ke Vercel (Demo Snapshot)

> **Status**: 🟡 **RENCANA — BELUM DIEKSEKUSI.** Dokumen ini menuang hasil diskusi, bukan perintah deploy.
> **Tanggal rencana**: 2026-10-22 · **Baseline versi**: v3.6.0 (freeze, no-commit tanpa izin eksplisit)
> **Prinsip**: UI bisa statis → Vercel; backend Node tidak. Ganti backend dengan **data beku (snapshot)**.

---

## 1. Konteks & Kenyataan Arsitektur

Nexus Office saat ini **bukan** web-app yang bisa di-build Vercel apa adanya:

| Komponen                     | Realita                                                        | Implikasi di Vercel (serverless)                  |
| ---------------------------- | -------------------------------------------------------------- | ------------------------------------------------- |
| `OfficeServer` (`node:http`) | Bind `127.0.0.1`, wajib token untuk `/api/*`                   | ❌ Tidak bisa bind port / proses persisten        |
| `/api/control/start` `/stop` | Spawn proses anak (runner, taskkill PID)                       | ❌ Tidak bisa spawn proses / proses panjang       |
| Sumber data                  | Baca file lokal: `logs/`, `memory/`, NDJSON `tests/sandboxes/` | ❌ FS read-only & sementara, tak ada data sandbox |
| Engine                       | llama.cpp, model lokal, 100 sandbox                            | ❌ Di luar cakupan host web                       |

**Kesimpulan**: dashboard LIVE mustahil di Vercel. Yang bisa hanya **SPA statis** `agent/office/dist` — tetapi UI memanggil `/api/*` yang tak ada → jadi **cangkang kosong** (state/guards/dlq/command semuanya 404).

### Cara UI mengambil data (fakta kode)

- Semua akses data terpusat di `agent/office/ui/src/api.js` → `req("/api/…")` (fetch + header `X-Office-Token`).
- Frontend **polling**, bukan streaming: `setInterval(refreshAll, 5000)` + `setInterval(refreshCommandJobs, 3000)` di `agent/office/ui/src/main.js`.
- Render loop three.js (karakter jalan/ngobrol, kamera) berjalan di **klien** → tetap hidup tanpa server.

---

## 2. Pemetaan Rute (hasil diskusi)

| Tujuan                                                      | Rute realistis                                          | Vercel?  |
| ----------------------------------------------------------- | ------------------------------------------------------- | -------- |
| Orang **melihat dashboard** hidup tanpa install             | **Vercel + Demo Snapshot** (dokumen ini)                | ✅       |
| **Produk live/sebenarnya** (data real-time, kontrol runner) | Railway / Render / Fly.io / VPS (proses Node persisten) | ❌       |
| **Portofolio kode** (recruiter lihat source)                | GitHub publik (bukan deploy)                            | ❌ (n/a) |

**Rute terpilih untuk direncanakan: Demo Snapshot.** Varian final (statis vs fake-live) **belum diputuskan** — lihat §6.

---

## 3. Desain Demo Snapshot

Pisahkan **UI** (statis → Vercel) dari **backend** (Node → tak bisa ke Vercel), lalu **isi backend dengan snapshot beku**. UI tidak tahu bedanya: tetap panggil `api.state()`, hanya sumbernya berpindah dari `/api/state` (hidup) ke `/fixtures/state.json` (beku).

### 3.1 Rekam snapshot sekali (di mesin lokal)

- Jalankan saat pipeline punya data nyata (mis. setelah `nexus sandbox`/`phase1_testing` run pada suatu section).
- Panggil `OfficeServer.collectState()` + `activity` + `guards` + `dlq` + `controlStatus` → serialisasi ke JSON.
- Tulis ke `agent/office/ui/fixtures/*.json` (contoh: `state.json`, `activity.json`, `guards.json`, `dlq.json`, `control-status.json`).
- **Wajib disanitasi** sebelum jadi publik (lihat §5).

### 3.2 Demo mode di `api.js` (perubahan kecil, terisolasi)

Deteksi via flag build `import.meta.env.VITE_DEMO` (atau `location.hostname` ≠ `localhost`/`127.0.0.1`):

- GET (`state`/`activity`/`guards`/`dlq`/`control/status`) → `fetch("/fixtures/<x>.json")` alih-alih `req("/api/…")`.
- **Skip layar unlock token** (tak ada server → tak ada token).
- POST (`start`/`stop`/`commandStart`/`commandStop`) → dinonaktifkan; tab **Command Console** & tombol kontrol runner disembunyikan/di-disable (tak ada yang mengeksekusi).

### 3.3 Build + konfigurasi statis

- `npm run office:build` (`vite build --config agent/office/vite.config.mjs`) → `agent/office/dist`.
- Tambah `vercel.json`: framework **static**, SPA rewrite (`/.* → /index.html`), cache aset. Tidak ada server function.

### 3.4 Deploy

- Via skill `vercel-deploy` (OAuth login, link project, build, publish). **Hanya** dilakukan setelah gerbang §4 terpenuhi.

### Yang pengunjung lihat vs batasan

- ✅ Dashboard 3D hidup (animasi klien), kru/scanner, dinding Guard, statistik, DLQ, RAG **ter-render** dari snapshot.
- ⚠️ Data **beku** (tidak berubah real-time), tak bisa start/stop runner.
- ⚠️ `spawnRagFlight` dipicu saat `rag.lastAt` baru → dengan snapshot statis tidak muncul lagi (bisa diakali efek demo opsional).

---

## 4. Gerbang Wajib Sebelum Deploy (urutan ketat)

1. **Commit v3.6.0** — saat ini **uncommitted**; HEAD = `8b8050d` (pesan "v3.5.1"), `main` ahead 1 dari origin. Freeze v3.6.0 + no-commit ⇒ butuh **izin eksplisit** user.
2. **L3 deep security review ULANG** atas commit tersebut — review saat ini (2026-10-22) = **0 temuan** tapi hanya menjangkau riwayat commit ter-review, **belum** termasuk perubahan v3.6.0.
3. **Sanitasi snapshot** (lihat §5) — wajib, karena sifatnya jadi **publik di internet**.
4. Baru `vercel-deploy`.

> Tidak ada langkah di §4 yang boleh digabung (mis. commit && push sekali jalan). Berhenti di setiap gerbang.

---

## 5. Keamanan / Sanitasi Artefak Publik

Snapshot & repo publik berpotensi membocorkan:

- Nama project sandbox, **path absolut** mesin pengguna, isi log/NDJSON.
- Token office, path Obsidian Vault, `.env` (OpenRouter API key), `models/` (biner besar).

Rencana penanganan:

- Pakai ulang jalur `redact()` server untuk fixtures; **hapus** field sensitif (token, path absolut → nama relatif, API key).
- Pastikan `.gitignore`/`.qodersecignore` menutup `models/`, `node_modules/`, `logs/`, `.env`, output sandbox sebelum apa pun jadi publik.
- Verifikasi `fixtures/*.json` secara manual sebelum build.

---

## 6. Keputusan yang MASIH Terbuka (menunggu user)

- **Varian tampilan**: (a) snapshot statis tunggal — sederhana; (b) **fake-live** rotasi 2–3 snapshot tiap poll 5 dtk — ilusi bergerak.
- **Scope publik**: hanya UI demo, atau juga portofolio kode (GitHub).
- **Kapan snapshot direkam**: section/project mana yang dijadikan contoh panggung.
- **Persetujuan commit** v3.6.0 (prasyarat §4.1).

---

## 7. Perkiraan Usaha & Risiko

- **File tersentuh**: `agent/office/ui/src/api.js` (~15 baris), 1 skrip perekam fixtures (baru), `vercel.json` (baru), `fixtures/*.json` (artefak).
- **Engine / pipeline / sandbox asli**: **TIDAK disentuh** → risiko regresi praktis nol (flag demo mati = kembali 100% lokal, mudah rollback).
- **Effort**: rendah–sedang.

---

## 8. Ringkasan Status

| Item                                | Status                                           |
| ----------------------------------- | ------------------------------------------------ |
| L3 security review (riwayat commit) | ✅ 0 temuan (2026-10-22)                         |
| Cakupan review atas v3.6.0          | ⚠️ belum (v3.6.0 uncommitted)                    |
| Setup Vercel/Next di repo           | ❌ tidak ada (`vercel.json`/`next.config` nihil) |
| Desain demo snapshot                | ✅ terdokumentasi di sini (belum dibangun)       |
| Persetujuan eksekusi / commit       | ⏳ menunggu user                                 |

> **Ingat**: ini rencana. Tidak ada kode yang diubah dan tidak ada deploy yang dijalankan sampai user memberi instruksi eksplisit.
