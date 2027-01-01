import rawData from '../../data13f.json';
import rawPrices from '../../prices.json';
import rawFunds from '../../funds.json';
const { filterStocks } = require('./search');
const { normalizePeriodEnd } = require('./periods.cjs');

const fallbackNames = {
  NVDA: 'NVIDIA',
  TSLA: 'Tesla',
  LULU: 'lululemon athletica',
  AAPL: 'Apple',
  MSFT: 'Microsoft',
};

export function buildSnapshot(dataPayload, fundsPayload, pricesPayload) {
  const snapshotCoverage = dataPayload.coverage || {
    period: normalizePeriodEnd(dataPayload.period),
    previousPeriod: normalizePeriodEnd(dataPayload.prevPeriod),
    filedFrom: dataPayload.filedFrom || 'Unknown',
    filedTo: dataPayload.filedTo || 'Unknown',
    checkedThrough: dataPayload.filedTo || 'Unknown',
    filerCount: null,
    holdingCount: null,
    trackedTickerCount: Object.keys(dataPayload.stocks || {}).length,
    matchedTickerCount: Object.keys(dataPayload.stocks || {}).length,
    methodology:
      'Filtered SEC Form 13F share positions only; this is not total institutional ownership.',
    updateAutomation: 'Manual update required; no scheduled job is configured.',
  };
  const coverage = {
    ...snapshotCoverage,
    trackedTickerCount:
      snapshotCoverage.trackedTickerCount ?? Object.keys(dataPayload.stocks || {}).length,
  };
  const sourceUniverse = dataPayload.universe?.length
    ? dataPayload.universe
    : Object.keys(dataPayload.stocks || {}).map((ticker) => ({
        ticker,
        name: fallbackNames[ticker] || ticker,
        sector: '',
        cik: '',
      }));

  const stocks = sourceUniverse.map((company) => {
    const metrics = dataPayload.stocks?.[company.ticker] || {};
    return {
      ...metrics,
      ticker: company.ticker,
      name: company.name || metrics.name || company.ticker,
      sector: company.sector || metrics.sector || '',
      cik: company.cik || metrics.cik || '',
      price: pricesPayload[company.ticker] || null,
    };
  });
  const priceMetadata = pricesPayload.metadata || {
    source: 'Yahoo Finance chart API',
    priceDate:
      Object.values(pricesPayload).find((item) => item?.date)?.date || 'Unknown',
    updatedAt: null,
    availableCount: Object.keys(pricesPayload).filter((key) => key !== 'metadata').length,
    staleCount: 0,
    unavailableCount: 0,
  };
  const fundRows = fundsPayload.funds || dataPayload.funds || [];
  const funds = fundRows.map((fund) => ({
    cik: String(fund.cik || fund.name || 'unknown'),
    name: fund.name || 'Unknown filer',
    filteredValue: fund.filteredValue ?? fund.value ?? 0,
    valueUnitStatus: fund.valueUnitStatus || 'unverified',
    top: (fund.top || []).map((holding) => ({
      issuer: holding.issuer || holding.name || 'Unidentified issuer',
      ticker: holding.ticker || null,
      shares: holding.shares ?? null,
      value: holding.value ?? 0,
    })),
  }));

  return {
    datasetId: dataPayload.datasetId || 'legacy-snapshot',
    coverage,
    stocks,
    funds,
    priceMetadata,
    quarterClosePrices: dataPayload.quarterClosePrices || {},
    popularTickers: dataPayload.popularTickers || [
      'NVDA',
      'TSLA',
      'LULU',
      'AAPL',
      'MSFT',
    ],
  };
}

export const bundledSnapshot = buildSnapshot(rawData, rawFunds, rawPrices);

export function findStock(ticker, snapshot = bundledSnapshot) {
  const normalized = String(ticker || '').trim().toUpperCase();
  return snapshot.stocks.find((stock) => stock.ticker.toUpperCase() === normalized) || null;
}

export function searchStocks(query, limit = 40, snapshot = bundledSnapshot) {
  return filterStocks(snapshot.stocks, query).slice(0, limit);
}

export function companyName(ticker, snapshot = bundledSnapshot) {
  return findStock(ticker, snapshot)?.name || ticker;
}

export function getStockChanges(stock, category) {
  if (!stock) return [];
  const categoryRows = stock[category] || [];
  return [...categoryRows].sort(
    (a, b) => Math.abs(Number(b.change || 0)) - Math.abs(Number(a.change || 0)),
  );
}
