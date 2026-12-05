const fs = require("fs-extra");
const path = require("path");
const fg = require("fast-glob");
const ledger = require("../lib/ledgerBucket");

/**
 * E-Commerce Domain Auditor Scanner — v1.0 (deterministik, nol-LLM, terukur).
 *
 * Memeriksa kesiapan domain e-commerce pada project Laravel + Tailwind:
 *   1. missing-db-transaction-checkout : Order::create di checkout tanpa DB::transaction/beginTransaction
 *   2. missing-stock-lock              : ->decrement('stock') tanpa ->lockForUpdate()
 *   3. missing-webhook-signature       : Payment webhook/callback tanpa verifikasi signature
 *   4. pci-raw-card-storage            : Penyimpanan field kartu mentah (card_number/cvv/cvc)
 *   5. order-idor-risk                 : Order/Address::find(OrFail) di non-Admin tanpa user_id scoping / Policy
 *   6. missing-order-price-snapshot    : order_items tanpa kolom snapshot harga/nama produk
 *   7. missing-rate-limit              : Route sensitif (login/checkout/voucher/otp) tanpa throttle
 *   8. missing-security-headers        : Tidak ada middleware header keamanan (HSTS/CSP/X-Frame-Options)
 *   9. missing-product-jsonld          : Halaman detail produk tanpa JSON-LD Schema.org Product
 *  10. missing-sitemap-robots          : Tidak ada public/robots.txt atau generator sitemap
 *  11. missing-legal-pages             : Tidak ada halaman/route legal (syarat, privasi, retur/refund)
 *  12. missing-verified-buyer-review   : Review::create tanpa validasi pembelian selesai
 *  13. missing-admin-role-middleware   : Route::prefix('admin') tanpa middleware auth/role
 *  14. missing-voucher-lock            : Mutasi kuota Voucher/Coupon tanpa lockForUpdate()
 *  15. missing-upload-size-limit       : Validasi upload gambar tanpa batas ukuran max:
 *  16. missing-queue-notification      : Pengiriman email transaksional memakai ->send() sinkron alih-alih ->queue()
 *  17. missing-pdp-consent             : Form registrasi/checkout tanpa checkbox persetujuan UU PDP
 *  18. missing-order-cancel-stock-restore : Pembatalan/refund pesanan tanpa pengembalian stok increment('stock')
 *  19. missing-webhook-idempotency     : Webhook pembayaran tanpa cek status paid/completed (risiko proses ganda)
 *  20. missing-flash-sale-lock         : Mutasi stok/sold_count FlashSale tanpa lockForUpdate()
 *  21. missing-cart-qty-floor          : Method updateQty/updateQuantity tanpa batas minimum >= 1
 *  22. missing-payment-audit-log       : Handler payment gateway tanpa PaymentLog/Log/activity audit trail
 *  23. missing-shipping-weight-floor   : Kalkulasi ongkir tanpa batas berat minimal >= 1 gram
 *  24. missing-catalog-eager-load      : Query katalog Product:: dengan paginate()/get() tanpa with() (risiko N+1)
 *  25. missing-loyalty-balance-check   : Pengurangan poin loyalitas tanpa cek saldo mencukupi
 *  26. negative-total-discount-risk    : Pengurangan diskon pada total checkout tanpa batas bawah max(0, ...)
 *  27. missing-invoice-auth            : Download/tampilan invoice PDF tanpa cek kepemilikan user_id / authorize()
 *  28. missing-multivendor-tenant-scope : Mutasi produk/pesanan di controller Vendor/Seller tanpa scoping vendor_id
 *  29. missing-queue-retry-backoff     : Job ShouldQueue e-commerce tanpa $tries/$backoff
 *  30. missing-db-indexes-ecommerce    : Migrasi orders/products tanpa index/unique pada kolom pencarian utama
 *
 * Kontrak: scan(targetPath, options?) -> findings[].
 */

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const ECOM_DIR_REL = path.join("memory", "operational", "gaps", "ecommerce");

const IGNORES = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/.git/**",
  "**/storage/**",
  "**/bootstrap/cache/**",
];

async function readFiles(targetPath, normalizedTarget, pattern) {
  const files = fg.sync(pattern, { cwd: normalizedTarget, ignore: IGNORES });
  const out = [];
  for (const file of files) {
    try {
      const content = await fs.readFile(path.join(targetPath, file), "utf8");
      out.push({ file, content });
    } catch (_) {
      /* skip unreadable */
    }
  }
  return out;
}

async function scan(targetPath, options = {}) {
  const root = options.root || REPO_ROOT;
  const project = path.basename(targetPath);
  const at = options.at || new Date().toISOString();
  const normalizedTarget = targetPath.replace(/\\/g, "/");

  const phpFiles = await readFiles(targetPath, normalizedTarget, "{app,routes,database}/**/*.php");
  const bladeFiles = await readFiles(targetPath, normalizedTarget, "resources/views/**/*.blade.php");

  // Deteksi apakah project ini merupakan aplikasi e-commerce
  const isEcommerce = phpFiles.some((f) =>
    /\b(?:Product|Order|Cart|Checkout|Payment|Voucher|Shipment)\b/.test(f.content)
  );

  if (!isEcommerce) {
    return [
      {
        severity: "INFO",
        message: `Project ${project} bukan aplikasi e-commerce (tidak ditemukan entitas Product/Order/Cart/Checkout).`,
        file: project,
      },
    ];
  }

  const gaps = [];
  const pushGap = (checktype, severity, label, files, reason, suggestion) => {
    if (!files.length) return;
    gaps.push({ checktype, severity, label, files, reason, suggestion });
  };

  // 1. Checkout DB::transaction
  const noTxFiles = phpFiles
    .filter(
      (f) =>
        /(?:app\/Http\/Controllers|app\/Livewire|app\/Services)/i.test(f.file) &&
        /\bOrder::create\b/.test(f.content) &&
        !/\bDB::(?:transaction|beginTransaction)\b/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-db-transaction-checkout",
    "CRITICAL",
    "Pembuatan pesanan (Order::create) tanpa DB::transaction",
    noTxFiles,
    "Kegagalan di tengah proses checkout (item/stok/pembayaran) dapat meninggalkan data pesanan korup atau stok tidak konsisten.",
    "Bungkus seluruh alur pembuatan pesanan dan pengurangan stok di dalam DB::transaction(function () { ... })."
  );

  // 2. Stock lockForUpdate
  const noLockFiles = phpFiles
    .filter(
      (f) =>
        /->decrement\s*\(\s*['"]stock['"]/.test(f.content) &&
        !/lockForUpdate\s*\(\s*\)/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-stock-lock",
    "CRITICAL",
    "Pengurangan stok tanpa lockForUpdate() (risiko race condition / overselling)",
    noLockFiles,
    "Dua pembeli yang checkout bersamaan dapat membaca stok yang sama dan menyebabkan stok minus.",
    "Gunakan ->lockForUpdate()->first() di dalam DB::transaction sebelum decrement('stock')."
  );

  // 3. Payment Webhook Signature
  const noWebhookSigFiles = phpFiles
    .filter(
      (f) =>
        /(?:handleWebhook|webhook|callback|notification)/i.test(f.content) &&
        /\b(?:midtrans|xendit|tripay|doku|payment|signature_key|x-callback-token)\b/i.test(f.content) &&
        !/(?:hash_equals|hash_hmac|sha512|x-callback-token|verifySignature|NEXUS-GUARD:WEBHOOK-SIG)/i.test(
          f.content
        )
    )
    .map((f) => f.file);
  pushGap(
    "missing-webhook-signature",
    "CRITICAL",
    "Webhook/callback pembayaran tanpa verifikasi signature",
    noWebhookSigFiles,
    "Penyerang dapat mengirim payload palsu untuk menandai pesanan sebagai lunas tanpa membayar.",
    "Verifikasi signature gateway (SHA-512 Midtrans, X-Callback-Token Xendit, atau HMAC) sebelum memproses status pesanan."
  );

  // 4. PCI: Raw card storage
  const rawCardFiles = phpFiles
    .filter((f) =>
      /['"](?:card_number|cvv|cvc|card_cvv|card_cvc|pan_number|card_pin)['"]/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "pci-raw-card-storage",
    "CRITICAL",
    "Terdeteksi referensi field kartu kredit mentah (card_number/cvv/cvc)",
    rawCardFiles,
    "Menyimpan nomor kartu atau CVV sendiri melanggar PCI-DSS dan berisiko kebocoran data sensitif.",
    "Hapus kolom/field kartu mentah dan gunakan tokenisasi/Snap/redirect dari payment gateway."
  );

  // 5. Order / Address IDOR
  const idorFiles = phpFiles
    .filter(
      (f) =>
        !/namespace\s+App\\(?:Http\\Controllers\\Admin|Livewire\\Admin)\b/i.test(f.content) &&
        /\b(?:Order|Address)::(?:findOrFail|find)\s*\(/.test(f.content) &&
        !/where\s*\(\s*['"]user_id['"]/.test(f.content) &&
        !/\$this->authorize\s*\(/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "order-idor-risk",
    "HIGH",
    "Potensi IDOR pada Order/Address::find(OrFail) tanpa filter user_id atau Policy",
    idorFiles,
    "Pembeli dapat mengakses detail pesanan atau alamat milik pengguna lain dengan mengganti ID di URL.",
    "Scope query dengan where('user_id', auth()->id()) atau terapkan $this->authorize('view', $order)."
  );

  // 6. Order price/name snapshot
  const orderItemMigrations = phpFiles.filter(
    (f) => /database\/migrations/i.test(f.file) && /create\s*\(\s*['"]order_items['"]/.test(f.content)
  );
  const badSnapshotFiles = orderItemMigrations
    .filter(
      (f) =>
        !/['"](?:price|unit_price|harga)['"]/.test(f.content) ||
        !/['"](?:product_name|name|title)['"]/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-order-price-snapshot",
    "HIGH",
    "Tabel order_items tidak menyimpan snapshot harga atau nama produk",
    badSnapshotFiles,
    "Jika admin mengubah harga atau menghapus produk, riwayat invoice pesanan lama akan ikut berubah.",
    "Simpan kolom snapshot (mis. product_name, price/unit_price) pada tabel order_items saat checkout."
  );

  // 7. Rate limiting on sensitive routes
  const routeFiles = phpFiles.filter((f) => /^routes\//i.test(f.file));
  const hasSensitiveRoutes = routeFiles.some((f) =>
    /(?:checkout|voucher|coupon|otp|login|webhook)/i.test(f.content)
  );
  const hasThrottle = routeFiles.some((f) => /throttle:/i.test(f.content));
  if (hasSensitiveRoutes && !hasThrottle) {
    pushGap(
      "missing-rate-limit",
      "WARNING",
      "Route sensitif (checkout/voucher/login/OTP) belum memakai middleware throttle",
      routeFiles.map((f) => f.file),
      "Tanpa rate limiting, endpoint kupon, login, OTP, dan checkout rentan terhadap brute-force atau spam.",
      "Tambahkan middleware throttle (mis. ->middleware('throttle:10,1')) pada route autentikasi, kupon, dan checkout."
    );
  }

  // 8. Security headers middleware
  const middlewareFiles = phpFiles.filter((f) => /app\/Http\/Middleware/i.test(f.file));
  const hasSecHeaders = middlewareFiles.some((f) =>
    /(?:X-Frame-Options|Strict-Transport-Security|Content-Security-Policy)/i.test(f.content)
  );
  if (!hasSecHeaders) {
    pushGap(
      "missing-security-headers",
      "WARNING",
      "Belum ada middleware Security Headers (HSTS, CSP, X-Frame-Options)",
      ["app/Http/Middleware"],
      "Header keamanan HTTP melindungi toko dari clickjacking, MIME sniffing, dan downgrade HTTPS.",
      "Tambahkan middleware yang menyuntikkan X-Frame-Options, X-Content-Type-Options, HSTS, dan CSP."
    );
  }

  // 9. Product JSON-LD structured data
  const missingJsonLdFiles = bladeFiles
    .filter(
      (f) =>
        /\$product->(?:price|selling_price|harga)/i.test(f.content) &&
        /\$product->name\b/i.test(f.content) &&
        !/application\/ld\+json[\s\S]*?"@type"\s*:\s*"Product"/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-product-jsonld",
    "WARNING",
    "Halaman detail produk belum memiliki structured data JSON-LD Product/Offer",
    missingJsonLdFiles,
    "Tanpa Schema.org Product/Offer, Google tidak dapat menampilkan rich snippet harga, stok, dan rating di hasil pencarian.",
    "Tambahkan <script type=\"application/ld+json\"> dengan @type Product dan Offer pada view detail produk."
  );

  // 10. Sitemap & robots.txt
  const hasRobots = await fs.pathExists(path.join(targetPath, "public", "robots.txt"));
  const hasSitemapRoute = routeFiles.some((f) => /sitemap\.xml/i.test(f.content));
  if (!hasRobots || !hasSitemapRoute) {
    pushGap(
      "missing-sitemap-robots",
      "WARNING",
      "Sitemap XML atau public/robots.txt belum lengkap",
      [!hasRobots ? "public/robots.txt" : "routes/web.php"],
      "Search engine membutuhkan robots.txt dan sitemap.xml untuk mengindeks katalog produk secara efisien.",
      "Sediakan public/robots.txt dan route /sitemap.xml dinamis untuk produk serta kategori aktif."
    );
  }

  // 11. Legal pages (terms, privacy, return/refund)
  const allWebAndViews = [...routeFiles, ...bladeFiles];
  const hasTerms = allWebAndViews.some((f) => /(?:terms|syarat|ketentuan)/i.test(f.content));
  const hasPrivacy = allWebAndViews.some((f) => /(?:privacy|privasi)/i.test(f.content));
  const hasReturn = allWebAndViews.some((f) => /(?:return|retur|refund|pengembalian)/i.test(f.content));
  if (!hasTerms || !hasPrivacy || !hasReturn) {
    pushGap(
      "missing-legal-pages",
      "WARNING",
      "Halaman legal e-commerce (Syarat & Ketentuan, Privasi, Kebijakan Retur) belum lengkap",
      ["routes/web.php"],
      "Kepatuhan UU PDP dan kepercayaan pembeli mewajibkan adanya halaman syarat & ketentuan, kebijakan privasi, dan kebijakan retur.",
      "Tambahkan route & halaman statis untuk Syarat & Ketentuan, Kebijakan Privasi, dan Kebijakan Pengembalian."
    );
  }

  // 12. Verified buyer review check
  const unverifiedReviewFiles = phpFiles
    .filter(
      (f) =>
        /\bReview::create\b/.test(f.content) &&
        !/(?:orders|order_items|completed|delivered|selesai)/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-verified-buyer-review",
    "WARNING",
    "Pembuatan ulasan (Review::create) tanpa validasi pembeli terverifikasi",
    unverifiedReviewFiles,
    "Pengguna yang belum pernah membeli dan menyelesaikan pesanan bisa menulis ulasan palsu.",
    "Pastikan pengguna memiliki Order berstatus selesai untuk produk tersebut sebelum menyimpan Review."
  );

  // 13. Admin route auth/role middleware
  const unprotectedAdminRoutes = routeFiles
    .filter(
      (f) =>
        /Route::prefix\s*\(\s*['"]admin['"]\s*\)/i.test(f.content) &&
        !/Route::prefix\s*\(\s*['"]admin['"]\s*\)\s*->middleware\s*\([^)]*(?:auth|role:|can:|admin)/i.test(
          f.content
        )
    )
    .map((f) => f.file);
  pushGap(
    "missing-admin-role-middleware",
    "CRITICAL",
    "Route admin tanpa middleware auth/role/permission",
    unprotectedAdminRoutes,
    "Panel admin yang tidak diproteksi middleware autentikasi dan peran dapat diakses oleh pengguna biasa atau tamu.",
    "Tambahkan ->middleware(['auth', 'role:admin']) pada Route::prefix('admin')."
  );

  // 14. Voucher/Coupon lockForUpdate
  const noVoucherLockFiles = phpFiles
    .filter(
      (f) =>
        /(?:->increment\s*\(\s*['"]used_count['"]|->decrement\s*\(\s*['"]quota['"])/.test(f.content) &&
        !/lockForUpdate\s*\(\s*\)/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-voucher-lock",
    "HIGH",
    "Mutasi kuota Voucher/Coupon tanpa lockForUpdate() (risiko kuota jebol)",
    noVoucherLockFiles,
    "Permintaan bersamaan dapat memakai voucher melebihi batas kuota total atau batas per pengguna.",
    "Gunakan ->lockForUpdate()->first() di dalam DB::transaction sebelum mengubah used_count/quota."
  );

  // 15. Upload image size limit
  const noUploadLimitFiles = phpFiles
    .filter((f) =>
      /['"](?:image|photo|avatar|proof|evidence|banner|thumbnail)['"]\s*=>\s*['"][^'"]*\bimage\b(?![^'"]*\bmax:\d+)[^'"]*['"]/i.test(
        f.content
      )
    )
    .map((f) => f.file);
  pushGap(
    "missing-upload-size-limit",
    "WARNING",
    "Aturan validasi upload gambar tanpa batas ukuran (max:)",
    noUploadLimitFiles,
    "Upload gambar tanpa batas ukuran max:KB membuka risiko kehabisan disk dan DoS.",
    "Tambahkan aturan max:2048 (atau batas wajar) pada validasi upload gambar."
  );

  // 16. Sync Mail::send instead of queue
  const syncMailFiles = phpFiles
    .filter(
      (f) =>
        /\bMail::to\b/.test(f.content) &&
        /->send\s*\(/.test(f.content) &&
        !/->queue\s*\(/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-queue-notification",
    "WARNING",
    "Notifikasi email memakai Mail::to()->send() sinkron alih-alih queue()",
    syncMailFiles,
    "Pengiriman email sinkron memperlambat respons checkout dan berisiko timeout jika SMTP lambat.",
    "Gunakan ->queue() atau implementasikan ShouldQueue pada Mailable transaksional."
  );

  // 17. UU PDP consent checkbox in register/checkout Blade
  const noConsentViews = bladeFiles
    .filter(
      (f) =>
        /<form\b[^>]*(?:register|checkout|placeOrder|order\.store)[^>]*>/i.test(f.content) &&
        !/(?:terms|privacy|syarat|kebijakan|consent)/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-pdp-consent",
    "WARNING",
    "Form registrasi/checkout belum mencatat persetujuan Syarat & Privasi (UU PDP)",
    noConsentViews,
    "UU Pelindungan Data Pribadi mewajibkan persetujuan eksplisit pengguna sebelum memproses data pribadi.",
    "Tambahkan checkbox persetujuan Syarat & Ketentuan serta Kebijakan Privasi pada form registrasi dan checkout."
  );

  // 18. Order cancel/refund stock restore
  const noRestoreCancelFiles = phpFiles
    .filter(
      (f) =>
        /function\s+(?:cancel|refund|cancelOrder|processRefund)\b/i.test(f.content) &&
        /(?:Order|cancelled|refunded)/i.test(f.content) &&
        !/->increment\s*\(\s*['"]stock['"]/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-order-cancel-stock-restore",
    "WARNING",
    "Alur pembatalan/refund pesanan tanpa pengembalian stok (increment('stock'))",
    noRestoreCancelFiles,
    "Pesanan yang dibatalkan atau di-refund tanpa mengembalikan stok akan membuat stok terjual hilang permanen.",
    "Panggil ->increment('stock', $item->qty) di dalam DB::transaction saat pesanan dibatalkan atau diretur."
  );

  // 19. Payment webhook idempotency
  const noIdempWebhookFiles = phpFiles
    .filter(
      (f) =>
        /(?:app\/Http\/Controllers|app\/Services|app\/Livewire)/i.test(f.file) &&
        /function\s+(?:handleWebhook|webhook|callback|notification)\b/i.test(f.content) &&
        /\bOrder::/i.test(f.content) &&
        !/(?:NEXUS-GUARD:WEBHOOK-IDEMPOTENT|already_processed|in_array\s*\(\s*\$order->status)/i.test(
          f.content
        )
    )
    .map((f) => f.file);
  pushGap(
    "missing-webhook-idempotency",
    "HIGH",
    "Webhook pembayaran tanpa pengecekan idempotensi status Order (risiko proses ganda)",
    noIdempWebhookFiles,
    "Payment gateway sering mengirim callback berulang; tanpa cek idempotensi, stok/poin/notifikasi bisa diproses dua kali.",
    "Periksa apakah status Order sudah paid/processing/completed dan kembalikan 200 OK lebih awal."
  );

  // 20. Flash sale stock lock
  const noFlashLockFiles = phpFiles
    .filter(
      (f) =>
        /\bFlashSale(?:Item)?::/i.test(f.content) &&
        /(?:->decrement\s*\(\s*['"]stock['"]|->increment\s*\(\s*['"]sold_count['"])/.test(f.content) &&
        !/lockForUpdate\s*\(\s*\)/.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-flash-sale-lock",
    "HIGH",
    "Mutasi kuota/stok FlashSale tanpa lockForUpdate()",
    noFlashLockFiles,
    "Trafik tinggi saat flash sale akan menyebabkan kuota promo jebol jika tidak dikunci barisnya.",
    "Tambahkan ->lockForUpdate() pada query FlashSale/FlashSaleItem di dalam DB::transaction."
  );

  // 21. Cart qty minimum floor
  const noCartFloorFiles = phpFiles
    .filter(
      (f) =>
        /public\s+function\s+(?:updateQty|updateQuantity)\s*\(/i.test(f.content) &&
        !/(?:NEXUS-GUARD:CART-QTY-FLOOR|max\s*\(\s*1\s*,|<\s*1)/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-cart-qty-floor",
    "HIGH",
    "Method updateQty/updateQuantity keranjang tanpa batas minimum >= 1",
    noCartFloorFiles,
    "Input jumlah negatif atau 0 pada keranjang dapat memanipulasi subtotal checkout.",
    "Terapkan max(1, (int) $qty) di awal method updateQty/updateQuantity."
  );

  // 22. Payment gateway audit log
  const noPayLogFiles = phpFiles
    .filter(
      (f) =>
        /(?:midtrans|xendit|tripay|doku)/i.test(f.content) &&
        /(?:handleWebhook|charge|createInvoice|snapToken|webhook)/i.test(f.content) &&
        !/(?:PaymentLog|Log::|activity\s*\()/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-payment-audit-log",
    "WARNING",
    "Integrasi payment gateway tanpa pencatatan audit log (PaymentLog / Log::)",
    noPayLogFiles,
    "Tanpa log request/response gateway, investigasi sengketa pembayaran atau kegagalan callback sangat sulit.",
    "Catat payload & status transaksi ke tabel payment_logs atau Log::info()."
  );

  // 23. Shipping weight floor
  const noWeightFloorFiles = phpFiles
    .filter(
      (f) =>
        /(?:rajaongkir|biteship|calculateShipping|getOngkir)/i.test(f.content) &&
        /weight/i.test(f.content) &&
        !/(?:max\s*\(\s*1|\?\s*:\s*1000|max\s*\(\s*100)/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-shipping-weight-floor",
    "WARNING",
    "Kalkulasi ongkir tanpa batas berat minimal >= 1 gram",
    noWeightFloorFiles,
    "API kurir (RajaOngkir/Biteship) akan menolak request dengan berat 0 atau negatif.",
    "Gunakan max(1, (int) $totalWeight) atau fallback default sebelum memanggil API ongkir."
  );

  // 24. Catalog N+1 eager loading
  const noEagerLoadFiles = phpFiles
    .filter(
      (f) =>
        /(?:ProductController|Catalog|ProductList|Shop)/i.test(f.file) &&
        /\bProduct::/.test(f.content) &&
        /(?:->|::)(?:paginate|get)\s*\(/.test(f.content) &&
        !/->with\s*\(/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-catalog-eager-load",
    "WARNING",
    "Query katalog Product:: dengan paginate()/get() tanpa eager loading with()",
    noEagerLoadFiles,
    "Mengakses relasi kategori, brand, atau gambar produk di daftar katalog tanpa with() memicu query N+1.",
    "Tambahkan ->with(['category', 'brand', 'images']) pada query daftar produk."
  );

  // 25. Loyalty points balance check
  const noPointsCheckFiles = phpFiles
    .filter(
      (f) =>
        /->decrement\s*\(\s*['"](?:points|loyalty_points)['"]/.test(f.content) &&
        !/(?:NEXUS-GUARD:POINTS-FLOOR|points\s*<\s*\$|points\s*>=\s*\$)/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-loyalty-balance-check",
    "HIGH",
    "Pengurangan poin loyalitas tanpa validasi kecukupan saldo",
    noPointsCheckFiles,
    "Penukaran poin tanpa cek saldo memungkinkan saldo poin pengguna menjadi negatif.",
    "Periksa ($user->points >= $points) di dalam DB::transaction sebelum decrement('points')."
  );

  // 26. Negative total after discount
  const negTotalFiles = phpFiles
    .filter(
      (f) =>
        /\$(?:total|grandTotal|grand_total|finalAmount|final_amount)\s*=\s*[^;]*-\s*\$[a-zA-Z0-9_]*(?:discount|voucher|coupon)/i.test(
          f.content
        ) && !/max\s*\(\s*0/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "negative-total-discount-risk",
    "HIGH",
    "Kalkulasi total belanja setelah diskon tanpa batas bawah max(0, ...)",
    negTotalFiles,
    "Diskon nominal yang lebih besar dari subtotal dapat menghasilkan total pembayaran negatif.",
    "Bungkus perhitungan total dengan max(0, $subtotal - $discount)."
  );

  // 27. Invoice PDF authorization
  const unauthInvoiceFiles = phpFiles
    .filter(
      (f) =>
        /(?:app\/Http\/Controllers|app\/Livewire)/i.test(f.file) &&
        !/namespace\s+App\\(?:Http\\Controllers\\Admin|Livewire\\Admin)\b/i.test(f.content) &&
        /function\s+(?:downloadInvoice|invoice|printInvoice)\b/i.test(f.content) &&
        !/(?:where\s*\(\s*['"]user_id['"]|\$this->authorize\s*\(|abort_if\s*\()/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-invoice-auth",
    "HIGH",
    "Endpoint unduh/cetak invoice tanpa verifikasi kepemilikan pesanan",
    unauthInvoiceFiles,
    "Pengguna lain dapat mengunduh invoice PDF berisi alamat dan data pribadi pembeli lain.",
    "Pastikan $order->user_id === auth()->id() atau panggil $this->authorize('view', $order)."
  );

  // 28. Multi-vendor tenant scope
  const badVendorFiles = phpFiles
    .filter(
      (f) =>
        /(?:Vendor|Seller)Product|(?:Vendor|Seller)Order/i.test(f.file) &&
        /\b(?:Product|Order)::(?:find|findOrFail|where)\b/.test(f.content) &&
        !/(?:vendor_id|seller_id|\$this->authorize\s*\()/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-multivendor-tenant-scope",
    "HIGH",
    "Controller Vendor/Seller mengakses Product/Order tanpa filter vendor_id/seller_id",
    badVendorFiles,
    "Pada mode multi-vendor, satu penjual dapat mengubah produk atau pesanan milik penjual lain.",
    "Scope seluruh query produk/pesanan penjual dengan where('vendor_id', auth()->user()->vendor_id)."
  );

  // 29. Queue job retry/backoff
  const badJobFiles = phpFiles
    .filter(
      (f) =>
        /app\/Jobs\//i.test(f.file) &&
        /implements\s+ShouldQueue\b/.test(f.content) &&
        !/(?:\$tries\b|\$backoff\b)/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-queue-retry-backoff",
    "WARNING",
    "Job ShouldQueue e-commerce tanpa konfigurasi $tries dan $backoff",
    badJobFiles,
    "Job webhook, email, atau sinkronisasi resi tanpa $tries/$backoff berisiko gagal permanen atau membanjiri API eksternal.",
    "Definisikan public int $tries = 3; dan public array $backoff = [10, 60, 300]; pada Job."
  );

  // 30. E-commerce DB indexes
  const unindexedMigFiles = phpFiles
    .filter(
      (f) =>
        /database\/migrations/i.test(f.file) &&
        /create\s*\(\s*['"](?:orders|products)['"]/.test(f.content) &&
        !/(?:->index\s*\(|->unique\s*\()/i.test(f.content)
    )
    .map((f) => f.file);
  pushGap(
    "missing-db-indexes-ecommerce",
    "WARNING",
    "Migrasi tabel orders/products tanpa ->index() atau ->unique() pada kolom lookup",
    unindexedMigFiles,
    "Kueri pencarian slug produk, nomor pesanan, atau filter status akan melambat saat katalog dan transaksi membesar.",
    "Tambahkan ->unique() pada slug/order_number/sku dan ->index() pada kolom status."
  );

  // Tulis ledger + render view (gagal-diam)
  let bucketInfo = "";
  try {
    await ledger.reconcileLedger({
      root,
      dirRel: ECOM_DIR_REL,
      project,
      gaps,
      at,
    });
    await ledger.renderLedgerView({
      root,
      dirRel: ECOM_DIR_REL,
      title: "E-Commerce Domain Audit Ledger",
      notes:
        "Audit kesiapan fitur & keamanan e-commerce (transaksi checkout, stock lock, webhook signature, PCI, IDOR, snapshot order, rate limit, SEO JSON-LD, legal, verified review).",
    });
    bucketInfo = path.join(ECOM_DIR_REL, "gaps.md");
  } catch (_) {
    /* ignore ledger write errors */
  }

  const findings = gaps.map((g) => ({
    severity: g.severity,
    message: `${g.label} — ${g.files.length} file (${project}).`,
    file: g.files[0],
    rationale: g.reason,
    recommendation: g.suggestion,
  }));

  if (gaps.length && bucketInfo) {
    findings.push({
      severity: "INFO",
      message: `Ledger e-commerce: ${gaps.length} checktype terbuka · detail di ${bucketInfo}.`,
      file: bucketInfo,
    });
  }

  if (!findings.length) {
    findings.push({
      severity: "SUCCESS",
      message: `Audit e-commerce ${project} bersih: transaksi, stock lock, webhook signature, PCI, IDOR, SEO JSON-LD, dan halaman legal terpenuhi.`,
      file: project,
    });
  }

  return findings;
}

module.exports = {
  scan,
  REPO_ROOT,
  ECOM_DIR_REL,
};
