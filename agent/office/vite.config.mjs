// agent/office/vite.config.mjs
// Build frontend Nexus Office: ui/ -> dist/ (diserve OfficeServer dari agent/office/dist).
// Jalankan dari root repo:  vite build --config agent/office/vite.config.mjs
// (Config sengaja tidak meng-import "vite" agar jalan dengan vite GLOBAL.)
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import dotenv from "dotenv";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

// Token office dibaca HANYA di sisi Node (untuk `vite dev`), dari .env di root repo.
// PENTING: nama variabel TANPA prefiks "VITE_". Vite meng-inline setiap var berprefiks
// VITE_ sebagai literal ke bundle klien (dist/assets/*.js) yang didownload browser —
// kalau pakai VITE_, token justru BOCOR ke publik. Non-VITE_ => tak pernah dikirim ke
// browser; ia disuntikkan ke header oleh proxy di bawah ini.
dotenv.config({ path: join(repoRoot, ".env") });
const officeToken = process.env.NEXUS_OFFICE_TOKEN || "";

export default {
  root: `${here}/ui`,
  base: "/",
  build: {
    outDir: `${here}/dist`,
    emptyOutDir: true,
    target: "es2022",
  },
  server: {
    // dev: vite di :5173, API di-proxy ke OfficeServer (:3001)
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
        // Suntik X-Office-Token di sisi proxy (Node), bukan di browser → token tak
        // pernah masuk bundle. Hanya aktif `vite dev`; `vite build` mengabaikan blok
        // server ini, jadi jalur produksi (OfficeServer serve dist) tetap manual-paste.
        configure(proxy) {
          if (!officeToken) return; // tidak ada .env token → biarkan alur tempel manual
          proxy.on("proxyReq", (proxyReq) => {
            proxyReq.setHeader("x-office-token", officeToken);
          });
        },
      },
    },
  },
};
