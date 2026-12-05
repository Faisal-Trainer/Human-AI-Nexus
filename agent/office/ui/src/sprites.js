// agent/office/ui/src/sprites.js — helper murni three.js (sprite teks, warna, CSS var)
import * as THREE from "three";

export const STATE_COLORS = {
  working: 0xffb454,
  done: 0x38d39f,
  failed: 0xff6b6b,
  built: 0x4cc2ff,
  idle: 0x5b6675,
};

// Fallback heksa lavender — meniru var(--color-lavender-*) di styles.css supaya
// scene tetap benar walau stylesheet belum terbaca (mis. di luar browser).
export const LAVENDER_FALLBACK = {
  50: "#fbf6fe",
  100: "#f6eafd",
  200: "#efd8fc",
  300: "#e2baf8",
  400: "#ce8af2",
  500: "#bd62ea",
  600: "#aa42db",
  700: "#9330c0",
  800: "#7b2c9d",
  900: "#65257e",
  950: "#460e5d",
};

export function hashColor(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return new THREE.Color().setHSL((h >>> 0) / 4294967295, 0.55, 0.55);
}

// Baca satu CSS custom property dari :root (satu sumber kebenaran = styles.css),
// kembalikan integer heksa untuk three.js; pakai fallback bila tak tersedia.
export function cssHex(varName, fallback) {
  try {
    const v = getComputedStyle(document.documentElement)
      .getPropertyValue(varName)
      .trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) return parseInt(v.slice(1), 16);
  } catch (_) {
    /* getComputedStyle tak tersedia */
  }
  return parseInt(fallback.slice(1), 16);
}

export function textSprite(
  text,
  { fg = "#e8edf4", bg = "rgba(16, 11, 26, 0.92)", size = 44, pad = 18 } = {},
) {
  const cnv = document.createElement("canvas");
  const ctx = cnv.getContext("2d");
  ctx.font = `700 ${size}px "Share Tech Mono", ui-monospace, monospace`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = size + pad * 2;
  cnv.width = w;
  cnv.height = h;
  const c = cnv.getContext("2d");
  // Kotak taktis berpinggir tegas dengan aksen sudut
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  c.strokeStyle = fg;
  c.lineWidth = 2.5;
  c.strokeRect(1.5, 1.5, w - 3, h - 3);
  // Aksen sudut taktis
  c.fillStyle = fg;
  c.fillRect(0, 0, 8, 4);
  c.fillRect(w - 8, 0, 8, 4);
  c.fillRect(0, h - 4, 8, 4);
  c.fillRect(w - 8, h - 4, 8, 4);

  c.font = `700 ${size}px "Share Tech Mono", ui-monospace, monospace`;
  c.fillStyle = fg;
  c.textBaseline = "middle";
  c.fillText(text, pad, h / 2);
  const tex = new THREE.CanvasTexture(cnv);
  tex.anisotropy = 4;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    }),
  );
  const scale = 0.014;
  sprite.scale.set(w * scale, h * scale, 1);
  // Metadata label → dipakai scene.js untuk clamp ukuran (min/max) per jarak.
  sprite.userData._label = true;
  sprite.userData._labelSize = size; // >=28 dianggap label penting (selalu tampil)
  sprite.userData._baseH = h * scale; // tinggi dunia awal
  sprite.userData._ratio = w / h; // rasio aspek (lebar/tinggi)
  sprite.userData._disposeTex = () => tex.dispose();
  return sprite;
}

// Teks pada BIDANG DATAR (PlaneGeometry) yang menempel dinding — bukan billboard.
// Dipakai utk logo/tagline lobi agar posisinya patok & tak "hilang" saat kamera orbit.
// worldHeight = tinggi teks dalam satuan dunia; lebar mengikuti aspect rasio kanvas.
export function textPlane(
  text,
  {
    fg = "#e8edf4",
    bg = "rgba(16, 11, 26, 0.92)",
    size = 44,
    pad = 18,
    worldHeight = 1,
  } = {},
) {
  const cnv = document.createElement("canvas");
  const ctx = cnv.getContext("2d");
  ctx.font = `700 ${size}px "Share Tech Mono", ui-monospace, monospace`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = size + pad * 2;
  cnv.width = w;
  cnv.height = h;
  const c = cnv.getContext("2d");
  if (bg) {
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = fg;
    c.lineWidth = 2.5;
    c.strokeRect(1.5, 1.5, w - 3, h - 3);
  }
  c.font = `700 ${size}px "Share Tech Mono", ui-monospace, monospace`;
  c.fillStyle = fg;
  c.textBaseline = "middle";
  c.fillText(text, pad, h / 2);
  const tex = new THREE.CanvasTexture(cnv);
  tex.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(worldHeight * (w / h), worldHeight),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      toneMapped: false,
    }),
  );
  mesh.userData._disposeTex = () => tex.dispose();
  return mesh;
}
