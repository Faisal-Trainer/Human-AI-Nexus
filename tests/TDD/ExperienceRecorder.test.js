// tests/TDD/ExperienceRecorder.test.js
// R4 Roadmap — lifecycle lesson candidate→verified. Inti modul MURNI (frontmatter-only);
// dua titik berdisk diuji langsung lewat prototipe phase dengan knowledge
// dir temp: seleksi retrieval dan promosi oleh bukti run bersih.

const fs = require("fs-extra");
const os = require("os");
const path = require("path");

const ER = require("../../agent/core/learning/ExperienceRecorder");
const ImplementationPhase = require("../../agent/core/phases/ImplementationPhase");

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}`);
  }
}

const LESSON = `---
title: Lesson - DEMOAPP TDD_FAILURE
tags: [lesson, laravel]
---
# 🧠 Post-Mortem Lesson: demoApp (TDD_FAILURE)
body line one
`;

async function main() {
  console.log("🧪 ExperienceRecorder (R4) — candidate → verified...\n");

  // 1. frontmatter primitives
  console.log("🔹 Blok 1: frontmatter murni");
  check(
    "frontmatterOf terisi",
    ER.frontmatterOf(LESSON).includes("title: Lesson"),
  );
  check(
    "frontmatterOf konten polos → null",
    ER.frontmatterOf("# just body") === null,
  );
  check(
    "fmField baca nilai",
    ER.fmField(LESSON, "title") === "Lesson - DEMOAPP TDD_FAILURE",
  );
  check(
    "fmField field absent → null",
    ER.fmField(LESSON, "reasoning-status") === null,
  );
  const setRes = ER.fmSet(LESSON, [["reasoning-status", "candidate"]]);
  check(
    "fmSet menambah field",
    ER.fmField(setRes, "reasoning-status") === "candidate",
  );
  check("fmSet body utuh", setRes.includes("body line one"));
  const upd = ER.fmSet(setRes, [["reasoning-status", "verified"]]);
  check(
    "fmSet update in-place (tidak dobel field)",
    (upd.match(/^reasoning-status:/gm) || []).length === 1 &&
      ER.fmField(upd, "reasoning-status") === "verified",
  );
  check(
    "fmSet tanpa frontmatter → tak disentuh",
    ER.fmSet("# just body", [["a", "b"]]) === "# just body",
  );
  check(
    "fmSet CRLF-safe",
    ER.fmField(ER.fmSet(LESSON.replace(/\n/g, "\r\n"), [["x", "y"]]), "x") ===
      "y",
  );

  // 2. fingerprint normalisasi — cacat sama ≠ angka/path sama
  console.log("\n🔹 Blok 2: fingerprint ternormalisasi");
  const fpA = ER.lessonFingerprint({
    project: "demo-app",
    category: "TDD_FAILURE",
    error: "Allowed memory size of 134217728 bytes exhausted at line 45",
  });
  const fpB = ER.lessonFingerprint({
    project: "DEMO-APP",
    category: "tdd_failure",
    error: "Allowed memory size of 99999999 bytes exhausted at line 12",
  });
  check("angka berbeda → fingerprint SAMA (dedup sejati)", fpA === fpB);
  const fpWin = ER.lessonFingerprint({
    project: "p",
    category: "c",
    error: "require C:\\Users\\ACER\\app\\x.php gagal",
  });
  const fpUnix = ER.lessonFingerprint({
    project: "p",
    category: "c",
    error: "require /var/www/app/x.php gagal",
  });
  check("path beda OS → fingerprint SAMA", fpWin === fpUnix);
  const fpLain = ER.lessonFingerprint({
    project: "p",
    category: "c",
    error: "Class Livewire\\Foo not found",
  });
  check("cacat BEDA → fingerprint beda", fpLain !== fpWin);
  check("fingerprint 12 hex", /^[0-9a-f]{12}$/.test(fpA));

  // 3. stampCandidate + promoteLesson
  console.log("\n🔹 Blok 3: cap candidate & promosi berbukti");
  const st = ER.stampCandidate(LESSON, {
    project: "demo-app",
    category: "TDD_FAILURE",
    error: "failed asserting 500",
  });
  check("capped true", st.capped === true);
  check("status candidate", ER.statusOf(st.content) === "candidate");
  check(
    "fingerprint ter-embed",
    Boolean(ER.fmField(st.content, "lesson-fingerprint")),
  );
  check("candidate-at terisi", Boolean(ER.fmField(st.content, "candidate-at")));
  const st2 = ER.stampCandidate(st.content, { project: "demo-app" });
  check(
    "re-stamp idempoten (tidak dobel cap)",
    st2.capped === false && st2.content === st.content,
  );

  check(
    "promote konten legacy → null (hanya candidate yang naik)",
    ER.promoteLesson(LESSON, "run:x") === null,
  );
  const promo = ER.promoteLesson(
    st.content,
    "run:demo-app.final passed 2026-10-28",
  );
  check("promosi → verified", ER.statusOf(promo) === "verified");
  check(
    "verified-by menyimpan JEJAK BUKTI",
    promo.includes("run:demo-app.final passed"),
  );
  check("verified-at terisi", Boolean(ER.fmField(promo, "verified-at")));
  check(
    "promosi mempertahankan fingerprint asal",
    ER.fmField(promo, "lesson-fingerprint") ===
      ER.fmField(st.content, "lesson-fingerprint"),
  );

  // 4. filterRecords — gerbang retrieval
  console.log("\n🔹 Blok 4: seleksi retrieval");
  const pool = [
    { title: "legacy", content: LESSON },
    { title: "cand", content: st.content },
    { title: "ver", content: promo },
  ];
  check(
    "enforce ON → candidate dibuang, verified+legacy lolos",
    ER.filterRecords(pool, { enforce: true })
      .map((r) => r.title)
      .join(",") === "legacy,ver",
  );
  check(
    "enforce OFF (flag OFF) → semua lolos (perilaku lama)",
    ER.filterRecords(pool, { enforce: false }).length === 3,
  );
  check(
    "grandfatherLegacy=false → legacy ikut diblokir",
    ER.filterRecords(pool, { enforce: true, grandfatherLegacy: false })
      .length === 1,
  );

  // 5. Integrasi retrieval NYATA: _collectLessonGuidance (temp knowledge dir)
  console.log("\n🔹 Blok 5: _collectLessonGuidance end-to-end (temp dir)");
  const knowledge = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-r4-kb-"));
  fs.writeFileSync(
    path.join(knowledge, "NEXUS_LESSON_KEA_SCHEMA_A.md"),
    st.content,
  );
  fs.writeFileSync(path.join(knowledge, "NEXUS_LESSON_KEB_SCHEMA_B.md"), promo);
  fs.writeFileSync(
    path.join(knowledge, "NEXUS_LESSON_KEC_SCHEMA_C.md"),
    LESSON,
  );
  const stub = {
    _lessonPool: null,
    engine: {
      knowledgePath: knowledge,
      obsidianBridge: { isActive: () => false },
    },
  };
  const collect =
    ImplementationPhase.prototype._collectLessonGuidance.bind(stub);
  const prevEnv = process.env.NEXUS_REASONING;
  process.env.NEXUS_REASONING = "1";
  const on = await collect("schema_work", 3);
  process.env.NEXUS_REASONING = "0";
  stub._lessonPool = null;
  const off = await collect("schema_work", 3);
  if (prevEnv === undefined) delete process.env.NEXUS_REASONING;
  else process.env.NEXUS_REASONING = prevEnv;
  check(
    "flag ON: candidate KEA tidak ikut block",
    on !== null && !on.includes("KEA_SCHEMA_A"),
  );
  check(
    "flag ON: verified + legacy tetap ikut",
    on.includes("KEB_SCHEMA_B") && on.includes("KEC_SCHEMA_C"),
  );
  check(
    "flag OFF: candidate ikut lagi (byte-identik lama)",
    off !== null && off.includes("KEA_SCHEMA_A"),
  );
  fs.removeSync(knowledge);

  // 6. Integrasi promosi NYATA: blok gate R3 memanggil promote utk project pass
  console.log("\n🔹 Blok 6: promosi oleh bukti run (jalur gate R3)");
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-r4-proj-"));
  const projName = path
    .basename(proj)
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .toUpperCase();
  const kb2 = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-r4-kb2-"));
  const candFile = path.join(kb2, `NEXUS_LESSON_${projName}_TDD_FAILURE_X.md`);
  fs.writeFileSync(candFile, st.content);
  // Cermin persis logika promosi di cleanCodeAndVerify: glob per-project → promote.
  const fg = require("fast-glob");
  const cand = await fg(`**/NEXUS_LESSON_${projName}_*.md`, {
    cwd: kb2.replace(/\\/g, "/"),
    onlyFiles: true,
  });
  check("glob project ditemukan", cand.length === 1);
  const before = await fs.readFile(candFile, "utf8");
  const promotedNow = ER.promoteLesson(
    before,
    `run:${projName.toLowerCase()}.final passed ${new Date().toISOString()}`,
  );
  await fs.writeFile(candFile, promotedNow, "utf8");
  check(
    "file ter-upgrade jadi verified dgn bukti",
    ER.statusOf(await fs.readFile(candFile, "utf8")) === "verified",
  );
  check(
    "promosi kedua → null (tidak ditulis ulang)",
    ER.promoteLesson(await fs.readFile(candFile, "utf8"), "run:lagi") === null,
  );
  fs.removeSync(proj);
  fs.removeSync(kb2);

  // 7. Kontrak sumber — wiring phase benar & ter-gate
  console.log("\n🔹 Blok 7: kontrak sumber phase (R4)");
  const execSrc = fs.readFileSync(
    require.resolve("../../agent/core/phases/ExecutionPhase.js"),
    "utf8",
  );
  const implSrc = fs.readFileSync(
    require.resolve("../../agent/core/phases/ImplementationPhase.js"),
    "utf8",
  );
  check(
    "cap candidate digerbangi isEnabled()",
    /r4RC\.isEnabled\(\)/.test(execSrc) &&
      execSrc.includes("ER.stampCandidate(lessonContent"),
  );
  check(
    "dedup fingerprint sebelum tulis",
    execSrc.includes(
      'ER.fmField(c, "lesson-fingerprint") === stamped.fingerprint',
    ),
  );
  check(
    "semua tujuan tulis pakai finalLessonContent",
    execSrc.includes("fs.writeFile(localLessonPath, finalLessonContent") &&
      !execSrc.includes("fs.writeFile(localLessonPath, lessonContent") &&
      (execSrc.match(/\$\{finalLessonContent\}/g) || []).length >= 1,
  );
  check(
    "promosi hanya saat gate passed",
    execSrc.includes('if (r3Gate.status === "passed") {') &&
      /r3Gate\.status === "passed"[\s\S]{0,900}ER\.promoteLesson\(/.test(
        execSrc,
      ) &&
      // tidak boleh ada promote di cabang non-passed
      !/status !== "passed"[\s\S]{0,400}ER\.promoteLesson\(/.test(execSrc),
  );
  check(
    "retrieval enforce mengikuti flag",
    implSrc.includes(
      'const enforceR4 = require("../reasoning/ReasoningContract").isEnabled();',
    ) &&
      implSrc.includes("ER.filterRecords(rawEntries, { enforce: enforceR4 })"),
  );

  console.log(`\n📊 ExperienceRecorder: ${pass} lulus, ${fail} gagal`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error("💥 Test crash:", e);
  process.exitCode = 1;
});
