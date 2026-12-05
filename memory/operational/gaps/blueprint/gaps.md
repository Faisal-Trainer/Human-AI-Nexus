# Blueprint Gap Ledger

_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._

Checktype deterministik (bp-missing-schema, bp-placeholder-leak, bp-prompt-leak, bp-empty-description, bp-thin-models, bp-shallow-columns, bp-unreadable) pada cache `memory/operational/blueprints/` yang masih terbuka, digrup lintas project. Scanner ini HANYA melapor; perbaikan lewat gerbang tulis (regen) atau `scripts/repair-blueprint-cache.js`.

| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |
| --- | --- | --- | --- | --- | --- | --- |
| bp-shallow-columns | `bp-shallow-columns` | INFO | Task | 3 | 8 | 2026-12-02 |
