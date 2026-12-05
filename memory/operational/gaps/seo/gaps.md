# SEO Gap Ledger

_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._

Checktype SEO (missing-title, multiple-h1, bad-noindex, broken-internal-link, seo-head-incomplete, meta-length, missing-sitemap) yang masih terbuka, digrup lintas project.

| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |
| --- | --- | --- | --- | --- | --- | --- |
| Tag SEO head belum lengkap | `seo-head-incomplete` | INFO | resources/views/welcome.blade.php | 3 | 11 | 2026-12-02 |
| Tanpa sitemap.xml | `missing-sitemap` | INFO | robots.txt ada, sitemap.xml tidak | 0 | 11 | 2026-12-02 |
