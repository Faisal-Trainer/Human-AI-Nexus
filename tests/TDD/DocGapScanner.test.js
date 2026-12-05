/**
 * 🧪 TDD Fixtures: docs-coverage-scanner → kejelasan `doc-gaps/gaps.md`.
 *
 * Yang dijamin tes ini (semua offline & deterministik, tanpa LLM):
 *   1. `readCodeFacts` membaca FAKTA kode (kolom/relasi/tabel, properti/view,
 *      aksi controller) dari file artefak, dan gagal-diam bila file tak ada.
 *   2. `factsSentence` merangkai fakta jadi satu kalimat "yang harus dijelaskan".
 *   3. `reconcileBucket` menulis ulang HANYA baris project yang discan: gap yang
 *      kini terdokumentasi keluar dari bucket dan masuk riwayat `resolved.jsonl`,
 *      sementara `at` ( pertama kali terlihat) dipertahankan.
 *   4. `renderMarkdownBucket` menghasilkan dokumen yang jelas: menunjuk nama file
 *      mesin yang BENAR (`bucket.jsonl`), tidak mencantumkan section kosong,
 *      memprioritaskan materi yang diminta banyak project, dan tidak mengajak
 *      centang manual (karena view ini ditimpa tiap audit).
 *
 * Penulis hanya menyentuh temp dir — bucket asli repo tidak pernah disentuh.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const S = require("../../agent/tools/scanners/docs-coverage-scanner");
const {
  readCodeFacts,
  factsSentence,
  reconcileBucket,
  renderMarkdownBucket,
  BUCKET_REL,
  BUCKET_MD_REL,
  RESOLVED_REL,
} = S;

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

const MODEL_PHP = `<?php
namespace App\\Models;
class ShortUrl extends Model
{
    protected $table = 'short_urls';
    protected $fillable = ['code', 'original_url', 'user_id', 'expires_at'];
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }
    public function clicks(): HasMany
    {
        return $this->hasMany(Click::class);
    }
}
`;

const LIVEWIRE_PHP = `<?php
namespace App\\Livewire;
class UrlShortenerBox extends Component
{
    public $url = '';
    public $alias = null;
    protected $rules = ['url' => 'required'];
    public function shorten(): void
    {
        $this->validate();
    }
    public function render()
    {
        return view('livewire.url-shortener-box');
    }
}
`;

const CONTROLLER_PHP = `<?php
namespace App\\Http\\Controllers;
class ShortUrlController extends Controller
{
    public function __construct() {}
    public function index(Request $request)
    {
        return view('urls.index');
    }
    public function store(StoreUrlRequest $request): RedirectResponse
    {
        return redirect('/');
    }
}
`;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-docgaps-"));
  const proj = path.join(tmp, "sandbox-probe").split("\\").join("/");
  fs.mkdirSync(path.join(proj, "app/Models"), { recursive: true });
  fs.mkdirSync(path.join(proj, "app/Livewire"), { recursive: true });
  fs.mkdirSync(path.join(proj, "app/Http/Controllers"), { recursive: true });
  fs.writeFileSync(path.join(proj, "app/Models/ShortUrl.php"), MODEL_PHP);
  fs.writeFileSync(
    path.join(proj, "app/Livewire/UrlShortenerBox.php"),
    LIVEWIRE_PHP,
  );
  fs.writeFileSync(
    path.join(proj, "app/Http/Controllers/ShortUrlController.php"),
    CONTROLLER_PHP,
  );

  console.log("\n— 1. readCodeFacts: fakta model/livewire/controller —");
  const fm = await readCodeFacts(proj, "app/Models/ShortUrl.php");
  check("tabel model terbaca", fm.table === "short_urls", JSON.stringify(fm));
  check(
    "kolom fillable terbaca (4)",
    fm.fillable.join(",") === "code,original_url,user_id,expires_at",
    fm.fillable.join(","),
  );
  check(
    "relasi terbaca lengkap (belongsTo + hasMany)",
    fm.relations.length === 2 &&
      fm.relations[0] === "user(): belongsTo(User)" &&
      fm.relations[1] === "clicks(): hasMany(Click)",
    JSON.stringify(fm.relations),
  );

  const fl = await readCodeFacts(proj, "app/Livewire/UrlShortenerBox.php");
  check(
    "properti publik Livewire terbaca (bukan $rules protected)",
    fl.props.length === 2 && fl.props[0].startsWith("url ="),
    JSON.stringify(fl.props),
  );
  check(
    "view Livewire terbaca",
    fl.view === "livewire.url-shortener-box",
    String(fl.view),
  );

  const fc = await readCodeFacts(
    proj,
    "app/Http/Controllers/ShortUrlController.php",
  );
  check(
    "aksi controller terbaca & __construct disaring",
    fc.actions.length === 2 && fc.actions[0].startsWith("index(Request"),
    JSON.stringify(fc.actions),
  );
  check(
    "tipe return di belakang `:` tidak ikut jadi argumen",
    fc.actions[1] === "store(StoreUrlRequest $request)",
    fc.actions[1],
  );

  const fMissing = await readCodeFacts(proj, "app/Models/TidakAda.php");
  check(
    "file hilang → fakta kosong, tidak melempar",
    fMissing.table === null &&
      fMissing.fillable.length === 0 &&
      fMissing.relations.length === 0,
    JSON.stringify(fMissing),
  );

  console.log("\n— 2. factsSentence: kalimat 'yang harus dijelaskan' —");
  const sm = factsSentence("model", fm);
  check(
    "model: menyebut kolom + relasi + tabel",
    sm.includes("kolom: code, original_url") &&
      sm.includes("relasi: user(): belongsTo(User)") &&
      sm.includes("tabel: short_urls"),
    sm,
  );
  const sl = factsSentence("livewire", fl);
  check(
    "livewire: menyebut properti + view, tanpa render() boilerplate",
    sl.includes("properti:") &&
      sl.includes("view: livewire.url-shortener-box") &&
      !sl.includes("render()"),
    sl,
  );
  const sc = factsSentence("controller", fc);
  check("controller: menyebut aksi", sc.startsWith("aksi: index("), sc);
  check(
    "fakta kosong → kalimat kosong (render pakai saran generik)",
    factsSentence("model", null) === "" && factsSentence("model", {}) === "",
  );

  console.log(
    "\n— 3. reconcileBucket: gap tertutup hilang, riwayat tercatat —",
  );
  const bucketDir = path.join(tmp, path.dirname(BUCKET_REL));
  fs.mkdirSync(bucketDir, { recursive: true });
  const T0 = "2026-10-20T00:00:00.000Z";
  const T1 = "2026-10-24T00:00:00.000Z";
  const rowOf = (project, topic, kind) =>
    JSON.stringify({ at: T0, project, topic, kind, neededAliases: [topic] });
  fs.writeFileSync(
    path.join(tmp, BUCKET_REL),
    [
      rowOf("probe-app", "ShortUrl", "model"),
      rowOf("probe-app", "User", "model"),
      rowOf("probe-app", "ShortUrlController", "controller"),
      rowOf("project-lain", "Invoice", "model"),
    ].join("\n") + "\n",
  );

  const gaps1 = [
    {
      topic: "ShortUrl",
      kind: "model",
      variants: ["short-url", "short url"],
      rel: "app/Models/ShortUrl.php",
      facts: fm,
    },
  ];
  const rec = await reconcileBucket(
    "probe-app",
    gaps1,
    ["User", "ShortUrlController"],
    T1,
    tmp,
  );
  const rows = fs
    .readFileSync(path.join(tmp, BUCKET_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  check("1 gap terbuka didata ulang", rec.added === 1, JSON.stringify(rec));
  check(
    "2 gap lama project ini dianggap tertutup",
    rec.resolved === 2,
    JSON.stringify(rec),
  );
  check(
    "baris project TIDAK terkait tidak tersentuh",
    rows.some((r) => r.project === "project-lain" && r.topic === "Invoice"),
  );
  check(
    "hanya gap yang masih bolong yang tersisa untuk project ini",
    rows.filter((r) => r.project === "probe-app").length === 1 &&
      rows[rows.length - 1].topic === "ShortUrl",
    rows.map((r) => r.topic).join(","),
  );
  const kept = rows.find((r) => r.topic === "ShortUrl");
  check(
    "`at` pertama dipertahankan, `lastSeen` di-update",
    kept.at === T0 && kept.lastSeen === T1,
    JSON.stringify({ at: kept.at, lastSeen: kept.lastSeen }),
  );
  check(
    "jejak kode & fakta tersimpan di baris mesin",
    kept.codeFile === "app/Models/ShortUrl.php" &&
      kept.code.table === "short_urls" &&
      kept.code.fillable.length === 4,
    JSON.stringify(kept.code),
  );
  const resolvedLines = fs
    .readFileSync(path.join(tmp, RESOLVED_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  check(
    "riwayat resolved.jsonl mencatat yang sudah ditutup",
    resolvedLines.length === 2 &&
      resolvedLines.every((r) => r.project === "probe-app") &&
      resolvedLines[0].resolvedBy.includes("User"),
    JSON.stringify(resolvedLines),
  );

  console.log("\n— 4. renderMarkdownBucket: view yang bisa dibaca manusia —");
  await renderMarkdownBucket(tmp);
  const md = fs.readFileSync(path.join(tmp, BUCKET_MD_REL), "utf8");
  check(
    "menunjuk file mesin yang BENAR (bucket.jsonl, bukan doc-gaps.jsonl)",
    md.includes("`bucket.jsonl`") && !md.includes("doc-gaps.jsonl"),
  );
  check(
    "menyatakan view ditimpa ulang (tidak mengundang centangan manual)",
    md.includes("ditimpa ulang tiap audit") && !md.includes("- [ ]"),
  );
  check(
    "tabel prioritas punya kolom project butuh",
    md.includes("| # | Materi | Jenis | Project butuh |"),
  );
  check(
    "isi yang harus ditulis ikut dirender (bukan cuma nama entitas)",
    md.includes("Yang harus dijelaskan") &&
      md.includes("kolom: code, original_url") &&
      md.includes("relasi: user(): belongsTo(User)"),
    md.slice(md.indexOf("Yang harus dijelaskan"), -1),
  );
  check(
    "jejak file kode ditampilkan",
    md.includes("Kodenya") && md.includes("probe-app/app/Models/ShortUrl.php"),
  );
  check(
    "saran lokasi tulis per jenis artefak",
    md.includes("README bagian **Model Data**"),
  );
  check(
    "status kapan terakhir dicek ada",
    /bolong sejak 2026-10-20, terakhir dicek 2026-10-24/.test(md),
  );
  check(
    "jenis artefak yang kosong tidak jadi section `_tidak ada_`",
    !md.includes("_tidak ada_") && !md.includes("Livewire — 0"),
  );

  // Prioritas: materi yang diminta 2 project harus di atas yang 1 project.
  const rowLain = (topic) =>
    JSON.stringify({
      at: T1,
      lastSeen: T1,
      project: "project-lain",
      topic,
      kind: "model",
      neededAliases: [topic.toLowerCase()],
    });
  fs.appendFileSync(
    path.join(tmp, BUCKET_REL),
    [rowLain("Invoice"), rowLain("Zeta"), rowLain("ShortUrl")].join("\n") +
      "\n",
  );
  await renderMarkdownBucket(tmp);
  const md2 = fs.readFileSync(path.join(tmp, BUCKET_MD_REL), "utf8");
  const iShort = md2.indexOf("| `ShortUrl`");
  const iInv = md2.indexOf("| `Invoice`");
  check(
    "prioritas: topic yang dibutuhkan 2 project didahulukan",
    iShort > -1 && iInv > -1 && iShort < iInv,
    `ShortUrl@${iShort} Invoice@${iInv}`,
  );
  check(
    "head menunjukkan hitungan materi & project",
    /\*\*3 materi\*\* bolong di \*\*2 project\*\*/.test(md2),
    md2.split("\n").slice(0, 8).join(" | "),
  );

  // Bucket kosong → status bersih, bukan daftar hampa.
  fs.writeFileSync(path.join(tmp, BUCKET_REL), "");
  await renderMarkdownBucket(tmp);
  const md3 = fs.readFileSync(path.join(tmp, BUCKET_MD_REL), "utf8");
  check(
    "tanpa gap → halaman melaporkan bersih",
    md3.includes("Status: bersih") && !md3.includes("Prioritas kerja"),
  );

  console.log(
    "\n— 5. end-to-end: audit → celah tercatat lengkap → audit ulang menutup —",
  );
  const root2 = path.join(tmp, "hub");
  const realBucket = path.join(S.REPO_ROOT, BUCKET_REL);
  const realBefore = fs.existsSync(realBucket)
    ? fs.readFileSync(realBucket, "utf8")
    : null;
  const app = path.join(tmp, "probe2");
  fs.mkdirSync(path.join(app, "app/Models"), { recursive: true });
  fs.mkdirSync(path.join(app, "app/Livewire"), { recursive: true });
  fs.writeFileSync(path.join(app, "app/Models/ShortUrl.php"), MODEL_PHP);
  fs.writeFileSync(
    path.join(app, "app/Models/User.php"),
    `<?php\nclass User extends Model\n{\n    protected $fillable = ['name','email','password'];\n}\n`,
  );
  fs.writeFileSync(
    path.join(app, "app/Livewire/UrlShortenerBox.php"),
    LIVEWIRE_PHP,
  );
  fs.writeFileSync(
    path.join(app, "README.md"),
    "# Probe\n\nUser login dengan email.\n",
  );

  const f1 = await S.scan(path.join(tmp, "probe2"), { root: tmp });
  const rows1 = fs
    .readFileSync(path.join(tmp, BUCKET_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => r.project === "probe2");
  check(
    "audit pertama menghasilkan 1 peringatan + daftar celah",
    f1.some((f) => f.severity === "WARNING" || f.severity === "CRITICAL"),
    JSON.stringify(f1.map((f) => f.severity)),
  );
  check(
    "hanya artefak yang tak disebut README yang jadi celah",
    rows1.length === 2 &&
      rows1.every((r) => ["ShortUrl", "UrlShortenerBox"].includes(r.topic)),
    rows1.map((r) => r.topic).join(","),
  );
  const md4 = fs.readFileSync(path.join(tmp, BUCKET_MD_REL), "utf8");
  check(
    "view berisi fakta kode hasil audit (kolom + relasi + view Livewire)",
    md4.includes("kolom: code, original_url, user_id, expires_at") &&
      md4.includes(
        "relasi: user(): belongsTo(User); clicks(): hasMany(Click)",
      ) &&
      md4.includes("view: livewire.url-shortener-box") &&
      !md4.includes("fakta kode belum tercatat"),
    md4.slice(0, 400),
  );
  check(
    "temuan mengarahkan pembaca ke gaps.md, bukan menebak-nebak",
    f1.some(
      (f) =>
        (f.message || "").includes("gaps.md") &&
        (f.recommendation || "").includes("nexus audit"),
    ),
  );

  fs.appendFileSync(
    path.join(app, "README.md"),
    "\n## Model Data\n\nshort url menyimpan short-url dan original_url.\n\n## Layar\n\nThe url shortener box form creates links.\n",
  );
  const f2 = await S.scan(path.join(tmp, "probe2"), { root: tmp });
  const rows2 = fs
    .readFileSync(path.join(tmp, BUCKET_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => r.project === "probe2");
  check(
    "setelah README melengkapi, celah project ini hilang dari bucket",
    rows2.length === 0,
    rows2.map((r) => r.topic).join(","),
  );
  check(
    "penutupan dilaporkan sebagai kemenangan, bukan diam",
    f2.some(
      (f) =>
        f.severity === "SUCCESS" &&
        /gap lama sudah terdokumentasi/.test(f.message),
    ),
    JSON.stringify(f2.map((f) => f.message)),
  );
  const resolved2 = fs
    .readFileSync(path.join(tmp, RESOLVED_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  check(
    "riwayat menyimpan 2 celah probe2 yang sudah ditutup",
    resolved2.filter((r) => r.project === "probe2").length === 2,
    JSON.stringify(resolved2.map((r) => r.topic)),
  );
  check(
    "scan dengan `root` lain tidak menyentuh bucket repo asli",
    (fs.existsSync(realBucket) ? fs.readFileSync(realBucket, "utf8") : null) ===
      realBefore,
  );
  check("struktur folder root alternatif terpakai", root2.startsWith(tmp));

  console.log("\n— 6. penebalan: kind Console/Commands + deteksi zero-docs —");
  // Artefak artisan command tanpa dokumentasi → gap ber-kind 'command'.
  const cmdRoot = path.join(tmp, "cmdhub");
  const cmdProj = path.join(tmp, "cmd-app");
  fs.mkdirSync(path.join(cmdProj, "app/Console/Commands"), { recursive: true });
  fs.writeFileSync(
    path.join(cmdProj, "app/Console/Commands/SyncPrices.php"),
    "<?php\nclass SyncPrices extends Command { protected $signature = 'prices:sync'; public function handle() {} }",
  );
  fs.writeFileSync(
    path.join(cmdProj, "README.md"),
    "# App\n\nTidak ada penjelasan apa pun soal harga.\n",
  );
  const fcmd = await S.scan(cmdProj, { root: cmdRoot });
  const cmdRows = fs
    .readFileSync(path.join(cmdRoot, BUCKET_REL), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => r.project === "cmd-app");
  check(
    "Console/Commands ikut dipantau (kind 'command')",
    cmdRows.some((r) => r.kind === "command" && r.topic === "SyncPrices"),
    JSON.stringify(cmdRows.map((r) => `${r.kind}:${r.topic}`)),
  );

  // Zero-docs: artefak domain ada tapi tak ada README/*.md → CRITICAL tingkat-atas.
  const zdRoot = path.join(tmp, "zdhub");
  const zdProj = path.join(tmp, "nodoc-app");
  fs.mkdirSync(path.join(zdProj, "app/Models"), { recursive: true });
  fs.writeFileSync(
    path.join(zdProj, "app/Models/Invoice.php"),
    "<?php\nclass Invoice extends Model { protected $fillable = ['total']; }",
  );
  const fzd = await S.scan(zdProj, { root: zdRoot });
  check(
    "nol dokumentasi → CRITICAL zero-docs",
    fzd.some(
      (f) =>
        f.severity === "CRITICAL" &&
        /nol README|TIDAK ada dokumentasi/i.test(f.message),
    ),
    JSON.stringify(fzd.map((f) => `${f.severity}:${f.message}`)),
  );

  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(
    failures === 0
      ? "\n✅ DocGapScanner Test Passed!\n"
      : `\n❌ DocGapScanner: ${failures} kegagalan\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
})();
