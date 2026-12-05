"use strict";

/**
 * 🧪 TDD & Benchmark Suite — Phases 1–4: NEXUS Native Security & Admin Engineering
 *
 * Cakupan:
 *  - Phase 1: D1 resource normalization, domain has_admin_panel detection, D2 legacy
 *             in-memory migration (security_policies & resources[]), blueprint guard & scanner.
 *  - Phase 2: Anti-package-leakage (Spatie/Filament/Breeze/Jetstream), Native Auth MVC,
 *             Hierarchy-aware route & controller authorization (zero FP on inherited middleware).
 *  - Phase 3: Contextual Blade MVC rules (Table 3.2), Filament UX parity, security audit,
 *             strict scoping on has_admin_panel: true (0 FP when false).
 *  - Phase 4: Static positive/negative fixtures, ScannerQualityBenchmark FP/FN thresholds,
 *             100% guard idempotency, and manifest contract validation.
 */

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const { normalizeResourceKey } = require("../../agent/core/guards/utils");
const {
  detectAdminPanelRequirement,
  buildDefaultAccessControl,
  normalizeAccessControl,
} = require("../../agent/core/blueprintHints");
const {
  blueprintAccessControlGuard,
  validateAccessControl,
} = require("../../agent/core/guards/blueprint");
const {
  detectPackageLeakage,
  antiPackageLeakageGuard,
  nativeAuthMvcGuard,
  adminBladeMvcGuard,
} = require("../../agent/core/guards/security");
const {
  analyzeAdminRouteProtection,
  hierarchyRouteAuthGuard,
} = require("../../agent/core/guards/route");
const {
  formA11yErrorFeedbackGuard,
  securityOwaspHardeningGuard,
} = require("../../agent/core/guards/web-quality");
const blueprintScanner = require("../../agent/tools/scanners/blueprint-scanner");
const adminMvcAuditor = require("../../agent/tools/scanners/admin-mvc-auditor");
const cyberScanner = require("../../agent/tools/scanners/cyber-security");
const {
  evaluateScannerFixtures,
} = require("../../agent/core/evaluation/ScannerQualityBenchmark");
const {
  validateAllManifestContracts,
} = require("../../agent/core/ManifestContractValidator");
const validateScannerManifest = require("../../agent/tools/scanners/validate-manifest");

let pass = 0;
let fail = 0;
function check(label, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ✅ ${label}`);
  } else {
    fail++;
    console.error(`  ❌ ${label}${detail ? ` (${detail})` : ""}`);
  }
}

async function writeTree(rootDir, filesMap) {
  for (const [rel, content] of Object.entries(filesMap)) {
    const abs = path.join(rootDir, rel);
    await fs.ensureDir(path.dirname(abs));
    if (typeof content === "string") {
      await fs.writeFile(abs, content, "utf8");
    } else {
      await fs.writeJson(abs, content, { spaces: 2 });
    }
  }
}

function makeCleanAdminProjectFiles(bp) {
  return {
    "NEXUS_BLUEPRINT.json": bp,
    "composer.json": {
      name: "nexus/native-admin-app",
      require: { php: "^8.3", "laravel/framework": "^13.0" },
    },
    "app/Models/User.php": `<?php
namespace App\\Models;
use Illuminate\\Foundation\\Auth\\User as Authenticatable;
class User extends Authenticatable {
    protected $fillable = ['name', 'email', 'password', 'role'];
    public function canAccessAdminPanel(): bool {
        return in_array($this->role, ['admin', 'staff'], true);
    }
}`,
    "app/Models/Order.php": `<?php
namespace App\\Models;
use Illuminate\\Database\\Eloquent\\Model;
class Order extends Model {
    protected $fillable = ['user_id', 'order_number', 'status', 'total'];
    public function customer() { return $this->belongsTo(User::class, 'user_id'); }
}`,
    "app/Http/Requests/StoreOrderRequest.php": `<?php
namespace App\\Http\\Requests;
use Illuminate\\Foundation\\Http\\FormRequest;
class StoreOrderRequest extends FormRequest {
    public function rules(): array {
        return ['order_number' => 'required|string', 'total' => 'required|numeric'];
    }
}`,
    "app/Http/Controllers/AuthController.php": `<?php
namespace App\\Http\\Controllers;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Auth;
class AuthController extends Controller {
    public function login(Request $request) {
        $creds = $request->validate(['email' => 'required|email', 'password' => 'required']);
        if (Auth::attempt($creds)) {
            $request->session()->regenerate();
            // NEXUS-ROLE-REDIRECT
            if (in_array(Auth::user()->role ?? '', ['admin', 'staff'], true)) {
                return redirect()->intended('/admin/dashboard');
            }
            return redirect()->intended('/dashboard');
        }
        return back()->withErrors(['email' => 'Invalid credentials']);
    }
}`,
    "app/Http/Controllers/Admin/AdminOrderController.php": `<?php
namespace App\\Http\\Controllers\\Admin;
use App\\Http\\Controllers\\Controller;
use App\\Http\\Requests\\StoreOrderRequest;
use App\\Models\\Order;
use Illuminate\\Http\\Request;
class AdminOrderController extends Controller {
    public function __construct() {
        $this->middleware(['auth', 'role:admin,staff']);
    }
    public function index() {
        $orders = Order::with(['customer'])->paginate(15);
        return view('admin.orders.index', compact('orders'));
    }
    public function create() {
        return view('admin.orders.form');
    }
    public function store(StoreOrderRequest $request) {
        $this->authorize('create', Order::class);
        Order::create($request->validated());
        return redirect()->route('admin.orders.index');
    }
    public function update(StoreOrderRequest $request, Order $order) {
        $this->authorize('update', $order);
        $order->update($request->validated());
        return redirect()->route('admin.orders.index');
    }
    public function destroy(Order $order) {
        $this->authorize('delete', $order);
        $order->delete();
        return redirect()->route('admin.orders.index');
    }
}`,
    "routes/web.php": `<?php
use App\\Http\\Controllers\\AuthController;
use App\\Http\\Controllers\\Admin\\AdminOrderController;
use Illuminate\\Support\\Facades\\Route;

Route::get('/', fn() => view('welcome'))->name('home');
Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:5,1')->name('login');
Route::get('/dashboard', fn() => view('dashboard'))->middleware('auth')->name('dashboard');

Route::prefix('admin')->middleware(['auth', 'role:admin,staff'])->group(function () {
    Route::get('/dashboard', fn() => view('admin.dashboard'))->name('admin.dashboard');
    Route::get('/orders', [AdminOrderController::class, 'index'])->name('admin.orders.index');
    Route::get('/orders/create', [AdminOrderController::class, 'create'])->name('admin.orders.create');
    Route::post('/orders', [AdminOrderController::class, 'store'])->name('admin.orders.store');
});`,
    "resources/views/layouts/admin.blade.php": `<!DOCTYPE html>
<html lang="en">
<head><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Admin</title></head>
<body>
<aside class="sidebar">
  <a href="{{ route('admin.dashboard') }}" class="{{ request()->routeIs('admin.dashboard') ? 'active' : '' }}">Dashboard</a>
  <a href="{{ route('admin.orders.index') }}" class="{{ request()->routeIs('admin.orders.*') ? 'active' : '' }}">Orders</a>
</aside>
<header class="topbar"><nav aria-label="Breadcrumb" class="breadcrumb">Admin / Orders</nav></header>
<main>@yield('content')</main>
</body>
</html>`,
    "resources/views/admin/dashboard.blade.php": `@extends('layouts.admin')
@section('content')
<div class="grid grid-cols-3 gap-4">
  <div class="kpi-card">Total Orders: {{ $stats['total'] ?? 0 }}</div>
</div>
<div class="recent-orders"><h3>Recent Orders</h3></div>
@endsection`,
    "resources/views/admin/orders/index.blade.php": `@extends('layouts.admin')
@section('content')
<form method="GET" action="{{ route('admin.orders.index') }}">
  <input type="text" name="search" placeholder="Search orders..." />
</form>
<table>
  <tbody>
  @forelse($orders as $order)
    <tr>
      <td>{{ $order->customer->name }}</td>
      <td><span class="badge rounded-full">{{ $order->status }}</span></td>
      <td>
        <a href="{{ route('admin.orders.create') }}">View</a>
        <button type="button" onclick="confirm('Delete?')">Delete</button>
      </td>
    </tr>
  @empty
    <tr><td colspan="3">No orders. <a href="{{ route('admin.orders.create') }}">Create Order</a></td></tr>
  @endforelse
  </tbody>
</table>
{{ $orders->links() }}
<div>{!! nl2br(e($note ?? '')) !!}</div>
@endsection`,
    "resources/views/admin/orders/form.blade.php": `@extends('layouts.admin')
@section('content')
<div class="rounded-2xl shadow-sm border bg-white p-6">
  <form method="POST" action="{{ route('admin.orders.store') }}" class="grid grid-cols-1 md:grid-cols-2 gap-4">
    @csrf
    <div>
      <label for="order_number">Order Number</label>
      <input id="order_number" type="text" name="order_number" value="{{ old('order_number') }}" />
      @error('order_number') <p>{{ $message }}</p> @enderror
    </div>
    <div>
      <label for="total">Total</label>
      <input id="total" type="number" name="total" value="{{ old('total') }}" />
      @error('total') <p>{{ $message }}</p> @enderror
    </div>
    <div>
      <label for="optional_memo">Memo (optional, unvalidated)</label>
      <input id="optional_memo" type="text" name="optional_memo" value="{{ old('optional_memo') }}" />
    </div>
    <button type="submit">Simpan</button>
    <a href="{{ route('admin.orders.index') }}">Batal</a>
  </form>
</div>
@endsection`,
  };
}

async function run() {
  console.log("🛡️  NativeAdminSecurity TDD & Benchmark Suite (Phases 1–4)...");

  // ── PHASE 1: Blueprint Access Control & RoleClass ──────────────────────────
  console.log("\n📦 Phase 1 — D1, D2, Domain Detection, Guard & Scanner...");
  check("D1: Order -> orders", normalizeResourceKey("Order", ["User", "Order"]) === "orders");
  check("D1: OrderItem -> order_items", normalizeResourceKey("OrderItem", ["OrderItem"]) === "order_items");
  check("D1: order-items -> order_items", normalizeResourceKey("order-items", ["OrderItem"]) === "order_items");
  check("D1: Category -> categories", normalizeResourceKey("Category", ["Category"]) === "categories");
  check("D1: * -> *", normalizeResourceKey("*", ["Order"]) === "*");

  check("Domain ecommerce -> has_admin_panel=true", detectAdminPanelRequirement("toko-online-ecommerce", "Online shop") === true);
  check("Domain cms -> has_admin_panel=true", detectAdminPanelRequirement("blog-cms-platform", "Content management") === true);
  check("Domain booking -> has_admin_panel=true", detectAdminPanelRequirement("hotel-booking-system", "Reservations") === true);
  check("Domain saas -> has_admin_panel=true", detectAdminPanelRequirement("saas-billing-platform", "Multi-tenant") === true);
  check("Domain static landing -> has_admin_panel=false", detectAdminPanelRequirement("static-landing-page", "Portfolio landing") === false);
  check("Domain utility -> has_admin_panel=false", detectAdminPanelRequirement("calculator-app", "Unit converter") === false);
  check("Domain pure API -> has_admin_panel=false", detectAdminPanelRequirement("pure-api-gateway", "REST microservice", { routes: ["/api/v1/health"], livewire_components: [] }) === false);

  // D2 revised: legacy security_policies normalization (in-memory, non-mutating)
  const legacySecBp = {
    project_name: "ecommerce-shop",
    models: ["User", "Order", "Product"],
    schema: { User: { name: "string" }, Order: { total: "decimal" }, Product: { title: "string" } },
    security_policies: {
      roles: ["admin", "staff", "customer"],
      permissions: ["manage-orders"],
      middleware_map: { "/admin/*": ["auth", "role:admin"] },
    },
  };
  const snapLegacy = JSON.stringify(legacySecBp);
  const normSec = normalizeAccessControl(legacySecBp, "ecommerce-shop", "");
  check("D2 revisi: security_policies dinormalisasi in-memory tanpa mutasi input", JSON.stringify(legacySecBp) === snapLegacy && normSec.isLegacy === true && normSec.legacyFormat === "security_policies");
  check("D2 revisi: admin punya admin_panel:true & * all", normSec.accessControl.roles.admin.access.admin_panel === true && normSec.accessControl.roles.admin.scope["*"] === "all");
  check("D2 revisi: customer punya admin_panel:false & scope own", normSec.accessControl.roles.customer.access.admin_panel === false && normSec.accessControl.roles.customer.scope.orders === "own");

  // D2 resources: ["*", "Order", "OrderItem:own"]
  const legacyResBp = {
    project_name: "order-hub",
    models: ["User", "Order", "OrderItem"],
    resources: ["*", "Order", "OrderItem:own"],
  };
  const normRes = normalizeAccessControl(legacyResBp, "order-hub", "");
  check("D2 resources: '*' -> permissions * & scope all", normRes.accessControl.roles.user.scope["*"] === "all");
  check("D2 resources: 'Order' -> all actions & scope all", normRes.accessControl.roles.user.permissions.orders.length === 4 && normRes.accessControl.roles.user.scope.orders === "all");
  check("D2 resources: 'OrderItem:own' -> view/create/update & scope own", normRes.accessControl.roles.user.permissions.order_items.join(",") === "view,create,update" && normRes.accessControl.roles.user.scope.order_items === "own");

  // blueprintAccessControlGuard idempotency
  const guardBp = { project_name: "shop-ecommerce", models: ["User", "Order"], security_policies: { roles: ["admin", "customer"] } };
  const bpG1 = blueprintAccessControlGuard.run({ blueprint: guardBp });
  const bpG2 = blueprintAccessControlGuard.run({ blueprint: guardBp });
  check("blueprintAccessControlGuard: fix pass-1 & idempoten pass-2", bpG1.changed === true && bpG2.changed === false);
  check("validateAccessControl: tolak has_admin_panel:true tanpa role admin_panel:true", !validateAccessControl({
    models: ["User", "Order"],
    access_control: {
      has_admin_panel: true,
      admin_prefix: "/admin",
      roles: { user: { role: "user", access: { admin_panel: false }, permissions: { orders: ["view"] }, scope: { orders: "own" } } },
    },
  }).ok);
  check("validateAccessControl: tolak scope di luar all|own|assigned", !validateAccessControl({
    models: ["User", "Order"],
    access_control: {
      has_admin_panel: true,
      admin_prefix: "/admin",
      roles: { admin: { role: "admin", access: { admin_panel: true }, permissions: { orders: ["view"] }, scope: { orders: "global" } } },
    },
  }).ok);

  // blueprint-scanner emits legacy_access_control without mutating file
  const bpScanGaps = blueprintScanner.analyzeBlueprint(legacySecBp, "ecommerce-shop.json");
  check("blueprint-scanner: lapor legacy_access_control (WARNING)", bpScanGaps.some((g) => g.kind === "legacy_access_control" && g.severity === "WARNING"));

  // ── PHASE 2: Anti-Package-Leakage, Auth MVC, Hierarchy-Aware Route Guard ──
  console.log("\n🔐 Phase 2 — Anti-Package-Leakage, Auth MVC & Hierarchy Route Guard...");
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-phase234-"));
  try {
    const leakDir = path.join(tmpRoot, "leak-app");
    await writeTree(leakDir, {
      "composer.json": {
        require: {
          "laravel/framework": "^13.0",
          "spatie/laravel-permission": "^8.0",
          "filament/filament": "^3.0",
        },
        "require-dev": {
          "laravel/breeze": "^2.0",
          "laravel/jetstream": "^5.0",
        },
      },
      "composer.lock": {
        packages: [{ name: "spatie/laravel-permission" }, { name: "filament/filament" }],
        "packages-dev": [{ name: "laravel/breeze" }, { name: "laravel/jetstream" }],
      },
      "config/permission.php": "<?php return [];",
      "routes/auth.php": "<?php // breeze",
      "app/Filament/Resources/OrderResource.php": "<?php\nuse Filament\\Resources\\Resource;\nclass OrderResource extends Resource {}",
      "app/Models/User.php": "<?php\nuse Spatie\\Permission\\Traits\\HasRoles;\nclass User { use HasRoles; }",
      "resources/views/dashboard.blade.php": "<div>You're logged in! <x-filament::button>Go</x-filament::button> <a href=\"{{ route('profile.edit') }}\">Profile</a></div>",
    });

    const detectedLeaks = detectPackageLeakage(leakDir);
    const leakedPkgs = new Set(detectedLeaks.map((l) => l.pkg));
    check("detectPackageLeakage: tangkap semua 4 package terlarang", [
      "spatie/laravel-permission",
      "filament/filament",
      "laravel/breeze",
      "laravel/jetstream",
    ].every((p) => leakedPkgs.has(p)));
    check("detectPackageLeakage: tetap lapor walau ada di composer.json", detectedLeaks.some((l) => l.source === "composer.json") && detectedLeaks.some((l) => l.source === "composer.lock"));
    const cyberRes = await cyberScanner.scan(leakDir, { root: tmpRoot });
    check("cyber-security scanner: lapor forbidden-package-leakage CRITICAL", cyberRes.some((f) => f.severity === "CRITICAL" && /package terlarang/i.test(f.message)));

    // antiPackageLeakageGuard idempotency
    const aplCtx = {
      code: "<?php\nuse Spatie\\Permission\\Traits\\HasRoles;\nclass User {\n    use HasRoles;\n}",
      html: "<div>You're logged in!</div>",
      composerJson: JSON.stringify({ require: { "spatie/laravel-permission": "^8.0", "laravel/framework": "^13.0" } }),
    };
    const apl1 = antiPackageLeakageGuard.run(aplCtx);
    const apl2 = antiPackageLeakageGuard.run(apl1.ctx);
    check("antiPackageLeakageGuard: strip import/trait/composer/stub & idempoten", apl1.changed === true && !apl1.ctx.code.includes("Spatie\\Permission") && !apl1.ctx.composerJson.includes("spatie/laravel-permission") && !apl1.ctx.html.includes("You're logged in!") && apl2.changed === false);

    // nativeAuthMvcGuard idempotency & role redirect
    const authBp = {
      project_name: "shop-ecommerce",
      models: ["User", "Order"],
      access_control: buildDefaultAccessControl({ projectName: "shop-ecommerce", models: ["User", "Order"], hasAdminPanel: true }),
    };
    const authCtrlBad = `<?php
class AuthController extends Controller {
    public function login(Request $request) {
        if (Auth::attempt($request->only('email', 'password'))) {
            return redirect()->intended('/dashboard');
        }
    }
}`;
    const authRes1 = nativeAuthMvcGuard.run({ code: authCtrlBad, blueprint: authBp });
    const authRes2 = nativeAuthMvcGuard.run({ code: authRes1.ctx.code, blueprint: authBp });
    check("nativeAuthMvcGuard: suntik session()->regenerate() & role redirect /admin/dashboard + idempoten", authRes1.changed === true && authRes1.ctx.code.includes("session()->regenerate()") && authRes1.ctx.code.includes("/admin/dashboard") && authRes2.changed === false);

    // Hierarchy-aware route analysis (zero FP on inherited group & controller __construct)
    const protectedParentRoute = `<?php
Route::prefix('admin')->middleware(['auth', 'role:admin,staff'])->group(function () {
    Route::get('/orders', [AdminOrderController::class, 'index']);
    Route::post('/orders', [AdminOrderController::class, 'store']);
});`;
    const parentAnalysis = analyzeAdminRouteProtection({ routeCode: protectedParentRoute, blueprint: authBp });
    check("hierarchyRouteAuth: 0 FP saat terlindungi parent Route::prefix->middleware", parentAnalysis.findings.length === 0);

    const protectedCtrlRoute = `<?php
Route::prefix('admin')->group(function () {
    Route::get('/orders', [CtorProtectedController::class, 'index']);
});`;
    const ctorCtrl = `<?php
class CtorProtectedController extends Controller {
    public function __construct() {
        $this->middleware(['auth', 'role:admin,staff']);
    }
    public function index() {}
}`;
    const ctorAnalysis = analyzeAdminRouteProtection({
      routeCode: protectedCtrlRoute,
      blueprint: authBp,
      controllersMap: { "CtorProtectedController.php": ctorCtrl },
    });
    check("hierarchyRouteAuth: 0 FP saat terlindungi controller __construct()", ctorAnalysis.findings.length === 0);

    const authOnlyAdminRoute = `<?php
Route::prefix('admin')->middleware(['auth'])->group(function () {
    Route::get('/orders', [AdminOrderController::class, 'index']);
});`;
    const hr1 = hierarchyRouteAuthGuard.run({ code: authOnlyAdminRoute, blueprint: authBp });
    const hr2 = hierarchyRouteAuthGuard.run({ code: hr1.ctx.code, blueprint: authBp });
    check("hierarchyRouteAuthGuard: upgrade auth-only admin ke auth + role:admin,staff,customer? (admin,staff) & idempoten", hr1.changed === true && hr1.ctx.code.includes("role:admin,staff") && hr2.changed === false);

    const nonAdminBp = {
      project_name: "calculator-app",
      models: ["User", "Calculation"],
      access_control: buildDefaultAccessControl({ projectName: "calculator-app", models: ["User", "Calculation"], hasAdminPanel: false }),
    };
    const hrNonAdmin = hierarchyRouteAuthGuard.run({ code: authOnlyAdminRoute, blueprint: nonAdminBp });
    check("hierarchyRouteAuthGuard: skip bila has_admin_panel: false", hrNonAdmin.changed === false);

    // ── PHASE 3 & 4.1: Contextual Admin Blade MVC Guards & Auditor ─────────
    console.log("\n🎨 Phase 3 & 4.1 — Contextual Rules, Non-Admin 0-FP & Clean/Dirty Fixtures...");

    // Contextual @error in web-quality & adminBladeMvcGuard
    const formHtml = `<form method="POST" action="/admin/orders">
  <input type="text" name="order_number" />
  <input type="text" name="optional_note" />
</form>`;
    const ab1 = adminBladeMvcGuard.run({
      html: formHtml,
      blueprint: authBp,
      relPath: "resources/views/admin/orders/form.blade.php",
      validatedFields: ["order_number"],
    });
    const ab2 = adminBladeMvcGuard.run({
      html: ab1.ctx.html,
      blueprint: authBp,
      relPath: "resources/views/admin/orders/form.blade.php",
      validatedFields: ["order_number"],
    });
    check("adminBladeMvcGuard: @error hanya untuk validated field (order_number), tidak optional_note", ab1.changed === true && ab1.ctx.html.includes("@error('order_number')") && !ab1.ctx.html.includes("@error('optional_note')") && ab1.ctx.html.includes("old('order_number')") && ab1.ctx.html.includes("@csrf") && ab2.changed === false);

    const abNonAdmin = adminBladeMvcGuard.run({
      html: formHtml,
      blueprint: nonAdminBp,
      relPath: "resources/views/admin/orders/form.blade.php",
      validatedFields: ["order_number"],
    });
    check("adminBladeMvcGuard: no-op bila has_admin_panel: false", abNonAdmin.changed === false);

    const safeHtmlBlade = `<div>{!! nl2br(e($notes)) !!} {!! clean($body) !!} {!! $slot !!}</div>`;
    const owaspSafe = securityOwaspHardeningGuard.run({ html: safeHtmlBlade });
    check("securityOwaspHardeningGuard: tidak memblokir helper aman nl2br(e()) / clean() / $slot", owaspSafe.changed === false);

    // Clean admin project fixture (Positive) -> 0 findings!
    const cleanAdminDir = path.join(tmpRoot, "clean-admin");
    await writeTree(cleanAdminDir, makeCleanAdminProjectFiles(authBp));
    const cleanAudit = await adminMvcAuditor.analyzeAdminMvc(cleanAdminDir, { root: tmpRoot });
    check("Positive fixture (Filament-parity clean admin MVC) -> 0 temuan", cleanAudit.findings.length === 0, JSON.stringify(cleanAudit.findings.map((f) => f.kind)));

    // Non-admin project fixture (Negative admin scope) -> 0 findings!
    const nonAdminDir = path.join(tmpRoot, "non-admin-calc");
    await writeTree(nonAdminDir, {
      "NEXUS_BLUEPRINT.json": nonAdminBp,
      "composer.json": { require: { "laravel/framework": "^13.0" } },
      "routes/web.php": "<?php\nRoute::get('/', fn() => view('welcome'));",
      "resources/views/admin/legacy.blade.php": "<form method=\"POST\"><input name=\"x\">{!! $raw !!}</form>",
    });
    const nonAdminAudit = await adminMvcAuditor.analyzeAdminMvc(nonAdminDir, { root: tmpRoot });
    check("Non-admin fixture (has_admin_panel: false) -> 0 temuan (0% FP)", nonAdminAudit.active === false && nonAdminAudit.findings.length === 0);

    // Dirty admin project fixture (Negative) -> catches all expected defects
    const dirtyAdminDir = path.join(tmpRoot, "dirty-admin");
    await writeTree(dirtyAdminDir, {
      "NEXUS_BLUEPRINT.json": authBp,
      "composer.json": {
        require: {
          "laravel/framework": "^13.0",
          "spatie/laravel-permission": "^8.0",
        },
      },
      "app/Models/Order.php": "<?php\nnamespace App\\Models;\nclass Order extends Model {}",
      "app/Http/Requests/StoreOrderRequest.php": "<?php\nnamespace App\\Http\\Requests;\nclass StoreOrderRequest { public function rules(): array { return ['title' => 'required']; } }",
      "app/Http/Controllers/Admin/OrderController.php": `<?php
namespace App\\Http\\Controllers\\Admin;
use App\\Http\\Requests\\StoreOrderRequest;
class OrderController extends Controller {
    public function index() { $orders = Order::all(); return view('admin.orders.index', compact('orders')); }
    public function store(StoreOrderRequest $request) { Order::create($request->all()); }
}`,
      "routes/web.php": "<?php\nRoute::prefix('admin')->group(function () { Route::get('/orders', [OrderController::class, 'index']); });",
      "resources/views/layouts/admin.blade.php": "<html><body>@yield('content')</body></html>",
      "resources/views/admin/dashboard.blade.php": "<p>Welcome</p>",
      "resources/views/admin/orders/index.blade.php": `<table><tbody>@foreach($orders as $o)<tr><td>{{ $o->customer->name }}</td></tr>@endforeach</tbody></table><a href="{{ route('admin.missing.route') }}">X</a>{!! $rawXss !!}`,
      "resources/views/admin/orders/form.blade.php": `<form method="PUT" action="/admin/orders"><input type="text" name="title" /></form>`,
    });
    const dirtyAudit = await adminMvcAuditor.analyzeAdminMvc(dirtyAdminDir, { root: tmpRoot });
    const dirtyKinds = new Set(dirtyAudit.findings.map((f) => f.kind));
    for (const expectedKind of [
      "forbidden-package-leakage",
      "missing-admin-auth",
      "admin-mass-assignment",
      "admin-controller-missing-auth",
      "admin-missing-pagination",
      "admin-missing-eager-load",
      "admin-shell-incomplete",
      "admin-dead-route-link",
      "admin-dashboard-missing-kpi",
      "admin-table-missing-forelse-empty",
      "admin-table-missing-ux",
      "admin-form-missing-method",
      "admin-form-missing-csrf",
      "admin-form-missing-old",
      "admin-form-missing-error",
      "admin-form-missing-ux",
      "admin-unsafe-unescaped-blade",
    ]) {
      check(`Negative admin fixture deteksi '${expectedKind}'`, dirtyKinds.has(expectedKind));
    }

    // ── PHASE 4.3: ScannerQualityBenchmark FP/FN & Idempotency ─────────────
    console.log("\n📊 Phase 4.3 — ScannerQualityBenchmark FP/FN & 100% Guard Idempotency...");
    const benchmarkFixtures = [
      {
        name: "pos-clean-admin-mvc",
        expectedKinds: [],
        forbiddenKinds: ["missing-admin-auth", "missing-admin-role-middleware", "admin-mass-assignment", "admin-unsafe-unescaped-blade", "forbidden-package-leakage", "admin-shell-incomplete"],
        dir: cleanAdminDir,
      },
      {
        name: "neg-non-admin-skip",
        expectedKinds: [],
        forbiddenKinds: ["admin-form-missing-csrf", "admin-unsafe-unescaped-blade", "missing-admin-auth"],
        dir: nonAdminDir,
      },
      {
        name: "neg-package-leakage",
        expectedKinds: ["forbidden-package-leakage"],
        forbiddenKinds: [],
        dir: leakDir,
        blueprint: authBp,
      },
      {
        name: "neg-dirty-admin-mvc",
        expectedKinds: [
          "forbidden-package-leakage",
          "missing-admin-auth",
          "admin-mass-assignment",
          "admin-missing-pagination",
          "admin-form-missing-csrf",
          "admin-form-missing-error",
          "admin-unsafe-unescaped-blade",
        ],
        forbiddenKinds: [],
        dir: dirtyAdminDir,
      },
    ];

    const benchRes = await evaluateScannerFixtures(benchmarkFixtures, async (fx) => {
      if (fx.name === "neg-package-leakage") {
        // test both cyber-security & admin-mvc-auditor with authBp
        const r = await adminMvcAuditor.analyzeAdminMvc(fx.dir, { root: tmpRoot, blueprint: fx.blueprint });
        return r.findings;
      }
      const r = await adminMvcAuditor.analyzeAdminMvc(fx.dir, { root: tmpRoot });
      return r.findings;
    });
    console.log(`  📈 Benchmark Result: TP=${benchRes.tp}, FP=${benchRes.fp}, FN=${benchRes.fn}, precision=${benchRes.precision}, recall=${benchRes.recall}, fpRate=${benchRes.fpRate}, fnRate=${benchRes.fnRate}`);
    check("DoD Phase 4: fpRate <= 0.05", benchRes.fpRate <= 0.05);
    check("DoD Phase 4: fnRate <= 0.05", benchRes.fnRate <= 0.05);
    check("DoD Phase 4: precision >= 0.95 & recall >= 0.95", benchRes.precision >= 0.95 && benchRes.recall >= 0.95);

    // 100% Guard idempotency check across all new/updated guards
    const idempCases = [
      { name: "blueprint-access-control", guard: blueprintAccessControlGuard, ctx: { blueprint: { project_name: "cms-app", models: ["User", "Post"], resources: ["Post:own"] } } },
      { name: "anti-package-leakage", guard: antiPackageLeakageGuard, ctx: { code: "<?php\nuse Spatie\\Permission\\Traits\\HasRoles;\nclass User { use HasRoles; }", html: "<div>You're logged in!</div>" } },
      { name: "native-auth-mvc", guard: nativeAuthMvcGuard, ctx: { code: authCtrlBad, blueprint: authBp } },
      { name: "hierarchy-route-auth", guard: hierarchyRouteAuthGuard, ctx: { code: authOnlyAdminRoute, blueprint: authBp } },
      { name: "admin-blade-mvc", guard: adminBladeMvcGuard, ctx: { html: formHtml, blueprint: authBp, relPath: "resources/views/admin/orders/form.blade.php", validatedFields: ["order_number"] } },
      { name: "form-a11y-error-feedback", guard: formA11yErrorFeedbackGuard, ctx: { html: '<form><input type="email" name="email"></form>', validatedFields: ["email"] } },
      { name: "security-owasp-hardening", guard: securityOwaspHardeningGuard, ctx: { html: "<div>{!! $unsafe !!}</div>", code: "<?php\nOrder::create($request->all());" } },
    ];
    for (const ic of idempCases) {
      const p1 = ic.guard.run(JSON.parse(JSON.stringify(ic.ctx)));
      const p2 = ic.guard.run(p1.ctx);
      check(`Idempotensi 100%: ${ic.name} (pass-2 changed===false)`, p1.changed === true && p2.changed === false);
    }

    // ── PHASE 4.4: Manifest Contract Validation ────────────────────────────
    console.log("\n📜 Phase 4.4 — Validasi Manifest & Kontrak Runtime...");
    const scannerManifestErrors = validateScannerManifest();
    check("validate-manifest.js hijau", scannerManifestErrors.length === 0, scannerManifestErrors.join("; "));
    const fullContracts = validateAllManifestContracts();
    check("ManifestContractValidator hijau", fullContracts.ok === true, fullContracts.errors.join("; "));
  } finally {
    await fs.remove(tmpRoot);
  }

  console.log(`\n📊 NativeAdminSecurity: ${pass} lulus, ${fail} gagal`);
  process.exit(fail > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
