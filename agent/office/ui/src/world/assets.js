// agent/office/ui/src/world/assets.js — aset 3D GLB (tapak/eksterior) Nexus Office.
//
// Scene inti sengaja prosedural (tanpa asset). Modul ini LAYER OPSIONAL: memuat
// model .glb dari public/assets/glb/ dan menormalkan ukurannya (auto-fit span)
// lalu menempatkannya di tapak gedung. NON-FATAL: bila sebuah GLB gagal dimuat
// (missing / butuh DRACO / dsb), ia DILEWATI diam-diam dan scene prosedural tetap
// utuh. Saklar di scene.js: `ASSET_ON`.
//
// Konvensi koordinat SAMA dgn exterior.js: gedung x∈[-43,43] z∈[-26,26], DEPAN=+z,
// BELAKANG=−z (garasi). Tanah plaza sampai |x|≈65, |z|≈48; aset tapak ditaruh di
// luar rim itu supaya tak menimpa bangunan.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const BASE = "/assets/glb/";

// Spek penempatan. `span` = ukuran dunia target utk dimensi terbesar (meter scene);
// `rotY` derajat; `pos` [x,z] di tanah (y dihitung auto agar dasar menempel tanah).
// Angkur & span adalah titik awal yang wajar utk disetel ulang sesuai mata operator.
const SPEC = [
  { file: "road-straight-accessible-01", pos: [0, 56], rotY: 90, span: 42 },
  { file: "road-4way-accessible-01", pos: [-58, 6], rotY: 0, span: 40 },
  { file: "road-corner-accessible-01", pos: [58, 40], rotY: 0, span: 34 },
  { file: "parking-bay-accessible-01", pos: [18, -58], rotY: 0, span: 30 },
  { file: "library-wall-panel", pos: [-16, -62], rotY: 0, span: 30 },
  { file: "library-wall-corner", pos: [10, -62], rotY: 0, span: 24 },
  { file: "arched-window", pos: [60, 18], rotY: -90, span: 16 },
];

// Dimensi terbesar objek (setelah update matrix) utk penormolan skala.
function maxDim(obj) {
  obj.updateWorldMatrix(true, true);
  const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  return Math.max(size.x, size.y, size.z) || 1e-6;
}

// Skala seragam supaya dimensi terbesar == span; lalu turunkan dasar ke y=0.
function fitAndGround(obj, span) {
  const k = span / maxDim(obj);
  obj.scale.multiplyScalar(k);
  obj.updateWorldMatrix(true, true);
  const minY = new THREE.Box3().setFromObject(obj).min.y;
  obj.position.y -= minY;
  return obj;
}

// Aset tapak tidak ikut menjejak/menerima bayangan (hemat GPU Vega 8), sejalan
// dgn filosofi noShadow() di exterior.js.
function noShadow(o) {
  if (o.isMesh) {
    o.castShadow = false;
    o.receiveShadow = false;
  }
  return o;
}

export function createSiteAssets({ loader = null } = {}) {
  const group = new THREE.Group();
  group.name = "nexus-site-assets";
  const gltfLoader = loader || new GLTFLoader();
  const pending = [];

  for (const s of SPEC) {
    const url = BASE + s.file + ".glb";
    const p = new Promise((resolve) => {
      gltfLoader.load(
        url,
        (gltf) => {
          const obj = gltf.scene || gltf.scenes?.[0];
          if (!obj) return resolve(false);
          fitAndGround(obj, s.span);
          obj.position.x = s.pos[0];
          obj.position.z = s.pos[1];
          obj.rotation.y = THREE.MathUtils.degToRad(s.rotY || 0);
          obj.traverse(noShadow);
          group.add(obj);
          resolve(true);
        },
        undefined,
        () => resolve(false), // gagal → lewati diam-diam, scene tetap utuh
      );
    });
    pending.push(p);
  }

  return {
    group,
    // Promise<{loaded,total>} utk debugging/opsonal; tak menghalangi render.
    ready: Promise.all(pending).then((r) => ({
      loaded: r.filter(Boolean).length,
      total: r.length,
    })),
    dispose() {
      group.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose?.());
          else m?.dispose?.();
        }
      });
      if (group.parent) group.parent.remove(group);
    },
  };
}
