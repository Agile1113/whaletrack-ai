import { useEffect, useState } from 'react';

const { fetchRemoteSummary, usableSummaryEndpoint } = require('./remoteSummary.cjs');

export function useSmartSummary(endpoint, metadata = {}) {
  const { dataVersion, period, previousPeriod, ticker } = metadata;
  const configured = usableSummaryEndpoint(endpoint);
  const [result, setResult] = useState({ summary: null, endpoint: null });

  useEffect(() => {
    let active = true;
    const key = configured ? `${endpoint}|${dataVersion}|${period}|${previousPeriod}|${ticker || ''}` : '';
    if (!configured) return () => { active = false; };

    Promise.resolve()
      .then(() => fetchRemoteSummary(endpoint, { dataVersion, period, previousPeriod, ticker }))
      .then((summary) => {
        if (active) setResult({ summary, endpoint: key });
      })
      .catch(() => {
        if (active) setResult({ summary: null, endpoint: key });
      });

    return () => {
      active = false;
    };
  }, [
    configured,
    dataVersion,
    endpoint,
    period,
    previousPeriod,
    ticker,
  ]);

  const key = configured
    ? `${endpoint}|${dataVersion}|${period}|${previousPeriod}|${ticker || ''}`
    : '';
  return {
    configured,
    summary: result.endpoint === key ? result.summary : null,
    status: configured && result.endpoint !== key ? 'loading' : result.summary ? 'remote' : 'formula',
  };
}
