/**
 * @jest-environment node
 */
/**
 * Token contrast (redesign DIRECTION §4.9): every text colour token keeps WCAG AA (4.5:1) on the
 * surfaces it is used on, in every theme and mode. Reads www/css/variables.css (Modern Minimal, the
 * base of every theme), resolves var() chains and composites translucent fills over the surface.
 * The E2E axe checks stay the gate for the rendered pages.
 */
const fs = require('fs');
const path = require('path');

const WWW = path.join(__dirname, '..', '..', 'www');
const CSS = fs.readFileSync(path.join(WWW, 'css', 'variables.css'), 'utf8');

/** Rule blocks on screen: @media screen is unwrapped, other @media blocks (print) are dropped. */
function screenBlocks(css) {
    let src = css.replace(/\/\*[\s\S]*?\*\//g, '');
    let out = '';
    let i = 0;
    const re = /@media([^{]*)\{/g;
    let m;
    while ((m = re.exec(src))) {
        out += src.slice(i, m.index);
        let depth = 1;
        let j = m.index + m[0].length;
        while (j < src.length && depth) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
        if (/^\s*screen\s*$/.test(m[1])) out += src.slice(m.index + m[0].length, j - 1);
        i = j;
        re.lastIndex = j;
    }
    src = out + src.slice(i);
    return [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((b) => ({
        selectors: b[1].split(',').map((s) => s.trim()),
        decl: Object.fromEntries([...b[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()])),
    }));
}

const blocks = screenBlocks(CSS);
const pick = (test) => Object.assign({}, ...blocks.filter((b) => b.selectors.some(test)).map((b) => b.decl));
const BASE = {
    light: pick((s) => s === '[data-theme]'),
    dark: { ...pick((s) => s === '[data-theme]'), ...pick((s) => s === '[data-mode="dark"]') },
};
const KINDS = Object.fromEntries([...fs.readFileSync(path.join(WWW, 'js', 'ui', 'themes.js'), 'utf8')
    .matchAll(/\{\s*id:\s*'([\w-]+)',\s*kind:\s*'(\w+)'/g)].map((m) => [m[1], m[2]]));

/** A theme's tokens in a mode: Modern's base for that mode, then the theme's own blocks for it. */
function themeTokens(id, mode) {
    if (id === 'modern') return BASE[mode];
    const own = screenBlocks(fs.readFileSync(path.join(WWW, 'css', 'themes', `${id}.css`), 'utf8'));
    const take = (sel) => Object.assign({}, ...own.filter((b) => b.selectors.includes(sel)).map((b) => b.decl));
    const t = `[data-theme="${id}"]`;
    return mode === 'dark'
        ? { ...BASE.dark, ...take(t), ...take(`${t}[data-mode="dark"]`) }
        : { ...BASE.light, ...take(t), ...take(`${t}:not([data-mode="dark"])`) };
}

const TOKENS = Object.fromEntries(Object.entries(KINDS).flatMap(([id, kind]) =>
    (kind === 'dark' ? ['dark'] : ['light', 'dark']).map((mode) => [`${id} ${mode}`, themeTokens(id, mode)])));

function resolve(t, v, depth = 0) {
    if (v == null || depth > 12) return v;
    return v.replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, n, fb) => resolve(t, t[n] != null ? t[n] : fb, depth + 1));
}
function rgba(s) {
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s || '');
    if (m) {
        let h = m[1];
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1);
    }
    m = /^rgba?\(([^)]+)\)$/.exec(s || '');
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    return [p[0], p[1], p[2], p[3] == null ? 1 : p[3]];
}
const over = (fg, bg) => [0, 1, 2].map((k) => fg[k] * fg[3] + bg[k] * (1 - fg[3])).concat(1);
const lum = (c) => {
    const v = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** A token's colour; `name@under` composites a translucent token over another. */
function colour(t, name) {
    const [n, under] = name.split('@');
    const c = name === '#fff' ? [255, 255, 255, 1] : rgba(resolve(t, t[`--${n}`]));
    if (!c) throw new Error(`--${n} is not a colour: ${resolve(t, t[`--${n}`])}`);
    return c[3] < 1 ? over(c, colour(t, under || 'surface')) : c;
}

const PAIRS = [
    ['ink', 'bg'], ['ink', 'surface'], ['ink-2', 'bg'], ['ink-2', 'surface'], ['ink-2', 'surface-2'],
    ['ink-3', 'bg'], ['ink-3', 'surface'], ['ink-3', 'surface-2'], ['ink-placeholder', 'input-bg'],
    // A floating field label (.field-float) is half on the field, half on the page or panel behind it
    ['ink-2', 'input-bg'], ['ink-2', 'panel-bg'], ['accent-text', 'input-bg'], ['accent-text', 'panel-bg'],
    ['accent-text', 'bg'], ['accent-text', 'surface'], ['accent-text', 'surface-2'], ['accent-text', 'accent-soft@surface'],
    ['on-accent', 'accent'], ['on-accent-strong', 'accent-strong'], ['btn-primary-ink', 'btn-primary-bg'],
    ['btn-sale-ink', 'btn-sale-bg'], ['on-mode-wholesale', 'mode-wholesale'], ['btn-danger-ink', 'btn-danger-bg'],
    ['positive', 'surface'], ['positive', 'bg'], ['positive', 'positive-soft@surface'],
    ['negative', 'surface'], ['negative', 'bg'], ['negative', 'negative-soft@surface'],
    ['warning', 'surface'], ['warning', 'warning-soft@surface'],
    ['info', 'surface'], ['info', 'info-soft@surface'],
    ['on-caution-soft', 'caution-soft@surface'], ['toast-ink', 'toast-bg'],
    // The chosen segment's words on its fill
    ['seg-on-fill-ink', 'seg-on@seg-track'],
    // The same ink marks the chosen underline tab (on the page or a panel) and the chosen chip
    ['seg-on-ink', 'bg'], ['seg-on-ink', 'surface'], ['seg-on-ink', 'accent-soft@surface'],
    // The sign-in header
    ['auth-head-ink', 'auth-head-bg'],
    // The phone tab bar's chosen page: its label on the bar
    ['nav-on-ink', 'bar-bg'],
];

const EDGES = [
    // The chosen tab's icon on its round (a round of the bar's colour shows nothing)
    ['nav-on-icon', 'nav-on-bg@bar-bg'],
    ['line-control', 'bg'], ['line-control', 'surface'],
    ['input-border', 'input-bg'], ['input-border', 'panel-bg'], ['input-border', 'bg'],
    ['seg-on-line', 'seg-track'], ['seg-on-line', 'seg-on@seg-track'],
    // The bill forms' WhatsApp toggle when ON (D-133): its icon on the green, the green on the card
    ['on-wa-fill', 'wa-fill'], ['wa-fill', 'panel-bg'], ['wa-fill', 'surface'], ['wa-fill', 'bg'],
];

/** The last colour in a box-shadow list (the outer ring of --focus). */
function lastColour(v) {
    const all = [...String(v || '').matchAll(/#[0-9a-f]{3,8}\b|rgba?\([^)]+\)/gi)].map((m) => m[0]);
    return all.length ? rgba(all[all.length - 1]) : null;
}

describe.each(Object.keys(TOKENS))('%s', (name) => {
    const t = TOKENS[name];

    test('has the semantic tokens', () => {
        for (const n of ['bg', 'surface', 'surface-2', 'ink', 'ink-2', 'ink-3', 'accent', 'accent-text', 'positive', 'negative', 'warning', 'info']) {
            expect(rgba(resolve(t, t[`--${n}`]))).not.toBeNull();
        }
    });

    test.each(PAIRS)('%s on %s is at least 4.5:1', (fg, bg) => {
        const bgc = colour(t, bg);
        const fgc = fg === '#fff' ? [255, 255, 255, 1] : colour(t, `${fg}@${bg.split('@')[0]}`);
        expect(Number(ratio(fgc, bgc).toFixed(2))).toBeGreaterThanOrEqual(4.5);
    });

    // WCAG 1.4.11 (U-16): what shows a control's edge, the chosen segment and the focus ring is 3:1 on what is behind it
    test.each(EDGES)('%s on %s is at least 3:1', (fg, bg) => {
        const bgc = colour(t, bg);
        // A chosen segment with no edge (Aadhat's gradient) shows by its fill instead: the fill at 3:1 on the track
        if (fg === 'seg-on-line' && bg === 'seg-on@seg-track' && /^(none|0 0 #0000)$/.test(String(resolve(t, t['--seg-on-ring'])).trim())) {
            expect(Number(ratio(bgc, colour(t, 'seg-track')).toFixed(2))).toBeGreaterThanOrEqual(3);
            return;
        }
        expect(Number(ratio(colour(t, `${fg}@${bg.split('@')[0]}`), bgc).toFixed(2))).toBeGreaterThanOrEqual(3);
    });

    // Text on a fill a theme may paint as a gradient (D-106: Aadhat's app bar, main button, chosen segment): 4.5:1 on each of its colours
    test.each([
        ['appbar-ink', 'appbar-bg'], ['appbar-ink-2', 'appbar-bg'],
        ['btn-primary-ink', 'btn-primary-image'], ['seg-on-fill-ink', 'seg-on-image'],
    ])('%s on every colour of %s is at least 4.5:1', (fg, fill) => {
        const value = String(resolve(t, t[`--${fill}`])).trim();
        if (value === 'none') return;
        const stops = [...value.matchAll(/#[0-9a-f]{6}\b|rgba?\([^)]+\)/gi)].map((m) => rgba(m[0]));
        expect(stops.length).toBeGreaterThan(0);
        const ink = colour(t, fg);
        for (const stop of stops) expect(Number(ratio(ink, stop[3] < 1 ? over(stop, colour(t, 'bg')) : stop).toFixed(2))).toBeGreaterThanOrEqual(4.5);
    });

    // Dues groups (D-114): a party row's strip (3:1, WCAG 1.4.11) and its "oldest N days" text (4.5:1) in the
    // group colour, on the row's panel and on the page: Recent --positive, 1–3 months --warning, Long pending --negative
    test.each(['positive', 'warning', 'negative'])('the dues-group colour %s on a party row: strip 3:1, age text 4.5:1', (tone) => {
        for (const bg of ['panel-bg', 'surface', 'bg']) {
            const bgc = colour(t, bg);
            const r = Number(ratio(colour(t, `${tone}@${bg}`), bgc).toFixed(2));
            expect(r).toBeGreaterThanOrEqual(4.5);
        }
    });

    test('the browser / status bar colour is a #rrggbb hex', () => {
        expect(String(resolve(t, t['--status-bar'])).trim()).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test.each(['bg', 'surface', 'surface-2', 'panel-bg'])('the focus ring on %s is at least 3:1', (bg) => {
        const ring = lastColour(resolve(t, t['--focus']));
        expect(ring).not.toBeNull();
        const bgc = colour(t, bg);
        const c = ring[3] < 1 ? over(ring, bgc) : ring;
        expect(Number(ratio(c, bgc).toFixed(2))).toBeGreaterThanOrEqual(3);
    });

    // A gradient page (--page-bg: Mist, Navy): text on the page keeps 4.5:1 on each of its colours, not only on --bg
    test('text on a gradient page is at least 4.5:1 on every stop', () => {
        const page = String(resolve(t, t['--page-bg']));
        if (!/gradient/.test(page)) return;
        const stops = [...page.matchAll(/#[0-9a-f]{6}\b|rgba?\([^)]+\)/gi)].map((m) => rgba(m[0]));
        expect(stops.length).toBeGreaterThan(1);
        const low = [];
        for (const stop of stops) {
            for (const n of ['ink', 'ink-2', 'ink-3', 'accent-text', 'positive', 'negative', 'warning', 'info']) {
                const c = colour(t, n);
                const r = Number(ratio(c, stop).toFixed(2));
                if (r < 4.5) low.push(`${n} on rgb(${stop.slice(0, 3)}): ${r}`);
            }
        }
        expect(low).toEqual([]);
    });

    test('a card stands out from the page: its edge or its fill at 1.3:1, or a shadow', () => {
        const bg = colour(t, 'bg');
        const border = rgba(resolve(t, t['--panel-border'])) || [0, 0, 0, 0];
        const edge = ratio(border[3] < 1 ? over(border, bg) : border, bg);
        const fill = ratio(colour(t, 'panel-bg@bg'), bg);
        const shadow = !/^(none|0 0 #0000)$/.test(String(resolve(t, t['--panel-shadow'])).trim());
        expect(Math.max(edge, fill) >= 1.3 || shadow).toBe(true);
    });
});

test('printing uses the light values: the dark tokens are screen-only', () => {
    expect(BASE.dark['--bg']).not.toBe(BASE.light['--bg']);
    expect(blocks.filter((b) => b.selectors.includes('[data-mode="dark"]')).length).toBeGreaterThan(0);
    const printOnly = CSS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media\s+screen\s*\{[\s\S]*?\n\}/g, '');
    expect(printOnly).not.toMatch(/\[data-mode="dark"\]\s*[,{]/);
});
