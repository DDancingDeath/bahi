#!/usr/bin/env node
/**
 * firestore.rules must stay under a size budget. The Rules API compile check that every rules
 * deploy runs (projects/<id>:test) has a time limit, and its cost grows with the rules: at about
 * 159 KB it timed out with 503 on every try (Nov 2026). Commentary belongs in docs/security.md.
 *   node scripts/check-rules-size.js
 */
const fs = require('fs');
const path = require('path');

const RULES = path.resolve(__dirname, '..', 'firestore.rules');
// The size after the compile rework plus 10%, raised by 1,000 bytes for D-107 (added dues, adjusted advances)
// after a compile measurement: the emulator compiled 126,851 bytes in a median 2.15 s against 2.13 s for
// 125,790 (10 runs each); then by 1,000 for D-114 (dues groups, settings/app dueGroups): 127,406 bytes in a median
// 2.28 s against 2.25 s for 126,837 (10 runs each); then by 1,000 for D-119 (Merge into…, settings/app notSameParties): 128,113 bytes in a
// median 2.15 s against 2.10 s for 127,836 (10 runs each). Raise it only with a passing compile measurement (docs/security.md, "Firestore rules").
const BUDGET_BYTES = 129000;

const size = fs.statSync(RULES).size;
if (size > BUDGET_BYTES) {
    console.error(`firestore.rules is ${size} bytes, over its budget of ${BUDGET_BYTES}. ` +
        'Move commentary to docs/security.md and keep helpers shallow (see "Firestore rules" there).');
    process.exit(1);
}
console.log(`firestore.rules: ${size} of ${BUDGET_BYTES} bytes`);
