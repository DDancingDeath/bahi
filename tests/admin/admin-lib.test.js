/**
 * tools/admin (the Prod admin workflow): the merge of two party names follows Dues › Merge into… (D-119), and the
 * direction follows the owner's rule.
 */
import { chooseDirection, namePrefixes, partySummary, renameWrites } from '../../tools/admin/lib.js';

const P = (count, latestMs, name) => ({ count, latestMs, name });

describe('tools/admin merge', () => {
    test('direction: more bills; a tie goes to the more recent; the right spelling wins only within 20%', () => {
        expect(chooseDirection(P(10, 1, 'Anil Bhaiya Aadhat'), P(3, 9, 'Anil bhaiya')).to).toBe('a');
        expect(chooseDirection(P(4, 1, 'A'), P(4, 2, 'B'))).toEqual({ to: 'b', why: 'same bills, more recent' });
        const vishnu = /^vishnu\b/i;
        expect(chooseDirection(P(9, 1, 'vishnu bhaiya'), P(10, 2, 'Vishun bhaiya'), vishnu).to).toBe('a');
        expect(chooseDirection(P(7, 1, 'vishnu bhaiya'), P(10, 2, 'Vishun bhaiya'), vishnu).to).toBe('b');
    });

    test('renameWrites: the app\'s name-only edit with its record; deleted and moved bills are skipped', () => {
        const bill = { customerName: 'Anil bhaiya - 9876543210', editCount: 2, payment: { due: 50 } };
        const w = renameWrites(bill, { fromKey: 'anil bhaiya - 9876543210', toName: 'Anil Bhaiya Aadhat', reason: 'Merged into Anil Bhaiya Aadhat', clientVersion: 6, at: 'T' });
        expect(w.fields).toEqual({ customerName: 'Anil Bhaiya Aadhat', editCount: 3, clientVersion: 6, customerPhone: '9876543210' });
        expect(w.editId).toBe('3');
        expect(w.edit).toMatchObject({ n: 3, at: 'T', by: 'admin-script', byName: 'Owner (via assistant)', reason: 'Merged into Anil Bhaiya Aadhat' });
        expect(w.edit.fields.customerName).toEqual({ before: 'Anil bhaiya - 9876543210', after: 'Anil Bhaiya Aadhat' });
        const opts = { fromKey: 'anil bhaiya', toName: 'X', reason: 'r', clientVersion: 6, at: 'T' };
        expect(renameWrites({ customerName: 'Anil bhaiya', voided: true }, opts)).toBeNull();
        expect(renameWrites({ customerName: 'X' }, opts)).toBeNull();
    });

    test('a party\'s bills: deleted ones left out, dues per list, every case of the first word searched', () => {
        const s = partySummary([
            { collKey: 'retailSales', id: '1', bill: { customerName: 'Anil bhaiya', payment: { due: 100 }, date: '2026-12-01' } },
            { collKey: 'purchases', id: '2', bill: { customerName: 'anil  bhaiya', payment: { due: 40 }, date: '2026-12-05' } },
            { collKey: 'retailSales', id: '3', bill: { customerName: 'Anil bhaiya', payment: { due: 999 }, voided: true } }
        ]);
        expect(s).toMatchObject({ count: 2, saleDue: 100, purchaseDue: 40, latest: '2026-12-05', name: 'Anil bhaiya' });
        expect(namePrefixes(['vishnu bhaiya', 'Vishun bhaiya'])).toEqual(['VISHNU', 'VISHUN', 'Vishnu', 'Vishun', 'vishnu', 'vishun']);
    });
});
