import React, { useState } from 'react';
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  Card,
  PageTitle,
  Screen,
  C,
  formatMoney,
} from '../components/ui';
import { useSubscription } from '../lib/billing';
import proposal from '../lib/subscriptionProposal.json';

function proposalPrice(value) {
  return formatMoney(value);
}

export default function PaywallScreen() {
  const { configured, entitled, loading, message, packages, purchase, refresh, restore } =
    useSubscription();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function startPurchase(packageToPurchase) {
    setBusy(true);
    const result = await purchase(packageToPurchase);
    setNotice(result.message);
    setBusy(false);
  }

  async function restorePurchases() {
    setBusy(true);
    const result = await restore();
    setNotice(result.message);
    setBusy(false);
  }

  async function checkStore() {
    setBusy(true);
    await refresh();
    setNotice('Store configuration checked. The displayed price comes from the store when configured.');
    setBusy(false);
  }

  return (
    <Screen testID="screen-paywall">
      <Button
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/profile'))}
        testID="paywall-back"
        tone="secondary"
      >
        Back to app
      </Button>
      <PageTitle
        eyebrow="Optional subscription"
        subtitle="Premium adds larger research views. No payment is active in this build."
      >
        WhaleTrack Premium
      </PageTitle>

      <Card>
        <Text style={{ color: entitled ? C.green : C.text, fontSize: 14, fontWeight: '800' }}>
          {entitled ? 'Premium entitlement active' : 'Free access'}
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 7 }}>
          Free includes ticker search, reported ownership, institution counts, and the
          top 10 holders. Premium is planned for the full holder list, complete
          quarter-change details, expanded data-generated summaries, and an on-device
          watchlist filter for the bundled change feed.
        </Text>
      </Card>

      {!configured || !packages.length ? (
        <Card>
          <Text style={{ color: C.gold, fontSize: 13, fontWeight: '800' }}>
            Proposed launch price · not purchasable
          </Text>
          <Text style={{ color: C.text, fontSize: 21, fontWeight: '800', marginTop: 9 }}>
            {proposalPrice(proposal.monthlyUSD)} / month
          </Text>
          <Text style={{ color: C.text, fontSize: 21, fontWeight: '800', marginTop: 5 }}>
            {proposalPrice(proposal.annualUSD)} / year
          </Text>
          <Text style={{ color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 9 }}>
            These are planning figures only, not store prices or an active offer.
            Purchases remain disabled until store products, RevenueCat keys, and
            platform accounts are configured.
          </Text>
        </Card>
      ) : null}

      {configured && packages.length ? (
        <Card>
          <Text style={{ color: C.text, fontSize: 14, fontWeight: '800' }}>
            Current store offering
          </Text>
          <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 }}>
            The product title and price below come from the active store offering.
          </Text>
          {packages.map((item) => (
            <View
              key={item.identifier}
              style={{
                borderBottomColor: C.border,
                borderBottomWidth: 1,
                paddingVertical: 12,
              }}
            >
              <Text style={{ color: C.text, fontSize: 14, fontWeight: '800' }}>
                {item.product?.title || item.identifier}
              </Text>
              <Text style={{ color: C.accent, fontSize: 13, marginTop: 4 }}>
                {item.product?.priceString || 'Store price unavailable'}
              </Text>
              {item.product?.description ? (
                <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 4 }}>
                  {item.product.description}
                </Text>
              ) : null}
              <Text style={{ color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 6 }}>
                Subscription renews automatically unless cancelled through the store
                before renewal. The store displays the billing period and price before
                purchase.
              </Text>
              <Button
                disabled={busy || loading || !item.product?.priceString}
                onPress={() => startPurchase(item)}
                testID={`purchase-${item.identifier}`}
              >
                {busy ? 'Working…' : 'Continue with store'}
              </Button>
            </View>
          ))}
        </Card>
      ) : null}

      <Card>
        <Text style={{ color: C.text, fontSize: 13, fontWeight: '800' }}>
          Store setup status
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          {configured
            ? packages.length
              ? 'The active offering loaded. This UI uses store-returned prices.'
              : 'RevenueCat responded, but no current products are available.'
            : message || 'RevenueCat is not configured; no payment request is possible.'}
        </Text>
        <Button
          disabled={busy || loading}
          onPress={checkStore}
          testID="paywall-check-store"
          tone="secondary"
        >
          Check store setup
        </Button>
        <Button
          disabled={busy || loading}
          onPress={restorePurchases}
          testID="paywall-restore"
          tone="secondary"
        >
          Restore purchases
        </Button>
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={{ color: C.gold, fontSize: 12, lineHeight: 18, marginTop: 10 }}>
            {notice}
          </Text>
        ) : null}
      </Card>

      <Text style={{ color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 12 }}>
        Before store submission, add working Privacy Policy and Terms links, confirm
        renewal and cancellation disclosures, and verify restore behavior in each
        store’s test environment.
      </Text>
    </Screen>
  );
}
