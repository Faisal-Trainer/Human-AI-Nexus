# Rencana Update Reasoning NEXUS Engine

> Disusun dari README repo `Faisal-Trainer/Human-AI-Nexus` dan catatan audit sebelumnya.
> Isi kode di dalam modul belum dibaca, jadi nama file dan titik integrasi perlu dicocokkan lagi saat implementasi.
> README di GitHub masih menampilkan v3.3.1, sedangkan versi terbaru yang sudah di-push adalah v3.4.11.

## Tujuan

Membuat NEXUS bernalar lebih baik **tanpa mengganti model**. Caranya: memecah tugas, memverifikasi hasil, memperbaiki dengan umpan balik error, dan mengarahkan langkah sulit ke model yang lebih kuat.

Target utama: menurunkan kegagalan orkestrasi (blueprint kacau, migrasi gagal, "FULL TALL APP READY" palsu).

---

## Fase 0: Fondasi (wajib dulu)

Reasoning loop tidak berguna kalau penilainya salah.

- Selesaikan jalur kritis bug distilasi: **B3 → B2 → B6 → B1 → S1 → S2**.
- Perbaiki `Validator.js` supaya status sukses hanya keluar kalau bukti fisik ada: migrasi jalan, route terdaftar, test lolos. Ini menutup false positive yang ditemukan (8/9 proyek gagal migrasi tapi dilaporkan siap).
- Pisahkan cache key per proyek (sudah ada temuan cross-project pollution).
- Pecah God Object di `NexusEngine.js` secukupnya, supaya modul baru bisa dipasang tanpa menambah kekusutan.

**Selesai kalau:** menjalankan ulang 9 proyek sandbox melaporkan hasil yang jujur, walau banyak yang gagal.

---

## Fase 1: Dekomposisi tugas

Buat modul baru, misalnya `ReasoningController.js`, yang menjadi pintu semua langkah generasi.

- Planner menghasilkan daftar langkah atomik berformat JSON (schema tetap, tanpa placeholder).
- Setiap langkah hanya memanggil **satu skill** (routing, migrasi, komponen Livewire, dst.) dengan konteks RAG yang dipangkas untuk langkah itu saja.
- Setiap langkah punya kriteria selesai yang bisa dicek mesin (misalnya "file X ada dan lolos `php -l`").

**Alasan:** kegagalan di Qwen 1.5B datang dari terlalu banyak hal dalam satu prompt, bukan kurang pengetahuan.

---

## Fase 2: Loop Generate → Verify → Repair

Gunakan modul yang sudah ada, jangan buat dari nol.

1. Model menghasilkan output langkah.
2. `Validator.js` + `SchemaGuard.js` + pengecekan sintaks memeriksanya (non-LLM).
3. Kalau gagal, `RootCauseAnalyzer.js` meringkas error menjadi pesan singkat.
4. Pesan itu dikirim balik ke model sebagai prompt perbaikan.
5. `BugHunter.js` membatasi maksimal 3 percobaan, lalu eskalasi.

**Aturan penting:** prompt perbaikan hanya memuat **error + potongan relevan**, bukan seluruh riwayat, supaya konteks tidak membengkak di RAM 8GB.

---

## Fase 3: Routing model berdasarkan kesulitan

Perluas `DecisionEngine.js` dengan profil baru (misalnya `reasoning`).

| Jenis langkah | Model |
| --- | --- |
| Mekanis (implementasi satu file, template) | Qwen 2.5 Coder 1.5B lokal |
| Butuh nalar (planning, blueprint, audit) | Model lebih besar atau API |

- Aturan eskalasi: gagal 2 kali di model kecil → naik kelas, bukan mengulang terus.
- Satu model dimuat pada satu waktu, CPU-only, dengan batas konteks dan timeout (menghindari kasus deepseek yang menggantung).

---

## Fase 4: Memori jejak penalaran

- Simpan hanya trace yang **lolos validator** (langkah, input, output, jumlah perbaikan) ke `memory/distilled/`, dengan `versionedWrite()` yang sudah ada.
- Pakai trace itu sebagai few-shot lewat `SemanticEngine` untuk tugas serupa.
- Simpan juga pola kegagalan berulang, lalu jadikan aturan di daftar "forbidden patterns" skill.

---

## Fase 5: Variasi untuk langkah kritis (opsional)

Untuk planning saja: hasilkan 2–3 kandidat, biarkan validator memilih yang paling lolos. Di CPU-only ini mahal, jadi aktifkan hanya untuk langkah yang sering gagal.

---

## Fase 6: Ekspor data dan fine-tune

- Perluas `nexus sandbox --distill` untuk mengekspor pasangan input-output yang sudah tervalidasi sebagai JSONL.
- Fine-tune LoRA di Colab untuk tugas sempit (blueprint JSON, komponen Livewire v3/v4).
- Jalankan fase ini setelah fase 0–4 stabil.

---

## Pengukuran

Buat benchmark tetap dari proyek sandbox (misalnya 10 proyek dari Section 4–10 yang pernah berhasil, plus 5 dari Section 1–3 yang gagal). Ukur sebelum dan sesudah setiap fase:

- Persentase lolos pada percobaan pertama
- Rata-rata jumlah perbaikan per langkah
- Persentase yang butuh eskalasi model
- Waktu per proyek dan pemakaian RAM puncak

Tanpa angka dasar ini, tidak ada cara tahu apakah perubahan benar-benar membantu.

---

## Guardrail

- Batas iterasi dan waktu per langkah, dengan `EvolutionPiper` yang tetap berlaku.
- Langkah yang gagal permanen masuk Dead Letter Queue, bukan menggagalkan seluruh proyek.
- Setiap fitur baru di balik flag konfigurasi, supaya bisa dimatikan kalau malah memperlambat.

---

## Urutan kerja yang disarankan

1. **Fase 0 → 1 → 2** sebagai satu paket (inti peningkatan nalar).
2. Ukur dengan benchmark.
3. Lanjut ke **Fase 3 dan 4**.
4. **Fase 5 dan 6** menyusul setelah angka benchmark stabil.

## Risiko utama

Loop perbaikan di model 1.5B bisa memakan waktu CPU banyak. Karena itu eskalasi cepat di Fase 3 sama pentingnya dengan loop itu sendiri.
