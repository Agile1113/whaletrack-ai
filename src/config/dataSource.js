// Public data manifest published by GitHub Actions to the data-feed branch.
export const REMOTE_MANIFEST_URL =
  'https://raw.githubusercontent.com/Agile1113/whaletrack-ai/data-feed/data/manifest.json';

export function hasConfiguredManifestUrl(url = REMOTE_MANIFEST_URL) {
  const value = String(url || '').trim();
  return Boolean(
    value.startsWith('https://') &&
      !value.includes('<user>') &&
      !value.includes('<repo>') &&
      !value.includes('YOUR_REPOSITORY'),
  );
}
