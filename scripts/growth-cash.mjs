const DAY = 86400000;

export function readClosedEndFundTickers(html) {
  const match = html.match(/const CLOSED_END_FUND_TICKERS = new Set\(\[([\s\S]*?)\]\);/);
  return new Set([...(match?.[1] || '').matchAll(/'([^']+)'/g)].map(item => item[1]));
}

export function readUniverse(html) {
  const lists = html.match(/const WATCHLIST = \{([\s\S]*?)\r?\n\};/);
  const funds = html.match(/const ETF_TICKERS = new Set\(\[([\s\S]*?)\]\);/);
  if (!lists || !funds) throw new Error('Watchlist definitions not found');
  const groups = {};
  for (const match of lists[1].matchAll(/^\s*(\w+):\s*\[([^\]]*)\]/gm)) {
    groups[match[1]] = [...match[2].matchAll(/'([^']+)'/g)].map(item => item[1]);
  }
  const fundGroups = [...funds[1].matchAll(/WATCHLIST\.(\w+)/g)].map(match => match[1]);
  if (!fundGroups.length || fundGroups.some(key => !groups[key])) throw new Error('ETF classification not found');
  const etfs = new Set(fundGroups.flatMap(key => groups[key]));
  // These sector funds currently appear only in the Energy (New) company list.
  etfs.add('URA');
  etfs.add('URNM');
  const closedEndFunds = readClosedEndFundTickers(html);
  const financials = new Set(['banking', 'insurance', 'bdc'].flatMap(key => groups[key] || []));
  const tickers = [...new Set(Object.values(groups).flat())].sort();
  if (!tickers.length || tickers.some(ticker => !/^[A-Z][A-Z0-9.-]{0,11}$/.test(ticker))) {
    throw new Error('Invalid watchlist universe');
  }
  return tickers.map(ticker => ({
    ticker,
    watchlists: Object.keys(groups).filter(key => groups[key].includes(ticker)),
    excludedReason: etfs.has(ticker) || closedEndFunds.has(ticker) ? 'Fund: company revenue / FCF comparison not applicable'
      : financials.has(ticker) ? 'Banking, Insurance or BDC watchlist: FCF is not comparable'
      : null
  }));
}

function text(value) {
  return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&#(?:8722|x2212);|&minus;/gi, '-')
    .replace(/\s+/g, ' ').trim();
}

function number(value) {
  const cleaned = text(value).replaceAll(',', '').replaceAll('\u2212', '-');
  if (/^(?:-|—|–|N\/A|n\/a|)$/.test(cleaned)) return null;
  const signed = cleaned.replace(/^\(([\d.]+)\)$/, '-$1');
  if (!/^-?\d+(?:\.\d+)?$/.test(signed)) throw new Error(`Unrecognized financial value: ${cleaned.slice(0,40)}`);
  const parsed = Number(signed);
  if (!Number.isFinite(parsed)) throw new Error('Non-finite financial value');
  return parsed;
}

function date(value) {
  const full = text(value).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (!full) throw new Error('Full quarter-end date missing');
  const month = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(full[1]);
  const parsed = new Date(Date.UTC(Number(full[3]), month, Number(full[2])));
  if (parsed.getUTCMonth() !== month || parsed.getUTCDate() !== Number(full[2])) throw new Error('Invalid quarter-end date');
  return parsed.toISOString().slice(0,10);
}

export function parseFinancials(html) {
  const unit = text(html).match(/Financials in (millions|billions|thousands) ([A-Z]{3})\b/);
  if (!unit) throw new Error('Financial currency / units missing');
  const series = {};
  const names = new Map([
    ['Revenue', 'revenue'], ['Revenue Revenue Growth', 'revenue'],
    ['Free Cash Flow', 'fcf'], ['Free Cash Flow Free Cash Flow Growth', 'fcf']
  ]);
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(row =>
      [...row[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)].map(cell => cell[1]));
    if (!rows.some(row => text(row[0] || '').startsWith('Fiscal Quarter'))) continue;
    const dates = rows.find(row => text(row[0] || '') === 'Period Ending');
    if (!dates) continue;
    for (const row of rows) {
      const key = names.get(text(row[0] || ''));
      if (!key) continue;
      if (series[key]) throw new Error(`Ambiguous ${key} rows`);
      if (row.length !== dates.length) throw new Error(`Misaligned ${key} dates`);
      series[key] = row.slice(1).map((cell, index) => ({ date: date(dates[index + 1]), value: number(cell) }));
    }
  }
  if (!series.revenue || !series.fcf) throw new Error('Quarterly revenue / free cash flow unavailable');
  return { ...series, currency: unit[2], units: unit[1] };
}

export function calculatePoint(financials, now = Date.now()) {
  const revenue = financials.revenue.slice(0,8);
  const fcf = financials.fcf.slice(0,4);
  if (revenue.length < 8 || fcf.length < 4) throw new Error('Eight revenue quarters and four FCF quarters required');
  for (let i = 0; i < revenue.length; i++) {
    if (!Number.isFinite(revenue[i].value) || revenue[i].value < 0) throw new Error('Missing / invalid revenue quarter');
    if (i) {
      const days = (Date.parse(revenue[i - 1].date) - Date.parse(revenue[i].date)) / DAY;
      if (days < 70 || days > 125) throw new Error('Quarterly revenue history is not consecutive');
    }
    if (i < 4 && (fcf[i].date !== revenue[i].date || !Number.isFinite(fcf[i].value))) {
      throw new Error('Missing / misaligned FCF quarter');
    }
    if (i < 4) {
      const yearDays = (Date.parse(revenue[i].date) - Date.parse(revenue[i + 4].date)) / DAY;
      if (yearDays < 350 || yearDays > 380) throw new Error('Prior-year periods are not comparable');
    }
  }
  if (Date.parse(revenue[0].date) > now) throw new Error('Future financial period');
  const revenueTTM = revenue.slice(0,4).reduce((sum, item) => sum + item.value, 0);
  const priorRevenueTTM = revenue.slice(4,8).reduce((sum, item) => sum + item.value, 0);
  const fcfTTM = fcf.reduce((sum, item) => sum + item.value, 0);
  if (!(priorRevenueTTM > 0)) throw new Error('Prior-year revenue must be positive');
  const growth = (revenueTTM / priorRevenueTTM - 1) * 100;
  const cashRatio = fcfTTM / priorRevenueTTM * 100;
  if (![revenueTTM, priorRevenueTTM, fcfTTM, growth, cashRatio].every(Number.isFinite)) {
    throw new Error('Invalid TTM totals');
  }
  return {
    periodEnd: revenue[0].date,
    currentQuarterEnds: revenue.slice(0,4).map(item => item.date),
    priorQuarterEnds: revenue.slice(4,8).map(item => item.date),
    revenueTTM, priorRevenueTTM, fcfTTM, growth, cashRatio,
    currency: financials.currency, units: financials.units
  };
}

export function refreshFailure(item, previous, error) {
  if (previous?.point) {
    return { ...item, point: previous.point, retrievedAt: previous.retrievedAt, status: 'retained', error };
  }
  return { ...item, status: 'unavailable', error };
}

export function readSnapshot(html) {
  const match = html.match(/<script id="growth-cash-snapshot" type="application\/json">([\s\S]*?)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
}

export function embedSnapshot(html, snapshot) {
  const pattern = /(<script id="growth-cash-snapshot" type="application\/json">)[\s\S]*?(<\/script>)/;
  if (!pattern.test(html)) throw new Error('Embedded growth / cash snapshot marker missing');
  const { entries, ...metadata } = snapshot;
  const escaped = value => JSON.stringify(value).replaceAll('<', '\\u003c');
  const data = `${escaped(metadata).slice(0,-1)},"entries":[\n${entries.map(escaped).join(',\n')}\n]}`;
  return html.replace(pattern, (_, open, close) => `${open}\n${data}\n${close}`);
}
