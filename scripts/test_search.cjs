const assert = require('node:assert/strict');
const data = require('../data13f.json');
const { filterStocks } = require('../src/lib/search');

const rows = data.universe.map((company) => ({
  ...company,
  ...(data.stocks[company.ticker] || {}),
}));

assert.equal(rows.length, 503, 'search index covers the 503-symbol universe');
assert.deepEqual(
  filterStocks(rows, 'nvda').map((row) => row.ticker),
  ['NVDA'],
  'ticker search is case-insensitive',
);
assert(
  filterStocks(rows, 'NVIDIA').some((row) => row.ticker === 'NVDA'),
  'company-name search finds NVIDIA',
);
assert(
  filterStocks(rows, 'Tesla').some((row) => row.ticker === 'TSLA'),
  'company-name search finds Tesla',
);
assert(
  filterStocks(rows, 'technology').length > 0,
  'sector search returns matching companies',
);
assert.equal(filterStocks(rows, 'no-such-ticker').length, 0);
assert.equal(filterStocks(rows, '').length, 503);

console.log('Search checks passed for 503 ticker/company rows.');

require('./test_remote_snapshot.cjs');
