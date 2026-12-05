"use strict";

const fs = require("fs-extra");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { antiPackageLeakageGuard } = require("../guards/security");

const DEFAULT_TEMPLATE = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "tests",
  "sandboxes",
  "laravel-fresh-template",
);

/**
 * 🛡️ Dynamic Security Harness (D3 — Phase 4.2)
 *
 * Menyiapkan salinan terisolasi proyek Laravel di temp directory (dengan symlink/junction
 * vendor read-only, SQLite :memory:, RefreshDatabase), menerapkan pola Native Auth MVC +
 * RoleClass tanpa Spatie/Filament/Breeze/Jetstream, dan menjalankan 10 skenario uji
 * keamanan dinamis via PHPUnit. Tidak pernah menyentuh proyek produksi atau template asli.
 */
async function prepareIsolatedLaravelProject(templatePath = DEFAULT_TEMPLATE) {
  if (!(await fs.pathExists(templatePath))) {
    throw new Error(`Laravel template not found: ${templatePath}`);
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-dyn-sec-"));
  const skipDirs = new Set([
    "vendor",
    "node_modules",
    ".git",
    ".phpunit.result.cache",
  ]);

  const entries = await fs.readdir(templatePath, { withFileTypes: true });
  for (const ent of entries) {
    if (skipDirs.has(ent.name)) continue;
    const src = path.join(templatePath, ent.name);
    const dst = path.join(tmpDir, ent.name);
    if (ent.isDirectory()) {
      await fs.copy(src, dst, {
        filter: (p) => {
          if (p.includes(`${path.sep}.git`) || p.endsWith(".log")) return false;
          try {
            if (fs.lstatSync(p).isSymbolicLink()) return false;
          } catch (_) {}
          return true;
        },
      });
    } else if (!ent.isSymbolicLink()) {
      await fs.copyFile(src, dst);
    }
  }

  // Junction / symlink vendor read-only to avoid copying hundreds of MBs
  const srcVendor = path.join(templatePath, "vendor");
  const dstVendor = path.join(tmpDir, "vendor");
  if (await fs.pathExists(srcVendor)) {
    fs.symlinkSync(
      srcVendor,
      dstVendor,
      process.platform === "win32" ? "junction" : "dir",
    );
  }

  // Strip forbidden Breeze/Spatie files & cached manifests from isolated copy
  await fs.remove(path.join(tmpDir, "routes", "auth.php"));
  await fs.remove(path.join(tmpDir, "app", "Http", "Controllers", "ProfileController.php"));
  await fs.remove(path.join(tmpDir, "app", "Http", "Controllers", "Auth"));
  await fs.remove(path.join(tmpDir, "database", "database.sqlite"));
  await fs.remove(path.join(tmpDir, "bootstrap", "cache", "packages.php"));
  await fs.remove(path.join(tmpDir, "bootstrap", "cache", "services.php"));
  const migDir = path.join(tmpDir, "database", "migrations");
  if (await fs.pathExists(migDir)) {
    for (const f of await fs.readdir(migDir)) {
      if (/permission|activity_log|media/i.test(f)) {
        await fs.remove(path.join(migDir, f));
      }
    }
  }
  // Prevent PackageManifest from auto-discovering forbidden vendor packages in isolated test
  await fs.ensureDir(path.join(tmpDir, "bootstrap", "cache"));
  await fs.writeFile(
    path.join(tmpDir, "bootstrap", "cache", "packages.php"),
    "<?php\n\nreturn [];\n",
    "utf8",
  );

  const composerPath = path.join(tmpDir, "composer.json");
  if (await fs.pathExists(composerPath)) {
    const rawComp = await fs.readFile(composerPath, "utf8");
    const cleaned = antiPackageLeakageGuard.run({
      composerJson: rawComp,
      stripComposer: true,
    });
    await fs.writeFile(composerPath, cleaned.ctx.composerJson, "utf8");
  }

  // Write pure Laravel Core + RoleClass + Auth MVC + OrderPolicy + 10-scenario Feature Test
  const files = {
    ".env": [
      "APP_NAME=NexusNativeApp",
      "APP_ENV=testing",
      "APP_KEY=base64:ZVeHNzCZs/UPKbRET+o3SmAZTlnUROd3tfDiPEaA518=",
      "APP_DEBUG=true",
      "APP_URL=http://localhost",
      "DB_CONNECTION=sqlite",
      "DB_DATABASE=:memory:",
      "SESSION_DRIVER=array",
      "CACHE_STORE=array",
      "QUEUE_CONNECTION=sync",
      "MAIL_MAILER=array",
      "BCRYPT_ROUNDS=4",
    ].join("\n") + "\n",

    "database/migrations/2026_01_01_000001_nexus_native_security_tables.php": `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration {
    public function up(): void
    {
        if (!Schema::hasColumn('users', 'role')) {
            Schema::table('users', function (Blueprint $table) {
                $table->string('role')->default('customer')->after('password');
            });
        }

        Schema::create('role_permissions', function (Blueprint $table) {
            $table->id();
            $table->string('role');
            $table->string('resource');
            $table->string('action');
            $table->boolean('allowed')->default(true);
            $table->timestamps();
            $table->unique(['role', 'resource', 'action']);
        });

        Schema::create('orders', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('assigned_to')->nullable()->constrained('users')->nullOnDelete();
            $table->string('title');
            $table->string('status')->default('pending');
            $table->decimal('total', 10, 2)->default(100.00);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('orders');
        Schema::dropIfExists('role_permissions');
    }
};
`,

    "app/Models/User.php": `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Factories\\HasFactory;
use Illuminate\\Foundation\\Auth\\User as Authenticatable;
use Illuminate\\Notifications\\Notifiable;

class User extends Authenticatable
{
    use HasFactory, Notifiable;

    // 'role' is intentionally NOT mass-assignable.
    protected $fillable = ['name', 'email', 'password'];

    protected $hidden = ['password', 'remember_token'];

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
        ];
    }

    public function canAccessAdminPanel(): bool
    {
        return in_array($this->role, ['admin', 'staff'], true);
    }
}
`,

    "app/Models/Order.php": `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class Order extends Model
{
    // 'status' and 'total' are intentionally excluded from $fillable to block mass-assignment escalation.
    protected $fillable = ['title', 'user_id', 'assigned_to'];

    public function customer()
    {
        return $this->belongsTo(User::class, 'user_id');
    }
}
`,

    "app/Security/RoleRegistry.php": `<?php

namespace App\\Security;

use Illuminate\\Support\\Facades\\DB;

/**
 * NEXUS Native RoleClass — evaluasi live tanpa cache kedaluwarsa.
 */
class RoleRegistry
{
    public const ADMIN_ROLES = ['admin', 'staff'];

    public static function canAccessAdminPanel(?string $role): bool
    {
        return in_array((string) $role, self::ADMIN_ROLES, true);
    }

    public static function allows(?string $role, string $resource, string $action): bool
    {
        if (!$role) {
            return false;
        }
        if ($role === 'admin') {
            return true;
        }

        // Always read live DB overrides first so permission revocations take effect immediately.
        $dbRow = DB::table('role_permissions')
            ->where('role', $role)
            ->where('resource', $resource)
            ->where('action', $action)
            ->first();

        if ($dbRow !== null) {
            return (bool) $dbRow->allowed;
        }

        $defaults = [
            'staff' => [
                'orders' => ['view', 'create', 'update'],
                'products' => ['view', 'update'],
            ],
            'customer' => [
                'orders' => ['view', 'create'],
            ],
        ];

        return in_array($action, $defaults[$role][$resource] ?? [], true);
    }

    public static function scopeFor(?string $role, string $resource): string
    {
        if ($role === 'admin') {
            return 'all';
        }
        if ($role === 'staff' && $resource === 'orders') {
            return 'assigned';
        }
        return 'own';
    }
}
`,

    "app/Http/Middleware/EnsureRoleAccess.php": `<?php

namespace App\\Http\\Middleware;

use App\\Security\\RoleRegistry;
use Closure;
use Illuminate\\Http\\Request;
use Symfony\\Component\\HttpFoundation\\Response;

class EnsureRoleAccess
{
    public function handle(Request $request, Closure $next, string $roles = '', string $permission = ''): Response
    {
        $user = $request->user();
        if (!$user) {
            return redirect('/login');
        }

        // Re-fetch fresh role from DB on every request (revoked role takes effect immediately).
        $freshUser = $user->fresh();
        $currentRole = $freshUser ? $freshUser->role : null;
        if (!$currentRole) {
            abort(403, 'Role removed or inactive.');
        }

        if ($roles !== '') {
            $allowedRoles = preg_split('/[|,]/', $roles) ?: [];
            $allowedRoles = array_map('trim', $allowedRoles);
            if (!in_array($currentRole, $allowedRoles, true)) {
                abort(403, 'Forbidden for role.');
            }
        }

        if ($permission !== '' && str_contains($permission, '.')) {
            [$resource, $action] = explode('.', $permission, 2);
            if (!RoleRegistry::allows($currentRole, $resource, $action)) {
                abort(403, 'Permission denied.');
            }
        }

        return $next($request);
    }
}
`,

    "app/Policies/OrderPolicy.php": `<?php

namespace App\\Policies;

use App\\Models\\Order;
use App\\Models\\User;
use App\\Security\\RoleRegistry;

class OrderPolicy
{
    public function view(User $user, Order $order): bool
    {
        $fresh = $user->fresh();
        $role = $fresh ? $fresh->role : null;
        if (!RoleRegistry::allows($role, 'orders', 'view')) {
            return false;
        }
        $scope = RoleRegistry::scopeFor($role, 'orders');
        if ($scope === 'all') {
            return true;
        }
        if ($scope === 'assigned') {
            return (int) $order->assigned_to === (int) $user->id;
        }
        return (int) $order->user_id === (int) $user->id;
    }

    public function update(User $user, Order $order): bool
    {
        $fresh = $user->fresh();
        $role = $fresh ? $fresh->role : null;
        if (!RoleRegistry::allows($role, 'orders', 'update')) {
            return false;
        }
        $scope = RoleRegistry::scopeFor($role, 'orders');
        if ($scope === 'all') {
            return true;
        }
        if ($scope === 'assigned') {
            return (int) $order->assigned_to === (int) $user->id;
        }
        return (int) $order->user_id === (int) $user->id;
    }

    public function delete(User $user, Order $order): bool
    {
        $fresh = $user->fresh();
        $role = $fresh ? $fresh->role : null;
        return RoleRegistry::allows($role, 'orders', 'delete');
    }
}
`,

    "app/Http/Controllers/AuthController.php": `<?php

namespace App\\Http\\Controllers;

use App\\Models\\User;
use App\\Security\\RoleRegistry;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Auth;
use Illuminate\\Support\\Facades\\Hash;

class AuthController extends Controller
{
    public function login(Request $request)
    {
        $creds = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        if (Auth::attempt($creds)) {
            $request->session()->regenerate();
            // NEXUS-ROLE-REDIRECT
            if (RoleRegistry::canAccessAdminPanel(Auth::user()->role ?? null)) {
                return redirect()->intended('/admin/dashboard');
            }
            return redirect()->intended('/dashboard');
        }

        return back()->withErrors(['email' => 'Invalid credentials'])->setStatusCode(422);
    }

    public function register(Request $request)
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'unique:users,email'],
            'password' => ['required', 'string', 'min:6'],
        ]);

        $user = User::create([
            'name' => $validated['name'],
            'email' => $validated['email'],
            'password' => Hash::make($validated['password']),
        ]);
        $user->role = 'customer';
        $user->save();

        return response()->json(['id' => $user->id, 'role' => $user->role], 201);
    }

    public function logout(Request $request)
    {
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        return redirect('/');
    }
}
`,

    "app/Http/Controllers/OrderController.php": `<?php

namespace App\\Http\\Controllers;

use App\\Models\\Order;
use Illuminate\\Foundation\\Auth\\Access\\AuthorizesRequests;
use Illuminate\\Http\\Request;

class OrderController extends Controller
{
    use AuthorizesRequests;

    public function show(Order $order)
    {
        $this->authorize('view', $order);
        return response()->json(['id' => $order->id, 'title' => $order->title]);
    }

    public function update(Request $request, Order $order)
    {
        $this->authorize('update', $order);
        $validated = $request->validate([
            'title' => ['required', 'string', 'max:150'],
        ]);
        // Uses fill($validated) only — status/total cannot be mass-assigned.
        $order->update($validated);
        return response()->json(['id' => $order->id, 'title' => $order->title, 'status' => $order->status, 'total' => $order->total]);
    }
}
`,

    "app/Http/Controllers/Admin/AdminOrderController.php": `<?php

namespace App\\Http\\Controllers\\Admin;

use App\\Http\\Controllers\\Controller;
use App\\Models\\Order;
use Illuminate\\Foundation\\Auth\\Access\\AuthorizesRequests;
use Illuminate\\Http\\Request;

class AdminOrderController extends Controller
{
    use AuthorizesRequests;

    public function dashboard()
    {
        return response()->json(['panel' => 'admin', 'orders_count' => Order::count()]);
    }

    public function show(Order $order)
    {
        $this->authorize('view', $order);
        return response()->json(['id' => $order->id, 'title' => $order->title]);
    }

    public function update(Request $request, Order $order)
    {
        $this->authorize('update', $order);
        $validated = $request->validate(['title' => ['required', 'string']]);
        $order->update($validated);
        return response()->json(['updated' => true, 'id' => $order->id]);
    }

    public function destroy(Order $order)
    {
        $this->authorize('delete', $order);
        $order->delete();
        return response()->json(['deleted' => true]);
    }
}
`,

    "app/Providers/AppServiceProvider.php": `<?php

namespace App\\Providers;

use App\\Models\\Order;
use App\\Policies\\OrderPolicy;
use Illuminate\\Support\\Facades\\Gate;
use Illuminate\\Support\\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void {}

    public function boot(): void
    {
        Gate::policy(Order::class, OrderPolicy::class);
    }
}
`,

    "routes/web.php": `<?php

use App\\Http\\Controllers\\Admin\\AdminOrderController;
use App\\Http\\Controllers\\AuthController;
use App\\Http\\Controllers\\OrderController;
use App\\Http\\Middleware\\EnsureRoleAccess;
use Illuminate\\Support\\Facades\\Route;

Route::get('/', fn () => response('home', 200))->name('home');
Route::get('/login', fn () => response('login', 200))->name('login');
Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:5,1')->name('login.post');
Route::post('/register', [AuthController::class, 'register'])->name('register.post');
Route::post('/logout', [AuthController::class, 'logout'])->middleware('auth')->name('logout');

Route::middleware('auth')->group(function () {
    Route::get('/dashboard', fn () => response('user-dashboard', 200))->name('dashboard');
    Route::get('/orders/{order}', [OrderController::class, 'show'])->name('orders.show');
    Route::put('/orders/{order}', [OrderController::class, 'update'])->name('orders.update');
});

Route::prefix('admin')->middleware(['auth', EnsureRoleAccess::class . ':admin|staff'])->group(function () {
    Route::get('/dashboard', [AdminOrderController::class, 'dashboard'])->name('admin.dashboard');
    Route::get('/users', fn () => response('users-admin', 200))
        ->middleware(EnsureRoleAccess::class . ':admin')
        ->name('admin.users.index');
    Route::get('/orders/{order}', [AdminOrderController::class, 'show'])->name('admin.orders.show');
    Route::put('/orders/{order}', [AdminOrderController::class, 'update'])
        ->middleware(EnsureRoleAccess::class . ':admin|staff,orders.update')
        ->name('admin.orders.update');
    Route::delete('/orders/{order}', [AdminOrderController::class, 'destroy'])
        ->middleware(EnsureRoleAccess::class . ':admin|staff,orders.delete')
        ->name('admin.orders.destroy');
});
`,

    "tests/TestCase.php": `<?php

namespace Tests;

use Illuminate\\Foundation\\Testing\\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    public function createApplication()
    {
        $base = dirname(__DIR__);
        $_ENV['APP_BASE_PATH'] = $base;
        $_SERVER['APP_BASE_PATH'] = $base;
        $app = require $base . '/bootstrap/app.php';
        $app->make(\\Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
        return $app;
    }
}
`,

    "tests/Feature/NexusSecurityMatrixTest.php": `<?php

namespace Tests\\Feature;

use App\\Models\\Order;
use App\\Models\\User;
use Illuminate\\Foundation\\Http\\Middleware\\PreventRequestForgery;
use Illuminate\\Foundation\\Testing\\RefreshDatabase;
use Illuminate\\Support\\Facades\\DB;
use Illuminate\\Support\\Facades\\Hash;
use Illuminate\\Support\\Facades\\RateLimiter;
use Tests\\TestCase;

class NexusSecurityMatrixTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $role, string $email): User
    {
        $u = new User([
            'name' => ucfirst($role),
            'email' => $email,
            'password' => Hash::make('secret123'),
        ]);
        $u->role = $role;
        $u->save();
        return $u;
    }

    public function test_01_customer_cannot_access_admin(): void
    {
        $customer = $this->makeUser('customer', 'cust@example.com');
        $this->actingAs($customer)->get('/admin/dashboard')->assertStatus(403);
    }

    public function test_02_staff_cannot_access_forbidden_resource_or_action(): void
    {
        $staff = $this->makeUser('staff', 'staff@example.com');
        $customer = $this->makeUser('customer', 'c2@example.com');
        $order = Order::create(['user_id' => $customer->id, 'assigned_to' => $staff->id, 'title' => 'Order #1']);

        // Staff lacks access to admin-only /admin/users and orders.delete
        $this->actingAs($staff)->get('/admin/users')->assertStatus(403);
        $this->actingAs($staff)->delete("/admin/orders/{$order->id}")->assertStatus(403);
    }

    public function test_03_idor_own_vs_assigned_scope(): void
    {
        $custA = $this->makeUser('customer', 'a@example.com');
        $custB = $this->makeUser('customer', 'b@example.com');
        $staffA = $this->makeUser('staff', 'sa@example.com');
        $staffB = $this->makeUser('staff', 'sb@example.com');

        $orderOfB = Order::create(['user_id' => $custB->id, 'assigned_to' => $staffB->id, 'title' => 'B Order']);
        $orderForStaffA = Order::create(['user_id' => $custA->id, 'assigned_to' => $staffA->id, 'title' => 'Assigned to A']);

        // Customer A cannot view Customer B's order (scope: own)
        $this->actingAs($custA)->get("/orders/{$orderOfB->id}")->assertStatus(403);
        // Staff A cannot view order assigned to Staff B (scope: assigned)
        $this->actingAs($staffA)->get("/admin/orders/{$orderOfB->id}")->assertStatus(403);
        // Staff A CAN view order assigned to Staff A
        $this->actingAs($staffA)->get("/admin/orders/{$orderForStaffA->id}")->assertStatus(200);
    }

    public function test_04_url_id_manipulation_enforces_authorization(): void
    {
        $custA = $this->makeUser('customer', 'u1@example.com');
        $custB = $this->makeUser('customer', 'u2@example.com');
        $orderB = Order::create(['user_id' => $custB->id, 'title' => 'Secret']);

        $this->actingAs($custA)->get("/orders/{$orderB->id}")->assertStatus(403);
        $this->actingAs($custA)->get('/orders/999999')->assertStatus(404);
    }

    public function test_05_expired_or_invalidated_session_cannot_be_reused(): void
    {
        $admin = $this->makeUser('admin', 'adm5@example.com');
        $this->post('/login', ['email' => $admin->email, 'password' => 'secret123'])
            ->assertRedirect('/admin/dashboard');

        $oldToken = session()->token();
        $this->post('/logout')->assertRedirect('/');

        $this->assertGuest();
        $this->assertNotEquals($oldToken, session()->token());
        $this->get('/admin/dashboard')->assertRedirect('/login');
    }

    public function test_06_invalid_csrf_token_is_rejected(): void
    {
        $this->app->bind(PreventRequestForgery::class, function ($app) {
            return new class($app, $app->make('encrypter')) extends PreventRequestForgery {
                protected function runningUnitTests()
                {
                    return false;
                }
            };
        });

        $this->post('/login', [
            '_token' => 'invalid-forged-csrf-token',
            'email' => 'x@example.com',
            'password' => 'wrong',
        ])->assertStatus(419);
    }

    public function test_07_login_brute_force_is_rate_limited(): void
    {
        RateLimiter::clear('login');
        $this->makeUser('customer', 'brute@example.com');

        for ($i = 0; $i < 5; $i++) {
            $res = $this->post('/login', ['email' => 'brute@example.com', 'password' => 'wrong']);
            $this->assertNotEquals(429, $res->getStatusCode());
        }
        $this->post('/login', ['email' => 'brute@example.com', 'password' => 'wrong'])
            ->assertStatus(429);
    }

    public function test_08_mass_assignment_forbidden_fields_unchanged(): void
    {
        // Escalation attempt on registration
        $this->post('/register', [
            'name' => 'Mallory',
            'email' => 'mallory@example.com',
            'password' => 'secret123',
            'role' => 'admin',
        ])->assertStatus(201);

        $mallory = User::where('email', 'mallory@example.com')->firstOrFail();
        $this->assertSame('customer', $mallory->role);

        // Escalation attempt on order update by authorized staff (forbidden fields status/total must stay unchanged)
        $staff = $this->makeUser('staff', 'staff8@example.com');
        $order = Order::create(['user_id' => $mallory->id, 'assigned_to' => $staff->id, 'title' => 'Initial']);
        $this->actingAs($staff)->put("/orders/{$order->id}", [
            'title' => 'Updated',
            'status' => 'paid',
            'total' => 0.00,
        ])->assertStatus(200);

        $order->refresh();
        $this->assertSame('Updated', $order->title);
        $this->assertSame('pending', $order->status);
        $this->assertEquals(100.00, (float) $order->total);
    }

    public function test_09_role_removed_during_active_session_rechecks_access(): void
    {
        $admin = $this->makeUser('admin', 'adm9@example.com');
        $this->actingAs($admin)->get('/admin/dashboard')->assertStatus(200);

        // Demote / revoke role directly in DB while session stays active
        DB::table('users')->where('id', $admin->id)->update(['role' => 'customer']);

        $this->actingAs($admin)->get('/admin/dashboard')->assertStatus(403);
    }

    public function test_10_permission_change_does_not_use_stale_cache(): void
    {
        $staff = $this->makeUser('staff', 'st10@example.com');
        $cust = $this->makeUser('customer', 'c10@example.com');
        $order = Order::create(['user_id' => $cust->id, 'assigned_to' => $staff->id, 'title' => 'Live Perm']);

        // Initially allowed by RoleRegistry default
        $this->actingAs($staff)->put("/admin/orders/{$order->id}", ['title' => 'Rev1'])->assertStatus(200);

        // Revoke permission in DB (must take effect immediately without stale cache)
        DB::table('role_permissions')->insert([
            'role' => 'staff',
            'resource' => 'orders',
            'action' => 'update',
            'allowed' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($staff)->put("/admin/orders/{$order->id}", ['title' => 'Rev2'])->assertStatus(403);
    }
}
`,
  };

  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(tmpDir, rel);
    await fs.ensureDir(path.dirname(abs));
    await fs.writeFile(abs, content, "utf8");
  }

  return tmpDir;
}

/**
 * Jalankan matriks 10 skenario uji keamanan dinamis pada salinan proyek Laravel terisolasi.
 */
async function runDynamicSecurityMatrix(options = {}) {
  const templatePath = options.templatePath || DEFAULT_TEMPLATE;
  const timeoutMs = options.timeoutMs || 60000;
  const tmpDir = await prepareIsolatedLaravelProject(templatePath);

  try {
    const phpunitBin = path.join(tmpDir, "vendor", "phpunit", "phpunit", "phpunit");
    const out = execFileSync(
      "php",
      [
        phpunitBin,
        "--configuration",
        path.join(tmpDir, "phpunit.xml"),
        path.join(tmpDir, "tests", "Feature", "NexusSecurityMatrixTest.php"),
      ],
      {
        cwd: tmpDir,
        timeout: timeoutMs,
        encoding: "utf8",
        env: { ...process.env, APP_BASE_PATH: tmpDir },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let tests = 10;
    let assertions = 0;
    const okMatch = /OK \((\d+) tests?, (\d+) assertions?\)/.exec(out);
    if (okMatch) {
      tests = Number(okMatch[1]);
      assertions = Number(okMatch[2]);
    } else {
      try {
        const jsonLine = out
          .split(/\r?\n/)
          .find((l) => l.trim().startsWith("{"));
        if (jsonLine) {
          const parsed = JSON.parse(jsonLine);
          if (typeof parsed.tests === "number") tests = parsed.tests;
          if (typeof parsed.assertions === "number") assertions = parsed.assertions;
          if (parsed.result && parsed.result !== "passed") {
            return { ok: false, tests, assertions, output: out };
          }
        }
      } catch (_) {}
    }
    return {
      ok: true,
      tests,
      assertions,
      output: out,
    };
  } catch (err) {
    return {
      ok: false,
      tests: 0,
      assertions: 0,
      output: `${err.stdout || ""}\n${err.stderr || ""}\n${err.message || ""}`,
    };
  } finally {
    // Unlink junction/symlink safely before removing temp dir
    const dstVendor = path.join(tmpDir, "vendor");
    try {
      if (fs.existsSync(dstVendor)) fs.unlinkSync(dstVendor);
    } catch (_) {}
    await fs.remove(tmpDir).catch(() => {});
  }
}

module.exports = {
  DEFAULT_TEMPLATE,
  prepareIsolatedLaravelProject,
  runDynamicSecurityMatrix,
};
