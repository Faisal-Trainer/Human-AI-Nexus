/**
 * 🧬 HarnessManifest — identitas harness yang sedang berlaku (versioning).
 *
 * Tanpa ini hasil Probe tidak bisa diatribusi: telemetry mencatat "guard X
 * menyala", tapi tidak mencatat HARNESS MANA (susunan manifest + saklar env)
 * yang sedang aktif saat itu. Harness² menyebutnya *adopted harness* — tiap
 * refinement harus punya alamat yang bisa dibandingkan.
 *
 * digest() = sha256 kanonik atas
 *   [ entri guard-manifest.json (id, kind, pipeline, enabled efektif),
 *     pasangan NEXUS_GUARD_* yang ter-set di env,
 *     versi paket ]
 * Kanonik = urut kunci, jadi reorder file manifest tidak mengubah digest
 * (yang berubah hanya kalau surface perilaku benar-benar beda).
 *
 * snapshot() menyimpan satu file `harness-<digest8>.json` per digest —
 * IDEMPOTEN: digest yang sama tidak menulis ulang (cek existence dulu), karena
 * loop akan memanggil ini tiap run dan file duplikat hanya jadi sampah disk.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const MANIFEST_REL = path.join(
  "agent",
  "core",
  "guards",
  "guard-manifest.json",
);
const TELEMETRY_REL = path.join("logs", "guard-telemetry");

const ENV_PREFIX = "NEXUS_GUARD_";

/** Saklar env guard yang ter-set (bukan default manifest) sebagai peta urut. */
function envOverrides(env = process.env) {
  const out = {};
  for (const k of Object.keys(env).sort()) {
    if (!k.startsWith(ENV_PREFIX)) continue;
    const v = env[k];
    if (v === undefined || v === "") continue;
    out[k] = String(v);
  }
  return out;
}

/** enabled efektif satu entri: env override menang, lalu manifest, lalu true. */
function effectiveEnabled(entry, overrides) {
  const key =
    ENV_PREFIX +
    String(entry.id || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "_");
  const v = overrides[key];
  if (v === "0") return false;
  if (v === "1") return true;
  return entry.enabled !== false;
}

function readVersion(rootPath = REPO_ROOT) {
  try {
    return (
      JSON.parse(fs.readFileSync(path.join(rootPath, "package.json"), "utf8"))
        .version || "unknown"
    );
  } catch {
    return "unknown";
  }
}

/**
 * Bangun keadaan harness + digest-nya.
 * @param {{rootPath?:string,env?:object}} [opts]
 * @returns {{digest:string,digest8:string,version:string,guards:object,overrides:object,source:string}}
 */
function state(opts = {}) {
  const rootPath = opts.rootPath || REPO_ROOT;
  const env = opts.env || process.env;
  const overrides = envOverrides(env);
  let guards = [];
  let source = "empty";
  try {
    const doc = JSON.parse(
      fs.readFileSync(path.join(rootPath, MANIFEST_REL), "utf8"),
    );
    if (Array.isArray(doc && doc.guards)) guards = doc.guards;
    source = "manifest";
  } catch {
    /* manifest tak terbaca -> digest keadaan kosong (bukan error) */
  }
  const canon = guards
    .filter((g) => g && typeof g.id === "string")
    .map((g) => ({
      id: g.id,
      kind: String(g.kind || "guard"),
      pipeline: String(g.pipeline || ""),
      enabled: effectiveEnabled(g, overrides),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const payload = JSON.stringify({
    version: readVersion(rootPath),
    overrides,
    guards: canon,
  });
  const digest = crypto.createHash("sha256").update(payload).digest("hex");
  return {
    digest,
    digest8: digest.slice(0, 8),
    version: readVersion(rootPath),
    guards: canon,
    overrides,
    source,
  };
}

/** Shortcut digest untuk pemanggil yang tidak butuh rincian. */
function digest(opts = {}) {
  return state(opts).digest;
}

function digest8(opts = {}) {
  return state(opts).digest8;
}

/**
 * Simpan snapshot keadaan harness bila belum ada. Best-effort + idempoten.
 * @returns {{path:string,written:boolean,state:object}}
 */
function snapshot(opts = {}) {
  const rootPath = opts.rootPath || REPO_ROOT;
  const dir = opts.telemetryDir || path.join(rootPath, TELEMETRY_REL);
  const st = state({ rootPath, env: opts.env });
  const file = path.join(dir, `harness-${st.digest8}.json`);
  let written = false;
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            digest: st.digest,
            version: st.version,
            capturedAt: new Date().toISOString(),
            overrides: st.overrides,
            enabledCount: st.guards.filter((g) => g.enabled).length,
            guardCount: st.guards.length,
            guards: st.guards,
          },
          null,
          2,
        ),
      );
      written = true;
    }
  } catch {
    /* snapshot adalah telemetri tambahan — jangan pernah memutus pipeline */
  }
  return { path: file, written, state: st };
}

/** Bandingkan dua snapshot harness: guard apa yang beda enabled/kehilangannya. */
function diff(a, b) {
  const map = (l) => new Map(l.guards.map((g) => [g.id, g]));
  const A = map(a);
  const B = map(b);
  const added = [...B.keys()].filter((k) => !A.has(k));
  const removed = [...A.keys()].filter((k) => !B.has(k));
  const toggled = [...A.keys()].filter(
    (k) => B.has(k) && A.get(k).enabled !== B.get(k).enabled,
  );
  return { added, removed, toggled, same: a.digest === b.digest };
}

module.exports = { state, digest, digest8, snapshot, diff, envOverrides };
module.exports.MANIFEST_REL = MANIFEST_REL;
module.exports.TELEMETRY_REL = TELEMETRY_REL;
module.exports.ENV_PREFIX = ENV_PREFIX;
