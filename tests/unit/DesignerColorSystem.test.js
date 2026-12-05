const test = require("node:test");
const assert = require("node:assert/strict");
const Designer = require("../../agent/tools/Designer");
const {
  ensureDesignTokensCss,
  DESIGN_TOKENS_MARKER,
} = require("../../agent/core/guards/views");
const uxEngineer = require("../../agent/tools/scanners/ux-engineer");

test("Designer infers industry from project description and returns light/dark/semantic palettes", () => {
  const designer = new Designer();

  const fintech = designer.recommend("Acme Invoice & Expense Tracker");
  assert.equal(fintech.industry, "FINTECH");
  assert.ok(fintech.light.primary);
  assert.ok(fintech.dark.background);
  assert.ok(fintech.semantic.success);
  assert.equal(fintech.palette.length, 3);

  const ecom = designer.recommend("Boutique Online Store & Cart");
  assert.equal(ecom.industry, "ECOMMERCE");
  assert.equal(ecom.neutralFamily, "stone");
});

test("Designer.validateAndNormalizePalette enforces WCAG 4.5:1 text contrast and fixes invalid hex", () => {
  const designer = new Designer();
  const result = designer.validateAndNormalizePalette(
    {
      primary: "#e2e8f0", // too light on #ffffff surface (<3:1)
      secondary: "not-a-hex",
      accent: "#0284c7",
      background: "#ffffff",
      surface: "#ffffff",
      foreground: "#cbd5e1", // too light on #ffffff (<4.5:1)
    },
    "FINTECH",
  );

  assert.ok(result.adjustments.length >= 2);
  assert.ok(result.contrastReport.foregroundOnBackground >= 4.5);
  assert.ok(result.contrastReport.foregroundOnSurface >= 4.5);
  assert.ok(result.contrastReport.primaryOnSurface >= 3.0);
  assert.ok(result.contrastReport.darkForegroundOnBackground >= 4.5);
  assert.match(result.palette.secondary, /^#[0-9a-f]{6}$/);
});

test("ensureDesignTokensCss injects :root and .dark CSS variables idempotently", () => {
  const baseCss = '@import "tailwindcss";\n';
  const designSystem = {
    industry: "HEALTHCARE",
    color_palette: {
      primary: "#0284c7",
      secondary: "#475569",
      accent: "#0d9488",
      background: "#f0f9ff",
      surface: "#ffffff",
      foreground: "#082f49",
    },
  };

  const once = ensureDesignTokensCss(baseCss, designSystem);
  assert.ok(once.includes(DESIGN_TOKENS_MARKER));
  assert.ok(once.includes("--nexus-primary: #0284c7;"));
  assert.ok(once.includes(".dark {"));

  const twice = ensureDesignTokensCss(once, designSystem);
  assert.equal(twice, once);
});

test("ux-engineer detects mixed neutral temperature and inconsistent accent hues", () => {
  const mixed = uxEngineer.detectNeutralTemperature(
    '<div class="bg-slate-50 border-stone-200"></div>',
  );
  assert.equal(mixed.cool, true);
  assert.equal(mixed.warm, true);

  const hues = uxEngineer.collectAccentHues(
    '<button class="bg-indigo-600 text-rose-500 border-teal-400">Go</button>',
  );
  assert.equal(hues.size, 3);
});
