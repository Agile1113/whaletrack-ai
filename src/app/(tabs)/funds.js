import React, { useDeferredValue, useMemo, useState } from 'react';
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
  C,
  formatMoney,
  formatNumber,
} from '../../components/ui';
import { useDataSnapshot } from '../../lib/dataSnapshotContext';
const { formatQuarter } = require('../../lib/periods.cjs');

const PAGE_SIZE = 24;
const VALUE_STATUS_ORDER = {
  checked_usd: 0,
  partially_checked: 1,
  unverified: 2,
};

function valueUnitCopy(status, period) {
  if (status === 'checked_usd') return `USD units checked against ${period} closes`;
  if (status === 'partially_checked') return 'Partial unit check; some amounts remain as filed';
  return 'Unit unverified; amount shown as filed';
}

export default function FundsScreen() {
  const { funds, coverage } = useDataSnapshot();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState({});
  const search = useDeferredValue(query.trim().toLowerCase());
  const results = useMemo(() => {
    const matched = funds.filter((fund) =>
      `${fund.name} ${fund.cik}`.toLowerCase().includes(search),
    );
    return matched.sort(
      (left, right) =>
        (VALUE_STATUS_ORDER[left.valueUnitStatus] ?? 2) -
          (VALUE_STATUS_ORDER[right.valueUnitStatus] ?? 2) ||
        Number(right.filteredValue || 0) - Number(left.filteredValue || 0),
    );
  }, [search, funds]);
  const visible = results.slice(0, limit);
  const currentQuarter = formatQuarter(coverage.period);

  function updateQuery(value) {
    setQuery(value);
    setLimit(PAGE_SIZE);
  }

  return (
    <Screen testID="screen-funds">
      <PageTitle
        eyebrow="Institution directory"
        subtitle={`Browse managers and their largest positions in the ${currentQuarter} filtered filing subset.`}
      >
        Fund tracker
      </PageTitle>
      <DataBanner compact />
      <SearchInput
        onChangeText={updateQuery}
        placeholder="Search fund name or CIK"
        testID="fund-search"
        value={query}
      />
      <SectionTitle right={`${results.length.toLocaleString()} managers`}>
        {query ? 'Matching managers' : 'Largest filtered portfolios'}
      </SectionTitle>
      <Text style={{ color: C.muted, fontSize: 11, lineHeight: 16, marginBottom: 4 }}>
        USD-checked totals appear first. Unverified portfolio values stay visible as filed and are not ranked above checked totals.
      </Text>
      {visible.map((fund) => {
        const isExpanded = Boolean(expanded[fund.cik]);
        const holdings = isExpanded ? fund.top : fund.top.slice(0, 3);
        return (
          <Card key={fund.cik} style={{ marginTop: 9 }}>
            <Text style={{ color: C.text, fontSize: 15, fontWeight: '800' }}>
              {fund.name}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>
              CIK {fund.cik} · filtered 13F value {formatMoney(fund.filteredValue)}
            </Text>
            <Text
              style={{ color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 3 }}
              testID={`fund-value-unit-${fund.cik}`}
            >
              {valueUnitCopy(fund.valueUnitStatus, currentQuarter)}
            </Text>
            <Text style={{ color: C.accent, fontSize: 12, fontWeight: '800', marginTop: 14 }}>
              Top holdings in this subset
            </Text>
            {holdings.length ? (
              holdings.map((holding, index) => (
                <View
                  key={`${fund.cik}-${holding.issuer}-${index}`}
                  style={{
                    alignItems: 'center',
                    borderBottomColor: C.border,
                    borderBottomWidth: index === holdings.length - 1 ? 0 : 1,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    paddingVertical: 9,
                  }}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text numberOfLines={1} style={{ color: C.text, fontSize: 12 }}>
                      {holding.ticker ? `${holding.ticker} · ` : ''}
                      {holding.issuer}
                    </Text>
                    {holding.shares !== null ? (
                      <Text style={{ color: C.muted, fontSize: 10, marginTop: 3 }}>
                        {formatNumber(holding.shares, 0)} reported shares
                      </Text>
                    ) : null}
                  </View>
                  <Text style={{ color: C.muted, fontSize: 11 }}>
                    {formatMoney(holding.value)}
                  </Text>
                </View>
              ))
            ) : (
              <Text style={{ color: C.muted, fontSize: 12, marginTop: 8 }}>
                No top holdings were available in this snapshot.
              </Text>
            )}
            {fund.top.length > 3 ? (
              <Button
                onPress={() =>
                  setExpanded((previous) => ({ ...previous, [fund.cik]: !isExpanded }))
                }
                testID={`fund-expand-${fund.cik}`}
                tone="secondary"
              >
                {isExpanded ? 'Show top 3' : `Show up to ${Math.min(10, fund.top.length)} holdings`}
              </Button>
            ) : null}
          </Card>
        );
      })}
      {results.length === 0 ? (
        <EmptyState title="No managers found">
          Try another name or CIK. Managers appear when they have filtered {currentQuarter} share positions.
        </EmptyState>
      ) : null}
      {results.length > visible.length ? (
        <Button
          onPress={() => setLimit((current) => current + PAGE_SIZE)}
          testID="load-more-funds"
          tone="secondary"
        >
          Show {Math.min(PAGE_SIZE, results.length - visible.length)} more managers
        </Button>
      ) : null}
      <SourceNote />
    </Screen>
  );
}
