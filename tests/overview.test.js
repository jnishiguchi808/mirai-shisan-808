const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function source(start, end) {
  const first = script.indexOf(start);
  const last = script.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return script.slice(first, last);
}

function context(overrides = {}) {
  const store = new Map();
  const warnings = [];
  const ctx = vm.createContext({
    console:{ warn:(...args) => warnings.push(args.join(' ')) }, warnings,
    WATCHLIST:{ reit:['O'], bdc:['MAIN'], banking:['JPM'] },
    ETF_TICKERS:new Set(['SPY']), CLOSED_END_FUND_TICKERS:new Set(['VCX']),
    FX_RATES:{ JPY:150 },
    localStorage:{ getItem:key => store.get(key) ?? null, setItem:(key, value) => store.set(key, value) },
    store, ...overrides
  });
  vm.runInContext(source('function gcEscape(', 'function gcMedian('), ctx);
  vm.runInContext(source('const MAX_USABLE_PEG', 'const QUICK_TICKERS'), ctx);
  vm.runInContext(source('// BEGIN STOCK CHAPTERS', '// END STOCK CHAPTERS'), ctx);
  vm.runInContext(source('function stockTargetsFromPayload(', '// RENDER: WATCHLIST TABLE'), ctx);
  vm.runInContext(source('function parseMacrotrendsPE(', 'function calculateATR('), ctx);
  vm.runInContext(source('function getTechnicalSignal(', 'function applyTickerData('), ctx);
  return ctx;
}

function state(overrides = {}) {
  return {
    ticker:'NVDA', quote:{c:100}, profile:{currency:'USD',finnhubIndustry:'Semiconductors'},
    metric:{peNormalizedAnnual:30,epsNormalizedAnnual:5,epsGrowthTTMYoy:20},
    forward:{thisYear:5,nextYear:6}, targets:{low:80,mid:150,high:200},
    isFund:false, ...overrides
  };
}

function forecast() {
  return {nodes:[null,null,{data:[
    {priceTargets:1},{low:4,median:5,high:6},null,{epsThis:7,epsNext:8},
    80,150,200,{this:9},{this:10},5,6
  ]}]};
}

test('chapter data preserves zeroes and keeps missing forecasts separate from reported growth', () => {
  const ctx = context();
  const data = ctx.stockChapterData(state({
    metric:{dividendYieldIndicatedAnnual:0,payoutRatioTTM:0,revenueGrowthTTMYoy:50},
    forward:null
  }));
  assert.equal(ctx.stockMetricValue(data.dividend.metrics[0].value, 'percent'), '0.0%');
  assert.match(data['future-growth'].empty, /unavailable/);
  assert.equal(data['past-performance'].metrics[0].value, 50);
  assert.equal(ctx.stockMetricValue(null, 'percent'), 'Unavailable');
  assert.equal(ctx.stockMetricValue(NaN), 'Unavailable');
  assert.equal(ctx.stockMetricValue('0'), 'Unavailable');
  assert.equal(ctx.stockChapterData(state()).valuation.metrics.at(-1).value, 50);
  const turnaround = ctx.stockChapterData(state({forward:{thisYear:-1,nextYear:2}}))['future-growth'];
  assert.equal(turnaround.metrics[0].value,-1);
  assert.equal(turnaround.metrics[2].value,null);
  for (const [id, chapter] of Object.entries(ctx.stockChapterData(state({isFund:true})))) {
    if (id === 'trading-risk') continue;
    assert.equal(chapter.metrics.length, 0);
    assert.match(chapter.empty, /not applicable/);
  }
});

test('Overview keeps exactly the summary and statistics above a separate full-width chart', () => {
  const ctx = context({
    setupStockChapters:() => {}, renderPriceChart:() => {}
  });
  vm.runInContext(source('function renderStockDetail(', 'function movingAverage('), ctx);
  ctx.setupStockChapters = () => {};
  ctx.fetchStockData = () => {};
  const container = {innerHTML:''};
  ctx.renderStockDetail(container,'NVDA');
  const beforeChart = container.innerHTML.slice(0,container.innerHTML.indexOf('<div class="panel">\n      <div class="panel-header"><h3>Price Chart'));
  assert.ok(beforeChart.includes('overview-summary'));
  assert.equal((beforeChart.match(/<div\b/g) || []).length,(beforeChart.match(/<\/div>/g) || []).length);
  assert.equal((beforeChart.match(/class="panel (?:stock-summary|key-statistics)"/g) || []).length,2);
  assert.ok(container.innerHTML.indexOf('stock-chapter-nav') > container.innerHTML.indexOf('id="tv-chart"'));
});

test('model cards reuse existing helpers, distinguish estimates from cash-flow DCF and reject unknown FX', () => {
  const ctx = context();
  const valuation = ctx.stockValuationModels(state());
  const dcf = ctx.earningsDCF(5, 20, true);
  assert.ok(Math.abs(valuation.models.find(item => item.label === 'Earnings DCF').value - dcf) < 1e-8);
  assert.ok(Math.abs(valuation.value - (dcf + 100) / 2) < 1e-8);
  assert.match(valuation.note, /10% discount/);
  assert.match(valuation.models[0].detail, /not a cash-flow-statement DCF/);
  assert.equal(ctx.stockValuationModels(state({profile:{currency:'XXX'}})).value, null);
  assert.equal(ctx.stockValuationModels(state({isFund:true})).value, null);
  const bank = ctx.stockValuationModels(state({ticker:'JPM', metric:{roeTTM:16,pbAnnual:2}}));
  assert.equal(bank.models[0].label, 'ROE-justified book value');
  assert.ok(Math.abs(bank.value - ctx.justifiedBookFV(16,100,2).fv) < 1e-8);
  const zeroGrowth = ctx.stockValuationModels(state({forward:null,metric:{epsNormalizedAnnual:5,epsGrowthTTMYoy:0}}));
  assert.match(zeroGrowth.note, /0\.0%/);
  assert.doesNotMatch(zeroGrowth.note, /Assumption: 8/);
  const converted = ctx.stockValuationMarkup(state({
    profile:{currency:'JPY'},forward:{thisYear:750,nextYear:900}
  }));
  assert.match(converted,/P\/E \(forward consensus\)[\s\S]*?20\.0x/);
});

test('price versus model uses model-denominator discount, not upside or fabricated scores', () => {
  const ctx = context();
  const markup = ctx.stockValueComparison(100, 200);
  assert.match(markup, /50\.0% below/);
  assert.doesNotMatch(markup, /100\.0% below/);
  assert.match(ctx.stockValueComparison(200, 100), /100\.0% above/);
  assert.match(ctx.stockValueComparison(0, 100), /unavailable/);
  assert.match(ctx.stockValueComparison(100, Infinity), /unavailable/);
});

test('forecast parser validates targets and keeps current/next forecast EPS distinct', () => {
  const ctx = context();
  assert.equal(ctx.stockTargetsFromPayload(forecast()).mid, 150);
  assert.equal(ctx.stockForwardEstimates(forecast()).nextYear, 6);
  const invalid = forecast();
  invalid.nodes[2].data[5] = 500;
  assert.throws(() => ctx.stockTargetsFromPayload(invalid), /invalid/);
  assert.throws(() => ctx.stockTargetsFromPayload({}), /missing/);
  assert.equal(ctx.stockForwardEstimates({}).thisYear, null);
});

test('historical P/E retains dated observations and excludes future, duplicate and unusable ratios', () => {
  const ctx = context();
  const row = (date, pe) => `<tr><td>${date}</td><td>100</td><td>5</td><td>${pe}</td></tr>`;
  const data = row('2026-03-01',30) + row('2026-01-01',10) + row('2026-02-01',20) +
    row('2026-04-01',40) + row('2026-03-01',30) + row('2027-01-01',999) +
    row('2020-01-01',999) + row('2026-05-01',0) + row('2026-06-01',1000);
  const parsed = ctx.parseMacrotrendsPE(data, new Date('2026-12-22T00:00:00Z'));
  assert.equal(parsed.median5Y,25);
  assert.equal(parsed.history.length,4);
  assert.equal(parsed.history[0].date,'2026-01-01');
  assert.equal(ctx.parseMacrotrendsPE(row('2026-01-01',10)),null);
});

test('value history starts with observed values, replaces same-day observations and surfaces storage errors', () => {
  const ctx = context();
  assert.equal(ctx.readStockValueHistory('NVDA').points.length,0);
  assert.equal(ctx.saveStockValueObservation(state()),'');
  assert.equal(ctx.readStockValueHistory('NVDA').points.length,1);
  ctx.saveStockValueObservation(state({quote:{c:110}}));
  assert.equal(ctx.readStockValueHistory('NVDA').points.length,1);
  assert.equal(ctx.readStockValueHistory('NVDA').points[0].price,110);
  assert.match(ctx.stockValueHistoryMarkup(state()), /not a backtest/);
  assert.doesNotMatch(ctx.stockValueHistoryMarkup(state()), /<polyline/);
  ctx.store.set('mirai-value-history-v1:NVDA',JSON.stringify([
    {day:'2026-12-01',price:100,estimate:120},
    {day:'2026-12-02',price:101,estimate:120},
    {day:'2026-12-11',price:102,estimate:120}
  ]));
  const line = ctx.stockValueHistoryMarkup(state()).match(/polyline points="([^"]*)"/)[1];
  assert.equal(Number(line.split(' ')[1].split(',')[0]),116);
  ctx.store.set('mirai-value-history-v1:BAD','{}');
  assert.match(ctx.readStockValueHistory('BAD').error,/invalid/);
  const blocked = context({localStorage:{getItem:() => null,setItem:() => { throw new Error('Storage full'); }}});
  assert.match(blocked.saveStockValueObservation(state()),/could not be saved/);
  assert.equal(blocked.warnings.length,1);
});

test('shared Watchlist signal rules do not turn missing history into a signal', () => {
  const ctx = context();
  assert.equal(ctx.getTechnicalSignal({price:120,ma50:110,ma200:100,rsi:50}).code,'B');
  assert.equal(ctx.getTechnicalSignal({price:100,ma50:110,ma200:120,rsi:50}).code,'S');
  assert.equal(ctx.getTechnicalSignal({ma200:100}),null);
  assert.match(ctx.stockSignalLabel(null),/Unavailable/);
});

function fakeContainer() {
  const nodes = new Map();
  return {
    current:true, nodes,
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector,{textContent:'',innerHTML:'',style:{},classList:{toggle(){}}});
      return nodes.get(selector);
    },
    contains() { return this.current; }
  };
}

function fetchContext(overrides = {}) {
  const ctx = context({
    finnhubFetch:async endpoint => {
      if (endpoint.startsWith('quote?')) return {c:100,pc:90};
      if (endpoint.startsWith('stock/profile2?')) return {name:'Example',currency:'USD'};
      if (endpoint.startsWith('stock/metric?')) return {metric:{peTTM:20,peNormalizedAnnual:30,epsTTM:4,epsNormalizedAnnual:5,dividendYieldIndicatedAnnual:0}};
      return {earningsCalendar:[]};
    },
    stockAnalysisFetch:async () => forecast(),
    fetchMacrotrends:async () => ({median5Y:25}),
    fetchTechnicalSignal:async () => ({atr:4,atrPercent:4}),
    ...overrides
  });
  ctx.states = [];
  ctx.updateStockChapters = (container, next) => ctx.states.push({...next});
  return ctx;
}

test('independent source failures preserve financials and disclose unavailable data', async () => {
  const ctx = fetchContext();
  const original = ctx.finnhubFetch;
  ctx.finnhubFetch = async endpoint => {
    if (endpoint.startsWith('quote?')) throw new Error('Quote offline');
    return original(endpoint);
  };
  const container = fakeContainer();
  await ctx.fetchStockData('NVDA',container);
  assert.equal(ctx.states.at(-1).metric.peTTM,20);
  assert.match(container.querySelector('#stock-data-status').textContent,/quote/);
  const stats = container.querySelector('#stats-grid').innerHTML;
  assert.match(stats,/P\/E \(TTM\)[\s\S]*20\.0/);
  assert.match(stats,/Div Yield[\s\S]*0\.00%/);
  assert.doesNotMatch(stats,/P\/E \(FWD\)/);
});

test('late responses cannot overwrite another stock or create a history observation', async () => {
  let release;
  const ctx = fetchContext();
  const original = ctx.finnhubFetch;
  ctx.finnhubFetch = endpoint => endpoint.startsWith('quote?')
    ? new Promise(resolve => { release = resolve; }) : original(endpoint);
  const container = fakeContainer();
  const pending = ctx.fetchStockData('NVDA',container);
  await new Promise(resolve => setImmediate(resolve));
  container.current = false;
  const updates = ctx.states.length;
  release({c:999,pc:900});
  await pending;
  assert.equal(ctx.states.length,updates);
  assert.equal(container.querySelector('#current-price').textContent,'');
  assert.equal(ctx.readStockValueHistory('NVDA').points.length,0);
});
