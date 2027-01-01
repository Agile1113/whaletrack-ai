import * as Crypto from 'expo-crypto';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import {
  AI_SUMMARY_ENDPOINT,
  REMOTE_MANIFEST_URL,
  hasConfiguredManifestUrl,
} from '../config/dataSource';
import bundledManifest from '../../data/manifest.json';
import {
  buildSnapshot,
  bundledSnapshot,
} from './data';
import { loadRemoteSnapshot } from './remoteSnapshotCore.cjs';
import { snapshotStorage } from './snapshotStorage';
import {
  prepareBundledDatabase,
  prepareDatabase,
} from './snapshotDatabase';

const REFRESH_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const DataSnapshotContext = createContext(null);

function fallbackAsOf(snapshot) {
  return {
    filingsCheckedThrough:
      snapshot.coverage.checkedThrough || snapshot.coverage.filedTo || 'Unknown',
    priceDate: snapshot.priceMetadata.priceDate || 'Unknown',
  };
}

function bytesToHex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

async function sha256(bytes) {
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes);
  return bytesToHex(digest);
}

async function responseFetcher(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json, application/octet-stream' },
      signal: controller.signal,
    });
    if (!response.ok) {
      clearTimeout(timeout);
      return { ok: false, status: response.status };
    }
    return {
      ok: true,
      status: response.status,
      json: async () => {
        try {
          return await response.json();
        } finally {
          clearTimeout(timeout);
        }
      },
      arrayBuffer: async () => {
        try {
          return await response.arrayBuffer();
        } finally {
          clearTimeout(timeout);
        }
      },
    };
  } catch (error) {
    clearTimeout(timeout);
    throw error;
  }
}

export function DataSnapshotProvider({ children }) {
  const [state, setState] = useState(() => ({
    snapshot: bundledSnapshot,
    source: 'bundled',
    dataVersion: bundledManifest.dataVersion || bundledSnapshot.datasetId,
    asOf: bundledManifest.asOf || fallbackAsOf(bundledSnapshot),
    aiSummaryEndpoint:
      bundledManifest.aiSummaryEndpoint ||
      bundledManifest.summary?.endpoint ||
      AI_SUMMARY_ENDPOINT,
    databaseName: null,
  }));
  const active = useRef(true);
  const lastAttemptAt = useRef(0);
  const inFlight = useRef(null);
  const databaseNameRef = useRef(null);

  const applyResult = useCallback((result, databaseName = null) => {
    if (!active.current) return;
    if (databaseName) databaseNameRef.current = databaseName;
    const payload = result.snapshot || bundledSnapshot;
    const snapshot = payload.data
      ? buildSnapshot(payload.data, payload.funds, payload.prices)
      : payload;
    setState({
      snapshot,
      source: result.source || 'bundled',
      dataVersion:
        result.manifest?.dataVersion ||
        (result.source === 'bundled'
          ? bundledManifest.dataVersion
          : snapshot.datasetId),
      asOf: result.manifest?.asOf || bundledManifest.asOf || fallbackAsOf(snapshot),
      aiSummaryEndpoint:
        result.manifest?.aiSummaryEndpoint ||
        result.manifest?.summary?.endpoint ||
        bundledManifest.aiSummaryEndpoint ||
        bundledManifest.summary?.endpoint ||
        AI_SUMMARY_ENDPOINT,
      databaseName: databaseName || null,
    });
  }, []);

  const refresh = useCallback(
    async (force = false) => {
      if (inFlight.current) return inFlight.current;
      if (!hasConfiguredManifestUrl(REMOTE_MANIFEST_URL)) {
        if (Platform.OS === 'web' || databaseNameRef.current) return;
        const operation = (async () => {
          try {
            const bundledDatabaseName = await prepareBundledDatabase(
              bundledSnapshot.datasetId,
            );
            databaseNameRef.current = bundledDatabaseName;
            applyResult(
              { snapshot: bundledSnapshot, source: 'bundled' },
              bundledDatabaseName,
            );
          } catch (error) {
            console.warn('Bundled WhaleTrack index could not be prepared:', error?.message);
          }
        })();
        inFlight.current = operation;
        try {
          await operation;
        } finally {
          inFlight.current = null;
        }
        return;
      }
      if (
        !force &&
        Date.now() - lastAttemptAt.current < REFRESH_COOLDOWN_MS
      ) {
        return;
      }
      lastAttemptAt.current = Date.now();
      const operation = (async () => {
        const result = await loadRemoteSnapshot({
          manifestUrl: REMOTE_MANIFEST_URL,
          fetcher: responseFetcher,
          sha256,
          cache: snapshotStorage,
          bundled: { snapshot: bundledSnapshot },
          includeDatabase: Platform.OS !== 'web',
          prepareDatabase: async (bytes, _manifest, datasetId) =>
            prepareDatabase(bytes, datasetId),
        });

        if (result.source === 'bundled' && Platform.OS !== 'web') {
          const bundledDatabaseName = await prepareBundledDatabase(
            bundledSnapshot.datasetId,
          );
          applyResult(result, bundledDatabaseName);
          return;
        }
        applyResult(result, result.databaseName || databaseNameRef.current);
      })();
      inFlight.current = operation;
      try {
        await operation;
      } catch (error) {
        // The provider remains on its bundled or previously cached data state.
        console.warn('WhaleTrack data refresh kept the last usable snapshot:', error?.message);
      } finally {
        inFlight.current = null;
      }
    },
    [applyResult],
  );

  useEffect(() => {
    active.current = true;
    void refresh(true);
    return () => {
      active.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void refresh(false);
    });
    return () => subscription.remove();
  }, [refresh]);

  const contextValue = useMemo(
    () => ({
      ...state.snapshot,
      source: state.source,
      dataVersion: state.dataVersion,
      asOf: state.asOf,
      aiSummaryEndpoint: state.aiSummaryEndpoint,
      databaseName: state.databaseName,
      refreshNow: () => refresh(true),
    }),
    [refresh, state],
  );

  return (
    <DataSnapshotContext.Provider value={contextValue}>
      {children}
    </DataSnapshotContext.Provider>
  );
}

export function useDataSnapshot() {
  const value = useContext(DataSnapshotContext);
  if (!value) {
    throw new Error('useDataSnapshot must be used inside DataSnapshotProvider.');
  }
  return value;
}
