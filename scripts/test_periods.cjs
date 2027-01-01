const assert = require('node:assert/strict');
const { comparisonLabel, formatQuarter, normalizePeriodEnd } = require('../src/lib/periods.cjs');

assert.equal(normalizePeriodEnd('30-SEP-2026'), '2026-09-30');
assert.equal(normalizePeriodEnd('2026-12-31'), '2026-12-31');
assert.equal(formatQuarter('2026-09-30'), 'Q3 2026');
assert.equal(comparisonLabel('2026-09-30', '2026-06-30'), 'Q3 2026 vs Q2 2026');
assert.equal(comparisonLabel('2026-12-31', '2026-09-30'), 'Q4 2026 vs Q3 2026');
assert.equal(formatQuarter(null), 'Latest quarter');
console.log('Quarter metadata tests passed (6 assertions).');
