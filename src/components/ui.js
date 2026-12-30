import React from 'react';
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { hasConfiguredManifestUrl, REMOTE_MANIFEST_URL } from '../config/dataSource';
import { useDataSnapshot } from '../lib/dataSnapshotContext';

export const C = {
  background: '#061426',
  panel: '#0B2138',
  panelRaised: '#102B49',
  border: '#1E3D5C',
  text: '#F4F8FF',
  muted: '#9BB0C8',
  accent: '#56C8F2',
  green: '#35D39A',
  red: '#FA7185',
  gold: '#F7C66B',
};

export function formatNumber(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', {
    notation: Math.abs(Number(value)) >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: digits,
  }).format(Number(value));
}

export function formatExactCount(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(value));
}

export function formatMoney(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: Math.abs(Number(value)) >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(Number(value)) >= 1000 ? 1 : 2,
  }).format(Number(value));
}

export function formatShares(value, signed = false) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const prefix = signed && number > 0 ? '+' : '';
  return `${prefix}${formatNumber(number)} shares`;
}

function filingPeriodLabel(period) {
  const match = String(period || '').match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!match) return period || 'Q3 2026';
  const quarter = Math.ceil(Number(match[2]) / 3);
  return `Q${quarter} ${match[1]}`;
}

export function Screen({ children, testID }) {
  return (
    <SafeAreaView style={styles.safe} testID={testID}>
      <ScrollView
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function PageTitle({ eyebrow, children, subtitle }) {
  return (
    <View style={styles.titleBlock}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.pageTitle}>{children}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export function SectionTitle({ children, right }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right ? <Text style={styles.sectionRight}>{right}</Text> : null}
    </View>
  );
}

export function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function DataBanner({ compact = false }) {
  const { coverage, priceMetadata, source, dataVersion, asOf } = useDataSnapshot();
  const start = coverage.filedFrom || 'Unknown';
  const end = coverage.filedTo || 'Unknown';
  const filers =
    coverage.filerCount === null || coverage.filerCount === undefined
      ? '—'
      : formatExactCount(coverage.filerCount);
  const holdings =
    coverage.holdingCount === null || coverage.holdingCount === undefined
      ? '—'
      : formatExactCount(coverage.holdingCount);
  const configured = hasConfiguredManifestUrl(REMOTE_MANIFEST_URL);
  const sourceLabel =
    source === 'remote'
      ? 'Remote'
      : source === 'cached'
        ? 'Cached'
        : 'Bundled';
  return (
    <View style={styles.dataBanner} testID="data-status">
      <Text style={styles.dataTitle}>
        SEC Form 13F · {filingPeriodLabel(coverage.period)}
      </Text>
      <Text style={styles.dataText}>
        Filed {start}–{end} · checked {asOf.filingsCheckedThrough || coverage.checkedThrough || end}
      </Text>
      {!compact ? (
        <Text style={styles.dataText}>
          {filers} filtered filers · {holdings} filtered position rows ·{' '}
          {formatExactCount(coverage.trackedTickerCount)} searchable tickers
        </Text>
      ) : null}
      <Text style={styles.dataText}>
        Prices: {asOf.priceDate || priceMetadata.priceDate || '—'} close · Yahoo Finance
      </Text>
      <Text style={styles.dataText} testID="data-source-version">
        {sourceLabel} data · {String(dataVersion || 'bundled').slice(0, 16)}
      </Text>
      <Text style={styles.dataLimit}>
        Confirmed $000 values converted using 2026-09-30 closes; ambiguous outliers remain as filed.
      </Text>
      <Text style={styles.dataLimit}>
        Filtered 13F subset, not total institutional ownership.{' '}
        {configured
          ? 'Refreshes from the remote feed on launch and resume; cached and bundled data remain available offline.'
          : 'Remote feed is not configured; this install uses its bundled snapshot.'}
      </Text>
    </View>
  );
}

export function SourceNote() {
  const { source } = useDataSnapshot();
  const configured = hasConfiguredManifestUrl(REMOTE_MANIFEST_URL);
  return (
    <View style={styles.sourceNote}>
      <Text style={styles.sourceTitle}>Data and limitations</Text>
      <Text style={styles.sourceText}>
        Source: SEC EDGAR Form 13F bulk data and filing archives. Includes
        reported share positions under sole or defined discretion; excludes
        options, shared/other discretion, and other-manager allocations. Latest
        restatements replace prior filings; later NEW HOLDINGS amendments are
        added.
      </Text>
      <Text style={styles.sourceText}>
        A 13F is delayed and incomplete: this filtered subset is not total
        institutional ownership, a manager’s full portfolio, or a live
        position. The bundled snapshot works without a network connection.{' '}
        {configured
          ? `Data source currently active: ${source}. The app does not schedule updates; the public feed is refreshed by its owner's GitHub Actions workflows.`
          : 'Remote updates are not configured yet; replace the manifest URL in the app config after publishing the public data feed.'}
      </Text>
    </View>
  );
}

export function SearchInput({
  value,
  onChangeText,
  placeholder = 'Search ticker or company',
  testID = 'search-input',
}) {
  return (
    <TextInput
      accessibilityLabel={placeholder}
      autoCapitalize="characters"
      autoCorrect={false}
      clearButtonMode="while-editing"
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={C.muted}
      returnKeyType="search"
      style={styles.input}
      testID={testID}
      value={value}
    />
  );
}

export function Button({
  children,
  onPress,
  tone = 'primary',
  disabled = false,
  testID,
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tone === 'secondary' && styles.buttonSecondary,
        tone === 'premium' && styles.buttonPremium,
        disabled && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
      ]}
      testID={testID}
    >
      <Text
        style={[
          styles.buttonText,
          tone === 'secondary' && styles.buttonSecondaryText,
          tone === 'premium' && styles.buttonPremiumText,
          disabled && styles.buttonDisabledText,
        ]}
      >
        {children}
      </Text>
    </Pressable>
  );
}

export function Chip({ children, active = false, onPress, testID }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
      testID={testID}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>
        {children}
      </Text>
    </Pressable>
  );
}

export function StockRow({ stock, onPress }) {
  const ownership =
    stock.ownershipPct === null || stock.ownershipPct === undefined
      ? '—'
      : `${Number(stock.ownershipPct).toFixed(1)}%`;
  const holders = Number(stock.institutions || 0);
  const price = stock.price?.close;
  return (
    <Pressable
      accessibilityLabel={`${stock.ticker}, ${stock.name}, reported ownership ${ownership}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.stockRow, pressed && styles.stockPressed]}
      testID={`stock-${stock.ticker}`}
    >
      <View style={styles.stockInfo}>
        <View style={styles.stockNameLine}>
          <Text style={styles.ticker}>{stock.ticker}</Text>
          <Text numberOfLines={1} style={styles.stockName}>
            {stock.name}
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.stockMeta}>
          {formatExactCount(holders)} reporting filers
          {price !== null && price !== undefined
            ? ` · $${Number(price).toFixed(2)}`
            : ''}
        </Text>
      </View>
      <View style={styles.ownershipBlock}>
        <Text style={styles.ownership}>{ownership}</Text>
        <Text style={styles.ownershipLabel}>reported</Text>
      </View>
    </Pressable>
  );
}

export function ChangeRow({ row, onPress }) {
  const positive = Number(row.change) > 0;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      onPress={onPress}
      style={styles.changeRow}
      testID={`change-${row.ticker || 'fund'}-${row.cik || row.name || ''}`}
    >
      <View style={styles.changeMain}>
        <Text style={styles.changeTicker}>
          {row.ticker ? `${row.ticker} · ` : ''}
          {row.manager || row.name || 'Unknown filer'}
        </Text>
        <Text style={styles.changeMeta}>
          {row.category ? row.category.replace(/^\w/, (letter) => letter.toUpperCase()) : 'Position change'}
          {row.previousShares !== undefined
            ? ` · ${formatNumber(row.previousShares, 0)} → ${formatNumber(row.shares, 0)}`
            : ''}
        </Text>
      </View>
      <Text style={[styles.changeValue, positive ? styles.green : styles.red]}>
        {formatShares(row.change, true)}
      </Text>
    </Pressable>
  );
}

export function EmptyState({ title, children }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {children ? <Text style={styles.emptyText}>{children}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: C.background,
  },
  page: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 32,
  },
  titleBlock: {
    marginBottom: 12,
  },
  eyebrow: {
    color: C.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  pageTitle: {
    color: C.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  subtitle: {
    color: C.muted,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 5,
  },
  sectionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    color: C.text,
    fontSize: 17,
    fontWeight: '700',
  },
  sectionRight: {
    color: C.muted,
    fontSize: 12,
  },
  card: {
    backgroundColor: C.panel,
    borderColor: C.border,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginTop: 10,
  },
  dataBanner: {
    backgroundColor: '#0A1E34',
    borderColor: C.border,
    borderRadius: 16,
    borderWidth: 1,
    marginVertical: 8,
    padding: 13,
  },
  dataTitle: {
    color: C.accent,
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  dataText: {
    color: C.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  dataLimit: {
    color: C.gold,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 5,
  },
  sourceNote: {
    borderTopColor: C.border,
    borderTopWidth: 1,
    marginTop: 20,
    paddingTop: 14,
  },
  sourceTitle: {
    color: C.text,
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  sourceText: {
    color: C.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 4,
  },
  input: {
    backgroundColor: C.panel,
    borderColor: C.border,
    borderRadius: 14,
    borderWidth: 1,
    color: C.text,
    fontSize: 15,
    minHeight: 50,
    paddingHorizontal: 15,
    marginTop: 8,
    marginBottom: 8,
  },
  button: {
    alignItems: 'center',
    backgroundColor: C.accent,
    borderRadius: 13,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 15,
    paddingVertical: 11,
    marginTop: 10,
  },
  buttonSecondary: {
    backgroundColor: C.panelRaised,
    borderColor: C.border,
    borderWidth: 1,
  },
  buttonPremium: {
    backgroundColor: C.gold,
  },
  buttonDisabled: {
    backgroundColor: '#1C2B3B',
    borderColor: '#34475B',
    borderWidth: 1,
  },
  buttonPressed: {
    opacity: 0.78,
  },
  buttonText: {
    color: C.background,
    fontSize: 14,
    fontWeight: '800',
  },
  buttonSecondaryText: {
    color: C.text,
  },
  buttonPremiumText: {
    color: '#35250B',
  },
  buttonDisabledText: {
    color: C.muted,
  },
  chip: {
    backgroundColor: C.panel,
    borderColor: C.border,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 13,
  },
  chipActive: {
    backgroundColor: '#123856',
    borderColor: C.accent,
  },
  chipText: {
    color: C.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  chipTextActive: {
    color: C.accent,
  },
  stockRow: {
    alignItems: 'center',
    backgroundColor: C.panel,
    borderColor: C.border,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 70,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 8,
  },
  stockPressed: {
    backgroundColor: C.panelRaised,
  },
  stockInfo: {
    flex: 1,
    paddingRight: 10,
  },
  stockNameLine: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  ticker: {
    color: C.text,
    fontSize: 15,
    fontWeight: '800',
    marginRight: 8,
  },
  stockName: {
    color: C.muted,
    flexShrink: 1,
    fontSize: 12,
  },
  stockMeta: {
    color: C.muted,
    fontSize: 11,
    marginTop: 5,
  },
  ownershipBlock: {
    alignItems: 'flex-end',
  },
  ownership: {
    color: C.accent,
    fontSize: 16,
    fontWeight: '800',
  },
  ownershipLabel: {
    color: C.muted,
    fontSize: 10,
    marginTop: 2,
  },
  changeRow: {
    alignItems: 'center',
    borderBottomColor: C.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 60,
    paddingVertical: 10,
  },
  changeMain: {
    flex: 1,
    paddingRight: 8,
  },
  changeTicker: {
    color: C.text,
    fontSize: 13,
    fontWeight: '700',
  },
  changeMeta: {
    color: C.muted,
    fontSize: 11,
    marginTop: 4,
  },
  changeValue: {
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
    maxWidth: 114,
  },
  green: {
    color: C.green,
  },
  red: {
    color: C.red,
  },
  empty: {
    alignItems: 'center',
    backgroundColor: C.panel,
    borderRadius: 16,
    padding: 18,
    marginTop: 10,
  },
  emptyTitle: {
    color: C.text,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyText: {
    color: C.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 5,
    textAlign: 'center',
  },
});
