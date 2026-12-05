// agent/office/ui/src/furniture.js — factory mesh perabot/agen yang berulang
import * as THREE from "three";
import { createHumanoid, resolveLook } from "./humanoid.js";

// Karakter agen = HUMANOID low-poly (lihat humanoid.js). Dibungkus dari API lama
// `makeAgentMesh(color, {...})` agar SEMUA call-site langsung dapat humanoid tanpa
// mengubah tanda tangan. `color` lama → warna baju; `role` → tampilan/aksesori per peran.
// Proporsi lama (headY) dipetakan ke skala tinggi supaya siluet tetap nyambung meja/kursi.
export function makeAgentMesh(
  color,
  {
    bodyRadius,
    bodyLen,
    headRadius,
    bodyY,
    headY,
    limbs,
    role,
    pose = "stand",
    seatH,
    ...extra
  } = {},
) {
  const cloth = new THREE.Color(color).getHex();
  // headY lama (≈1.8–1.95) → skala tinggi humanoid (headY dasar 1.63).
  const height =
    headY != null ? THREE.MathUtils.clamp(headY / 1.66, 0.7, 1.2) : undefined;
  const look = resolveLook(role || "guest", {
    cloth,
    pose,
    ...(height != null ? { height } : {}),
    ...(seatH != null ? { seatH } : {}),
    ...extra,
  });
  return createHumanoid(look);
}
