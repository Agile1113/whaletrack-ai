import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  Card,
  ChangeRow,
  Chip,
  DataBanner,
  EmptyState,
  PageTitle,
  Screen,
  SectionTitle,
  SourceNote,
  C,
  formatNumber,
} from '../../components/ui';
import { getStockChanges } from '../../lib/data';
import { useDataSnapshot } from '../../lib/dataSnapshotContext';
import { useSubscription } from '../../lib/billing';
import { useWhaleDatabase } from '../../lib/database';
import { getWatchlist, saveWatchlist } from '../../lib/watchlist';
const { formatQuarter } = require('../../lib/periods.cjs');

const CATEGORIES = [
  { id: 'new', label: 'New' },
  { id: 'increased', label: 'Increased' },
  { id: 'reduced', label: 'Reduced' },
  { id: 'closed', label: 'Closed' },
];
const PAGE_SIZE = 60;

function freePreview(category, stocks) {
  return stocks
    .flatMap((stock) =>
      getStockChanges(stock, category).map((row) => ({
        ...row,
        ticker: stock.ticker,
        manager: row.manager || row.name || 'Unknown filer',
      })),
    )
    .sort((left, right) => Math.abs(Number(right.change)) - Math.abs(Number(left.change)))
    .slice(0, 12);
}

export default function AlertsScreen() {
  const { stocks, coverage } = useDataSnapshot();
  const database = useWhaleDatabase();
  const { entitled } = useSubscription();
  const [category, setCategory] = useState('new');
  const [onlyWatchlist, setOnlyWatchlist] = useState(false);
  const [watchlist, setWatchlist] = useState([]);
  const [rows, setRows] = useState([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const preview = useMemo(() => freePreview(category, stocks), [category, stocks]);
  const currentQuarter = formatQuarter(coverage.period);

  useEffect(() => {
    if (!entitled) return undefined;
    let active = true;
    getWatchlist()
      .then((saved) => {
        if (active) setWatchlist(saved);
      })
      .catch((loadError) => {
        if (active) setError(loadError?.message || 'Could not load this device’s watchlist.');
      });
    return () => {
      active = false;
    };
  }, [entitled]);

  const loadPage = useCallback(
    async (startAt = 0, append = false) => {
      setError('');
      if (!entitled) {
        setRows(preview);
        setOffset(preview.length);
        setHasMore(false);
        return;
      }
      if (!database) {
        setError('The indexed Premium alerts are available in the native app build.');
        setRows([]);
        setHasMore(false);
        return;
      }
      if (onlyWatchlist && watchlist.length === 0) {
        setRows([]);
        setOffset(0);
        setHasMore(false);
        return;
      }
      const tickerClause = onlyWatchlist
        ? ` AND p.ticker IN (${watchlist.map(() => '?').join(',')})`
        : '';
      const sql = `
        SELECT p.ticker, p.cik, m.name AS manager, p.category,
               p.change, p.shares, p.previous_shares AS previousShares, p.value
        FROM position_changes p
        LEFT JOIN managers m ON m.cik = p.cik
        WHERE p.category = ?${tickerClause}
        ORDER BY ABS(p.change) DESC
        LIMIT ? OFFSET ?
      `;
      try {
        const result = await database.getAllAsync(
          sql,
          category,
          ...(onlyWatchlist ? watchlist : []),
          PAGE_SIZE,
          startAt,
        );
        setRows((current) => (append ? [...current, ...result] : result));
        setOffset(startAt + result.length);
        setHasMore(result.length === PAGE_SIZE);
      } catch (queryError) {
        setError(queryError?.message || 'Could not read the local position-change index.');
        if (!append) setRows([]);
        setHasMore(false);
      }
    },
    [category, database, entitled, onlyWatchlist, preview, watchlist],
  );

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) return loadPage(0, false);
      return null;
    });
    return () => {
      active = false;
    };
  }, [loadPage]);

  async function removeFromWatchlist(ticker) {
    try {
      const next = await saveWatchlist(watchlist.filter((item) => item !== ticker));
      setWatchlist(next);
    } catch (saveError) {
      setError(saveError?.message || 'Could not update the local watchlist.');
    }
  }

  return (
    <Screen testID="screen-alerts">
      <PageTitle
        eyebrow="Quarter-over-quarter activity"
        subtitle="Browse new, increased, reduced, and closed share positions."
      >
        Alerts
      </PageTitle>
      <DataBanner compact />

      <Card>
        <Text style={{ color: C.text, fontSize: 15, fontWeight: '800' }}>
          Watchlist alerts · Premium
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
          The watchlist filters this in-app {currentQuarter} snapshot. It does not send push
          notifications or refresh SEC data in the background.
        </Text>
        {entitled ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 }}>
              {watchlist.map((ticker) => (
                <Chip key={ticker} onPress={() => router.push(`/stock/${encodeURIComponent(ticker)}`)}>
                  {ticker}
                </Chip>
              ))}
              {!watchlist.length ? (
                <Text style={{ color: C.muted, fontSize: 12 }}>
                  No stocks saved yet. Add one from Stock Detail.
                </Text>
              ) : null}
            </View>
            {watchlist.length ? (
              <Button
                onPress={() => setOnlyWatchlist((previous) => !previous)}
                testID="toggle-watchlist-filter"
                tone="secondary"
              >
                {onlyWatchlist ? 'Show all tracked stocks' : 'Filter to my watchlist'}
              </Button>
            ) : null}
            {watchlist.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 9 }}>
                {watchlist.map((ticker) => (
                  <Chip
                    key={`remove-${ticker}`}
                    onPress={() => removeFromWatchlist(ticker)}
                    testID={`remove-watch-${ticker}`}
                  >
                    Remove {ticker}
                  </Chip>
                ))}
              </View>
            ) : null}
          </>
        ) : (
          <Button
            onPress={() => router.push('/paywall')}
            testID="alerts-open-paywall"
            tone="premium"
          >
            Unlock watchlist alerts
          </Button>
        )}
      </Card>

      <SectionTitle>Position changes</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
        {CATEGORIES.map((item) => (
          <Chip
            key={item.id}
            active={category === item.id}
            onPress={() => setCategory(item.id)}
            testID={`alert-category-${item.id}`}
          >
            {item.label}
          </Chip>
        ))}
      </View>
      <Text style={{ color: C.muted, fontSize: 11, marginTop: 9 }}>
        {entitled
          ? `${formatNumber(rows.length, 0)} loaded from the indexed snapshot`
          : `Preview · first ${preview.length} matching records; full list is Premium`}
      </Text>
      {error ? (
        <Card style={{ borderColor: C.red }}>
          <Text style={{ color: C.red, fontSize: 12 }}>{error}</Text>
        </Card>
      ) : null}
      {entitled ? (
        rows.map((row) => (
          <ChangeRow
            key={`${row.ticker}-${row.cik}`}
            onPress={() => router.push(`/stock/${encodeURIComponent(row.ticker)}`)}
            row={row}
          />
        ))
      ) : (
        preview.map((row) => (
          <ChangeRow
            key={`${row.ticker}-${row.cik}`}
            onPress={() => router.push(`/stock/${encodeURIComponent(row.ticker)}`)}
            row={row}
          />
        ))
      )}
      {entitled && hasMore ? (
        <Button
          onPress={() => loadPage(offset, true)}
          testID="alerts-load-more"
          tone="secondary"
        >
          Load more changes
        </Button>
      ) : null}
      {entitled && rows.length === 0 && !error ? (
        <EmptyState title="No matching changes">
          Try another position category or add a tracked stock to the watchlist.
        </EmptyState>
      ) : null}
      {!entitled ? (
        <Button
          onPress={() => router.push('/paywall')}
          testID="alerts-full-list-paywall"
          tone="secondary"
        >
          See full change details · Premium
        </Button>
      ) : null}
      <SourceNote />
    </Screen>
  );
}
