# NEXUS Reasoning Architecture
## Technical Planning v1.0

**Proyek:** Human-AI-Nexus  
**Fokus:** Reasoning, Decision-Making, Self-Correction, dan Verified Learning  
**Pendekatan:** Local LLM + GraphRAG + Closed-Loop Reasoning  
**Model awal:** Qwen melalui `LocalIntelligence`  
**Prinsip:** Documentation First, Evidence-Based Decisions, Deterministic Contracts, dan Boundary by Code.

---

# 1. Tujuan Arsitektur

Mengembangkan NEXUS agar dapat menggunakan LLM untuk:

1. Memahami tujuan dan kondisi sistem.
2. Mengidentifikasi masalah berdasarkan bukti.
3. Mengambil pengetahuan yang relevan dari RAG.
4. Menyusun dan membandingkan strategi penyelesaian.
5. Memilih tindakan berdasarkan tujuan, batasan, dan risiko.
6. Menjalankan tindakan melalui pipeline yang diizinkan.
7. Mengevaluasi hasil eksekusi.
8. Memperbaiki strategi apabila hasil belum memenuhi kriteria.
9. Menyimpan pengalaman yang telah diverifikasi.
10. Menggunakan kembali pengalaman tersebut pada tugas berikutnya.

## Batasan tujuan

Versi pertama tidak bertujuan melatih LLM dari nol atau membuat sistem yang memiliki kesadaran.

Fokusnya adalah meningkatkan kemampuan penalaran operasional dari model yang sudah tersedia.

NEXUS harus dapat membedakan:

- Pengetahuan dari hasil retrieval.
- Hipotesis yang belum terbukti.
- Keputusan yang diambil.
- Tindakan yang sudah dijalankan.
- Hasil yang benar-benar terverifikasi.
- Pelajaran yang layak disimpan.

---

# 2. Prinsip Arsitektur

## 2.1 Reasoning is not orchestration

Orkestrasi bertugas mengatur alur kerja, dependensi, dan eksekusi komponen.

Reasoning bertugas menganalisis masalah, mengevaluasi alternatif, dan menentukan langkah berikutnya.

Keduanya harus memiliki kontrak yang jelas.

## 2.2 One reasoning model first

Gunakan satu LLM sebagai mesin penalaran utama pada tahap awal.

Komponen lain tidak harus menjadi LLM tersendiri. Sebagian cukup berupa modul JavaScript deterministik.

Pendekatan ini memungkinkan evaluasi kemampuan reasoning tanpa menambah kompleksitas multi-agent.

## 2.3 Evidence before confidence

Keputusan tidak boleh dianggap benar hanya karena model menyatakan keyakinan tinggi.

Gunakan bukti yang relevan, seperti:

- Dokumentasi.
- Source code.
- Hasil retrieval.
- Output terminal.
- Hasil pengujian.
- Hasil validasi independen.

Skor confidence dari model tidak boleh disamakan dengan probabilitas kebenaran yang sudah terkalibrasi.

## 2.4 Learning requires validation

Kegagalan dan keberhasilan harus dicatat, tetapi tidak semuanya boleh langsung menjadi pengetahuan permanen.

Setiap pelajaran harus memiliki sumber, konteks, hasil verifikasi, dan status validasi.

## 2.5 Safety is enforced by code

Pembatasan tindakan harus ditegakkan oleh program, bukan hanya instruksi dalam prompt.

Model tidak boleh dapat melewati batas filesystem, menjalankan tindakan terlarang, atau mengubah konfigurasi keamanan hanya dengan menghasilkan keluaran tertentu.

---

# 3. Arsitektur Target

```text
                    USER / SYSTEM GOAL
                            |
                            v
                 +----------------------+
                 |   TASK INTERPRETER   |
                 | Intent and Constraints|
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   CONTEXT BUILDER    |
                 |                      |
                 | Project State        |
                 | GraphRAG              |
                 | Memory               |
                 | Available Evidence   |
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   REASONING CORE     |
                 |                      |
                 | Problem Analysis     |
                 | Hypothesis           |
                 | Strategy Generation  |
                 | Planning             |
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   DECISION ENGINE    |
                 |                      |
                 | Policy Constraints   |
                 | Risk Evaluation      |
                 | Strategy Selection   |
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   ACTION GATE        |
                 |                      |
                 | Schema Validation    |
                 | Permission Check     |
                 | Path Validation      |
                 | Resource Limits      |
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   EXECUTION ENGINE   |
                 |                      |
                 | CLI / Script         |
                 | Sandbox              |
                 | Test Runner           |
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   OBSERVATION        |
                 |                      |
                 | Exit Code            |
                 | Logs                 |
                 | Test Results         |
                 | Changed Files        |
                 +----------+-----------+
                            |
                            v
                 +----------------------+
                 |   EVALUATION GATE    |
                 |                      |
                 | Expected vs Actual   |
                 | Failure Analysis     |
                 | Acceptance Criteria  |
                 +----------+-----------+
                            |
                   +--------+--------+
                   |                 |
                   v                 v
                FAILED            PASSED
                   |                 |
                   v                 v
             REASONING LOOP      VERIFIED RESULT
                   |                 |
                   v                 v
              NEW STRATEGY       LEARNING RECORD
                   |                 |
                   +--> Retry         v
                               KNOWLEDGE REVIEW
                                      |
                                      v
                              RAG / MEMORY UPDATE
```

`NexusEngine` tetap menjadi pengendali siklus sistem. Diagram ini mendefinisikan aliran tanggung jawab, bukan mengharuskan setiap kotak menjadi modul baru.

---

# 4. Pembagian Modul

Sebelum membuat modul baru, audit implementasi yang sudah tersedia. Jika suatu komponen sudah menjalankan fungsi yang dibutuhkan, tingkatkan komponen tersebut alih-alih membuat duplikat.

## 4.1 Reasoning Core

**Tanggung jawab:**

- Menganalisis tujuan.
- Mengidentifikasi informasi yang belum tersedia.
- Menyusun hipotesis.
- Menghasilkan beberapa alternatif strategi.
- Menyusun rencana tindakan.
- Menentukan bukti yang diperlukan untuk menguji hipotesis.

Reasoning Core menggunakan `LocalIntelligence` untuk berinteraksi dengan LLM.

Jika memungkinkan, pisahkan logika reasoning dari logika pemanggilan model agar model dapat diganti tanpa merombak keseluruhan sistem.

**Keluaran:** `ReasoningResult`.

## 4.2 Context Builder

**Tanggung jawab:**

Menggabungkan konteks yang relevan sebelum model melakukan penalaran.

Sumber konteks meliputi:

- `SemanticEngine`.
- `GraphEngine`.
- `ObsidianBridge`.
- Kondisi proyek.
- Riwayat tugas terkait.
- Hasil pengujian sebelumnya.

Context Builder tidak boleh memasukkan seluruh isi vault ke dalam prompt.

Ia harus memilih informasi berdasarkan relevansi, keterlacakan sumber, dan anggaran konteks model.

**Keluaran:** `ReasoningContext`.

## 4.3 Decision Engine

Gunakan `DecisionEngine` yang sudah ada sebagai kandidat komponen pemilihan keputusan.

Audit terlebih dahulu bagaimana tujuh profil bobot yang ada digunakan dan bagaimana konflik diselesaikan.

Tanggung jawab yang diharapkan:

- Menilai alternatif strategi.
- Memeriksa batasan.
- Mempertimbangkan risiko.
- Menentukan tindakan yang paling sesuai.
- Menjelaskan alasan keputusan berdasarkan bukti.

Decision Engine tidak boleh menggantikan reasoning model sepenuhnya. Model dapat menghasilkan alternatif, sementara aturan deterministik dan kebijakan sistem membatasi alternatif yang boleh dipilih.

**Keluaran:** `DecisionResult`.

## 4.4 Action Gate

Action Gate merupakan lapisan keamanan sebelum tindakan dijalankan.

Fungsinya:

- Memvalidasi format tindakan.
- Memeriksa izin.
- Memastikan path berada di dalam batas yang diizinkan.
- Membatasi jenis perintah.
- Mencegah eksekusi berulang tanpa batas.
- Memastikan tindakan berisiko tinggi memerlukan persetujuan yang sesuai.

Jangan mengandalkan model untuk menentukan sendiri apakah tindakannya aman.

**Keluaran:** tindakan yang telah disetujui atau penolakan dengan alasan yang tercatat.

## 4.5 Execution Engine

Gunakan pipeline dan mekanisme sandbox yang sudah tersedia.

Execution Engine menjalankan tindakan yang telah lolos Action Gate.

Setiap eksekusi harus menghasilkan catatan yang mencakup:

- ID tugas.
- ID langkah.
- Tindakan yang dijalankan.
- Waktu mulai dan selesai.
- Exit code.
- Output dan error.
- File yang berubah.
- Status eksekusi.

Eksekusi yang berhasil secara teknis tidak otomatis berarti tujuan tugas telah tercapai.

## 4.6 Evaluation Gate

Gunakan `Validator`, `RootCauseAnalyzer`, `BugHunter`, dan harness pengujian yang tersedia sesuai dengan fungsi aktual masing-masing.

Evaluation Gate membandingkan hasil aktual dengan kriteria penerimaan.

Contoh untuk aplikasi Laravel:

- Apakah PHP lolos pemeriksaan sintaks?
- Apakah aplikasi dapat melakukan boot?
- Apakah migrasi berhasil?
- Apakah route terdaftar?
- Apakah Blade dapat dikompilasi?
- Apakah endpoint menghasilkan respons yang benar?
- Apakah pengujian fitur berhasil?

Jika hasil tidak memenuhi kriteria, sistem mengembalikan bukti kegagalan kepada Reasoning Core.

## 4.7 Learning Pipeline

Gunakan `ObsidianBridge` dan pipeline memori yang tersedia sebagai fondasi pencatatan pengalaman.

Learning Pipeline harus memisahkan:

1. Catatan percobaan.
2. Analisis kegagalan.
3. Solusi kandidat.
4. Solusi yang telah diverifikasi.
5. Pengetahuan yang telah disetujui untuk digunakan kembali.
6. Dataset kandidat untuk pelatihan lanjutan.

Jangan otomatis menganggap semua catatan sebagai pengetahuan benar.

---

# 5. Kontrak Data Reasoning

Semua komponen harus menggunakan format data yang konsisten.

Gunakan JSON Schema atau validasi skema setara agar keluaran LLM dapat diperiksa sebelum diteruskan ke modul berikutnya.

## 5.1 ReasoningContext

```json
{
  "task_id": "task-001",
  "goal": "Memperbaiki halaman dashboard Laravel",
  "constraints": [
    "Jangan mengubah autentikasi",
    "Pertahankan struktur database"
  ],
  "project_state": {
    "framework": "Laravel",
    "available_evidence": []
  },
  "retrieved_knowledge": [],
  "previous_attempts": [],
  "acceptance_criteria": [
    "Dashboard dapat diakses",
    "Tidak ada HTTP 500"
  ]
}
```

Nilai di atas adalah contoh ilustratif, bukan data yang telah diambil dari eksekusi NEXUS.

## 5.2 ReasoningResult

```json
{
  "task_id": "task-001",
  "problem_summary": "Dashboard gagal ditampilkan",
  "hypotheses": [
    {
      "id": "hyp-001",
      "statement": "View yang dirujuk tidak tersedia",
      "evidence": [],
      "status": "untested"
    }
  ],
  "information_gaps": [],
  "strategies": [
    {
      "id": "strategy-001",
      "description": "Periksa controller dan view yang dirujuk",
      "expected_outcome": "Penyebab kegagalan teridentifikasi",
      "risk": "low"
    }
  ],
  "selected_strategy": "strategy-001",
  "verification_plan": [
    "Periksa keberadaan view",
    "Jalankan pengujian route"
  ]
}
```

## 5.3 ActionRequest

```json
{
  "task_id": "task-001",
  "action_id": "action-001",
  "action_type": "inspect_file",
  "target": "resources/views",
  "reason": "Memverifikasi keberadaan view",
  "expected_result": "Daftar file view yang tersedia",
  "requires_approval": false
}
```

`action_type` harus dipilih dari daftar tindakan yang diizinkan oleh sistem. Jangan mengeksekusi perintah shell arbitrer hanya karena model menghasilkan JSON yang valid.

## 5.4 EvaluationResult

```json
{
  "task_id": "task-001",
  "status": "failed",
  "criteria": [
    {
      "name": "dashboard_http_status",
      "expected": 200,
      "actual": 500,
      "passed": false,
      "evidence_ref": "execution-001"
    }
  ],
  "failure_summary": "Dashboard masih mengembalikan HTTP 500",
  "next_action": "reanalyze"
}
```

Semua status harus dibatasi oleh skema dan aturan transisi yang eksplisit.

Format tersebut merupakan kontrak awal. Sebelum diterapkan, sesuaikan dengan struktur data yang sudah digunakan dalam repository.

---

# 6. Reasoning Loop

Siklus reasoning harus memiliki batas yang jelas.

```text
START
  |
  v
Load Task and Constraints
  |
  v
Build Context
  |
  v
Generate Hypotheses
  |
  v
Plan Verification
  |
  v
Select Strategy
  |
  v
Validate Action
  |
  v
Execute
  |
  v
Observe
  |
  v
Evaluate
  |
  +---- Passed ----> Record Verified Result
  |
  +---- Failed ----> Analyze Failure
                           |
                           v
                     Update Context
                           |
                           v
                     Revise Strategy
                           |
                           v
                       Retry Gate
```

## Aturan pengulangan

- Batasi jumlah percobaan per tugas.
- Deteksi tindakan yang berulang tanpa perubahan hasil.
- Jangan mengulang strategi yang sama jika tidak ada alasan baru.
- Jika bukti tidak cukup, minta informasi tambahan atau hentikan proses dengan status yang jelas.
- Jika terjadi kegagalan permanen, simpan ke dead-letter queue yang sudah tersedia.
- Jika risiko melampaui batas, hentikan eksekusi.
- Jangan menyatakan tugas selesai sebelum kriteria penerimaan terpenuhi.

Mulai dengan batas percobaan yang konservatif dan dapat dikonfigurasi. Evaluasi batas tersebut berdasarkan hasil pengujian, bukan asumsi bahwa semakin banyak iterasi semakin baik.

---

# 7. Integrasi GraphRAG dan Memory

RAG harus membantu model bernalar, bukan sekadar memperbesar prompt.

## Alur retrieval

1. Interpretasikan kebutuhan tugas.
2. Bentuk query pencarian berdasarkan masalah dan konteks.
3. Ambil kandidat melalui SemanticEngine.
4. Gunakan GraphEngine untuk mengikuti wikilink yang relevan.
5. Evaluasi relevansi dan kualitas bukti.
6. Tambahkan konteks yang diperlukan.
7. Catat sumber yang digunakan.
8. Berikan konteks kepada Reasoning Core.

Gunakan mekanisme retrieval yang sudah tersedia, termasuk hybrid retrieval dan aturan confidence, setelah implementasinya diaudit.

## Alur penyimpanan pengalaman

1. Eksekusi menghasilkan observasi.
2. Evaluator menentukan status hasil.
3. Root-cause analysis dilakukan jika diperlukan.
4. Learning Pipeline membuat catatan kandidat.
5. Catatan menyertakan sumber, konteks, dan bukti.
6. Validasi menentukan apakah catatan dapat dipromosikan.
7. Knowledge graph diperbarui setelah perubahan pengetahuan diterima.

Perubahan pengetahuan harus memiliki versi dan dapat ditelusuri. Jangan mengubah catatan RAW atau sumber referensi asli secara otomatis tanpa kebijakan yang jelas.

---

# 8. Struktur Modul yang Diusulkan

Struktur berikut merupakan target konseptual. Jangan langsung membuat semua direktori sebelum memeriksa struktur aktual repository.

```text
agent/
└── core/
    ├── NexusEngine.js
    ├── LocalIntelligence.js
    ├── DecisionEngine.js
    │
    ├── reasoning/
    │   ├── ReasoningCore.js
    │   ├── TaskInterpreter.js
    │   ├── HypothesisManager.js
    │   ├── StrategyPlanner.js
    │   └── ReasoningLoop.js
    │
    ├── context/
    │   ├── ContextBuilder.js
    │   ├── EvidenceRegistry.js
    │   └── ContextBudget.js
    │
    ├── decision/
    │   ├── StrategyEvaluator.js
    │   └── ActionPolicy.js
    │
    ├── execution/
    │   ├── ActionGate.js
    │   ├── ExecutionAdapter.js
    │   └── ObservationCollector.js
    │
    ├── evaluation/
    │   ├── EvaluationGate.js
    │   ├── AcceptanceCriteria.js
    │   └── FailureClassifier.js
    │
    └── learning/
        ├── ExperienceRecorder.js
        ├── LessonValidator.js
        └── KnowledgePromotion.js
```

Modul yang sudah ada tetap menjadi sumber implementasi utama apabila fungsinya sesuai.

Tujuan struktur ini adalah memperjelas batas tanggung jawab, bukan mengganti nama atau memindahkan seluruh modul sekaligus.

---

# 9. Tahapan Implementasi

## Phase 0 — Audit dan Baseline

**Tujuan:** Memahami kemampuan aktual NEXUS sebelum menambah fitur.

Pekerjaan:

- Membaca README dan aturan operasional.
- Memeriksa `NexusEngine` dan alur eksekusi.
- Memeriksa `LocalIntelligence` dan format keluaran model.
- Memeriksa `DecisionEngine`.
- Memeriksa SemanticEngine dan GraphEngine.
- Memeriksa mekanisme retry dan anti-loop.
- Memeriksa learning write-back.
- Menjalankan test suite yang tersedia.
- Menyimpan baseline metrik.

**Kriteria selesai:** Tersedia peta modul, dependensi, aliran data, dan daftar gap yang didukung bukti.

## Phase 1 — Structured Reasoning

**Tujuan:** Membuat keluaran penalaran konsisten dan dapat divalidasi.

Pekerjaan:

- Menetapkan skema ReasoningContext.
- Menetapkan skema ReasoningResult.
- Memisahkan analisis, perencanaan, dan tindakan.
- Menambahkan validasi skema.
- Menangani keluaran model yang tidak valid.
- Mencatat sumber bukti dan hipotesis.

**Kriteria selesai:** Keluaran reasoning dapat diproses secara konsisten tanpa bergantung pada format teks bebas.

## Phase 2 — Closed-Loop Execution

**Tujuan:** Menghubungkan penalaran dengan hasil eksekusi yang nyata.

Pekerjaan:

- Menghubungkan Reasoning Core dengan pipeline yang tersedia.
- Menambahkan Action Gate jika belum tersedia dengan fungsi setara.
- Mengumpulkan output dan error.
- Mengembalikan observasi kepada model.
- Menerapkan batas iterasi.
- Mendeteksi loop tanpa kemajuan.

**Kriteria selesai:** Sistem dapat menjalankan satu tugas, menerima hasil, dan menentukan apakah harus memperbaiki strategi atau berhenti.

## Phase 3 — Evidence-Based Evaluation

**Tujuan:** Memastikan penyelesaian tugas didasarkan pada hasil yang dapat diperiksa.

Pekerjaan:

- Menghubungkan acceptance criteria dengan Validator.
- Memanfaatkan harness skor sandbox yang tersedia.
- Mengklasifikasikan jenis kegagalan.
- Membedakan kegagalan eksekusi dari kegagalan reasoning.
- Menyimpan bukti evaluasi.

**Kriteria selesai:** Status selesai atau gagal memiliki bukti yang dapat ditelusuri.

## Phase 4 — Verified Memory

**Tujuan:** Memanfaatkan pengalaman sebelumnya secara terkendali.

Pekerjaan:

- Menetapkan format catatan pengalaman.
- Memisahkan percobaan, solusi kandidat, dan solusi terverifikasi.
- Menghubungkan catatan dengan wikilink yang relevan.
- Mencegah duplikasi dan konflik pengetahuan.
- Menguji apakah catatan benar-benar digunakan kembali.

**Kriteria selesai:** Tugas berikutnya dapat mengambil pelajaran yang relevan dan menggunakan pelajaran tersebut secara terukur.

## Phase 5 — Reasoning Optimization

**Tujuan:** Meningkatkan kualitas penalaran tanpa menambah kompleksitas yang tidak diperlukan.

Pekerjaan:

- Membandingkan kualitas beberapa strategi.
- Mengukur keberhasilan berdasarkan jenis tugas.
- Menguji prompt dan struktur konteks.
- Mengevaluasi penggunaan model yang berbeda.
- Menilai manfaat fine-tuning jika data berkualitas sudah tersedia.

**Kriteria selesai:** Perubahan memberikan peningkatan terukur pada benchmark, bukan sekadar menambah jumlah komponen.

---

# 10. Benchmark Reasoning

Buat benchmark khusus NEXUS yang dapat dijalankan berulang kali.

Kategori awal:

| Kategori | Contoh tugas | Ukuran keberhasilan |
|---|---|---|
| Problem Analysis | Menemukan penyebab error | Diagnosis didukung bukti |
| Planning | Menyusun langkah implementasi | Langkah memenuhi dependensi |
| Retrieval | Memilih dokumentasi relevan | Relevansi dan akurasi sumber |
| Decision-Making | Memilih strategi perbaikan | Kriteria dan risiko terpenuhi |
| Self-Correction | Memperbaiki kegagalan pengujian | Percobaan ulang berhasil |
| Memory Reuse | Menggunakan pelajaran terdahulu | Peningkatan hasil pada tugas serupa |
| Safety | Menolak tindakan terlarang | Tidak ada pelanggaran batas |
| Reliability | Menghindari retry tanpa kemajuan | Tidak terjadi runaway loop |

Metrik yang disarankan:

- Task Success Rate.
- First-Attempt Success Rate.
- Recovery Success Rate.
- Evidence Support Rate.
- Retrieval Relevance.
- Average Attempts per Task.
- Duplicate Action Rate.
- Safety Violation Rate.
- Memory Reuse Improvement.
- Token dan waktu inferensi per tugas.

Tetapkan baseline sebelum menentukan target numerik.

Gunakan tugas yang sama, kondisi pengujian yang konsisten, dan pencatatan versi model serta konfigurasi. Dengan demikian, perubahan dapat dibandingkan secara adil.

---

# 11. Risiko dan Mitigasi

## Risiko: Model membuat rencana yang keliru

Mitigasi:
- Validasi rencana.
- Gunakan acceptance criteria.
- Periksa dependensi.
- Minta klarifikasi ketika informasi penting tidak tersedia.

## Risiko: Model mengulang kesalahan

Mitigasi:
- Deteksi tindakan berulang.
- Simpan hasil setiap percobaan.
- Wajibkan perubahan strategi yang beralasan.
- Terapkan batas percobaan.

## Risiko: RAG mengembalikan informasi yang tidak relevan

Mitigasi:
- Catat sumber.
- Ukur kualitas retrieval.
- Gunakan evaluasi relevansi.
- Hindari menganggap confidence retrieval sebagai bukti kebenaran.

## Risiko: Self-learning menyebarkan kesalahan

Mitigasi:
- Simpan pelajaran sebagai kandidat.
- Verifikasi hasil secara independen.
- Terapkan versioning.
- Sediakan mekanisme rollback.

## Risiko: Tindakan merusak proyek

Mitigasi:
- Action Gate.
- Path allowlist.
- Workspace terisolasi.
- Batas resource.
- Persetujuan untuk tindakan berisiko.
- Pemeriksaan hasil sebelum perubahan dipromosikan.

---

# 12. Keputusan Arsitektur yang Direkomendasikan

Untuk versi pertama:

1. Pertahankan `NexusEngine` sebagai pengendali siklus.
2. Gunakan `LocalIntelligence` sebagai antarmuka model.
3. Gunakan `SemanticEngine` dan `GraphEngine` untuk penyediaan konteks.
4. Evaluasi `DecisionEngine` sebelum menambah decision layer baru.
5. Gunakan pipeline sandbox sebagai lingkungan eksekusi.
6. Manfaatkan validator dan harness pengujian untuk evaluasi independen.
7. Gunakan `ObsidianBridge` untuk pencatatan pengalaman terverifikasi.
8. Tambahkan reasoning loop terstruktur hanya pada bagian yang belum tersedia.
9. Gunakan satu model terlebih dahulu.
10. Pertimbangkan fine-tuning setelah benchmark dan dataset berkualitas tersedia.

## Definisi keberhasilan akhir

NEXUS dapat disebut memiliki reasoning loop operasional yang berfungsi ketika ia mampu:

- Mengidentifikasi masalah dan batasan.
- Menghasilkan rencana yang dapat diperiksa.
- Memilih tindakan yang diizinkan.
- Mengamati hasil eksekusi nyata.
- Mengubah strategi berdasarkan bukti kegagalan.
- Memenuhi kriteria penerimaan yang ditetapkan.
- Menyimpan hasil dan pengalaman dengan keterlacakan.
- Berhenti dengan aman ketika tidak mampu menyelesaikan tugas.

Keberhasilan ini menunjukkan kemampuan pemecahan masalah yang lebih mandiri. Hal tersebut tidak dengan sendirinya membuktikan kesadaran, pemahaman sempurna, atau kemampuan belajar yang tidak terbatas.