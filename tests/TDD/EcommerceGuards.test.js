// tests/TDD/EcommerceGuards.test.js — TDD untuk 4 penguatan guard dari audit toko-online-lengkap:
// 1) php-open-tag (<?php wajib di file PHP non-Blade)
// 2) healApiController validation rule sanitization (text/decimal/foreignId -> Laravel rules)
// 3) route-phantom-model (hapus route yang mereferensikan App\Models\X tak ada)
// 4) route-breeze-auth (pertahankan profile.* + require auth.php & hapus stub /login)

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const phpGuards = require("../../agent/core/guards/php");
const routeGuards = require("../../agent/core/guards/route");
const { healApiController } = require("../../agent/core/guards/consolidation");
const ecommerceGuards = require("../../agent/core/guards/ecommerce");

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
  console.log("🛡️  EcommerceGuards TDD — 4 penguatan guard...");

  // 1. php-open-tag
  const missingTag = "namespace App\\Http\\Controllers\\Api;\n\nclass ProductController {}";
  const r1 = phpGuards.phpOpenTag.run({ code: missingTag });
  check("phpOpenTag menyuntikkan <?php saat hilang", r1.changed && r1.ctx.code.startsWith("<?php\n\nnamespace"));
  const r1b = phpGuards.phpOpenTag.run({ code: r1.ctx.code });
  check("phpOpenTag idempoten pada pass ke-2", !r1b.changed);
  const r1c = phpGuards.phpOpenTag.run({ code: "<div>{{ $slot }}</div>" });
  check("phpOpenTag tidak menyentuh Blade/HTML", !r1c.changed);

  // 2. healApiController validation rule sanitization
  const rawCtrl = `<?php
namespace App\\Http\\Controllers\\Api;
class ProductController extends Controller {
    public function store(Request $request) {
        $validated = $request->validate([
            'title' => 'string',
            'description' => 'text',
            'price' => 'decimal',
            'category_id' => 'foreignId:constrained',
            'published_at' => 'datetime',
        ]);
    }
}`;
  const h1 = healApiController(rawCtrl, "Product", "products");
  check("healApiController ubah text -> string", h1.changed && h1.code.includes("'description' => 'string'"));
  check("healApiController ubah decimal -> numeric", h1.code.includes("'price' => 'numeric'"));
  check("healApiController ubah foreignId:constrained -> integer", h1.code.includes("'category_id' => 'integer'"));
  check("healApiController ubah datetime -> date", h1.code.includes("'published_at' => 'date'"));
  const h2 = healApiController(h1.code, "Product", "products");
  check("healApiController idempoten", !h2.changed);

  // 3 & 4. route-phantom-model & route-breeze-auth
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-ecom-guards-"));
  try {
    await fs.ensureDir(path.join(tmp, "app", "Models"));
    await fs.ensureDir(path.join(tmp, "app", "Http", "Controllers"));
    await fs.ensureDir(path.join(tmp, "routes"));
    await fs.writeFile(path.join(tmp, "app", "Models", "Product.php"), "<?php\nclass Product {}");
    await fs.writeFile(path.join(tmp, "app", "Http", "Controllers", "ProfileController.php"), "<?php\nclass ProfileController {}");
    await fs.writeFile(path.join(tmp, "routes", "auth.php"), "<?php\n// auth");

    const webPhp = `<?php

use Illuminate\\Support\\Facades\\Route;

Route::get('/', function () { return view('welcome'); })->name('home');
Route::get('/login', function () { return redirect('/'); })->name('login');
Route::get('/products-check', function () { return App\\Models\\Product::count(); });
Route::get('/{shortCode}', function (string $shortCode) { $u = App\\Models\\ShortUrl::where('short_code', $shortCode)->first(); return $u ? redirect()->to($u->original_url) : abort(404); })->name('short-code');
Route::get('/{path}', function () { return redirect('/'); })->name('fallback');
`;

    const rp1 = routeGuards.routePhantomModel.run({ code: webPhp, projectPath: tmp });
    check("routePhantomModel menghapus route ShortUrl hantu", rp1.changed && !rp1.ctx.code.includes("ShortUrl"));
    check("routePhantomModel mempertahankan route Product yang ada", rp1.ctx.code.includes("App\\Models\\Product"));
    const rp2 = routeGuards.routePhantomModel.run({ code: rp1.ctx.code, projectPath: tmp });
    check("routePhantomModel idempoten", !rp2.changed);

    const rb1 = routeGuards.routeBreezeAuth.run({ code: rp1.ctx.code, projectPath: tmp });
    check("routeBreezeAuth menghapus stub /login redirect('/')", rb1.changed && !rb1.ctx.code.includes("Route::get('/login'"));
    check("routeBreezeAuth memulihkan profile.edit/update/destroy", rb1.ctx.code.includes("profile.edit") && rb1.ctx.code.includes("profile.update") && rb1.ctx.code.includes("profile.destroy"));
    check("routeBreezeAuth memulihkan require auth.php", rb1.ctx.code.includes("require __DIR__.'/auth.php';"));
    const rb2 = routeGuards.routeBreezeAuth.run({ code: rb1.ctx.code, projectPath: tmp });
    check("routeBreezeAuth idempoten pada pass ke-2", !rb2.changed);
  } finally {
    await fs.remove(tmp);
  }

  // 5..10. E-Commerce Domain Guards
  // 5) ecommerce-payment-no-card-storage
  const pciModel = `<?php
class Payment extends Model {
    protected $fillable = ['order_id', 'card_number', 'cvv', 'amount'];
}`;
  const pci1 = ecommerceGuards.ecommercePaymentNoCardStorageGuard.run({ code: pciModel });
  check("ecommercePaymentNoCardStorageGuard hapus card_number & cvv", pci1.changed && !pci1.ctx.code.includes("card_number") && !pci1.ctx.code.includes("'cvv'") && pci1.ctx.code.includes("'order_id'"));
  const pci2 = ecommerceGuards.ecommercePaymentNoCardStorageGuard.run({ code: pci1.ctx.code });
  check("ecommercePaymentNoCardStorageGuard idempoten", !pci2.changed);

  // 6) ecommerce-webhook-signature-guard
  const webhookCtrl = `<?php
class PaymentWebhookController extends Controller {
    public function handleWebhook(Request $request) {
        // Midtrans callback
        $order = Order::where('order_number', $request->order_id)->first();
        return response()->json(['ok' => true]);
    }
}`;
  const wh1 = ecommerceGuards.ecommerceWebhookSignatureGuard.run({ code: webhookCtrl });
  check("ecommerceWebhookSignatureGuard suntik verifikasi signature", wh1.changed && wh1.ctx.code.includes("NEXUS-GUARD:WEBHOOK-SIG") && wh1.ctx.code.includes("abort(403"));
  const wh2 = ecommerceGuards.ecommerceWebhookSignatureGuard.run({ code: wh1.ctx.code });
  check("ecommerceWebhookSignatureGuard idempoten", !wh2.changed);

  // 7) ecommerce-order-idor-guard
  const orderCtrl = `<?php
namespace App\\Http\\Controllers;
class OrderController extends Controller {
    public function show($id) {
        $order = Order::findOrFail($id);
        return view('orders.show', compact('order'));
    }
}`;
  const idor1 = ecommerceGuards.ecommerceOrderIdorGuard.run({ code: orderCtrl });
  check("ecommerceOrderIdorGuard scope Order::findOrFail ke auth()->id()", idor1.changed && idor1.ctx.code.includes("Order::where('user_id', auth()->id())->findOrFail($id)"));
  const idor2 = ecommerceGuards.ecommerceOrderIdorGuard.run({ code: idor1.ctx.code });
  check("ecommerceOrderIdorGuard idempoten", !idor2.changed);

  // 8) ecommerce-stock-lock-guard
  const stockCode = `<?php
$product = Product::where('id', $item->product_id)->first();
$product->decrement('stock', $item->qty);`;
  const st1 = ecommerceGuards.ecommerceStockLockGuard.run({ code: stockCode });
  check("ecommerceStockLockGuard tambah lockForUpdate()", st1.changed && st1.ctx.code.includes("->lockForUpdate()->first()"));
  const st2 = ecommerceGuards.ecommerceStockLockGuard.run({ code: st1.ctx.code });
  check("ecommerceStockLockGuard idempoten", !st2.changed);

  // 9) ecommerce-seo-product-jsonld
  const prodBlade = `<div><h1>{{ $product->name }}</h1><p>{{ $product->price }}</p></div>`;
  const seo1 = ecommerceGuards.ecommerceSeoProductJsonldGuard.run({ html: prodBlade });
  check("ecommerceSeoProductJsonldGuard suntik JSON-LD Product", seo1.changed && seo1.ctx.html.includes('"@type": "Product"'));
  const seo2 = ecommerceGuards.ecommerceSeoProductJsonldGuard.run({ html: seo1.ctx.html });
  check("ecommerceSeoProductJsonldGuard idempoten", !seo2.changed);

  // 10) ecommerce-checkout-csrf-idempotency
  const checkoutBlade = `<form method="POST" action="/checkout" wire:submit.prevent="placeOrder"><button type="submit">Bayar</button></form>`;
  const chk1 = ecommerceGuards.ecommerceCheckoutCsrfIdempotencyGuard.run({ html: checkoutBlade });
  check("ecommerceCheckoutCsrfIdempotencyGuard tambah @csrf & wire:loading.attr", chk1.changed && chk1.ctx.html.includes("@csrf") && chk1.ctx.html.includes('wire:loading.attr="disabled"'));
  const chk2 = ecommerceGuards.ecommerceCheckoutCsrfIdempotencyGuard.run({ html: chk1.ctx.html });
  check("ecommerceCheckoutCsrfIdempotencyGuard idempoten", !chk2.changed);

  // 11) ecommerce-route-throttle-guard
  const routeCode = `<?php\nRoute::post('/checkout', [CheckoutController::class, 'store'])->name('checkout.store');\nRoute::post('/voucher/apply', [VoucherController::class, 'apply']);`;
  const rt1 = ecommerceGuards.ecommerceRouteThrottleGuard.run({ code: routeCode });
  check("ecommerceRouteThrottleGuard tambah throttle:10,1", rt1.changed && rt1.ctx.code.includes("->middleware('throttle:10,1');"));
  const rt2 = ecommerceGuards.ecommerceRouteThrottleGuard.run({ code: rt1.ctx.code });
  check("ecommerceRouteThrottleGuard idempoten", !rt2.changed);

  // 12) ecommerce-admin-route-auth-guard
  const adminRoute = `<?php\nRoute::prefix('admin')->group(function () { Route::get('/orders', fn() => ''); });`;
  const ar1 = ecommerceGuards.ecommerceAdminRouteAuthGuard.run({ code: adminRoute });
  check("ecommerceAdminRouteAuthGuard tambah middleware auth", ar1.changed && ar1.ctx.code.includes("Route::prefix('admin')->middleware(['auth'])->group"));
  const ar2 = ecommerceGuards.ecommerceAdminRouteAuthGuard.run({ code: ar1.ctx.code });
  check("ecommerceAdminRouteAuthGuard idempoten", !ar2.changed);

  // 13) ecommerce-voucher-lock-guard
  const voucherCode = `<?php\n$v = Voucher::where('code', $code)->first();\n$v->increment('used_count');`;
  const vl1 = ecommerceGuards.ecommerceVoucherLockGuard.run({ code: voucherCode });
  check("ecommerceVoucherLockGuard tambah lockForUpdate()", vl1.changed && vl1.ctx.code.includes("->lockForUpdate()->first()"));
  const vl2 = ecommerceGuards.ecommerceVoucherLockGuard.run({ code: vl1.ctx.code });
  check("ecommerceVoucherLockGuard idempoten", !vl2.changed);

  // 14) ecommerce-upload-validation-guard
  const uploadCode = `<?php\n$request->validate(['image' => 'required|image', 'proof' => 'nullable|image|max:1024']);`;
  const up1 = ecommerceGuards.ecommerceUploadValidationGuard.run({ code: uploadCode });
  check("ecommerceUploadValidationGuard tambah max:2048 hanya pada yg belum ada", up1.changed && up1.ctx.code.includes("'required|image|max:2048'") && up1.ctx.code.includes("'nullable|image|max:1024'"));
  const up2 = ecommerceGuards.ecommerceUploadValidationGuard.run({ code: up1.ctx.code });
  check("ecommerceUploadValidationGuard idempoten", !up2.changed);

  // 15) ecommerce-consent-checkbox-guard
  const regBlade = `<form method="POST" action="/register"><input type="email" name="email"><button type="submit">Daftar</button></form>`;
  const cc1 = ecommerceGuards.ecommerceConsentCheckboxGuard.run({ html: regBlade });
  check("ecommerceConsentCheckboxGuard suntik checkbox UU PDP", cc1.changed && cc1.ctx.html.includes('name="terms_accepted"'));
  const cc2 = ecommerceGuards.ecommerceConsentCheckboxGuard.run({ html: cc1.ctx.html });
  check("ecommerceConsentCheckboxGuard idempoten", !cc2.changed);

  // 16) ecommerce-webhook-idempotency-guard
  const whIdemp = `<?php
class WebhookController extends Controller {
    public function handleWebhook(Request $request) {
        $order = Order::where('order_number', $request->order_id)->first();
        $order->update(['status' => 'paid']);
    }
}`;
  const wi1 = ecommerceGuards.ecommerceWebhookIdempotencyGuard.run({ code: whIdemp });
  check("ecommerceWebhookIdempotencyGuard suntik cek already_processed", wi1.changed && wi1.ctx.code.includes("already_processed"));
  const wi2 = ecommerceGuards.ecommerceWebhookIdempotencyGuard.run({ code: wi1.ctx.code });
  check("ecommerceWebhookIdempotencyGuard idempoten", !wi2.changed);

  // 17) ecommerce-flash-sale-stock-guard
  const flashCode = `<?php
$fs = FlashSaleItem::where('product_id', $id)->first();
$fs->decrement('stock', 1);`;
  const fs1 = ecommerceGuards.ecommerceFlashSaleStockGuard.run({ code: flashCode });
  check("ecommerceFlashSaleStockGuard tambah lockForUpdate()", fs1.changed && fs1.ctx.code.includes("->lockForUpdate()->first()"));
  const fs2 = ecommerceGuards.ecommerceFlashSaleStockGuard.run({ code: fs1.ctx.code });
  check("ecommerceFlashSaleStockGuard idempoten", !fs2.changed);

  // 18) ecommerce-cart-qty-min-guard
  const cartCode = `<?php
class CartComponent extends Component {
    public function updateQty($id, $qty) {
        $this->items[$id] = $qty;
    }
}`;
  const cq1 = ecommerceGuards.ecommerceCartQtyMinGuard.run({ code: cartCode });
  check("ecommerceCartQtyMinGuard paksa max(1, (int) $qty)", cq1.changed && cq1.ctx.code.includes("$qty = max(1, (int) $qty);"));
  const cq2 = ecommerceGuards.ecommerceCartQtyMinGuard.run({ code: cq1.ctx.code });
  check("ecommerceCartQtyMinGuard idempoten", !cq2.changed);

  // 19) ecommerce-referrer-privacy-guard
  const headHtml = `<!DOCTYPE html><html><head><title>Toko</title></head><body></body></html>`;
  const rf1 = ecommerceGuards.ecommerceReferrerPrivacyGuard.run({ html: headHtml });
  check("ecommerceReferrerPrivacyGuard suntik meta referrer", rf1.changed && rf1.ctx.html.includes('name="referrer"'));
  const rf2 = ecommerceGuards.ecommerceReferrerPrivacyGuard.run({ html: rf1.ctx.html });
  check("ecommerceReferrerPrivacyGuard idempoten", !rf2.changed);

  // 20) ecommerce-loyalty-points-floor-guard
  const ptsCode = `<?php\n$user->decrement('points', $redeemPoints);`;
  const pt1 = ecommerceGuards.ecommerceLoyaltyPointsFloorGuard.run({ code: ptsCode });
  check("ecommerceLoyaltyPointsFloorGuard suntik cek saldo poin", pt1.changed && pt1.ctx.code.includes("Insufficient loyalty points"));
  const pt2 = ecommerceGuards.ecommerceLoyaltyPointsFloorGuard.run({ code: pt1.ctx.code });
  check("ecommerceLoyaltyPointsFloorGuard idempoten", !pt2.changed);

  // 21) ecommerce-checkout-total-floor-guard
  const totalCode = `<?php\n$grandTotal = $subtotal - $voucherDiscount;`;
  const tf1 = ecommerceGuards.ecommerceCheckoutTotalFloorGuard.run({ code: totalCode });
  check("ecommerceCheckoutTotalFloorGuard bungkus max(0, ...)", tf1.changed && tf1.ctx.code.includes("max(0, $subtotal - $voucherDiscount)"));
  const tf2 = ecommerceGuards.ecommerceCheckoutTotalFloorGuard.run({ code: tf1.ctx.code });
  check("ecommerceCheckoutTotalFloorGuard idempoten", !tf2.changed);

  // 22) component-layout-include-strip (@extends + @section in Livewire partial)
  const viewGuards = require("../../agent/core/guards/views");
  const lwWithExtends = `<div class="space-y-6">\n@extends('layouts.app')\n@section('content')\n<div>OK</div>\n@endsection\n</div>`;
  const cl1 = viewGuards.componentLayoutIncludeGuard.run({ html: lwWithExtends, relPath: "resources/views/livewire/product-table.blade.php" });
  check("componentLayoutIncludeGuard hapus @extends & @section di livewire/*", cl1.changed && !cl1.ctx.html.includes("@extends") && !cl1.ctx.html.includes("@section") && !cl1.ctx.html.includes("@endsection"));
  const cl2 = viewGuards.componentLayoutIncludeGuard.run({ html: cl1.ctx.html, relPath: "resources/views/livewire/product-table.blade.php" });
  check("componentLayoutIncludeGuard idempoten", !cl2.changed);

  // 23) livewire-mount-fail-graceful (Order::findOrFail($orderId) di mount opsional)
  const lwGuards = require("../../agent/core/guards/livewire");
  const mountFindOrFail = `<?php\nclass OrderSummaryCards extends Component {\n    public function mount($orderId = null) {\n        $this->currentOrder = Order::findOrFail($orderId);\n    }\n}`;
  const mf1 = lwGuards.mountFailGraceful.run({ classCode: mountFindOrFail });
  check("mountFailGraceful ubah Order::findOrFail($orderId) -> find/first fallback", mf1.changed && mf1.ctx.classCode.includes("($orderId ? Order::find($orderId) : Order::first())"));
  const mf2 = lwGuards.mountFailGraceful.run({ classCode: mf1.ctx.classCode });
  check("mountFailGraceful idempoten pada findOrFail", !mf2.changed);

  // 24) neutralizePhantomEmbeds (@livewire('product-edit-form'))
  const bladeWithAtLivewire = `<div>@livewire('product-edit-form')</div>`;
  const np1 = lwGuards.neutralizePhantomEmbeds(bladeWithAtLivewire, ["product-edit-form"]);
  check("neutralizePhantomEmbeds netralkan @livewire('product-edit-form')", np1.includes("phantom component \"product-edit-form\" neutralized") && !np1.includes("@livewire"));
  const np2 = lwGuards.neutralizePhantomEmbeds(np1, ["product-edit-form"]);
  check("neutralizePhantomEmbeds idempoten", np1 === np2);

  // 25) qa-page-health-scanner: @livewire missing-component + livewire-layout-directive
  const qaScanner = require("../../agent/tools/scanners/qa-page-health-scanner");
  const tmpQa = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-qa-lw-"));
  try {
    await fs.ensureDir(path.join(tmpQa, "resources", "views", "livewire"));
    await fs.ensureDir(path.join(tmpQa, "app", "Livewire"));
    await fs.writeFile(
      path.join(tmpQa, "resources", "views", "livewire", "product-table.blade.php"),
      `<div>\n@extends('layouts.app')\n@livewire('product-edit-form')\n</div>`
    );
    const qaRes = await qaScanner.scan(tmpQa, { root: tmpQa });
    const qaMsgs = qaRes.map((f) => f.message).join("\n");
    check("qa-page-health-scanner deteksi @extends di livewire/*", qaMsgs.includes("MultipleRootElementsDetectedException"));
    check("qa-page-health-scanner deteksi @livewire missing component", qaMsgs.includes("product-edit-form"));
  } finally {
    await fs.remove(tmpQa);
  }

  console.log(`\n📊 EcommerceGuards: ${pass} lulus, ${fail} gagal`);
  if (fail > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
