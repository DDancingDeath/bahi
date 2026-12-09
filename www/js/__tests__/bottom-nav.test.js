/** Phone bottom bar (#142): active item, swipe targets, the swipe setting. */
import fs from 'fs';
import path from 'path';
import { BAR_TABS, BottomNav, coarsePointer, keyboardUp, opensKeyboard, pageTitleKey, swipeTarget, trackTyping } from '../ui/bottom-nav.js';
import { setLang, resetLangForTests, t } from '../i18n/index.js';

const NAV = fs.readFileSync(path.resolve(__dirname, '../../templates/navigation.html'), 'utf8');

test('the bar lists its pages in order, then More', () => {
    document.body.innerHTML = NAV;
    expect([...document.querySelectorAll('.bottom-nav-item[data-tab]')].map(i => i.dataset.tab)).toEqual([...BAR_TABS, 'more']);
    expect([...document.querySelectorAll('.bottom-nav-item[data-rent-bar]')].map(i => i.dataset.rentBar)).toEqual(['rent', 'tenants', 'properties', 'reports']);
});

test('the open page is marked (aria-current); other pages mark More', () => {
    document.body.innerHTML = NAV;
    BottomNav.markActive('history');
    const active = [...document.querySelectorAll('.bottom-nav-item.active')];
    expect(active.map(i => i.dataset.tab)).toEqual(['history']);
    expect(active[0].getAttribute('aria-current')).toBe('page');
    BottomNav.markActive('stock');
    expect([...document.querySelectorAll('.bottom-nav-item.active')].map(i => i.dataset.tab)).toEqual(['more']);
    expect(document.querySelector('[aria-current]')).toBeNull();
    // Rentals (U-65) marks its own bar items; More is not the open page there
    BottomNav.markActive('rentals');
    expect(document.querySelectorAll('.bottom-nav-item.active')).toHaveLength(0);
});

test('D-060: Billing · Today · History · Items · More; Items opens Items & rates, Dues is the More menu\'s first page', () => {
    document.body.innerHTML = NAV;
    const bar = [...document.querySelectorAll('.bottom-nav-item[data-tab]')];
    expect(bar.map(i => i.textContent.trim())).toEqual(['Billing', 'Today', 'History', 'Items', 'More']);
    expect(bar[3].getAttribute('data-onclick')).toBe("nav.showTab('rates', event)");
    expect(bar[3].querySelector('use').getAttribute('href')).toBe('#i-tag');
    BottomNav.markActive('items');
    expect([...document.querySelectorAll('.bottom-nav-item.active')].map(i => i.dataset.tab)).toEqual(['items']);
    // Dues opened from More (or Today, Money, Insights): More is the open item
    BottomNav.markActive('due');
    expect([...document.querySelectorAll('.bottom-nav-item.active')].map(i => i.dataset.tab)).toEqual(['more']);
    // The menu leaves out the bar's pages (data-bar); Dues comes first of the rest, desktop keeps the bar's order
    const daily = [...document.querySelectorAll('.nav-group[aria-labelledby="navGroupDaily"] a')];
    const tab = (a) => a.getAttribute('data-onclick').match(/showTab\('([^']+)'/)[1];
    expect(daily.map(tab)).toEqual(['billing', 'day', 'history', 'rates', 'due', 'wholesale-sales', 'expenses', 'stock', 'ask']);
    expect(daily.filter(a => !a.hasAttribute('data-bar')).map(tab)[0]).toBe('due');
    expect(daily.filter(a => a.hasAttribute('data-bar')).map(tab)).toEqual(['billing', 'day', 'history', 'rates']);
});
test('swipe left goes to the next bar page, right to the previous; short, slanted or off-bar swipes do nothing', () => {
    expect(swipeTarget('day', -120, 10)).toBe('history');
    expect(swipeTarget('day', 120, 10)).toBe('billing');
    expect(swipeTarget('billing', 120, 0)).toBeNull();
    expect(swipeTarget('due', -120, 0)).toBeNull();
    expect(swipeTarget('day', -50, 0)).toBeNull();
    expect(swipeTarget('day', -120, 80)).toBeNull();
    expect(swipeTarget('stock', -120, 0)).toBeNull();
});

test('the swipe setting is saved on this phone', () => {
    BottomNav.setSwipe(true);
    expect(localStorage.getItem('aadhat.swipeTabs')).toBe('1');
    BottomNav.setSwipe(false);
    expect(BottomNav.swipeOn).toBe(false);
    expect(localStorage.getItem('aadhat.swipeTabs')).toBe('0');
});

test('only text fields count as typing (the bar stays for checkboxes, selects and buttons)', () => {
    const el = (html) => { document.body.innerHTML = html; return document.body.firstElementChild; };
    expect(opensKeyboard(el('<input type="text">'))).toBe(true);
    expect(opensKeyboard(el('<input>'))).toBe(true);
    expect(opensKeyboard(el('<input type="number">'))).toBe(true);
    expect(opensKeyboard(el('<textarea></textarea>'))).toBe(true);
    expect(opensKeyboard(el('<input type="checkbox">'))).toBe(false);
    expect(opensKeyboard(el('<input type="radio">'))).toBe(false);
    expect(opensKeyboard(el('<select><option>a</option></select>'))).toBe(false);
    expect(opensKeyboard(el('<button>b</button>'))).toBe(false);
});

test('the bar hides while typing and comes back a task after the field loses focus, not when focus moves to another field', () => {
    jest.useFakeTimers();
    let stop;
    try {
        document.body.innerHTML = '<input id="a"><input id="b"><button id="save">Save</button>';
        document.body.classList.remove('typing');
        // No visualViewport: a touch screen counts a focused text field as the keyboard being up
        stop = trackTyping(document, { innerWidth: 400, innerHeight: 800, matchMedia: () => ({ matches: true }), addEventListener() {}, removeEventListener() {} });
        const $ = (id) => document.getElementById(id);
        $('a').focus();
        expect(document.body.classList.contains('typing')).toBe(true);
        $('save').focus();
        // A tap on Save that blurred the field still ends on Save: the bar is not back yet
        expect(document.body.classList.contains('typing')).toBe(true);
        jest.runOnlyPendingTimers();
        expect(document.body.classList.contains('typing')).toBe(false);
        $('a').focus();
        $('b').focus();
        jest.runOnlyPendingTimers();
        expect(document.body.classList.contains('typing')).toBe(true);
    } finally {
        stop?.();
        jest.useRealTimers();
    }
});

test('the keyboard counts as up only when it takes more than a browser\'s own bars (150 px, a fifth of the page)', () => {
    expect(keyboardUp(800, 480)).toBe(true);
    expect(keyboardUp(800, 700)).toBe(false);
    expect(keyboardUp(800, 645)).toBe(false);
    expect(keyboardUp(1200, 1020)).toBe(false);
    expect(keyboardUp(1200, 900)).toBe(true);
    expect(keyboardUp(0, 0)).toBe(false);
});

test('coarsePointer follows (pointer: coarse); no matchMedia is not a touch screen', () => {
    expect(coarsePointer({ matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }) })).toBe(true);
    expect(coarsePointer({ matchMedia: () => ({ matches: false }) })).toBe(false);
    expect(coarsePointer({})).toBe(false);
});

/** A window whose visual viewport (the part above the keyboard) can be resized. */
function fakeWindow({ width = 400, height = 800, coarse = false } = {}) {
    const on = { vv: [], win: [] };
    const vv = { height, scale: 1, addEventListener: (_t, f) => on.vv.push(f), removeEventListener() {} };
    const win = {
        innerWidth: width, innerHeight: height, visualViewport: vv,
        matchMedia: () => ({ matches: coarse }),
        addEventListener: (_t, f) => on.win.push(f), removeEventListener() {}
    };
    /** The keyboard opens or closes: the visual viewport (and, in the Android app, the page) changes height. */
    const resize = ({ visible, page = win.innerHeight }) => {
        vv.height = visible;
        win.innerHeight = page;
        on.vv.forEach(f => f());
        on.win.forEach(f => f());
    };
    return { win, vv, resize };
}

describe('the bar hides only while an on-screen keyboard is up', () => {
    let stop;
    const typing = () => document.body.classList.contains('typing');
    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = '<input id="a"><input type="checkbox" id="c"><button id="save">Save</button>';
        document.body.classList.remove('typing');
    });
    afterEach(() => { stop?.(); stop = null; document.activeElement?.blur?.(); jest.runOnlyPendingTimers(); jest.useRealTimers(); });
    const $ = (id) => document.getElementById(id);

    test('a desktop browser (no keyboard comes up) keeps the bar while a field has focus', () => {
        const { win } = fakeWindow();
        stop = trackTyping(document, win);
        $('a').focus();
        jest.runOnlyPendingTimers();
        expect(typing()).toBe(false);
    });

    test('a phone browser: the bar hides when the visual viewport shrinks for the keyboard, and comes back when it closes', () => {
        const { win, resize } = fakeWindow({ coarse: true });
        stop = trackTyping(document, win);
        $('a').focus();
        expect(typing()).toBe(false);
        resize({ visible: 450 });
        expect(typing()).toBe(true);
        // Android Back closes the keyboard; the field keeps focus
        resize({ visible: 800 });
        expect(typing()).toBe(false);
        resize({ visible: 450 });
        expect(typing()).toBe(true);
    });

    test('the Android app (adjustResize) shrinks the whole page: measured against its height before the keyboard', () => {
        const { win, resize } = fakeWindow({ coarse: true });
        stop = trackTyping(document, win);
        $('a').focus();
        resize({ visible: 450, page: 450 });
        expect(typing()).toBe(true);
        $('save').focus();
        expect(typing()).toBe(true);
        jest.runOnlyPendingTimers();
        expect(typing()).toBe(false);
        resize({ visible: 800, page: 800 });
        expect(typing()).toBe(false);
    });

    test('a window made shorter with no field focused is the new page height, not a keyboard', () => {
        const { win, resize } = fakeWindow({ coarse: true });
        stop = trackTyping(document, win);
        resize({ visible: 500, page: 500 });
        $('a').focus();
        jest.runOnlyPendingTimers();
        expect(typing()).toBe(false);
    });

    test('a desktop window made shorter while a field has focus keeps the bar', () => {
        const { win, resize } = fakeWindow();
        stop = trackTyping(document, win);
        $('a').focus();
        resize({ visible: 450, page: 450 });
        expect(typing()).toBe(false);
    });

    test('the app turned while typing (its page already short at the new width) keeps the bar hidden until the keyboard closes', () => {
        const { win, resize } = fakeWindow({ coarse: true });
        stop = trackTyping(document, win);
        $('a').focus();
        resize({ visible: 450, page: 450 });
        expect(typing()).toBe(true);
        win.innerWidth = 800;
        resize({ visible: 200, page: 200 });
        expect(typing()).toBe(true);
        $('save').focus();
        jest.runOnlyPendingTimers();
        resize({ visible: 400, page: 400 });
        expect(typing()).toBe(false);
        // Now the landscape height is known: the next keyboard there is seen
        $('a').focus();
        resize({ visible: 200, page: 200 });
        expect(typing()).toBe(true);
    });

    test('a pinch zoom (visual viewport scaled) is not a keyboard; a checkbox never hides the bar', () => {
        const { win, vv, resize } = fakeWindow({ coarse: true });
        stop = trackTyping(document, win);
        $('a').focus();
        vv.scale = 2;
        resize({ visible: 400 });
        expect(typing()).toBe(false);
        vv.scale = 1;
        resize({ visible: 450 });
        expect(typing()).toBe(true);
        $('c').focus();
        jest.runOnlyPendingTimers();
        expect(typing()).toBe(false);
    });

    test('no visualViewport and a mouse: the bar never hides', () => {
        stop = trackTyping(document, { innerWidth: 400, innerHeight: 800, matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {} });
        $('a').focus();
        jest.runOnlyPendingTimers();
        expect(typing()).toBe(false);
    });
});

test('pull-to-refresh runs only the page\'s own data reload; pages without one do nothing', async () => {
    const day = jest.fn();
    const done = jest.fn();
    BottomNav.refreshers = { day };
    BottomNav.onRefreshed = done;
    await expect(BottomNav.refreshPage('day')).resolves.toBe(true);
    expect(day).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledTimes(1);
    await expect(BottomNav.refreshPage('billing')).resolves.toBe(false);
    expect(done).toHaveBeenCalledTimes(1);
});
test('a reload that says it failed shows no "Updated"', async () => {
    const done = jest.fn();
    BottomNav.refreshers = { history: () => false };
    BottomNav.onRefreshed = done;
    await expect(BottomNav.refreshPage('history')).resolves.toBe(false);
    expect(done).not.toHaveBeenCalled();
});

test('the app bar shows the open page\'s menu name, and follows the language (redesign 4.1)', async () => {
    resetLangForTests();
    document.body.innerHTML = NAV;
    BottomNav.bound = false;
    BottomNav.init();
    const title = () => document.getElementById('appBarTitle').textContent;
    window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: 'due' } }));
    expect(title()).toBe('Dues');
    window.dispatchEvent(new CustomEvent('aadhat:tabshown', { detail: { tabId: 'items' } }));
    expect(title()).toBe('Items & rates');
    await setLang('hi');
    expect(title()).toBe('आइटम और रेट');
    expect(pageTitleKey('cash-management')).toBe('ui.today.cash_management');
    expect(pageTitleKey('settings')).toBe('ui.nav.settings');
    expect(pageTitleKey('rentals')).toBe('ui.biz.rentals');
    expect(pageTitleKey('unknown')).toBe('ui.app.name');
    resetLangForTests();
});

test('every page template has one page head: a translated h2 without emoji (V1)', () => {
    const dir = path.resolve(__dirname, '../../templates');
    const pages = fs.readdirSync(dir).filter(f => /<div id="[\w-]+" class="tab\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    expect(pages.length).toBeGreaterThanOrEqual(21);
    for (const f of pages) {
        const html = fs.readFileSync(path.join(dir, f), 'utf8');
        const heads = [...html.matchAll(/<div class="page-head"><h2 data-i18n="(ui\.[\w.]+)">([^<]+)<\/h2>/g)];
        expect([f, heads.length]).toEqual([f, 1]);
        expect(heads[0][2]).not.toMatch(/\p{Extended_Pictographic}/u);
        expect(html).not.toMatch(/class="(?:ins-title|health-title|rent-title|anomaly-page-title)"/);
    }
});

test('Recurring bills and Crew explain themselves with one ⓘ in the control row (D-078), no "About this page" block', () => {
    for (const [f, mod, key] of [['recurring.html', 'recurring-bills.js', 'ui.rbills.info'], ['workers.html', 'workers.js', 'ui.workers.info']]) {
        const html = fs.readFileSync(path.resolve(__dirname, '../../templates', f), 'utf8');
        expect([f, html.includes('page-help'), html.includes('notice info'), html.includes('page-info')]).toEqual([f, false, false, false]);
        const src = fs.readFileSync(path.resolve(__dirname, '../modules', mod), 'utf8');
        expect(src).toMatch(new RegExp(`class="page-tools[^"]*">[\\s\\S]{0,800}infoTipHtml\\(t\\('${key.replace(/\./g, '\\.')}'\\)\\)`));
        expect(t(key, null, 'en')).not.toBe(key);
        expect(t(key, null, 'hi')).not.toBe(t(key, null, 'en'));
    }
});
