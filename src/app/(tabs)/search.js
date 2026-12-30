import React, { useDeferredValue, useMemo, useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import {
  Button,
  Chip,
  DataBanner,
  EmptyState,
  PageTitle,
  Screen,
  SearchInput,
  SectionTitle,
  SourceNote,
  StockRow,
} from '../../components/ui';
import { useDataSnapshot } from '../../lib/dataSnapshotContext';
const { filterStocks } = require('../../lib/search');

const PAGE_SIZE = 40;

export default function SearchScreen() {
  const { popularTickers, stocks } = useDataSnapshot();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const results = useMemo(() => {
    return filterStocks(stocks, deferredQuery);
  }, [deferredQuery, stocks]);
  const visible = results.slice(0, limit);

  function changeQuery(value) {
    setQuery(value);
    setLimit(PAGE_SIZE);
  }

  return (
    <Screen testID="screen-search">
      <PageTitle
        eyebrow="Ticker and company lookup"
        subtitle="Search the full indexed S&P 500 list and open a stock’s filing detail."
      >
        Search
      </PageTitle>
      <DataBanner compact />
      <SearchInput
        onChangeText={changeQuery}
        placeholder="Ticker, company, sector, or CIK"
        testID="ticker-search"
        value={query}
      />
      {!query ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 }}>
          {popularTickers.map((ticker) => (
            <Chip
              key={ticker}
              onPress={() => changeQuery(ticker)}
              testID={`popular-${ticker}`}
            >
              {ticker}
            </Chip>
          ))}
        </View>
      ) : null}
      <SectionTitle right={`${results.length.toLocaleString()} matches`}>
        {query ? 'Results' : 'Tracked tickers'}
      </SectionTitle>
      {visible.map((stock) => (
        <StockRow
          key={stock.ticker}
          onPress={() => router.push(`/stock/${encodeURIComponent(stock.ticker)}`)}
          stock={stock}
        />
      ))}
      {results.length === 0 ? (
        <EmptyState title="No matching stocks">
          Try a ticker symbol, company name, sector, or filer CIK.
        </EmptyState>
      ) : null}
      {results.length > visible.length ? (
        <Button
          onPress={() => setLimit((current) => current + PAGE_SIZE)}
          testID="load-more-tickers"
          tone="secondary"
        >
          Show {Math.min(PAGE_SIZE, results.length - visible.length)} more
        </Button>
      ) : null}
      <SourceNote />
    </Screen>
  );
}
