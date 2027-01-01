import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  Card,
  Chip,
  DataBanner,
  EmptyState,
  PageTitle,
  Screen,
  SectionTitle,
  SourceNote,
  C,
  formatExactCount,
  formatMoney,
  formatNumber,
  formatShares,
} from '../../components/ui';
import { findStock, getStockChanges } from '../../lib/data';
import { useDataSnapshot } from '../../lib/dataSnapshotContext';
import { useSubscription } from '../../lib/billing';
import { useWhaleDatabase } from '../../lib/database';
import { getWatchlist, toggleWatchlist } from '../../lib/watchlist';
import { useSmartSummary } from '../../lib/useSmartSummary';
const { comparisonLabel, formatQuarter } = require('../../lib/periods.cjs');

const HOLDER_PAGE_SIZE = 40;
const CHANGE_PAGE_SIZE = 50;

function changeSummary(stock, coverage) {
  const institutionDelta = Number(stock.institutions || 0) - Number(stock.prevInstitutions || 0);
  const shareDelta = Number(stock.shares || 0) - Number(stock.prevShares || 0);
  const [current, previous] = comparisonLabel(
    coverage.period,
    coverage.previousPeriod,
  ).split(' vs ');
  return `${current} reported ${formatExactCount(stock.institutions)} filers (${institutionDelta >= 0 ? '+' : ''}${formatExactCount(institutionDelta)} vs ${previous || 'prior quarter'}) with ${formatNumber(stock.shares, 0)} shares (${formatShares(shareDelta)} net change). This filtered filing snapshot does not show trade timing or intent.`;
}

export default function StockDetailScreen() {
  const { ticker: routeTicker } = useLocalSearchParams();
  const ticker = Array.isArray(routeTicker) ? routeTicker[0] : routeTicker;
  const snapshot = useDataSnapshot();
  const stock = findStock(ticker, snapshot);
  const { coverage, dataVersion, aiSummaryEndpoint } = snapshot;
  const smartSummary = useSmartSummary(aiSummaryEndpoint, {
    dataVersion,
    period: coverage.period,
    previousPeriod: coverage.previousPeriod,
    ticker: stock?.ticker,
  });
  const database = useWhaleDatabase();
  const { entitled } = useSubscription();
  const [side, setSide] = useState('Buyers');
  const [holderRows, setHolderRows] = useState([]);
  const [holderCount, setHolderCount] = useState(0);
  const [holderOffset, setHolderOffset] = useState(0);
  const [holderHasMore, setHolderHasMore] = useState(false);
  const [changeRows, setChangeRows] = useState([]);
  const [changeOffset, setChangeOffset] = useState(0);
  const [changeHasMore, setChangeHasMore] = useState(false);
  const [loadingError, setLoadingError] = useState('');
  const [watchlist, setWatchlist] = useState([]);

  useEffect(() => {
    if (!entitled) return;
    let active = true;
    getWatchlist()
      .then((saved) => {
        if (active) setWatchlist(saved);
      })
      .catch((error) => {
        if (active) setLoadingError(error?.message || 'Could not load the local watchlist.');
      });
    return () => {
      active = false;
    };
  }, [entitled]);

  const changeCategories = useMemo(
    () => (side === 'Buyers' ? ['new', 'increased'] : ['reduced', 'closed']),
    [side],
  );

  const loadHolders = useCallback(
    async (startAt = 0, append = false) => {
      if (!stock || !entitled) return;
      if (!database) {
        setLoadingError('The indexed Premium data is available in the native app build.');
        return;
      }
      setLoadingError('');
      try {
        const countResult = await database.getFirstAsync(
          'SELECT COUNT(*) AS total FROM stock_holders WHERE ticker = ?',
          stock.ticker,
        );
        const result = await database.getAllAsync(
          `SELECT h.cik, m.name, h.shares, h.value
           FROM stock_holders h
           LEFT JOIN managers m ON m.cik = h.cik
           WHERE h.ticker = ?
           ORDER BY h.shares DESC
           LIMIT ? OFFSET ?`,
          stock.ticker,
          HOLDER_PAGE_SIZE,
          startAt,
        );
        setHolderRows((current) => (append ? [...current, ...result] : result));
        setHolderCount(Number(countResult?.total || 0));
        setHolderOffset(startAt + result.length);
        setHolderHasMore(startAt + result.length < Number(countResult?.total || 0));
      } catch (error) {
        setLoadingError(error?.message || 'Could not read the indexed holder list.');
      }
    },
    [database, entitled, stock],
  );

  useEffect(() => {
    if (!stock || !entitled) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) return loadHolders(0, false);
      return null;
    });
    return () => {
      active = false;
    };
  }, [entitled, loadHolders, stock]);

  const loadChanges = useCallback(
    async (startAt = 0, append = false) => {
      if (!stock || !entitled) return;
      if (!database) {
        setLoadingError('The indexed Premium data is available in the native app build.');
        return;
      }
      setLoadingError('');
      try {
        const placeholders = changeCategories.map(() => '?').join(',');
        const result = await database.getAllAsync(
          `SELECT p.cik, m.name AS manager, p.category, p.change, p.shares,
                  p.previous_shares AS previousShares, p.value
           FROM position_changes p
           LEFT JOIN managers m ON m.cik = p.cik
           WHERE p.ticker = ? AND p.category IN (${placeholders})
           ORDER BY ABS(p.change) DESC
           LIMIT ? OFFSET ?`,
          stock.ticker,
          ...changeCategories,
          CHANGE_PAGE_SIZE,
          startAt,
        );
        setChangeRows((current) => (append ? [...current, ...result] : result));
        setChangeOffset(startAt + result.length);
        setChangeHasMore(result.length === CHANGE_PAGE_SIZE);
      } catch (error) {
        setLoadingError(error?.message || 'Could not read the indexed quarter changes.');
      }
    },
    [changeCategories, database, entitled, stock],
  );

  useEffect(() => {
    if (!stock || !entitled) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) return loadChanges(0, false);
      return null;
    });
    return () => {
      active = false;
    };
  }, [entitled, loadChanges, side, stock]);

  async function toggleStockWatchlist() {
    if (!stock) return;
    if (!entitled) {
      router.push('/paywall');
      return;
    }
    try {
      setWatchlist(await toggleWatchlist(stock.ticker));
    } catch (error) {
      setLoadingError(error?.message || 'Could not update the local watchlist.');
    }
  }

  if (!stock) {
    return (
      <Screen testID="screen-stock-detail">
        <PageTitle eyebrow="Stock detail">Ticker not found</PageTitle>
        <EmptyState title="No tracked ticker matches this link">
          Search the current tracked ticker list and choose a result.
        </EmptyState>
        <Button onPress={() => router.push('/search')} testID="detail-back-search">
          Go to stock search
        </Button>
      </Screen>
    );
  }

  const price = stock.price;
  const buyerPreview = getStockChanges(stock, 'buyers');
  const sellerPreview = getStockChanges(stock, 'sellers');
  const freeChanges = side === 'Buyers' ? buyerPreview : sellerPreview;
  const displayedChanges = entitled ? changeRows : freeChanges.slice(0, 3);
  const freeHolders = stock.topHolders || stock.holders || [];
  const displayedHolders = entitled ? holderRows : freeHolders.slice(0, 10);
  const shareValues = [Number(stock.prevShares || 0), Number(stock.shares || 0)];
  const maxShares = Math.max(...shareValues, 1);

  return (
    <Screen testID="screen-stock-detail">
      <Button
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/search'))}
        testID="detail-back"
        tone="secondary"
      >
        Back to results
      </Button>
      <PageTitle
        eyebrow={`${stock.sector || 'S&P 500'} · stock detail`}
        subtitle={stock.name}
      >
        {stock.ticker}
      </PageTitle>
      <DataBanner compact />

      <Card>
        <Text style={{ color: C.accent, fontSize: 35, fontWeight: '900' }}>
          {stock.ownershipPct === null || stock.ownershipPct === undefined
            ? '—'
            : `${Number(stock.ownershipPct).toFixed(1)}%`}
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, marginTop: 3 }}>
          Reported ownership in the filtered 13F subset · {formatQuarter(coverage.period)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 18, marginTop: 16 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text, fontSize: 18, fontWeight: '800' }}>
              {formatExactCount(stock.institutions)}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
              {formatQuarter(coverage.period)} reporting filers
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text, fontSize: 18, fontWeight: '800' }}>
              {formatExactCount(stock.prevInstitutions)}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
              {formatQuarter(coverage.previousPeriod, 'Prior quarter')} reporting filers
            </Text>
          </View>
        </View>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 13 }}>
          Shares outstanding: {formatNumber(stock.sharesOutstanding, 0)} as of{' '}
          {stock.sharesAsOf || 'unavailable'} · SEC Company Facts
        </Text>
        {price?.close !== null && price?.close !== undefined ? (
          <>
            <Text style={{ color: C.text, fontSize: 15, fontWeight: '700', marginTop: 12 }}>
              Latest close: ${Number(price.close).toFixed(2)}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
              {price.date} · {price.source}
              {price.status === 'stale' ? ' · stale quote' : ''}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 }}>
              Estimated value of reported shares at this close: {formatMoney(Number(stock.shares || 0) * Number(price.close))}.
              This is not a current portfolio value.
            </Text>
          </>
        ) : (
          <Text style={{ color: C.muted, fontSize: 12, marginTop: 12 }}>
            Latest close unavailable for this ticker.
          </Text>
        )}
      </Card>

      <Card>
        <SectionTitle>Smart Summary preview</SectionTitle>
        <Text style={{ color: C.text, fontSize: 13, lineHeight: 20 }}>
          {smartSummary.summary || changeSummary(stock, coverage)}
        </Text>
        <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 7 }}>
          {smartSummary.status === 'remote'
            ? 'Remote AI summary from the configured endpoint.'
            : smartSummary.configured
              ? 'Formula-based summary shown because the remote summary endpoint is unavailable.'
              : 'Formula-based summary from reported filings; no AI model is called.'}
        </Text>
        {entitled ? (
          <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 10 }}>
            Full Smart Summary: {formatNumber(stock.changeCounts?.new || 0, 0)} new,{' '}
            {formatNumber(stock.changeCounts?.increased || 0, 0)} increased,{' '}
            {formatNumber(stock.changeCounts?.reduced || 0, 0)} reduced, and{' '}
            {formatNumber(stock.changeCounts?.closed || 0, 0)} closed records.
            This data-generated summary does not infer manager intent.
          </Text>
        ) : (
          <Button
            onPress={() => router.push('/paywall')}
            testID="detail-ai-paywall"
            tone="secondary"
          >
            Unlock full Smart Summary
          </Button>
        )}
      </Card>

      <Card>
        <SectionTitle>Quarterly reported shares</SectionTitle>
        <Text style={{ color: C.muted, fontSize: 11, marginBottom: 12 }}>
          Share counts compare {formatQuarter(coverage.previousPeriod, 'prior quarter')} with {formatQuarter(coverage.period)}; the ownership percentage uses period-end shares outstanding.
        </Text>
        <View style={{ alignItems: 'flex-end', flexDirection: 'row', height: 132, justifyContent: 'space-around' }}>
          {shareValues.map((value, index) => (
            <View key={index} style={{ alignItems: 'center', justifyContent: 'flex-end' }}>
              <Text style={{ color: C.text, fontSize: 11, marginBottom: 5 }}>
                {formatNumber(value, 0)}
              </Text>
              <View
                style={{
                  backgroundColor: index ? C.accent : '#2E5879',
                  borderRadius: 8,
                  height: Math.max(12, (value / maxShares) * 78),
                  width: 46,
                }}
              />
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 6 }}>
                {formatQuarter(index ? coverage.period : coverage.previousPeriod)}
              </Text>
            </View>
          ))}
        </View>
        <Text style={{ color: C.text, fontSize: 12, marginTop: 12 }}>
          Net share-count change: {formatShares(Number(stock.shares || 0) - Number(stock.prevShares || 0))}
        </Text>
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {['Buyers', 'Sellers'].map((tab) => (
            <Chip
              key={tab}
              active={side === tab}
              onPress={() => setSide(tab)}
              testID={`detail-${tab.toLowerCase()}-tab`}
            >
              {tab}
            </Chip>
          ))}
        </View>
        <SectionTitle>
          {side} vs {formatQuarter(coverage.previousPeriod, 'prior quarter')} · {entitled ? changeRows.length : freeChanges.length} shown
        </SectionTitle>
        <Text style={{ color: C.muted, fontSize: 11, marginBottom: 6 }}>
          New and increased positions are buyers; reduced and closed positions are sellers.
        </Text>
        {displayedChanges.length ? (
          displayedChanges.map((row) => (
            <View key={`${stock.ticker}-${row.cik}-${row.category}`} style={{ borderBottomColor: C.border, borderBottomWidth: 1, paddingVertical: 9 }}>
              <Text style={{ color: side === 'Buyers' ? C.green : C.red, fontSize: 12, fontWeight: '700' }}>
                {row.manager || row.name || 'Unknown filer'} · {row.category}
              </Text>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
                {formatShares(row.change, true)}
                {row.previousShares !== undefined
                  ? ` · ${formatNumber(row.previousShares, 0)} → ${formatNumber(row.shares, 0)}`
                  : ''}
              </Text>
            </View>
          ))
        ) : (
          <Text style={{ color: C.muted, fontSize: 12 }}>
            No {side.toLowerCase()} matched this stock in the filtered filing data.
          </Text>
        )}
        {!entitled ? (
          <Button
            onPress={() => router.push('/paywall')}
            testID="detail-full-change-paywall"
            tone="secondary"
          >
            Unlock full quarter-change detail
          </Button>
        ) : changeHasMore ? (
          <Button
            onPress={() => loadChanges(changeOffset, true)}
            testID="detail-load-more-changes"
            tone="secondary"
          >
            Load more changes
          </Button>
        ) : null}
      </Card>

      <Card>
        <SectionTitle right={`${formatExactCount(stock.institutions)} reporting filers`}>
          Institutional holders
        </SectionTitle>
        <Text style={{ color: C.muted, fontSize: 11, marginBottom: 6 }}>
          Ranked by reported shares. Free view shows the top 10; full list is Premium.
        </Text>
        {displayedHolders.map((holder, index) => (
          <View
            key={`${stock.ticker}-${holder.cik || holder.name}-${index}`}
            style={{ borderBottomColor: C.border, borderBottomWidth: 1, paddingVertical: 10 }}
          >
            <Text style={{ color: C.text, fontSize: 12, fontWeight: '700' }}>
              {holder.name || holder.manager || 'Unknown filer'}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
              {formatNumber(holder.shares, 0)} shares · filing value {formatMoney(holder.value)}
              {price?.close !== null && price?.close !== undefined
                ? ` · at latest close ${formatMoney(Number(holder.shares || 0) * Number(price.close))}`
                : ''}
            </Text>
          </View>
        ))}
        {!entitled ? (
          <Button
            onPress={() => router.push('/paywall')}
            testID="detail-full-holders-paywall"
            tone="secondary"
          >
              Unlock all {formatExactCount(stock.institutions)} holders
          </Button>
        ) : (
          <>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 9 }}>
              {formatNumber(holderRows.length, 0)} of {formatNumber(holderCount, 0)} loaded
            </Text>
            {holderHasMore ? (
              <Button
                onPress={() => loadHolders(holderOffset, true)}
                testID="detail-load-more-holders"
                tone="secondary"
              >
                Load more holders
              </Button>
            ) : null}
          </>
        )}
      </Card>

      <Button
        onPress={toggleStockWatchlist}
        testID="detail-toggle-watchlist"
        tone={watchlist.includes(stock.ticker) ? 'secondary' : 'premium'}
      >
        {entitled
          ? watchlist.includes(stock.ticker)
            ? 'Remove from Premium watchlist'
            : 'Add to Premium watchlist'
          : 'Watchlist alerts · Premium'}
      </Button>
      {loadingError ? (
        <Card style={{ borderColor: C.red }}>
          <Text style={{ color: C.red, fontSize: 12 }}>{loadingError}</Text>
        </Card>
      ) : null}
      <SourceNote />
    </Screen>
  );
}
