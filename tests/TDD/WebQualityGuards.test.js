/**
 * 🧪 TDD Fixtures: agent/core/guards/web-quality.js
 *
 * Pengujian Lengkap Seluruh 13 Guard Batas Minim Kualitas Website:
 *   1.  responsive-viewport          : Meta viewport responsif + overflow-x-auto pada tabel.
 *   2.  button-interactive-hover      : Interaksi hover, transition, active:scale, dan cursor-pointer.
 *   3.  crud-form-hygiene            : @csrf pada POST form, konfirmasi delete, & banner flash alert.
 *   4.  livewire-action-loading      : wire:loading.attr="disabled" & indikator visual pada tombol aksi.
 *   5.  schema-database-rules        : Standar migration (constrained foreignId, timestamps) & model fillable.
 *   6.  route-cli-safety             : Penamaan RESTful route kanonik & exit code Command::SUCCESS di CLI.
 *   7.  image-a11y-performance       : Atribut alt wajib pada <img> + loading="lazy" decoding="async".
 *   8.  external-links-security      : rel="noopener noreferrer" pada link blank target + favicon link.
 *   9.  alpine-livewire-ux           : Anti-flicker [x-cloak] CSS rule, wire:offline connection alert.
 *   10. form-a11y-error-feedback      : Smart autocomplete & inline @error validation message feedback.
 *   11. security-owasp-hardening     : Sanitasi Blade unescaped {!! !!} -> {{ }} & cegah $request->all().
 *   12. livewire-pagination-tailwind : Auto-configure $paginationTheme = 'tailwind' di kelas Livewire.
 *   13. backend-image-webp-convert   : Backend convert uploaded images (JPG/PNG) to WebP format.
 *
 * Mengikuti filosofi TDD NEXUS: detect -> fix -> idempoten (panggilan kedua = no-op).
 */

const Guards = require("../../agent/core/guards");
const GuardRunner = Guards.GuardRunner;
const runner = new GuardRunner();

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}`);
  }
}

console.log("🚀 Menjalankan pengujian Web Quality Baseline Guards (13 Guards)...\n");

// ── 1. responsive-viewport ──────────────────────────────────────────────────
(function testResponsiveViewport() {
  console.log("📌 Test: responsive-viewport guard...");
  const guard = Guards.webQualityGuards.responsiveViewportGuard;

  const rawHtml = `<!DOCTYPE html>
<html>
<head>
    <title>Dashboard</title>
</head>
<body>
    <table>
        <tr><td>Item 1</td></tr>
    </table>
</body>
</html>`;

  // Run 1: detect & fix
  const r1 = guard.run({ html: rawHtml });
  check("viewport: mendeteksi & mengubah html", r1.changed === true);
  check("viewport: menyuntikkan meta viewport", /<meta name="viewport" content="width=device-width, initial-scale=1">/i.test(r1.ctx.html));
  check("viewport: membungkus table dengan overflow-x-auto", /<div class="overflow-x-auto">\s*<table/i.test(r1.ctx.html));

  // Run 2: idempoten
  const r2 = guard.run({ html: r1.ctx.html });
  check("viewport: idempoten pada run kedua", r2.changed === false && r2.ctx.html === r1.ctx.html);
})();

// ── 2. button-interactive-hover ─────────────────────────────────────────────
(function testButtonInteractive() {
  console.log("\n📌 Test: button-interactive-hover guard...");
  const guard = Guards.webQualityGuards.buttonInteractiveGuard;

  const rawHtml = `<div>
    <button class="bg-blue-600 text-white px-4 py-2 rounded-lg">Simpan</button>
    <button class="bg-gray-200" disabled>Batal</button>
</div>`;

  const r1 = guard.run({ html: rawHtml });
  check("button: mendeteksi button tanpa hover/transition", r1.changed === true);
  check("button: menyuntikkan hover:opacity-90", /hover:opacity-90/.test(r1.ctx.html));
  check("button: menyuntikkan transition", /transition duration-150 ease-in-out/.test(r1.ctx.html));
  check("button: menyuntikkan active:scale", /active:scale-\[0\.98\]/.test(r1.ctx.html));
  check("button: menyuntikkan cursor-pointer", /cursor-pointer/.test(r1.ctx.html));
  check("button: menyuntikkan disabled handler", /disabled:opacity-50 disabled:cursor-not-allowed/.test(r1.ctx.html));

  // Run 2: idempoten
  const r2 = guard.run({ html: r1.ctx.html });
  check("button: idempoten pada run kedua", r2.changed === false && r2.ctx.html === r1.ctx.html);
})();

// ── 3. crud-form-hygiene ────────────────────────────────────────────────────
(function testCrudFormHygiene() {
  console.log("\n📌 Test: crud-form-hygiene guard...");
  const guard = Guards.webQualityGuards.crudFormHygieneGuard;

  const rawHtml = `<div class="container">
    <form action="/products" method="POST">
        <input type="text" name="name" />
        <button type="submit">Submit</button>
    </form>
    <button wire:click="deleteProduct(1)">Hapus Data</button>
</div>`;

  const r1 = guard.run({ html: rawHtml });
  check("crud: mendeteksi POST form tanpa @csrf", r1.changed === true);
  check("crud: menyuntikkan @csrf", /@csrf/.test(r1.ctx.html));
  check("crud: menyuntikkan wire:confirm pada tombol delete", /wire:confirm=/.test(r1.ctx.html));
  check("crud: menyuntikkan session flash alert container", /session\(\)->has\('success'\)/.test(r1.ctx.html));

  // Run 2: idempoten
  const r2 = guard.run({ html: r1.ctx.html });
  check("crud: idempoten pada run kedua", r2.changed === false && r2.ctx.html === r1.ctx.html);
})();

// ── 4. livewire-action-loading ──────────────────────────────────────────────
(function testLivewireActionLoading() {
  console.log("\n📌 Test: livewire-action-loading guard...");
  const guard = Guards.webQualityGuards.livewireActionLoadingGuard;

  const rawHtml = `<div wire:submit="save">
    <button type="submit" class="btn-primary">Kirim</button>
    <button wire:click="save" class="btn-secondary">Simpan Draft</button>
</div>`;

  const r1 = guard.run({ html: rawHtml });
  check("livewire: mendeteksi submit button tanpa loading state", r1.changed === true);
  check("livewire: menyuntikkan wire:loading.attr='disabled'", /wire:loading\.attr="disabled"/.test(r1.ctx.html));
  check("livewire: menyuntikkan visual loading class", /wire:loading\.class="opacity-75 cursor-wait"/.test(r1.ctx.html));

  // Run 2: idempoten
  const r2 = guard.run({ html: r1.ctx.html });
  check("livewire: idempoten pada run kedua", r2.changed === false && r2.ctx.html === r1.ctx.html);
})();

// ── 5. schema-database-rules ────────────────────────────────────────────────
(function testSchemaDatabaseRules() {
  console.log("\n📌 Test: schema-database-rules guard...");
  const guard = Guards.webQualityGuards.schemaDatabaseRulesGuard;

  // Uji Migration
  const rawMigration = `<?php
Schema::create('orders', function (Blueprint $table) {
    $table->id();
    $table->unsignedBigInteger('customer_id');
});`;

  const r1 = guard.run({ code: rawMigration });
  check("schema: mendeteksi raw unsignedBigInteger FK", r1.changed === true);
  check("schema: mengubah FK menjadi constrained foreignId", /\$table->foreignId\('customer_id'\)->constrained\(\)->cascadeOnDelete\(\);/.test(r1.ctx.code));
  check("schema: menyuntikkan $table->timestamps()", /\$table->timestamps\(\);/.test(r1.ctx.code));

  const r1_idem = guard.run({ code: r1.ctx.code });
  check("schema migration: idempoten", r1_idem.changed === false);

  // Uji Model Eloquent
  const rawModel = `<?php
namespace App\\Models;
use Illuminate\\Database\\Eloquent\\Model;

class Product extends Model {
    protected function casts(): array {
        return [
            'price' => 'decimal:2',
        ];
    }
}`;

  const r2 = guard.run({ code: rawModel });
  check("model: mendeteksi model tanpa fillable/guarded", r2.changed === true);
  check("model: menyuntikkan protected $guarded = []", /protected \$guarded = \[\];/.test(r2.ctx.code));

  const r2_idem = guard.run({ code: r2.ctx.code });
  check("schema model: idempoten", r2_idem.changed === false);
})();

// ── 6. route-cli-safety ─────────────────────────────────────────────────────
(function testRouteCliSafety() {
  console.log("\n📌 Test: route-cli-safety guard...");
  const guard = Guards.webQualityGuards.routeCliSafetyGuard;

  // Uji Route Naming
  const rawRoute = `<?php
use Illuminate\\Support\\Facades\\Route;

Route::get('/customers', [CustomerController::class, 'index']);
Route::post('/customers', [CustomerController::class, 'store']);`;

  const r1 = guard.run({ code: rawRoute });
  check("route: mendeteksi route tanpa nama", r1.changed === true);
  check("route: menyuntikkan ->name('customers.index')", /->name\('customers\.index'\)/.test(r1.ctx.code));
  check("route: menyuntikkan ->name('customers.store')", /->name\('customers\.store'\)/.test(r1.ctx.code));

  const r1_idem = guard.run({ code: r1.ctx.code });
  check("route naming: idempoten", r1_idem.changed === false);

  // Uji Artisan Command Exit Code
  const rawCommand = `<?php
namespace App\\Console\\Commands;
use Illuminate\\Console\\Command;

class SyncInventory extends Command {
    public function handle() {
        $this->info('Syncing...');
    }
}`;

  const r2 = guard.run({ code: rawCommand });
  check("cli: mendeteksi handle command tanpa return code", r2.changed === true);
  check("cli: menyuntikkan return \\Illuminate\\Console\\Command::SUCCESS;", /return \\Illuminate\\Console\\Command::SUCCESS;/.test(r2.ctx.code));

  const r2_idem = guard.run({ code: r2.ctx.code });
  check("artisan command: idempoten", r2_idem.changed === false);
})();

// ── 7. image-a11y-performance ───────────────────────────────────────────────
(function testImageA11yPerformance() {
  console.log("\n📌 Test: image-a11y-performance guard...");
  const guard = Guards.webQualityGuards.imageA11yPerformanceGuard;

  const rawHtml = `<div class="gallery">
    <img src="/images/banner.jpg" class="w-full">
</div>`;

  const r1 = guard.run({ html: rawHtml });
  check("image: mendeteksi img tanpa alt/lazy", r1.changed === true);
  check("image: menyuntikkan alt=''", /alt=""/.test(r1.ctx.html));
  check("image: menyuntikkan loading='lazy'", /loading="lazy"/.test(r1.ctx.html));
  check("image: menyuntikkan decoding='async'", /decoding="async"/.test(r1.ctx.html));

  const r1_idem = guard.run({ html: r1.ctx.html });
  check("image: idempoten pada run kedua", r1_idem.changed === false && r1_idem.ctx.html === r1.ctx.html);
})();

// ── 8. external-links-security ──────────────────────────────────────────────
(function testExternalLinksSecurity() {
  console.log("\n📌 Test: external-links-security guard...");
  const guard = Guards.webQualityGuards.externalLinksSecurityGuard;

  const rawHtml = `<html>
<head><title>Docs</title></head>
<body>
    <a href="https://laravel.com" target="_blank">Laravel Docs</a>
</body>
</html>`;

  const r1 = guard.run({ html: rawHtml });
  check("external link: mendeteksi blank target tanpa noopener", r1.changed === true);
  check("external link: menyuntikkan rel='noopener noreferrer'", /rel="noopener noreferrer"/.test(r1.ctx.html));
  check("favicon: menyuntikkan link favicon", /<link rel="icon" type="image\/x-icon" href="\/favicon\.ico">/.test(r1.ctx.html));

  const r1_idem = guard.run({ html: r1.ctx.html });
  check("external link: idempoten", r1_idem.changed === false && r1_idem.ctx.html === r1.ctx.html);
})();

// ── 9. alpine-livewire-ux ───────────────────────────────────────────────────
(function testAlpineLivewireUx() {
  console.log("\n📌 Test: alpine-livewire-ux guard...");
  const guard = Guards.webQualityGuards.alpineLivewireUxGuard;

  const rawHtml = `<div x-data="{ open: false }">
    <div wire:click="toggle">Toggle</div>
</div>`;

  const r1 = guard.run({ html: rawHtml });
  check("alpine/lw: mendeteksi x-data tanpa [x-cloak] style & wire:offline", r1.changed === true);
  check("alpine: menyuntikkan style [x-cloak]", /\[x-cloak\]\s*\{\s*display:\s*none\s*!important;\s*\}/.test(r1.ctx.html));
  check("livewire: menyuntikkan wire:offline alert", /<div wire:offline/.test(r1.ctx.html));

  const r1_idem = guard.run({ html: r1.ctx.html });
  check("alpine/lw: idempoten", r1_idem.changed === false && r1_idem.ctx.html === r1.ctx.html);
})();

// ── 10. form-a11y-error-feedback ────────────────────────────────────────────
(function testFormA11yErrorFeedback() {
  console.log("\n📌 Test: form-a11y-error-feedback guard...");
  const guard = Guards.webQualityGuards.formA11yErrorFeedbackGuard;

  const rawHtml = `<form>
    <input type="email" name="email" class="form-input">
    <input type="password" name="password" class="form-input">
</form>`;

  const r1 = guard.run({ html: rawHtml });
  check("form a11y: mendeteksi input tanpa autocomplete & @error", r1.changed === true);
  check("form a11y: menyuntikkan autocomplete='email'", /autocomplete="email"/.test(r1.ctx.html));
  check("form a11y: menyuntikkan autocomplete='current-password'", /autocomplete="current-password"/.test(r1.ctx.html));
  check("form a11y: menyuntikkan @error('email')", /@error\('email'\)/.test(r1.ctx.html));
  check("form a11y: menyuntikkan @error('password')", /@error\('password'\)/.test(r1.ctx.html));

  const r1_idem = guard.run({ html: r1.ctx.html });
  check("form a11y: idempoten", r1_idem.changed === false);
})();

// ── 11. security-owasp-hardening ────────────────────────────────────────────
(function testSecurityOwaspHardening() {
  console.log("\n📌 Test: security-owasp-hardening guard...");
  const guard = Guards.webQualityGuards.securityOwaspHardeningGuard;

  // Blade XSS
  const rawHtml = `<div>User bio: {!! $biography !!} Safe: {!! $slot !!}</div>`;
  const r1 = guard.run({ html: rawHtml });
  check("owasp: mendeteksi unescaped {!! $biography !!}", r1.changed === true);
  check("owasp: mengubah {!! $biography !!} menjadi {{ $biography }}", /User bio:\s*\{\{\s*\$biography\s*\}\}/.test(r1.ctx.html));
  check("owasp: membiarkan {!! $slot !!} tetap utuh", /Safe:\s*\{!!\s*\$slot\s*!!\}/.test(r1.ctx.html));

  // Controller mass-assignment
  const rawController = `<?php
class PostController extends Controller {
    public function store(Request $request) {
        Post::create($request->all());
    }
}`;
  const r2 = guard.run({ code: rawController });
  check("owasp: mendeteksi Post::create($request->all())", r2.changed === true);
  check("owasp: mengubah ke Post::create($request->validated())", /Post::create\(\$request->validated\(\)\)/.test(r2.ctx.code));

  const r2_idem = guard.run({ code: r2.ctx.code });
  check("owasp controller: idempoten", r2_idem.changed === false);
})();

// ── 12. livewire-pagination-tailwind ────────────────────────────────────────
(function testLivewirePaginationTailwind() {
  console.log("\n📌 Test: livewire-pagination-tailwind guard...");
  const guard = Guards.webQualityGuards.livewirePaginationTailwindGuard;

  const rawClass = `<?php
namespace App\\Livewire;
use Livewire\\Component;
use Livewire\\WithPagination;

class ItemList extends Component {
    use WithPagination;

    public function render() {
        return view('livewire.item-list');
    }
}`;

  const r1 = guard.run({ code: rawClass });
  check("pagination: mendeteksi WithPagination tanpa theme", r1.changed === true);
  check("pagination: menyuntikkan protected string $paginationTheme = 'tailwind';", /protected string \$paginationTheme = 'tailwind';/.test(r1.ctx.code));

  const r1_idem = guard.run({ code: r1.ctx.code });
  check("pagination: idempoten", r1_idem.changed === false);
})();

// ── 13. backend-image-webp-convert ──────────────────────────────────────────
(function testBackendImageWebpConvert() {
  console.log("\n📌 Test: backend-image-webp-convert guard...");
  const guard = Guards.webQualityGuards.backendImageWebpConvertGuard;

  // Uji Controller image upload
  const rawController = `<?php
namespace App\\Http\\Controllers;
use App\\Models\\User;
use Illuminate\\Http\\Request;

class ProfileController extends Controller {
    public function updateAvatar(Request $request) {
        $path = $request->file('avatar')->store('avatars');
        auth()->user()->update(['avatar' => $path]);
    }
}`;

  const r1 = guard.run({ code: rawController });
  check("webp convert: mendeteksi upload image file()->store()", r1.changed === true);
  check("webp convert: menyuntikkan convertToWebp() helper method", /protected function convertToWebp\(\$file, string \$directory = 'uploads'\): string/.test(r1.ctx.code));
  check("webp convert: merutekan store ke convertToWebp", /\$this->convertToWebp\(\$request->file\('avatar'\), 'avatars'\)/.test(r1.ctx.code));

  const r1_idem = guard.run({ code: r1.ctx.code });
  check("webp convert: idempoten pada run kedua", r1_idem.changed === false && r1_idem.ctx.code === r1.ctx.code);

  // Uji Livewire component image upload
  const rawLivewire = `<?php
namespace App\\Livewire;
use Livewire\\Component;
use Livewire\\WithFileUploads;

class UploadPhoto extends Component {
    use WithFileUploads;
    public $photo;

    public function save() {
        $path = $this->photo->store('photos');
    }
}`;

  const r2 = guard.run({ code: rawLivewire });
  check("webp convert livewire: mendeteksi $this->photo->store()", r2.changed === true);
  check("webp convert livewire: merutekan ke convertToWebp", /\$this->convertToWebp\(\$this->photo, 'photos'\)/.test(r2.ctx.code));
})();

// ── Evaluasi Hasil Akhir ────────────────────────────────────────────────────
console.log("\n==================================================");
if (failures === 0) {
  console.log("🎉 SEMUA TEST 13 WEB QUALITY GUARDS LOLOS 100%!");
  process.exit(0);
} else {
  console.error(`💥 TERDAPAT ${failures} KEGAGALAN DALAM TEST.`);
  process.exit(1);
}
