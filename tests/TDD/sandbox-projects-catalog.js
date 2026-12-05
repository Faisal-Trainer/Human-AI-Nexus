// tests/TDD/sandbox-projects-catalog.js
// Satu sumber kebenaran daftar project per section untuk Nexus Office
// (agent/core/office/OfficeServer.js) dan batch `nexus blueprint --all`.
//
// v3.7: Katalog menjadi PEMBACA MURNI 100-projects-data.js untuk seluruh
// Section 1-10. Blok statis Section 1-3 (salinan phase1_testing.js,
// setup_section2.js, setup_section3.js) sudah dihapus bersama file sumbernya,
// jadi tidak ada lagi daftar ganda yang harus disinkronkan manual.
//
// Entri project di data boleh string atau {name, tags} — di dinormalisasi
// menjadi string nama di sini karena konsumen (OfficeServer, blueprint batch)
// memakai nama untuk path & lookup status.

const dynamic = require("./100-projects-data.js");

const catalog = {};

for (const [id, cfg] of Object.entries(dynamic)) {
  catalog[id] = {
    label: (cfg.title || `Section ${id}`).replace(/^Section\s+\d+:\s*/i, ""),
    projects: (cfg.projects || []).map((p) =>
      typeof p === "string" ? p : p.name,
    ),
    mode: cfg.mode,
    source: "100-projects-data.js",
  };
}

module.exports = catalog;
