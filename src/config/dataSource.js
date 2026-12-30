// Replace this one value after publishing the public data manifest.
export const REMOTE_MANIFEST_URL =
  'https://raw.githubusercontent.com/<user>/<repo>/data-feed/data/manifest.json';

export function hasConfiguredManifestUrl(url = REMOTE_MANIFEST_URL) {
  const value = String(url || '').trim();
  return Boolean(
    value.startsWith('https://') &&
      !value.includes('<user>') &&
      !value.includes('<repo>') &&
      !value.includes('YOUR_REPOSITORY'),
  );
}
