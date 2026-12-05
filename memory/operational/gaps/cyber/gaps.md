# Cyber Security Gap Ledger

_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._

Checktype keamanan (env-exposed, app-debug-true, hardcoded-secret, private-key-file, weak-password-hash, dangerous-exec) yang masih terbuka, digrup lintas project.

| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |
| --- | --- | --- | --- | --- | --- | --- |
| APP_DEBUG=true | `app-debug-true` | WARNING | .env | 1 | 11 | 2026-12-02 |
