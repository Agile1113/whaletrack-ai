function usableSummaryEndpoint(value) {
  const endpoint = String(value || '').trim();
  if (!endpoint || endpoint.includes('<') || endpoint.includes('YOUR_')) return false;
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function summaryRequestUrl(endpoint, metadata = {}) {
  if (!usableSummaryEndpoint(endpoint)) return null;
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(metadata)) {
    if (value !== null && value !== undefined && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function fetchRemoteSummary(endpoint, metadata, fetcher = fetch) {
  const url = summaryRequestUrl(endpoint, metadata);
  if (!url) return null;
  const response = await fetcher(url, {
    headers: { Accept: 'application/json' },
  });
  if (!response?.ok) return null;
  const body = await response.json();
  const summary = typeof body?.summary === 'string' ? body.summary.trim() : '';
  return summary ? summary.slice(0, 12000) : null;
}

module.exports = { fetchRemoteSummary, summaryRequestUrl, usableSummaryEndpoint };
