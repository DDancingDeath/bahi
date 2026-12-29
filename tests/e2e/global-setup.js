/**
 * Playwright globalSetup: wait for the emulators, wipe them, then seed users,
 * the item catalogue and a few known bills (dev_ collections, as the app uses
 * on localhost).
 */
const { USERS, ITEMS, waitForEmulators, resetEmulators, signUp, commit } = require('./support/emulator');

const DAY = 86400000;

module.exports = async () => {
    await waitForEmulators();
    await resetEmulators();

    const writes = [];
    for (const u of Object.values(USERS)) {
        const uid = await signUp(u.email);
        const profile = { name: u.name, email: u.email, role: u.role, status: u.status, createdAt: Date.now() };
        if (u.rentRole) profile.rentRole = u.rentRole;
        writes.push(['dev_users', uid, profile]);
        u.uid = uid;
    }
    ITEMS.forEach(i => writes.push(['dev_items', i.id, i]));

    // Rentals: one property with a vacant unit and a tenant without a unit (the smoke opens every Rentals view).
    const by = { archived: false, createdAt: Date.now(), createdBy: USERS.owner.uid, updatedAt: Date.now(), updatedBy: USERS.owner.uid };
    writes.push(['dev_rent_properties', 'prop_e2e', { name: 'E2E Bhawan', address: 'Main road', kind: 'other', notes: '', ...by }]);
    writes.push(['dev_rent_units', 'unit_e2e', {
        propertyId: 'prop_e2e', label: '1A', type: 'flat', rent: 4000, area: null, floor: null,
        leaseId: null, lastReading: null, meterRate: null, meterCharge: null, ...by
    }]);
    writes.push(['dev_rent_tenants', 'tenant_e2e', { name: 'Tenant E2E', phone: '9876500000', notes: '', ...by }]);

    // One purchase per viewport project for the edit spec (projects share the emulator).
    const t = Date.now() - 2 * DAY;
    for (const project of ['phone', 'desktop']) {
        const id = `edit_${project}`;
        writes.push(['dev_purchases', id, {
            id, billNumber: `PEDIT-${project.toUpperCase()}`, timestamp: t, date: new Date(t).toISOString(),
            items: [{ itemId: 'itm_wheat', name: 'Wheat', qty: 50, rate: 22, total: 1100, weights: [50] }],
            billTotal: 1100, laborCharges: 0, grandTotal: 1100, amountPayable: 1100, totalPackets: 1,
            cashPayment: 600, onlinePayment: 0, dueAmount: 500,
            payment: { cash: 600, online: 0, due: 500, total: 1100 },
            customerName: 'Before Edit', type: 'purchase', isPurchase: true,
            userId: USERS.owner.uid, userName: 'Owner', clientVersion: 3, openDue: true
        }]);
    }
    await commit(writes);
};
