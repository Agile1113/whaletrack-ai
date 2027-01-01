const assert = require('node:assert/strict');
const {
  fetchRemoteSummary,
  summaryRequestUrl,
  usableSummaryEndpoint,
} = require('../src/lib/remoteSummary.cjs');

const endpoint = 'https://summary.example.test/v1/summary';
assert.equal(usableSummaryEndpoint(endpoint), true);
assert.equal(usableSummaryEndpoint('http://summary.example.test/v1/summary'), false);
assert.equal(usableSummaryEndpoint('https://<endpoint>'), false);
assert.equal(summaryRequestUrl(null, {}), null);

const requestUrl = new URL(summaryRequestUrl(endpoint, {
  dataVersion: 'snapshot-1',
  period: '2026-09-30',
  previousPeriod: '2026-06-30',
  ticker: 'AAPL',
}));
assert.equal(requestUrl.searchParams.get('ticker'), 'AAPL');
assert.equal(requestUrl.searchParams.get('period'), '2026-09-30');

(async () => {
  let calledWith;
  const summary = await fetchRemoteSummary(
    endpoint,
    { ticker: 'AAPL' },
    async (url, options) => {
      calledWith = { url, options };
      return { ok: true, json: async () => ({ summary: '  Remote research summary.  ' }) };
    },
  );
  assert.equal(summary, 'Remote research summary.');
  assert.equal(calledWith.options.headers.Accept, 'application/json');
  assert.equal(new URL(calledWith.url).searchParams.get('ticker'), 'AAPL');

  assert.equal(
    await fetchRemoteSummary(endpoint, {}, async () => ({ ok: false })),
    null,
  );
  assert.equal(
    await fetchRemoteSummary(endpoint, {}, async () => ({
      ok: true,
      json: async () => ({ summary: ' ' }),
    })),
    null,
  );
  console.log('Remote summary tests passed (10 assertions).');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
