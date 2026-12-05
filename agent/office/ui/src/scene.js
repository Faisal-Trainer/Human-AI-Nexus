// agent/office/ui/src/scene.js — kantor 3D Nexus Office (three.js, prosedural tanpa asset)
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  STATE_COLORS,
  LAVENDER_FALLBACK,
  hashColor,
  cssHex,
  textSprite,
  textPlane,
} from "./sprites.js";
import { makeAgentMesh } from "./furniture.js";
import { animateHumanoid } from "./humanoid.js";
import { createExterior } from "./world/exterior.js";
import { createSiteAssets } from "./world/assets.js";

const TABLE_W = 10.5;
const TABLE_D = 1.8;
const COLS = 5; // 5 meja per baris, 2 baris = 10 section
const GAP_X = 2.4;
const GAP_Z = 9;

// ── Tata letak L2 open-plan: tiga zona sisi-ke-sisi sepanjang sumbu-x ──
// Platform L2: x∈[-43,43], z∈[-26,26]. Tiap zona punya lorong sirkulasi antar-zona.
//   Zona 1 (kiri)  = Scanner Team Room  → 10 workstation agen (x≈-29)
//   Zona 2 (tengah)= Sandbox Library     → 10 rak / 100 project-book (x≈0)
//   Zona 3 (kanan) = Command Center       → papan status + kiosk kontrol (x≈30)
const SCAN_X = -29; // pusat Scanner Team Room
const SCAN_Z = 0; // pusat kedalaman zona scanner
const LIB_X = 0; // pusat Sandbox Library
const LIB_COLS = 5; // rak per baris (2 baris = 10 section)
const CMD_X = 30; // pusat Command Center

export class Office3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.chairs = new Map(); // "sec:project" -> { group, seatMat, chairMeshes, char, bubble }
    this.clickable = [];
    this.onChairClick = null;
    this.onRpgPick = null; // lapisan RPG (opsional; aktif hanya bila handler dipasang)
    this.rpgTargets = []; // objek 3D ber-tag userData.rpgCardId → buka kartu
    this.night = true;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    // bayangan lembut dari satu matahari (VSM — PCFSoft sudah dihapus three r186)
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.VSMShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
    this.homePos = new THREE.Vector3(0, 30, 34);
    this.homeTarget = new THREE.Vector3(0, 0, 0);
    this.camera.position.copy(this.homePos);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.copy(this.homeTarget);
    this.controls.maxPolarAngle = Math.PI / 2.12;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 90;
    // Pan vertikal mengikuti bidang lantai (maju/mundur) alih-alih naik/turun.
    this.controls.screenSpacePanning = false;
    this.controls.panSpeed = 1.2;
    this.controls.rotateSpeed = 0.9;
    this.controls.zoomSpeed = 1.1;
    this.controls.listenToKeyEvents(window); // panah keyboard = geser kamera

    this.ambient = new THREE.HemisphereLight(0xe2baf8, 0x181026, 1.15); // lavender 300 / 950
    this.sun = new THREE.DirectionalLight(0xfbf6fe, 1.5); // lavender 50 light
    this.sun.position.set(18, 32, 12);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.left = -50;
    this.sun.shadow.camera.right = 50;
    this.sun.shadow.camera.top = 35;
    this.sun.shadow.camera.bottom = -35;
    this.sun.shadow.camera.near = 5;
    this.sun.shadow.camera.far = 110;
    this.sun.shadow.bias = 0;
    this.sun.shadow.radius = 4; // blur lembut "shadow dikit"
    this.sun.shadow.blurSamples = 8;
    this.sun.shadow.intensity = 0.35; // tidak pekat
    this.scene.add(this.ambient, this.sun, this.sun.target);

    // Field yg dipakai builder saat _buildZones() berjalan (WAJIB sebelum panggil
    // builder — kalau tidak, this.idleAgents.push melempar TypeError).
    this.tasks = { distill: null, forge: null };
    this.flights = []; // surat RAG yang sedang terbang (lantai kerja -> kursi)
    this.idleAgents = []; // staf idle yg berjalan/ngobrol (atmosfer, tanpa data)
    this._gt = null; // telemetri guard terakhir utk papan dinding
    this._guardBoard = null; // sprite isi papan dinding guard
    this._workingChairs = []; // subset kursi state working (utk pulse tiap frame)
    this._gestures = []; // kursi yang sedang menampilkan gesture done/failed (humanoid)
    this._scannerRoom = null; // group Scanner Team Room (dibangun ulang saat roster berubah)
    this._libraryGroup = null; // group Sandbox Library (dibangun dari sections)
    this._cmdGroup = null; // group Command Center
    this._cmdCanvas = null; // kanvas papan status Command Center (CanvasTexture)
    this._cmdTex = null; // tekstur papan status
    this._cmdText = null; // guard anti-redraw papan (signature isi)

    // ── Gedung 3 lantai · L1 lobi · L2 kerja agen · L3 perpustakaan + tempa ──
    // Floor-switcher: satu lantai tampil dalam satu waktu. Tiap lantai = diorama
    // mandiri pada platform identik yang ditumpuk vertikal (offset Y=(n-1)*floorH),
    // sehingga terasa satu gedung saat berpindah. `this.host` = group tempat builder
    // menaruh mesh (lihat _add()).
    this.floorH = 9;
    this.floorHost = {};
    for (let n = 1; n <= 3; n++) {
      const g = new THREE.Group();
      g.position.y = (n - 1) * this.floorH;
      this.scene.add(g);
      this.floorHost[n] = g;
    }
    this.host = this.floorHost[2];
    this.activeFloor = 2;
    this.EXT_ON = true; // saklar dunia eksterior (tanah/jalan/pintu) — mudah dimatikan
    this.exterior = null;
    this.ASSET_ON = true; // saklar layer aset tapak GLB (jalan/parkir/dinding) — mudah dimatikan
    this.siteAssets = null;
    // state lobi (L1)
    this._lobbyCanvas = null; // kanvas tekstur layar besar real-time
    this._lobbyTex = null; // CanvasTexture layar (di-redraw, bukan sprite)
    this._lobbyScreenText = null; // guard anti-redraw saat angka tak berubah
    this._turnstileArms = null; // lengan turnstile (diputar di _animate)
    this._lobbyFlow = null; // alur demo proyek+truk di lobi (digerakkan _animate)

    this._initMaterials();
    for (let n = 1; n <= 3; n++)
      this._buildPlatform(this.floorHost[n], n === 2);
    this._buildLobby(); // L1 lobi (host → L1 lalu kembali ke L2)
    this._buildZones();
    if (this.EXT_ON) {
      this.exterior = createExterior({
        W: 86,
        D: 52,
        topY: 2 * this.floorH + 5.2,
        night: this.night,
      });
      this.scene.add(this.exterior.group);
    }
    // Layer aset tapak GLB opsional (non-fatal: GLB gagal → dilewati, scene tetap).
    if (this.ASSET_ON) {
      this.siteAssets = createSiteAssets();
      this.siteAssets.group.visible = false; // tampil hanya di L1 (lihat setActiveFloor)
      this.scene.add(this.siteAssets.group);
    }
    this._enableShadows();
    this._applyTheme();

    // Preset kamera per lantai DIHITUNG dari bounding box isi (lihat _computeFloorPreset).
    // Angka di bawah hanya fallback bila box kosong (mis. sebelum build/isi belum ada).
    this.floorCamFallback = {
      1: {
        pos: new THREE.Vector3(0, 20, 42),
        target: new THREE.Vector3(0, 4, -2),
      },
      2: {
        pos: new THREE.Vector3(0, this.floorH + 30, 52),
        target: new THREE.Vector3(0, this.floorH + 3, -2),
      },
      3: {
        pos: new THREE.Vector3(0, 2 * this.floorH + 26, 44),
        target: new THREE.Vector3(0, 2 * this.floorH + 3, -8),
      },
    };
    this.floorCam = {}; // diisi saat _computeFloorPreset (dunia: lantai n berpusat Y=(n-1)*floorH)
    // ── UX gerak: transisi kamera halus + clamp label 3D (redam bila reduced-motion) ──
    this._reduced =
      typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
    this._camTween = null; // { fromPos,toPos,fromTarget,toTarget,start,dur }
    this._labels = null; // cache sprite label pada lantai aktif
    this._labelTick = 0; // pengumpul ulang berkala

    // fokus camera lerp
    this._focusTarget = null;
    this.setFloor(2, true); // lantai/matahari/kamera awal (snap, tanpa animasi)

    // raycast klik (bedakan drag vs klik)
    this._down = null;
    canvas.addEventListener("pointerdown", (e) => {
      this._camTween = null; // interaksi manual membatalkan animasi kamera
      this._down = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!this._down) return;
      const dx = e.clientX - this._down.x;
      const dy = e.clientY - this._down.y;
      if (dx * dx + dy * dy < 25) this._pick(e);
      this._down = null;
    });

    // ── UX agen: sorotan hover + penanda terpilih (Tactical Reticle) ──
    this._hover = null;
    this._selected = null;
    this._selPulse = 0;
    this.onAgentHover = null; // (cardId|null, x, y) → tooltip DOM (di-wire main.js)
    const mkTacticalReticle = (colorHex, isSelect = false) => {
      const g = new THREE.Group();
      g.rotation.x = -Math.PI / 2;
      g.visible = false;

      // 1. Cincin radar utama (ring halus)
      const ringGeo = new THREE.RingGeometry(0.44, 0.52, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: isSelect ? 0.85 : 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      g.add(ring);
      g.userData.ring = ring;

      // 2. 4 Brackets taktis [ + ] pada 0, 90, 180, 270 derajat
      const tickGeo = new THREE.PlaneGeometry(0.06, 0.22);
      const tickMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: isSelect ? 0.95 : 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ticksGroup = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const tick = new THREE.Mesh(tickGeo, tickMat);
        const angle = (i * Math.PI) / 2;
        tick.position.set(
          Math.cos(angle) * 0.62,
          Math.sin(angle) * 0.62,
          0.005,
        );
        tick.rotation.z = angle;
        ticksGroup.add(tick);
      }
      g.add(ticksGroup);
      g.userData.ticks = ticksGroup;

      // 3. Kolom laser holografis vertikal untuk unit yang dipilih
      if (isSelect) {
        const cylGeo = new THREE.CylinderGeometry(
          0.52,
          0.52,
          0.45,
          24,
          1,
          true,
        );
        cylGeo.rotateX(Math.PI / 2);
        const cylMat = new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.2,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const cyl = new THREE.Mesh(cylGeo, cylMat);
        cyl.position.z = 0.22;
        g.add(cyl);
        g.userData.cyl = cyl;
      }

      this.scene.add(g);
      return g;
    };
    this._hoverRing = mkTacticalReticle(0x00f0ff, false); // Neon Cyan radar hover
    this._selRing = mkTacticalReticle(0xff2a7a, true); // Neon Magenta/Pink lock-on
    canvas.addEventListener("pointermove", (e) => this._onHoverMove(e));

    window.addEventListener("resize", () => this.resize());
    this.resize();

    this.clock = new THREE.Clock();
    this._animate = this._animate.bind(this);
    requestAnimationFrame(this._animate);
  }

  // Semua mesh builder diarahkan ke group lantai aktif via _add (fallback: scene).
  _add(obj) {
    (this.host || this.scene).add(obj);
  }

  // Geometri & material bersama (dipakai lintas lantai & saat build ulang kursi).
  _initMaterials() {
    this.floorMat = new THREE.MeshStandardMaterial({
      color: 0x181026, // deep lavender midnight
      roughness: 0.75,
      metalness: 0.15,
    });
    this.aisleMat = new THREE.MeshStandardMaterial({
      color: 0xce8af2, // lavender 400
      roughness: 0.65,
      metalness: 0.2,
    });
    this.wallMat = new THREE.MeshStandardMaterial({
      color: 0x65257e, // lavender 900
      roughness: 0.85,
      side: THREE.DoubleSide,
      transparent: true, // cutaway: dinding menghadap kamera → dipudarkan
      opacity: 0.92,
    });
    this.tableGeo = new THREE.BoxGeometry(TABLE_W, 0.24, TABLE_D);
    this.legGeo = new THREE.BoxGeometry(0.18, 0.75, 0.18);
    this.seatGeo = new THREE.BoxGeometry(0.95, 0.14, 0.95);
    this.backGeo = new THREE.BoxGeometry(0.95, 0.8, 0.12);
    this.chairLegGeo = new THREE.BoxGeometry(0.1, 0.5, 0.1); // 4 kaki kursi
    this.termGeo = new THREE.BoxGeometry(0.95, 0.62, 0.07); // layar terminal project
    // Scanner Team Room: satu set geometri workstation dipakai ulang 10 kursi.
    this.deskTopGeo = new THREE.BoxGeometry(2.4, 0.14, 1.2);
    this.deskLegGeo = new THREE.BoxGeometry(0.12, 0.72, 0.12);
    this.monGeo = new THREE.BoxGeometry(1.0, 0.62, 0.06);
    this.chairSeatGeo = new THREE.BoxGeometry(0.86, 0.14, 0.86);
    this.chairBackGeo = new THREE.BoxGeometry(0.86, 0.78, 0.1);
    this.statusGeo = new THREE.SphereGeometry(0.13, 12, 12); // titik status agen
    // Sandbox Library: satu buku project (diberi warna per state via seatMat).
    this.bookGeo = new THREE.BoxGeometry(0.34, 1.3, 0.7);
    this.tableMat = new THREE.MeshStandardMaterial({
      color: 0xe2baf8, // lavender 300
      roughness: 0.65,
      metalness: 0.1,
    });
    this.legMat = new THREE.MeshStandardMaterial({
      color: 0x460e5d, // lavender 950
      roughness: 0.7,
      metalness: 0.3,
    });
  }

  // Platform lantai: pelat + (opsional) jalur tengah + dinding keliling rendah.
  // Dimensi identik tiap lantai → tumpukan terasa satu gedung. `aisle` hanya L2.
  _buildPlatform(host, aisle = false) {
    const W = 86;
    const D = 52;
    const H = 5.2;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.userData._platform = true; // penanda: dikecualikan dari bounding box "isi"
    host.add(floor);
    if (aisle) {
      // lorong hanya di area Library (antar dua baris rak, x≈±18) — bukan melintang
      // seluruh platform (dulu tampak seperti "runway" ungu di bawah scanner & command).
      const a = new THREE.Mesh(new THREE.PlaneGeometry(36, 3.2), this.aisleMat);
      a.rotation.x = -Math.PI / 2;
      a.position.y = 0.01;
      a.userData._platform = true;
      host.add(a);
    }
    const mkWall = (w, x, z, ry, inwardNormal) => {
      // material per dinding (clone) → opacity cutaway berdiri sendiri-sendiri
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, H, 0.35),
        this.wallMat.clone(),
      );
      m.position.set(x, H / 2, z);
      m.rotation.y = ry;
      m.userData._platform = true; // dinding keliling = cangkung gedung, bukan isi
      // cutaway: simpan normal inward (dunia) + titik tengah dinding utk uji sisi kamera
      m.userData._wallNormal = new THREE.Vector3(...inwardNormal);
      m.userData._wallCenter = new THREE.Vector3(x, H / 2, z);
      m.material.userData._wallBase = 0.92;
      (this._walls = this._walls || []).push(m);
      host.add(m);
    };
    mkWall(W, 0, -D / 2, 0, [0, 0, 1]); // belakang (normal menghadap ke dalam = +z)
    mkWall(W, 0, D / 2, 0, [0, 0, -1]); // depan  (ke dalam = -z)
    mkWall(D, -W / 2, 0, Math.PI / 2, [1, 0, 0]); // kiri  (ke dalam = +x)
    mkWall(D, W / 2, 0, Math.PI / 2, [-1, 0, 0]); // kanan (ke dalam = -x)
  }

  // ── Zona belakang: Perpustakaan Knowledge HUB (Distiller) + Tempa (Machinist) ──
  _buildZones() {
    this.tasks = { distill: null, forge: null };
    this.host = this.floorHost[3]; // pustaka & tempa → lantai pengetahuan (L3)

    // ── Perpustakaan (kiri belakang): rak buku + pustakawan Distiller ──
    const shelfMat = new THREE.MeshStandardMaterial({
      color: 0x5d4630,
      roughness: 0.85,
    });
    const lib = new THREE.Group();
    lib.position.set(-34, 0, -18);
    const bookColors = [0x9b3b3b, 0x3b6e9b, 0x4d8f5f, 0xb08a3e, 0x6b4d9b];
    for (let s = 0; s < 3; s++) {
      const shelf = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 3.4, 4.2),
        shelfMat,
      );
      shelf.position.set(0, 1.7, (s - 1) * 5);
      lib.add(shelf);
      const bookMat = new THREE.MeshStandardMaterial({
        color: bookColors[s % bookColors.length],
        roughness: 0.7,
      });
      const books = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 2.6, 3.6),
        bookMat,
      );
      books.position.set(0.65, 1.8, (s - 1) * 5);
      lib.add(books);
    }
    const libLabel = textSprite("📚 Knowledge HUB — Distiller", { size: 30 });
    libLabel.position.set(0, 4.4, 0);
    lib.add(libLabel);
    this.librarian = makeAgentMesh(0x4cc2ff, {
      role: "distiller",
      headY: 1.9,
    });
    this.librarian.visible = false;
    this.librarian.position.set(1.6, 0, 0);
    lib.add(this.librarian);
    // klik pustakawan → kartu RPG "distiller" (selain rak yang sudah di-tag)
    this.librarian.userData.rpgCardId = "distiller";
    this.rpgTargets.push(this.librarian);
    this._libBubble = textSprite("📚 menyaring HUB...", {
      size: 26,
      bg: "rgba(20,50,90,0.92)",
      fg: "#cfe8ff",
    });
    this._libBubble.position.set(0, 2.9, 0);
    this._libBubble.visible = false;
    this.librarian.add(this._libBubble);
    this._add(lib);
    lib.userData.rpgCardId = "distiller"; // klik → kartu Distiller (Alkemis)
    this.rpgTargets.push(lib);

    // ── Tempa (kanan belakang): perapian + landasan + pandu Machinist + palu ──
    const forge = new THREE.Group();
    forge.position.set(34, 0, -18);
    this.hearthMat = new THREE.MeshStandardMaterial({
      color: 0x3a2a22,
      roughness: 0.9,
      emissive: 0xff5a1f,
      emissiveIntensity: 0,
    });
    const hearth = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 1.4, 2.2),
      this.hearthMat,
    );
    hearth.position.set(1.6, 0.7, 0);
    forge.add(hearth);
    const anvil = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.5, 0.8),
      new THREE.MeshStandardMaterial({
        color: 0x2f3640,
        roughness: 0.5,
        metalness: 0.6,
      }),
    );
    const anvilBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.5, 0.9, 10),
      shelfMat,
    );
    anvilBase.position.set(-1.2, 0.45, 0);
    anvil.position.set(-1.2, 1.1, 0);
    forge.add(anvil, anvilBase);
    const forgeLabel = textSprite("⚒️ Tempa — Machinist", { size: 30 });
    forgeLabel.position.set(0, 4.4, 0);
    forge.add(forgeLabel);
    this.blacksmith = makeAgentMesh(0xff8c42, {
      role: "machinist",
      headY: 1.9,
    });
    this.blacksmith.visible = false;
    this.blacksmith.position.set(-1.2, 0, 1.1);
    this.hammerArm = new THREE.Group();
    this.hammerArm.position.set(0, 1.6, 0);
    const handle = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 1.1, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x6b4a2a, roughness: 0.8 }),
    );
    handle.position.set(0, 0.55, 0);
    const hammerHead = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.34, 0.34),
      new THREE.MeshStandardMaterial({
        color: 0x9aa3ad,
        roughness: 0.35,
        metalness: 0.8,
      }),
    );
    hammerHead.position.set(0, 1.12, 0);
    this.hammerArm.add(handle, hammerHead);
    this.blacksmith.add(this.hammerArm);
    this._forgeBubble = textSprite("⚒️ menempa mesin...", {
      size: 26,
      bg: "rgba(90,45,15,0.92)",
      fg: "#ffd9b3",
    });
    this._forgeBubble.position.set(0, 2.9, 0);
    this._forgeBubble.visible = false;
    this.blacksmith.add(this._forgeBubble);
    forge.add(this.blacksmith);
    // klik panduan-besi → kartu RPG "machinist"
    this.blacksmith.userData.rpgCardId = "machinist";
    this.rpgTargets.push(this.blacksmith);
    this.sparks = [];
    for (let i = 0; i < 7; i++) {
      const spark = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 6, 6),
        new THREE.MeshBasicMaterial({
          color: 0xffb347,
          transparent: true,
          opacity: 0.9,
        }),
      );
      spark.visible = false;
      forge.add(spark);
      this.sparks.push(spark);
    }
    this._add(forge);
    forge.userData.rpgCardId = "machinist"; // klik → kartu Machinist (Perajin)
    this.rpgTargets.push(forge);

    // guard/pantry/staf → lantai kerja (L2)
    this.host = this.floorHost[2];
    this._buildGuardWall();
    this._buildPantry();
    this._buildHallDLQ();
    // Zona 3: Command Center (statis; isi papan di-refresh dari state tiap poll).
    // Zona 1 (Scanner Team Room) dibangun nanti saat roster scanner nyata tiba via
    // setCrew() — TIDAK ada roster karangan saat konstruksi (0 working = ruangan jujur).
    this._buildCommandCenter();
  }

  // ── Papan dinding Guard (telemetri GuardRunner) di dinding belakang ──
  _buildGuardWall() {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(15, 4.2, 0.25),
      new THREE.MeshStandardMaterial({ color: 0x241238, roughness: 0.85 }),
    );
    board.position.set(0, 3.2, -25.6);
    this._add(board);
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(15.5, 4.7, 0.15),
      new THREE.MeshStandardMaterial({
        color: 0x65257e,
        roughness: 0.7,
        metalness: 0.3,
      }),
    );
    frame.position.set(0, 3.2, -25.75);
    this._add(frame);
    this._guardTitle = textSprite("🛡️ Dinding Guard — Continuous Learning", {
      size: 36,
      bg: "rgba(24, 14, 40, 0.94)",
      fg: "#ffffff",
    });
    this._guardTitle.position.set(0, 6.2, -25.4);
    this._add(this._guardTitle);
    this._guardBoard = null;
    this.setGuardInfo(null);
  }

  // Karantina DLQ di aula tengah L2 (pelengkap; Command Center = pusat pengawasan).
  _buildHallDLQ() {
    const g = new THREE.Group();
    g.position.set(-8, 0, -3);
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 1.8, 2.4),
      new THREE.MeshStandardMaterial({ color: 0x8a2f3a, roughness: 0.7 }),
    );
    box.position.y = 0.9;
    g.add(box);
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.2, 2.6),
      new THREE.MeshStandardMaterial({
        color: 0xff6b6b,
        roughness: 0.6,
        emissive: 0xff5a5a,
        emissiveIntensity: 0.3,
      }),
    );
    lid.position.y = 1.9;
    g.add(lid);
    const sign = textSprite("📥 Karantina DLQ", { size: 34 });
    sign.position.set(0, 3.1, 0);
    g.add(sign);
    this._add(g);
  }

  // ── Pantry / pojok kopi (kanan-depan) — atmosfer utk staf idle ──
  _buildPantry() {
    const pantry = new THREE.Group();
    pantry.position.set(38, 0, 17);
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(4.5, 1.1, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x7b2c9d, roughness: 0.75 }),
    );
    counter.position.y = 0.55;
    pantry.add(counter);
    const machine = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1.3, 0.9),
      new THREE.MeshStandardMaterial({
        color: 0x460e5d,
        roughness: 0.4,
        metalness: 0.5,
      }),
    );
    machine.position.set(-1.1, 1.7, 0);
    pantry.add(machine);
    const mugMat = new THREE.MeshStandardMaterial({ color: 0xe8edf4 });
    for (let i = 0; i < 3; i++) {
      const mug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.28, 8),
        mugMat,
      );
      mug.position.set(0.5 + i * 0.5, 1.28, 0.2);
      pantry.add(mug);
    }
    const label = textSprite("☕ Pantry", { size: 30 });
    label.position.set(0, 3.4, 0);
    pantry.add(label);
    this._add(pantry);
    this.pantryPos = new THREE.Vector3(38, 0, 14);
  }

  // ── Zona 3: Command Center — papan status nyata + kiosk kontrol (x≈30, L2) ──
  // Sumber kebenaran = state API yang sama (runner/tasks/rag/guards/dlq). TANPA API
  // baru & TANPA fabrikasi: 0 aktif → papan menampilkan "idle" apa adanya.
  _buildCommandCenter() {
    const group = new THREE.Group();
    // zona disejajarkan pada baseline kedalaman yang sama dgn library (pusat z≈0)
    group.position.set(CMD_X, 0, 1.5);
    this.floorHost[2].add(group);
    this._cmdGroup = group;

    // Video wall LEBAR-RENDEK (2 kolom) agar setara tinggi zona lain & tak menembus plafon.
    const cnv = document.createElement("canvas");
    cnv.width = 1100;
    cnv.height = 460;
    this._cmdCanvas = cnv;
    const tex = new THREE.CanvasTexture(cnv);
    tex.anisotropy = 4;
    this._cmdTex = tex;
    const boardMat = new THREE.MeshBasicMaterial({
      map: tex,
      toneMapped: false,
    });
    this._cmdBoardMat = boardMat;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(13, 5.43), boardMat);
    board.position.set(0, 3.2, -7);
    board.castShadow = false;
    group.add(board);
    // bingkai
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(13.6, 6.0, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x1a2735, roughness: 0.8 }),
    );
    frame.position.set(0, 3.2, -7.3);
    group.add(frame);
    // penyangga (pylon) di BELAKANG papan — bukan di depan — agar tak menutupi
    // baris teks Guard/Project pada layar.
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x2b3644,
      roughness: 0.6,
      metalness: 0.4,
    });
    for (const px of [-5.2, 5.2]) {
      const pylon = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 3.4, 0.4),
        pylonMat,
      );
      pylon.position.set(px, 1.6, -7.6); // di belakang bingkai (frame z=-7.3)
      group.add(pylon);
    }
    this._drawCommandBoard({});
    tex.needsUpdate = true;

    // Konsol operator di depan papan.
    const console_ = new THREE.Mesh(
      new THREE.BoxGeometry(9, 1, 2.2),
      new THREE.MeshStandardMaterial({
        color: 0x2b3644,
        roughness: 0.6,
        metalness: 0.3,
      }),
    );
    console_.position.set(0, 0.5, -3.5);
    group.add(console_);

    // 5 kiosk → kartu RPG. Id card nyata: runner/distiller/machinist/rag/guard.
    const kiosks = [
      { id: "runner", label: "🏃 Runner", color: 0xffb454 },
      { id: "distiller", label: "⚗️ Distiller", color: 0x4cc2ff },
      { id: "machinist", label: "⚒️ Machinist", color: 0xff8a5c },
      { id: "rag", label: "🧭 RAG", color: 0x38d39f },
      { id: "guard", label: "🛡️ Guard", color: 0xa9d1ff },
    ];
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x39424f,
      roughness: 0.6,
      metalness: 0.4,
    });
    kiosks.forEach((k, i) => {
      const x = (i - (kiosks.length - 1) / 2) * 3.2;
      const pod = new THREE.Group();
      pod.position.set(x, 0, 3.5); // maju ke depan papan → tak menutupi baris bawah papan
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7, 0.9, 1.1, 12),
        baseMat,
      );
      base.position.y = 0.55;
      pod.add(base);
      const holoMat = new THREE.MeshStandardMaterial({
        color: k.color,
        emissive: k.color,
        emissiveIntensity: 0.8,
        roughness: 0.3,
      });
      const holo = new THREE.Mesh(
        new THREE.SphereGeometry(0.5, 16, 16),
        holoMat,
      );
      holo.position.y = 1.9;
      pod.add(holo);
      // penanda "agen INTI" (cincin + berlian) → beda dari agent spesialis di ruang
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.82, 0.06, 8, 20),
        new THREE.MeshBasicMaterial({ color: k.color, toneMapped: false }),
      );
      ring.position.y = 1.9;
      ring.rotation.x = Math.PI / 2;
      ring.userData._noShadow = true;
      pod.add(ring);
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.22),
        new THREE.MeshBasicMaterial({ color: k.color, toneMapped: false }),
      );
      gem.position.y = 2.75;
      gem.userData._noShadow = true;
      pod.add(gem);
      const tag = textSprite(k.label, { size: 22, bg: "rgba(10,16,24,0.72)" });
      tag.position.set(0, 3, 0);
      pod.add(tag);
      pod.userData.rpgCardId = k.id; // klik → kartu RPG
      this.rpgTargets.push(pod);
      group.add(pod);
    });

    // Judul "Command Center" sudah tercetak di header papan video-wall (lihat
    // _drawCommandBoard) → tidak perlu sprite melayang (hindari label ganda).
  }

  // Gambar ulang isi papan Command Center dari data state nyata (label + nilai).
  _drawCommandBoard(d) {
    const cnv = this._cmdCanvas;
    if (!cnv) return;
    const ctx = cnv.getContext("2d");
    const W = cnv.width;
    const H = cnv.height;
    const r = d.r || {};
    const t = d.t || {};
    const rag = d.rag || {};
    const g = d.g || {};
    const dlq = d.dlq || {};
    const hud = d.hud || {};
    ctx.fillStyle = "#060d15";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#1c4a6e";
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, W - 16, H - 16);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    // judul
    ctx.fillStyle = "#9fd0ff";
    ctx.font = '700 34px "Segoe UI", sans-serif';
    ctx.fillText("🎛️  COMMAND CENTER", 34, 46);
    ctx.fillStyle = "#4f6377";
    ctx.fillRect(34, 72, W - 68, 2);
    const onoff = (b) => (b ? "AKTIF" : "idle");
    // grid 2 kolom × 3 baris → papan jadi lebar-rendah (setara tinggi zona lain).
    const cells = [
      [
        "🏃 Runner",
        r.alive ? `hidup · PID ${r.pid ?? "?"}` : "tidak berjalan",
        r.alive ? "#38d39f" : "#5b6675",
      ],
      [
        "⚗️ Distiller",
        onoff(t.distill && t.distill.active),
        t.distill && t.distill.active ? "#4cc2ff" : "#5b6675",
      ],
      [
        "⚒️ Machinist",
        onoff(t.forge && t.forge.active),
        t.forge && t.forge.active ? "#ff8a5c" : "#5b6675",
      ],
      [
        "🧭 RAG",
        `${rag.perMin ?? 0}/mnt · hits ${rag.lastHits ?? "-"}`,
        rag.perMin ? "#38d39f" : "#5b6675",
      ],
      [
        "🛡️ Guard",
        `${g.firedTotal ?? 0} menyala · ${g.pairsToday ?? 0} fix`,
        "#a9d1ff",
      ],
      [
        "📥 DLQ",
        `${dlq.count ?? 0} antrean`,
        dlq.count ? "#ff6b6b" : "#5b6675",
      ],
    ];
    const colX = [44, W / 2 + 20];
    const rowTop = 108;
    const rowH = 96;
    cells.forEach((c, i) => {
      const cx = colX[i % 2];
      const cy = rowTop + Math.floor(i / 2) * rowH;
      ctx.fillStyle = "#8ea6bd";
      ctx.font = '600 24px "Segoe UI", sans-serif';
      ctx.fillText(c[0], cx, cy);
      ctx.fillStyle = c[2];
      ctx.font = '700 24px "Segoe UI", sans-serif';
      ctx.fillText(c[1], cx, cy + 32);
    });
    // HUD Project full-width di baris bawah.
    ctx.fillStyle = "#8ea6bd";
    ctx.font = '600 24px "Segoe UI", sans-serif';
    ctx.fillText("📊 Project", 44, H - 40);
    ctx.fillStyle = "#cfd8e3";
    ctx.font = '700 24px "Segoe UI", sans-serif';
    ctx.fillText(
      `${hud.working ?? 0} kerja · ${hud.done ?? 0} selesai · ${hud.built ?? 0} terbangun · ${hud.failed ?? 0} gagal · ${hud.idle ?? 0}/${hud.totalProjects ?? 0} idle`,
      176,
      H - 40,
    );
  }

  // Refresh papan dari state tiap poll — guard signature supaya tak redraw sia-sia.
  _updateCommandBoard(state) {
    if (!this._cmdCanvas) return;
    const r = state.runner || {};
    const t = state.tasks || {};
    const rag = state.rag || {};
    const g = state.guards || {};
    const dlq = state.dlq || {};
    const hud = state.hud || {};
    const sig = [
      r.alive ? 1 : 0,
      r.pid,
      rag.perMin,
      rag.lastAt,
      rag.lastHits,
      t.distill && t.distill.active ? 1 : 0,
      t.forge && t.forge.active ? 1 : 0,
      g.firedTotal,
      g.pairsToday,
      g.topGuard,
      dlq.count,
      hud.working,
      hud.done,
      hud.built,
      hud.failed,
      hud.idle,
      hud.totalProjects,
    ].join("|");
    if (sig === this._cmdText) return;
    this._cmdText = sig;
    this._drawCommandBoard({ r, t, rag, g, dlq, hud });
    this._cmdTex.needsUpdate = true;
  }

  // ── Zona 1: 10 ruang kerja agen (2 baris × 5), aula tengah di antaranya ──
  // roster = data scanner NYATA dari state API (papan nama = slug asli). Tanpa
  // data → jangan mengarang identitas (ruang kosong = jujur).
  _buildIdleAgents(roster) {
    // roster berubah → buang target RPG kru lama (hindari ghost-hit)
    this.rpgTargets = this.rpgTargets.filter((o) => !o.userData?._isCrew);
    // buang ruang + workstation lama (hindari kursi yatim saat build ulang)
    if (this._scannerRoom) {
      for (const obj of [...this._scannerRoom.children]) {
        this._scannerRoom.remove(obj);
        obj.userData && obj.userData._disposeTex && obj.userData._disposeTex();
      }
      this._scannerRoom.parent &&
        this._scannerRoom.parent.remove(this._scannerRoom);
      this._scannerRoom = null;
    }
    this.idleAgents = [];
    const data = Array.isArray(roster) ? roster.filter((r) => r && r.name) : [];
    this.crewKey = this._crewKeyOf(data);
    if (!data.length) return; // tak ada kru nyata → ruangan tetap kosong (jujur)

    const root = new THREE.Group();
    root.position.set(0, 0, 0);
    this.floorHost[2].add(root); // patok ke L2
    this._scannerRoom = root;

    // 2 baris × 5. Baris BELAKANG (−z) & DEPAN (+z); aula tengah (z≈0) utk
    // Command Center/pedestal. Ruang dijepit ke x≤20 agar tak menabrak
    // Command Center (x≈30) di sisi timur.
    const cols = 5;
    const X0 = -30;
    const X1 = 20;
    const dx = (X1 - X0) / (cols - 1); // pitch antar-pusat ruang
    const Zb = -15; // pusat baris belakang
    const Zf = 15; // pusat baris depan
    data.forEach((r, i) => {
      const row = Math.floor(i / cols); // 0 = belakang, 1 = depan
      const col = i % cols;
      const x = X0 + col * dx;
      const z = row === 0 ? Zb : Zf;
      this._buildAgentRoom(root, r, x, z, row === 0 ? -1 : 1);
    });
  }

  // Satu ruang kerja: sekat rendah + pintu (menghadap aula) + papan nama + meja
  // + 1 agen + properti keahlian + map proyek aktif. facingLobby: -1 belakang, +1 depan.
  _buildAgentRoom(root, r, x, z, facingLobby) {
    const name = r.name;
    const themed = r.kind === "themed";
    const room = new THREE.Group();
    room.position.set(x, 0, z);
    root.add(room);

    const RW = 9.6; // lebar ruang (x)
    const RD = 8.6; // kedalaman ruang (z)
    const partMat = new THREE.MeshStandardMaterial({
      color: themed ? 0x9330c0 : 0x65257e, // lavender 700 / 900
      roughness: 0.85,
      side: THREE.DoubleSide,
    });
    // tat floor penanda warna (tipis, tak dihitung sebagai "isi" tinggi)
    const mat = new THREE.Mesh(
      new THREE.BoxGeometry(RW, 0.05, RD),
      new THREE.MeshStandardMaterial({
        color: themed ? 0x36164d : 0x241036, // lavender dark pad
        roughness: 0.95,
      }),
    );
    mat.position.y = 0.02;
    mat.userData._noShadow = true;
    room.add(mat);

    // sekat: 2 sisi samping + 1 dinding belakang (sisi depan = aula, dibuka)
    const wallH = 1.5;
    const zFront = -facingLobby * (RD / 2); // sisi menghadap aula
    const zBack = facingLobby * (RD / 2); // sisi punggung (dekat dinding luar)
    for (const ox of [-RW / 2, RW / 2]) {
      const side = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, wallH, RD),
        partMat,
      );
      side.position.set(ox, wallH / 2, 0);
      room.add(side);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(RW, wallH, 0.2), partMat);
    back.position.set(0, wallH / 2, zBack);
    room.add(back);
    // sekat depan rendah (0.5) menyisakan pintu di tengah → ruang terbaca + akses
    for (const [sx, sw] of [
      [-(RW / 4 + 1.1), RW / 2 - 2.2],
      [RW / 4 + 1.1, RW / 2 - 2.2],
    ]) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.5, 0.2), partMat);
      seg.position.set(sx, 0.25, zFront);
      room.add(seg);
    }
    // kusen pintu di tengah sisi depan
    for (const ox of [-1.1, 1.1]) {
      const jamb = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 2.0, 0.24),
        partMat,
      );
      jamb.position.set(ox, 1.0, zFront);
      room.add(jamb);
    }
    // papan nama slug ASLI di atas sekat depan
    const sign = textSprite(name, {
      size: 30,
      bg: "rgba(36, 16, 54, 0.95)",
      fg: "#e2baf8",
    });
    sign.position.set(0, 2.6, zFront - facingLobby * 0.1);
    room.add(sign);

    // ── isi: meja + monitor + kursi + agen (dipusatkan, menghadap aula) ──
    this._buildWorkstation(room, r, 0, facingLobby * -1.1, facingLobby);

    // properti keahlian (sederhana, beda per bidang)
    this._addSkillProp(room, name, RW / 2 - 1.4, zBack - facingLobby * 0.6);
  }

  // Satu workstation: meja + kaki + monitor + kursi + agen duduk + nameplate + status.
  // hadapAula = arah agen menghadap (-1 hadap −z, +1 hadap +z).
  _buildWorkstation(room, r, x, z, hadapAula = 1) {
    const name = r.name;
    const deskMat =
      this._deskMat ||
      (this._deskMat = new THREE.MeshStandardMaterial({
        color: 0x7b2c9d, // lavender 800
        roughness: 0.75,
      }));
    const metalMat =
      this._deskMetalMat ||
      (this._deskMetalMat = new THREE.MeshStandardMaterial({
        color: 0x460e5d, // lavender 950
        roughness: 0.6,
        metalness: 0.4,
      }));
    const chairMat = new THREE.MeshStandardMaterial({
      color: hashColor(name),
      roughness: 0.7,
    });
    const monMat =
      this._monMat ||
      (this._monMat = new THREE.MeshStandardMaterial({
        color: 0x12081c,
        emissive: 0xce8af2, // lavender 400
        emissiveIntensity: 0.55,
        roughness: 0.4,
      }));
    // meja di depan agen (sisi aula), agen di belakangnya menghadap meja/aula
    const deskZ = z + hadapAula * 1.0;
    const desk = new THREE.Mesh(this.deskTopGeo, deskMat);
    desk.position.set(x, 0.74, deskZ);
    room.add(desk);
    for (const [ox, oz] of [
      [-1.05, -0.5],
      [1.05, -0.5],
      [-1.05, 0.5],
      [1.05, 0.5],
    ]) {
      const lg = new THREE.Mesh(this.deskLegGeo, metalMat);
      lg.position.set(x + ox, 0.36, deskZ + oz);
      room.add(lg);
    }
    const mon = new THREE.Mesh(this.monGeo, monMat);
    mon.position.set(x, 1.12, deskZ + hadapAula * 0.2);
    mon.rotation.y = hadapAula > 0 ? 0 : Math.PI; // layar menghadap agen
    room.add(mon);
    const seat = new THREE.Mesh(this.chairSeatGeo, chairMat);
    seat.position.set(x, 0.5, z);
    room.add(seat);
    const cback = new THREE.Mesh(this.chairBackGeo, chairMat);
    cback.position.set(x, 0.9, z - hadapAula * 0.42);
    room.add(cback);
    // agen duduk menghadap meja + aula
    const grp = makeAgentMesh(hashColor(name), {
      role: name,
      pose: "sit",
      seatH: 0.5,
    });
    grp.position.set(x, 0, z);
    grp.rotation.y = hadapAula > 0 ? 0 : Math.PI;
    room.add(grp);
    // nameplate melayang di atas kepala (papan nama ruang sudah ada di sekat)
    const tag = textSprite(name, { size: 20, bg: "rgba(10,16,24,0.72)" });
    tag.position.set(0, 2.55, 0);
    grp.add(tag);
    // titik status (working=oranye, idle=abu) — diwarnai di _setAgentStatus
    const statusMat = new THREE.MeshStandardMaterial({
      color: STATE_COLORS.idle,
      emissive: STATE_COLORS.idle,
      emissiveIntensity: 0.4,
    });
    const dot = new THREE.Mesh(this.statusGeo, statusMat);
    dot.position.set(0.72, 2.4, 0);
    dot.castShadow = false;
    grp.add(dot);
    // map proyek aktif di meja — HANYA tampil saat agen benar-benar mengerjakan
    const deskProp = new THREE.Group();
    if (r.focus) {
      const map = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.14, 0.8),
        new THREE.MeshStandardMaterial({ color: 0xd9b382, roughness: 0.8 }),
      );
      map.position.set(0.2, 0.9, deskZ);
      deskProp.add(map);
      const hb = textSprite(String(r.focus).slice(0, 18), {
        size: 16,
        bg: "rgba(18,28,44,0.9)",
        fg: "#bfe3ff",
      });
      hb.position.set(0.2, 1.6, deskZ);
      deskProp.add(hb);
    }
    deskProp.visible = false; // diatur _setAgentStatus (idle → tersembunyi)
    room.add(deskProp);
    // klik agen → kartu RPG scanner-nya
    grp.userData._isCrew = true;
    grp.userData.rpgCardId = `scanner:${name}`;
    this.rpgTargets.push(grp);
    const home = new THREE.Vector3(x, 0, z);
    const agent = {
      group: grp,
      name,
      focus: r.focus || null,
      kind: r.kind || "manual",
      busy: !!r.active,
      mode: "seated",
      statusMat,
      statusDot: dot,
      deskProp,
      target: home.clone(),
      home,
      wait: Infinity,
      t0: 0,
      bubble: null,
      bubbleText: null,
      runsToday: r.runsToday,
      lastAt: r.lastAt,
      bubbleUntil: 0,
      spots: [],
    };
    this._setAgentStatus(agent);
    this.idleAgents.push(agent);
  }

  // Properti kecil pembeda ruangan berdasarkan bidang agen (slug). Sederhana & ringan.
  _addSkillProp(room, name, x, z) {
    const n = String(name).toLowerCase();
    const mk = (geo, color, eh = 0) =>
      new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.6,
          emissive: eh ? color : 0x000000,
          emissiveIntensity: eh,
        }),
      );
    let obj;
    if (/security|cyber/.test(n))
      obj = mk(new THREE.BoxGeometry(1.2, 1.4, 0.15), 0x38d39f, 0.4);
    else if (/database|architect/.test(n) && /data/.test(n))
      obj = mk(new THREE.CylinderGeometry(0.5, 0.5, 1.0, 12), 0x4cc2ff, 0.3);
    else if (/ux|design|brand|acad/.test(n))
      obj = mk(new THREE.BoxGeometry(1.2, 0.9, 0.08), 0xc58af0, 0.3);
    else if (/seo|performance/.test(n))
      obj = mk(new THREE.BoxGeometry(1.1, 1.1, 0.08), 0xf2c14e, 0.3);
    else if (/doc|coverage/.test(n))
      obj = mk(new THREE.BoxGeometry(0.7, 0.9, 0.5), 0x9ad0ff, 0.2);
    else obj = mk(new THREE.BoxGeometry(0.9, 0.9, 0.5), 0x6b7280, 0.15);
    obj.position.set(x, 1.0, z);
    room.add(obj);
    const lbl = textPlane(this._roleTag(n), {
      size: 28,
      bg: "rgba(0,0,0,0)",
      fg: "#cfe8ff",
      worldHeight: 0.5,
    });
    lbl.position.set(x, 2.1, z);
    room.add(lbl);
  }

  // Label pendek keahlian utk properti ruang (tak mengarang, hanya klasifikasi slug).
  _roleTag(n) {
    if (/security|cyber/.test(n)) return "🛡 firewall";
    if (/database/.test(n)) return "🗄 tabel";
    if (/ux/.test(n)) return "▦ wireframe";
    if (/seo|performance/.test(n)) return "📈 performa";
    if (/brand/.test(n)) return "🎨 brand";
    if (/doc|coverage/.test(n)) return "📄 dokumen";
    if (/vcs/.test(n)) return "🌿 versi";
    return "💼 kerja";
  }

  // Cat titik status + bubble fokus agen sesuai kedudukan runtime nyata (tanpa mengarang).
  _setAgentStatus(a) {
    const c = a.busy ? STATE_COLORS.working : STATE_COLORS.idle;
    if (a.statusMat) {
      a.statusMat.color.setHex(c);
      a.statusMat.emissive.setHex(c);
      a.statusMat.emissiveIntensity = a.busy ? 0.9 : 0.4;
    }
    if (a.deskProp) a.deskProp.visible = !!a.busy; // map proyek hanya saat dikerjakan
    if (a.busy) this._setAgentFocusBubble(a);
    else this._clearAgentBubble(a);
  }

  _crewKeyOf(roster) {
    return (Array.isArray(roster) ? roster : [])
      .map((r) => r.name)
      .sort()
      .join("|");
  }

  _setAgentFocusBubble(a) {
    const badge = a.runsToday > 0 ? ` · ${a.runsToday}× hari ini` : "";
    const text = `${a.focus ? "🔧 " + a.focus : "🔧 bekerja"}${badge}`;
    if (a.bubble && a.bubbleText === text) return; // tak berubah → hemat (tanpa rebuild sprite)
    a.bubbleText = text;
    if (a.bubble) {
      a.group.remove(a.bubble);
      a.bubble.userData._disposeTex && a.bubble.userData._disposeTex();
      a.bubble = null;
    }
    a.bubble = textSprite(text, {
      size: 22,
      bg: "rgba(90,64,20,0.92)",
      fg: "#ffe2ae",
    });
    a.bubble.position.set(0, 2.45, 0);
    a.group.add(a.bubble);
  }

  _clearAgentBubble(a) {
    if (a.bubble) {
      a.group.remove(a.bubble);
      a.bubble.userData._disposeTex && a.bubble.userData._disposeTex();
      a.bubble = null;
    }
    a.bubbleText = null;
  }

  // Sinkronkan staf 3D dengan Kru scanner dari state API (dipanggil main.js per poll).
  setCrew(scanners) {
    const roster = (scanners || []).map((s) => ({
      name: s.id,
      focus: s.focus,
      kind: s.kind,
      active: !!s.active,
      runsToday: s.runsToday,
      lastAt: s.lastAt,
    }));
    const key = this._crewKeyOf(roster);
    if (key !== this.crewKey) {
      // roster (pernah) berubah → bangun ulang Scanner Team Room dari roster NYATA
      // (roster kosong → _buildIdleAgents mengosongkan ruangan; tanpa mengarang)
      this._buildIdleAgents(roster);
      return;
    }
    // roster sama → perbarui penanda aktif/kedudukan saja (hemat, tanpa flicker)
    const byName = new Map(roster.map((r) => [r.name, r]));
    for (const a of this.idleAgents) {
      const r = byName.get(a.name);
      if (!r) continue;
      a.focus = r.focus || a.focus;
      a.runsToday = r.runsToday;
      a.lastAt = r.lastAt;
      a.busy = !!r.active;
      this._setAgentStatus(a);
    }
  }

  // Perbarui isi papan dinding Guard dari telemetri (dipanggil main.js per poll).
  setGuardInfo(gt) {
    this._gt = gt;
    if (this._guardBoard) {
      this._guardBoard.parent &&
        this._guardBoard.parent.remove(this._guardBoard);
      this._guardBoard.userData._disposeTex &&
        this._guardBoard.userData._disposeTex();
      this._guardBoard = null;
    }
    let text = "🛡️ belum ada telemetri guard hari ini";
    if (gt && (gt.summary?.firedTotal > 0 || gt.pairs?.today > 0)) {
      const s = gt.summary || {};
      const top = gt.topFired?.[0]?.guard || gt.pairs?.byGuard?.[0]?.guard;
      text = `🛡️ ${s.firedTotal || 0} menyala · ${gt.pairs?.today || 0} rusak→fix`;
      if (top) text += ` · top: ${top}`;
    }
    this._guardBoard = textSprite(text, {
      size: 46,
      bg: "rgba(16,32,52,0.96)",
      fg: "#eaf6ff",
    });
    this._guardBoard.position.set(0, 3.2, -25.3);
    this.floorHost[2].add(this._guardBoard);
  }

  // ── Surat RAG terbang dari perpustakaan HUB ke kursi project yang bekerja ──
  spawnRagFlight() {
    if (this.flights.length >= 6) return; // hemat GPU — antre saja
    const fy = this.floorHost[2].position.y; // surat di koordinat dunia lantai kerja
    const start = new THREE.Vector3(0, fy + 5.5, -16); // jatuh dari atas lantai kerja
    let end = new THREE.Vector3(0, fy + 2.4, 0); // tengah kantor (default)
    const working = [...this.chairs.values()].filter(
      (r) => r.state === "working",
    );
    if (working.length) {
      const rec = working[Math.floor(Math.random() * working.length)];
      end = new THREE.Vector3();
      rec.group.getWorldPosition(end);
      end.y = fy + 2.6;
    }
    const mid = start.clone().lerp(end, 0.5);
    mid.y = fy + 12;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(0.7, 0.9),
      new THREE.MeshStandardMaterial({
        color: 0xf3ead2,
        side: THREE.DoubleSide,
        transparent: true,
        roughness: 0.9,
      }),
    );
    paper.castShadow = false;
    this.scene.add(paper);
    this.flights.push({
      mesh: paper,
      curve,
      t0: this.clock.getElapsedTime(),
      dur: 2.6 + Math.random() * 1.2,
    });
  }

  // ── Aktif/non-aktifkan animasi Distiller & Machinist ──
  setTasks(tasks) {
    this.tasks = tasks || { distill: null, forge: null };
    const d = !!(this.tasks.distill && this.tasks.distill.active);
    const f = !!(this.tasks.forge && this.tasks.forge.active);
    this.librarian.visible = d;
    this._libBubble.visible = d;
    this.blacksmith.visible = f;
    this._forgeBubble.visible = f;
    this.hearthMat.emissiveIntensity = f ? 0.9 : 0;
    for (const s of this.sparks) s.visible = f;
  }

  /**
   * Floor-switcher: tampilkan satu lantai + pindahkan kamera ke home-nya.
   * Hanya lantai aktif yang visible (screenshot & perf bersih).
   */
  setFloor(n, immediate) {
    if (!this.floorHost || !this.floorHost[n]) return;
    this.activeFloor = n;
    this._labels = null; // ganti lantai → kumpulkan ulang label dari grup baru
    // ganti lantai → bersihkan sorotan/penanda agen (tak menggantung ke lantai lain)
    this._hover = null;
    this._selected = null;
    if (this._hoverRing) this._hoverRing.visible = false;
    if (this._selRing) this._selRing.visible = false;
    for (const k of Object.keys(this.floorHost))
      this.floorHost[k].visible = Number(k) === n;
    // dinding lantai aktif utk cutaway per-frame (hanya floorHost[n] yang visible)
    this._activeWalls = (this._walls || []).filter(
      (m) => m.parent === this.floorHost[n],
    );
    // Eksterior (papan NEXUS luar, kanopi, jalan setapak, tanah/plaza) hanya pada L1 /
    // tampilan luar — disembunyikan di L2/L3 agar tak masuk bidang pandang lantai atas.
    if (this.exterior) this.exterior.group.visible = n === 1;
    if (this.siteAssets) this.siteAssets.group.visible = n === 1;
    const fy = (n - 1) * this.floorH;
    // matahari + frustum bayangan mengikuti lantai aktif
    if (this.sun) {
      this.sun.position.set(18, fy + 32, 12);
      this.sun.target.position.set(0, fy + 1, 0);
    }
    const cam = this._computeFloorPreset(n); // dihitung dari bounding box isi
    if (cam) {
      this.homePos.copy(cam.pos);
      this.homeTarget.copy(cam.target);
      this._focusTarget = null;
      if (immediate || this._reduced) {
        this.camera.position.copy(cam.pos);
        this.controls.target.copy(cam.target);
        this.controls.update();
        this._camTween = null;
      } else {
        this._flyTo(cam.pos, cam.target, 620); // geser halus antar lantai
      }
    }
  }

  /**
   * Preset kamera per lantai dengan GAYA SAMA: pandangan miring ~40° dari depan,
   * mengarah ke TENGAH ISI lantai (bukan tengah gedung). Jarak dihitung dari
   * bounding box objek lantai (menyisihkan platform/dinding) agar isi mengisi
   * ~75–85% lebar layar. Di-clamp ke rentang OrbitControls (min/maxDistance).
   */
  _computeFloorPreset(n) {
    const host = this.floorHost && this.floorHost[n];
    if (!host) return null;
    host.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    let any = false;
    host.traverse((o) => {
      if (!(o.isMesh || o.isSprite)) return;
      if (o.userData && o.userData._platform) return; // pelat lantai/dinding/lorong
      if (o.visible === false) return;
      tmp.setFromObject(o);
      if (!tmp.isEmpty()) {
        box.union(tmp);
        any = true;
      }
    });
    if (!any || box.isEmpty()) {
      const fb = this.floorCamFallback[n];
      return fb ? { pos: fb.pos.clone(), target: fb.target.clone() } : null;
    }
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());

    // 40° (bukan 45°) → kedalaman lantai (z) terkompresi lebih sedikit ke sumbu
    // vertikal layar, sehingga lantai dalam (L1) bisa mengisi 75–85% lebar tanpa
    // harus menjauh. Gaya tetap miring dari depan, konsisten antar lantai.
    const elev = THREE.MathUtils.degToRad(40); // miring dari depan (rentang 40–50)
    const fillW = 0.8; // isi ≈80% lebar
    const fillH = 0.78; // ≈78% tinggi → sisa margin utk HUD/switcher
    const vFov = THREE.MathUtils.degToRad(this.camera.fov || 50);
    const aspect = this.camera.aspect || 16 / 9;
    const halfW = Math.tan(vFov / 2) * aspect; // tan(hFov/2)
    const halfH = Math.tan(vFov / 2);

    // lebar dunia (x) → ke lebar layar; kedalaman (z) diperpendek elevasi + tinggi (y)
    const projH = s.x / 2;
    const projV = (s.z * Math.sin(elev) + s.y * Math.cos(elev)) / 2;
    let dW = projH / (fillW * halfW);
    let dH = projV / (fillH * halfH);
    let D = Math.max(dW, dH);
    // isi harus berdiri sendiri; jaga agar tak ekstrem & dalam batas OrbitControls
    D = Math.min(
      Math.max(D, this.controls.minDistance + 4),
      this.controls.maxDistance - 2,
    );

    const target = c.clone();
    const pos = new THREE.Vector3(
      c.x,
      c.y + D * Math.sin(elev),
      c.z + D * Math.cos(elev),
    );
    this.floorCam[n] = { pos, target };
    // diag: ukuran isi & jarak (dipakai validasi framing; tak memengaruhi render)
    this._presetDbg = this._presetDbg || {};
    this._presetDbg[n] = {
      center: [c.x, c.y, c.z],
      size: [s.x, s.y, s.z],
      dist: D,
      elev,
      aspect,
    };
    return { pos, target };
  }

  /** Re-frame ke preset lantai aktif (dipakai saat pertama dibuka / build selesai). */
  frameCurrentFloor(immediate = false) {
    this._labels = null;
    const cam = this._computeFloorPreset(this.activeFloor);
    if (!cam) return;
    this.homePos.copy(cam.pos);
    this.homeTarget.copy(cam.target);
    this._focusTarget = null;
    if (immediate || this._reduced) {
      this.camera.position.copy(cam.pos);
      this.controls.target.copy(cam.target);
      this.controls.update();
      this._camTween = null;
    } else {
      this._flyTo(cam.pos, cam.target, 620);
    }
  }

  // Terbangkan kamera ke pos+target selama dur (ms) dengan easing lembut.
  _flyTo(pos, target, dur = 600) {
    if (this._reduced || !pos || !target) {
      if (pos) this.camera.position.copy(pos);
      if (target) this.controls.target.copy(target);
      this.controls.update();
      this._camTween = null;
      return;
    }
    this._camTween = {
      fromPos: this.camera.position.clone(),
      toPos: pos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      start: performance.now(),
      dur,
    };
  }

  // Cutaway: redupkan dinding yang berada di antara kamera dan isi lantai (dinding
  // menghadap kamera) → isi/back-wall (mis. Dinding Guard) tak tertutup & tak tampak
  // "menembus tembok". Dinding di sisi berlawanan kamera dibiarkan opak (konteks).
  _updateWalls() {
    const walls = this._activeWalls;
    if (!walls || !walls.length) return;
    const cam = this.camera.position;
    for (const m of walls) {
      const nrm = m.userData._wallNormal;
      const ctr = m.userData._wallCenter;
      // kamera di sisi normal (di luar) → dinding menghadap kamera → potong
      const outside =
        (cam.x - ctr.x) * nrm.x + (cam.z - ctr.z) * nrm.z > 0 ? 0.06 : 0.92;
      const mat = m.material;
      mat.opacity += (outside - mat.opacity) * 0.2; // fade halus
      mat.depthWrite = mat.opacity > 0.5; // opak saja yang menulis depth
    }
  }

  // Kumpulkan sprite label pada lantai aktif (dipanggil ulang saat perlu).
  _gatherLabels() {
    const out = [];
    const host = this.floorHost && this.floorHost[this.activeFloor];
    if (host)
      host.traverse((o) => {
        if (o.isSprite && o.userData && o.userData._label) out.push(o);
      });
    this._labels = out;
  }

  // Batasi ukuran label di layar (min/max px), potong label keluar layar, redam
  // label sekunder saat jauh, dan cegah tumpang-tindih (prioritas label penting).
  _updateLabels() {
    if (!this._labels || (this._labelTick = (this._labelTick + 1) % 20) === 0)
      this._gatherLabels();
    const labels = this._labels;
    if (!labels.length) return;
    const cam = this.camera;
    const el = this.renderer && this.renderer.domElement;
    const vw = (el && el.clientWidth) || 800;
    const vh = (el && el.clientHeight) || 800;
    const tan = Math.tan(((cam.fov || 50) * Math.PI) / 360);
    // clamp px diperketat → label tak pernah melebihi ~54px (L1 zoom dekat) dan
    // tak mengecil di bawah 13px (L2 jauh).
    const minPx = 13,
      maxPx = 54,
      nearSec = 50,
      farAll = 96;
    const wp = this._lblVec || (this._lblVec = new THREE.Vector3());
    const ndc = this._lblNdc || (this._lblNdc = new THREE.Vector3());
    // proyeksi pusat label ke layar + simpan meta utk pass prioritas
    const cand = [];
    for (const s of labels) {
      s.getWorldPosition(wp);
      const d = cam.position.distanceTo(wp);
      if (d > farAll) {
        s.visible = false;
        continue;
      }
      const primary = (s.userData._labelSize || 0) >= 28;
      if (!primary && d > nearSec) {
        s.visible = false;
        continue;
      }
      ndc.copy(wp).project(cam);
      const sx = (ndc.x * 0.5 + 0.5) * vw;
      const sy = (-ndc.y * 0.5 + 0.5) * vh;
      if (ndc.z > 1 || sx < -60 || sx > vw + 60 || sy < -40 || sy > vh + 40) {
        s.visible = false; // di belakang kamera / keluar tepi layar
        continue;
      }
      const baseH = s.userData._baseH || 1;
      const ratio = s.userData._ratio || 1;
      const worldPerPx = (2 * d * tan) / vh;
      let H = baseH;
      H = Math.max(H, minPx * worldPerPx); // jangan mengecil tak terbaca saat jauh
      H = Math.min(H, maxPx * worldPerPx); // jangan membludak saat dekat
      cand.push({
        s,
        sx,
        sy,
        w: H * ratio * (vh / (2 * d * tan)),
        h: H * (vh / (2 * d * tan)),
        rank: primary ? 1 : 0,
        size: s.userData._labelSize || 0,
        d,
        H,
        ratio,
      });
    }
    // prioritas: label penting dulu, lalu yang berukuran besar / lebih dekat
    cand.sort(
      (a, b) =>
        b.rank - a.rank ||
        b.size - a.size ||
        a.d - b.d ||
        b.w * b.h - a.w * a.h,
    );
    const placed = [];
    const PAD = 3;
    for (const c of cand) {
      let clash = false;
      for (const p of placed) {
        if (
          Math.abs(c.sx - p.sx) < (c.w + p.w) / 2 - PAD &&
          Math.abs(c.sy - p.sy) < (c.h + p.h) / 2 - PAD
        ) {
          clash = true;
          break;
        }
      }
      if (clash && !c.rank) {
        c.s.visible = false; // sekunder tertindih → sembunyikan
        continue;
      }
      c.s.visible = true;
      c.s.scale.set(c.H * c.ratio, c.H, 1);
      placed.push(c);
    }
  }

  currentFloor() {
    return this.activeFloor;
  }

  // ── L1 LOBI (jalur task): masuk → resepsi → guard → lift · tunggu · kopi · showcase · DLQ ──
  _buildLobby() {
    const prev = this.host;
    this.host = this.floorHost[1];

    const marble = new THREE.MeshStandardMaterial({
      color: 0x221333, // lavender marble
      roughness: 0.5,
      metalness: 0.2,
    });
    const wood = new THREE.MeshStandardMaterial({
      color: 0x7b2c9d, // lavender 800
      roughness: 0.7,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: 0xce8af2, // lavender 400
      roughness: 0.35,
      metalness: 0.85,
    });
    const fabric = new THREE.MeshStandardMaterial({
      color: 0x65257e, // lavender 900
      roughness: 0.9,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0xefd8fc, // lavender 200
      roughness: 0.1,
      metalness: 0.2,
      transparent: true,
      opacity: 0.35,
    });

    // material tambahan utk jalur & dekorasi
    const neonTeal = new THREE.MeshBasicMaterial({
      color: 0xce8af2, // neon lavender runway
      transparent: true,
      opacity: 0.65,
      toneMapped: false,
    });
    const neonRed = new THREE.MeshBasicMaterial({
      color: 0xff6b6b,
      transparent: true,
      opacity: 0.6,
      toneMapped: false,
    });
    const potMat = new THREE.MeshStandardMaterial({
      color: 0x460e5d, // lavender 950
      roughness: 0.8,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x3f8f5f,
      roughness: 0.85,
    });

    // lantai marmer kilap (overlay menutupi hampir seluruh platform → tak dua zona)
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(84, 50), marble);
    tile.rotation.x = -Math.PI / 2;
    tile.position.set(0, 0.03, 0);
    this._add(tile);

    // jalur task di lantai: masuk → resepsi (teal) → guard (teal) → lift (merah)
    const pathSeg = (x, z, sx, sz, mat) => {
      const s = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.04, sz), mat);
      s.position.set(x, 0.06, z);
      s.userData._noShadow = true;
      this._add(s);
    };
    pathSeg(0, 13, 1.4, 10, neonTeal); // pintu → resepsi
    pathSeg(9, 4, 16, 1.4, neonTeal); // resepsi → guard
    pathSeg(24, -3.5, 1.4, 7, neonRed); // guard → bawah lift (vertikal)
    pathSeg(29, -7, 10, 1.4, neonRed); // menuju pintu lift (horizontal, berakhir di pintu)

    // ── Legenda warna jalur (papan kecil menghadap kamera) ──
    const legend = new THREE.Group();
    const legBoard = new THREE.Mesh(
      new THREE.BoxGeometry(12, 5.6, 0.25),
      new THREE.MeshStandardMaterial({ color: 0x0f151c, roughness: 0.9 }),
    );
    legBoard.position.y = 3.2;
    legend.add(legBoard);
    const legPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 1.2, 8),
      metal,
    );
    legPost.position.y = 0.6;
    legend.add(legPost);
    const legSwatchGeo = new THREE.SphereGeometry(0.42, 12, 10);
    const mkLegendRow = (y, color, text) => {
      const dot = new THREE.Mesh(
        legSwatchGeo,
        new THREE.MeshBasicMaterial({ color, toneMapped: false }),
      );
      dot.position.set(-4.8, y, 0.16);
      dot.userData._noShadow = true;
      legend.add(dot);
      const lbl = textPlane(text, {
        size: 40,
        bg: "rgba(0,0,0,0)",
        fg: "#cfe8ff",
        worldHeight: 0.72,
      });
      lbl.position.set(0.7, y, 0.16);
      lbl.userData._noShadow = true;
      legend.add(lbl);
    };
    mkLegendRow(4.7, 0x2fd6a6, "hijau: jalur proyek → guard");
    mkLegendRow(3.2, 0x4cc2ff, "biru: jalur material → guard");
    mkLegendRow(1.7, 0xff6b6b, "merah: lolos saring → lift");
    legend.position.set(-11, 0, 12);
    legend.rotation.y = 0.35;
    this._add(legend);

    // ── Pintu masuk (dinding depan, tengah) ──
    const frame = new THREE.Mesh(new THREE.BoxGeometry(9, 6.2, 0.8), metal);
    frame.position.set(0, 3.1, 25.4);
    this._add(frame);
    for (const s of [-1, 1]) {
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(3.6, 5.4, 0.2), glass);
      leaf.position.set(s * 1.9, 2.8, 25.6);
      this._add(leaf);
    }
    const doorSign = textSprite("🚪 Pintu Masuk / Keluar", { size: 48 });
    doorSign.position.set(0, 6.9, 25.2);
    this._add(doorSign);

    // ── Meja resepsionis (task baru diterima & dicatat sebelum dilempar ke L2) ──
    const rd = new THREE.Mesh(new THREE.BoxGeometry(11, 1.2, 3), wood);
    rd.position.set(0, 0.6, 4);
    this._add(rd);
    rd.userData.rpgCardId = "runner"; // resepsionis (task masuk) → kartu Runner
    this.rpgTargets.push(rd);
    const rdTop = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.2, 3.6), marble);
    rdTop.position.set(0, 1.25, 4);
    this._add(rdTop);
    const rdSign = textSprite("🛎️ Resepsionis — proyek masuk dicatat", {
      size: 40,
    });
    rdSign.position.set(0, 3.4, 4);
    this._add(rdSign);
    const recep = makeAgentMesh(0x38d39f, {
      role: "receptionist",
      headY: 1.85,
    });
    recep.position.set(-3.6, 0, 2.6);
    this._add(recep);
    // klik resepsionis → kartu RPG "runner"
    recep.userData.rpgCardId = "runner";
    this.rpgTargets.push(recep);

    // ── Layar besar real-time (dinding belakang) — teks DIGAMBAR ke tekstur layar,
    //    bukan sprite billboard, agar tak tertelan dinding/terpotong saat kamera digeser ──
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(22, 8.6, 0.3), metal);
    bezel.position.set(0, 6, -25.3);
    this._add(bezel);
    this._lobbyCanvas = document.createElement("canvas");
    this._lobbyCanvas.width = 1200;
    this._lobbyCanvas.height = 430;
    this._lobbyTex = new THREE.CanvasTexture(this._lobbyCanvas);
    this._lobbyTex.anisotropy = 4;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(21, 7.6),
      new THREE.MeshBasicMaterial({ map: this._lobbyTex, toneMapped: false }),
    );
    screen.position.set(0, 6, -25.1);
    screen.userData._noShadow = true;
    this._add(screen);
    this._lobbyScreenText = null;
    this.setLobbyStats({});

    // ── Logo + tagline neon (kiri dinding belakang) ──
    const logo = textPlane("✦ NEXUS", {
      size: 96,
      bg: "rgba(0,0,0,0)",
      fg: "#8be9ff",
      worldHeight: 1.5,
    });
    logo.position.set(0, 10.8, -24.6); // tengah, di atas layar besar (bukan atas garasi)
    logo.userData._noShadow = true;
    this._add(logo);
    const tagline = textPlane("belajar terus · kerja rapi", {
      size: 52,
      bg: "rgba(0,0,0,0)",
      fg: "#c58af0",
      worldHeight: 0.6,
    });
    tagline.position.set(0, 9.4, -24.6); // tepat di bawah logo
    tagline.userData._noShadow = true;
    this._add(tagline);

    // ── Rak showcase (app hasil karya) · kanan dinding belakang ──
    const showcase = new THREE.Group();
    const shelfMat = new THREE.MeshStandardMaterial({
      color: 0x5d4630,
      roughness: 0.85,
    });
    for (let r = 0; r < 3; r++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(8, 0.25, 2), shelfMat);
      plank.position.set(0, 1 + r * 1.6, 0);
      showcase.add(plank);
      for (let c = 0; c < 4; c++) {
        const app = new THREE.Mesh(
          new THREE.BoxGeometry(1, 1, 1),
          new THREE.MeshStandardMaterial({
            color: hashColor(`app${r}-${c}`),
            roughness: 0.5,
            metalness: 0.2,
          }),
        );
        app.position.set(-3 + c * 2, 1.75 + r * 1.6, 0);
        showcase.add(app);
      }
    }
    showcase.position.set(18, 0, -22);
    this._add(showcase);
    const scSign = textSprite("🏆 Rak Showcase — app hasil karya", {
      size: 40,
    });
    scSign.position.set(18, 6.4, -22);
    this._add(scSign);

    // ── Area tunggu (sofa + meja kecil) · sisi kanan · agen idle “duduk santai” ──
    const makeSofa = (x, z, ry) => {
      const s = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(6, 0.9, 2.2), fabric);
      base.position.y = 0.5;
      s.add(base);
      const back = new THREE.Mesh(new THREE.BoxGeometry(6, 1.6, 0.6), fabric);
      back.position.set(0, 1.4, -0.9);
      s.add(back);
      for (const a of [-1, 1]) {
        const arm = new THREE.Mesh(
          new THREE.BoxGeometry(0.6, 1.2, 2.2),
          fabric,
        );
        arm.position.set(a * 2.9, 0.9, 0);
        s.add(arm);
      }
      s.position.set(x, 0, z);
      s.rotation.y = ry;
      this._add(s);
    };
    const makeSitter = (color, x, z, ry) => {
      // humanoid duduk santai di sofa (pose 'sit') — napas halus via _animate
      const g = makeAgentMesh(color, {
        role: "guest",
        pose: "sit",
        seatH: 0.5,
      });
      g.position.set(x, 0.45, z);
      g.rotation.y = ry;
      this._add(g);
      (this._sitters || (this._sitters = [])).push(g);
    };
    makeSofa(-24, -2, Math.PI / 2);
    makeSofa(-24, 9, -Math.PI / 2);
    const ctable = new THREE.Mesh(new THREE.BoxGeometry(3, 0.5, 1.6), marble);
    ctable.position.set(-24, 0.28, 3.5);
    ctable.rotation.y = Math.PI / 2;
    this._add(ctable);
    makeSitter(hashColor("idle-1"), -23, -1.1, Math.PI / 2);
    makeSitter(hashColor("idle-2"), -23, 8, -Math.PI / 2);
    const waitSign = textSprite("🛋️ Area Tunggu", { size: 40 });
    waitSign.position.set(-24, 3.8, 3.5);
    this._add(waitSign);

    // ── Sudut kopi / pantry santai · kiri-depan ──
    const coffee = new THREE.Group();
    const cbar = new THREE.Mesh(new THREE.BoxGeometry(5, 1.1, 1.8), wood);
    cbar.position.y = 0.55;
    coffee.add(cbar);
    const cmachine = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1.3, 0.9),
      new THREE.MeshStandardMaterial({
        color: 0x2b2f36,
        roughness: 0.4,
        metalness: 0.5,
      }),
    );
    cmachine.position.set(-1.2, 1.7, 0);
    coffee.add(cmachine);
    const cmugMat = new THREE.MeshStandardMaterial({ color: 0xe8edf4 });
    for (let i = 0; i < 3; i++) {
      const mug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.28, 8),
        cmugMat,
      );
      mug.position.set(0.6 + i * 0.5, 1.28, 0.2);
      coffee.add(mug);
    }
    coffee.position.set(-26, 0, 16);
    this._add(coffee);
    const cfSign = textSprite("☕ Sudut Kopi", { size: 40 });
    cfSign.position.set(-26, 3.4, 16);
    this._add(cfSign);
    // tanaman hias di dua sudut
    const plant = (x, z) => {
      const p = new THREE.Group();
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.5, 0.4, 0.8, 10),
        potMat,
      );
      pot.position.y = 0.4;
      p.add(pot);
      const foliage = new THREE.Mesh(
        new THREE.SphereGeometry(0.9, 10, 8),
        leafMat,
      );
      foliage.position.y = 1.5;
      p.add(foliage);
      p.position.set(x, 0, z);
      this._add(p);
    };
    plant(-33, 16);
    plant(33, 16);

    // ── Turnstile / gerbang keamanan (guard menyaring task) · kanan-tengah ──
    const ts = new THREE.Group();
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1, 1.2, 3), metal);
      post.position.set(s * 2, 0.6, 0);
      ts.add(post);
    }
    this._turnstileArms = new THREE.Group();
    const armMat = new THREE.MeshStandardMaterial({
      color: 0xff6b6b,
      roughness: 0.5,
    });
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.12), armMat);
      arm.rotation.y = (i * 2 * Math.PI) / 3;
      this._turnstileArms.add(arm);
    }
    this._turnstileArms.position.y = 1.0;
    ts.add(this._turnstileArms);
    // lampu sinyal gerbang: hijau (lolos) di tiang kiri, merah (tahan) di tiang kanan
    for (const [sx, col] of [
      [-2, 0x38d39f],
      [2, 0xff5a5a],
    ]) {
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 10),
        new THREE.MeshBasicMaterial({ color: col, toneMapped: false }),
      );
      lamp.position.set(sx, 1.45, 1.3);
      lamp.userData._noShadow = true;
      ts.add(lamp);
    }
    // ── Gerbang guard / turnstile (saring proyek) · kanan-tengah ──
    ts.position.set(20, 0, 0);
    this._add(ts);
    ts.userData.rpgCardId = "guard"; // gerbang guard → kartu Guard (Penjaga)
    this.rpgTargets.push(ts);
    const tsSign = textSprite("🛡️ Gerbang Guard — saring proyek", { size: 40 });
    tsSign.position.set(20, 3.4, 0);
    this._add(tsSign);
    // loket kecil guard (booth) di samping gerbang
    const booth = new THREE.Group();
    const boothBody = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 2.6, 2.4),
      wood,
    );
    boothBody.position.y = 1.3;
    booth.add(boothBody);
    const boothRoof = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 0.25, 2.8),
      new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.7 }),
    );
    boothRoof.position.y = 2.7;
    booth.add(boothRoof);
    const boothWin = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 1.1, 0.1),
      glass,
    );
    boothWin.position.set(0, 1.6, 1.21);
    booth.add(boothWin);
    booth.position.set(24.5, 0, 3.2);
    this._add(booth);
    const guard = makeAgentMesh(0xffb454, {
      role: "guard",
      headY: 1.85,
    });
    guard.position.set(20, 0, 3);
    this._add(guard);
    // klik satpam → kartu RPG "guard"
    guard.userData.rpgCardId = "guard";
    this.rpgTargets.push(guard);

    // ── Lift & tangga (rute naik ke L2 · L3) · rapat ke dinding kanan ──
    // Orientasi: pintu menghadap ruang lobi (−x); kusen tipis menempel dinding;
    // dasar di lantai (y=0, tak melayang/miring) + lampu indikator lantai.
    const lift = new THREE.Group();
    const liftDoorMat = new THREE.MeshStandardMaterial({
      color: 0xbfe3ff,
      roughness: 0.15,
      metalness: 0.6,
    });
    // kusen (frame) — tipis, menempel dinding kanan (inner face ≈ x42.68)
    const liftFrame = new THREE.Mesh(new THREE.BoxGeometry(0.8, 6.6, 6), metal);
    liftFrame.position.set(0, 3.3, 0);
    lift.add(liftFrame);
    // ambang lantai (supaya terbaca "sejajar lantai")
    const liftSill = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.14, 6.2),
      new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.6 }),
    );
    liftSill.position.set(-0.2, 0.07, 0);
    lift.add(liftSill);
    // dua daun pintu geser, sedikit menonjol dari kusen ke arah lobi
    for (const s of [-1, 1]) {
      const door = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 5.6, 2.6),
        liftDoorMat,
      );
      door.position.set(-0.55, 2.9, s * 1.35);
      lift.add(door);
    }
    // lampu indikator lantai (hijau menyala) di atas pintu
    const indPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.5, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x10161e, roughness: 0.7 }),
    );
    indPlate.position.set(-0.62, 6.2, 0);
    lift.add(indPlate);
    const indLamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0x38d39f, toneMapped: false }),
    );
    indLamp.position.set(-0.72, 6.2, 0.4);
    indLamp.userData._noShadow = true;
    lift.add(indLamp);
    const indLamp2 = indLamp.clone();
    indLamp2.position.z = -0.4;
    lift.add(indLamp2);
    lift.position.set(42.2, 0, -7); // kusen menempel dinding; pintu mbuka ke lobi
    this._add(lift);
    const liftSign = textSprite("⬆ Lift & Tangga — ke L2 · L3", { size: 40 });
    liftSign.position.set(40, 6.9, -7);
    this._add(liftSign);

    // ── Kotak DLQ (task nyasar) · kanan-depan ──
    const dlq = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 2, 2.4),
      new THREE.MeshStandardMaterial({ color: 0x8a2f3a, roughness: 0.7 }),
    );
    dlq.position.set(24, 1, 16);
    this._add(dlq);
    const dlqLid = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.25, 2.6),
      new THREE.MeshStandardMaterial({ color: 0xff6b6b, roughness: 0.6 }),
    );
    dlqLid.position.set(24, 2.1, 16);
    this._add(dlqLid);
    const dlqSign = textSprite("📥 Kotak DLQ — proyek gagal", { size: 40 });
    dlqSign.position.set(24, 3.6, 16);
    this._add(dlqSign);

    // ── Garasi belakang + dok bongkar (bahan proyek masuk) ──
    const concrete = new THREE.MeshStandardMaterial({
      color: 0x3b4048,
      roughness: 0.95,
    });
    const hazardY = new THREE.MeshStandardMaterial({
      color: 0xf2c14e,
      roughness: 0.7,
    });
    const hazardK = new THREE.MeshStandardMaterial({
      color: 0x14181d,
      roughness: 0.7,
    });
    const bay = new THREE.Mesh(new THREE.BoxGeometry(26, 0.08, 13), concrete);
    bay.position.set(-21, 0.05, -19);
    bay.userData._noShadow = true;
    this._add(bay);

    // pintu roller (bilah horizontal) di dinding belakang
    const roller = new THREE.Group();
    const rframe = new THREE.Mesh(new THREE.BoxGeometry(14, 6.4, 0.4), metal);
    rframe.position.y = 3.2;
    roller.add(rframe);
    const slatMat = new THREE.MeshStandardMaterial({
      color: 0x8b939c,
      roughness: 0.5,
      metalness: 0.4,
    });
    for (let i = 0; i < 6; i++) {
      const slat = new THREE.Mesh(
        new THREE.BoxGeometry(12.6, 0.7, 0.2),
        slatMat,
      );
      slat.position.set(0, 0.9 + i * 0.9, 0.28);
      roller.add(slat);
    }
    roller.position.set(-21, 0, -25.2);
    this._add(roller);

    // zona dok: pelat datar (dilewati truk, tak memblokir lajur) + platform sisi barat + curb bumper
    const dock = new THREE.Mesh(new THREE.BoxGeometry(13, 0.16, 9), concrete);
    dock.position.set(-21, 0.13, -19);
    dock.userData._noShadow = true;
    this._add(dock);
    const dockSide = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 10), concrete);
    dockSide.position.set(-29.5, 0.5, -19); // di luar lajur truk (x −34..−27)
    this._add(dockSide);
    for (let i = 0; i < 4; i++) {
      const bumper = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 0.5, 0.4),
        i % 2 ? hazardK : hazardY,
      );
      bumper.position.set(-25 + i * 2.7, 0.4, -14.6); // curb di tepi depan dok
      bumper.userData._noShadow = true;
      this._add(bumper);
    }
    const hazardGeo = new THREE.BoxGeometry(1.4, 0.06, 1.4);
    for (let i = 0; i < 13; i++) {
      const hz = new THREE.Mesh(hazardGeo, i % 2 ? hazardK : hazardY);
      hz.position.set(-33 + i * 2, 0.1, -12.6);
      hz.userData._noShadow = true;
      this._add(hz);
    }
    const garSign = textSprite("🚚 Garasi — Dok Bongkar (bahan proyek)", {
      size: 40,
    });
    garSign.position.set(-21, 7.4, -22);
    this._add(garSign);

    // jalan akses truk DI LUAR dinding belakang, sejajar pintu roller → dok.
    const truckRoad = new THREE.Mesh(
      new THREE.BoxGeometry(14, 0.06, 12),
      new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 1 }),
    );
    truckRoad.position.set(-21, 0.03, -32); // di luar dinding belakang (z < −26)
    truckRoad.userData._noShadow = true;
    truckRoad.userData._platform = true; // bukan "isi" → tak memengaruhi bbox kamera
    this._add(truckRoad);
    for (let i = 0; i < 4; i++) {
      const dash = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.02, 2),
        new THREE.MeshBasicMaterial({ color: 0xf2c14e, toneMapped: false }),
      );
      dash.position.set(-21, 0.07, -37 + i * 3);
      dash.userData._noShadow = true;
      this._add(dash);
    }
    // papan kecil "Dok data" di luar, dekat mulut garasi
    const dokPost = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.2, 0.2), metal);
    dokPost.position.set(-13.5, 1.1, -30);
    this._add(dokPost);
    const dokSign = textPlane("🛬 Dok data", {
      size: 40,
      bg: "rgba(18,28,44,0.9)",
      fg: "#ffe2ae",
      worldHeight: 0.9,
    });
    dokSign.position.set(-13.5, 2.4, -30);
    dokSign.rotation.y = Math.PI / 2;
    dokSign.userData._noShadow = true;
    this._add(dokSign);

    // sekat rendah pemisah garasi ↔ lobi; satu bukaan (x −24..−18) untuk jalur muatan
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x6a727d,
      roughness: 0.8,
    });
    for (const [cx, w] of [
      [-29, 10],
      [-13, 10],
    ]) {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(w, 1.2, 0.5),
        barrierMat,
      );
      wall.position.set(cx, 0.6, -12);
      this._add(wall);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, 0.62), hazardY);
      cap.position.set(cx, 1.25, -12);
      cap.userData._noShadow = true;
      this._add(cap);
    }
    for (const px of [-24, -18]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 1.7, 0.6),
        hazardK,
      );
      post.position.set(px, 0.85, -12); // penanda tepi bukaan
      this._add(post);
    }

    // jalur biru: dok → bukaan sekat → lajur tengah → guard (menghindari showcase/layar/lift)
    const neonBlue = new THREE.MeshBasicMaterial({
      color: 0x4cc2ff,
      transparent: true,
      opacity: 0.6,
      toneMapped: false,
    });
    pathSeg(-21, -10, 1.4, 6, neonBlue); // dok → bukaan sekat (z −13 → −7)
    pathSeg(-3, -7, 36, 1.4, neonBlue); // lajur rapi selari sekat (z −7) → timur
    pathSeg(19, -3.5, 1.4, 7, neonBlue); // → gerbang guard

    // ── Karakter proyek (kapsul+kepala) membawa map berlabel nama proyek ──
    const project = makeAgentMesh(0x7aa2ff, {
      role: "guest",
      headY: 1.85,
    });
    const mapBox = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.16, 0.85),
      new THREE.MeshStandardMaterial({ color: 0xd9b382, roughness: 0.8 }),
    );
    mapBox.position.set(0, 1.05, 0.6);
    project.add(mapBox);
    const mapLabel = textSprite("📁 url-shortener-app", {
      size: 26,
      bg: "rgba(18,28,44,0.92)",
      fg: "#bfe3ff",
    });
    mapLabel.position.set(0, 2.8, 0);
    project.add(mapLabel);
    project.position.set(0, 0, 24);
    project.traverse((o) => {
      if (o.isMesh) o.userData._noShadow = true;
    });
    this._add(project);

    // ── Truk low-poly (kotak + silinder) dengan 3 warna muatan ──
    const truck = new THREE.Group();
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 1.6, 3),
      new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.6 }),
    );
    cab.position.set(0, 1.4, 1.7);
    truck.add(cab);
    const bed = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.1, 4.6),
      new THREE.MeshStandardMaterial({ color: 0x2b3340, roughness: 0.7 }),
    );
    bed.position.set(0, 1.2, -1.4);
    truck.add(bed);
    const crateGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
    const bedCrates = [0x4cc2ff, 0xc58af0, 0x38d39f].map((cc, i) => {
      const crate = new THREE.Mesh(
        crateGeo,
        new THREE.MeshStandardMaterial({ color: cc, roughness: 0.5 }),
      );
      crate.position.set(0, 2.3, -2.6 + i * 1.4);
      truck.add(crate);
      return crate;
    });
    truck.userData.bedCrates = bedCrates;
    const wheelGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.4, 12);
    const wheelMat = new THREE.MeshStandardMaterial({
      color: 0x111417,
      roughness: 0.9,
    });
    for (const wz of [1.7, -1.2, -2.6]) {
      for (const wx of [-1.2, 1.2]) {
        const wheel = new THREE.Mesh(wheelGeo, wheelMat);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(wx, 0.55, wz);
        truck.add(wheel);
      }
    }
    truck.position.set(-21, 0, -23); // start di ambang pintu roller (dalam garasi)
    truck.traverse((o) => {
      if (o.isMesh) o.userData._noShadow = true;
    });
    this._add(truck);

    // ── Kurir kecil (kapsul+kepala, low-poly) mengantar muatan dok → guard ──
    const courier = makeAgentMesh(0x9ad0ff, {
      role: "courier",
      headY: 1.5,
    });
    courier.position.set(-21, 0, -13);
    courier.traverse((o) => {
      if (o.isMesh) o.userData._noShadow = true;
    });
    this._add(courier);

    // muatan (3 kotak) yang diantar kurir — tersembunyi sampai truk merapat dok
    const flowCrateGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1);
    const crates = [0x4cc2ff, 0xc58af0, 0x38d39f].map((cc, i) => {
      const m = new THREE.Mesh(
        flowCrateGeo,
        new THREE.MeshStandardMaterial({ color: cc, roughness: 0.5 }),
      );
      m.position.set(-23 - i * 1.4, 0.65, -15);
      m.userData._noShadow = true;
      m.visible = false;
      this._add(m);
      return m;
    });

    // ── Alur demo: truk masuk→dok→keluar (tetap di garasi); kurir mengantar
    //    muatan via jalur biru ke guard; proyek pintu→resepsi→guard→lift ──
    this._lobbyFlow = {
      project: {
        group: project,
        wps: [
          [0, 24],
          [0, 7],
          [20, 2],
          [41, -7], // tepat di depan pintu lift (dinding kanan)
        ],
        seg: 1,
        pauseUntil: 0,
        arrivedGuard: false,
        done: false,
      },
      truck: {
        group: truck,
        wps: [
          [-21, -23],
          [-21, -18],
          [-21, -23],
        ],
        seg: 1,
        docked: false,
        exited: false,
      },
      courier: {
        group: courier,
        wps: [
          [-21, -13], // dok (mulai/akhir trip)
          [-21, -6], // lewat bukaan sekat
          [19, -6], // lajur tengah → timur
          [19, -2], // guard (antar muatan) — index 3
          [19, -6], // balik
          [-21, -6],
          [-21, -13], // kembali ke dok
        ],
        seg: 1,
        guardIdx: 3,
        delivered: 0,
        done: false,
      },
      crates,
    };

    this.host = prev || this.floorHost[2];
  }

  // Perbarui angka pada layar besar lobi (dipanggil main.js tiap poll; sumber state.hud).
  setLobbyStats(hud) {
    if (!this._lobbyTex || !this._lobbyCanvas) return;
    const h = hud || {};
    const key = `${h.working || 0}|${h.done || 0}|${h.built || 0}|${h.failed || 0}|${h.idle || 0}/${h.totalProjects || 0}`;
    if (this._lobbyScreenText === key) return; // tak berubah → hemat (tanpa redraw)
    this._lobbyScreenText = key;
    this._drawLobbyScreen(h);
    this._lobbyTex.needsUpdate = true;
  }

  // Gambar ulang isi layar (5 blok statistik, 2 baris: label kecil + nilai besar).
  _drawLobbyScreen(h) {
    const cnv = this._lobbyCanvas;
    const ctx = cnv.getContext("2d");
    const W = cnv.width;
    const H = cnv.height;
    ctx.fillStyle = "#081018";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#123a5a";
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, W - 16, H - 16);
    const items = [
      ["#ffb454", "bekerja", `${h.working || 0}`],
      ["#38d39f", "selesai", `${h.done || 0}`],
      ["#c084fc", "terbangun", `${h.built || 0}`],
      ["#ff6b6b", "gagal", `${h.failed || 0}`],
      ["#cfd8e3", "idle", `${h.idle || 0}/${h.totalProjects || 0}`],
    ];
    const gap = W / items.length;
    ctx.textBaseline = "middle";
    items.forEach((it, i) => {
      const cx = gap * i + gap / 2;
      // baris atas: titik warna + label kecil
      ctx.fillStyle = it[0];
      ctx.beginPath();
      ctx.arc(cx - 44, H * 0.34, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#9fb3c8";
      ctx.font = '600 34px "Segoe UI", sans-serif';
      ctx.textAlign = "left";
      ctx.fillText(it[1], cx - 26, H * 0.34);
      // baris bawah: nilai besar di tengah sel (tak akan terpotong)
      ctx.fillStyle = it[0];
      ctx.font = '700 58px "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(it[2], cx, H * 0.68);
    });
    ctx.textAlign = "left";
  }

  /** Bangun ulang Sandbox Library (10 rak / 100 project-book) dari catalog sections. */
  build(sections) {
    // bersihkan project-book lama (kontrak chairs Map dipertahankan → click/focus ok)
    for (const rec of this.chairs.values()) {
      rec.group.parent && rec.group.parent.remove(rec.group);
      rec.seatMat.dispose();
      rec.bubble && rec.bubble.userData._disposeTex();
    }
    this.chairs.clear();
    this.clickable = [];
    this._workingChairs = [];
    this._gestures = [];
    if (this.labelGroup) {
      for (const obj of [...this.labelGroup.children]) {
        this.labelGroup.remove(obj);
        obj.userData._disposeTex && obj.userData._disposeTex();
      }
    }
    // buang rak library lama bila build ulang
    if (this._libraryGroup) {
      for (const obj of [...this._libraryGroup.children]) {
        this._libraryGroup.remove(obj);
        obj.userData && obj.userData._disposeTex && obj.userData._disposeTex();
      }
      this._libraryGroup.parent &&
        this._libraryGroup.parent.remove(this._libraryGroup);
      this._libraryGroup = null;
    }

    this.labelGroup = new THREE.Group();
    this.floorHost[3].add(this.labelGroup); // label rak Kurikulum ikut ke L3
    this._buildLibrary(sections || []);
    this._buildL3Floor(sections || []); // arsip SSOT + alur belajar + aula baca (L3)
    this._enableShadows(); // buku/rak baru hasil build ulang ikut berbayangan
    this._applyInteriorPalette(); // warnai interior dgn palet lavender dari CSS
  }

  // ── Kurikulum (dulu Zona 2 "Sandbox Library") — PINDAH ke L3 sebagai rak S1–S10.
  // 10 section jadi 10 rak katalog; tiap project = satu "buku" (diberi warna per state).
  // Tetap memakai kunci chairs Map `${sectionId}:${name}` sehingga klik/focus/update/RAG intak.
  _buildLibrary(sections) {
    const group = new THREE.Group();
    // Kurikulum di L3 (lantai pengetahuan) — area depan, di bawah baris HUB/Tempa.
    group.position.set(0, 0, 14);
    this.floorHost[3].add(group); // patok ke L3 (bukan L2 lagi)
    this._libraryGroup = group;
    const shelfMat = new THREE.MeshStandardMaterial({
      color: 0x65257e, // lavender 900
      roughness: 0.8,
    });
    this._shelfMat = shelfMat;
    const rowsTotal = Math.ceil(sections.length / LIB_COLS);
    sections.forEach((section, idx) => {
      const row = Math.floor(idx / LIB_COLS);
      const col = idx % LIB_COLS;
      const sx = (col - (LIB_COLS - 1) / 2) * 7;
      // baris depan menghadap -z (menghadap lorong tengah), baris belakang +z
      const sz = (row - (rowsTotal - 1) / 2) * 9;
      const facing = row === 0 ? -1 : 1;
      const labelY = 4.6;
      this._buildShelf(group, section, sx, sz, facing, labelY);
    });
    const sign = textSprite(
      `📚 Kurikulum — ${sections.reduce((n, s) => n + (s.projects?.length || 0), 0)} proyek`,
      { size: 32, bg: "rgba(24, 14, 40, 0.94)", fg: "#ffffff" },
    );
    sign.position.set(0, 6.2, 0);
    group.add(sign);
  }

  // ── L3 Pustaka: arsip SSOT dinding belakang + alur belajar + aula baca depan.
  // Topik arsip diambil DARI label section nyata (API), bukan karangan.
  _buildL3Floor(sections) {
    if (this._l3FloorGroup) {
      this._l3FloorGroup.removeFromParent();
      this._l3FloorGroup = null;
    }
    this._readers = [];
    const grp = new THREE.Group();
    this.floorHost[3].add(grp); // patok langsung ke L3
    this._l3FloorGroup = grp;

    const wood = new THREE.MeshStandardMaterial({
      color: 0x65257e, // lavender 900
      roughness: 0.85,
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0x460e5d, // lavender 950
      roughness: 0.75,
    });

    // 1) Arsip SSOT: kabinet tinggi lantai-sampai-plafon, dikelompok per topik nyata.
    const topics = (sections || []).filter((s) => s && s.label);
    const n = Math.max(1, topics.length);
    const AX = 40;
    const zBack = -24.6;
    topics.forEach((s, i) => {
      const x = -AX / 2 + (i + 0.5) * (AX / n);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 5.0, 1.4), wood);
      cab.position.set(x, 2.5, zBack);
      grp.add(cab);
      const door = new THREE.Mesh(
        new THREE.BoxGeometry(3.0, 4.4, 0.12),
        bandMat,
      );
      door.position.set(x, 2.5, zBack + 0.74);
      grp.add(door);
      const short = s.label.length > 18 ? s.label.slice(0, 17) + "…" : s.label;
      const plate = textPlane(short, {
        size: 30,
        fg: "#fbf6fe",
        bg: "rgba(36, 16, 54, 0.95)",
        worldHeight: 0.7,
      });
      plate.position.set(x, 4.1, zBack + 0.82);
      grp.add(plate);
    });
    const archTitle = textSprite(
      "🗄️ Arsip SSOT — sumber kebenaran pengetahuan",
      { size: 34, bg: "rgba(24, 14, 40, 0.94)", fg: "#ffffff" },
    );
    archTitle.position.set(0, 6.4, zBack);
    grp.add(archTitle);

    // 2) Alur belajar kiri→kanan (dekali lantai): Pustakawan→Latihan→Distiller→Tinjau→SSOT.
    const flow = [
      "🧭 Pustakawan (RAG)",
      "🖊️ Ruang Latihan",
      "⚗️ Lab Distiller",
      "🛡️ Ruang Tinjau",
      "🗄️ kembali ke SSOT",
    ];
    const FX = 36;
    const zFlow = -6;
    const step = FX / flow.length;
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x7b2c9d, // lavender 800
      roughness: 0.75,
      emissive: 0x9330c0, // lavender 700 glow
      emissiveIntensity: 0.5,
    });
    flow.forEach((t, i) => {
      const x = -FX / 2 + (i + 0.5) * step;
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(1.7, 1.7, 0.1, 20),
        padMat,
      );
      pad.position.set(x, 0.06, zFlow);
      pad.userData._noShadow = true;
      grp.add(pad);
      const lab = textPlane(t, {
        size: 26,
        fg: "#fbf6fe",
        bg: "rgba(0,0,0,0)",
        worldHeight: 0.6,
      });
      lab.rotation.x = -Math.PI / 2;
      lab.position.set(x, 0.12, zFlow - 2.4);
      grp.add(lab);
      if (i < flow.length - 1) {
        const arrow = textPlane("→", {
          size: 40,
          fg: "#e2baf8",
          bg: "rgba(0,0,0,0)",
          worldHeight: 0.9,
        });
        arrow.rotation.x = -Math.PI / 2;
        arrow.position.set(x + step / 2, 0.12, zFlow);
        grp.add(arrow);
      }
    });

    // 3) Aula baca depan (z≈+22): meja panjang + bilik + beberapa agent duduk membaca.
    const hall = new THREE.Group();
    hall.position.set(0, 0, 22);
    grp.add(hall);
    const table = new THREE.Mesh(new THREE.BoxGeometry(20, 0.9, 3.2), wood);
    table.position.y = 0.75;
    hall.add(table);
    const seats = [
      { x: -6, z: 2.6, ry: Math.PI },
      { x: 0, z: 2.6, ry: Math.PI },
      { x: 6, z: 2.6, ry: Math.PI },
      { x: -3, z: -2.6, ry: 0 },
      { x: 3, z: -2.6, ry: 0 },
    ];
    const bookMat = new THREE.MeshStandardMaterial({
      color: 0xd9e2ee,
      roughness: 0.7,
    });
    seats.forEach((st, i) => {
      const g = makeAgentMesh(hashColor("reader-" + i), {
        role: "guest",
        pose: "sit",
        seatH: 0.5,
      });
      g.position.set(st.x, 0.45, st.z);
      g.rotation.y = st.ry;
      hall.add(g);
      this._readers.push(g);
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.1, 0.7),
        bookMat,
      );
      book.position.set(st.x, 1.28, st.z + (st.ry === Math.PI ? -1.1 : 1.1));
      hall.add(book);
    });
    const hallSign = textSprite("📖 Aula Baca", {
      size: 30,
      bg: "rgba(24, 14, 40, 0.94)",
      fg: "#ffffff",
    });
    hallSign.position.set(0, 4.2, 0);
    hall.add(hallSign);

    // 4) Ruang induksi + jurnal agent (baris bawah, dekat Kurikulum).
    const sideMat = new THREE.MeshStandardMaterial({
      color: 0x3a4656,
      roughness: 0.85,
    });
    const mkRoom = (label, x, z) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 3.2, 0.3), sideMat);
      wall.position.set(x, 1.6, z);
      grp.add(wall);
      const tag = textSprite(label, { size: 24 });
      tag.position.set(x, 3.8, z);
      grp.add(tag);
    };
    mkRoom("🎓 Ruang Induksi", -40, 4);
    mkRoom("📓 Jurnal Agent", 40, 4);
  }

  // Satu rak (bookcase) utk satu section; berisi buku project (max ~10).
  _buildShelf(parent, section, sx, sz, facing, labelY = 4.9) {
    const g = new THREE.Group();
    g.position.set(sx, 0, sz);
    g.rotation.y = facing > 0 ? 0 : Math.PI; // depan rak menghadap lorong tengah
    const W = 5.4;
    const H = 4.2;
    const D = 1.2;
    const frameMat = this._shelfMat;
    for (const ox of [-W / 2, W / 2]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.18, H, D), frameMat);
      side.position.set(ox, H / 2, 0);
      g.add(side);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.16), frameMat);
    back.position.set(0, H / 2, -D / 2 + 0.08);
    g.add(back);
    // papan rak: bawah + 2 sekat tengah + atas
    for (const oy of [0.1, H / 3, (2 * H) / 3, H - 0.05]) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(W, 0.14, D), frameMat);
      board.position.set(0, oy, 0);
      g.add(board);
    }
    // buku project: 2 tier × max 5. Item projects = OBJEK {name,...} (bukan string);
    // kunci chairs HARUS memakai proj.name agar cocok dengan update()/focusOn/pickProject.
    const n = section.projects.length;
    const perTier = 5;
    const tierY = [H / 3 + 0.15, (2 * H) / 3 + 0.15];
    const bookZ = D / 2 - 0.4;
    section.projects.forEach((proj, i) => {
      const name = typeof proj === "string" ? proj : proj && proj.name;
      if (!name) return;
      const tier = Math.floor(i / perTier);
      const slot = i % perTier;
      const tierCount = Math.min(perTier, n - tier * perTier);
      const bx = (slot - (tierCount - 1) / 2) * 1.0;
      const by = (tierY[tier] || tierY[0]) + 0.65;
      this._buildProjectBook(g, name, section.id, bx, by, bookZ);
    });
    // label section: sprite kecil + label dipotong → hindari bentrok antar rak (pitch 7)
    const short =
      section.label && section.label.length > 16
        ? section.label.slice(0, 15) + "…"
        : section.label || "";
    const label = textSprite(`S${section.id} · ${short} (${n})`, {
      size: 15,
    });
    label.position.set(sx, labelY, sz);
    this.labelGroup.add(label);
    parent.add(g);
  }

  // Satu project = buku berdiri (berwarna per state). Klik → onChairClick(key).
  _buildProjectBook(parent, name, sectionId, x, y, z) {
    const key = `${sectionId}:${name}`;
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const bookMat = new THREE.MeshStandardMaterial({
      color: STATE_COLORS.idle,
      roughness: 0.55,
      emissive: STATE_COLORS.idle,
      emissiveIntensity: 0.12,
    });
    const book = new THREE.Mesh(this.bookGeo, bookMat);
    book.userData.chairKey = key;
    group.add(book);
    parent.add(group);
    this.chairs.set(key, {
      group,
      seatMat: bookMat,
      char: null,
      bubble: null,
      phase: null,
      state: "idle",
      statePrev: "idle",
      gesture: null,
      sectionId,
      name,
    });
    this.clickable.push(group);
  }

  // ── Terapkan palet lavender (var(--color-lavender-*) di styles.css) ke interior ──
  // Dipanggil tiap build() supaya ikut tema CSS saat itu. Sumber kebenaran = CSS.
  _applyInteriorPalette() {
    const lavender = (n) =>
      cssHex(`--color-lavender-${n}`, LAVENDER_FALLBACK[n]);
    // Dinding: ungu lavender dalam
    this.wallMat.color.setHex(lavender(900));
    // Lantai platform utama
    this.floorMat.color.setHex(
      this.night ? 0x181026 : cssHex("--color-lavender-200", "#efd8fc"),
    );
    // Aisle/lantai: aksen neon lavender di jalur tengah
    this.aisleMat.color.setHex(lavender(400));
    // Top meja: lavender muda
    this.tableMat.color.setHex(lavender(300));
    // Frame kaki meja
    this.legMat.color.setHex(lavender(950));
    // Rak buku / shelving
    if (this._shelfMat) this._shelfMat.color.setHex(lavender(900));
    // Meja kerja scanner agen
    if (this._deskMat) this._deskMat.color.setHex(lavender(800));
    if (this._deskMetalMat) this._deskMetalMat.color.setHex(lavender(950));
    if (this._monMat) {
      this._monMat.emissive.setHex(lavender(400));
      this._monMat.emissiveIntensity = 0.55;
    }

    // Warna default buku/project idle (dipakai _buildProjectBook + STATE_COLORS.idle).
    STATE_COLORS.idle = lavender(500);
    this.idleSeatColor = STATE_COLORS.idle;
    // Cat ulang project-book idle yang sudah ada — update() berjalan sebelum build()
    // pada poll pertama, jadi warna idle baru harus diterapkan langsung di sini.
    for (const rec of this.chairs.values()) {
      if (rec.state === "idle") {
        rec.seatMat.color.setHex(STATE_COLORS.idle);
        rec.seatMat.emissive.setHex(STATE_COLORS.idle);
      }
    }
  }

  // semua mesh (lantai, rak, buku, karakter, workstation) ikut cor/menerima bayangan;
  // sprite label/bubble dilewati karena bukan mesh
  _enableShadows() {
    this.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = !(o.userData && o.userData._noShadow);
        o.receiveShadow = true;
        // VSM: render back-face untuk depth map supaya tidak acne pada box tertutup
        if (o.material && !Array.isArray(o.material))
          o.material.shadowSide = THREE.DoubleSide;
      }
    });
  }

  /** Terapkan state API ke project-book + papan Command Center */
  update(state) {
    this._updateCommandBoard(state); // Zona 3: papan real-time dari state yang sama
    const working = [];
    for (const section of state.sections) {
      for (const proj of section.projects) {
        const rec = this.chairs.get(`${section.id}:${proj.name}`);
        if (!rec) continue;
        const prev = rec.statePrev;
        rec.state = proj.state;
        const c = STATE_COLORS[proj.state] ?? STATE_COLORS.idle;
        rec.seatMat.color.setHex(c);
        rec.seatMat.emissive.setHex(c);
        rec.seatMat.emissiveIntensity = proj.state === "working" ? 0.6 : 0.12;
        if (rec.char) rec.char.visible = proj.state === "working";
        if (proj.state === "working") working.push(rec);
        // transisi → done/failed: gesture singkat humanoid (angkat tangan / kecewa)
        if (
          prev !== proj.state &&
          (proj.state === "done" || proj.state === "failed")
        ) {
          rec.gesture = {
            type: proj.state,
            start: this.clock.elapsedTime,
          };
          if (rec.char) {
            rec.char.visible = true;
            if (!this._gestures.includes(rec)) this._gestures.push(rec);
          }
        }
        rec.statePrev = proj.state;
        // bubble phase + agen yang sedang bekerja (dari event NDJSON terakhir)
        const agentName =
          proj.lastEvent && proj.lastEvent.agent ? proj.lastEvent.agent : null;
        const wantBubble =
          proj.state === "working"
            ? `${proj.name} · ${proj.phase || "bekerja"}${agentName ? ` [${agentName}]` : ""}`
            : null;
        if (wantBubble !== rec.phase) {
          rec.phase = wantBubble;
          if (rec.bubble) {
            rec.group.remove(rec.bubble);
            rec.bubble.userData._disposeTex();
            rec.bubble = null;
          }
          if (wantBubble) {
            rec.bubble = textSprite(wantBubble, {
              size: 26,
              bg: "rgba(90,64,20,0.92)",
              fg: "#ffe2ae",
            });
            rec.bubble.position.set(0, 2.35, 0);
            rec.group.add(rec.bubble);
          }
        }
      }
    }
    this._workingChairs = working;
  }

  // Fokus kamera ke pod proyek dalam ruang 3D (cinematic tactical fly-to)
  focusOn(sectionId, projectName) {
    const rec = this.chairs.get(`${sectionId}:${projectName}`);
    if (!rec) return;
    if (this.activeFloor !== 2) this.setFloor(2); // kursi ada di lantai kerja
    this._selectAgent(rec.group);
    const p = new THREE.Vector3();
    rec.group.getWorldPosition(p);
    const camPos = new THREE.Vector3(p.x + 7, p.y + 9, p.z + 11);
    this._flyTo(camPos, p, 550);
  }

  // Fokus kamera ke titik kerja seorang agen scanner (cinematic tactical fly-to)
  focusOnAgent(name) {
    const a = this.idleAgents.find((x) => x.name === name);
    if (!a) return;
    if (this.activeFloor !== 2) this.setFloor(2); // staf ada di lantai kerja
    this._selectAgent(a.group);
    const p = new THREE.Vector3();
    a.group.getWorldPosition(p);
    const camPos = new THREE.Vector3(p.x + 6, p.y + 8, p.z + 10);
    this._flyTo(camPos, p, 550);
  }

  resetView() {
    this._focusTarget = null;
    // kembalikan ke preset lantai aktif (dihitung ulang → selalu Preset lantai itu, halus)
    const p = this._computeFloorPreset(this.activeFloor) || {
      pos: this.homePos,
      target: this.homeTarget,
    };
    this.homePos.copy(p.pos);
    this.homeTarget.copy(p.target);
    this._flyTo(p.pos, p.target, 560); // kembali ke home dengan transisi halus
  }

  setTheme(night) {
    this.night = night;
    this._applyTheme();
  }

  _applyTheme() {
    if (this.night) {
      this.scene.background = new THREE.Color(0x0c0816);
      this.scene.fog = new THREE.Fog(0x0c0816, 55, 145);
      this.sun.intensity = 0.85; // cukup untuk bayangan lembut di malam
      this.ambient.intensity = 0.65;
    } else {
      this.scene.background = new THREE.Color(0xf6eafd); // lavender 100
      this.scene.fog = new THREE.Fog(0xf6eafd, 70, 180);
      this.sun.intensity = 1.4;
      this.ambient.intensity = 0.95;
    }
    this._applyInteriorPalette();
    if (this.exterior) this.exterior.setNight(this.night);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _pick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects(this.clickable, true);
    for (const h of hits) {
      const key = h.object.userData.chairKey;
      if (key && this.onChairClick) {
        const rec = this.chairs.get(key);
        if (rec) this._selectAgent(rec.group);
        this.onChairClick(key);
        return;
      }
    }
    // RPG: klik karakter/objek ber-tag → sorot terpilih + buka kartu. Lewati lantai
    // tak-tampil (ancestor visible=false). Klik kosong membatalkan penanda terpilih.
    if (this.onRpgPick) {
      const g = this._rpgHitAt(e);
      if (g) {
        this._selectAgent(g);
        this.onRpgPick(g.userData.rpgCardId);
        return;
      }
      this._selectAgent(null);
    }
  }

  // Raycast kursi / project pod (clickable)
  _chairHitAt(e) {
    if (!this.clickable || !this.clickable.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects(this.clickable, true);
    for (const h of hits) {
      let o = h.object;
      let hidden = false;
      while (o) {
        if (o.visible === false) hidden = true;
        o = o.parent;
      }
      if (!hidden && h.object.userData && h.object.userData.chairKey) {
        const rec = this.chairs.get(h.object.userData.chairKey);
        if (rec) return rec;
      }
    }
    return null;
  }

  // ── UX agen: raycast khusus target RPG + sorotan hover/terpilih ──
  _rpgHitAt(e) {
    if (!this.onRpgPick || !this.rpgTargets.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const rh = ray.intersectObjects(this.rpgTargets, true);
    for (const h of rh) {
      let o = h.object;
      let hidden = false;
      while (o) {
        if (o.visible === false) hidden = true;
        if (o.userData && o.userData.rpgCardId) break;
        o = o.parent;
      }
      if (o && o.userData.rpgCardId && !hidden) return o;
    }
    return null;
  }

  _onHoverMove(e) {
    const agent = this._rpgHitAt(e);
    if (agent) {
      if (agent !== this._hover) {
        this._hover = agent;
        this.canvas.style.cursor = "pointer";
      }
      if (this.onAgentHover)
        this.onAgentHover(agent.userData.rpgCardId, e.clientX, e.clientY);
      return;
    }

    const chair = this._chairHitAt(e);
    if (chair) {
      const g = chair.group;
      if (g !== this._hover) {
        this._hover = g;
        this.canvas.style.cursor = "pointer";
      }
      if (this.onAgentHover) {
        this.onAgentHover(
          {
            type: "project",
            name: chair.name,
            sectionId: chair.sectionId,
            state: chair.state,
          },
          e.clientX,
          e.clientY,
        );
      }
      return;
    }

    if (this._hover) {
      this._hover = null;
      this.canvas.style.cursor = "";
    }
    if (this.onAgentHover) this.onAgentHover(null, e.clientX, e.clientY);
  }

  _selectAgent(g) {
    this._selected = g || null;
    if (g) this._selPulse = 1; // mulai pulse singkat saat baru dipilih
  }

  clearAgentSelection() {
    this._selected = null;
    if (this._selRing) this._selRing.visible = false;
  }

  _updateAgentHighlight(dt) {
    const delta = dt || 0.016;
    const V = this._tmpV || (this._tmpV = new THREE.Vector3());
    const place = (ringGroup, g, mul) => {
      if (!ringGroup) return false;
      if (!g || !g.parent || !g.visible) {
        ringGroup.visible = false;
        return false;
      }
      g.getWorldPosition(V);
      ringGroup.visible = true;
      ringGroup.position.set(V.x, V.y + 0.05, V.z);
      ringGroup.scale.setScalar((g.scale && g.scale.x ? g.scale.x : 1) * mul);
      return true;
    };

    // Rotasi dinamis bracket radar taktis di sekeliling unit
    if (this._hoverRing?.userData?.ticks) {
      this._hoverRing.userData.ticks.rotation.z -= delta * 1.5;
    }
    if (this._selRing?.userData?.ticks) {
      this._selRing.userData.ticks.rotation.z += delta * 2.2;
    }
    if (this._selRing?.userData?.cyl) {
      this._selRing.userData.cyl.material.opacity =
        0.18 + Math.sin(performance.now() * 0.007) * 0.09;
    }

    // hover ring: sembunyikan bila agen/pod yang sama sedang terpilih (agar tak dobel)
    place(
      this._hoverRing,
      this._hover === this._selected ? null : this._hover,
      1,
    );
    if (this._selected) {
      if (place(this._selRing, this._selected, 1)) {
        this._selPulse = Math.max(0, this._selPulse - delta * 2);
        const p = 1 + this._selPulse * 0.45;
        this._selRing.scale.multiplyScalar(p);
      }
    } else if (this._selRing) {
      this._selRing.visible = false;
    }
  }

  // ── Agen duduk di mejanya (Ruang Kerja Agen). Aktif → mengetik; idle → napas. ──
  _updateIdleAgents(t) {
    if (this.activeFloor !== 2) return; // L2 saja — hemat saat lantai lain tampil
    const _v = this._tmpV || (this._tmpV = new THREE.Vector3());
    const cam = this.camera.position;
    for (const a of this.idleAgents) {
      a.group.getWorldPosition(_v);
      const far = _v.distanceTo(cam) > 46;
      a.group.userData.setLod?.(!far);
      if (!far) animateHumanoid(a.group, a.busy ? "work" : "idle", { t });
    }
  }

  // Alur demo lobi: truk masuk pintu roller → dok → (diam bongkar) → keluar & hilang
  // (tak pernah keluar garasi); kurir mengantar 3 kotak muatan via jalur biru ke guard;
  // proyek pintu→resepsi→guard (menunggu bahan pertama)→lift. Lalu mengecil & loop.
  _updateLobbyFlow(t, dt) {
    const fl = this._lobbyFlow;
    if (!fl) return;
    const { project, truck, courier, crates } = fl;
    const moveTo = (grp, tx, tz, speed) => {
      const dx = tx - grp.position.x;
      const dz = tz - grp.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.3) return true;
      const s = Math.min(speed * dt, dist);
      grp.position.x += (dx / dist) * s;
      grp.position.z += (dz / dist) * s;
      grp.rotation.y = Math.atan2(dx, dz);
      return false;
    };
    const walk = (grp) => {
      grp.position.y = Math.abs(Math.sin(t * 9)) * 0.08;
      animateHumanoid(grp, "walk", { t }); // ayun lengan + kaki humanoid
    };

    // ── TRUK: masuk → dok → (tunggu kurir selesai) → keluar → hilang. Tak melewati sekat. ──
    if (!truck.exited) {
      const waitingUnload = truck.seg === 2 && !courier.done;
      if (!waitingUnload) {
        const wp = truck.wps[truck.seg];
        if (moveTo(truck.group, wp[0], wp[1], 5.5)) {
          if (truck.seg === 1) truck.docked = true;
          truck.seg++;
          if (truck.seg >= truck.wps.length) {
            truck.exited = true;
            truck.group.visible = false; // hilang dari lobi
          }
        }
      }
    }
    // muatan di bak "turun" begitu truk merapat dok
    for (const b of truck.group.userData.bedCrates) b.visible = !truck.docked;

    // ── KURIR: aktif setelah truk merapat; antar bolak-balik dok↔guard (3 trip) ──
    if (truck.docked && !courier.done) {
      const wp = courier.wps[courier.seg];
      if (moveTo(courier.group, wp[0], wp[1], 4.2)) {
        if (courier.seg === courier.guardIdx) courier.delivered++;
        if (courier.seg >= courier.wps.length - 1) {
          if (courier.delivered >= crates.length) courier.done = true;
          else courier.seg = 1; // trip berikutnya dari dok
        } else courier.seg++;
      }
      walk(courier.group);
    }
    // letakkan tiap kotak: terangkat di kurir / sudah tiba di guard / menunggu di dok
    const onOutLeg = !courier.done && courier.seg <= courier.guardIdx;
    const carried = onOutLeg ? courier.delivered : -1;
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      c.visible = truck.docked;
      if (!truck.docked) continue;
      if (i < courier.delivered) {
        c.position.set(23.5, 0.65, -4 + i * 1.6); // tumpuk di sisi guard (jauh dari lift)
        c.rotation.y = 0;
      } else if (i === carried) {
        c.position.set(courier.group.position.x, 1.7, courier.group.position.z);
      } else {
        c.position.set(-23 - i * 1.4, 0.65, -15); // menunggu di dok
        c.rotation.y = 0;
      }
    }

    // ── PROYEK: pintu → resepsi (jeda) → guard (nunggu bahan pertama) → lift ──
    if (!project.done) {
      const gated = project.seg === 3 && courier.delivered < 1;
      if (!gated && t >= project.pauseUntil) {
        const wp = project.wps[project.seg];
        if (moveTo(project.group, wp[0], wp[1], 3.4)) {
          if (project.seg === 1) project.pauseUntil = t + 2.5;
          if (project.seg === 2) project.arrivedGuard = true;
          project.seg++;
          if (project.seg >= project.wps.length) project.done = true;
        }
        walk(project.group);
      } else {
        project.group.position.y *= 0.8;
      }
    } else {
      project.group.scale.multiplyScalar(0.9); // "naik lift" → mengecil
    }

    // ── reset loop saat siklus selesai (proyek habis mengecil + truk keluar + kurir beres) ──
    if (
      project.done &&
      truck.exited &&
      courier.done &&
      project.group.scale.x < 0.05
    ) {
      project.seg = 1;
      project.arrivedGuard = false;
      project.pauseUntil = 0;
      project.done = false;
      project.group.scale.setScalar(1);
      project.group.position.set(project.wps[0][0], 0, project.wps[0][1]);
      truck.seg = 1;
      truck.docked = false;
      truck.exited = false;
      truck.group.visible = true;
      truck.group.position.set(truck.wps[0][0], 0, truck.wps[0][1]);
      courier.seg = 1;
      courier.delivered = 0;
      courier.done = false;
      courier.group.position.set(courier.wps[0][0], 0, courier.wps[0][1]);
      for (const c of crates) c.visible = false;
    }
  }

  _animate() {
    requestAnimationFrame(this._animate);
    const dt = this.clock.getDelta();
    const t = this.clock.getElapsedTime();
    this._updateAgentHighlight(dt); // UX: ring hover + penanda terpilih mengikuti agen
    if (this._turnstileArms) this._turnstileArms.rotation.y = t * 0.9; // gerbang guard berputar
    if (this._lobbyFlow && this.activeFloor === 1) this._updateLobbyFlow(t, dt); // alur demo proyek & truk (hemat: hanya saat L1 tampil)
    // kehidupan staf idle (berjalan & ngobrol) — atmosfer, tanpa data
    this._updateIdleAgents(t, dt);
    // pulse kursi working + agen humanoid mengetik (subset — tak menyapu semua kursi)
    for (const rec of this._workingChairs) {
      rec.seatMat.emissiveIntensity = 0.35 + Math.sin(t * 4) * 0.3;
      if (rec.char && this.activeFloor === 2)
        animateHumanoid(rec.char, "work", { t });
    }
    // gesture done/failed pada kursi proyek (selebrasi angkat tangan / kecewa singkat)
    for (let i = this._gestures.length - 1; i >= 0; i--) {
      const rec = this._gestures[i];
      if (!rec.gesture || t - rec.gesture.start > 1.6) {
        rec.gesture = null;
        if (rec.char && rec.state !== "working") rec.char.visible = false;
        this._gestures.splice(i, 1);
        continue;
      }
      if (rec.char && this.activeFloor === 2)
        animateHumanoid(rec.char, "idle", { t, gesture: rec.gesture });
    }
    // penunggu sofa lobi: napas halus saat duduk (hanya saat L1 tampil)
    if (this.activeFloor === 1 && this._sitters) {
      for (const s of this._sitters) animateHumanoid(s, "idle", { t });
    }
    // pembaca di aula baca L3: napas halus saat duduk (hanya saat L3 tampil)
    if (this.activeFloor === 3 && this._readers) {
      for (const r of this._readers) animateHumanoid(r, "idle", { t });
    }
    // Distiller: berjalan bolak-balik antar rak + sedikit bergoyang
    if (this.librarian && this.librarian.visible) {
      this.librarian.position.x = 1.6 + Math.sin(t * 0.7) * 2.8;
      this.librarian.position.z = Math.cos(t * 0.35) * 4.5;
      this.librarian.rotation.y =
        Math.sin(t * 0.7) > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.librarian.position.y = Math.abs(Math.sin(t * 3)) * 0.06;
      this._libBubble.position.y = 2.9 + Math.sin(t * 2) * 0.05;
      animateHumanoid(this.librarian, "walk", { t }); // humanoid melangkah antar rak
    }
    // Machinist: ayunan palu + bara perapian + percikan
    if (this.blacksmith && this.blacksmith.visible) {
      this.hammerArm.rotation.x = -0.4 - Math.abs(Math.sin(t * 5)) * 1.5;
      this.hearthMat.emissiveIntensity = 0.7 + Math.sin(t * 9) * 0.25;
      for (let i = 0; i < this.sparks.length; i++) {
        const s = this.sparks[i];
        const frac = (t * 1.6 + i * 0.37) % 1;
        s.position.set(
          1.6 + Math.sin(i * 12.9 + t * 3) * 0.7,
          1.4 + frac * 1.6,
          Math.cos(i * 78.2 + t * 3) * 0.7,
        );
        s.material.opacity = 0.95 * (1 - frac);
      }
      animateHumanoid(this.blacksmith, "idle", { t }); // napas halus (palu di grup sendiri)
    }
    // surat RAG terbang sepanjang kurva bezier, lalu memudar
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      const p = (t - f.t0) / f.dur;
      if (p >= 1) {
        this.scene.remove(f.mesh);
        f.mesh.geometry.dispose();
        f.mesh.material.dispose();
        this.flights.splice(i, 1);
        continue;
      }
      f.curve.getPointAt(p, f.mesh.position);
      f.mesh.rotation.y = t * 2.2 + i;
      f.mesh.rotation.z = Math.sin(t * 5 + i) * 0.4;
      if (p > 0.75) f.mesh.material.opacity = Math.max(0, (1 - p) * 4);
    }
    // lerp fokus kamera (target saja) — di luar tween kamera eksplisit
    if (this._focusTarget && !this._camTween) {
      this.controls.target.lerp(this._focusTarget, 0.08);
      if (this.controls.target.distanceTo(this._focusTarget) < 0.05)
        this._focusTarget = null;
    }
    // tween kamera (fly to) untuk pindah lantai / reset — easing lembut
    if (this._camTween) {
      const tw = this._camTween;
      let k = (performance.now() - tw.start) / tw.dur;
      if (k >= 1) {
        k = 1;
        this._camTween = null;
      }
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
    }
    this._updateWalls(); // cutaway: pudarkan dinding yang menghadap kamera
    this._updateLabels(); // clamp ukuran label 3D (min/max) + LOD jarak
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
