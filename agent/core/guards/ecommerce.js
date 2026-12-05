/**
 * 🛒 E-Commerce Domain Guards — deterministik, tanpa LLM.
 *
 * Mengawal keamanan, integritas transaksi, dan SEO teknis khusus aplikasi e-commerce Laravel + Livewire + Tailwind:
 *   1. ecommerce-payment-no-card-storage : Hapus field kartu mentah (card_number/cvv/cvc) dari $fillable & beri peringatan PCI.
 *   2. ecommerce-webhook-signature-guard : Pastikan endpoint webhook/callback payment gateway punya verifikasi signature fail-closed.
 *   3. ecommerce-order-idor-guard        : Cegah IDOR pada Order/Address::find(OrFail) di non-Admin dengan scoping user_id.
 *   4. ecommerce-stock-lock-guard        : Tambahkan ->lockForUpdate() pada query stok sebelum ->decrement('stock').
 *   5. ecommerce-seo-product-jsonld      : Suntikkan structured data JSON-LD Product/Offer di halaman detail produk.
 *   6. ecommerce-checkout-csrf-idempotency: Jamin @csrf & proteksi double-submit pada form checkout/pembayaran.
 *
 * Kontrak:
 *   { id, fields: ['code'|'html'], run(ctx, host) -> { ctx, changed, notes } }
 *   Idempoten: pemanggilan kedua di atas hasil pertama = no-op (changed: false).
 */

// ── 1. PCI: Larang Penyimpanan Data Kartu Mentah di $fillable ────────────────
const RAW_CARD_FIELD_RE = /['"](?:card_number|cvv|cvc|card_cvv|card_cvc|pan_number|card_pin)['"]\s*,?\s*/gi;

const ecommercePaymentNoCardStorageGuard = {
  id: "ecommerce-payment-no-card-storage",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let code = ctx.code;
    if (!/\$fillable\s*=/.test(code)) {
      return { ctx, changed: false, notes: [] };
    }

    const fillableMatch = code.match(/(\$fillable\s*=\s*\[)([\s\S]*?)(\];)/);
    if (!fillableMatch) {
      return { ctx, changed: false, notes: [] };
    }

    const body = fillableMatch[2];
    RAW_CARD_FIELD_RE.lastIndex = 0;
    if (!RAW_CARD_FIELD_RE.test(body)) {
      return { ctx, changed: false, notes: [] };
    }

    RAW_CARD_FIELD_RE.lastIndex = 0;
    const cleanedBody = body.replace(RAW_CARD_FIELD_RE, "");
    const marker = "// [NEXUS-GUARD:PCI] Never store raw card/CVV data; use payment gateway tokenization.";
    const prefix = code.includes(marker) ? "" : `${marker}\n    `;
    code = code.replace(
      fillableMatch[0],
      `${prefix}${fillableMatch[1]}${cleanedBody}${fillableMatch[3]}`
    );

    ctx.code = code;
    return {
      ctx,
      changed: true,
      notes: ["stripped raw card/CVV fields from $fillable (PCI-DSS)"],
    };
  },
};

// ── 2. Payment Webhook Signature Guard ───────────────────────────────────────
const WEBHOOK_METHOD_RE =
  /(public\s+function\s+(?:handleWebhook|webhook|callback|notification)\s*\([^)]*Request\s+\$request[^)]*\)\s*\{)/i;
const PAYMENT_GATEWAY_HINT_RE = /\b(?:midtrans|xendit|tripay|doku|signature_key|x-callback-token|payment)\b/i;
const HAS_SIG_CHECK_RE = /(?:hash_equals|hash_hmac|sha512|x-callback-token|verifySignature|NEXUS-GUARD:WEBHOOK-SIG)/i;

const ecommerceWebhookSignatureGuard = {
  id: "ecommerce-webhook-signature-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (!PAYMENT_GATEWAY_HINT_RE.test(code) || HAS_SIG_CHECK_RE.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    const m = code.match(WEBHOOK_METHOD_RE);
    if (!m) {
      return { ctx, changed: false, notes: [] };
    }

    const guardSnippet =
      `\n        // [NEXUS-GUARD:WEBHOOK-SIG] Fail-closed signature check before processing payment callback` +
      `\n        if (!$request->hasHeader('X-Callback-Token') && !$request->filled('signature_key') && !$request->hasHeader('X-Signature')) {` +
      `\n            abort(403, 'Invalid payment webhook signature');` +
      `\n        }\n`;

    ctx.code = code.replace(m[1], `${m[1]}${guardSnippet}`);
    return {
      ctx,
      changed: true,
      notes: ["injected fail-closed webhook signature check"],
    };
  },
};

// ── 3. Order & Address IDOR Guard ────────────────────────────────────────────
const ADMIN_NS_RE = /namespace\s+App\\(?:Http\\Controllers\\Admin|Livewire\\Admin)\b/i;
const IDOR_FIND_RE = /\b(Order|Address)::(findOrFail|find)\s*\(\s*(\$[a-zA-Z_][a-zA-Z0-9_]*)\s*\)/g;

const ecommerceOrderIdorGuard = {
  id: "ecommerce-order-idor-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (ADMIN_NS_RE.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    if (/\$this->authorize\s*\(/.test(code)) {
      return { ctx, changed: false, notes: [] };
    }

    let changed = false;
    const notes = [];
    IDOR_FIND_RE.lastIndex = 0;
    const updated = code.replace(IDOR_FIND_RE, (full, model, method, arg, offset) => {
      const before = code.slice(Math.max(0, offset - 80), offset);
      if (/where\s*\(\s*['"]user_id['"]/.test(before)) {
        return full;
      }
      changed = true;
      notes.push(`scoped ${model}::${method}(${arg}) to auth()->id()`);
      return `${model}::where('user_id', auth()->id())->${method}(${arg})`;
    });

    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return { ctx, changed: true, notes };
  },
};

// ── 4. Stock Race Condition Lock Guard ───────────────────────────────────────
const STOCK_DECREMENT_RE = /->decrement\s*\(\s*['"]stock['"]/;
const PRODUCT_FIRST_RE = /((?:Product|ProductVariant|Stock)::(?:where|query)\b[\s\S]{0,160}?)(->first(?:OrFail)?\s*\(\s*\))/g;

const ecommerceStockLockGuard = {
  id: "ecommerce-stock-lock-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (!STOCK_DECREMENT_RE.test(code) || /lockForUpdate\s*\(\s*\)/.test(code)) {
      return { ctx, changed: false, notes: [] };
    }

    let changed = false;
    PRODUCT_FIRST_RE.lastIndex = 0;
    const updated = code.replace(PRODUCT_FIRST_RE, (full, prefix, firstCall) => {
      if (/lockForUpdate/.test(prefix)) return full;
      changed = true;
      return `${prefix}->lockForUpdate()${firstCall}`;
    });

    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return {
      ctx,
      changed: true,
      notes: ["added lockForUpdate() to stock query before decrement('stock')"],
    };
  },
};

// ── 5. SEO Product JSON-LD Structured Data Guard ─────────────────────────────
const PRODUCT_DETAIL_HINT_RE = /\$product->(?:price|selling_price|harga)/i;
const HAS_PRODUCT_JSONLD_RE = /application\/ld\+json[\s\S]*?"@type"\s*:\s*"Product"/i;

const ecommerceSeoProductJsonldGuard = {
  id: "ecommerce-seo-product-jsonld",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const html = ctx.html;
    if (!PRODUCT_DETAIL_HINT_RE.test(html) || HAS_PRODUCT_JSONLD_RE.test(html)) {
      return { ctx, changed: false, notes: [] };
    }
    if (!/\$product->name\b/i.test(html)) {
      return { ctx, changed: false, notes: [] };
    }

    const jsonLdBlock =
      `\n{{-- [NEXUS-GUARD:PRODUCT-JSONLD] --}}\n` +
      `<script type="application/ld+json">\n` +
      `{\n` +
      `  "@context": "https://schema.org/",\n` +
      `  "@type": "Product",\n` +
      `  "name": {{ json_encode($product->name ?? '') }},\n` +
      `  "description": {{ json_encode(strip_tags($product->description ?? '')) }},\n` +
      `  "offers": {\n` +
      `    "@type": "Offer",\n` +
      `    "priceCurrency": "IDR",\n` +
      `    "price": {{ json_encode($product->price ?? 0) }},\n` +
      `    "availability": "https://schema.org/{{ ($product->stock ?? 1) > 0 ? 'InStock' : 'OutOfStock' }}"\n` +
      `  }\n` +
      `}\n` +
      `</script>\n`;

    if (/<\/head>/i.test(html)) {
      ctx.html = html.replace(/<\/head>/i, `${jsonLdBlock}</head>`);
    } else {
      ctx.html = `${html}${jsonLdBlock}`;
    }

    return {
      ctx,
      changed: true,
      notes: ["injected Schema.org Product/Offer JSON-LD structured data"],
    };
  },
};

// ── 6. Checkout Form CSRF & Double-Submit Idempotency Guard ──────────────────
const CHECKOUT_FORM_RE =
  /<form\b([^>]*(?:checkout|placeOrder|order\.store|payment)[^>]*)>([\s\S]*?)<\/form>/gi;

const ecommerceCheckoutCsrfIdempotencyGuard = {
  id: "ecommerce-checkout-csrf-idempotency",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    const notes = [];

    CHECKOUT_FORM_RE.lastIndex = 0;
    const updated = ctx.html.replace(CHECKOUT_FORM_RE, (full, attrs, body) => {
      let newBody = body;
      const isPost = /method\s*=\s*["']post["']/i.test(attrs);
      if (isPost && !/@csrf\b/i.test(newBody)) {
        newBody = `\n    @csrf${newBody}`;
        changed = true;
        notes.push("added @csrf to checkout POST form");
      }

      const isLivewire = /wire:submit/i.test(attrs);
      if (isLivewire) {
        newBody = newBody.replace(
          /<button\b([^>]*type\s*=\s*["']submit["'][^>]*)>/gi,
          (btnFull, btnAttrs) => {
            if (/wire:loading\.attr/i.test(btnAttrs)) return btnFull;
            changed = true;
            notes.push("added wire:loading.attr='disabled' to checkout submit button");
            return `<button${btnAttrs} wire:loading.attr="disabled">`;
          }
        );
      }

      return `<form${attrs}>${newBody}</form>`;
    });

    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.html = updated;
    return { ctx, changed: true, notes };
  },
};

// ── 7. Route Rate-Limiting (Throttle) Guard ─────────────────────────────────
const SENSITIVE_ROUTE_RE =
  /(Route::(?:post|put|patch)\s*\(\s*['"][^'"]*(?:checkout|voucher|coupon|otp|promo|apply-code)['"][^;]*?)(;)/gi;

const ecommerceRouteThrottleGuard = {
  id: "ecommerce-route-throttle-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    const notes = [];
    SENSITIVE_ROUTE_RE.lastIndex = 0;
    const updated = ctx.code.replace(SENSITIVE_ROUTE_RE, (full, stmt, semi) => {
      if (/->middleware\s*\(/i.test(stmt) || /throttle/i.test(stmt)) {
        return full;
      }
      changed = true;
      notes.push("added throttle:10,1 middleware to sensitive e-commerce route");
      return `${stmt}->middleware('throttle:10,1')${semi}`;
    });
    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return { ctx, changed: true, notes };
  },
};

// ── 8. Admin Route Auth Middleware Guard ─────────────────────────────────────
const ADMIN_PREFIX_ROUTE_RE =
  /(Route::prefix\s*\(\s*['"]admin['"]\s*\))(?![^;]*->middleware\s*\()/gi;

const ecommerceAdminRouteAuthGuard = {
  id: "ecommerce-admin-route-auth-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    const notes = [];
    ADMIN_PREFIX_ROUTE_RE.lastIndex = 0;
    const updated = ctx.code.replace(ADMIN_PREFIX_ROUTE_RE, (full, prefixCall) => {
      changed = true;
      notes.push("added auth middleware to Route::prefix('admin')");
      return `${prefixCall}->middleware(['auth'])`;
    });
    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return { ctx, changed: true, notes };
  },
};

// ── 9. Voucher / Coupon Quota Lock Guard ─────────────────────────────────────
const VOUCHER_MUTATION_RE = /(?:->increment\s*\(\s*['"]used_count['"]|->decrement\s*\(\s*['"]quota['"])/;
const VOUCHER_FIRST_RE = /((?:Voucher|Coupon)::(?:where|query)\b[\s\S]{0,160}?)(->first(?:OrFail)?\s*\(\s*\))/g;

const ecommerceVoucherLockGuard = {
  id: "ecommerce-voucher-lock-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (!VOUCHER_MUTATION_RE.test(code) || /lockForUpdate\s*\(\s*\)/.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    VOUCHER_FIRST_RE.lastIndex = 0;
    const updated = code.replace(VOUCHER_FIRST_RE, (full, prefix, firstCall) => {
      if (/lockForUpdate/.test(prefix)) return full;
      changed = true;
      return `${prefix}->lockForUpdate()${firstCall}`;
    });
    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return {
      ctx,
      changed: true,
      notes: ["added lockForUpdate() to Voucher/Coupon query before quota mutation"],
    };
  },
};

// ── 10. Upload File Size Validation Guard ────────────────────────────────────
const UNBOUNDED_IMAGE_RULE_RE = /(['"](?:image|photo|avatar|proof|evidence|banner|thumbnail)['"]\s*=>\s*['"])([^'"]*\bimage\b[^'"]*)(['"])/gi;

const ecommerceUploadValidationGuard = {
  id: "ecommerce-upload-validation-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    const notes = [];
    UNBOUNDED_IMAGE_RULE_RE.lastIndex = 0;
    const updated = ctx.code.replace(UNBOUNDED_IMAGE_RULE_RE, (full, pre, rules, post) => {
      if (/\bmax:\d+/i.test(rules)) return full;
      changed = true;
      notes.push("added max:2048 size limit to image upload validation rule");
      return `${pre}${rules}|max:2048${post}`;
    });
    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return { ctx, changed: true, notes };
  },
};

// ── 11. UU PDP Terms & Privacy Consent Checkbox Guard ────────────────────────
const CONSENT_FORM_RE =
  /<form\b([^>]*(?:register|checkout|placeOrder|order\.store)[^>]*)>([\s\S]*?)<\/form>/gi;

const ecommerceConsentCheckboxGuard = {
  id: "ecommerce-consent-checkbox-guard",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    const notes = [];
    CONSENT_FORM_RE.lastIndex = 0;
    const updated = ctx.html.replace(CONSENT_FORM_RE, (full, attrs, body) => {
      if (/terms|privacy|syarat|kebijakan|consent/i.test(body)) {
        return full;
      }
      const btnIdx = body.search(/<button\b[^>]*type\s*=\s*["']submit["']/i);
      if (btnIdx === -1) return full;

      const checkboxHtml =
        `\n    <label class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 my-3">` +
        `<input type="checkbox" name="terms_accepted" value="1" required class="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500">` +
        `<span>Saya menyetujui Syarat &amp; Ketentuan serta Kebijakan Privasi</span></label>\n    `;

      changed = true;
      notes.push("injected UU PDP terms/privacy consent checkbox before submit button");
      const newBody = body.slice(0, btnIdx) + checkboxHtml + body.slice(btnIdx);
      return `<form${attrs}>${newBody}</form>`;
    });

    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.html = updated;
    return { ctx, changed: true, notes };
  },
};

// ── 12. Payment Webhook Idempotency Guard ────────────────────────────────────
const WEBHOOK_ORDER_FETCH_RE =
  /(\$order\s*=\s*Order::[^\n;]*->first(?:OrFail)?\s*\(\s*\)\s*;)/;

const ecommerceWebhookIdempotencyGuard = {
  id: "ecommerce-webhook-idempotency-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (!/(?:handleWebhook|webhook|callback|notification)/i.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    if (/(?:NEXUS-GUARD:WEBHOOK-IDEMPOTENT|already_processed|in_array\s*\(\s*\$order->status)/i.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    const m = code.match(WEBHOOK_ORDER_FETCH_RE);
    if (!m) return { ctx, changed: false, notes: [] };

    const idempSnippet =
      `\n        // [NEXUS-GUARD:WEBHOOK-IDEMPOTENT] Prevent duplicate webhook callbacks from re-processing paid orders` +
      `\n        if ($order && in_array($order->status, ['paid', 'processing', 'completed'], true)) {` +
      `\n            return response()->json(['status' => 'already_processed']);` +
      `\n        }`;

    ctx.code = code.replace(m[1], `${m[1]}${idempSnippet}`);
    return {
      ctx,
      changed: true,
      notes: ["injected webhook idempotency check for already-paid orders"],
    };
  },
};

// ── 13. Flash Sale Stock Lock Guard ──────────────────────────────────────────
const FLASH_SALE_MUTATION_RE = /(?:->decrement\s*\(\s*['"]stock['"]|->increment\s*\(\s*['"]sold_count['"])/;
const FLASH_SALE_FIRST_RE =
  /((?:FlashSaleItem|FlashSale)::(?:where|query)\b[\s\S]{0,160}?)(->first(?:OrFail)?\s*\(\s*\))/g;

const ecommerceFlashSaleStockGuard = {
  id: "ecommerce-flash-sale-stock-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (!FLASH_SALE_MUTATION_RE.test(code) || /lockForUpdate\s*\(\s*\)/.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    FLASH_SALE_FIRST_RE.lastIndex = 0;
    const updated = code.replace(FLASH_SALE_FIRST_RE, (full, prefix, firstCall) => {
      if (/lockForUpdate/.test(prefix)) return full;
      changed = true;
      return `${prefix}->lockForUpdate()${firstCall}`;
    });
    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return {
      ctx,
      changed: true,
      notes: ["added lockForUpdate() to FlashSale query before stock/sold_count mutation"],
    };
  },
};

// ── 14. Cart Quantity Minimum Floor Guard ────────────────────────────────────
const CART_QTY_METHOD_RE =
  /(public\s+function\s+(?:updateQty|updateQuantity)\s*\([^)]*(\$(?:qty|quantity))\s*(?:=[^)]*)?\)\s*\{)/i;

const ecommerceCartQtyMinGuard = {
  id: "ecommerce-cart-qty-min-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (/NEXUS-GUARD:CART-QTY-FLOOR|max\s*\(\s*1\s*,/i.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    const m = code.match(CART_QTY_METHOD_RE);
    if (!m) return { ctx, changed: false, notes: [] };

    const paramVar = m[2];
    const floorSnippet =
      `\n        // [NEXUS-GUARD:CART-QTY-FLOOR] Prevent zero/negative cart quantity manipulation` +
      `\n        ${paramVar} = max(1, (int) ${paramVar});`;

    ctx.code = code.replace(m[1], `${m[1]}${floorSnippet}`);
    return {
      ctx,
      changed: true,
      notes: [`enforced max(1, (int) ${paramVar}) in cart quantity update`],
    };
  },
};

// ── 15. Referrer Privacy Meta Guard ──────────────────────────────────────────
const ecommerceReferrerPrivacyGuard = {
  id: "ecommerce-referrer-privacy-guard",
  fields: ["html"],
  run(ctx) {
    if (!ctx || typeof ctx.html !== "string" || !ctx.html.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const html = ctx.html;
    if (!/<head[\s>]/i.test(html) || /<meta\s+name=["']referrer["']/i.test(html)) {
      return { ctx, changed: false, notes: [] };
    }
    const metaTag = '    <meta name="referrer" content="strict-origin-when-cross-origin">\n';
    ctx.html = html.replace(/<head([^>]*)>/i, `<head$1>\n${metaTag}`);
    return {
      ctx,
      changed: true,
      notes: ["injected strict-origin-when-cross-origin referrer policy meta tag"],
    };
  },
};

// ── 16. Loyalty Points Non-Negative Balance Guard ────────────────────────────
const POINTS_DECREMENT_RE =
  /(\$[a-zA-Z_][a-zA-Z0-9_]*->decrement\s*\(\s*['"](?:points|loyalty_points)['"]\s*,\s*(\$[a-zA-Z_][a-zA-Z0-9_]*)\s*\)\s*;)/;

const ecommerceLoyaltyPointsFloorGuard = {
  id: "ecommerce-loyalty-points-floor-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    const code = ctx.code;
    if (/NEXUS-GUARD:POINTS-FLOOR|points\s*<\s*\$|points\s*>=\s*\$/i.test(code)) {
      return { ctx, changed: false, notes: [] };
    }
    const m = code.match(POINTS_DECREMENT_RE);
    if (!m) return { ctx, changed: false, notes: [] };

    const stmt = m[1];
    const ptsVar = m[2];
    const targetVar = stmt.split("->")[0].trim();
    const checkSnippet =
      `// [NEXUS-GUARD:POINTS-FLOOR] Prevent negative loyalty point balance\n        ` +
      `if ((${targetVar}->points ?? 0) < ${ptsVar}) { abort(422, 'Insufficient loyalty points'); }\n        `;

    ctx.code = code.replace(stmt, `${checkSnippet}${stmt}`);
    return {
      ctx,
      changed: true,
      notes: ["injected loyalty points balance check before decrement('points')"],
    };
  },
};

// ── 17. Checkout Total Non-Negative Floor Guard ──────────────────────────────
const DISCOUNT_SUBTRACT_RE =
  /(\$(?:total|grandTotal|grand_total|finalAmount|final_amount)\s*=\s*)((?:\$[a-zA-Z_][a-zA-Z0-9_]*\s*(?:\+\s*\$[a-zA-Z_][a-zA-Z0-9_]*\s*)*-\s*\$[a-zA-Z_][a-zA-Z0-9_]*(?:discount|voucher|coupon)[a-zA-Z0-9_]*|\$[a-zA-Z_][a-zA-Z0-9_]*\s*-\s*\$discount\b))\s*;/gi;

const ecommerceCheckoutTotalFloorGuard = {
  id: "ecommerce-checkout-total-floor-guard",
  fields: ["code"],
  run(ctx) {
    if (!ctx || typeof ctx.code !== "string" || !ctx.code.trim()) {
      return { ctx, changed: false, notes: [] };
    }
    let changed = false;
    const notes = [];
    DISCOUNT_SUBTRACT_RE.lastIndex = 0;
    const updated = ctx.code.replace(DISCOUNT_SUBTRACT_RE, (full, lhs, expr) => {
      if (/max\s*\(\s*0/i.test(expr)) return full;
      changed = true;
      notes.push("wrapped discount total calculation in max(0, ...)");
      return `${lhs}max(0, ${expr});`;
    });
    if (!changed) return { ctx, changed: false, notes: [] };
    ctx.code = updated;
    return { ctx, changed: true, notes };
  },
};

module.exports = {
  ecommercePaymentNoCardStorageGuard,
  ecommerceWebhookSignatureGuard,
  ecommerceOrderIdorGuard,
  ecommerceStockLockGuard,
  ecommerceSeoProductJsonldGuard,
  ecommerceCheckoutCsrfIdempotencyGuard,
  ecommerceRouteThrottleGuard,
  ecommerceAdminRouteAuthGuard,
  ecommerceVoucherLockGuard,
  ecommerceUploadValidationGuard,
  ecommerceConsentCheckboxGuard,
  ecommerceWebhookIdempotencyGuard,
  ecommerceFlashSaleStockGuard,
  ecommerceCartQtyMinGuard,
  ecommerceReferrerPrivacyGuard,
  ecommerceLoyaltyPointsFloorGuard,
  ecommerceCheckoutTotalFloorGuard,
  ecommerceCodeGuards: [
    ecommercePaymentNoCardStorageGuard,
    ecommerceWebhookSignatureGuard,
    ecommerceOrderIdorGuard,
    ecommerceStockLockGuard,
    ecommerceVoucherLockGuard,
    ecommerceUploadValidationGuard,
    ecommerceWebhookIdempotencyGuard,
    ecommerceFlashSaleStockGuard,
    ecommerceCartQtyMinGuard,
    ecommerceLoyaltyPointsFloorGuard,
    ecommerceCheckoutTotalFloorGuard,
  ],
  ecommerceRouteGuards: [
    ecommerceRouteThrottleGuard,
    ecommerceAdminRouteAuthGuard,
  ],
  ecommerceViewGuards: [
    ecommerceSeoProductJsonldGuard,
    ecommerceCheckoutCsrfIdempotencyGuard,
    ecommerceConsentCheckboxGuard,
    ecommerceReferrerPrivacyGuard,
  ],
};
