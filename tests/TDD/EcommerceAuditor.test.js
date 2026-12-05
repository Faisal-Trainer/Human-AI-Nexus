/**
 * 🧪 TDD Fixtures: EcommerceAuditor Scanner
 *
 * Memverifikasi:
 *   1. Project non-ecommerce -> INFO (tidak false-positive).
 *   2. Project ecommerce rentan -> mendeteksi semua 12 checktype domain e-commerce.
 *   3. Project ecommerce bersih -> SUCCESS tanpa finding kritis/warning.
 *   4. Manifest scanner valid (validate-manifest.js).
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");
const scanner = require("../../agent/tools/scanners/ecommerce-auditor");
const validateManifest = require("../../agent/tools/scanners/validate-manifest");

let pass = 0;
let fail = 0;
function check(label, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${label}`);
  } else {
    fail++;
    console.error(`  ❌ ${label}${detail ? ` (${detail})` : ""}`);
  }
}

async function run() {
  console.log("🛒 EcommerceAuditor Scanner TDD...");

  const manErrors = validateManifest();
  check("scanner manifest valid", manErrors.length === 0, manErrors.join("; "));

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-ecom-auditor-"));
  try {
    // 1. Non-ecommerce project
    const plainDir = path.join(tmpRoot, "plain-blog");
    await fs.ensureDir(path.join(plainDir, "app", "Models"));
    await fs.writeFile(path.join(plainDir, "app", "Models", "Post.php"), "<?php\nclass Post {}");
    const plainRes = await scanner.scan(plainDir, { root: tmpRoot });
    check("non-ecommerce menghasilkan INFO tanpa false positive", plainRes.length === 1 && plainRes[0].severity === "INFO");

    // 2. Vulnerable e-commerce project
    const badDir = path.join(tmpRoot, "bad-shop");
    await fs.ensureDir(path.join(badDir, "app", "Http", "Controllers"));
    await fs.ensureDir(path.join(badDir, "app", "Models"));
    await fs.ensureDir(path.join(badDir, "database", "migrations"));
    await fs.ensureDir(path.join(badDir, "routes"));
    await fs.ensureDir(path.join(badDir, "resources", "views", "products"));

    await fs.writeFile(
      path.join(badDir, "app", "Http", "Controllers", "CheckoutController.php"),
      `<?php
namespace App\\Http\\Controllers;
class CheckoutController extends Controller {
    public function store(Request $request) {
        $product = Product::where('id', $request->product_id)->first();
        $product->decrement('stock', 1);
        $order = Order::create(['user_id' => auth()->id()]);
        return $order;
    }
    public function show($id) {
        return Order::findOrFail($id);
    }
    public function handleWebhook(Request $request) {
        // Midtrans callback
        $order = Order::where('order_number', $request->order_id)->first();
        return response()->json(['ok' => true]);
    }
    public function updateQty($id, $qty) {
        return $qty;
    }
    public function redeemFlashSale($id) {
        $fs = FlashSaleItem::where('id', $id)->first();
        $fs->decrement('stock', 1);
    }
    public function getOngkir($weight) {
        return RajaOngkir::cost($weight);
    }
    public function redeemPoints($user, $pts) {
        $user->decrement('points', $pts);
        $total = $subtotal - $discount;
        return $total;
    }
    public function downloadInvoice($id) {
        return PDF::loadView('invoice');
    }
    public function storeReview(Request $request) {
        return Review::create(['rating' => 5]);
    }
    public function redeemVoucher(Request $request) {
        $v = Voucher::where('code', $request->code)->first();
        $v->increment('used_count');
    }
    public function uploadProof(Request $request) {
        $request->validate(['proof' => 'required|image']);
        Mail::to($request->user())->send(new OrderMail());
    }
    public function cancel(Order $order) {
        $order->update(['status' => 'cancelled']);
    }
}`
    );
    await fs.writeFile(
      path.join(badDir, "app", "Http", "Controllers", "ProductController.php"),
      `<?php\nclass ProductController extends Controller { public function index() { return Product::paginate(12); } }`
    );
    await fs.ensureDir(path.join(badDir, "app", "Jobs"));
    await fs.writeFile(
      path.join(badDir, "app", "Http", "Controllers", "VendorProductController.php"),
      `<?php\nclass VendorProductController extends Controller { public function update($id) { return Product::findOrFail($id); } }`
    );
    await fs.writeFile(
      path.join(badDir, "app", "Jobs", "SyncShipmentJob.php"),
      `<?php\nclass SyncShipmentJob implements ShouldQueue { public function handle() {} }`
    );
    await fs.writeFile(
      path.join(badDir, "database", "migrations", "2026_01_01_create_orders_table.php"),
      `<?php\nSchema::create('orders', function ($table) { $table->id(); $table->string('order_number'); });`
    );
    await fs.writeFile(
      path.join(badDir, "app", "Models", "Payment.php"),
      `<?php\nclass Payment extends Model { protected $fillable = ['card_number', 'cvv']; }`
    );
    await fs.writeFile(
      path.join(badDir, "database", "migrations", "2026_01_01_create_order_items_table.php"),
      `<?php\nSchema::create('order_items', function ($table) { $table->id(); $table->integer('qty'); });`
    );
    await fs.writeFile(
      path.join(badDir, "routes", "web.php"),
      `<?php\nRoute::post('/checkout', [CheckoutController::class, 'store']);\nRoute::prefix('admin')->group(fn() => null);`
    );
    await fs.writeFile(
      path.join(badDir, "resources", "views", "products", "show.blade.php"),
      `<h1>{{ $product->name }}</h1><p>{{ $product->price }}</p><form action="/checkout"><button type="submit">Beli</button></form>`
    );

    const badRes = await scanner.scan(badDir, { root: tmpRoot });
    const msgs = badRes.map((f) => f.message).join("\n");
    check("deteksi missing-db-transaction-checkout", msgs.includes("DB::transaction"));
    check("deteksi missing-stock-lock", msgs.includes("lockForUpdate"));
    check("deteksi missing-webhook-signature", msgs.includes("verifikasi signature"));
    check("deteksi pci-raw-card-storage", msgs.includes("kartu kredit mentah"));
    check("deteksi order-idor-risk", msgs.includes("IDOR"));
    check("deteksi missing-order-price-snapshot", msgs.includes("snapshot harga"));
    check("deteksi missing-rate-limit", msgs.includes("throttle"));
    check("deteksi missing-security-headers", msgs.includes("Security Headers"));
    check("deteksi missing-product-jsonld", msgs.includes("JSON-LD"));
    check("deteksi missing-sitemap-robots", msgs.includes("robots.txt"));
    check("deteksi missing-legal-pages", msgs.includes("Halaman legal"));
    check("deteksi missing-verified-buyer-review", msgs.includes("pembeli terverifikasi"));
    check("deteksi missing-admin-role-middleware", msgs.includes("Route admin tanpa middleware"));
    check("deteksi missing-voucher-lock", msgs.includes("Voucher/Coupon"));
    check("deteksi missing-upload-size-limit", msgs.includes("batas ukuran (max:)"));
    check("deteksi missing-queue-notification", msgs.includes("queue()"));
    check("deteksi missing-pdp-consent", msgs.includes("UU PDP"));
    check("deteksi missing-order-cancel-stock-restore", msgs.includes("pengembalian stok"));
    check("deteksi missing-webhook-idempotency", msgs.includes("idempotensi"));
    check("deteksi missing-flash-sale-lock", msgs.includes("FlashSale"));
    check("deteksi missing-cart-qty-floor", msgs.includes("minimum >= 1"));
    check("deteksi missing-payment-audit-log", msgs.includes("audit log"));
    check("deteksi missing-shipping-weight-floor", msgs.includes("berat minimal"));
    check("deteksi missing-catalog-eager-load", msgs.includes("eager loading"));
    check("deteksi missing-loyalty-balance-check", msgs.includes("poin loyalitas"));
    check("deteksi negative-total-discount-risk", msgs.includes("batas bawah max(0"));
    check("deteksi missing-invoice-auth", msgs.includes("invoice tanpa verifikasi"));
    check("deteksi missing-multivendor-tenant-scope", msgs.includes("Vendor/Seller"));
    check("deteksi missing-queue-retry-backoff", msgs.includes("$tries dan $backoff"));
    check("deteksi missing-db-indexes-ecommerce", msgs.includes("->index() atau ->unique()"));

    // 3. Clean e-commerce project
    const goodDir = path.join(tmpRoot, "good-shop");
    await fs.ensureDir(path.join(goodDir, "app", "Http", "Controllers"));
    await fs.ensureDir(path.join(goodDir, "app", "Http", "Middleware"));
    await fs.ensureDir(path.join(goodDir, "database", "migrations"));
    await fs.ensureDir(path.join(goodDir, "routes"));
    await fs.ensureDir(path.join(goodDir, "public"));
    await fs.ensureDir(path.join(goodDir, "resources", "views", "products"));

    await fs.writeFile(path.join(goodDir, "public", "robots.txt"), "User-agent: *\nAllow: /\n");
    await fs.writeFile(
      path.join(goodDir, "app", "Http", "Middleware", "SecurityHeaders.php"),
      `<?php\n// X-Frame-Options Strict-Transport-Security Content-Security-Policy`
    );
    await fs.writeFile(
      path.join(goodDir, "app", "Http", "Controllers", "CheckoutController.php"),
      `<?php
namespace App\\Http\\Controllers;
class CheckoutController extends Controller {
    public function store(Request $request) {
        return DB::transaction(function () use ($request) {
            $product = Product::where('id', $request->product_id)->lockForUpdate()->first();
            $product->decrement('stock', 1);
            return Order::create(['user_id' => auth()->id()]);
        });
    }
    public function show($id) {
        return Order::where('user_id', auth()->id())->findOrFail($id);
    }
    public function handleWebhook(Request $request) {
        hash_equals($expected, $request->signature_key);
        if ($order && in_array($order->status, ['paid', 'completed'], true)) {
            return response()->json(['status' => 'already_processed']);
        }
    }
    public function storeReview(Request $request) {
        // verify completed orders first
        if ($user->orders()->where('status', 'completed')->exists()) {
            return Review::create(['rating' => 5]);
        }
    }
}`
    );
    await fs.writeFile(
      path.join(goodDir, "database", "migrations", "2026_01_01_create_order_items_table.php"),
      `<?php\nSchema::create('order_items', function ($table) { $table->string('product_name'); $table->decimal('price', 12, 2); });`
    );
    await fs.writeFile(
      path.join(goodDir, "routes", "web.php"),
      `<?php
Route::post('/checkout', [CheckoutController::class, 'store'])->middleware('throttle:10,1');
Route::get('/sitemap.xml', fn() => '');
Route::view('/terms', 'legal.terms');
Route::view('/privacy', 'legal.privacy');
Route::view('/return-policy', 'legal.return');`
    );
    await fs.writeFile(
      path.join(goodDir, "resources", "views", "products", "show.blade.php"),
      `<h1>{{ $product->name }}</h1><p>{{ $product->price }}</p><script type="application/ld+json">{"@type": "Product"}</script>`
    );

    const goodRes = await scanner.scan(goodDir, { root: tmpRoot });
    check("project ecommerce bersih menghasilkan SUCCESS", goodRes.length === 1 && goodRes[0].severity === "SUCCESS", JSON.stringify(goodRes));
  } finally {
    await fs.remove(tmpRoot);
  }

  console.log(`\n📊 EcommerceAuditor: ${pass} lulus, ${fail} gagal`);
  if (fail > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
