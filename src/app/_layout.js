import { Stack } from 'expo-router';
import React from 'react';
import { Platform } from 'react-native';
import { SubscriptionProvider } from '../lib/billing';
import { NativeDatabaseBridge, WebPreviewDatabase } from '../lib/database';
import {
  DataSnapshotProvider,
  useDataSnapshot,
} from '../lib/dataSnapshotContext';

function AppRoutes() {
  const { databaseName, datasetId } = useDataSnapshot();
  const routes = (
    <SubscriptionProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="stock/[ticker]" />
        <Stack.Screen name="ai-summary" />
        <Stack.Screen name="paywall" options={{ presentation: 'modal' }} />
      </Stack>
    </SubscriptionProvider>
  );

  if (Platform.OS === 'web') {
    return <WebPreviewDatabase>{routes}</WebPreviewDatabase>;
  }
  return (
    <NativeDatabaseBridge databaseName={databaseName} datasetId={datasetId}>
      {routes}
    </NativeDatabaseBridge>
  );
}

export default function RootLayout() {
  return (
    <DataSnapshotProvider>
      <AppRoutes />
    </DataSnapshotProvider>
  );
}
