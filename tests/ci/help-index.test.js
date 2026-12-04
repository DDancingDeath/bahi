/**
 * The owner-guide index Ask's AI searches (scripts/build-help-index.js) is in step with docs/pages:
 * run `node scripts/build-help-index.js` after editing a page doc.
 */
const fs = require('fs');
const path = require('path');
const { buildIndex } = require('../../scripts/build-help-index.js');

test('www/js/data/help-index.json matches docs/pages', () => {
    const file = fs.readFileSync(path.join(__dirname, '../../www/js/data/help-index.json'), 'utf8').replace(/\r\n/g, '\n');
    expect(file === buildIndex()).toBe(true);
});
