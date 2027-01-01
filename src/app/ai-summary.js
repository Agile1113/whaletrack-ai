import React, { useMemo } from 'react';
import { router } from 'expo-router';
import { Text } from 'react-native';
import {
  Button,
  Card,
  ChangeRow,
  DataBanner,
  EmptyState,
  PageTitle,
  Screen,
  SectionTitle,
  SourceNote,
  C,
  formatNumber,
} from '../components/ui';
import { useDataSnapshot } from '../lib/dataSnapshotContext';
import { useSubscription } from '../lib/billing';
import { useSmartSummary } from '../lib/useSmartSummary';
const { comparisonLabel, formatQuarter } = require('../lib/periods.cjs');

function topChanges(categories, stocks) {
  return stocks
    .flatMap((stock) =>
      categories.flatMap((category) =>
        (stock[category] || []).map((row) => ({
          ...row,
          ticker: stock.ticker,
          name: stock.name,
          manager: row.manager || row.name || 'Unknown filer',
        })),
      ),
    )
    .sort((left, right) => Math.abs(Number(right.change)) - Math.abs(Number(left.change)))
    .slice(0, 6);
}

export default function AiSummaryScreen() {
  const { entitled } = useSubscription();
  const { coverage, stocks, dataVersion, aiSummaryEndpoint } = useDataSnapshot();
  const smartSummary = useSmartSummary(aiSummaryEndpoint, {
    dataVersion,
    period: coverage.period,
    previousPeriod: coverage.previousPeriod,
  });
  const upFilers = useMemo(
    () => stocks.filter((stock) => Number(stock.institutions) > Number(stock.prevInstitutions)),
    [stocks],
  );
  const downFilers = useMemo(
    () => stocks.filter((stock) => Number(stock.institutions) < Number(stock.prevInstitutions)),
    [stocks],
  );
  const shareUp = useMemo(
    () => stocks.filter((stock) => Number(stock.shares) > Number(stock.prevShares)).length,
    [stocks],
  );
  const buyers = useMemo(
    () => topChanges(['new', 'increased'], stocks),
    [stocks],
  );
  const sellers = useMemo(
    () => topChanges(['reduced', 'closed'], stocks),
    [stocks],
  );

  if (!entitled) {
    return (
      <Screen testID="screen-ai-summary">
        <Button onPress={() => router.back()} testID="summary-back" tone="secondary">
          Back
        </Button>
        <PageTitle eyebrow="Data-generated research">Full Smart Summary</PageTitle>
        <DataBanner compact />
        <EmptyState title="Full summary is a Premium feature">
          The free preview shows aggregate quarter changes. Premium adds a
          broader data-generated summary and the full matched change list.
        </EmptyState>
        <Button onPress={() => router.push('/paywall')} testID="summary-open-paywall" tone="premium">
          View Premium options
        </Button>
        <SourceNote />
      </Screen>
    );
  }

  const maxCount = coverage.matchedTickerCount || stocks.length;
  const changes = [
    { title: 'Largest reported buyers', rows: buyers },
    { title: 'Largest reported sellers', rows: sellers },
  ];

  return (
    <Screen testID="screen-ai-summary">
      <Button
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        testID="summary-back"
        tone="secondary"
      >
        Back to app
      </Button>
        <PageTitle
        eyebrow="Premium · filing-data summary"
        subtitle="A formula-based summary unless a remote summary endpoint is configured; no trade-intent inference."
      >
        Full Smart Summary
      </PageTitle>
      <DataBanner />

      <Card>
        <SectionTitle>
          {smartSummary.status === 'remote' ? 'Remote AI summary' : 'Formula-based Smart Summary'}
        </SectionTitle>
        <Text style={{ color: C.text, fontSize: 13, lineHeight: 20 }}>
          {smartSummary.summary ||
            'This comparison is calculated from the reported filing counts below. No AI model is called unless a remote summary endpoint is configured.'}
        </Text>
      </Card>

      <Card>
        <SectionTitle>Quarter comparison</SectionTitle>
        <Text style={{ color: C.text, fontSize: 13, lineHeight: 21 }}>
          Across {formatNumber(maxCount, 0)} tickers with mapped {formatQuarter(coverage.period)} holdings,
          reporting filer counts increased for {formatNumber(upFilers.length, 0)}
          {' '}stocks and decreased for {formatNumber(downFilers.length, 0)}.
          Reported share totals increased for {formatNumber(shareUp, 0)} stocks.
          These are {comparisonLabel(coverage.period, coverage.previousPeriod)} filing counts, not current trading activity.
        </Text>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 9 }}>
          Aggregate ownership percentages are not summed: the source is a filtered
          reporting subset, and some tracked tickers have no matched holdings rows.
        </Text>
      </Card>

      {changes.map((section) => (
        <Card key={section.title}>
          <SectionTitle>{section.title}</SectionTitle>
          {section.rows.length ? (
            section.rows.map((row) => (
              <ChangeRow
                key={`${row.ticker}-${row.cik}`}
                onPress={() => router.push(`/stock/${encodeURIComponent(row.ticker)}`)}
                row={row}
              />
            ))
          ) : (
            <Text style={{ color: C.muted, fontSize: 12 }}>
              No matching position changes in this subset.
            </Text>
          )}
        </Card>
      ))}

      <Card>
        <SectionTitle>Summary limits</SectionTitle>
        <Text style={{ color: C.muted, fontSize: 12, lineHeight: 18 }}>
          The summary uses filed share quantities and filer counts only. It does
          not estimate manager strategy, predict prices, or identify trades made
          after the reporting date. Current prices are a separate source and date.
        </Text>
      </Card>
      <SourceNote />
    </Screen>
  );
}
