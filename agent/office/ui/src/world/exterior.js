// agent/office/ui/src/world/exterior.js — dunia EKSTERIOR di sekeliling gedung Nexus Office.
// Modul terpisah & mudah dimatikan: scene.js memanggil createExterior() hanya bila
// flag `EXT_ON` true. Eksterior TIDAK menyentuh isi lantai (L1/L2/L3) — ia group sendiri
// di koordinat dunia. Geometri sederhana, material di-reuse, tanpa shadow berat.
import * as THREE from "three";
import { textPlane } from "../sprites.js";

// Konvensi orientasi gedung (sama dgn scene.js):
//   • denah W×D (x −W/2..W/2, z −D/2..D/2), lantai n berpusat Y=(n-1)*floorH
//   • DEPAN = +z (pintu masuk lobi di x=0) · BELAKANG = −z (garasi)
export function createExterior({
  W = 86,
  D = 52,
  topY = 24,
  night = true,
} = {}) {
  const group = new THREE.Group();
  group.name = "nexus-exterior";

  // ── material bersama (reuse) ──
  const earthMat = new THREE.MeshStandardMaterial({
    color: 0x33402f,
    roughness: 1,
  });
  const plazaMat = new THREE.MeshStandardMaterial({
    color: 0x59626e,
    roughness: 0.95,
  });
  const walkMat = new THREE.MeshStandardMaterial({
    color: 0x727c88,
    roughness: 0.9,
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x9aa3ad,
    roughness: 0.5,
    metalness: 0.3,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    // kontras terhadap dinding batu abu (0x9aa3ad) → pintu terbaca di tema gelap/terang
    color: 0x1f6f8b,
    roughness: 0.15,
    metalness: 0.2,
    transparent: true,
    opacity: 0.55,
    emissive: 0x0b2b38,
    emissiveIntensity: 0.6,
  });
  const neonMat = new THREE.MeshStandardMaterial({
    color: 0x8be9ff,
    emissive: 0x8be9ff,
    emissiveIntensity: night ? 1.0 : 0.5,
    roughness: 0.4,
  });
  // bahan lampu menyala (tiang lampu + bawah kanopi); intensitas di-toggle setNight.
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xffe6a8,
    emissive: 0xffd27a,
    emissiveIntensity: night ? 1.2 : 0.25,
    roughness: 0.5,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x5a4030,
    roughness: 0.95,
  });
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0x3f6b45,
    roughness: 0.9,
  });
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x2b3340,
    roughness: 0.6,
    metalness: 0.4,
  });
  const borderMat = new THREE.MeshStandardMaterial({
    color: 0x7b8695,
    roughness: 0.85,
  });
  const skylineMat = new THREE.MeshStandardMaterial({
    color: 0x1a2534,
    roughness: 1,
  });

  const noShadow = (m) => {
    m.userData._noShadow = true;
    return m;
  };

  // ── TANAH: hamparan luas supaya gedung tak terasa melayang ──
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), earthMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.2;
  group.add(noShadow(ground));

  // ── PLAZA: pelataran terang mengelilingi denah gedung ──
  const plaza = new THREE.Mesh(
    new THREE.PlaneGeometry(W + 44, D + 44),
    plazaMat,
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.y = -0.05;
  group.add(noShadow(plaza));

  // ── JALAN SETAPAK depan: sejajar jalur hijau lobi (di sumbu x=0) ──
  const walk = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 22), walkMat);
  walk.rotation.x = -Math.PI / 2;
  walk.position.set(0, 0.0, D / 2 + 11);
  group.add(noShadow(walk));

  // ── PINTU MASUK DEPAN (portal) — di luar denah, sejajar pintu lobi x=0 ──
  const fz = D / 2 + 1; // tepat di depan rim depan gedung
  const door = new THREE.Group();
  for (const s of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1, 6, 1), stoneMat);
    pillar.position.set(s * 4.5, 3, fz);
    door.add(pillar);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(11, 1, 1.2), stoneMat);
  lintel.position.set(0, 6.2, fz);
  door.add(lintel);
  // dua daun pintu kaca (transparan → tak menutupi interior)
  for (const s of [-1, 1]) {
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(3.6, 5.2, 0.15),
      glassMat,
    );
    leaf.position.set(s * 1.9, 2.7, fz);
    door.add(noShadow(leaf));
  }
  // kanopi kecil di atas pintu
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(13, 0.4, 5), stoneMat);
  canopy.position.set(0, 6.9, fz + 1.5);
  door.add(canopy);
  // lampu kecil di bawah kanopi → pintu terbaca sebagai entrance saat gelap
  const underLight = new THREE.Mesh(
    new THREE.BoxGeometry(10, 0.18, 0.5),
    glowMat,
  );
  underLight.position.set(0, 6.65, fz + 1.4);
  door.add(noShadow(underLight));
  // pegangan kontras tiap daun pintu
  for (const s of [-1, 1]) {
    const handle = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 1.4, 0.12),
      neonMat,
    );
    handle.position.set(s * 0.4, 2.7, fz + 0.15);
    door.add(noShadow(handle));
  }
  group.add(door);

  // ── PAPAN NAMA "NEXUS" bercahaya di atas pintu (menghadap +z / kamera depan) ──
  const sign = textPlane("NEXUS", {
    size: 120,
    bg: "rgba(0,0,0,0)",
    fg: "#8be9ff",
    worldHeight: 2.6,
  });
  sign.position.set(0, 8.6, fz + 0.2);
  group.add(noShadow(sign));
  const signBar = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, 0.3), neonMat);
  signBar.position.set(0, 7.4, fz + 0.2);
  group.add(noShadow(signBar));

  // ── POHON & TIANG LAMPU di sepanjang jalan setapak (menuntun ke pintu) ──
  const addTree = (x, z) => {
    const t = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.35, 2, 6),
      trunkMat,
    );
    trunk.position.y = 1;
    t.add(trunk);
    const crown = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.5, 0),
      leafMat,
    );
    crown.position.y = 2.8;
    t.add(crown);
    t.position.set(x, 0, z);
    t.traverse(noShadow);
    group.add(t);
  };
  const addLamp = (x, z) => {
    const l = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 4, 6),
      poleMat,
    );
    pole.position.y = 2;
    l.add(pole);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 10, 10),
      glowMat,
    );
    head.position.y = 4.1;
    l.add(head);
    l.position.set(x, 0, z);
    l.traverse(noShadow);
    group.add(l);
  };
  // deret di kiri-kanan jalan setapak (sumbu x=0, z depan gedung)
  for (const dz of [D / 2 + 5, D / 2 + 13, D / 2 + 21]) {
    addLamp(-3.2, dz);
    addLamp(3.2, dz);
  }
  for (const [tx, tz] of [
    [-9, D / 2 + 8],
    [9, D / 2 + 8],
    [-13, D / 2 + 18],
    [13, D / 2 + 18],
  ]) {
    addTree(tx, tz);
  }

  // ── BORDIR TEPI PLAZA: bingkai batu tipis mengelilingi pelataran ──
  const pw = W + 44;
  const pd = D + 44;
  for (const [bx, bz, bw, bd] of [
    [0, pd / 2, pw, 1],
    [0, -pd / 2, pw, 1],
    [pw / 2, 0, 1, pd],
    [-pw / 2, 0, 1, pd],
  ]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.4, bd), borderMat);
    bar.position.set(bx, 0.15, bz);
    group.add(noShadow(bar));
  }

  // ── CAKRAWALA: siluet gedung jauh agar tanah tak melebur dgn latar gelap ──
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2;
    const r = 150 + (i % 3) * 18;
    const h = 12 + (i % 4) * 8;
    const blk = new THREE.Mesh(new THREE.BoxGeometry(14, h, 14), skylineMat);
    blk.position.set(Math.cos(ang) * r, h / 2 - 1, Math.sin(ang) * r);
    group.add(noShadow(blk));
  }

  return {
    group,
    neonMat,
    // Tema (dipanggil scene.js dari _applyTheme). Tahap 3 memperluas ke lampu/jendela.
    setNight(n) {
      neonMat.emissiveIntensity = n ? 1.0 : 0.5;
      // lampu taman/kanopi menyala terang saat tema gelap, redup saat terang
      glowMat.emissiveIntensity = n ? 1.2 : 0.25;
    },
    dispose() {
      group.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose?.());
          else m?.dispose?.();
        }
      });
    },
  };
}
