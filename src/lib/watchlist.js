import Storage from 'expo-sqlite/kv-store';

const WATCHLIST_KEY = 'whaletrack:premium-watchlist:v1';

export async function getWatchlist() {
  const value = await Storage.getItem(WATCHLIST_KEY);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? [...new Set(parsed.map((ticker) => String(ticker).toUpperCase()))]
      : [];
  } catch {
    return [];
  }
}

export async function saveWatchlist(tickers) {
  const normalized = [...new Set(tickers.map((ticker) => String(ticker).toUpperCase()))];
  await Storage.setItem(WATCHLIST_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function toggleWatchlist(ticker) {
  const current = await getWatchlist();
  const normalized = String(ticker).toUpperCase();
  const next = current.includes(normalized)
    ? current.filter((item) => item !== normalized)
    : [...current, normalized];
  return saveWatchlist(next);
}
