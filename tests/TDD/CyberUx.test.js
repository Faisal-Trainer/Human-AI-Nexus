/**
 * 🧪 TDD Fixtures: cyber-security + ux-engineer — bot Office dengan ledger gap.
 *
 * Dijamin tes ini (offline & deterministik; scan selalu pakai options.root → tmp):
 *   1. cyber.looksLikeSecret menerima literal rahasia, menolak placeholder/env-ref.
 *   2. cyber.isEnvGitignored mendeteksi pengecualian `.env` di .gitignore.
 *   3. cyber.scan project rawan → env-exposed + app-debug-true + hardcoded-secret +
 *      private-key-file + weak-password-hash + dangerous-exec; menulis ledger
 *      gaps/cyber; project diperbaiki → SUCCESS & keenam gap terarsip.
 *   4. ux.hasImgMissingAlt menandai <img> tanpa alt, tidak yang punya alt.
 *   5. ux.scan view bermasalah → empty-link + img-missing-alt + hardcoded-color +
 *      no-viewport + html-missing-lang + input-missing-label + generic-link-text;
 *      menulis ledger gaps/ux; project rapi → SUCCESS.
 *   6. manifest: kedua bot kini ber-izin write_memory_bucket; roster aktif = 7.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const CYBER = require("../../agent/tools/scanners/cyber-security");
const UX = require("../../agent/tools/scanners/ux-engineer");

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failures++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
const w = (p, c) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
};
const readJsonl = (p) =>
  fs.existsSync(p)
    ? fs
        .readFileSync(p, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean)
    : [];

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cyberux-"));

  console.log("\n— 1. cyber.looksLikeSecret —");
  check(
    "menerima literal panjang",
    CYBER.looksLikeSecret("sk_live_9f3ab77c1d2e4"),
  );
  check(
    "menolak placeholder 'your_key_here'",
    !CYBER.looksLikeSecret("your_key_here"),
  );
  check("menolak nilai pendek", !CYBER.looksLikeSecret("abc"));
  check("menolak interpolasi env", !CYBER.looksLikeSecret("${DB_PASSWORD}"));

  console.log("\n— 1b. cyber helpers baru (v0.3) —");
  check(
    "md5($password) → weak hash",
    CYBER.isWeakPasswordHash("$h = md5($password);"),
  );
  check(
    "md5($email) bukan weak hash",
    !CYBER.isWeakPasswordHash("$h = md5($email);"),
  );
  check(
    "DANGEROUS_EXEC_RE tangkap passthru(",
    CYBER.DANGEROUS_EXEC_RE.test("passthru($cmd)"),
  );
  check(
    "gitignoreCovers basename (id_rsa)",
    CYBER.gitignoreCovers("id_rsa\n", "keys/id_rsa"),
  );
  check(
    "gitignoreCovers *.pem",
    CYBER.gitignoreCovers("*.pem\n", "certs/server.pem"),
  );
  check(
    "PRIVATE_KEY_RE tangkap header kunci",
    CYBER.PRIVATE_KEY_RE.test("-----BEGIN OPENSSH PRIVATE KEY-----\nxx"),
  );

  console.log("\n— 2. cyber.isEnvGitignored —");
  const gi = path.join(tmp, "giprobe");
  w(path.join(gi, ".gitignore"), "/vendor\n.env\n*.log\n");
  check("detect .env dikecualikan", await CYBER.isEnvGitignored(gi));
  const gi2 = path.join(tmp, "giprobe2");
  w(path.join(gi2, ".gitignore"), "/vendor\n*.log\n");
  check("tanpa aturan .env → false", !(await CYBER.isEnvGitignored(gi2)));

  console.log("\n— 3. cyber.scan rawan → ledger gaps/cyber + rekonsiliasi —");
  const croot = path.join(tmp, "croot");
  const cp = path.join(tmp, "rawan-app");
  w(path.join(cp, ".env"), "APP_DEBUG=true\nAPP_KEY=base64:abc\n");
  w(
    path.join(cp, "config.php"),
    '<?php\n$stripe_secret = "sk_live_9f3ab77c1d2e4";\n',
  );
  // gejala baru v0.3: kunci privat + md5(password) + passthru
  w(
    path.join(cp, "keys/id_rsa"),
    "-----BEGIN OPENSSH PRIVATE KEY-----\nbG9yZW0=\n-----END OPENSSH PRIVATE KEY-----\n",
  );
  w(
    path.join(cp, "app/Legacy.php"),
    "<?php\n$hash = md5($password);\nif ($cmd) { passthru($cmd); }\n",
  );
  const cf = await CYBER.scan(cp, { root: croot });
  check(
    "env-exposed CRITICAL (.env tanpa gitignore)",
    cf.some((f) => /env/i.test(f.message) && f.severity === "CRITICAL"),
    JSON.stringify(cf.map((f) => f.message)),
  );
  check(
    "app-debug-true WARNING",
    cf.some((f) => /APP_DEBUG/i.test(f.message) && f.severity === "WARNING"),
  );
  check(
    "hardcoded-secret CRITICAL",
    cf.some((f) => /hardcoded|Kredensial/i.test(f.message)),
  );
  check(
    "private-key-file CRITICAL",
    cf.some(
      (f) => /kunci privat/i.test(f.message) && f.severity === "CRITICAL",
    ),
    JSON.stringify(cf.map((f) => f.message)),
  );
  check(
    "weak-password-hash WARNING",
    cf.some((f) => /md5|sha1/i.test(f.message) && f.severity === "WARNING"),
  );
  check(
    "dangerous-exec hadir",
    cf.some((f) => /eksekusi/i.test(f.message)),
  );
  check(
    "ledger.jsonl gaps/cyber ditulis",
    fs.existsSync(
      path.join(
        croot,
        "memory",
        "operational",
        "gaps",
        "cyber",
        "ledger.jsonl",
      ),
    ),
  );
  const cLed = readJsonl(
    path.join(croot, "memory", "operational", "gaps", "cyber", "ledger.jsonl"),
  );
  check(
    "ledger memuat keenam checktype",
    [
      "env-exposed",
      "app-debug-true",
      "hardcoded-secret",
      "private-key-file",
      "weak-password-hash",
      "dangerous-exec",
    ].every((k) => cLed.some((e) => e.kind === k)),
    JSON.stringify(cLed.map((e) => e.kind)),
  );

  // Perbaiki project → run kedua: gap hilang → arsip resolved, ledger SUCCESS.
  w(path.join(cp, ".gitignore"), "/vendor\n.env\nid_rsa\n");
  w(path.join(cp, ".env"), "APP_DEBUG=false\nAPP_KEY=base64:abc\n");
  w(
    path.join(cp, "config.php"),
    "<?php\n$stripe_secret = env('STRIPE_KEY');\n",
  );
  w(path.join(cp, "app/Legacy.php"), "<?php\n$hash = Hash::make($password);\n");
  const cf2 = await CYBER.scan(cp, { root: croot });
  const cRes = readJsonl(
    path.join(
      croot,
      "memory",
      "operational",
      "gaps",
      "cyber",
      "resolved.jsonl",
    ),
  );
  check(
    "setelah diperbaiki → SUCCESS",
    cf2.some((f) => f.severity === "SUCCESS"),
    JSON.stringify(cf2.map((f) => f.message)),
  );
  check(
    "keenam gap terarsip ke resolved.jsonl",
    [
      "env-exposed",
      "app-debug-true",
      "hardcoded-secret",
      "private-key-file",
      "weak-password-hash",
      "dangerous-exec",
    ].every((k) => cRes.some((e) => e.kind === k)),
    JSON.stringify(cRes.map((e) => e.kind)),
  );

  console.log("\n— 4. ux.hasImgMissingAlt —");
  check(
    "<img> tanpa alt → true",
    UX.hasImgMissingAlt('<div><img src="a.png"></div>'),
  );
  check(
    "<img alt=...> → false",
    !UX.hasImgMissingAlt('<img src="a.png" alt="Logo">'),
  );

  console.log("\n— 4b. ux helpers baru (v0.3) —");
  check(
    "<html> tanpa lang → true",
    UX.hasHtmlMissingLang("<html><body>x</body></html>"),
  );
  check(
    '<html lang="en"> → false',
    !UX.hasHtmlMissingLang('<html lang="en"><body></body></html>'),
  );
  check(
    "halaman tanpa <html> tak dituduh",
    !UX.hasHtmlMissingLang("<div>partial</div>"),
  );
  check(
    "kontrol tanpa id/aria tercacah (2)",
    UX.countUnlabeledControls('<input name="q"><select name="s">') === 2,
  );
  check(
    "kontrol ber-id tidak tercacah",
    UX.countUnlabeledControls('<input id="q" name="q">') === 0,
  );
  check(
    "hidden + aria-label diabaikan",
    UX.countUnlabeledControls(
      '<input type="hidden" name="_t"><input aria-label="cari">',
    ) === 0,
  );
  check(
    "definisi komponen via $attributes tak dituduh (anti-FP)",
    UX.countUnlabeledControls(
      '<input {{ $attributes->merge(["class" => "..."]) }}>',
    ) === 0,
  );
  check(
    "teks 'click here' generik",
    UX.hasGenericLinkText('<a href="/x">click here</a>'),
  );
  check(
    "teks deskriptif bukan generik",
    !UX.hasGenericLinkText('<a href="/x">Read the docs</a>'),
  );

  console.log("\n— 5. ux.scan view bermasalah → ledger gaps/ux —");
  const uroot = path.join(tmp, "uroot");
  const up = path.join(tmp, "ux-bad");
  w(
    path.join(up, "resources/views/app.blade.php"),
    '<html><body><a href="#"><img src="logo.png" style="color:#ff0000"></a></body></html>',
  );
  // gejala baru v0.3: kontrol tanpa label + teks tautan generik
  w(
    path.join(up, "resources/views/form.blade.php"),
    '<form><input name="q"><textarea name="bio"></textarea></form><p><a href="/d">selengkapnya</a></p>',
  );
  const uf = await UX.scan(up, { root: uroot });
  check(
    "empty-link WARNING",
    uf.some(
      (f) => /placeholder|href/i.test(f.message) && f.severity === "WARNING",
    ),
    JSON.stringify(uf.map((f) => f.message)),
  );
  check(
    "img-missing-alt WARNING",
    uf.some((f) => /alt/i.test(f.message)),
  );
  check(
    "hardcoded-color hadir",
    uf.some((f) => /Warna hardcoded/i.test(f.message)),
  );
  check(
    "no-viewport hadir",
    uf.some((f) => /viewport/i.test(f.message)),
  );
  check(
    "html-missing-lang WARNING",
    uf.some((f) => /lang/i.test(f.message) && f.severity === "WARNING"),
    JSON.stringify(uf.map((f) => f.message)),
  );
  check(
    "input-missing-label WARNING",
    uf.some((f) => /label/i.test(f.message) && f.severity === "WARNING"),
  );
  check(
    "generic-link-text INFO",
    uf.some((f) => /tautan generik/i.test(f.message) && f.severity === "INFO"),
  );
  const uLed = readJsonl(
    path.join(uroot, "memory", "operational", "gaps", "ux", "ledger.jsonl"),
  );
  check(
    "ledger gaps/ux memuat 7 checktype",
    [
      "hardcoded-color",
      "empty-link",
      "img-missing-alt",
      "no-viewport",
      "html-missing-lang",
      "input-missing-label",
      "generic-link-text",
    ].every((k) => uLed.some((e) => e.kind === k)),
    JSON.stringify(uLed.map((e) => e.kind)),
  );

  // Project rapi → SUCCESS.
  const up2 = path.join(tmp, "ux-good");
  w(
    path.join(up2, "public/index.html"),
    '<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><a href="/home"><img src="a.png" alt="A"></a></body></html>',
  );
  const uf2 = await UX.scan(up2, { root: uroot });
  check(
    "project rapi → SUCCESS",
    uf2.length === 1 && uf2[0].severity === "SUCCESS",
    JSON.stringify(uf2.map((f) => f.message)),
  );

  console.log("\n— 6. manifest: kedua bot write_memory_bucket + roster 7 —");
  const man = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "../../agent/tools/scanners/manifest.json"),
      "utf8",
    ),
  );
  for (const name of ["cyber-security", "ux-engineer"]) {
    const e = man.scanners.find((s) => s.name === name);
    check(
      `${name} izin read_files + write_memory_bucket`,
      !!e &&
        e.permissions.includes("read_files") &&
        e.permissions.includes("write_memory_bucket"),
      JSON.stringify(e && e.permissions),
    );
  }
  check(
    "roster aktif = 9",
    man.scanners.length === 9,
    `${man.scanners.length}`,
  );

  console.log("");
  if (failures) {
    console.error(`❌ CyberUx Test FAILED (${failures} check gagal)`);
    process.exit(1);
  }
  console.log("✅ CyberUx Test Passed!");
})();
