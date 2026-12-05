/**
 * 💡 Blueprint domain hints — deterministik, tanpa LLM (plan_BLUEPRINT_QUALITY_FIX P2).
 *
 * Akar masalah "blueprint tipis" yang terukur (24/10/2026): 55 dari 100
 * blueprint cache hanya punya `User` + 1 model domain, dan 82 di antaranya
 * memakai livewire berpola `<domain>-manager` / `<domain>-dashboard`. Model
 * lokal menyalin CETAKAN prompt karena README seed tidak menyebut entitas apa
 * pun yang harus ada. Perbaikan sumbernya: memberi **usulan entitas konkret**
 * yang diturunkan dari nama project + tag, dipakai oleh prompt `blueprintApp`
 * DAN oleh seed README (`agent/main.js`, `tests/TDD/SandboxProjectSetup.js`)
 * supaya hanya ada SATU rumus.
 *
 * Usulan bersifat boleh-ditolak: teks selalu menyebut "boleh diganti" supaya
 * model tidak terpaku pada nama di sini (yang penting strukturnya lengkap).
 */
"use strict";

const { normalizeResourceKey, toSnakePlural } = require("./guards/utils");

const VALID_SCOPES = new Set(["all", "own", "assigned"]);
const ALL_CRUD_ACTIONS = ["view", "create", "update", "delete"];
const OWN_CRUD_ACTIONS = ["view", "create", "update"];

const ADMIN_DOMAIN_RE =
  /(e[-_ ]?commerce|toko[-_ ]?online|online[-_ ]?shop|shop|store|marketplace|cms|content[-_ ]?management|blog[-_ ]?(platform|cms)|booking|reservation|appointment|saas|multi[-_ ]?tenant|admin|crm|erp|pos|inventory|warehouse|lms|course|hospital|clinic|hotel|hris|payroll|ticketing|helpdesk|invoice|billing|subscription|order[-_ ]?manage|catalog|vendor|dashboard[-_ ]?analytics|management)/i;
const NON_ADMIN_DOMAIN_RE =
  /(static[-_ ]?landing|landing[-_ ]?page|portfolio|resume|\bcv\b|calculator|converter|timer|stopwatch|countdown|weather[-_ ]?widget|pure[-_ ]?api|api[-_ ]?only|microservice|webhook[-_ ]?relay|cli[-_ ]?tool|qr[-_ ]?generator|password[-_ ]?generator|pomodoro|color[-_ ]?picker|url[-_ ]?short|short[-_ ]?link|\btodo\b|habit[-_ ]?tracker|note[-_ ]?taking)/i;
const CUSTOMER_DOMAIN_RE =
  /(e[-_ ]?commerce|shop|store|marketplace|booking|reservation|appointment|hotel|ticket|subscription|order)/i;

// Ambang minimum yang juga dibaca oleh harness skor (richness/schema).
const MIN_DOMAIN_MODELS = 3;
const MIN_COLUMNS_PER_MODEL = 4;
const MIN_LIVEWIRE_COMPONENTS = 3;
// 📐 P4: ambang SKOR yang membuat blueprint layak masuk cache. Diukur pada 100
// cache pasca-P2b: rata-rata 90,7 dan skor terendah 82 — jadi 65 adalah lantai
// yang LONGGAR (tidak menolak hasil yang sah) tapi tetap menahan blueprint rusak.
const MIN_BLUEPRINT_SCORE = 65;

/**
 * Kamus kata-kunci → kandidat model domain. `cols` hanyalah contoh bentuk:
 * kolom fungsional spesifik-domain (bukan title/description/user_id).
 * Urutan entri = urutan prioritas saat lebih dari satu cocok.
 */
const KEYWORD_ENTITIES = [
  {
    re: /2fa|two[-_ ]?factor|totp|\botp\b|mfa\b/,
    group: "auth-2fa",
    models: [
      {
        name: "LoginAttempt",
        cols: ["ip_address", "user_agent", "successful:boolean", "occurred_at"],
      },
      {
        name: "RecoveryCode",
        cols: ["code_hash:text", "used_at:datetime", "user_id:foreignId"],
      },
      {
        name: "DeviceTrust",
        cols: ["device_fingerprint", "trusted_until:datetime"],
      },
    ],
  },
  {
    re: /\bsession|device|activity[-_ ]?track/,
    group: "session-device",
    models: [
      {
        name: "SessionRecord",
        cols: [
          "token_id",
          "ip_address",
          "last_active_at:datetime",
          "revoked_at",
        ],
      },
      {
        name: "Device",
        cols: ["name", "platform", "fingerprint:string:unique", "last_seen_at"],
      },
      { name: "ActivityEvent", cols: ["action", "payload:json"] },
    ],
  },
  {
    re: /\boauth|social[-_ ]?(login|auth)|magic[-_ ]?link|password[-_ ]?(reset|flow|manage)|email[-_ ]?verif|credential|\bvault\b|\bsecret\b/,
    group: "auth-flow",
    models: [
      {
        name: "OAuthProvider",
        cols: ["provider:string:unique", "client_id", "redirect_uri:text"],
      },
      {
        name: "AccessToken",
        cols: ["token_hash:text", "expires_at:datetime", "revoked:boolean"],
      },
      {
        name: "VerificationToken",
        cols: ["token:string:unique", "used_at:datetime", "purpose"],
      },
    ],
  },
  {
    re: /\bapi[-_ ]?token|token[-_ ]?manager|token[-_ ]?scope/,
    group: "api-token",
    models: [
      {
        name: "ApiToken",
        cols: [
          "name",
          "token_hash:text",
          "last_used_at:datetime",
          "expires_at",
        ],
      },
      { name: "TokenScope", cols: ["slug:string:unique", "description"] },
      {
        name: "UsageLog",
        cols: ["endpoint", "status_code:integer", "response_ms:integer"],
      },
    ],
  },
  {
    re: /url[-_ ]?short|short[-_ ]?link|redirect|link[-_ ]?(manage|analytic)/,
    group: "link",
    models: [
      {
        name: "ShortUrl",
        cols: [
          "short_code:string:unique",
          "original_url:text",
          "clicks:integer",
        ],
      },
      { name: "ClickStat", cols: ["ip_address", "user_agent:text", "referer"] },
      {
        name: "RedirectRule",
        cols: ["from_path", "to_path", "status_code:integer"],
      },
    ],
  },
  {
    re: /expense|budget|finance|\bbuku[-_ ]?kas|accounting/,
    group: "finance",
    models: [
      {
        name: "Expense",
        cols: [
          "amount:decimal:8,2",
          "spent_at:date",
          "category_id:foreignId",
          "receipt_path",
        ],
      },
      {
        name: "BudgetCategory",
        cols: ["name", "monthly_limit:decimal", "color"],
      },
      { name: "PaymentMethod", cols: ["name", "type", "is_active:boolean"] },
    ],
  },
  {
    re: /invoice|billing|subscription|payment[-_ ]?(gateway|integration)|pricing/,
    group: "billing",
    models: [
      {
        name: "Invoice",
        cols: [
          "number:string:unique",
          "total:decimal:8,2",
          "status:string",
          "due_date:date",
        ],
      },
      {
        name: "InvoiceLineItem",
        cols: ["description", "quantity:integer", "unit_price:decimal"],
      },
      {
        name: "Plan",
        cols: ["code:string:unique", "price_monthly:decimal", "limits:json"],
      },
    ],
  },
  {
    re: /ecommerce|e[-_]?commerce|toko|marketplace|\bproduct(s)?\b|catalog|dropship|affiliate|flash[-_ ]?sale/,
    group: "commerce",
    models: [
      {
        name: "Product",
        cols: [
          "sku:string:unique",
          "price:decimal:8,2",
          "stock:integer",
          "slug:string:unique",
        ],
      },
      {
        name: "Category",
        cols: ["name", "slug:string:unique", "parent_id:foreignId"],
      },
      {
        name: "Order",
        cols: [
          "code:string:unique",
          "total:decimal:8,2",
          "status:string",
          "shipped_at:datetime",
        ],
      },
    ],
  },
  {
    re: /\bcrm\b|customer|\blead\b|sales[-_ ]?pipeline|\bcontact(s)?\b/,
    group: "crm",
    models: [
      {
        name: "Customer",
        cols: ["company", "email:string:unique", "phone", "stage:string"],
      },
      { name: "Contact", cols: ["full_name", "position", "email", "phone"] },
      {
        name: "Deal",
        cols: [
          "title",
          "value:decimal:8,2",
          "expected_close:date",
          "status:string",
        ],
      },
    ],
  },
  {
    re: /inventory|warehouse|gudang|stock|logistic|shipping|fleet|delivery|courier/,
    group: "inventory",
    models: [
      {
        name: "Item",
        cols: [
          "sku:string:unique",
          "quantity:integer",
          "unit",
          "min_stock:integer",
        ],
      },
      {
        name: "StockMovement",
        cols: [
          "type:string",
          "quantity:integer",
          "reference",
          "moved_at:datetime",
        ],
      },
      {
        name: "Shipment",
        cols: [
          "tracking_number:string:unique",
          "status:string",
          "delivered_at:datetime",
        ],
      },
    ],
  },
  {
    re: /kanban|\btask\b|\btodo\b|project[-_ ]?manage|workflow|approval|automation|productivity|\bhabit\b|time[-_ ]?track|timesheet|\bworklog\b/,
    group: "task",
    models: [
      {
        name: "Task",
        cols: [
          "title",
          "status:string",
          "priority:string",
          "due_date:date",
          "completed_at:datetime",
        ],
      },
      {
        name: "Board",
        cols: ["name", "slug:string:unique", "position:integer"],
      },
      { name: "WorkflowStep", cols: ["name", "order:integer", "rule:json"] },
    ],
  },
  {
    re: /ticket|help[-_ ]?desk|support|complaint|jira/,
    group: "ticket",
    models: [
      {
        name: "Ticket",
        cols: [
          "subject",
          "status:string",
          "priority:string",
          "resolved_at:datetime",
        ],
      },
      { name: "TicketComment", cols: ["body:text", "author_id:foreignId"] },
      { name: "Category", cols: ["name", "slug:string:unique"] },
    ],
  },
  {
    re: /\bchat\b|message|conversation|whatsapp|forum|comment|poll|quiz|survey|voting|collaborat/,
    group: "conversation",
    models: [
      {
        name: "Conversation",
        cols: ["subject", "type:string", "last_message_at:datetime"],
      },
      {
        name: "Message",
        cols: ["body:text", "sent_at:datetime", "read_at:datetime"],
      },
      { name: "PollOption", cols: ["label", "votes_count:integer"] },
    ],
  },
  {
    re: /notific|notification|alert|realtime[-_ ]?search|websocket|queue|monitor/,
    group: "notification",
    models: [
      {
        name: "Notification",
        cols: ["title", "body:text", "read_at:datetime", "channel:string"],
      },
      {
        name: "AlertRule",
        cols: ["metric", "threshold:decimal", "window_minutes:integer"],
      },
      { name: "EventLog", cols: ["name", "payload:json", "created_at"] },
    ],
  },
  {
    re: /blog|\bcms\b|article|content|portfolio|resume|journal|note|diary|knowledge|documentation|legal|document/,
    group: "content",
    models: [
      {
        name: "Post",
        cols: [
          "title",
          "slug:string:unique",
          "body:text",
          "published_at:datetime",
          "status:string",
        ],
      },
      { name: "Tag", cols: ["name", "slug:string:unique"] },
      { name: "Revision", cols: ["body:text", "revised_at:datetime"] },
    ],
  },
  {
    re: /media|photo|image|video|uploader|gallery|spreadsheet|datatable|form[-_ ]?builder|dynamic[-_ ]?form|page[-_ ]?builder|component[-_ ]?(librar|kit)|laravel[-_ ]?package|file[-_ ]?shar|\bdrive\b|\bfolder(s)?\b/,
    group: "builder",
    models: [
      {
        name: "Asset",
        cols: ["name", "path:text", "mime_type", "size_bytes:integer"],
      },
      {
        name: "Field",
        cols: ["label", "type:string", "required:boolean", "options:json"],
      },
      {
        name: "LayoutBlock",
        cols: ["type:string", "settings:json", "position:integer"],
      },
    ],
  },
  {
    re: /analytic|analytics|dashboard[-_ ]?stat|\bmetrics\b|report|tracking[-_ ]?system|crypto|currency|weather|stock[-_ ]?monitor/,
    group: "analytics",
    models: [
      {
        name: "MetricSnapshot",
        cols: ["metric:string", "value:decimal:12,4", "captured_at:datetime"],
      },
      {
        name: "DataSource",
        cols: ["name", "endpoint:text", "last_synced_at:datetime"],
      },
      {
        name: "Report",
        cols: ["title", "period_start:date", "period_end:date", "payload:json"],
      },
    ],
  },
  {
    re: /cqrs|command[-_ ]?bus|read[-_ ]?model|projection|event[-_ ]?(stor|sourc)|domain[-_ ]?events|reducer/,
    group: "cqrs",
    models: [
      {
        name: "Command",
        cols: [
          "name",
          "payload:json",
          "dispatched_at:datetime",
          "status:string",
        ],
      },
      {
        name: "DomainEvent",
        cols: [
          "type",
          "payload:json",
          "version:integer",
          "occurred_at:datetime",
        ],
      },
      {
        name: "ReadModelProjection",
        cols: ["stream_id:integer", "state:json", "rebuilt_at:datetime"],
      },
    ],
  },
  {
    re: /school|student|course|learn|exam|hr[-_ ]?manage|employee|recruit|hospital|patient|appointment|booking/,
    group: "record",
    models: [
      {
        name: "Record",
        cols: ["code:string:unique", "occurred_at:datetime", "status:string"],
      },
      {
        name: "Enrollment",
        cols: ["role:string", "started_at:date", "ended_at:date"],
      },
      {
        name: "ScheduleSlot",
        cols: ["starts_at:datetime", "ends_at:datetime", "capacity:integer"],
      },
    ],
  },
  {
    re: /audit|\blog\b|audit[-_ ]?trail|audit[-_ ]?log|security|role[-_ ]?permission|nested[-_ ]?comment|multi[-_ ]?tenant|tenant|user[-_ ]?manage|\bpermission\b/,
    group: "audit",
    models: [
      {
        name: "AuditLog",
        cols: [
          "action:string",
          "subject_type",
          "subject_id:integer",
          "changes:json",
          "ip_address",
        ],
      },
      { name: "Role", cols: ["name:string:unique", "permissions:json"] },
      {
        name: "Tenant",
        cols: ["domain:string:unique", "plan:string", "active:boolean"],
      },
    ],
  },
  {
    re: /openai|chatgpt|\bllm\b|chatbot|\bai[-_ ]?(powered|model|assistant|content|generat)|\bgenerative\b|\bai\b/,
    group: "ai",
    models: [
      {
        name: "Prompt",
        cols: ["name", "template:text", "model:string", "temperature:decimal"],
      },
      {
        name: "Generation",
        cols: [
          "input:text",
          "output:text",
          "tokens_used:integer",
          "cost_usd:decimal",
        ],
      },
      { name: "ModelUsage", cols: ["provider", "requests_count:integer"] },
    ],
  },
  {
    re: /bookmark|favorite|wishlist|collection|feed|infinite/,
    group: "collection",
    models: [
      { name: "Bookmark", cols: ["url:text", "title", "saved_at:datetime"] },
      { name: "Collection", cols: ["name", "is_public:boolean"] },
      { name: "Tag", cols: ["name", "slug:string:unique"] },
    ],
  },
  {
    re: /dynamic[-_ ]?filter|filtering|\bfacet|search[-_ ]?(engine|layer|filter)/,
    group: "filter",
    models: [
      {
        name: "SavedFilter",
        cols: ["name", "criteria:json", "is_public:boolean"],
      },
      {
        name: "FilterFacet",
        cols: ["field", "label", "count:integer"],
      },
      {
        name: "QueryLog",
        cols: ["term", "results_count:integer", "executed_at:datetime"],
      },
    ],
  },
  {
    re: /campaign|newsletter|blast|mailing|\bemaill?[-_ ]?mass|email[-_ ]?campaign/,
    group: "campaign",
    models: [
      {
        name: "Campaign",
        cols: [
          "subject",
          "status:string",
          "scheduled_at:datetime",
          "sent_count:integer",
        ],
      },
      {
        name: "Recipient",
        cols: [
          "email:string:unique",
          "subscribed_at:datetime",
          "unsubscribed_at",
        ],
      },
      {
        name: "DeliveryReport",
        cols: ["opened_at:datetime", "clicked:boolean", "bounced:boolean"],
      },
    ],
  },
  {
    re: /\bsms\b|broadcast|gateway[-_ ]?(dashboard|provider)|sms[-_ ]?gatewa/,
    group: "broadcast",
    models: [
      {
        name: "Broadcast",
        cols: ["message:text", "scheduled_at:datetime", "status:string"],
      },
      {
        name: "Recipient",
        cols: ["phone:string", "carrier", "opted_in:boolean"],
      },
      {
        name: "DeliveryReport",
        cols: ["delivered_at:datetime", "cost:decimal:8,2", "error_code"],
      },
    ],
  },
  {
    re: /\berp\b|procurement|purchase|supplier|\bvendor\b|sourcing|goods\b/,
    group: "procurement",
    models: [
      {
        name: "PurchaseRequest",
        cols: [
          "code:string:unique",
          "quantity:integer",
          "estimated_cost:decimal",
          "status:string",
        ],
      },
      { name: "Supplier", cols: ["name", "email", "phone", "rating:decimal"] },
      {
        name: "PurchaseOrder",
        cols: [
          "number:string:unique",
          "total:decimal:8,2",
          "approved_at:datetime",
        ],
      },
    ],
  },
  {
    re: /auction|\bbid(s|der)?\b|watchlist|\blot(s)?\b/,
    group: "auction",
    models: [
      {
        name: "Auction",
        cols: [
          "title",
          "starting_price:decimal:8,2",
          "closes_at:datetime",
          "status:string",
        ],
      },
      {
        name: "Bid",
        cols: [
          "amount:decimal:8,2",
          "placed_at:datetime",
          "is_winning:boolean",
        ],
      },
      {
        name: "Lot",
        cols: ["code:string:unique", "estimate:decimal", "sold_price:decimal"],
      },
    ],
  },
];

/** Tag/teks apa pun dari README + nama project, dinormalisasi lowercase. */
function haystackOf(projectName, readmeContent) {
  return `${projectName || ""} ${readmeContent || ""}`.toLowerCase();
}

/**
 * Kandidat entitas domain untuk satu project. Deterministik: hanya mencocokkan
 * kata-kunci, tidak pernah memanggil LLM dan tidak mengarang nama acak.
 * @returns {{groups: string[], models: Array<{name:string, cols:string[]}>}}
 */
function deriveDomainHints(projectName, readmeContent, limitGroups = 2) {
  const text = haystackOf(projectName, readmeContent);
  const matched = [];
  for (const entry of KEYWORD_ENTITIES) {
    if (entry.re.test(text)) matched.push(entry);
    if (matched.length >= limitGroups) break;
  }
  if (!matched.length) {
    // Tidak ada kata-kunci domain: beri bentuk generik yang masih spesifik
    // cukup untuk memancing 3 model (mis. Item + Catatan + Pengaturan).
    return {
      groups: ["generic"],
      models: [
        {
          name: "Record",
          cols: ["name", "code:string:unique", "status:string"],
        },
        {
          name: "RecordItem",
          cols: ["label", "quantity:integer", "record_id:foreignId"],
        },
        { name: "Setting", cols: ["key:string:unique", "value:text"] },
      ],
    };
  }
  const models = [];
  for (const entry of matched) {
    for (const m of entry.models) {
      if (!models.some((x) => x.name === m.name)) models.push(m);
    }
  }
  return { groups: matched.map((m) => m.group), models: models.slice(0, 6) };
}

/** Blok siap-pakai untuk prompt `blueprintApp` (hemat token, ≤ ~700 karakter). */
function domainHintsPrompt(projectName, readmeContent) {
  const hints = deriveDomainHints(projectName, readmeContent);
  const lines = hints.models.map(
    (m) => `   - ${m.name} (${m.cols.slice(0, 4).join(", ")})`,
  );
  const hasAdmin = detectAdminPanelRequirement(projectName, readmeContent);
  const roleHint = hasAdmin
    ? 'roles "admin" (admin_panel:true, * all), "staff" (admin_panel:true), and "customer"/"user" (admin_panel:false, scope own)'
    : 'role "user" (admin_panel:false, scope own)';
  return `\nDOMAIN ENTITY HINTS for "${projectName}" (turun dari kata-kunci README, BUKAN paksaan — ganti dengan nama yang lebih tepat bila perlu, tetapi jumlah minimalnya wajib terpenuhi):\n${lines.join("\n")}\nACCESS CONTROL HINT: set access_control.has_admin_panel=${hasAdmin} with ${roleHint}; use plural lowercase snake_case resource keys (e.g. orders, products).\n`;
}

/** Baris untuk seed README (agent/main.js & SandboxProjectSetup STEP 5). */
function domainHintsReadmeLines(projectName, readmeContent) {
  const hints = deriveDomainHints(projectName, readmeContent);
  return [
    `Candidate domain entities (derived from keywords — replace with better names if needed): ${hints.models
      .map((m) => `${m.name}[${m.cols.slice(0, 3).join(", ")}]`)
      .join(", ")}.`,
    `Minimum architecture: ${MIN_DOMAIN_MODELS} domain models besides User, each with at least ${MIN_COLUMNS_PER_MODEL} columns (at least 2 domain-specific, never only title/description/user_id/is_active), and at least ${MIN_LIVEWIRE_COMPONENTS} livewire components NOT all named "-manager"/"-dashboard".`,
  ];
}

/**
 * Hitungan model domain (selain `User`, selain token SLOT) — SATU rumus untuk
 * prompt, gerbang bentuk, filter CLI, dan harness repair.
 */
function countDomainModels(blueprint) {
  const models =
    blueprint && Array.isArray(blueprint.models) ? blueprint.models : [];
  return models.filter(
    (m) => String(m).toLowerCase() !== "user" && !/<<|>>/.test(String(m)),
  ).length;
}

/**
 * Blueprint TIPIS = jumlah model domain (selain `User`) di bawah ambang yang sama
 * dengan yang diminta prompt P2. Dipakai filter biaya CLI (`nexus blueprint --all
 * --regenerate --thin`, plan P3) supaya ambang tidak punya dua angka.
 */
function isThinBlueprint(blueprint) {
  return countDomainModels(blueprint) < MIN_DOMAIN_MODELS;
}

/**
 * Blueprint DANGKAL = ada model yang skemanya punya < MIN_COLUMNS_PER_MODEL kolom
 * (masalah KEDALAMAN, bukan JUMLAH model — komplemen isThinBlueprint). Dipakai
 * filter biaya CLI (`nexus blueprint --all --regenerate --shallow`) utk membidik
 * blueprint yang kolom domainnya perlu diperkaya LLM (mis. habit-tracker:
 * Task/Board/WorkflowStep baru 3 kolom).
 */
function isShallowBlueprint(blueprint) {
  const models = Array.isArray(blueprint?.models) ? blueprint.models : [];
  const schema = blueprint?.schema || {};
  return models.some(
    (m) => Object.keys(schema[m] || {}).length < MIN_COLUMNS_PER_MODEL,
  );
}

/**
 * buildSandboxReadme — SATU sumber kebenaran template README project sandbox.
 * Dipakai OLEH DUA jalur: `SandboxProjectSetup` STEP 5 (nexus sandbox) dan seed
 * `nexus blueprint --all`. Kedua jalur menghasilkan BYTE yang identik untuk input
 * yang sama, sehingga md5(README) yang mengunci cache `blueprintApp` cocok
 * lintas jalur → blueprint hasil `--all` langsung cache-HIT di sandbox (tidak
 * regenerasi). Deterministik, tanpa LLM.
 * @param {{projectName:string, tags?:string[], sectionDesc:string, description?:string}} o
 * @returns {string}
 */
function buildSandboxReadme({
  projectName,
  tags = [],
  sectionDesc,
  description = "",
}) {
  const tagsStr = tags.length > 0 ? tags.join(", ") : "general";
  const domainWords =
    projectName
      .replace(/[-_]/g, " ")
      .replace(/\b(app|system|platform|ui|web)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim() || projectName;
  const curatedDesc = description
    ? `\n\n### Project Brief\n${description}`
    : "";
  return [
    `# ${projectName}`,
    ``,
    `${sectionDesc} - Laravel TALL Stack Sandbox.`,
    `Tags: ${tagsStr}`,
    ``,
    `## Domain Context`,
    `Primary domain (derived from name): **${domainWords}**.`,
    `Infer the concrete business entity/entities this app manages from the name and tags above.`,
    `The blueprint MUST define domain-specific Eloquent models, Livewire components, routes, seeders, and factories named after that domain (e.g. an expense app => Expense, Budget).`,
    `Generic placeholders such as DomainSpecificModel, FeatureController, feature-manager, feature-dashboard are STRICTLY FORBIDDEN.`,
    ...domainHintsReadmeLines(projectName, `${tagsStr} ${description || ""}`),
    curatedDesc,
    ``,
    `Generated by Nexus Autonomous Pipeline.`,
  ].join("\n");
}

// ── template kolom kanonik (SATU rumus untuk fallback & penambalan schema) ──
// Dipakai oleh `NexusEngine._generateFallbackBlueprint` DAN penambalan model
// tanpa schema (`_ensureModelSchemas`) supaya keduanya tak punya dua angka/nama.
const USER_BASE_COLS = {
  name: "string",
  email: "string:unique",
  password: "text",
  role: "string:default(user)",
};
const OWNER_BASE_COLS = {
  title: "string",
  description: "text:nullable",
  user_id: "foreignId:constrained",
  is_active: "boolean:default(true)",
};
const TIMESTAMP_PAD_COLS = { created_at: "datetime", updated_at: "datetime" };

/** Ubah daftar token kolom hint ("status:string") -> object {nama: tipe}. */
function parseColTokenList(list) {
  const cols = {};
  for (const raw of list || []) {
    const parts = String(raw).split(":");
    const col = parts.shift();
    if (!col) continue;
    cols[col] = parts.length ? parts.join(":") : "string";
  }
  return cols;
}

/** Peta nama model -> kolom hint, dari sumber tunggal `deriveDomainHints`. */
function hintColumnsMap(projectName, readmeContent) {
  const hints = deriveDomainHints(projectName, readmeContent);
  return new Map(hints.models.map((m) => [m.name, m.cols]));
}

/**
 * Kolom kanonik untuk SATU model: pakai kolom hint bila ada, lalu OWNER_COLS
 * sebagai cadangan, lalu pad timestamps sampai ambang. Untuk `User` selalu
 * memakai basis kolom auth. Deterministik, tak mengarang nama kolom domain.
 * @param {string} modelName
 * @param {Map<string,string[]>|string[]} hintCols
 * @param {number} min
 */
function buildModelSchema(modelName, hintCols, min = MIN_COLUMNS_PER_MODEL) {
  const name = String(modelName);
  if (name.toLowerCase() === "user") return { ...USER_BASE_COLS };
  const list =
    hintCols && typeof hintCols.get === "function"
      ? hintCols.get(name)
      : hintCols;
  const cols = parseColTokenList(list);
  if (!Object.keys(cols).length) Object.assign(cols, OWNER_BASE_COLS);
  for (const [k, v] of Object.entries(TIMESTAMP_PAD_COLS)) {
    if (Object.keys(cols).length >= min) break;
    cols[k] = v;
  }
  return cols;
}

/**
 * Deteksi domain untuk menentukan default `has_admin_panel` (Phase 1.1).
 * e-commerce/CMS/booking/SaaS/admin = true; static landing/utility/pure API = false.
 */
function detectAdminPanelRequirement(
  projectName = "",
  readmeContent = "",
  blueprint = null,
) {
  if (
    blueprint &&
    blueprint.access_control &&
    typeof blueprint.access_control.has_admin_panel === "boolean"
  ) {
    return blueprint.access_control.has_admin_panel;
  }
  if (blueprint && typeof blueprint === "object") {
    const routes = Array.isArray(blueprint.routes) ? blueprint.routes : [];
    if (routes.some((r) => typeof r === "string" && /^\/admin(\/|$|\*)/i.test(r))) {
      return true;
    }
    const textCheck = `${projectName} ${readmeContent}`;
    if (
      routes.length > 0 &&
      routes.every((r) => typeof r === "string" && /^\/api(\/|$)/i.test(r)) &&
      (!Array.isArray(blueprint.livewire_components) ||
        blueprint.livewire_components.length === 0) &&
      !ADMIN_DOMAIN_RE.test(textCheck)
    ) {
      return false;
    }
  }
  const combined = `${projectName} ${readmeContent}`;
  if (ADMIN_DOMAIN_RE.test(combined)) return true;
  if (NON_ADMIN_DOMAIN_RE.test(combined)) return false;

  const hints = deriveDomainHints(projectName, readmeContent);
  if (
    hints.groups.some((g) =>
      /^(ecommerce|cms|booking|saas|inventory|crm|admin|lms|hris|pos|billing|support)$/i.test(
        g,
      ),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Bangun struktur default `access_control` yang valid sesuai RoleClass & D1.
 */
function buildDefaultAccessControl({
  projectName = "",
  readmeContent = "",
  models = [],
  hasAdminPanel,
  adminPrefix = "/admin",
} = {}) {
  const hasAdmin =
    typeof hasAdminPanel === "boolean"
      ? hasAdminPanel
      : detectAdminPanelRequirement(projectName, readmeContent);
  const modelList = Array.isArray(models) ? models : [];
  const domainModels = modelList.filter(
    (m) =>
      typeof m === "string" &&
      m.toLowerCase() !== "user" &&
      !/<<|>>/.test(m),
  );
  const resources = domainModels.map((m) => normalizeResourceKey(m, modelList));
  const primaryRes = resources[0] || "items";
  const secondaryRes = resources[1] || null;
  const combined = `${projectName} ${readmeContent}`;
  const nonAdminRoleName = CUSTOMER_DOMAIN_RE.test(combined)
    ? "customer"
    : "user";

  if (!hasAdmin) {
    return {
      has_admin_panel: false,
      admin_prefix: "",
      roles: {
        user: {
          role: "user",
          access: { admin_panel: false },
          permissions: { [primaryRes]: [...OWN_CRUD_ACTIONS] },
          scope: { [primaryRes]: "own" },
        },
      },
    };
  }

  const staffPerms = { [primaryRes]: [...OWN_CRUD_ACTIONS] };
  const staffScope = { [primaryRes]: "assigned" };
  if (secondaryRes) {
    staffPerms[secondaryRes] = ["view", "update"];
    staffScope[secondaryRes] = "all";
  }

  return {
    has_admin_panel: true,
    admin_prefix: adminPrefix || "/admin",
    roles: {
      admin: {
        role: "admin",
        access: { admin_panel: true },
        permissions: { "*": [...ALL_CRUD_ACTIONS] },
        scope: { "*": "all" },
      },
      staff: {
        role: "staff",
        access: { admin_panel: true },
        permissions: staffPerms,
        scope: staffScope,
      },
      [nonAdminRoleName]: {
        role: nonAdminRoleName,
        access: { admin_panel: false },
        permissions: { [primaryRes]: ["view", "create"] },
        scope: { [primaryRes]: "own" },
      },
    },
  };
}

/**
 * Terapkan aturan normalisasi resource format D2 ("*", "Model", "Model:own", "Model:assigned")
 * ke dalam objek permissions & scope dengan kunci D1 (snake_case jamak).
 */
function _parseLegacyResourcesList(list, knownModels = []) {
  const permissions = {};
  const scope = {};
  for (const rawEntry of list || []) {
    const entry = String(rawEntry || "").trim();
    if (!entry) continue;
    if (entry === "*") {
      permissions["*"] = [...ALL_CRUD_ACTIONS];
      scope["*"] = "all";
      continue;
    }
    const [rawModel, rawScope] = entry.split(":");
    const key = normalizeResourceKey(rawModel, knownModels);
    if (!key) continue;
    const sc = String(rawScope || "all").trim().toLowerCase();
    if (sc === "own") {
      permissions[key] = [...OWN_CRUD_ACTIONS];
      scope[key] = "own";
    } else if (sc === "assigned") {
      permissions[key] = [...OWN_CRUD_ACTIONS];
      scope[key] = "assigned";
    } else {
      permissions[key] = [...ALL_CRUD_ACTIONS];
      scope[key] = "all";
    }
  }
  return { permissions, scope };
}

/**
 * Normalisasi `access_control` secara in-memory (tanpa mengubah file sumber) — D1 & D2 revisi.
 * Mendukung:
 *   1. `access_control` modern (normalisasi kunci resource D1).
 *   2. Format lama aktual NEXUS (`security_policies`).
 *   3. Format lama D2 (`resources: ["Order:own"]` di root atau per role).
 */
function normalizeAccessControl(
  blueprint,
  projectName = "",
  readmeContent = "",
) {
  const bp = blueprint && typeof blueprint === "object" ? blueprint : {};
  const models = Array.isArray(bp.models) ? bp.models : [];
  const notes = [];

  if (bp.access_control && typeof bp.access_control === "object") {
    const ac = bp.access_control;
    const hasAdmin =
      typeof ac.has_admin_panel === "boolean"
        ? ac.has_admin_panel
        : detectAdminPanelRequirement(projectName, readmeContent, bp);
    const adminPrefix = hasAdmin
      ? typeof ac.admin_prefix === "string" && ac.admin_prefix.trim()
        ? ac.admin_prefix.trim()
        : "/admin"
      : "";
    const normalizedRoles = {};
    const rawRoles =
      ac.roles && typeof ac.roles === "object" && !Array.isArray(ac.roles)
        ? ac.roles
        : {};

    for (const [roleKey, roleDef] of Object.entries(rawRoles)) {
      if (!roleDef || typeof roleDef !== "object") continue;
      const roleName = String(roleDef.role || roleKey).trim().toLowerCase();
      if (!roleName) continue;
      const isAdminRole =
        roleDef.access && typeof roleDef.access.admin_panel === "boolean"
          ? roleDef.access.admin_panel
          : roleName === "admin" || roleName === "staff";

      let perms = {};
      let scope = {};
      if (Array.isArray(roleDef.resources) && !roleDef.permissions) {
        const parsed = _parseLegacyResourcesList(roleDef.resources, models);
        perms = parsed.permissions;
        scope = parsed.scope;
        notes.push(`role '${roleName}' resources[] dinormalisasi`);
      } else {
        for (const [resKey, actions] of Object.entries(
          roleDef.permissions && typeof roleDef.permissions === "object"
            ? roleDef.permissions
            : {},
        )) {
          const normKey = normalizeResourceKey(resKey, models);
          if (!normKey) continue;
          const actList = Array.isArray(actions)
            ? actions.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
            : [...ALL_CRUD_ACTIONS];
          perms[normKey] = [...new Set(actList)];
        }
        for (const [resKey, scVal] of Object.entries(
          roleDef.scope && typeof roleDef.scope === "object"
            ? roleDef.scope
            : {},
        )) {
          const normKey = normalizeResourceKey(resKey, models);
          if (!normKey) continue;
          const sc = String(scVal || "own").trim().toLowerCase();
          scope[normKey] = VALID_SCOPES.has(sc) ? sc : scVal;
        }
      }

      normalizedRoles[roleName] = {
        role: roleName,
        access: { admin_panel: Boolean(isAdminRole) },
        permissions: perms,
        scope,
      };
    }

    if (Object.keys(normalizedRoles).length === 0) {
      const def = buildDefaultAccessControl({
        projectName,
        readmeContent,
        models,
        hasAdminPanel: hasAdmin,
        adminPrefix,
      });
      return {
        accessControl: def,
        isLegacy: false,
        legacyFormat: null,
        notes: ["roles kosong diisi default"],
      };
    }

    return {
      accessControl: {
        has_admin_panel: hasAdmin,
        admin_prefix: adminPrefix,
        roles: normalizedRoles,
      },
      isLegacy: notes.length > 0,
      legacyFormat: notes.length > 0 ? "resources" : null,
      notes,
    };
  }

  // Format lama D2: blueprint.resources = ["Order:own", ...]
  if (Array.isArray(bp.resources) && bp.resources.length > 0) {
    const hasAdmin = detectAdminPanelRequirement(
      projectName,
      readmeContent,
      bp,
    );
    const parsed = _parseLegacyResourcesList(bp.resources, models);
    const roles = {};
    if (hasAdmin) {
      roles.admin = {
        role: "admin",
        access: { admin_panel: true },
        permissions: { "*": [...ALL_CRUD_ACTIONS] },
        scope: { "*": "all" },
      };
      roles.user = {
        role: "user",
        access: { admin_panel: false },
        permissions: parsed.permissions,
        scope: parsed.scope,
      };
    } else {
      roles.user = {
        role: "user",
        access: { admin_panel: false },
        permissions: parsed.permissions,
        scope: parsed.scope,
      };
    }
    return {
      accessControl: {
        has_admin_panel: hasAdmin,
        admin_prefix: hasAdmin ? "/admin" : "",
        roles,
      },
      isLegacy: true,
      legacyFormat: "resources",
      notes: ["format lama resources[] dinormalisasi in-memory ke access_control"],
    };
  }

  // Format lama aktual NEXUS: blueprint.security_policies
  if (bp.security_policies && typeof bp.security_policies === "object") {
    const sp = bp.security_policies;
    const hasAdmin = detectAdminPanelRequirement(
      projectName,
      readmeContent,
      bp,
    );
    const rawRoleNames = Array.isArray(sp.roles) && sp.roles.length
      ? sp.roles.map((r) => String(r).trim().toLowerCase()).filter(Boolean)
      : ["admin", "user"];
    const domainModels = models.filter(
      (m) =>
        typeof m === "string" &&
        m.toLowerCase() !== "user" &&
        !/<<|>>/.test(m),
    );
    const primaryRes =
      domainModels.length > 0
        ? normalizeResourceKey(domainModels[0], models)
        : "items";

    const roles = {};
    for (const rName of rawRoleNames) {
      if (rName === "admin" || rName === "superadmin") {
        roles[rName] = {
          role: rName,
          access: { admin_panel: hasAdmin },
          permissions: { "*": [...ALL_CRUD_ACTIONS] },
          scope: { "*": "all" },
        };
      } else if (rName === "staff" || rName === "editor" || rName === "moderator") {
        roles[rName] = {
          role: rName,
          access: { admin_panel: hasAdmin },
          permissions: { [primaryRes]: [...OWN_CRUD_ACTIONS] },
          scope: { [primaryRes]: "assigned" },
        };
      } else {
        roles[rName] = {
          role: rName,
          access: { admin_panel: false },
          permissions: { [primaryRes]: ["view", "create"] },
          scope: { [primaryRes]: "own" },
        };
      }
    }
    return {
      accessControl: {
        has_admin_panel: hasAdmin,
        admin_prefix: hasAdmin ? "/admin" : "",
        roles,
      },
      isLegacy: true,
      legacyFormat: "security_policies",
      notes: [
        "format lama security_policies dinormalisasi in-memory ke access_control",
      ],
    };
  }

  // Tidak ada blok access_control maupun legacy field → buat default
  return {
    accessControl: buildDefaultAccessControl({
      projectName,
      readmeContent,
      models,
    }),
    isLegacy: true,
    legacyFormat: "missing",
    notes: ["access_control tidak ada → dibangun dari deteksi domain"],
  };
}

module.exports = {
  MIN_DOMAIN_MODELS,
  MIN_COLUMNS_PER_MODEL,
  MIN_LIVEWIRE_COMPONENTS,
  MIN_BLUEPRINT_SCORE,
  VALID_SCOPES,
  ALL_CRUD_ACTIONS,
  OWN_CRUD_ACTIONS,
  ADMIN_DOMAIN_RE,
  NON_ADMIN_DOMAIN_RE,
  KEYWORD_ENTITIES,
  deriveDomainHints,
  domainHintsPrompt,
  domainHintsReadmeLines,
  buildSandboxReadme,
  buildModelSchema,
  hintColumnsMap,
  USER_BASE_COLS,
  OWNER_BASE_COLS,
  countDomainModels,
  isThinBlueprint,
  isShallowBlueprint,
  detectAdminPanelRequirement,
  buildDefaultAccessControl,
  normalizeAccessControl,
  normalizeResourceKey,
  toSnakePlural,
};
