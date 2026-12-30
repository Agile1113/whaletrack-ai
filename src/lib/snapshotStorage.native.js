import { Directory, File, Paths } from 'expo-file-system';
import Storage from 'expo-sqlite/kv-store';

const ACTIVE_KEY = 'whaletrack:snapshot-cache:active:v1';
const PENDING_PREFIX = 'whaletrack:snapshot-cache:pending:v1:';
const SNAPSHOTS_DIRECTORY = new Directory(Paths.document, 'whaletrack-snapshots');

function safeId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
}

function ensureDirectory(directory) {
  if (!directory.exists) {
    directory.create({ intermediates: true, idempotent: true });
  }
}

function fileIn(directory, name) {
  return new File(directory, name);
}

async function readSnapshot(id) {
  if (!id) return null;
  const directory = new Directory(SNAPSHOTS_DIRECTORY, id);
  if (!directory.exists) return null;
  const manifestFile = fileIn(directory, 'manifest.json');
  if (!manifestFile.exists) return null;
  let manifest;
  try {
    manifest = JSON.parse(await manifestFile.text());
  } catch {
    return null;
  }
  const payloads = {};
  for (const key of ['data', 'funds', 'prices', 'database']) {
    const file = fileIn(directory, `${key}.bin`);
    if (file.exists) payloads[key] = await file.bytes();
  }
  return { manifest, payloads };
}

export const snapshotStorage = {
  async readActive() {
    return readSnapshot(await Storage.getItem(ACTIVE_KEY));
  },

  async writeCandidate(version, manifest, payloads) {
    ensureDirectory(SNAPSHOTS_DIRECTORY);
    const versionKey = safeId(version);
    const candidateId = `${versionKey}-${Date.now().toString(36)}`;
    const directory = new Directory(SNAPSHOTS_DIRECTORY, candidateId);
    directory.create({ intermediates: true });
    await fileIn(directory, 'manifest.json').write(JSON.stringify(manifest));
    for (const [key, bytes] of Object.entries(payloads)) {
      await fileIn(directory, `${key}.bin`).write(bytes);
    }
    await Storage.setItem(`${PENDING_PREFIX}${versionKey}`, candidateId);
  },

  async activate(version) {
    const versionKey = safeId(version);
    const pendingKey = `${PENDING_PREFIX}${versionKey}`;
    const candidateId = await Storage.getItem(pendingKey);
    if (!candidateId) throw new Error('No validated snapshot candidate is staged.');
    await Storage.setItem(ACTIVE_KEY, candidateId);
    await Storage.removeItem(pendingKey);
    try {
      for (const child of SNAPSHOTS_DIRECTORY.list()) {
        if (child.name !== candidateId) child.delete();
      }
    } catch {
      // The active pointer is already safe; stale versions can be removed later.
    }
  },
};
