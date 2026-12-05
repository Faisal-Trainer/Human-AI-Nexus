/**
 * 🛡️ Blueprint guards — deterministik, tanpa LLM (plan_BLUEPRINT_QUALITY_FIX P0).
 *
 * Masalah yang ditutup (terukur, 24/10/2026): 7 blueprint menyimpan route
 * `/<<domain-plural>>` — token SLOT dari CONTOH struktur prompt yang disalin
 * mentah oleh model kecil. Guardrail lama (NexusEngine.blueprintApp) hanya
 * MENYARING array tertentu (models/livewire/migrations/seeders/factories/schema/
 * relationships/api_endpoints) dan **tidak menyentuh `routes`**, sehingga bocor
 * itu lolos lalu ter-cache permanen.
 *
 * Pendekatan di sini: **substitusi deterministik**, bukan penghapusan buta —
 * route hasil substitusi tetap berguna (`/<<domain-plural>>` → `/tokens`).
 * Token yang tak bisa dipetakan dibiarkan apa adanya; sisanya ditangkap
 * `_validateBlueprintShape()` yang menolak penulisan cache.
 *
 * ctx: { blueprint, names? } — host opsional: { names, log }
 */

const { normalizeResourceKey } = require("./utils");
const {
  VALID_SCOPES,
  normalizeAccessControl,
} = require("../blueprintHints");

// Token SLOT: <<domain>>, <<domain-plural>>, << PrimaryModel >>, dst.
const SLOT_RE = /<<\s*([A-Za-z0-9][A-Za-z0-9_-]*?)\s*>>/g;

// ── naming helpers (dipakai bila caller tidak mengirim `names`) ─────────────
function snakeSingular(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}
function snakePlural(name) {
  const s = snakeSingular(name);
  if (s.endsWith("y") && !/[aeiou]y$/.test(s)) return s.slice(0, -1) + "ies";
  if (/(s|x|z|ch|sh)$/.test(s)) return s + "es";
  return s + "s";
}
function kebab(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

/**
 * Nama kanonik yang dipakai untuk mengisi SLOT: model domain utama (bukan User).
 * @returns {{primary: string|null, table: string|null, kebabModel: string|null}}
 */
function deriveBlueprintNames(blueprint) {
  const models =
    blueprint && Array.isArray(blueprint.models) ? blueprint.models : [];
  const primary =
    models.find(
      (m) =>
        typeof m === "string" && m.toLowerCase() !== "user" && !/<<|>>/.test(m),
    ) || null;
  if (!primary) return { primary: null, table: null, kebabModel: null };
  return { primary, table: snakePlural(primary), kebabModel: kebab(primary) };
}

/**
 * Petakan satu token SLOT ke nilai nyata. Mengembalikan null bila tidak bisa
 * dipetakan (biar residual ketahuan oleh shape gate, bukan ditebak asal).
 */
function resolveSlotToken(token, names) {
  const t = token.toLowerCase();
  if (!names || !names.primary) return null;
  // "plural" dan "primary_models" -> nama tabel (create_<table>_table, /<table>)
  if (/plural/.test(t) || /_models$/.test(t) || t === "primary_models")
    return names.table;
  // penamaan kelas Pascal (<<PrimaryModel>>, <<ModelName>>, <<DomainModel>>)
  if (/model|entity|class/.test(t) || /^[A-Z]/.test(token))
    return names.primary;
  // sisanya: bentuk domain kebab (<<domain>>, <<feature>>)
  return names.kebabModel;
}

/** Substitusi semua SLOT dalam satu string; token tak-terkelola dibiarkan. */
function substituteSlotsInString(str, names) {
  if (typeof str !== "string" || !str.includes("<<")) return str;
  return str.replace(SLOT_RE, (whole, token) => {
    const val = resolveSlotToken(token, names);
    return val ? String(val) : whole;
  });
}

/** Semua path (dot-notation) yang masih memuat token <<...>>. */
function findPlaceholderLeaks(node, prefix = "", acc = []) {
  if (typeof node === "string") {
    if (/<<|>>/.test(node)) acc.push(prefix || "blueprint");
    return acc;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => findPlaceholderLeaks(v, `${prefix}[${i}]`, acc));
    return acc;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("_")) continue; // field internal (_readmeHash, _typeSafeIssues)
      const childPath = prefix ? `${prefix}.${k}` : k;
      // Kunci object juga bisa berupa token (mis. schema["<<PrimaryModel>>"])
      // — tanpa pemeriksaan ini bocor semacam itu tidak pernah terdeteksi.
      if (/<<|>>/.test(k)) acc.push(`${childPath} (key)`);
      findPlaceholderLeaks(v, childPath, acc);
    }
  }
  return acc;
}

/**
 * Jalan recursif mengganti token SLOT di seluruh nilai string blueprint.
 * Menghitung jumlah nilai yang berubah. Mutasi in-place (blueprint milik engine).
 */
function substituteBlueprintSlots(node, names, state = { changed: 0 }) {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (typeof node[i] === "string") {
        const next = substituteSlotsInString(node[i], names);
        if (next !== node[i]) {
          node[i] = next;
          state.changed++;
        }
      } else if (node[i] && typeof node[i] === "object") {
        substituteBlueprintSlots(node[i], names, state);
      }
    }
    return state;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("_")) continue;
      if (typeof v === "string") {
        const next = substituteSlotsInString(v, names);
        if (next !== v) {
          node[k] = next;
          state.changed++;
        }
      } else if (v && typeof v === "object") {
        // key object schema juga bisa kena (mis. schema["<<PrimaryModel>>"])
        const nextKey = substituteSlotsInString(k, names);
        if (nextKey !== k) {
          delete node[k];
          node[nextKey] = v;
          state.changed++;
        }
        substituteBlueprintSlots(node[nextKey], names, state);
      }
    }
  }
  return state;
}

/**
 * Guard utama: substitusi SLOT lalu laporkan residual.
 * Idempoten — blueprint bersih menghasilkan changed=false & no-op.
 */
const blueprintPlaceholderGuard = {
  id: "blueprint-placeholder",
  fields: ["blueprint"],
  run(ctx = {}, host = {}) {
    const blueprint = ctx.blueprint !== undefined ? ctx.blueprint : ctx;
    if (!blueprint || typeof blueprint !== "object")
      return { ctx, changed: false, notes: [] };

    const before = findPlaceholderLeaks(blueprint);
    if (before.length === 0) return { ctx, changed: false, notes: [] };

    const names = host.names || ctx.names || deriveBlueprintNames(blueprint);
    const { changed } = substituteBlueprintSlots(blueprint, names);

    const residual = findPlaceholderLeaks(blueprint);
    const notes = [
      `substitusi ${changed} nilai`,
      ...(residual.length
        ? [`residual ${residual.length}: ${residual.slice(0, 6).join(", ")}`]
        : []),
    ];
    if (host.log && changed)
      host.log(`   🛡️ blueprint-placeholder: ${notes.join(" · ")}`);
    return {
      ctx: { ...ctx, blueprint, leaked: residual.length, substituted: changed },
      changed: changed > 0,
      notes,
    };
  },
};

/**
 * KELAS B — Guard metadata blueprint: sanitasi `description` yang kosong ATAU
 * memuat teks instruksi prompt (mis. "Analyze the following project README...")
 * yang tersalin mentah ke metadata. Diganti deskripsi kanonik dari nama project.
 * Deterministik, idempoten (deskripsi sehat dibiarkan), tidak menyentuh cache
 * key (readmeHash) — hanya field metadata non-fungsional.
 */
const INSTRUCTION_LEAK_RE =
  /(analyze the following|paying attention to|as an ai|you are an? (ai|assistant|expert|model|helpful)|following project readme|\byour task is\b)/i;

/** Deskripsi kanonik netral dari nama project (tanpa mengarang detail). */
function canonicalProjectDescription(projectName) {
  const words = String(projectName || "the project")
    .replace(/[-_]+/g, " ")
    .replace(/\b(app|system|platform|ui|web)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return `A Laravel TALL Stack application for ${words || "the project"}.`;
}

const blueprintMetadataGuard = {
  id: "blueprint-metadata",
  fields: ["description"],
  run(ctx = {}, host = {}) {
    const blueprint = ctx.blueprint !== undefined ? ctx.blueprint : ctx;
    if (!blueprint || typeof blueprint !== "object")
      return { ctx, changed: false, notes: [] };
    const projectName =
      ctx.projectName || host.projectName || blueprint.project_name || "";
    const raw =
      typeof blueprint.description === "string" ? blueprint.description : "";
    const desc = raw.trim();
    const notes = [];
    if (!desc) {
      blueprint.description = canonicalProjectDescription(projectName);
      notes.push("description kosong → diisi kanonik");
    } else if (INSTRUCTION_LEAK_RE.test(desc)) {
      blueprint.description = canonicalProjectDescription(projectName);
      notes.push("description memuat teks instruksi → diganti kanonik");
    }
    if (host.log && notes.length)
      host.log(`   🛡️ blueprint-metadata: ${notes.join(" · ")}`);
    return {
      ctx: { ...ctx, blueprint, metadataFixed: notes.length },
      changed: notes.length > 0,
      notes,
    };
  },
};

/**
 * Validasi kontrak `access_control` (RoleClass, D1, D2) secara deterministik.
 * Dipakai bersama oleh `_validateBlueprintShape` (NexusEngine) dan `blueprint-scanner.js`.
 */
function validateAccessControl(blueprint) {
  const bp = blueprint && typeof blueprint === "object" ? blueprint : {};
  const issues = [];
  const legacyReasons = [];

  const hasLegacySecPol =
    !bp.access_control &&
    bp.security_policies &&
    typeof bp.security_policies === "object";
  const hasLegacyResources =
    !bp.access_control && Array.isArray(bp.resources) && bp.resources.length > 0;

  if (hasLegacySecPol) {
    legacyReasons.push(
      "blueprint memakai format lama `security_policies` tanpa `access_control`",
    );
  }
  if (hasLegacyResources) {
    legacyReasons.push(
      "blueprint memakai format lama `resources[]` tanpa `access_control`",
    );
  }

  const ac = bp.access_control;
  if (!ac || typeof ac !== "object" || Array.isArray(ac)) {
    return {
      ok: issues.length === 0,
      isLegacy: legacyReasons.length > 0,
      legacyReasons,
      issues,
    };
  }

  if (typeof ac.has_admin_panel !== "boolean") {
    issues.push("access_control.has_admin_panel harus boolean");
  }
  if (ac.has_admin_panel === true) {
    if (
      typeof ac.admin_prefix !== "string" ||
      !ac.admin_prefix.trim().startsWith("/")
    ) {
      issues.push(
        "access_control.admin_prefix wajib diawali '/' saat has_admin_panel: true",
      );
    }
  }

  const roles = ac.roles;
  if (!roles || typeof roles !== "object" || Array.isArray(roles)) {
    issues.push("access_control.roles harus berupa objek");
    return {
      ok: issues.length === 0,
      isLegacy: legacyReasons.length > 0,
      legacyReasons,
      issues,
    };
  }

  const models = Array.isArray(bp.models) ? bp.models : [];
  const validResources = new Set(
    models
      .filter((m) => typeof m === "string" && !/<<|>>/.test(m))
      .map((m) => normalizeResourceKey(m, models))
      .filter(Boolean),
  );

  let adminPanelRoleCount = 0;
  const roleEntries = Object.entries(roles);
  if (roleEntries.length === 0) {
    issues.push("access_control.roles tidak boleh kosong");
  }

  for (const [key, def] of roleEntries) {
    if (!def || typeof def !== "object" || Array.isArray(def)) {
      issues.push(`role '${key}' bukan objek yang valid`);
      continue;
    }
    if (Array.isArray(def.resources) && !def.permissions) {
      legacyReasons.push(`role '${key}' memakai format lama resources[]`);
    }
    if (typeof def.role !== "string" || !def.role.trim()) {
      issues.push(`role '${key}' kehilangan properti 'role'`);
    } else if (def.role.trim().toLowerCase() !== key.trim().toLowerCase()) {
      issues.push(`role '${key}' ambigu (role='${def.role}')`);
    }
    if (!def.access || typeof def.access.admin_panel !== "boolean") {
      issues.push(`role '${key}' wajib memiliki access.admin_panel boolean`);
    } else if (def.access.admin_panel === true) {
      adminPanelRoleCount++;
    }

    if (
      !def.permissions ||
      typeof def.permissions !== "object" ||
      Array.isArray(def.permissions)
    ) {
      issues.push(`role '${key}' wajib memiliki objek permissions`);
    }
    if (
      !def.scope ||
      typeof def.scope !== "object" ||
      Array.isArray(def.scope)
    ) {
      issues.push(`role '${key}' wajib memiliki objek scope`);
    }

    const permKeys = new Set();
    if (def.permissions && typeof def.permissions === "object") {
      for (const [rk, acts] of Object.entries(def.permissions)) {
        const nk = normalizeResourceKey(rk, models);
        permKeys.add(nk);
        if (rk !== nk) {
          issues.push(
            `role '${key}' permissions key '${rk}' harus snake_case jamak ('${nk}')`,
          );
        }
        if (nk !== "*" && validResources.size > 0 && !validResources.has(nk)) {
          issues.push(
            `role '${key}' permissions merujuk resource tak dikenal '${rk}'`,
          );
        }
        if (!Array.isArray(acts) || acts.length === 0) {
          issues.push(`role '${key}' permissions['${rk}'] harus array aksi non-kosong`);
        }
      }
    }

    if (def.scope && typeof def.scope === "object") {
      for (const [rk, sc] of Object.entries(def.scope)) {
        const nk = normalizeResourceKey(rk, models);
        if (rk !== nk) {
          issues.push(
            `role '${key}' scope key '${rk}' harus snake_case jamak ('${nk}')`,
          );
        }
        if (nk !== "*" && validResources.size > 0 && !validResources.has(nk)) {
          issues.push(
            `role '${key}' scope merujuk resource tak dikenal '${rk}'`,
          );
        }
        if (!VALID_SCOPES.has(String(sc || "").toLowerCase())) {
          issues.push(
            `role '${key}' scope['${rk}']='${sc}' tidak valid (hanya all|own|assigned)`,
          );
        }
        if (
          permKeys.size > 0 &&
          !permKeys.has(nk) &&
          !permKeys.has("*")
        ) {
          issues.push(
            `role '${key}' scope['${rk}'] yatim (tidak punya entri permissions yang cocok)`,
          );
        }
      }
    }
  }

  if (ac.has_admin_panel === true && adminPanelRoleCount === 0) {
    issues.push(
      "has_admin_panel: true wajib memiliki minimal 1 role dengan access.admin_panel === true",
    );
  }

  return {
    ok: issues.length === 0,
    isLegacy: legacyReasons.length > 0,
    legacyReasons,
    issues,
  };
}

/**
 * Guard Phase 1 — normalisasi & sanitasi blok `access_control` (D1 + D2).
 * Idempoten: blueprint dengan `access_control` valid & ternormalisasi -> changed: false.
 */
const blueprintAccessControlGuard = {
  id: "blueprint-access-control",
  fields: ["blueprint"],
  run(ctx = {}, host = {}) {
    const blueprint = ctx.blueprint !== undefined ? ctx.blueprint : ctx;
    if (!blueprint || typeof blueprint !== "object") {
      return { ctx, changed: false, notes: [] };
    }
    const projectName =
      ctx.projectName || host.projectName || blueprint.project_name || "";
    const readmeContent = ctx.readmeContent || host.readmeContent || "";
    const hadAc =
      blueprint.access_control && typeof blueprint.access_control === "object";
    const beforeStr = hadAc ? JSON.stringify(blueprint.access_control) : null;

    const { accessControl, isLegacy, legacyFormat, notes } =
      normalizeAccessControl(blueprint, projectName, readmeContent);

    // Pastikan jika has_admin_panel: true minimal ada 1 role admin_panel: true
    if (accessControl.has_admin_panel === true && accessControl.roles) {
      const hasAdminRole = Object.values(accessControl.roles).some(
        (r) => r && r.access && r.access.admin_panel === true,
      );
      if (!hasAdminRole) {
        accessControl.roles.admin = {
          role: "admin",
          access: { admin_panel: true },
          permissions: { "*": ["view", "create", "update", "delete"] },
          scope: { "*": "all" },
        };
        notes.push("menambahkan role 'admin' (access.admin_panel: true)");
      }
    }

    // Pastikan nilai scope valid (all|own|assigned) dan hapus key resource tak dikenal jika masih tersisa
    for (const [rKey, rDef] of Object.entries(accessControl.roles || {})) {
      if (!rDef || !rDef.scope) continue;
      for (const [sk, sv] of Object.entries(rDef.scope)) {
        if (!VALID_SCOPES.has(String(sv || "").toLowerCase())) {
          rDef.scope[sk] = rDef.access?.admin_panel ? "all" : "own";
          notes.push(`role '${rKey}' scope['${sk}'] dinormalisasi ke '${rDef.scope[sk]}'`);
        }
      }
    }

    const afterStr = JSON.stringify(accessControl);
    if (hadAc && beforeStr === afterStr) {
      return { ctx, changed: false, notes: [] };
    }

    blueprint.access_control = accessControl;
    const outNotes = [
      ...notes,
      ...(isLegacy && legacyFormat ? [`legacy:${legacyFormat}`] : []),
    ];
    if (host.log && outNotes.length) {
      host.log(`   🛡️ blueprint-access-control: ${outNotes.join(" · ")}`);
    }
    return {
      ctx: { ...ctx, blueprint, accessControlFixed: true },
      changed: true,
      notes: outNotes,
    };
  },
};

module.exports = {
  blueprintPlaceholderGuard,
  blueprintMetadataGuard,
  blueprintAccessControlGuard,
  validateAccessControl,
  canonicalProjectDescription,
  INSTRUCTION_LEAK_RE,
  findPlaceholderLeaks,
  substituteBlueprintSlots,
  substituteSlotsInString,
  deriveBlueprintNames,
  resolveSlotToken,
  snakePlural,
  kebab,
};
