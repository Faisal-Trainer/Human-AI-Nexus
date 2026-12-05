// tests/TDD/100-projects-data.js
// SATU-SATUNYA daftar project per section (Section 1-10). Tidak ada lagi
// daftar statis di script runner; Section 1-3 dulu hidup di phase1_testing.js,
// setup_section2.js, setup_section3.js (ketiganya sudah dihapus).
// Entri projects boleh string (pakai tags section) atau {name, tags} (override),
// karena tags mengalir ke baris "Tags:" README → konteks domain untuk Blueprint.
module.exports = {
  1: {
    title: "Section 1: Fundamental CRUD & Auth",
    tags: ["crud", "auth", "basic", "phase-1"],
    mode: "learning",
    projects: [
      {
        name: "url-shortener-app",
        tags: ["crud", "auth", "routing", "phase-1"],
      },
      {
        name: "todo-app-realtime",
        tags: ["crud", "auth", "realtime", "phase-1"],
      },
      {
        name: "notes-app-tagging",
        tags: ["crud", "auth", "tagging", "phase-1"],
      },
      { name: "bookmark-manager", tags: ["crud", "auth", "basic", "phase-1"] },
      { name: "habit-tracker", tags: ["crud", "auth", "basic", "phase-1"] },
      { name: "expense-tracker", tags: ["crud", "auth", "finance", "phase-1"] },
      { name: "daily-journal", tags: ["crud", "auth", "basic", "phase-1"] },
      { name: "contact-manager", tags: ["crud", "auth", "basic", "phase-1"] },
      {
        name: "password-manager-ui",
        tags: ["crud", "auth", "security", "phase-1"],
      },
      {
        name: "personal-portfolio",
        tags: ["crud", "auth", "basic", "phase-1"],
      },
    ],
  },
  2: {
    title: "Section 2: Dashboard & Admin Panel",
    tags: ["dashboard", "admin", "phase-2"],
    mode: "efficient",
    projects: [
      {
        name: "admin-dashboard-analytics",
        tags: ["dashboard", "analytics", "admin", "phase-2"],
      },
      {
        name: "user-management-system",
        tags: ["crud", "auth", "admin", "phase-2"],
      },
      {
        name: "role-permission-manager",
        tags: ["auth", "rbac", "admin", "phase-2"],
      },
      {
        name: "audit-log-dashboard",
        tags: ["dashboard", "logs", "security", "phase-2"],
      },
      {
        name: "system-monitoring-dashboard",
        tags: ["dashboard", "monitoring", "phase-2"],
      },
      {
        name: "inventory-dashboard",
        tags: ["crud", "dashboard", "inventory", "phase-2"],
      },
      {
        name: "multi-tenant-admin-panel",
        tags: ["admin", "multi-tenant", "saas", "phase-2"],
      },
      {
        name: "subscription-management-dashboard",
        tags: ["saas", "billing", "dashboard", "phase-2"],
      },
      { name: "crm-sederhana", tags: ["crm", "crud", "business", "phase-2"] },
      { name: "erp-mini-system", tags: ["erp", "crud", "business", "phase-2"] },
    ],
  },
  3: {
    title: "Section 3: Security & Realtime",
    tags: ["security", "auth", "realtime", "phase-3"],
    mode: "learning",
    projects: [
      {
        name: "two-factor-auth-system",
        tags: ["security", "auth", "2fa", "phase-3"],
      },
      {
        name: "magic-link-authentication",
        tags: ["security", "auth", "magic-link", "phase-3"],
      },
      {
        name: "oauth-login-integration",
        tags: ["security", "auth", "oauth", "phase-3"],
      },
      {
        name: "login-anomaly-detector",
        tags: ["security", "monitoring", "ai", "phase-3"],
      },
      {
        name: "session-management-dashboard",
        tags: ["security", "session", "dashboard", "phase-3"],
      },
      {
        name: "device-activity-tracker",
        tags: ["security", "tracking", "audit", "phase-3"],
      },
      {
        name: "email-verification-workflow",
        tags: ["security", "auth", "email", "phase-3"],
      },
      {
        name: "password-reset-flow-custom",
        tags: ["security", "auth", "password", "phase-3"],
      },
      {
        name: "secure-file-vault",
        tags: ["security", "storage", "encrypt", "phase-3"],
      },
      {
        name: "api-token-manager",
        tags: ["security", "api", "token", "phase-3"],
      },
    ],
  },
  4: {
    title: "Section 4: Realtime & Livewire Intensive",
    tags: ["realtime", "livewire", "websocket", "phase-2"],
    mode: "learning",
    projects: [
      "live-chat-application",
      "realtime-notification-center",
      "collaborative-notes-app",
      "multiplayer-quiz-app",
      "live-polling-system",
      "realtime-kanban-board",
      "customer-support-dashboard",
      "stock-monitoring-dashboard",
      "realtime-queue-monitor",
      "live-auction-platform",
    ],
  },
  5: {
    title: "Section 5: SaaS-Oriented Projects",
    tags: ["saas", "billing", "multi-tenant", "phase-3"],
    mode: "learning",
    projects: [
      "invoice-saas",
      "subscription-billing-platform",
      "project-management-saas",
      "team-collaboration-app",
      "time-tracking-saas",
      "appointment-booking-saas",
      "social-media-scheduler",
      "file-sharing-saas",
      "resume-builder-saas",
      "form-builder-saas",
    ],
  },
  6: {
    title: "Section 6: E-Commerce Systems",
    tags: ["ecommerce", "marketplace", "pos", "phase-3"],
    mode: "learning",
    projects: [
      "toko-online-lengkap",
      "multi-vendor-marketplace",
      "pos-system",
      "digital-product-marketplace",
      "food-ordering-app",
      "flash-sale-platform",
      "membership-ecommerce",
      "dropshipping-dashboard",
      "affiliate-tracking-system",
      "warehouse-management-app",
    ],
  },
  7: {
    title: "Section 7: Advanced Livewire Components",
    tags: ["ui", "components", "alpine", "phase-2"],
    mode: "efficient",
    projects: [
      "drag-and-drop-page-builder",
      "kanban-drag-and-drop",
      "dynamic-form-generator",
      "reusable-datatable-package",
      "nested-comments-system",
      "dynamic-filtering-engine",
      "realtime-search-engine",
      "infinite-scrolling-feed",
      "media-uploader-with-preview",
      "spreadsheet-like-editor",
    ],
  },
  8: {
    title: "Section 8: API & Integration Heavy",
    tags: ["api", "integration", "webhooks", "phase-3"],
    mode: "learning",
    projects: [
      "payment-gateway-integration-platform",
      "email-campaign-manager",
      "whatsapp-gateway-dashboard",
      "sms-broadcast-platform",
      "weather-dashboard-api",
      "cryptocurrency-tracker",
      "ai-chatbot-dashboard",
      "openai-content-generator",
      "social-media-analytics-aggregator",
      "logistics-tracking-system",
    ],
  },
  9: {
    title: "Section 9: Enterprise-Level Architectures",
    tags: ["enterprise", "hr", "school", "hospital", "phase-4"],
    mode: "learning",
    projects: [
      "hr-management-system",
      "school-management-system",
      "hospital-management-system",
      "manufacturing-workflow-app",
      "procurement-management-app",
      "legal-document-workflow",
      "enterprise-approval-workflow",
      "internal-ticketing-system",
      "corporate-knowledge-base",
      "enterprise-document-management",
    ],
  },
  10: {
    title: "Section 10: Expert-Level TALL Stack Challenges",
    tags: ["expert", "architecture", "ddd", "event-sourcing", "phase-4"],
    mode: "learning",
    projects: [
      "multi-tenant-saas-architecture",
      "event-sourcing-implementation",
      "cqrs-dashboard-system",
      "laravel-package-generator",
      "custom-livewire-component-library",
      "full-websocket-collaboration-suite",
      "headless-cms-with-livewire-admin",
      "workflow-automation-engine",
      "visual-automation-builder",
      "ai-powered-productivity-platform",
    ],
  },
};
