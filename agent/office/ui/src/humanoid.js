// agent/office/ui/src/humanoid.js — karakter humanoid low-poly semi-realistis.
//
// Prosedural murni dari primitif three.js (kapsul, bola, kotak, silinder) — TANPA
// dependensi baru & TANPA aset eksternal. Satu pabrik `createHumanoid(config)` dipakai
// di semua lantai. Tampilan ditentukan oleh `config` per peran (lihat `resolveLook`).
//
// Yang DIPERTAHANKAN agar fitur lama tetap jalan:
//   • Group yang dikembalikan ber-origo di telapak kaki (y=0), sama seperti sebelumnya.
//   • `userData.arms = [armL, armR]` (pivot bahu) — dipakai animasi ayun lama.
//   • `userData.headTop` (tinggi ubun-ubun) — acuan penempatan label nama.
//   • `userData.rig` berisi grup tiap SENDI (bahu/siku/pinggul/lutut/leher) supaya
//     bisa dianimasikan; `userData.detail` (wajah+rambut+aksesori) untuk LOD.
//
// Performa (Tahap 4): geometri & material DI-CACHE & DIBAGI antar karakter; LOD lewat
// `setLod(false)` untuk karakter jauh (matikan detail + perlambat animasi).

import * as THREE from "three";

// ── Cache bersama (dibagi antar karakter) ─────────────────────────────────────
const _geoCache = new Map();
function geo(key, make) {
  let g = _geoCache.get(key);
  if (!g) {
    g = make();
    _geoCache.set(key, g);
  }
  return g;
}
const CAP = (r, len, seg = 6) =>
  geo(
    `cap_${r.toFixed(3)}_${len.toFixed(3)}_${seg}`,
    () =>
      // silinder badan + dua kubah; origo di PUSAT geometri
      new THREE.CapsuleGeometry(r, Math.max(0.001, len), 3, seg),
  );
const BOX = (w, h, d) =>
  geo(
    `box_${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`,
    () => new THREE.BoxGeometry(w, h, d),
  );
const SPH = (r, w = 12, h = 10) =>
  geo(`sph_${r.toFixed(3)}_${w}_${h}`, () => new THREE.SphereGeometry(r, w, h));
const CYL = (rt, rb, h, s = 10) =>
  geo(
    `cyl_${rt.toFixed(3)}_${rb.toFixed(3)}_${h.toFixed(3)}_${s}`,
    () => new THREE.CylinderGeometry(rt, rb, h, s),
  );

const _matCache = new Map();
function mat(color, rough = 0.62, metal = 0) {
  const key = `${color}_${rough}_${metal}`;
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: rough,
      metalness: metal,
    });
    _matCache.set(key, m);
  }
  return m;
}

// ── RNG deterministik dari nama (karakter sama → tampilan sama tiap muat) ──────
function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Palet terbatas (agar material ter-bagi, bukan per-karakter unik) ───────────
const SKINS = [0xf1c49b, 0xe0ac69, 0xc68642, 0x8d5524, 0xffd8b8, 0xa9714b];
const HAIRS = [0x2b2118, 0x4a3324, 0x111318, 0x6b4a2a, 0x8a8f98, 0x35302a];
const HAIRSTYLES = ["short", "crop", "bun", "side", "buzz", "long"];
// Cloth "serumpun" — warna baju dipilih deterministik dari nama untuk agen tak dikenal.
const CLOTHS = [
  0x4cc2ff, 0x38d39f, 0xffb454, 0xc58af0, 0xff6b6b, 0x7aa2ff, 0x9ad0ff,
  0xf2c14e,
];
const PANTS = [0x2f3a4a, 0x39424f, 0x2b3340, 0x414a57, 0x22303f];

// Tabel tampilan per peran/agen (label + aksesoris). Nilai angka BUKAN data — murni
// kosmetik. Agen yang tak terdaftar dapat tampilan deterministik dari namanya.
export const ROLE_LOOK = {
  // agen utama sistem
  runner: { cloth: 0xf2a03d, vest: 0xffffff, acc: "headband", hair: "buzz" },
  distiller: {
    cloth: 0x4cc2ff,
    pants: 0x2b3a5a,
    vest: 0x2f6da8,
    acc: "glasses",
    hair: "long",
  },
  machinist: {
    cloth: 0xff8c42,
    pants: 0x3a2a22,
    vest: 0x6b4a2a,
    acc: "cap",
    hair: "buzz",
  },
  rag: { cloth: 0x38d39f, vest: 0x2c8f6b, acc: "glasses", hair: "bun" },
  guard: { cloth: 0xffb454, pants: 0x2f3a2a, acc: "helmet", hair: "crop" },
  // petugas lobi
  receptionist: {
    cloth: 0xe7b7d6,
    pants: 0x3a3550,
    acc: "lanyard",
    hair: "bun",
  },
  courier: { cloth: 0x9ad0ff, pants: 0x2f3a4a, acc: "cap", hair: "short" },
  // tamu / proyek di lobi — set berbeda dari agen (topi kasual, tanpa aksesori teknis)
  guest: { cloth: 0x7aa2ff, pants: 0x414a57, acc: "none", hair: "side" },
  // scanner dikenal → aksesori pembeda (sesuai contoh tugas)
  "cyber-security": { cloth: 0x3a4a63, acc: "headset", hair: "hood" },
  "ux-engineer": { cloth: 0xc58af0, acc: "glasses", hair: "long" },
  // bot roster 5 (Office Kru) — pembeda untuk scanner yang naik jadi agen
  "qa-page-health-scanner": { cloth: 0xff8c42, acc: "headset", hair: "crop" },
  "docs-coverage-scanner": { cloth: 0xe8d591, acc: "glasses", hair: "long" },
  "testing-e2e-scanner": { cloth: 0x38d39f, acc: "visor", hair: "buzz" },
  "seo-analyzer": { cloth: 0x38d39f, acc: "visor", hair: "buzz" },
  // roster kanonik (fallback)
  orchestrator: { cloth: 0xf2c14e, acc: "lanyard", hair: "side" },
  coder: { cloth: 0x4cc2ff, acc: "headset", hair: "crop" },
  qa: { cloth: 0x38d39f, acc: "visor", hair: "short" },
  pm: { cloth: 0xc58af0, acc: "vest", hair: "bun" },
  auditor: { cloth: 0xff8c42, acc: "glasses", hair: "buzz" },
};

// Selesaikan config tampilan dari kunci peran/nama + override. Deterministik.
export function resolveLook(key = "guest", extra = {}) {
  const rnd = mulberry(hash32(key));
  const base = ROLE_LOOK[key] || {};
  // Bila tak terdaftar → warna serumpun deterministik supaya tiap agen L2 BERBEDA.
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const cfg = {
    skin: SKINS[Math.floor(rnd() * SKINS.length)],
    cloth: base.cloth ?? pick(CLOTHS),
    pants: base.pants ?? pick(PANTS),
    vest: base.vest ?? null,
    shoe: 0x20242c,
    hair: base.hair ?? (rnd() < 0.14 ? "bald" : pick(HAIRSTYLES)),
    hairColor: HAIRS[Math.floor(rnd() * HAIRS.length)],
    acc:
      base.acc ?? (rnd() < 0.4 ? "none" : pick(["glasses", "lanyard", "none"])),
    // Variasi tubuh ringan deterministik (tinggi & lebar bahu).
    height: 0.95 + rnd() * 0.11,
    shoulder: 0.92 + rnd() * 0.16,
    phase: rnd() * Math.PI * 2, // offset animasi agar tak serempak
    pose: "stand",
    ...extra,
  };
  return cfg;
}

// ── Pembangun anggota gerak dengan PIVOT di ujung atas (untuk grup sendi) ──────
function limbDown(radius, len, material, capLen) {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(
    CAP(radius, capLen ?? Math.max(0.02, len - radius)),
    material,
  );
  mesh.position.y = -len / 2; // badan kapsul menggantung dari pivot (y=0)
  g.add(mesh);
  return { group: g, mesh };
}

// ── Pabrik humanoid ────────────────────────────────────────────────────────────
// config = hasil resolveLook. Mengembalikan THREE.Group (origo telapak kaki).
export function createHumanoid(config = {}) {
  const c = { ...resolveLook("guest"), ...config };
  const g = new THREE.Group();
  const skin = mat(c.skin, 0.7);
  const cloth = mat(c.cloth, 0.68);
  const pants = mat(c.pants, 0.72);
  const shoe = mat(c.shoe, 0.5);
  const hair = mat(c.hairColor, 0.85);

  // Dimensi dasar (satuan; dikali c.height via scale group). ±7 kepala.
  const hipY = 0.92;
  const waistY = 1.06;
  const chestY = 1.3;
  const shoulderY = 1.44;
  const neckY = 1.5;
  const headY = 1.63;
  const headR = 0.135;
  const shoulderHalf = 0.2 * c.shoulder;
  const hipHalf = 0.1;

  // Grup tubuh: seluruh bagian (kecuali root) agar pose duduk bisa diturunkan seragam.
  const body = new THREE.Group();

  // Tulang punggung: pinggul + perut + dada (kotak ramping → siluet berpakaian).
  const pelvis = new THREE.Mesh(BOX(0.3, 0.22, 0.2), pants);
  pelvis.position.y = hipY;
  const belly = new THREE.Mesh(BOX(0.3, 0.2, 0.19), cloth);
  belly.position.y = waistY;
  const chest = new THREE.Mesh(BOX(0.42, 0.32, 0.22), cloth);
  chest.position.y = chestY;
  body.add(pelvis, belly, chest);

  // Rompi/outer (aksesori) menumpuk di dada.
  if (c.vest) {
    const vest = new THREE.Mesh(BOX(0.44, 0.34, 0.25), mat(c.vest, 0.6));
    vest.position.y = chestY;
    vest.position.z = -0.005;
    body.add(vest);
  }

  // Leher + KEPALA (grup agar bisa menoleh/menunduk).
  const head = new THREE.Group();
  head.position.y = neckY;
  body.add(head);
  const neck = new THREE.Mesh(CYL(0.05, 0.06, 0.1), skin);
  neck.position.y = 0.02;
  head.add(neck);
  const skull = new THREE.Mesh(SPH(headR), skin);
  skull.scale.set(0.94, 1.12, 0.98);
  skull.position.y = headY - neckY;
  head.add(skull);

  // Grup detail (wajah+rambut+aksesori) — bisa dimatikan utk LOD.
  const detail = new THREE.Group();
  detail.position.y = headY - neckY;
  head.add(detail);

  // Wajah sederhana: mata, alis, hidung, mulut (muka ke +z).
  const eyeW = 0.045;
  const eyeY = 0.015;
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(SPH(0.02, 8, 6), mat(0x1a1f2b, 0.3));
    eye.position.set(s * eyeW, eyeY, headR * 0.82);
    detail.add(eye);
    const brow = new THREE.Mesh(BOX(0.05, 0.012, 0.01), hair);
    brow.position.set(s * eyeW, eyeY + 0.05, headR * 0.86);
    detail.add(brow);
  }
  const nose = new THREE.Mesh(BOX(0.02, 0.05, 0.03), skin);
  nose.position.set(0, -0.02, headR * 0.92);
  detail.add(nose);
  const mouth = new THREE.Mesh(BOX(0.05, 0.012, 0.01), mat(0x7a3b3b, 0.6));
  mouth.position.set(0, -0.07, headR * 0.86);
  detail.add(mouth);

  // Rambut / tutup kepala sesuai gaya.
  buildHair(detail, c, headR, hair);

  // Aksesori pembeda (kacamata, headset, visor, lanyard, topi, dsb).
  buildAccessory(detail, c, headR, skull);

  // ── LENGAN (pivot bahu → grup siku → tangan) ──
  const armUpper = 0.28;
  const armFore = 0.26;
  const arms = [];
  const hands = [];
  const forearms = [];
  for (const s of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(s * (shoulderHalf + 0.02), shoulderY, 0);
    const upper = limbDown(0.06, armUpper, cloth);
    shoulder.add(upper.group);
    const elbow = new THREE.Group();
    elbow.position.y = -armUpper;
    const fore = limbDown(0.05, armFore, skin);
    elbow.add(fore.group);
    const hand = new THREE.Mesh(SPH(0.06, 8, 6), skin);
    hand.scale.set(0.8, 1, 0.6);
    hand.position.y = -armFore;
    elbow.add(hand);
    shoulder.add(elbow);
    body.add(shoulder);
    arms.push(shoulder);
    forearms.push(elbow);
    hands.push(hand);
  }

  // ── KAKI (pivot pinggul → grup lutut → sepatu) ──
  const thighLen = 0.44;
  const shinLen = 0.42;
  const legs = [];
  const knees = [];
  for (const s of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(s * hipHalf, hipY, 0);
    const thigh = limbDown(0.08, thighLen, pants);
    hip.add(thigh.group);
    const knee = new THREE.Group();
    knee.position.y = -thighLen;
    const shin = limbDown(0.065, shinLen, pants);
    knee.add(shin.group);
    const foot = new THREE.Mesh(BOX(0.12, 0.08, 0.24), shoe);
    foot.position.set(0, -shinLen + 0.01, 0.06);
    knee.add(foot);
    hip.add(knee);
    body.add(hip);
    legs.push(hip);
    knees.push(knee);
  }

  // ── Pose duduk (opsional) — kalibrasi: kursi dudukan≈0.52, meja≈0.99 ──
  // Pinggul diturunkan ke tinggi dudukan via offset grup body; kaki dibengkokkan applySit.
  const drop = c.pose === "sit" ? hipY - (c.seatH ?? 0.5) : 0;
  body.position.y = -drop;
  g.add(body);
  const rig = { body, head, arms, forearms, hands, legs, knees, chest, pelvis };
  if (c.pose === "sit") applySit(rig, c);

  g.scale.setScalar(c.height);

  const headTop = (headY + headR * 1.15 - drop) * c.height;
  g.userData = {
    kind: "humanoid",
    config: c,
    rig,
    arms, // backward-compat: animasi lama mengayun arms[i].rotation.x
    head,
    detail,
    headTop,
    footY: 0,
    // simpan rotasi awal utk animasi relatif
    base: collectBase(rig),
    // matikan/aktifkan detail utk karakter jauh (LOD)
    setLod(on) {
      detail.visible = on;
    },
  };
  return g;
}

// kumpulkan rotasi/posisi awal tiap sendi agar animasi tak menumpuk di atas pose dasar
function collectBase(rig) {
  const snap = (o) => ({
    rx: o.rotation.x,
    ry: o.rotation.y,
    rz: o.rotation.z,
    py: o.position.y,
  });
  return {
    head: snap(rig.head),
    arms: rig.arms.map(snap),
    forearms: rig.forearms.map(snap),
    legs: rig.legs.map(snap),
    knees: rig.knees.map(snap),
    chest: snap(rig.chest),
  };
}

// Terapkan rotasi sendi utk pose duduk yang benar (pinggul di dudukan, paha mendatar,
// betis turun, tangan ke depan di meja). Dipakai saat config.pose === 'sit'.
function applySit(rig, c) {
  // paha mendatar ke depan, betis menjuntai, telapak di depan (tak menembus meja)
  for (let i = 0; i < 2; i++) {
    rig.legs[i].rotation.x = -Math.PI / 2 + 0.12;
    rig.knees[i].rotation.x = Math.PI / 2 - 0.12;
  }
  // tangan ke depan di atas meja (siku tekuk, lengan sedikit maju)
  rig.arms[0].rotation.x = -0.5;
  rig.arms[1].rotation.x = -0.5;
  rig.forearms[0].rotation.x = -0.7;
  rig.forearms[1].rotation.x = -0.7;
  rig.head.rotation.x = 0.04; // sedikit menunduk
}

// ── Rambut ───────────────────────────────────────────────────────────────────
function buildHair(detail, c, headR, hairMat) {
  if (c.hair === "bald") return;
  const cap = new THREE.Mesh(SPH(headR * 1.03, 12, 8), hairMat);
  cap.scale.set(1, 0.9, 1);
  cap.position.y = headR * 0.18;
  // potong bagian bawah agar tak menutupi wajah
  cap.userData = {};
  detail.add(cap);
  if (c.hair === "long") {
    const back = new THREE.Mesh(
      BOX(headR * 1.5, headR * 1.6, headR * 0.7),
      hairMat,
    );
    back.position.set(0, -headR * 0.5, -headR * 0.55);
    detail.add(back);
  } else if (c.hair === "bun") {
    const bun = new THREE.Mesh(SPH(headR * 0.5, 8, 6), hairMat);
    bun.position.set(0, headR * 0.75, -headR * 0.7);
    detail.add(bun);
  } else if (c.hair === "side") {
    const sweep = new THREE.Mesh(
      BOX(headR * 1.9, headR * 0.4, headR * 1.4),
      hairMat,
    );
    sweep.position.set(headR * 0.1, headR * 0.75, 0);
    sweep.rotation.z = 0.12;
    detail.add(sweep);
  } else if (c.hair === "hood") {
    const hood = new THREE.Mesh(SPH(headR * 1.4, 12, 8), mat(c.cloth, 0.7));
    hood.scale.set(1, 1.05, 1.05);
    hood.position.set(0, headR * 0.1, -headR * 0.25);
    detail.add(hood);
  }
  // "crop"/"buzz"/"short": cukup cap di atas.
}

// ── Aksesori pembeda ───────────────────────────────────────────────────────────
function buildAccessory(detail, c, headR, skull) {
  const dark = mat(0x1c212b, 0.4, 0.3);
  switch (c.acc) {
    case "glasses": {
      const frame = mat(0x22262e, 0.3, 0.5);
      for (const s of [-1, 1]) {
        const lens = new THREE.Mesh(BOX(0.06, 0.045, 0.008), frame);
        lens.position.set(s * 0.045, 0.015, headR * 0.98);
        detail.add(lens);
      }
      const bridge = new THREE.Mesh(BOX(0.03, 0.008, 0.008), frame);
      bridge.position.set(0, 0.015, headR * 0.98);
      detail.add(bridge);
      break;
    }
    case "visor": {
      const visor = new THREE.Mesh(
        BOX(headR * 1.9, 0.05, 0.02),
        mat(0x35d0ff, 0.2, 0.6),
      );
      visor.material.transparent = true;
      visor.material.opacity = 0.65;
      visor.position.set(0, 0.03, headR * 1.0);
      detail.add(visor);
      break;
    }
    case "headset": {
      const band = new THREE.Mesh(TORUS(headR * 1.1, 0.02), dark);
      band.position.y = headR * 0.2;
      band.rotation.x = Math.PI / 2;
      detail.add(band);
      for (const s of [-1, 1]) {
        const cup = new THREE.Mesh(CYL(0.05, 0.05, 0.04, 10), dark);
        cup.rotation.z = Math.PI / 2;
        cup.position.set(s * headR * 1.02, 0, 0);
        detail.add(cup);
      }
      const mic = new THREE.Mesh(CYL(0.012, 0.012, 0.12, 6), dark);
      mic.position.set(-headR * 0.9, -0.05, headR * 0.5);
      mic.rotation.x = Math.PI / 2.4;
      detail.add(mic);
      break;
    }
    case "cap": {
      const crown = new THREE.Mesh(
        SPH(headR * 1.05, 10, 6),
        mat(c.vest || c.cloth, 0.6),
      );
      crown.scale.set(1, 0.6, 1);
      crown.position.y = headR * 0.55;
      detail.add(crown);
      const brim = new THREE.Mesh(
        BOX(headR * 1.2, 0.02, headR * 0.9),
        mat(c.vest || c.cloth, 0.6),
      );
      brim.position.set(0, headR * 0.5, headR * 1.1);
      detail.add(brim);
      break;
    }
    case "helmet": {
      const shell = new THREE.Mesh(
        SPH(headR * 1.2, 12, 8),
        mat(0x3a4a63, 0.4, 0.5),
      );
      shell.scale.set(1, 0.95, 1);
      shell.position.y = headR * 0.25;
      detail.add(shell);
      break;
    }
    case "beret": {
      const beret = new THREE.Mesh(SPH(headR * 1.1, 10, 6), mat(c.cloth, 0.55));
      beret.scale.set(1, 0.4, 1);
      beret.position.set(-headR * 0.2, headR * 0.7, 0);
      detail.add(beret);
      break;
    }
    case "lanyard": {
      const strapMat = mat(0x2a6df0, 0.6);
      const strap = new THREE.Mesh(BOX(0.02, 0.22, 0.01), strapMat);
      strap.position.set(0, -headR * 1.6, headR * 0.9);
      detail.add(strap);
      const badge = new THREE.Mesh(BOX(0.08, 0.06, 0.006), mat(0xe8edf4, 0.5));
      badge.position.set(0, -headR * 2.4, headR * 0.9);
      detail.add(badge);
      break;
    }
    default:
      break; // 'none'
  }
}

// Torus jarang dipakai — cache manual sekali.
let _torusGeo = null;
function TORUS(r, tube) {
  if (!_torusGeo) _torusGeo = new THREE.TorusGeometry(0.15, 0.02, 8, 16);
  return _torusGeo;
}

// ── Animasi prosedural ───────────────────────────────────────────────────────
// mode: 'idle' | 'walk' | 'work' | 'done' | 'failed'. Ringan, tanpa aset animasi.
// opts: { t, dt, phase, seated, gesture } — gesture = {type:'done'|'failed', start}.
// character diam (mode idle) tetap "bernapas" halus; jauh (LOD) dilewati pemanggil.
export function animateHumanoid(g, mode, opts = {}) {
  const u = g.userData;
  if (!u || u.kind !== "humanoid") return;
  const rig = u.rig;
  const base = u.base;
  const t = opts.t ?? 0;
  const ph = (u.config.phase || 0) + (opts.phase || 0);
  const spd = mode === "walk" ? 6.2 : 1;

  const setArm = (i, x, y = 0) => {
    rig.arms[i].rotation.x = base.arms[i].rx + x;
    rig.arms[i].rotation.y = base.arms[i].ry + y;
  };
  const setFore = (i, x) => {
    rig.forearms[i].rotation.x = base.forearms[i].rx + x;
  };
  const setLeg = (i, x) => {
    rig.legs[i].rotation.x = base.legs[i].rx + x;
    rig.knees[i].rotation.x = base.knees[i].rx + Math.max(0, -x) * 0.8;
  };

  // gesture sesaat (done/failed) punya prioritas lalu kembali ke mode dasar
  const gest = opts.gesture;
  let gp = gest ? (t - gest.start) / 1.6 : 2; // durasi ~1.6 dtk
  if (gest && gp < 1) {
    const e = Math.sin(gp * Math.PI); // naik-turun mulus
    if (gest.type === "done") {
      setArm(0, -2.4 * e); // angkat tangan (selebrasi)
      rig.head.rotation.x = base.head.rx - 0.2 * e;
      return;
    } else {
      setArm(0, -0.3 * e);
      setArm(1, -0.3 * e);
      rig.head.rotation.x = base.head.rx + 0.25 * e; // menunduk kecewa
      rig.head.rotation.y = base.head.ry + Math.sin(t * 14) * 0.25 * e; // geleng
      return;
    }
  }

  switch (mode) {
    case "walk": {
      const s = Math.sin(t * spd + ph);
      setArm(0, s * 0.5);
      setArm(1, -s * 0.5);
      setFore(0, -0.2);
      setFore(1, -0.2);
      setLeg(0, -s * 0.55);
      setLeg(1, s * 0.55);
      rig.head.rotation.x = base.head.rx;
      rig.head.rotation.y = base.head.ry;
      break;
    }
    case "work": {
      // duduk mengetik: lengan tetap di pose dasar, siku naik-turun bergantian,
      // kepala menunduk ke layar (relatif base agar tak dobel-rotasi saat duduk)
      const k = Math.sin(t * 9 + ph);
      const k2 = Math.sin(t * 9 + ph + Math.PI);
      setArm(0, 0);
      setArm(1, 0);
      setFore(0, Math.max(0, k) * 0.16);
      setFore(1, Math.max(0, k2) * 0.16);
      rig.head.rotation.x = base.head.rx + 0.2;
      rig.head.rotation.y = base.head.ry + Math.sin(t * 0.6 + ph) * 0.05;
      break;
    }
    case "idle":
    default: {
      const b = Math.sin(t * 1.6 + ph); // napas halus
      rig.chest.position.y = base.chest.py + b * 0.006;
      rig.head.rotation.x = base.head.rx + Math.sin(t * 0.5 + ph) * 0.03;
      rig.head.rotation.y = base.head.ry + Math.sin(t * 0.32 + ph * 1.7) * 0.08;
      const sway = Math.sin(t * 1.1 + ph) * 0.04;
      setArm(0, sway);
      setArm(1, -sway);
      setLeg(0, 0);
      setLeg(1, 0);
      break;
    }
  }
}
