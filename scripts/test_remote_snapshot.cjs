const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadRemoteSnapshot } = require('../src/lib/remoteSnapshotCore.cjs');

const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
const hash = async (bytes) =>
  createHash('sha256').update(Buffer.from(bytes)).digest('hex');

function fixture(version, ticker = 'NVDA') {
  const data = {
    datasetId: `dataset-${version}`,
    coverage: { datasetId: `dataset-${version}` },
    universe: [{ ticker, name: 'Example Holdings', sector: 'Technology' }],
    stocks: { [ticker]: { ticker, institutions: 2, shares: 100 } },
  };
  const funds = {
    coverage: { datasetId: `dataset-${version}` },
    funds: [{ cik: '123', name: 'Example Fund', filteredValue: 1000, top: [] }],
  };
  const prices = {
    metadata: { priceDate: '2026-12-29', source: 'fixture' },
    [ticker]: { date: '2026-12-29', close: 100, status: 'available' },
  };
  const raw = {
    data: encode(data),
    funds: encode(funds),
    prices: encode(prices),
    database: new TextEncoder().encode(`sqlite-${version}`),
  };
  return { data, funds, prices, raw };
}

async function makeManifest(version, content, badDataChecksum = false) {
  const payloads = {};
  for (const key of ['data', 'funds', 'prices', 'database']) {
    payloads[key] = {
      url: `https://data.example.test/${version}/${key}`,
      sha256: await hash(content.raw[key]),
      sizeBytes: content.raw[key].byteLength,
    };
  }
  if (badDataChecksum) payloads.data.sha256 = '0'.repeat(64);
  return {
    schemaVersion: 1,
    dataVersion: version,
    asOf: {
      filingsCheckedThrough: '2026-12-30',
      priceDate: '2026-12-29',
    },
    payloads,
  };
}

function responseFor(bytes) {
  const body = Uint8Array.from(bytes);
  return {
    ok: true,
    status: 200,
    bytes: async () => body,
    arrayBuffer: async () => body.slice().buffer,
  };
}

function manifestResponse(manifest) {
  return {
    ok: true,
    status: 200,
    json: async () => manifest,
  };
}

function makeCache() {
  return {
    active: null,
    candidate: null,
    async readActive() {
      return this.active;
    },
    async writeCandidate(version, manifest, payloads) {
      this.candidate = { version, manifest, payloads };
    },
    async activate(version) {
      assert.equal(this.candidate.version, version);
      this.active = {
        manifest: this.candidate.manifest,
        payloads: this.candidate.payloads,
      };
      this.candidate = null;
    },
  };
}

function makeFetcher(manifestUrl, manifest, content, calls) {
  return async (url) => {
    calls.push(url);
    const requested = new URL(url);
    const baseRequestedUrl = `${requested.origin}${requested.pathname}`;
    const manifestUrlObject = new URL(manifestUrl);
    if (
      baseRequestedUrl ===
      `${manifestUrlObject.origin}${manifestUrlObject.pathname}`
    ) {
      return manifestResponse(manifest);
    }
    const key = Object.keys(manifest.payloads).find(
      (payloadKey) => {
        const payloadUrl = new URL(manifest.payloads[payloadKey].url);
        return (
          `${payloadUrl.origin}${payloadUrl.pathname}` === baseRequestedUrl
        );
      },
    );
    if (!key) return { ok: false, status: 404 };
    return responseFor(content.raw[key]);
  };
}

async function remoteResult({
  manifestUrl = 'https://raw.githubusercontent.com/owner/repo/data-feed/data/manifest.json',
  manifest,
  content,
  cache,
  fetcher,
}) {
  return loadRemoteSnapshot({
    manifestUrl,
    fetcher,
    sha256: hash,
    cache,
    bundled: { snapshot: { datasetId: 'bundled-snapshot' } },
    includeDatabase: false,
  });
}

async function run() {
  const manifestUrl = 'https://raw.githubusercontent.com/owner/repo/data-feed/data/manifest.json';

  {
    const content = fixture('v1');
    const manifest = await makeManifest('v1', content);
    const cache = makeCache();
    const calls = [];
    const result = await remoteResult({
      manifest,
      content,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest, content, calls),
    });
    assert.equal(result.source, 'remote');
    assert.equal(result.snapshot.data.datasetId, 'dataset-v1');
    assert.equal(cache.active.manifest.dataVersion, 'v1');
    assert.equal(calls.length, 4);
  }

  {
    const content1 = fixture('v1');
    const manifest1 = await makeManifest('v1', content1);
    const cache = makeCache();
    const firstCalls = [];
    await remoteResult({
      manifest: manifest1,
      content: content1,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest1, content1, firstCalls),
    });
    const content2 = fixture('v2', 'AAPL');
    const manifest2 = await makeManifest('v2', content2);
    const calls = [];
    const result = await remoteResult({
      manifest: manifest2,
      content: content2,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest2, content2, calls),
    });
    assert.equal(result.source, 'remote');
    assert.equal(result.snapshot.data.datasetId, 'dataset-v2');
    assert.equal(cache.active.manifest.dataVersion, 'v2');
    assert.equal(calls.length, 4);
  }

  {
    const content = fixture('same');
    const manifest = await makeManifest('same', content);
    const cache = makeCache();
    const firstCalls = [];
    await remoteResult({
      manifest,
      content,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest, content, firstCalls),
    });
    const calls = [];
    const result = await remoteResult({
      manifest,
      content,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest, content, calls),
    });
    assert.equal(result.source, 'cached');
    assert.equal(calls.length, 1, 'same version only requests the manifest');
  }

  {
    const content = fixture('offline');
    const manifest = await makeManifest('offline', content);
    const cache = makeCache();
    const initialCalls = [];
    await remoteResult({
      manifest,
      content,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest, content, initialCalls),
    });
    const result = await remoteResult({
      manifest,
      content,
      cache,
      fetcher: async () => {
        throw new Error('network unavailable');
      },
    });
    assert.equal(result.source, 'cached');
    assert.equal(result.snapshot.data.datasetId, 'dataset-offline');
  }

  {
    const content = fixture('bad-hash');
    const manifest = await makeManifest('bad-hash', content, true);
    const cache = makeCache();
    const calls = [];
    const result = await remoteResult({
      manifest,
      content,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest, content, calls),
    });
    assert.equal(result.source, 'bundled');
    assert.equal(cache.active, null, 'invalid payload never replaces the cache');
  }

  {
    const goodContent = fixture('last-good');
    const goodManifest = await makeManifest('last-good', goodContent);
    const cache = makeCache();
    const initialCalls = [];
    await remoteResult({
      manifest: goodManifest,
      content: goodContent,
      cache,
      fetcher: makeFetcher(manifestUrl, goodManifest, goodContent, initialCalls),
    });
    const candidateContent = fixture('bad-update', 'MSFT');
    const candidateManifest = await makeManifest('bad-update', candidateContent, true);
    const result = await remoteResult({
      manifest: candidateManifest,
      content: candidateContent,
      cache,
      fetcher: makeFetcher(manifestUrl, candidateManifest, candidateContent, []),
    });
    assert.equal(result.source, 'cached');
    assert.equal(cache.active.manifest.dataVersion, 'last-good');
    assert.equal(result.snapshot.data.datasetId, 'dataset-last-good');
  }

  {
    const content = fixture('corrupt-cache');
    const manifest = await makeManifest('corrupt-cache', content);
    const cache = makeCache();
    const initialCalls = [];
    await remoteResult({
      manifest,
      content,
      cache,
      fetcher: makeFetcher(manifestUrl, manifest, content, initialCalls),
    });
    cache.active.payloads.data[0] ^= 0xff;
    const result = await remoteResult({
      manifest,
      content,
      cache,
      fetcher: async () => {
        throw new Error('offline after cache corruption');
      },
    });
    assert.equal(result.source, 'bundled');
  }

  {
    const cache = makeCache();
    let fetchCount = 0;
    const result = await remoteResult({
      manifestUrl: 'https://raw.githubusercontent.com/<user>/<repo>/data-feed/data/manifest.json',
      cache,
      fetcher: async () => {
        fetchCount += 1;
        throw new Error('placeholder must not fetch');
      },
    });
    assert.equal(result.source, 'bundled');
    assert.equal(result.reason, 'placeholder-url');
    assert.equal(fetchCount, 0);
  }

  console.log('Remote snapshot checks passed: success, replacement, no-op, offline cache, bad checksum, corrupt cache, and placeholder.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
