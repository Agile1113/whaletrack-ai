function filterStocks(stockList, query) {
  const normalized = String(query || '').trim().toLowerCase();
  if (!normalized) return stockList;
  return stockList.filter((stock) =>
    `${stock.ticker} ${stock.name} ${stock.sector} ${stock.cik || ''}`
      .toLowerCase()
      .includes(normalized),
  );
}

module.exports = { filterStocks };
