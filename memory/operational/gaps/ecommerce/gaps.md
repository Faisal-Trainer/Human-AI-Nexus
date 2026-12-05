# E-Commerce Domain Audit Ledger

_Ditulis ulang tiap audit. Sumber mesin = `ledger.jsonl`; berkas ini hanya bacaan (jangan diedit manual — centang akan hilang). Checktype yang tak lagi muncul terhapus sendiri & diarsip ke `resolved.jsonl`._

Audit kesiapan fitur & keamanan e-commerce (transaksi checkout, stock lock, webhook signature, PCI, IDOR, snapshot order, rate limit, SEO JSON-LD, legal, verified review).

| Gejala | Jenis | Berat | Sample file | Files | Project | Terakhir |
| --- | --- | --- | --- | --- | --- | --- |
| Belum ada middleware Security Headers (HSTS, CSP, X-Frame-Options) | `undefined` | WARNING | app/Http/Middleware | 1 | 1 | 2026-12-02 |
| Form registrasi/checkout belum mencatat persetujuan Syarat & Privasi (UU PDP) | `undefined` | WARNING | resources/views/auth/register.blade.php | 1 | 1 | 2026-12-02 |
| Halaman legal e-commerce (Syarat & Ketentuan, Privasi, Kebijakan Retur) belum lengkap | `undefined` | WARNING | routes/web.php | 1 | 1 | 2026-12-02 |
| Migrasi tabel orders/products tanpa ->index() atau ->unique() pada kolom lookup | `undefined` | WARNING | database/migrations/2026_11_25_1795600176_create_products_table.php | 2 | 1 | 2026-12-02 |
| Pembuatan pesanan (Order::create) tanpa DB::transaction | `undefined` | CRITICAL | app/Livewire/OrderForm.php | 2 | 1 | 2026-12-02 |
| Pembuatan ulasan (Review::create) tanpa validasi pembeli terverifikasi | `undefined` | WARNING | app/Livewire/ReviewForm.php | 2 | 1 | 2026-12-02 |
| Potensi IDOR pada Order/Address::find(OrFail) tanpa filter user_id atau Policy | `undefined` | INFO | app/Livewire/OrderList.php | 1 | 1 | 2026-12-02 |
| Sitemap XML atau public/robots.txt belum lengkap | `undefined` | WARNING | routes/web.php | 1 | 1 | 2026-12-02 |
| Tabel order_items tidak menyimpan snapshot harga atau nama produk | `undefined` | INFO | database/migrations/2026_11_25_1795600211_create_order_items_table.php | 1 | 1 | 2026-12-02 |
