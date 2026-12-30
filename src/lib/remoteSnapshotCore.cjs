const PAYLOAD_KEYS = ['data', 'funds', 'prices', 'database'];
const REQUIRED_SUMMARY_KEYS = ['data', 'funds', 'prices'];

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new Error('Remote snapshot payload was not binary data.');
}

function isManifestConfigured(url) {
  const value = String(url || '').trim();
  return Boolean(
    value.startsWith('https://') &&
      !value.includes('<user>') &&
      !value.includes('<repo>') &&
      !value.includes('YOUR_REPOSITORY'),
  );
}

function validateManifest(manifest) {
  if (
    !manifest ||
    manifest.schemaVersion !== 1 ||
    typeof manifest.dataVersion !== 'string' ||
    !manifest.dataVersion ||
    !manifest.asOf ||
    typeof manifest.asOf.filingsCheckedThrough !== 'string' ||
    typeof manifest.asOf.priceDate !== 'string' ||
    !manifest.payloads
  ) {
    throw new Error('Remote data manifest has an unsupported structure.');
  }
  for (const key of PAYLOAD_KEYS) {
    const entry = manifest.payloads[key];
    if (
      !entry ||
      typeof entry.url !== 'string' ||
      !entry.url.startsWith('https://') ||
      !/^[a-f0-9]{64}$/i.test(entry.sha256 || '') ||
      !Number.isSafeInteger(entry.sizeBytes) ||
      entry.sizeBytes < 1
    ) {
      throw new Error(`Remote manifest is missing a valid ${key} payload.`);
    }
  }
}

function samePayloadChecksums(left, right, keys) {
  return keys.every(
    (key) =>
      left?.payloads?.[key]?.sha256?.toLowerCase() ===
      right?.payloads?.[key]?.sha256?.toLowerCase(),
  );
}

function parseJsonPayload(bytes, key) {
  try {
    return JSON.parse(new TextDecoder().decode(asBytes(bytes)));
  } catch {
    throw new Error(`Remote ${key} payload is not valid JSON.`);
  }
}

function validateSummaryPayloads(payloads) {
  const data = payloads.data;
  const funds = payloads.funds;
  const prices = payloads.prices;
  if (
    !data ||
    typeof data.datasetId !== 'string' ||
    !data.coverage ||
    !data.stocks ||
    !Array.isArray(data.universe)
  ) {
    throw new Error('Remote ticker data is missing required fields.');
  }
  if (
    !funds ||
    !Array.isArray(funds.funds) ||
    funds.coverage?.datasetId !== data.datasetId
  ) {
    throw new Error('Remote fund data does not match the ticker-data version.');
  }
  if (
    !prices ||
    !prices.metadata ||
    typeof prices.metadata.priceDate !== 'string'
  ) {
    throw new Error('Remote price data is missing its as-of date.');
  }
  return { data, funds, prices };
}

async function digestMatches(bytes, expectedSha256, expectedSize, sha256) {
  if (asBytes(bytes).byteLength !== expectedSize) return false;
  const actual = String(await sha256(asBytes(bytes))).toLowerCase();
  return actual === String(expectedSha256).toLowerCase();
}

async function validateCachedSnapshot({
  cached,
  sha256,
  includeDatabase,
}) {
  if (!cached?.manifest || !cached?.payloads) return null;
  try {
    validateManifest(cached.manifest);
    const keys = includeDatabase
      ? PAYLOAD_KEYS
      : REQUIRED_SUMMARY_KEYS;
    const parsed = {};
    for (const key of keys) {
      const bytes = cached.payloads[key];
      if (
        !bytes ||
        !(await digestMatches(
          bytes,
          cached.manifest.payloads[key].sha256,
          cached.manifest.payloads[key].sizeBytes,
          sha256,
        ))
      ) {
        return null;
      }
      if (key !== 'database') parsed[key] = parseJsonPayload(bytes, key);
    }
    return {
      manifest: cached.manifest,
      payloads: cached.payloads,
      parsed: validateSummaryPayloads(parsed),
    };
  } catch {
    return null;
  }
}

function responseOk(response) {
  return response && response.ok === true;
}

function cacheBustedUrl(url, key, value) {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

async function responseBytes(response) {
  if (typeof response.bytes === 'function') return asBytes(await response.bytes());
  return asBytes(await response.arrayBuffer());
}

async function loadRemoteSnapshot({
  manifestUrl,
  fetcher,
  sha256,
  cache,
  bundled,
  includeDatabase = true,
  prepareDatabase = async () => {},
}) {
  if (!isManifestConfigured(manifestUrl)) {
    return { ...bundled, source: 'bundled', reason: 'placeholder-url' };
  }

  let cachedRaw = null;
  try {
    cachedRaw = await cache.readActive();
  } catch {
    cachedRaw = null;
  }
  const cached = await validateCachedSnapshot({
    cached: cachedRaw,
    sha256,
    includeDatabase,
  });
  let cachedDatabaseName = null;
  let usableCache = cached;
  if (cached && includeDatabase) {
    try {
      cachedDatabaseName = await prepareDatabase(
        cached.payloads.database,
        cached.manifest,
        cached.parsed.data.datasetId,
      );
    } catch {
      usableCache = null;
    }
  }
  const requiredKeys = includeDatabase
    ? PAYLOAD_KEYS
    : REQUIRED_SUMMARY_KEYS;

  try {
    const manifestResponse = await fetcher(
      cacheBustedUrl(manifestUrl, '_refresh', Date.now()),
    );
    if (!responseOk(manifestResponse)) {
      throw new Error(`Manifest request failed (${manifestResponse?.status || 'network'}).`);
    }
    const manifest = await manifestResponse.json();
    validateManifest(manifest);

    if (
      usableCache &&
      usableCache.manifest.dataVersion === manifest.dataVersion &&
      samePayloadChecksums(usableCache.manifest, manifest, requiredKeys)
    ) {
      return {
        snapshot: usableCache.parsed,
        manifest: usableCache.manifest,
        payloads: usableCache.payloads,
        source: 'cached',
        databaseName: cachedDatabaseName,
      };
    }

    const payloads = {};
    const parsed = {};
    for (const key of requiredKeys) {
      const entry = manifest.payloads[key];
      let bytes =
        usableCache &&
        usableCache.manifest.payloads[key]?.sha256?.toLowerCase() ===
          entry.sha256.toLowerCase()
          ? usableCache.payloads[key]
          : null;
      if (!bytes) {
        const response = await fetcher(
          cacheBustedUrl(entry.url, 'v', manifest.dataVersion),
        );
        if (!responseOk(response)) {
          throw new Error(`${key} download failed (${response?.status || 'network'}).`);
        }
        bytes = await responseBytes(response);
      }
      if (!(await digestMatches(bytes, entry.sha256, entry.sizeBytes, sha256))) {
        throw new Error(`${key} checksum does not match the manifest.`);
      }
      payloads[key] = bytes;
      if (key !== 'database') parsed[key] = parseJsonPayload(bytes, key);
    }
    const snapshot = validateSummaryPayloads(parsed);
    let databaseName = cachedDatabaseName;
    if (includeDatabase) {
      databaseName = await prepareDatabase(
        payloads.database,
        manifest,
        snapshot.data.datasetId,
      );
    }
    await cache.writeCandidate(manifest.dataVersion, manifest, payloads);
    await cache.activate(manifest.dataVersion);
    return {
      snapshot,
      manifest,
      payloads,
      source: 'remote',
      databaseName,
    };
  } catch (error) {
    if (usableCache) {
      return {
        snapshot: usableCache.parsed,
        manifest: usableCache.manifest,
        payloads: usableCache.payloads,
        source: 'cached',
        reason: error?.message || 'remote-unavailable',
        databaseName: cachedDatabaseName,
      };
    }
    return {
      ...bundled,
      source: 'bundled',
      reason: error?.message || 'remote-unavailable',
    };
  }
}

module.exports = {
  PAYLOAD_KEYS,
  isManifestConfigured,
  loadRemoteSnapshot,
  validateManifest,
  validateSummaryPayloads,
};
