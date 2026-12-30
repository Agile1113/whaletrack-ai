import React, { useState } from 'react';
import { router } from 'expo-router';
import { Text } from 'react-native';
import {
  Button,
  Card,
  DataBanner,
  PageTitle,
  Screen,
  SectionTitle,
  SourceNote,
  C,
  formatExactCount,
} from '../../components/ui';
import { useDataSnapshot } from '../../lib/dataSnapshotContext';
import { useSubscription } from '../../lib/billing';

export default function ProfileScreen() {
  const {
    coverage,
    datasetId,
    funds,
    priceMetadata,
    stocks,
    source,
    dataVersion,
    asOf,
  } = useDataSnapshot();
  const { configured, entitled, loading, restore } = useSubscription();
  const [message, setMessage] = useState('');

  async function restorePurchases() {
    const result = await restore();
    setMessage(result.message);
  }

  return (
    <Screen testID="screen-profile">
      <PageTitle
        eyebrow="Account and preferences"
        subtitle="This build has no sign-in or server account."
      >
        Profile
      </PageTitle>
      <DataBanner compact />

      <ViewDemoCard />

      <Card>
        <SectionTitle>Subscription status</SectionTitle>
        <Text style={{ color: entitled ? C.green : C.text, fontSize: 15, fontWeight: '800' }}>
          {loading ? 'Checking store status…' : entitled ? 'Premium active' : 'Free'}
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          {configured
            ? 'Status comes from the configured RevenueCat premium entitlement.'
            : 'Store billing is not configured. No payment or subscription can start in this build.'}
        </Text>
        <Button
          onPress={() => router.push('/paywall')}
          testID="profile-manage-premium"
          tone="premium"
        >
          View Premium features
        </Button>
        <Button
          onPress={restorePurchases}
          testID="profile-restore-purchases"
          tone="secondary"
        >
          Restore purchases
        </Button>
        {message ? (
          <Text accessibilityLiveRegion="polite" style={{ color: C.gold, fontSize: 12, marginTop: 10 }}>
            {message}
          </Text>
        ) : null}
      </Card>

      <SectionTitle>Settings and data</SectionTitle>
      <Card>
        <Text style={{ color: C.text, fontSize: 14, fontWeight: '800' }}>
          Offline snapshot
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          Dataset {datasetId} · version {String(dataVersion).slice(0, 16)} · {source} source.
          The app includes {formatExactCount(stocks.length)} searchable tickers and{' '}
          {formatExactCount(funds.length)} reporting managers. When configured, it checks
          the public feed on launch and resume; a validated local cache or bundled copy
          remains available offline.
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 8 }}>
          SEC filing data: {coverage.filedFrom}–{coverage.filedTo}; checked through{' '}
          {asOf.filingsCheckedThrough || coverage.checkedThrough}. Latest close date:{' '}
          {asOf.priceDate || priceMetadata.priceDate}.
        </Text>
      </Card>

      <Card>
        <Text style={{ color: C.text, fontSize: 14, fontWeight: '800' }}>
          Privacy and account
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          Search and the optional Premium watchlist stay on this device. This build has
          no user registration, analytics SDK, or payment collection.
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          Because there is no user account, account deletion is not available or needed
          in this build. Add an in-app account deletion flow before adding accounts.
        </Text>
      </Card>

      <Card>
        <Text style={{ color: C.text, fontSize: 14, fontWeight: '800' }}>
          Research disclaimer
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          For informational and educational use only. Not investment, legal, or tax
          advice. 13F disclosures are delayed, may be amended, and do not show every
          position or current trading activity.
        </Text>
      </Card>
      <SourceNote />
    </Screen>
  );
}

function ViewDemoCard() {
  return (
    <Card>
      <Text style={{ color: C.gold, fontSize: 11, fontWeight: '900', letterSpacing: 0.8 }}>
        DEMO PROFILE
      </Text>
      <Text style={{ color: C.text, fontSize: 16, fontWeight: '800', marginTop: 7 }}>
        Demo account
      </Text>
      <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>
        demo@whaletrack.example
      </Text>
      <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 8 }}>
        Profile details are placeholders. This app does not create or authenticate accounts.
      </Text>
    </Card>
  );
}
