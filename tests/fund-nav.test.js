const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const tools = import('../scripts/refresh-fund-nav.mjs');
const now = Date.parse('2026-12-18T18:00:00Z');
const entry = { ticker: 'SPY', nav: 100, currency: 'USD', retrievedAt: '2026-12-18T10:00:00Z', status: 'ok' };

function payload(overrides = {}) {
  const quote = {
    price: { symbol: 'SPY', currency: 'USD', quoteType: 'ETF' },
    summaryDetail: { navPrice: { raw: 100 }, currency: 'USD' },
    ...overrides
  };
  const body = JSON.stringify({ quoteSummary: { result: [quote] } });
  return `<script type="application/json" data-sveltekit-fetched data-url="https://query1.finance.yahoo.com/v10/finance/quoteSummary/SPY">${JSON.stringify({ status: 200, body })}</script>`;
}

function context(entries = [entry]) {
  const ctx = vm.createContext({
    FUND_NAV_SNAPSHOT: { entries },
    CLOSED_END_FUND_TICKERS: new Set(['VCX']),
    FX_RATES: { JPY: 150 },
    getValidatedPeg: () => ({ value: null }),
    getArchetype: () => 'etf'
  });
  const start = html.indexOf('function getFundPriceToNAV(');
  vm.runInContext(html.slice(start, html.indexOf('const MAX_USABLE_PEG', start)), ctx);
  return ctx;
}

test('NAV parser uses the matching fund payload, not related tickers or holdings P/B', async () => {
  const { parseFundNAV } = await tools;
  assert.deepEqual(parseFundNAV(payload(), 'SPY'), { nav: 100, currency: 'USD' });
  const related = payload({ price: { symbol: 'VOO', currency: 'USD', quoteType: 'ETF' } });
  assert.deepEqual(parseFundNAV(related + payload(), 'SPY'), { nav: 100, currency: 'USD' });
  assert.throws(() => parseFundNAV(related, 'SPY'), /Matching fund/);
  for (const raw of [null, 0, -1, '100']) {
    assert.throws(() => parseFundNAV(payload({ summaryDetail: { navPrice: { raw }, currency: 'USD' } }), 'SPY'), /NAV per share/);
  }
  assert.throws(() => parseFundNAV(payload({
    summaryDetail: { priceToBook: { raw: 4.5 }, currency: 'USD' }
  }), 'SPY'), /NAV per share/);
  assert.throws(() => parseFundNAV(payload({
    price: { symbol: 'SPY', currency: 'USD', quoteType: 'EQUITY' }
  }), 'SPY'), /identify.*ETF/);
  assert.throws(() => parseFundNAV(payload({
    summaryDetail: { navPrice: { raw: 100 }, currency: 'EUR' }
  }), 'SPY'), /denominated in USD/);
});

test('fund ratios have the same above/below-one interpretation and disclose timing', () => {
  const ctx = context();
  for (const price of [90, 100, 110]) {
    const ratio = ctx.getFundPriceToNAV('SPY', price, now);
    assert.equal(ratio.value, price / 100);
    assert.match(ratio.tooltip, /P\/NAV.*Yahoo Finance.*Retrieved 2026-12-18T10:00:00Z/);
    assert.match(ratio.tooltip, /valuation date not supplied; not live NAV/);
  }
  const retained = context([{ ...entry, status: 'retained', error: 'HTTP 429' }]);
  assert.match(retained.getFundPriceToNAV('SPY', 100, now).tooltip, /Refresh failed; retained NAV: HTTP 429/);
});

test('closed-end NAV parser validates the fund identity, positive NAV, and its own valuation date', async () => {
  const { parseClosedEndNAV } = await tools;
  const data = [
    { 'fund-shareClass-VCX': 1 }, { ticker: 2, price: 3 }, 'VCX',
    { nav: 4, nav_date_display: 5 }, '26.34', '2026-11-30'
  ];
  const page = () => `<script type="application/json" id="__NUXT_DATA__">${JSON.stringify(data)}</script>`;
  assert.deepEqual(parseClosedEndNAV(page(), 'VCX'), { nav: 26.34, currency: 'USD', asOf: '2026-11-30', provider: 'CEFData' });
  assert.throws(() => parseClosedEndNAV(page(), 'OTHER'), /ticker mismatch/);
  for (const invalid of ['0', '-1', null, 'N/A']) {
    data[4] = invalid;
    assert.throws(() => parseClosedEndNAV(page(), 'VCX'), /Positive.*NAV/);
  }
  data[4] = '26.34';
  for (const invalid of ['2026-02-30', '2999-01-01', 'invalid', null]) {
    data[5] = invalid;
    assert.throws(() => parseClosedEndNAV(page(), 'VCX'), /valuation date/);
  }
  assert.throws(() => parseClosedEndNAV('', 'VCX'), /payload unavailable/);
});

test('fund ratios reject missing, invalid, mismatched-currency, and stale NAV without a book-value fallback', () => {
  for (const entries of [
    [], [{ ...entry, nav: 0 }], [{ ...entry, nav: '100' }],
    [{ ...entry, currency: 'EUR' }], [{ ...entry, retrievedAt: 'invalid' }],
    [{ ...entry, retrievedAt: '2026-12-01T10:00:00Z' }],
    [{ ...entry, retrievedAt: '2026-12-19T10:00:00Z' }]
  ]) {
    const ratio = context(entries).getFundPriceToNAV('SPY', 100, now);
    assert.equal(ratio.value, null);
    assert.match(ratio.tooltip, /No annual book-value fallback/);
  }
  for (const price of [undefined, NaN, 0, -1]) {
    assert.equal(context().getFundPriceToNAV('SPY', price, now).value, null);
  }
});

test('mixed watchlists retain one compact P/B column and render stock book value separately from fund NAV', () => {
  const ctx = context([
    { ...entry, retrievedAt: new Date().toISOString() },
    { ...entry, ticker: 'VCX', asOf: '2026-11-30', provider: 'CEFData', retrievedAt: new Date().toISOString() }
  ]);
  const start = html.indexOf('function applyTickerData(');
  vm.runInContext(html.slice(start, html.indexOf('// RENDER: PORTFOLIO', start)), ctx);
  function render(ticker, isETF, metric, profile) {
    const cells = Array.from({ length: 24 }, () => ({ textContent: '—', innerHTML: '', title: '' }));
    ctx.applyTickerData({ quote: { c: 105, pc: 100 }, metric, profile }, 0, { querySelector: () => ({ cells }) }, ticker, false, isETF);
    return cells;
  }
  assert.match(render('MSFT', false, { bookValuePerShareAnnual: 50 })[8].innerHTML, /2\.10/);
  assert.match(render('MFG', false, { bookValuePerShareAnnual: 7500 }, { currency: 'JPY' })[8].innerHTML, /2\.10/);
  assert.equal(render('SPY', true, { bookValuePerShareAnnual: 50 })[8].textContent, '1.05');
  assert.equal(render('SPY', true, null)[8].textContent, '1.05');
  const cef = render('VCX', false, { bookValuePerShareAnnual: 50, epsNormalizedAnnual: 5 });
  assert.equal(cef[8].textContent, '1.05');
  assert.match(cef[8].title, /Closed-end fund.*CEFData.*NAV as of 2026-11-30/);
  assert.match(cef[18].innerHTML, /Company earnings-based FV is not estimated for closed-end funds/);
  assert.equal(render('VCX', false, null)[8].textContent, '1.05');
  const missing = render('VOO', true, { bookValuePerShareAnnual: 50 })[8];
  assert.equal(missing.textContent, '—');
  assert.match(missing.title, /Verified USD NAV unavailable/);
  const header = html.match(/<th[^>]*title="Stocks: price \/ book value[^"]*"[^>]*>P\/B/);
  assert.ok(header);
});

test('VCX stays a closed-end fund with stock-page links, separate from ETF classification', () => {
  const ctx = vm.createContext({});
  const start = html.indexOf('const WATCHLIST =');
  vm.runInContext(html.slice(start, html.indexOf('const FUND_NAV_SNAPSHOT', start)), ctx);
  assert.equal(vm.runInContext("ETF_TICKERS.has('VCX')", ctx), false);
  assert.equal(vm.runInContext("CLOSED_END_FUND_TICKERS.has('VCX')", ctx), true);
  assert.equal(ctx.saPath('VCX'), 'stocks');
});

test('snapshot round-trip is safe to embed; failed refresh retains the original retrieval timestamp and reports the error', async () => {
  const { readFundNAVSnapshot, embedFundNAVSnapshot, failedFundNAV } = await tools;
  const failed = failedFundNAV('SPY', entry, 'HTTP 429');
  assert.equal(failed.retrievedAt, entry.retrievedAt);
  assert.equal(failed.status, 'retained');
  assert.deepEqual(failedFundNAV('VOO', null, 'No NAV'), { ticker: 'VOO', status: 'unavailable', error: 'No NAV' });
  const snapshot = { schemaVersion: 1, entries: [failed, { ticker: 'VOO', error: '</script><script>bad</script>' }] };
  const updated = embedFundNAVSnapshot(html, snapshot);
  assert.deepEqual(readFundNAVSnapshot(updated), snapshot);
  assert.ok(!updated.includes('</script><script>bad'));
  assert.throws(() => embedFundNAVSnapshot('', snapshot), /element missing/);
});
