/**
 * 🛡️ NEXUS Guards module (metrics plan #3)
 *
 * Semua guard deterministik Tinggal di folder ini dengan kontrak seragam:
 *   { id, fields?, run(ctx, host) -> { ctx, changed, notes } }
 *   detect   : guard memutuskan sendiri ada/tidaknya pekerjaan (changed=false
 *              bila bersih) — tanpa efek samping.
 *   fix      : memutas/mengembalikan ctx artefak yang sudah diperbaiki.
 *   idempoten: panggilan kedua di atas hasil pertama = no-op.
 *
 * GuardRunner adalah SATU-satunya pengatur urutan eksekusi + pencatat
 * telemetri frekuensi menyala (#4) ke logs/guard-telemetry/.
 * Pipeline utama: RECONCILE_LIVEWIRE (menggantikan langkah bernomor
 * 0/0.5/2.5/3/3.5/3.6/4 era lama ImplementationPhase).
 */

const path = require("path");

// Nama file = domain polos (pola scanner); kunci namespace ekspor dipertahankan
// (blueprintGuards, dst.) agar konsumen `Guards.routeGuards` tak tersentuh rename.
const GuardRunner = require("./GuardRunner");
const utils = require("./utils");
const registry = require("./registry");
const blueprintGuards = require("./blueprint");
const livewireGuards = require("./livewire");
const phpGuards = require("./php");
const routeGuards = require("./route");
const schemaGuards = require("./schema");
const seoGuards = require("./seo");
const viewGuards = require("./views");
const crudRules = require("./crud-rules");
const consolidationGuards = require("./consolidation");
const webQualityGuards = require("./web-quality");
const ecommerceGuards = require("./ecommerce");
const securityGuards = require("./security");

/**
 * FIX#42b — MERGE GUARD HASIL HARNESS KE PIPELINE EKSEKUSI.
 *
 * `harness adopt --apply` menulis agent/core/guards/generated/<id>.js + satu
 * entri manifest { pipeline, file: "generated/<id>.js", kind: "guard", enabled }.
 * Tanpa langkah ini, guard itu HANYA hidup di metadata registry (dipakai probe
 * redundansi) dan tak pernah menyapu kode nyata — adopsi jadi kosmetik. Di sini
 * guard manifest yang file-nya di bawah `generated/` dimuat lalu DIAPPEND ke
 * array pipeline yang namanya cocok, sehingga ExecutionPhase/ImplementationPhase
 * menjalankannya. Fail-soft + hormati saklar registry.isEnabled (nol guard
 * generated = array identik persis seperti sebelum merge / byte-identik).
 *
 * HANYA file `generated/*` yang di-merge — guard domain statis (livewire.js,
 * views.js, dst.) tetap datang dari ekspor aslinya, bukan dari manifest.
 */
function loadGeneratedGuard(entry) {
  try {
    const mod = require(path.join(__dirname, entry.file));
    for (const v of Object.values(mod || {})) {
      if (
        v &&
        typeof v === "object" &&
        v.id === entry.id &&
        typeof v.run === "function"
      ) {
        return v;
      }
    }
  } catch {
    /* modul generated tak terbaca -> diperlakukan tidak ada (jangan jatuhkan pipeline) */
  }
  return null;
}

function generatedFor(pipelineName, entries) {
  const out = [];
  const list = entries || registry.list();
  try {
    for (const entry of list) {
      if (!entry || entry.kind === "function") continue;
      if (entry.pipeline !== pipelineName) continue;
      if (!registry.isEnabled(entry.id)) continue;
      if (!/^generated[\\/]/.test(String(entry.file || ""))) continue;
      const g = loadGeneratedGuard(entry);
      if (g) out.push(g);
    }
  } catch {
    /* registry bermasalah -> pipeline statis utuh, tanpa guard generated */
  }
  return out;
}

const recLw = [...livewireGuards.reconcileGuards];
const tailIdx = recLw.findIndex((g) => g.id === "blade-null-safe-reads");
const RECONCILE_LIVEWIRE =
  tailIdx !== -1
    ? [
        ...recLw.slice(0, tailIdx),
        webQualityGuards.livewireActionLoadingGuard,
        webQualityGuards.livewirePaginationTailwindGuard,
        webQualityGuards.backendImageWebpConvertGuard,
        ecommerceGuards.ecommerceStockLockGuard,
        ecommerceGuards.ecommerceOrderIdorGuard,
        ecommerceGuards.ecommerceCartQtyMinGuard,
        ...recLw.slice(tailIdx),
        ...generatedFor("RECONCILE_LIVEWIRE"),
      ]
    : [
        ...recLw,
        webQualityGuards.livewireActionLoadingGuard,
        webQualityGuards.livewirePaginationTailwindGuard,
        webQualityGuards.backendImageWebpConvertGuard,
        ecommerceGuards.ecommerceStockLockGuard,
        ecommerceGuards.ecommerceOrderIdorGuard,
        ecommerceGuards.ecommerceCartQtyMinGuard,
        ...generatedFor("RECONCILE_LIVEWIRE"),
      ];
const VIEW_PIPELINE = [
  ...viewGuards.viewGuards,
  webQualityGuards.responsiveViewportGuard,
  webQualityGuards.buttonInteractiveGuard,
  webQualityGuards.crudFormHygieneGuard,
  webQualityGuards.imageA11yPerformanceGuard,
  webQualityGuards.externalLinksSecurityGuard,
  webQualityGuards.alpineLivewireUxGuard,
  webQualityGuards.formA11yErrorFeedbackGuard,
  webQualityGuards.securityOwaspHardeningGuard,
  ecommerceGuards.ecommerceSeoProductJsonldGuard,
  ecommerceGuards.ecommerceCheckoutCsrfIdempotencyGuard,
  ecommerceGuards.ecommerceConsentCheckboxGuard,
  ecommerceGuards.ecommerceReferrerPrivacyGuard,
  securityGuards.antiPackageLeakageGuard,
  securityGuards.nativeAuthMvcGuard,
  securityGuards.adminBladeMvcGuard,
  ...generatedFor("VIEW_PIPELINE"),
];
const CRUD_CONSOLIDATION = [
  ...consolidationGuards.consolidationGuards,
  webQualityGuards.schemaDatabaseRulesGuard,
  webQualityGuards.routeCliSafetyGuard,
  webQualityGuards.securityOwaspHardeningGuard,
  webQualityGuards.backendImageWebpConvertGuard,
  securityGuards.antiPackageLeakageGuard,
  securityGuards.nativeAuthMvcGuard,
  ecommerceGuards.ecommercePaymentNoCardStorageGuard,
  ecommerceGuards.ecommerceWebhookSignatureGuard,
  ecommerceGuards.ecommerceOrderIdorGuard,
  ecommerceGuards.ecommerceStockLockGuard,
  ecommerceGuards.ecommerceVoucherLockGuard,
  ecommerceGuards.ecommerceUploadValidationGuard,
  ecommerceGuards.ecommerceWebhookIdempotencyGuard,
  ecommerceGuards.ecommerceFlashSaleStockGuard,
  ecommerceGuards.ecommerceLoyaltyPointsFloorGuard,
  ecommerceGuards.ecommerceCheckoutTotalFloorGuard,
  ...generatedFor("CRUD_CONSOLIDATION"),
];

module.exports = {
  GuardRunner,
  utils,
  registry,
  GUARD_MANIFEST: registry,
  blueprintGuards,
  livewireGuards,
  phpGuards,
  routeGuards,
  schemaGuards,
  seoGuards,
  viewGuards,
  crudRules,
  consolidationGuards,
  webQualityGuards,
  ecommerceGuards,
  securityGuards,
  BLUEPRINT_PLACEHOLDER: blueprintGuards.blueprintPlaceholderGuard,
  RECONCILE_LIVEWIRE,
  VIEW_PIPELINE,
  CRUD_CONSOLIDATION,
  SEO_HEAD: seoGuards.seoHeadDynamic,
  // bahan uji merge — dipakai TDD EscapeCorpus/guards.test.js
  generatedFor,
};
