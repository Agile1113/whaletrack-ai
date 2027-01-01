const MONTHS = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

function normalizePeriodEnd(value) {
  const text = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const legacy = text.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!legacy || !MONTHS[legacy[2].toUpperCase()]) return null;
  return `${legacy[3]}-${MONTHS[legacy[2].toUpperCase()]}-${legacy[1].padStart(2, '0')}`;
}

function formatQuarter(value, fallback = 'Latest quarter') {
  const normalized = normalizePeriodEnd(value);
  if (!normalized) return fallback;
  const [year, month] = normalized.split('-');
  return `Q${Math.ceil(Number(month) / 3)} ${year}`;
}

function comparisonLabel(period, previousPeriod) {
  const current = formatQuarter(period, '');
  const previous = formatQuarter(previousPeriod, '');
  if (!current) return previous || 'Quarter comparison unavailable';
  return previous ? `${current} vs ${previous}` : current;
}

module.exports = { comparisonLabel, formatQuarter, normalizePeriodEnd };
