/**
 * Other money with a history (D-103, ACC-LINES / ACC-MERGE): the lines, the balance, reading an entry saved
 * before D-103 (no migration write, net worth unchanged) and Merge into… (net worth unchanged).
 */
import * as O from '../../../tests/oracle/oracle.js';
import {
    accountBalance, accountDirection, accountHistory, accountLines, editedLine, editedOpening, isPersonAccount, lineAmountText, lineLabelKind, mergedLines, newAccountLine,
    LINE_SIGN, MAX_ACCOUNT_LINES
} from '../utils/other-money.js';
import { accountsList, accountsTotal, netWorth } from '../utils/business-metrics.js';
import { createFakeFirestore } from './__mocks__/fake-firestore.js';
import { FirebaseService } from '../firebase/firestore-service.js';
import { AppState } from '../utils/state.js';

const TODAY = '2026-12-11';
const who = { uid: 'u1', name: 'Hitesh', now: 1765400000000, today: TODAY };
// A line as stored (also the four kinds saved before D-104: lent, got, borrowed, paid)
const line = (kind, amount, d = '2026-12-01', extra = {}) => ({ id: `l-${kind}-${amount}-${d}`, d, a: (LINE_SIGN[kind] ?? 1) * amount + 0, k: kind, by: 'u1', bn: 'Hitesh', t: 1, ...extra });
// Shapes like the owner's entries (names changed)
const OLD = {
    a1: { name: 'Person A', balance: 650000, type: 'liability', asOf: '2026-11-20' },
    a2: { name: 'Person A- old', balance: 2000000, type: 'asset', asOf: '2026-10-02' },
    a3: { name: 'Person B', balance: 700000, type: 'asset' },
    a4: { name: 'Person C', balance: 50000, type: 'liability', asOf: '2026-12-01' }
};
const worthOf = (map) => netWorth({ stock: 1000, receivable: 200, payable: 300, accounts: accountsTotal(accountsList(map)), drawer: 50 });

describe('ACC-LINES: lines and balance', () => {
    test('Took ₹X adds +X (they owe the business more), Gave ₹X adds −X; Update amount stores the difference', () => {
        const add = (kind, amount) => newAccountLine({ kind, amount, uid: 'u1', now: 1, id: 'x' }, TODAY);
        expect(add('took', 500).line).toMatchObject({ a: 500, k: 'took' });
        expect(add('gave', 200).line).toMatchObject({ a: -200, k: 'gave' });
        // the four kinds before D-104 are not offered any more
        ['lent', 'got', 'borrowed', 'paid'].forEach(k => expect(add(k, 5)).toEqual({ error: 'amount' }));
        expect(newAccountLine({ kind: 'set', amount: 800, uid: 'u1', now: 1, id: 'x', balance: 1000 }, TODAY).line).toMatchObject({ a: -200, k: 'set', d: TODAY });
        expect(newAccountLine({ kind: 'set', amount: 1000, uid: 'u1', now: 1, id: 'x', balance: 1000 }, TODAY)).toEqual({ error: 'same' });
        // an owed entry stays owed: "amount now" is what we owe (the keypad has no minus)
        expect(newAccountLine({ kind: 'set', amount: 300, uid: 'u1', now: 1, id: 'x', balance: -500 }, TODAY).line.a).toBe(200);
        expect(newAccountLine({ kind: 'set', amount: -300, uid: 'u1', now: 1, id: 'x', balance: -500 }, TODAY)).toEqual({ error: 'amount' });
    });

    test('a line: whole rupees, today by default, never after today, a trimmed note, who recorded it', () => {
        const r = newAccountLine({ kind: 'took', amount: '1234.6', note: `  ${'n'.repeat(80)} `, uid: 'u1', name: ' Hitesh ', now: 5.4, id: 'l1' }, TODAY);
        expect(r.line).toEqual({ id: 'l1', d: TODAY, a: 1235, k: 'took', n: 'n'.repeat(60), by: 'u1', bn: 'Hitesh', t: 5 });
        expect(newAccountLine({ kind: 'took', amount: 5, day: '2026-12-12', uid: 'u1', now: 1, id: 'x' }, TODAY)).toEqual({ error: 'day' });
        expect(newAccountLine({ kind: 'took', amount: 0, uid: 'u1', now: 1, id: 'x' }, TODAY)).toEqual({ error: 'amount' });
        expect(newAccountLine({ kind: 'gave', amount: -5, uid: 'u1', now: 1, id: 'x' }, TODAY)).toEqual({ error: 'amount' });
        expect(newAccountLine({ kind: 'took', amount: '', uid: 'u1', now: 1, id: 'x' }, TODAY)).toEqual({ error: 'amount' });
        expect(newAccountLine({ kind: 'took', amount: 5, uid: '', now: 1, id: 'x' }, TODAY)).toEqual({ error: 'who' });
        expect(newAccountLine({ kind: 'took', amount: 5, uid: 'u1', now: 1, id: 'x' }, TODAY).line).not.toHaveProperty('n');
    });

    test('balance = signed opening + lines; the direction flips by itself', () => {
        const a = { name: 'A', balance: 650000, type: 'liability', lines: [line('lent', 50000), line('paid', 600000)] };
        expect(accountBalance(a)).toBe(0);
        expect(accountDirection(accountBalance(a))).toBe('settled');
        a.lines.push(line('lent', 10000, '2026-12-05'));
        expect(accountBalance(a)).toBe(10000);
        expect(accountDirection(10000)).toBe('owes');
        expect(accountDirection(-1)).toBe('lent');
    });

    test('unreadable lines count nowhere (and the oracle agrees)', () => {
        const a = { name: 'A', balance: 100, type: 'asset', lines: [line('lent', 5), { id: 'b', d: 'x', a: 9 }, { id: 'c', d: TODAY, a: 'x' }, null, { id: 'd', d: TODAY, a: true }] };
        expect(accountLines(a.lines).map(l => l.id)).toEqual([a.lines[0].id]);
        expect(accountBalance(a)).toBe(105);
        expect(O.otherAccounts({ a })).toBe(105);
    });

    test('the history is newest first with the balance after each line; the opening is the oldest row', () => {
        const a = { name: 'A', balance: 1000, type: 'asset', asOf: '2026-11-01', lines: [line('got', 300, '2026-12-03'), line('lent', 200, '2026-12-01')] };
        const rows = accountHistory(a);
        expect(rows.map(r => [r.kind, r.day, r.amount, r.balance])).toEqual([
            ['got', '2026-12-03', -300, 900], ['lent', '2026-12-01', 200, 1200], ['opening', '2026-11-01', 1000, 1000]
        ]);
        expect(rows[0].byName).toBe('Hitesh');
        // an opening of 0 is shown only while there is no line
        expect(accountHistory({ name: 'B', balance: 0, type: 'asset', lines: [line('lent', 5)] }).map(r => r.kind)).toEqual(['lent']);
        expect(accountHistory({ name: 'B', balance: 0, type: 'asset' }).map(r => r.kind)).toEqual(['opening']);
    });

    test('entries are people unless saved as a plain "have" amount (bank, savings, gold) or a bank book', () => {
        expect(isPersonAccount({ type: 'liability' })).toBe(true);
        expect(isPersonAccount({ type: 'asset' })).toBe(true);
        expect(isPersonAccount({ type: 'asset', have: true })).toBe(false);
        expect(isPersonAccount({ type: 'asset', book: true })).toBe(false);
    });

    test('lines saved before D-104 keep their amounts and read as Took / Gave by their sign; nothing is rewritten', () => {
        const old = [line('lent', 500), line('paid', 100), line('got', 200), line('borrowed', 300), line('set', -50), line('open', 70)];
        const copy = JSON.parse(JSON.stringify(old));
        expect(old.map(l => [l.k, l.a, lineLabelKind(l.k)])).toEqual([
            ['lent', 500, 'took'], ['paid', 100, 'took'], ['got', -200, 'gave'], ['borrowed', -300, 'gave'], ['set', -50, 'set'], ['open', 70, 'open']
        ]);
        expect(accountBalance({ name: 'A', balance: 0, type: 'asset', lines: old })).toBe(500 + 100 - 200 - 300 - 50 + 70);
        expect(old).toEqual(copy);
        // the new two agree with them
        expect(lineLabelKind('took')).toBe('took');
        expect(lineLabelKind('gave')).toBe('gave');
    });

    test('every line shows its sign', () => {
        expect(lineAmountText(150000)).toBe('+₹1,50,000');
        expect(lineAmountText(-650000)).toBe('−₹6,50,000');
        expect(lineAmountText(0)).toBe('₹0');
    });
});

describe('ACC-LINE-EDIT (D-104): a line or the opening changed in place', () => {
    test('a line keeps its sign, id, kind, time and "from"; who edited it is its recorder; a note can be cleared', () => {
        const gave = { ...line('gave', 500), n: 'cash', f: 'Old' };
        const r = editedLine(gave, { amount: '700', day: '2026-12-02', note: '', uid: 'u9', name: 'Raushan' }, TODAY);
        expect(r.line).toEqual({ id: gave.id, d: '2026-12-02', a: -700, k: 'gave', by: 'u9', bn: 'Raushan', t: 1, f: 'Old' });
        expect(editedLine(line('took', 500), { amount: 900, day: '2026-12-01', uid: 'u9' }, TODAY).line.a).toBe(900);
        // the old kinds keep theirs too
        expect(editedLine(line('borrowed', 300), { amount: 100, day: '2026-12-01', uid: 'u9' }, TODAY).line.a).toBe(-100);
        expect(editedLine(line('took', 500), { amount: 500, day: '2026-12-01', note: '', uid: 'u9' }, TODAY)).toEqual({ error: 'same' });
        expect(editedLine(line('took', 500), { amount: 0, day: '2026-12-01', uid: 'u9' }, TODAY)).toEqual({ error: 'amount' });
        expect(editedLine(line('took', 500), { amount: 5, day: '2026-12-12', uid: 'u9' }, TODAY)).toEqual({ error: 'day' });
        expect(editedLine(line('took', 500), { amount: 5, day: '2026-12-01', uid: '' }, TODAY)).toEqual({ error: 'who' });
    });

    test('the opening: its size (0 allowed) and day; the balance follows', () => {
        const a = { name: 'A', balance: 650000, type: 'liability', asOf: '2026-11-20', lines: [line('took', 50000)] };
        const r = editedOpening(a, { amount: '600000', day: '2026-11-25' }, TODAY);
        expect(r).toEqual({ balance: 600000, asOf: '2026-11-25' });
        expect(accountBalance({ ...a, ...r })).toBe(-550000);
        expect(editedOpening(a, { amount: 650000, day: '2026-11-20' }, TODAY)).toEqual({ error: 'same' });
        expect(editedOpening(a, { amount: 0, day: '2026-11-20' }, TODAY)).toEqual({ balance: 0, asOf: '2026-11-20' });
        expect(editedOpening(a, { amount: -1, day: '2026-11-20' }, TODAY)).toEqual({ error: 'amount' });
    });
});

describe('ACC-LINES: entries saved before D-103 (read as their opening, nothing written)', () => {
    test('each old entry is its opening line, dated with its "as of"; the list and net worth are what they were', () => {
        const list = accountsList(OLD);
        // before D-103: assets + , liabilities −
        expect(accountsTotal(list)).toBe(2000000 + 700000 - 650000 - 50000);
        expect(accountsTotal(list)).toBe(O.otherAccounts(OLD));
        expect(list.map(a => [a.name, a.balance, a.type, a.asOf])).toEqual([
            ['Person A', 650000, 'liability', '2026-11-20'], ['Person A- old', 2000000, 'asset', '2026-10-02'],
            ['Person B', 700000, 'asset', null], ['Person C', 50000, 'liability', '2026-12-01']
        ]);
        expect(accountHistory(OLD.a1)).toEqual([expect.objectContaining({ kind: 'opening', day: '2026-11-20', amount: -650000, balance: -650000 })]);
        expect(accountHistory(OLD.a3)[0]).toMatchObject({ kind: 'opening', day: null, amount: 700000 });
    });

    test('net worth on the day the new code runs equals the day before; reading again (any phone, any number of times) changes nothing', () => {
        const before = netWorth({ stock: 1000, receivable: 200, payable: 300, accounts: O.otherAccounts(OLD), drawer: 50 });
        const copy = JSON.parse(JSON.stringify(OLD));
        expect(worthOf(copy)).toBe(before);
        expect(worthOf(copy)).toBe(before);
        expect(copy).toEqual(OLD);
    });

    test('lines saved offline onto an entry another phone removed meanwhile still count, as an entry without a name to merge', () => {
        const map = { ...JSON.parse(JSON.stringify(OLD)), gone: { lines: [line('lent', 700)] } };
        const orphan = accountsList(map).find(a => a.id === 'gone');
        expect(orphan).toMatchObject({ name: '', orphan: true, total: 700, lineCount: 1 });
        expect(accountsTotal(accountsList(map))).toBe(O.otherAccounts(map));
        expect(accountsTotal(accountsList(map))).toBe(accountsTotal(accountsList(OLD)) + 700);
    });

    test('a first line on an old entry keeps the opening and adds to it', () => {
        const a = { ...OLD.a1, lines: [line('borrowed', 100000, '2026-12-10')] };
        expect(accountBalance(a)).toBe(-750000);
        expect(accountsList({ a }).map(x => [x.balance, x.type, x.asOf, x.opening, x.openingDay])).toEqual([[750000, 'liability', '2026-12-10', -650000, '2026-11-20']]);
    });
});

describe('ACC-MERGE: Merge into…', () => {
    test('merging the old entry into the new one moves its opening and lines, "from <name>"; net worth is unchanged', () => {
        const map = JSON.parse(JSON.stringify(OLD));
        map.a2.lines = [line('got', 100000, '2026-11-01')];
        map.a1.lines = [line('borrowed', 50000, '2026-12-02')];
        const before = worthOf(map);
        const r = mergedLines(map.a2, map.a1, { ...who, id: 'open-a2' });
        const after = { ...map, a1: { ...map.a1, lines: r.lines } };
        delete after.a2;
        expect(worthOf(after)).toBe(before);
        expect(accountBalance(after.a1)).toBe(-650000 - 50000 + 2000000 - 100000);
        expect(r.lines.slice(1)).toEqual([
            { id: 'open-a2', d: '2026-10-02', a: 2000000, k: 'open', by: 'u1', bn: 'Hitesh', t: who.now, f: 'Person A- old' },
            { ...map.a2.lines[0], f: 'Person A- old' }
        ]);
        expect(isPersonAccount(after.a1)).toBe(true);
        expect(accountHistory(after.a1).find(x => x.kind === 'open')).toMatchObject({ from: 'Person A- old', day: '2026-10-02' });
    });

    test('an opening of 0 adds no line; an undated opening takes today; a line moved before keeps its first name', () => {
        expect(mergedLines({ name: 'S', balance: 0, type: 'asset' }, { lines: [] }, { ...who, id: 'x' })).toEqual({ lines: [] });
        expect(mergedLines({ name: 'S', balance: 5, type: 'asset' }, {}, { ...who, id: 'x' }).lines[0].d).toBe(TODAY);
        const moved = { ...line('lent', 5), f: 'First' };
        expect(mergedLines({ name: 'S', balance: 0, type: 'asset', lines: [moved] }, {}, { ...who, id: 'x' }).lines[0].f).toBe('First');
    });

    test('refused past the line limit and for bank books (they are not merged)', () => {
        const many = Array.from({ length: MAX_ACCOUNT_LINES }, (_, i) => line('lent', i + 1));
        expect(mergedLines({ name: 'S', balance: 5, type: 'asset' }, { lines: many }, { ...who, id: 'x' })).toEqual({ error: 'full' });
        expect(mergedLines({ name: 'S', balance: 5, type: 'asset', book: true }, { lines: [] }, { ...who, id: 'x' })).toEqual({ error: 'book' });
    });
});

describe('settings/accounts repository: lines, delete with its audit entry, rename and merge in one write (in-memory Firestore)', () => {
    let fake;
    let before;
    beforeEach(() => {
        fake = createFakeFirestore();
        before = global.firebase;
        global.firebase = fake.firebase;
        AppState.currentUser = { uid: 'u1' };
    });
    afterEach(() => {
        global.firebase = before;
        AppState.currentUser = null;
    });

    test('add and delete lines; the opening deleted is 0; audit entries land with the deletes', async () => {
        await FirebaseService.useAccountsForAllPhones(JSON.parse(JSON.stringify(OLD)));
        const l1 = line('borrowed', 1000);
        const l2 = line('paid', 400);
        await FirebaseService.addWorthLine('a1', l1);
        await FirebaseService.addWorthLine('a1', l2);
        let map = await FirebaseService.loadWorthAccounts();
        expect(map.a1.lines).toEqual([l1, l2]);
        expect(accountBalance(map.a1)).toBe(-650600);
        await FirebaseService.deleteWorthLine('a1', l1, { action: 'OTHER_MONEY_LINE_DELETE', details: { amount: -1000 } });
        await FirebaseService.deleteWorthLine('a4', null, { action: 'OTHER_MONEY_LINE_DELETE', details: { amount: -50000 } });
        map = await FirebaseService.loadWorthAccounts();
        expect(map.a1.lines).toEqual([l2]);
        expect(map.a4.balance).toBe(0);
        expect([...fake.raw('auditLogs').values()].map(e => e.details.amount).sort()).toEqual([-1000, -50000].sort());
    });

    test('merge: one write moves the lines and removes the source (removedId); net worth unchanged', async () => {
        await FirebaseService.useAccountsForAllPhones(JSON.parse(JSON.stringify(OLD)));
        await FirebaseService.addWorthLine('a2', line('got', 5000));
        const was = worthOf(await FirebaseService.loadWorthAccounts());
        await FirebaseService.moveWorthAccount({ from: 'a2', to: 'a1', build: (m) => mergedLines(m.a2, m.a1, { ...who, id: 'o' }), audit: { action: 'OTHER_MONEY_MERGE', details: {} } });
        const map = await FirebaseService.loadWorthAccounts();
        expect(map.a2).toBeUndefined();
        expect(map.a1.lines.map(l => [l.k, l.a, l.f])).toEqual([['open', 2000000, 'Person A- old'], ['got', -5000, 'Person A- old']]);
        expect(worthOf(map)).toBe(was);
        const doc = fake.raw('settings').get('accounts');
        expect([doc.changedId, doc.removedId]).toEqual(['a1', 'a2']);
        expect(fake.raw('auditLogs').size).toBe(1);
        // the source is gone now: a second merge of it is refused and changes nothing
        await expect(FirebaseService.moveWorthAccount({ from: 'a2', to: 'a1', build: (m) => mergedLines(m.a2, m.a1, { ...who, id: 'o2' }) })).rejects.toMatchObject({ code: 'changed-elsewhere' });
        expect((await FirebaseService.loadWorthAccounts()).a1.lines).toHaveLength(2);
    });

    test('a line edited in place, with its audit entry; refused when that line changed meanwhile; the opening edited in a batch', async () => {
        await FirebaseService.useAccountsForAllPhones(JSON.parse(JSON.stringify(OLD)));
        const l1 = line('took', 1000);
        const l2 = line('gave', 400);
        await FirebaseService.addWorthLine('a1', l1);
        await FirebaseService.addWorthLine('a1', l2);
        const e1 = editedLine(l1, { amount: 1500, day: '2026-12-03', note: 'fixed', uid: 'u2', name: 'M' }, TODAY).line;
        await FirebaseService.editWorthLine('a1', l1, e1, { action: 'OTHER_MONEY_LINE_EDIT', details: { amountBefore: 1000, amountAfter: 1500 } });
        let map = await FirebaseService.loadWorthAccounts();
        expect(map.a1.lines).toEqual([e1, l2]);
        expect(accountBalance(map.a1)).toBe(-650000 + 1500 - 400);
        await expect(FirebaseService.editWorthLine('a1', l1, { ...l1, a: 9 }, null)).rejects.toMatchObject({ code: 'changed-elsewhere' });
        expect((await FirebaseService.loadWorthAccounts()).a1.lines).toEqual([e1, l2]);
        await FirebaseService.editWorthOpening('a1', { balance: 600000, asOf: '2026-11-25' }, { action: 'OTHER_MONEY_LINE_EDIT', details: { kind: 'opening' } });
        map = await FirebaseService.loadWorthAccounts();
        expect(map.a1).toMatchObject({ balance: 600000, asOf: '2026-11-25', type: 'liability', lines: [e1, l2] });
        expect([...fake.raw('auditLogs').values()].map(e => e.action)).toEqual(['OTHER_MONEY_LINE_EDIT', 'OTHER_MONEY_LINE_EDIT']);
    });

    test('rename keeps the history under the new id; an existing name is refused', async () => {
        await FirebaseService.useAccountsForAllPhones(JSON.parse(JSON.stringify(OLD)));
        const l1 = line('lent', 10);
        await FirebaseService.addWorthLine('a3', l1);
        await FirebaseService.moveWorthAccount({ from: 'a3', to: 'b3', entry: { name: 'Person B2', balance: 700000, type: 'asset' } });
        const map = await FirebaseService.loadWorthAccounts();
        expect(map.b3).toEqual({ name: 'Person B2', balance: 700000, type: 'asset', lines: [l1] });
        expect(map.a3).toBeUndefined();
        await expect(FirebaseService.moveWorthAccount({ from: 'b3', to: 'a1', entry: { name: 'x', balance: 1, type: 'asset' } })).rejects.toMatchObject({ code: 'exists' });
        // a rename only takes the server's copy (another phone's change to the opening is kept)
        await FirebaseService.deleteWorthLine('b3', null, null);
        await FirebaseService.moveWorthAccount({ from: 'b3', to: 'c3', name: 'Person B3' });
        expect((await FirebaseService.loadWorthAccounts()).c3).toEqual({ name: 'Person B3', balance: 0, type: 'asset', lines: [l1] });
        await FirebaseService.moveWorthAccount({ from: 'c3', to: 'd3', name: 'Gold', have: true });
        expect((await FirebaseService.loadWorthAccounts()).d3).toEqual({ name: 'Gold', balance: 0, type: 'asset', lines: [l1], have: true });
    });
});
