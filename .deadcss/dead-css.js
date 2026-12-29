#!/usr/bin/env node
// Dead-selector finder. Usage: node .deadcss/dead-css.js [--apply] [--json=out.json] file.css ...
// A selector is dead when one of its classes/ids (outside :not/:is/:where/:has) is never
// referenced as a whole token in www/ html/js (vendor excluded) or tests/e2e, and does not
// start/end with a dynamically built prefix/suffix.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const JSON_OUT = (args.find((a) => a.startsWith('--json=')) || '').slice(7);
const files = args.filter((a) => !a.startsWith('--'));

const corpusFiles = execSync('git ls-files www tests/e2e', { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => /\.(html|js|mjs|ts|json|webmanifest)$/.test(f) && !f.startsWith('www/vendor/'));
const corpusByFile = corpusFiles.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]);
const tokenFiles = new Map();
for (const [f, src] of corpusByFile) {
    for (const t of new Set(src.match(/[A-Za-z_][\w-]*/g) || [])) {
        if (!tokenFiles.has(t)) tokenFiles.set(t, []);
        tokenFiles.get(t).push(f);
    }
}
const prefixes = new Set();
const suffixes = new Set();
const CLASS_CTX = /(?:class\s*=\s*\\?["'`][^"'`>]*|className\s*\+?=\s*[^;\n]*|classList\.\w+\([^)]*)$/;
const keepPrefix = (src, m) => /[-_]/.test(m[1]) || CLASS_CTX.test(src.slice(Math.max(0, m.index - 200), m.index));
for (const [f, src] of corpusByFile) {
    if (!f.startsWith('www/') || f.includes('__tests__')) continue;
    for (const m of src.matchAll(/([A-Za-z_][\w-]*)\$\{/g)) if (keepPrefix(src, m)) prefixes.add(m[1]);
    for (const m of src.matchAll(/['"`]([A-Za-z_][\w-]*)['"`]\s*\+/g)) if (keepPrefix(src, m)) prefixes.add(m[1]);
    for (const m of src.matchAll(/\}(-[\w-]+)/g)) suffixes.add(m[1]);
    for (const m of src.matchAll(/\+\s*['"`](-[\w-]+)['"`]/g)) suffixes.add(m[1]);
}
const usablePrefixes = [...prefixes];

// Tokens whose only uses are not class names (checked by hand): 'item-report' is an export filename in ask.js.
const NOT_CLASS_REFS = new Set(['item-report']);

function refOf(name) {
    if (tokenFiles.has(name) && !NOT_CLASS_REFS.has(name)) return { live: true, why: tokenFiles.get(name).slice(0, 3).join(' ') };
    // A bare word prefix (class="h${level}") only extends to a number; `i${size ? ' x' : ''}` is the class "i".
    const p = usablePrefixes.find((px) => name.startsWith(px) && name !== px && (/[-_]$/.test(px) || /^\d+$/.test(name.slice(px.length)) || /-[a-z0-9]*$/i.test(px)));
    if (p) return { live: true, why: `prefix ${p}\${}` };
    const s = [...suffixes].find((sx) => name.endsWith(sx) && name !== sx);
    if (s) return { live: true, why: `suffix \${}${s}` };
    return { live: false, why: '' };
}

function stripFunctional(sel) {
    let out = '';
    let i = 0;
    while (i < sel.length) {
        const m = /^:(not|is|where|has|matches|-webkit-any)\(/.exec(sel.slice(i));
        if (m) {
            let depth = 0;
            let j = i + m[0].length - 1;
            for (; j < sel.length; j++) {
                if (sel[j] === '(') depth++;
                else if (sel[j] === ')' && --depth === 0) break;
            }
            i = j + 1;
            continue;
        }
        out += sel[i++];
    }
    return out.replace(/\[[^\]]*\]/g, '');
}

function names(sel) {
    const s = stripFunctional(sel);
    return [...s.matchAll(/([.#])(-?[A-Za-z_][\w-]*)/g)].map((m) => ({ kind: m[1], name: m[2] }));
}

function splitTop(selText) {
    const parts = [];
    let depth = 0, cur = '';
    for (const ch of selText) {
        if (ch === '(' || ch === '[') depth++;
        if (ch === ')' || ch === ']') depth--;
        if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    return parts;
}

function skipString(src, j) {
    const q = src[j];
    j++;
    while (j < src.length && src[j] !== q) { if (src[j] === '\\') j++; j++; }
    return j + 1;
}

function parse(src, from = 0, to = src.length) {
    const nodes = [];
    let i = from;
    let segStart = from;
    while (i < to) {
        if (src.startsWith('/*', i)) { i = src.indexOf('*/', i + 2) + 2; continue; }
        const ch = src[i];
        if (ch === '"' || ch === "'") { i = skipString(src, i); continue; }
        if (ch === ';') { segStart = i + 1; i++; continue; }
        if (ch === '{') {
            let depth = 1, j = i + 1;
            while (j < to && depth) {
                if (src.startsWith('/*', j)) { j = src.indexOf('*/', j + 2) + 2; continue; }
                if (src[j] === '"' || src[j] === "'") { j = skipString(src, j); continue; }
                if (src[j] === '{') depth++;
                else if (src[j] === '}') depth--;
                j++;
            }
            const close = j - 1;
            const head = src.slice(segStart, i).replace(/\/\*[\s\S]*?\*\//g, '').trim();
            const node = { segStart, open: i, close, head };
            if (head.startsWith('@')) {
                node.atrule = head;
                if (/^@(media|supports|layer|container)/.test(head)) node.children = parse(src, i + 1, close);
            }
            nodes.push(node);
            i = close + 1;
            segStart = i;
            continue;
        }
        if (ch === '}') segStart = i + 1;
        i++;
    }
    return nodes;
}

const report = {};
for (const file of files) {
    const abs = path.resolve(ROOT, file);
    const src = fs.readFileSync(abs, 'utf8');
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
    const entries = [];
    const edits = [];
    const visit = (nodes, ctx) => {
        for (const n of nodes) {
            if (n.atrule) {
                if (n.children) {
                    const before = edits.length;
                    visit(n.children, n.atrule);
                    if (n.children.length && n.children.every((c) => c.dead)) {
                        edits.splice(before);
                        n.dead = true;
                        edits.push({ node: n, text: null });
                    }
                }
                continue;
            }
            const verdicts = splitTop(n.head).map((p) => {
                const sel = p.trim();
                const refs = names(sel).map((x) => ({ ...x, ...refOf(x.name) }));
                const deadBy = refs.filter((r) => !r.live).map((r) => r.kind + r.name);
                return { sel, dead: deadBy.length > 0, deadBy, refs };
            });
            for (const v of verdicts) {
                entries.push({ ctx, selector: v.sel, dead: v.dead, deadBy: v.deadBy, refs: v.refs.filter((r) => r.live).map((r) => `${r.kind}${r.name}: ${r.why}`) });
            }
            const nDead = verdicts.filter((v) => v.dead).length;
            if (nDead === verdicts.length) { n.dead = true; edits.push({ node: n, text: null }); }
            else if (nDead) {
                const multiline = /\n/.test(n.head);
                const indent = (n.head.match(/\n([ \t]*)\S/) || [, ''])[1];
                const kept = verdicts.filter((v) => !v.dead).map((v) => v.sel).join(multiline ? `,\n${indent}` : ', ');
                edits.push({ node: n, text: kept });
            }
        }
    };
    visit(parse(src), '');
    report[rel] = {
        selectors: entries.length,
        dead: entries.filter((e) => e.dead).length,
        deadSelectors: entries.filter((e) => e.dead).map((e) => `${e.ctx ? e.ctx + ' ' : ''}${e.selector}  [unreferenced: ${e.deadBy.join(' ')}]`),
        liveSelectors: entries.filter((e) => !e.dead).map((e) => `${e.selector}  <= ${e.refs.join('; ') || 'no class/id'}`),
    };
    if (APPLY && edits.length) {
        const EOL = src.includes('\r\n') ? '\r\n' : '\n';
        const isHeader = (c) => /-{3,}|={3,}/.test(c);
        const headers = new Set();
        let out = src;
        for (const e of edits.slice().sort((a, b) => b.node.open - a.node.open)) {
            const n = e.node;
            const headRaw = out.slice(n.segStart, n.open);
            const lead = headRaw.match(/^\s*(?:\/\*[\s\S]*?\*\/\s*)*/)[0];
            if (e.text === null) {
                // Keep section-header comments; drop the rule's own comments after the last header.
                let keep = 0;
                for (const c of lead.matchAll(/\/\*[\s\S]*?\*\//g)) if (isHeader(c[0])) { keep = c.index + c[0].length; headers.add(c[0]); }
                let start = n.segStart + keep;
                start += out.slice(start).match(/^\s*/)[0].length;
                const lineStart = out.lastIndexOf('\n', start - 1) + 1;
                if (/^[ \t]*$/.test(out.slice(lineStart, start))) start = lineStart;
                let end = n.close + 1;
                const after = out.slice(end).match(/^[ \t]*\r?\n/);
                if (after) end += after[0].length;
                const blankBefore = /\n[ \t]*\r?\n$/.test(out.slice(0, start)) || start === 0;
                const blankAfter = out.slice(end).match(/^[ \t]*\r?\n/);
                if (blankBefore && blankAfter) end += blankAfter[0].length;
                else if (blankBefore && /^[ \t]*\}/.test(out.slice(end))) start = out.lastIndexOf('\n', start - 2) + 1;
                out = out.slice(0, start) + out.slice(end);
            } else {
                const multiline = /\n/.test(n.head);
                const indent = (n.head.match(/\n([ \t]*)\S/) || [, ''])[1];
                const text = e.text.split(/,\r?\n[ \t]*/).join(`,${EOL}${indent}`);
                const trail = headRaw.match(/\s*$/)[0];
                out = out.slice(0, n.segStart) + lead + (multiline ? text : e.text) + trail + out.slice(n.open);
            }
        }
        // A section header whose rules are all gone is followed by another header, a } or the end.
        for (const h of headers) {
            const i = out.indexOf(h);
            if (i < 0) continue;
            const rest = out.slice(i + h.length);
            const next = rest.match(/^\s*(\/\*[\s\S]*?\*\/|\}|$)/);
            if (next && (next[1] === '}' || next[1] === '' || isHeader(next[1]))) {
                const lineStart = out.lastIndexOf('\n', i - 1) + 1;
                let end = i + h.length + (rest.match(/^[ \t]*\r?\n(?:[ \t]*\r?\n)?/) || [''])[0].length;
                out = out.slice(0, lineStart) + out.slice(end);
            }
        }
        fs.writeFileSync(abs, out);
    }
}

if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(report, null, 2));
for (const [f, r] of Object.entries(report)) console.log(`${f}: ${r.dead}/${r.selectors} dead`);
console.error(`prefixes: ${usablePrefixes.length}, suffixes: ${suffixes.size}`);
