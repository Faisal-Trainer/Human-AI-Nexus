/**
 * Designer - Design Reasoning Machine.
 * Codifies NEXUS_UI-COLOR.MD & NEXUS_DESIGN-TASTE-FRONTEND.MD:
 *  - Domain-aware palette presets (light + separate dark palette + semantic tokens)
 *  - WCAG 2.1 relative luminance & contrast validation (4.5:1 text, 3:1 UI)
 *  - Deterministic palette normalization & contrast auto-adjustment
 */

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function normalizeHex(hex) {
    if (typeof hex !== 'string') return null;
    const trimmed = hex.trim();
    if (!HEX_RE.test(trimmed)) return null;
    if (trimmed.length === 4) {
        const [, r, g, b] = trimmed;
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return trimmed.toLowerCase();
}

function parseHex(hex) {
    const norm = normalizeHex(hex);
    if (!norm) return null;
    return {
        r: parseInt(norm.slice(1, 3), 16),
        g: parseInt(norm.slice(3, 5), 16),
        b: parseInt(norm.slice(5, 7), 16)
    };
}

function toHex({ r, g, b }) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const h = (v) => clamp(v).toString(16).padStart(2, '0');
    return `#${h(r)}${h(g)}${h(b)}`;
}

function relativeLuminance(hex) {
    const rgb = parseHex(hex);
    if (!rgb) return null;
    const channel = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function contrastRatio(hexA, hexB) {
    const lumA = relativeLuminance(hexA);
    const lumB = relativeLuminance(hexB);
    if (lumA === null || lumB === null) return 0;
    const lighter = Math.max(lumA, lumB);
    const darker = Math.min(lumA, lumB);
    return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Adjusts fgHex toward black (if bg is light) or white (if bg is dark)
 * until contrastRatio(fg, bg) >= minRatio.
 */
function ensureContrast(fgHex, bgHex, minRatio = 4.5) {
    const fg = parseHex(fgHex);
    const bgLum = relativeLuminance(bgHex);
    if (!fg || bgLum === null) return normalizeHex(fgHex) || '#0f172a';

    const current = contrastRatio(fgHex, bgHex);
    if (current >= minRatio) return normalizeHex(fgHex);

    const target = bgLum > 0.179 ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
    for (let step = 1; step <= 20; step++) {
        const t = step / 20;
        const candidate = toHex({
            r: fg.r + (target.r - fg.r) * t,
            g: fg.g + (target.g - fg.g) * t,
            b: fg.b + (target.b - fg.b) * t
        });
        if (contrastRatio(candidate, bgHex) >= minRatio) {
            return candidate;
        }
    }
    return toHex(target);
}

const DEFAULT_SEMANTIC = {
    success: '#15803d',
    warning: '#b45309',
    danger: '#b91c1c',
    info: '#0369a1'
};

const INDUSTRY_STYLES = {
    B2B_SAAS: {
        look: 'Minimalism / Bento',
        neutralFamily: 'slate',
        fonts: ['Inter', 'Roboto'],
        light: {
            primary: '#2563eb',
            secondary: '#475569',
            accent: '#0284c7',
            background: '#f8fafc',
            surface: '#ffffff',
            foreground: '#0f172a',
            muted: '#475569'
        },
        dark: {
            primary: '#60a5fa',
            secondary: '#94a3b8',
            accent: '#38bdf8',
            background: '#0f172a',
            surface: '#1e293b',
            foreground: '#f8fafc',
            muted: '#cbd5e1'
        },
        semantic: DEFAULT_SEMANTIC
    },
    FINTECH: {
        look: 'Crisp Ledger / High-Trust',
        neutralFamily: 'zinc',
        fonts: ['Outfit', 'Inter'],
        light: {
            primary: '#0f766e',
            secondary: '#52525b',
            accent: '#d97706',
            background: '#fafafa',
            surface: '#ffffff',
            foreground: '#18181b',
            muted: '#52525b'
        },
        dark: {
            primary: '#2dd4bf',
            secondary: '#a1a1aa',
            accent: '#fbbf24',
            background: '#09090b',
            surface: '#18181b',
            foreground: '#fafafa',
            muted: '#d4d4d8'
        },
        semantic: DEFAULT_SEMANTIC
    },
    HEALTHCARE: {
        look: 'Soft UI / Calm Clinical',
        neutralFamily: 'slate',
        fonts: ['Plus Jakarta Sans', 'Inter'],
        light: {
            primary: '#0284c7',
            secondary: '#475569',
            accent: '#0d9488',
            background: '#f0f9ff',
            surface: '#ffffff',
            foreground: '#082f49',
            muted: '#475569'
        },
        dark: {
            primary: '#38bdf8',
            secondary: '#94a3b8',
            accent: '#2dd4bf',
            background: '#082f49',
            surface: '#0c4a6e',
            foreground: '#f0f9ff',
            muted: '#bae6fd'
        },
        semantic: DEFAULT_SEMANTIC
    },
    ECOMMERCE: {
        look: 'Editorial / Product-First',
        neutralFamily: 'stone',
        fonts: ['Plus Jakarta Sans', 'Inter'],
        light: {
            primary: '#1c1917',
            secondary: '#57534e',
            accent: '#c2410c',
            background: '#fafaf9',
            surface: '#ffffff',
            foreground: '#1c1917',
            muted: '#57534e'
        },
        dark: {
            primary: '#f5f5f4',
            secondary: '#a8a29e',
            accent: '#fb923c',
            background: '#1c1917',
            surface: '#292524',
            foreground: '#fafaf9',
            muted: '#d6d3d1'
        },
        semantic: DEFAULT_SEMANTIC
    },
    EDUCATION: {
        look: 'Structured / Friendly Clarity',
        neutralFamily: 'slate',
        fonts: ['Plus Jakarta Sans', 'Inter'],
        light: {
            primary: '#1d4ed8',
            secondary: '#475569',
            accent: '#059669',
            background: '#f8fafc',
            surface: '#ffffff',
            foreground: '#0f172a',
            muted: '#475569'
        },
        dark: {
            primary: '#60a5fa',
            secondary: '#94a3b8',
            accent: '#34d399',
            background: '#0f172a',
            surface: '#1e293b',
            foreground: '#f8fafc',
            muted: '#cbd5e1'
        },
        semantic: DEFAULT_SEMANTIC
    },
    PORTFOLIO: {
        look: 'Editorial Monochrome + Pop',
        neutralFamily: 'zinc',
        fonts: ['Space Grotesk', 'Inter'],
        light: {
            primary: '#18181b',
            secondary: '#52525b',
            accent: '#e11d48',
            background: '#ffffff',
            surface: '#f4f4f5',
            foreground: '#09090b',
            muted: '#52525b'
        },
        dark: {
            primary: '#fafafa',
            secondary: '#a1a1aa',
            accent: '#fb7185',
            background: '#09090b',
            surface: '#18181b',
            foreground: '#fafafa',
            muted: '#d4d4d8'
        },
        semantic: DEFAULT_SEMANTIC
    },
    PUBLIC_SECTOR: {
        look: 'Trust-First / High-Contrast Civic',
        neutralFamily: 'slate',
        fonts: ['Public Sans', 'Inter'],
        light: {
            primary: '#1e3a8a',
            secondary: '#334155',
            accent: '#0f766e',
            background: '#f8fafc',
            surface: '#ffffff',
            foreground: '#0f172a',
            muted: '#334155'
        },
        dark: {
            primary: '#93c5fd',
            secondary: '#cbd5e1',
            accent: '#5eead4',
            background: '#0f172a',
            surface: '#1e293b',
            foreground: '#f8fafc',
            muted: '#cbd5e1'
        },
        semantic: DEFAULT_SEMANTIC
    },
    DEVTOOLS: {
        look: 'Technical / Crisp Utility',
        neutralFamily: 'zinc',
        fonts: ['JetBrains Mono', 'Inter'],
        light: {
            primary: '#0369a1',
            secondary: '#52525b',
            accent: '#059669',
            background: '#fafafa',
            surface: '#ffffff',
            foreground: '#18181b',
            muted: '#52525b'
        },
        dark: {
            primary: '#38bdf8',
            secondary: '#a1a1aa',
            accent: '#34d399',
            background: '#09090b',
            surface: '#18181b',
            foreground: '#fafafa',
            muted: '#d4d4d8'
        },
        semantic: DEFAULT_SEMANTIC
    }
};

const INDUSTRY_KEYWORDS = [
    { key: 'FINTECH', re: /\b(fintech|bank|wallet|payment|invoice|expense|budget|ledger|crypto|tax|accounting)\b/i },
    { key: 'HEALTHCARE', re: /\b(health|clinic|patient|medical|doctor|hospital|pharmacy|wellness|telemed)\b/i },
    { key: 'ECOMMERCE', re: /\b(shop|store|cart|ecommerce|e-commerce|catalog|product|checkout|marketplace|retail|order)\b/i },
    { key: 'EDUCATION', re: /\b(edu|course|student|school|learn|quiz|lms|academy|tutor|classroom)\b/i },
    { key: 'PORTFOLIO', re: /\b(portfolio|blog|editorial|magazine|studio|agency|showcase|resume|cv)\b/i },
    { key: 'PUBLIC_SECTOR', re: /\b(gov|civic|public|citizen|permit|municipal|ministry|compliance)\b/i },
    { key: 'DEVTOOLS', re: /\b(api|cli|dev|shortener|url|monitor|log|metric|deploy|git|sandbox|webhook)\b/i }
];

class Designer {
    constructor() {
        this.styles = INDUSTRY_STYLES;
    }

    /**
     * Infer the closest industry preset from project name / README text.
     */
    inferIndustry(text = '') {
        if (typeof text !== 'string' || !text.trim()) return 'B2B_SAAS';
        for (const { key, re } of INDUSTRY_KEYWORDS) {
            if (re.test(text)) return key;
        }
        return 'B2B_SAAS';
    }

    /**
     * Get design recommendations based on industry (or free-text hint).
     */
    recommend(industryOrText = 'B2B_SAAS') {
        const raw = typeof industryOrText === 'string' ? industryOrText : 'B2B_SAAS';
        const normalized = raw.toUpperCase().replace(/[\s-]+/g, '_');
        const key = this.styles[normalized] ? normalized : this.inferIndustry(raw);
        const preset = this.styles[key] || this.styles.B2B_SAAS;
        return {
            industry: key,
            ...preset,
            palette: [preset.light.background, preset.light.primary, preset.light.surface]
        };
    }

    /**
     * Validate and normalize a color_palette object (e.g. from LLM blueprint)
     * against WCAG 2.1 contrast rules, filling missing/invalid tokens from
     * the domain preset.
     */
    validateAndNormalizePalette(inputPalette = {}, industryHint = 'B2B_SAAS') {
        const preset = this.recommend(industryHint);
        const base = preset.light;
        const raw = inputPalette && typeof inputPalette === 'object' ? inputPalette : {};
        const adjustments = [];

        const pick = (field) => {
            const norm = normalizeHex(raw[field]);
            if (norm) return norm;
            if (raw[field] !== undefined) {
                adjustments.push(`invalid ${field} (${raw[field]}) replaced with ${base[field]}`);
            }
            return base[field];
        };

        const background = pick('background');
        const surface = pick('surface');
        let foreground = pick('foreground');
        let muted = pick('muted');
        let primary = pick('primary');
        const secondary = pick('secondary');
        const accent = pick('accent');

        const fgBg = ensureContrast(foreground, background, 4.5);
        if (fgBg !== foreground) {
            adjustments.push(`foreground ${foreground} -> ${fgBg} for >=4.5:1 on background`);
            foreground = fgBg;
        }
        const fgSurf = ensureContrast(foreground, surface, 4.5);
        if (fgSurf !== foreground) {
            adjustments.push(`foreground ${foreground} -> ${fgSurf} for >=4.5:1 on surface`);
            foreground = fgSurf;
        }

        const mutedSurf = ensureContrast(muted, surface, 4.5);
        if (mutedSurf !== muted) {
            adjustments.push(`muted ${muted} -> ${mutedSurf} for >=4.5:1 on surface`);
            muted = mutedSurf;
        }

        const primarySurf = ensureContrast(primary, surface, 3.0);
        if (primarySurf !== primary) {
            adjustments.push(`primary ${primary} -> ${primarySurf} for >=3.0:1 UI contrast on surface`);
            primary = primarySurf;
        }

        const palette = {
            primary,
            secondary,
            accent,
            background,
            surface,
            foreground,
            muted
        };

        const dark = { ...preset.dark };
        const darkFg = ensureContrast(dark.foreground, dark.background, 4.5);
        dark.foreground = darkFg;

        return {
            industry: preset.industry,
            neutralFamily: preset.neutralFamily,
            palette,
            dark,
            semantic: { ...preset.semantic },
            adjustments,
            contrastReport: {
                foregroundOnBackground: Number(contrastRatio(foreground, background).toFixed(2)),
                foregroundOnSurface: Number(contrastRatio(foreground, surface).toFixed(2)),
                primaryOnSurface: Number(contrastRatio(primary, surface).toFixed(2)),
                darkForegroundOnBackground: Number(contrastRatio(dark.foreground, dark.background).toFixed(2))
            }
        };
    }
}

Designer.normalizeHex = normalizeHex;
Designer.contrastRatio = contrastRatio;
Designer.ensureContrast = ensureContrast;

module.exports = Designer;
