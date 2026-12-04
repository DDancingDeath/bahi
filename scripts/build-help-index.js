#!/usr/bin/env node
/**
 * Builds the owner-guide search index Ask's AI uses for app-help questions ("how do I record a due
 * payment?", "stock kaise set karein?"): the public page docs docs/pages/*.md and *.hi.md cut into
 * short sections (heading + paragraph), markdown removed, into www/js/data/help-index.json (data,
 * fetched only when the AI asks a question; JSON so the source guards don't scan it as code). Not a bundler: one generated
 * data file, committed, kept in step by `--check` (tests/ci/help-index.test.js).
 *
 *   node scripts/build-help-index.js          # write www/js/data/help-index.json
 *   node scripts/build-help-index.js --check  # exit 1 when it is out of date
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PAGES = path.join(ROOT, 'docs', 'pages');
const OUT = path.join(ROOT, 'www', 'js', 'data', 'help-index.json');
const MAX = 700;

/** Markdown → plain text (links keep their words; code, emphasis and tables flattened). */
function plain(md) {
    return md
        .replace(/!\[[^\]]*]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/\*\*|__|\*/g, '')
        .replace(/^\s*[-*+]\s+/gm, '')
        .replace(/^\s*\|?\s*-{3,}.*$/gm, '')
        .replace(/\|/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** One page file → sections {p, l, t, x}. */
function sections(file, md) {
    const lang = file.endsWith('.hi.md') ? 'hi' : 'en';
    const page = file.replace(/(\.hi)?\.md$/, '');
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    let title = plain((lines.find(l => /^#\s/.test(l)) || page).replace(/^#+\s*/, ''));
    const pageTitle = title;
    const out = [];
    let buf = [];
    const flush = () => {
        const text = plain(buf.join('\n'));
        buf = [];
        if (text.length < 30) return;
        for (let i = 0; i < text.length; i += MAX) out.push({ p: page, l: lang, t: title, x: text.slice(i, i + MAX) });
    };
    for (const line of lines) {
        if (/^#{1,4}\s/.test(line)) {
            flush();
            title = `${pageTitle} › ${plain(line.replace(/^#+\s*/, ''))}`.replace(`${pageTitle} › ${pageTitle}`, pageTitle);
        } else if (line.trim() === '') {
            flush();
        } else {
            buf.push(line);
        }
    }
    flush();
    // The first line of each page links the other files: not help
    return out.filter(s => !/^Part of the|^\S+ का हिस्सा|owner guide|मालिक के लिए गाइड/.test(s.x));
}

function buildIndex() {
    const files = fs.readdirSync(PAGES).filter(f => f.endsWith('.md')).sort();
    const all = files.flatMap(f => sections(f, fs.readFileSync(path.join(PAGES, f), 'utf8')));
    return `${JSON.stringify(all, null, 0).replace(/},\{/g, '},\n{')}\n`;
}

if (require.main === module) {
    const text = buildIndex();
    if (process.argv.includes('--check')) {
        const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
        if (now !== text) {
            console.error('www/js/data/help-index.json is out of date: run node scripts/build-help-index.js');
            process.exit(1);
        }
        console.log('OK: help index matches docs/pages.');
    } else {
        fs.mkdirSync(path.dirname(OUT), { recursive: true });
        fs.writeFileSync(OUT, text);
        console.log(`Wrote ${path.relative(ROOT, OUT)} (${text.length} bytes).`);
    }
}

module.exports = { buildIndex, sections, plain };
