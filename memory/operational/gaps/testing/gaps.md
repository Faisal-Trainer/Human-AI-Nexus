# Testing/E2E Gap Ledger

_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._

Checktype kualitas uji & perilaku (no-test-harness, orphan-tests, empty-tests, controller-untested, hollow-test, no-ci, stale-test, test-failure) yang masih terbuka, digrup lintas project.

| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |
| --- | --- | --- | --- | --- | --- | --- |
| Controller tanpa test | `controller-untested` | WARNING | app/Http/Controllers/Controller.php | 14 | 11 | 2026-12-02 |
| Tanpa gerbang CI | `no-ci` | INFO | .github/workflows | 1 | 11 | 2026-12-02 |
| Test menunjuk route hilang | `stale-test` | WARNING | tests/Feature/Auth/AuthenticationTest.php | 3 | 2 | 2026-10-27 |
