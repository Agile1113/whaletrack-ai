import React, { useDeferredValue, useMemo, useState } from 'react';
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  Card,
  DataBanner,
  EmptyState,
  PageTitle,
  Screen,
  SearchInput,
  SectionTitle,
  SourceNote,
  StockRow,
  C,
  formatExactCount,
  formatNumber,
  formatShares,
} from '../../components/ui';
import {
  getStockChanges,
} from '../../lib/data';
import { useDataSnapshot } from '../../lib/dataSnapshotContext';
const { formatQuarter } = require('../../lib/periods.cjs');
const { filterStocks } = require('../../lib/search');

function changeRowsFor(types, stocks) {
  return stocks
    .flatMap((stock) =>
      types.flatMap((type) =>
        getStockChanges(stock, type).map((change) => ({
          ...change,
          ticker: stock.ticker,
          name: stock.name,
        })),
      ),
    )
    .sort((left, right) => Math.abs(Number(right.change)) - Math.abs(Number(left.change)));
}

export default function HomeScreen() {
  const { coverage, stocks, popularTickers } = useDataSnapshot();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const popular = useMemo(
    () =>
      popularTickers
        .map((ticker) => stocks.find((stock) => stock.ticker === ticker))
        .filter(Boolean),
    [popularTickers, stocks],
  );
  const searchMatches = useMemo(() => {
    if (!deferredQuery) return popular;
    return filterStocks(stocks, deferredQuery).slice(0, 8);
  }, [deferredQuery, popular, stocks]);
  const buyers = useMemo(
    () => changeRowsFor(['new', 'increased'], stocks).slice(0, 5),
    [stocks],
  );
  const sellers = useMemo(
    () => changeRowsFor(['reduced', 'closed'], stocks).slice(0, 5),
    [stocks],
  );
  const newPositions = useMemo(
    () => changeRowsFor(['new'], stocks).slice(0, 4),
    [stocks],
  );
  const institutionUpCount = useMemo(
    () => stocks.filter((stock) => Number(stock.institutions) > Number(stock.prevInstitutions)).length,
    [stocks],
  );
  const shareUpCount = useMemo(
    () => stocks.filter((stock) => Number(stock.shares) > Number(stock.prevShares)).length,
    [stocks],
  );
  const currentQuarter = formatQuarter(coverage.period);
  const previousQuarter = formatQuarter(coverage.previousPeriod, 'prior quarter');

  return (
    <Screen testID="screen-home">
      <PageTitle
        eyebrow="Institutional filings · research dashboard"
        subtitle={`${currentQuarter} filings versus the ${previousQuarter} baseline.`}
      >
        WhaleTrack AI
      </PageTitle>
      <DataBanner />

      <SearchInput
        onChangeText={setQuery}
        placeholder={`Search ${stocks.length.toLocaleString()} tickers or company names`}
        testID="home-stock-search"
        value={query}
      />

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
        <Card style={{ flex: 1, marginTop: 0 }}>
          <Text style={{ color: C.accent, fontSize: 21, fontWeight: '800' }}>
            {formatExactCount(coverage.filerCount)}
          </Text>
          <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>filtered filers</Text>
        </Card>
        <Card style={{ flex: 1, marginTop: 0 }}>
          <Text style={{ color: C.accent, fontSize: 21, fontWeight: '800' }}>
            {formatExactCount(coverage.matchedTickerCount)}
          </Text>
          <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>tickers with holdings</Text>
        </Card>
      </View>

      <Card>
        <SectionTitle>Smart Summary preview</SectionTitle>
        <Text style={{ color: C.text, fontSize: 13, lineHeight: 20 }}>
          In the filtered {currentQuarter} snapshot, institutional filer counts rose for{' '}
          {formatNumber(institutionUpCount, 0)} tracked stocks, and reported
          shares rose for {formatNumber(shareUpCount, 0)}. These are filing
          comparisons only; the data does not explain why a manager changed a
          position.
        </Text>
        <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 7 }}>
          Formula-based summary from reported filing counts; no AI model is called unless a remote summary endpoint is configured.
        </Text>
        <Button
          onPress={() => router.push('/ai-summary')}
          testID="home-full-summary"
          tone="secondary"
        >
          View full Smart Summary · Premium
        </Button>
      </Card>

      <SectionTitle right={deferredQuery ? `${searchMatches.length} shown` : 'NVDA · TSLA · LULU · AAPL · MSFT'}>
        {deferredQuery ? 'Search results' : 'Popular stocks'}
      </SectionTitle>
      {searchMatches.map((stock) => (
        <StockRow
          key={stock.ticker}
          onPress={() => router.push(`/stock/${encodeURIComponent(stock.ticker)}`)}
          stock={stock}
        />
      ))}
      {searchMatches.length === 0 ? (
        <EmptyState title="No matching ticker">
          Search uses the current S&P 500 list by ticker, company name, and sector.
        </EmptyState>
      ) : null}
      <Button
        onPress={() => router.push('/search')}
        testID="home-open-search"
        tone="secondary"
      >
        Search all tracked tickers
      </Button>

      <SectionTitle>Largest institutional buyers</SectionTitle>
      <Card>
        {buyers.length ? (
          buyers.map((row) => (
            <View key={`${row.ticker}-${row.cik}`} style={{ marginBottom: 10 }}>
              <Text style={{ color: C.green, fontSize: 12, fontWeight: '700' }}>
                {row.ticker} · {row.manager}
              </Text>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
                {row.category} · {formatShares(row.change, true)}
              </Text>
            </View>
          ))
        ) : (
          <Text style={{ color: C.muted }}>No matched position increases in this snapshot.</Text>
        )}
      </Card>

      <SectionTitle>Largest institutional sellers</SectionTitle>
      <Card>
        {sellers.length ? (
          sellers.map((row) => (
            <View key={`${row.ticker}-${row.cik}`} style={{ marginBottom: 10 }}>
              <Text style={{ color: C.red, fontSize: 12, fontWeight: '700' }}>
                {row.ticker} · {row.manager}
              </Text>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
                {row.category} · {formatShares(row.change)}
              </Text>
            </View>
          ))
        ) : (
          <Text style={{ color: C.muted }}>No matched position reductions in this snapshot.</Text>
        )}
      </Card>

      <SectionTitle>New institutional positions</SectionTitle>
      <Card>
        {newPositions.length ? (
          newPositions.map((row) => (
            <View key={`${row.ticker}-${row.cik}`} style={{ marginBottom: 10 }}>
              <Text style={{ color: C.green, fontSize: 12, fontWeight: '700' }}>
                {row.ticker} · {row.manager}
              </Text>
              <Text style={{ color: C.muted, fontSize: 11, marginTop: 3 }}>
                Opened in {currentQuarter} · {formatShares(row.change, true)}
              </Text>
            </View>
          ))
        ) : (
          <Text style={{ color: C.muted }}>No new positions matched this ticker universe.</Text>
        )}
      </Card>
      <SourceNote />
    </Screen>
  );
}
