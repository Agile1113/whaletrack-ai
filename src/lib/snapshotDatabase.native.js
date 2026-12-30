import { Asset } from 'expo-asset';
import { Directory, File } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';
import { gunzipSync } from 'fflate';

const bundledDatabaseAsset = require('../../assets/whaletrack.db.gz');

function safeName(value) {
  return String(value || 'snapshot').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}

export function databaseNameForDataset(datasetId) {
  return `whaletrack-v2-${safeName(datasetId)}.db`;
}

async function validateDatabaseFile(databaseName, expectedDatasetId) {
  const database = await SQLite.openDatabaseAsync(databaseName);
  try {
    const schema = await database.getFirstAsync('PRAGMA user_version');
    if (Number(schema?.user_version) !== 1) {
      throw new Error('Downloaded snapshot uses an unsupported SQLite schema.');
    }
    const check = await database.getFirstAsync('PRAGMA integrity_check');
    if (check?.integrity_check !== 'ok') {
      throw new Error('Downloaded snapshot failed SQLite integrity validation.');
    }
    const row = await database.getFirstAsync(
      'SELECT value FROM meta WHERE key = ?',
      'datasetId',
    );
    if (!row || JSON.parse(row.value) !== expectedDatasetId) {
      throw new Error('SQLite data version does not match the JSON manifest.');
    }
    await database.execAsync('PRAGMA query_only = ON;');
  } finally {
    await database.closeAsync();
  }
}

export async function bundledDatabaseBytes() {
  const asset = await Asset.fromModule(bundledDatabaseAsset).downloadAsync();
  if (!asset.localUri) throw new Error('Bundled compressed SQLite snapshot is unavailable.');
  return new File(asset.localUri).bytes();
}

export async function prepareDatabase(gzipBytes, expectedDatasetId) {
  const directoryPath = SQLite.defaultDatabaseDirectory;
  if (!directoryPath) throw new Error('SQLite database directory is unavailable.');
  const directory = new Directory(directoryPath);
  directory.create({ intermediates: true, idempotent: true });
  const databaseName = databaseNameForDataset(expectedDatasetId);
  const finalFile = new File(directory, databaseName);

  if (finalFile.exists) {
    try {
      await validateDatabaseFile(databaseName, expectedDatasetId);
      return databaseName;
    } catch {
      finalFile.delete();
    }
  }

  let databaseBytes;
  try {
    databaseBytes = gunzipSync(gzipBytes);
  } catch {
    throw new Error('Compressed SQLite snapshot could not be decompressed.');
  }
  const sqliteHeader = new TextDecoder().decode(databaseBytes.subarray(0, 16));
  if (sqliteHeader !== 'SQLite format 3\u0000') {
    throw new Error('Decompressed data is not a SQLite database.');
  }

  const stagingName = `whaletrack-stage-${safeName(expectedDatasetId)}-${Date.now().toString(36)}.db`;
  const stagingFile = new File(directory, stagingName);
  try {
    stagingFile.create({ intermediates: true });
    await stagingFile.write(databaseBytes);
    await validateDatabaseFile(stagingName, expectedDatasetId);
    await stagingFile.move(finalFile);
    return databaseName;
  } catch (error) {
    if (stagingFile.exists) stagingFile.delete();
    throw error;
  }
}

export async function prepareBundledDatabase(expectedDatasetId) {
  return prepareDatabase(await bundledDatabaseBytes(), expectedDatasetId);
}
