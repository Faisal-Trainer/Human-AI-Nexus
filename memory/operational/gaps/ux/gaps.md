# UX/UI Gap Ledger

_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._

Checktype UX/a11y (hardcoded-color, empty-link, img-missing-alt, no-viewport, html-missing-lang, input-missing-label, generic-link-text) yang masih terbuka, digrup lintas project.

| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |
| --- | --- | --- | --- | --- | --- | --- |
| Warna hardcoded di view | `hardcoded-color` | INFO | resources/views/welcome.blade.php | 1 | 7 | 2026-12-02 |
| Link placeholder href="#" | `empty-link` | WARNING | resources/views/layouts/app.blade.php | 2 | 2 | 2026-10-27 |
| <img> tanpa atribut alt | `img-missing-alt` | WARNING | resources/views/livewire/password-table.blade.php | 1 | 1 | 2026-10-27 |
| Kontrol form tanpa label | `input-missing-label` | WARNING | resources/views/livewire/post-form.blade.php | 1 | 1 | 2026-10-27 |
