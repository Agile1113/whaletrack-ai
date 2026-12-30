const DATABASE_NAME = 'whaletrack-snapshot-cache-v1';
const SNAPSHOT_STORE = 'snapshots';
const META_STORE = 'meta';
const ACTIVE_KEY = 'active';

function openCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOT_STORE)) {
        database.createObjectStore(SNAPSHOT_STORE);
      }
      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local data cache.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('Local cache write was aborted.'));
    transaction.onerror = () => reject(transaction.error || new Error('Local cache write failed.'));
  });
}

export const snapshotStorage = {
  async readActive() {
    const database = await openCache();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(
          [SNAPSHOT_STORE, META_STORE],
          'readonly',
        );
        const meta = transaction.objectStore(META_STORE);
        const snapshots = transaction.objectStore(SNAPSHOT_STORE);
        const activeRequest = meta.get(ACTIVE_KEY);
        activeRequest.onsuccess = () => {
          if (!activeRequest.result) {
            resolve(null);
            return;
          }
          const snapshotRequest = snapshots.get(activeRequest.result);
          snapshotRequest.onsuccess = () => resolve(snapshotRequest.result ?? null);
          snapshotRequest.onerror = () =>
            reject(snapshotRequest.error || new Error('Could not read local data cache.'));
        };
        activeRequest.onerror = () =>
          reject(activeRequest.error || new Error('Could not read local data cache.'));
        transaction.onabort = () =>
          reject(transaction.error || new Error('Local cache read was aborted.'));
      });
    } finally {
      database.close();
    }
  },

  async writeCandidate(version, manifest, payloads) {
    const database = await openCache();
    try {
      const transaction = database.transaction([SNAPSHOT_STORE, META_STORE], 'readwrite');
      const candidateId = `${String(version)}-${Date.now().toString(36)}`;
      transaction.objectStore(SNAPSHOT_STORE).put(
        { manifest, payloads },
        candidateId,
      );
      transaction.objectStore(META_STORE).put(
        candidateId,
        `pending:${String(version)}`,
      );
      await transactionDone(transaction);
    } finally {
      database.close();
    }
  },

  async activate(version) {
    const database = await openCache();
    try {
      const transaction = database.transaction([SNAPSHOT_STORE, META_STORE], 'readwrite');
      const snapshots = transaction.objectStore(SNAPSHOT_STORE);
      const meta = transaction.objectStore(META_STORE);
      const pendingKey = `pending:${String(version)}`;
      const pendingRequest = meta.get(pendingKey);
      pendingRequest.onsuccess = () => {
        const id = pendingRequest.result;
        if (!id) {
          transaction.abort();
          return;
        }
        const candidateRequest = snapshots.get(id);
        candidateRequest.onsuccess = () => {
          if (!candidateRequest.result) {
            transaction.abort();
            return;
          }
          meta.put(id, ACTIVE_KEY);
          meta.delete(pendingKey);
          const keysRequest = snapshots.getAllKeys();
          keysRequest.onsuccess = () => {
            for (const key of keysRequest.result) {
              if (key !== id) snapshots.delete(key);
            }
          };
        };
        candidateRequest.onerror = () => transaction.abort();
      };
      pendingRequest.onerror = () => transaction.abort();
      await transactionDone(transaction);
    } finally {
      database.close();
    }
  },
};
