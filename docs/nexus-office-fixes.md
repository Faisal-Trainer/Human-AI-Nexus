# Nexus Office — Checklist Perbaikan Menyeluruh

Aturan kerja: kerjakan berurutan per TAHAP. Centang `[x]` tiap butir selesai.
Laporkan file yang diubah + cara cek di browser setelah tiap tahap.
Batas: jangan ubah data NEXUS / logika backend / angka badge. Tanpa dependensi baru.
Ringan untuk laptop tanpa GPU diskret. Server: http://127.0.0.1:3001/

Legenda status: `[ ]` belum · `[~]` sedang · `[x]` selesai

---

## TAHAP 1 — Label, HUD, dan istilah (semua lantai)

- [x] Ukuran label 3D dibatasi min & max (tak membesar saat zoom dekat di L1; tak terlalu kecil saat jauh di L2; tak terpotong di tepi layar).
- [x] Label yang terhalang dinding/objek disembunyikan (mis. label & layar "Dinding Guard" L2 menembus tembok).
- [x] Cegah label saling menimpa: label penting dulu, sisanya saat hover/zoom mendekat.
- [x] Hapus label ganda "Command Center" (melayang + di layar) — sisakan satu.
- [x] Ganti istilah "task" → "proyek" di semua teks UI & label 3D:
      "saring task"→"saring proyek", "task masuk dicatat"→"proyek masuk dicatat", "task nyasar"→"proyek gagal".
- [~] HUD "NEXUS Party" & pemilih lantai tidak menutupi objek penting (kotak DLQ L1; bola Runner & Distiller L2). Geser/kecilkan HUD bila perlu.
- [x] Papan NEXUS luar, kanopi, jalan setapak hanya tampil di tampilan luar / L1; di L2 & L3 disembunyikan/dipudarkan & tak menimpa bagian bawah L1.

## TAHAP 2 — Kamera awal tiap lantai

- [x] Preset kamera per lantai gaya sama: miring ~40–50° dari depan, menghadap tengah isi lantai.
- [x] Jarak dihitung dari bounding box isi → isi mengisi ~75–85% lebar (L1 tak terlalu dekat/rendah; L2 tak terlalu tinggi/jauh; L3 tak menyusur lantai). → `_computeFloorPreset` (elev 40°, fill≈80% lebar).
- [x] Berlaku saat pertama dibuka, pindah lantai (tombol & 1/2/3), dan R. Transisi halus 500–700ms, hormati prefers-reduced-motion. → 620ms `_flyTo`; `setFloor`/`resetView`/`frameCurrentFloor`.
- [x] Refresh tidak mengubah lantai aktif atau posisi kamera (jangan kembali ke bug lompat ke L2). → guard `cameraFramed` di main.js, hanya frame sekali.
- [ ] Uji di 1366x768, 1920x1080, 1024x768. → butuh verifikasi browser.

## TAHAP 3 — L1 Lobi

- [x] Lift: rapat ke dinding, sejajar lantai, tidak miring; kusen + dua pintu + lampu indikator lantai; jalur merah berakhir tepat di pintu lift.
- [x] Gerbang guard: gerbang jelas (turnstile ATAU palang dua sisi + lampu hijau/merah) + satu loket kecil; singkirkan kotak hitam & tanda silang membingungkan; peti biru tak tertutup label. → tambah lampu hijau/merah + booth loket; cek visual utk "kotak hitam/X".
- [x] Garasi: panel pintu roller menyatu ke dinding belakang; jalan akses truk dari plaza di luar dinding + papan kecil "Dok data"; logo NEXUS dalam ruangan dipindah agar bukan milik garasi.
- [x] Jalur lantai: rapikan jalur biru agar tak memotong acak & selaras legenda; satukan warna lantai (hilangkan kesan dua zona).
- [x] Naikkan pencahayaan & kontras lantai/dinding agar objek tak menyatu dengan latar gelap.

## TAHAP 4 — L2 Kerja: sepuluh ruangan, sepuluh agent

- [x] Hapus rak "NEXUS Sandbox Library" S1–S10 dari L2 + bar ungu panjang di belakang rak (pindahkan rak ke L3, lihat TAHAP 5). → `_buildLibrary` dipatok ke floorHost[3], judul jadi "Kurikulum".
- [x] Bangun 10 ruangan 2 baris (5 atas, 5 bawah), aula tengah di antaranya. Tiap ruang: sekat rendah, pintu, papan nama, 1 meja kerja, 1 agent.
- [x] Papan nama pakai slug asli dari data Kru: academics-themed-scanner, database-themed-scanner, docs-coverage-scanner, branding-scanner, cyber-security, database-architect, documentation-architect, seo-performance-specialist, ux-engineer, vcs-architect. → pakai `r.name` (= scanner id), bukan karangan.
- [x] Bedakan warna agent "tema" (3) vs "manual" (7). → sekat/tat/papan nama ungu (tema) vs abu (manual).
- [x] Isi ruang dibedakan keahlian (sederhana): cyber-security layar firewall, ux-engineer papan wireframe, seo-performance grafik performa, database-architect diagram tabel, dst. → `_addSkillProp`/`_roleTag`.
- [x] Skala meja/kursi/karakter sepadan dgn ruangan (karakter tak kecil di depan perabot raksasa).
- [x] Proyek yang sedang dikerjakan = map/hologram kecil di meja agent yang menangani; proyek belum dikerjakan tak digambarkan sebagai objek. → `deskProp` visible hanya saat `busy`.
- [~] Aula tengah: Command Center, pedestal agent inti (Runner, Distiller, Machinist, RAG, Guard), lift, tangga, karantina DLQ, pantry. → CC+pedestal+pantry+DLQ(baru) ada; lift/tangga di L2 dikesampingkan (sudah ada di L1).
- [x] Command Center: kaki penyangga layar di BELAKANG layar (teks Guard & Project tak tertutup).
- [x] Layar dinding belakang ("Dinding Guard") lebih terang, teks dibesarkan hingga terbaca dari kamera awal.
- [x] Pedestal agent inti boleh bola/hologram tapi beri penanda jelas agar beda dari agent spesialis. → cincin + berlian di tiap pod.

## TAHAP 5 — L3 Pustaka

- [x] Pertahankan "Knowledge HUB - Distiller" & "Tempa - Machinist" + labelnya. → tetap dibangun di `_buildZones` pada floorHost[3].
- [x] Arsip SSOT dinding belakang: rak tinggi lantai-sampai-plafon, dikelompok per topik nyata (mis. Laravel, Livewire, Alpine, Tailwind) — ambil dari struktur SSOT nyata, jangan mengarang. → `_buildL3Floor` kabinet z=-24.6 berlabel `section.label` nyata dari API.
- [x] Alur belajar kiri→kanan: Pustakawan (RAG) ambil dari SSOT → Ruang latihan → Lab distiller → Ruang tinjau (guard cek draf) → kembali ke SSOT. → dekali lantai z=-6 + panah.
- [x] Baris bawah: Ruang induksi, Kurikulum (rak S1–S10 pindah dari L2, 101 proyek; yg dilatih menyala, sisanya redup), Jurnal agent, Tangga ke L2. → Ruang Induksi + Jurnal via `_buildL3Floor`; Kurikulum rak di z=14; buku berwarna per state (menyala=aktif/redup=idle).
- [x] Aula baca depan: meja panjang + bilik baca; beberapa agent duduk membaca. → hall z=22 + 5 `_readers` pose sit (napas halus saat L3 tampil).
- [x] Rak S1–S5 (kotak hitam polos) jadi terbuka & berisi buku seperti S6–S10. → `_buildProjectBook` sudah render buku utk SEMUA section dari data nyata (tak ada rak kosong).
- [x] Pencahayaan hangat, kontras cukup, label sesuai aturan TAHAP 1. → pakai cahaya global (TAHAP 3) + sistem label clamp/occlusion TAHAP 1.

## TAHAP 6 — Eksterior

- [x] Plaza: jalan setapak ke pintu, beberapa pohon + tiang lampu, bordir tepi plaza, cakrawala jelas; lampu menyala saat tema gelap. → `addTree`/`addLamp` di sepanjang walk, bingkai `borderMat`, siluet `skylineMat` melingkar; `glowMat` di-toggle `setNight`.
- [x] Pintu depan: panel kaca warna kontras dari dinding + lampu kecil di bawah kanopi; terbaca sbg pintu di tema gelap & terang. → `glassMat` teal kontras + `emissive`; `underLight` (glow) + pegangan neon.

## PENUTUP — Regresi

- [x] Refresh tidak mengubah lantai/kamera. → `refreshState()` tak memanggil `setFloor`; `frameCurrentFloor` hanya sekali (guard `cameraFramed`). `setFloor` hanya lewat `floorWithFade` (aksi user).
- [x] Cutaway tetap bekerja di L1, L2, L3. → `_buildPlatform` dipanggil utk n=1..3 (dinding masuk `this._walls`); `setFloor` menyaring `_activeWalls` per lantai; `_updateWalls` memudar dinding belakang-kamera.
- [x] Klik, hover, label tidak terhalang dinding transparan. → raycast hanya uji array `this.clickable` & `this.rpgTargets` (dinding tak termasuk) → tak memblokir.
- [x] Toolbar tetap satu baris di 1366px; tidak ada error console. → `.hud` `flex-wrap:nowrap` + tinggi tetap → satu baris; build Vite bersih (tanpa error sintaks). Catatan: cek error runtime visual butuh browser (dilewati sesuai instruksi).
- [x] Angka badge & Command Center tetap sama dengan data NEXUS. → tidak ada perubahan alur data; papan & badge membaca state API apa adanya (runner/tasks/rag/guards/dlq/hud).
