import React, { createContext, useCallback, useContext } from 'react';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import * as SQLite from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

const DatabaseContext = createContext(null);
const ACTIVE_DATABASE_KEY = 'whaletrack:active-data-database:v2';
const LEGACY_ACTIVE_DATABASE_KEY = 'whaletrack:active-data-database:v1';

async function initializeDatabase(database, databaseName, datasetId) {
  const version = await database.getFirstAsync('PRAGMA user_version');
  if (Number(version?.user_version) !== 1) {
    throw new Error('The local holdings index uses an unsupported schema.');
  }
  const storedId = await database.getFirstAsync(
    'SELECT value FROM meta WHERE key = ?',
    'datasetId',
  );
  if (!storedId || JSON.parse(storedId.value) !== datasetId) {
    throw new Error('The summary and local holdings index versions do not match.');
  }
  await database.execAsync('PRAGMA query_only = ON;');

  const previousName =
    (await Storage.getItem(ACTIVE_DATABASE_KEY)) ||
    (await Storage.getItem(LEGACY_ACTIVE_DATABASE_KEY));
  await Storage.setItem(ACTIVE_DATABASE_KEY, databaseName);
  await Storage.removeItem(LEGACY_ACTIVE_DATABASE_KEY);
  if (
    previousName &&
    previousName !== databaseName &&
    previousName.startsWith('whaletrack-')
  ) {
    try {
      await SQLite.deleteDatabaseAsync(previousName);
    } catch (error) {
      console.warn('Previous local holdings index could not be removed:', error?.message);
    }
  }
}

function SQLiteContextBridge({ children }) {
  const database = useSQLiteContext();
  return (
    <DatabaseContext.Provider value={database}>
      {children}
    </DatabaseContext.Provider>
  );
}

export function NativeDatabaseBridge({ children, databaseName, datasetId }) {
  const onInit = useCallback(
    (database) => initializeDatabase(database, databaseName, datasetId),
    [databaseName, datasetId],
  );
  if (!databaseName) return <WebPreviewDatabase>{children}</WebPreviewDatabase>;
  return (
    <SQLiteProvider
      key={databaseName}
      databaseName={databaseName}
      onInit={onInit}
    >
      <SQLiteContextBridge>{children}</SQLiteContextBridge>
    </SQLiteProvider>
  );
}

export function useWhaleDatabase() {
  return useContext(DatabaseContext);
}

export function WebPreviewDatabase({ children }) {
  return (
    <DatabaseContext.Provider value={null}>
      {children}
    </DatabaseContext.Provider>
  );
}
