const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const aiWatchlists = {
  ai_platforms_sw: ['AI','AMZN','APPN','BABA','CRM','DUOL','GOOGL','IBM','IOT','META','MSFT','NOW','PATH','PLTR','RDDT','SNOW','SOUN','VCX'],
  ai_semiconductors: ['ALMU','AMAT','AMD','AMKR','ASML','AVGO','INTC','LRCX','NVDA','QCOM','TSM'],
  ai_infrastructure: ['ANET','ATEN','CRDO','DELL','DY','ETN','FN','HNHPF','HPE','IREN','SMCI','STRL','VRT'],
  ai_automation: ['AAPL','ISRG','MBLY','PDYN'],
  ai_etfs: ['AIPO','AIQ','ARTY','BOTZ','ROBT']
};

function watchlistTickers(key) {
  const match = html.match(new RegExp(`^\\s*${key}:\\s*\\[([^\\]]*)\\]`, 'm'));
  assert.ok(match, `Missing watchlist: ${key}`);
  return [...match[1].matchAll(/'([^']+)'/g)].map(item => item[1]);
}

for (const [key, tickers] of Object.entries(aiWatchlists)) {
  assert.deepEqual(watchlistTickers(key), tickers);
}
const aiTickers = Object.values(aiWatchlists).flat();
assert.equal(aiTickers.length, 51);
assert.equal(new Set(aiTickers).size, 51);
assert.ok(watchlistTickers('fintech').includes('PAYS'));
assert.ok(watchlistTickers('medical').includes('PAYS'));
assert.ok(!aiTickers.includes('QNT'));
assert.ok(!aiTickers.includes('RGTI'));
assert.doesNotMatch(html, /ai_robotics:/);
assert.equal((html.match(/data-view="ai-(?:platforms-sw|semiconductors|infrastructure|automation|etfs)"/g) || []).length, 5);
assert.match(html, /\.\.\.\(WATCHLIST\.ai_etfs \|\| \[\]\)/);
assert.equal((html.match(/data-view="bdc"/g) || []).length, 1);
assert.match(html, /infrastructure:\s*\[[^\]]*'VRT'/);
assert.match(html, /semiconductors:\s*\[[^\]]*'CRDO'/);
assert.match(html, /advertising:\s*\[[^\]]*'RDDT'/);
assert.match(html, /energy_new:\s*\[[^\]]*'PWR'[^\]]*'TLN'/);
assert.match(html, /energy_old:\s*\[[^\]]*'NRG'/);
assert.ok(watchlistTickers('energy_new').includes('ETN'));
assert.ok(watchlistTickers('defense').includes('SPCX'));
assert.ok(watchlistTickers('defense').includes('PSN'));
assert.ok(watchlistTickers('infrastructure').includes('PSN'));
assert.ok(watchlistTickers('cybersecurity').includes('ATEN'));
assert.doesNotMatch(html, /energy_new:\s*\[[^\]]*'COHR'/);
assert.match(html, /defense:\s*\[[^\]]*'DCO'[^\]]*'HONA'[^\]]*'MOG\.A'[^\]]*'MRCY'/);
assert.match(html, /semiconductors:\s*\['ALMU'/);
assert.match(html, /quantum:\s*\['AMZN','GOOGL','HON','IBM','INFQ','INTC','IONQ','IQMX','MSFT','NVDA','QBTS','QNT','QTUM','QUBT','RGTI'\]/);
assert.match(html, /data-view="quantum"/);
assert.match(html, /rawmaterials:\s*\[[^\]]*'COPJ'[^\]]*'MP'[^\]]*'REMX'[^\]]*'REXC'[^\]]*'SETM'[^\]]*'TMQ'[^\]]*'USAR'/);
assert.match(html, /etfs:\s*\[[^\]]*'COPJ'[^\]]*'REMX'[^\]]*'REXC'[^\]]*'SETM'/);
assert.match(html, /retail:\s*\[[^\]]*'DG'[^\]]*'DLTR'[^\]]*'ROST'[^\]]*'TJX'/);
assert.match(html, /drones:\s*\['ACHR','AIRO','AVAV','AVEX','BKSY','DPRO','DRNZ','EH','ESLT','EVTL','JEDI','JOBY','KTOS','MBLY','ONDS','PDYN','PL','RCAT','RDW','SWMR','UAVS','UMAC','ZENA'\]/);
assert.match(html, /etfs:\s*\[[^\]]*'DRNZ'[^\]]*'JEDI'/);
assert.doesNotMatch(html, /s3\.tradingview\.com|new TradingView\.widget/);
assert.match(html, /function finnhubFetch\(/);
assert.match(html, /const STOCK_ANALYSIS_PROXIES = \[/);
assert.match(html, /function stockAnalysisFetch\(/);
assert.match(html, /allorigins\.hexlet\.app\/raw\?url=/);
assert.match(html, /mirai-proxy\.jay-nishiguchi\.workers\.dev\/\?url=/);
assert.doesNotMatch(html, /target => `https:\/\/api\.allorigins\.win/);
assert.doesNotMatch(html, /target => `https:\/\/corsproxy\.io/);
assert.match(html, /stockAnalysisFetch\(`stocks\/\$\{ticker\.toLowerCase\(\)\}\/forecast\/__data\.json`\)/);
assert.equal((html.match(/stockAnalysisFetch\(/g) || []).length, 4);
assert.doesNotMatch(html, /fetch\(`https:\/\/corsproxy\.io\/\?https:\/\/stockanalysis\.com/);
assert.match(html, /function renderPriceChart\(/);
assert.match(html, /function yahooTicker\(ticker\) \{ return ticker\.replaceAll\('\.', '-'\); \}/);
assert.match(html, /encodeURIComponent\(yahooTicker\(ticker\)\)/);
assert.match(html, /s\.tradingview\.com\/widgetembed/);
assert.match(html, /if \(!data\?\.quote\?\.c \|\| !data\?\.metric\)/);
assert.match(html, /Render core quote\/metric fields immediately/);
assert.match(html, /52W Lo[\s\S]*52W Hi[\s\S]*Analyst Lo[\s\S]*Analyst Mid[\s\S]*Analyst Hi/);
assert.match(html, /cells\[16\]\.textContent = m\['52WeekLow'\]/);
assert.match(html, /cells\[17\]\.textContent = m\['52WeekHigh'\]/);

function between(start, end) {
  const startIndex = html.indexOf(start);
  const endIndex = html.indexOf(end, startIndex);
  assert.notEqual(startIndex, -1, `Missing marker: ${start}`);
  assert.notEqual(endIndex, -1, `Missing marker: ${end}`);
  return html.slice(startIndex + start.length, endIndex);
}

const valuationContext = {
  FRANCHISE_DCF_WEIGHT: 0.25,
  FRANCHISE_MULTIPLE_WEIGHT: 0.75,
  Math,
  Number
};
vm.createContext(valuationContext);
vm.runInContext(
  `${between('// BEGIN TESTABLE VALUATION HELPERS', '// END TESTABLE VALUATION HELPERS')}
   this.earningsDCF = earningsDCF;
   this.franchiseEarningsFV = franchiseEarningsFV;`,
  valuationContext
);

const mcdTrailing = valuationContext.franchiseEarningsFV(11.95, 8.3);
assert.ok(Math.abs(mcdTrailing.dcfFV - 219.70) < 0.01);
assert.equal(mcdTrailing.normalizedPE, 23.3);
assert.ok(Math.abs(mcdTrailing.multipleFV - 278.44) < 0.01);
assert.ok(Math.abs(mcdTrailing.fv - 263.75) < 0.01);

const mcdForward = valuationContext.franchiseEarningsFV(12.93, 8.2);
assert.ok(Math.abs(mcdForward.fv - 284.17) < 0.01);

const slowGrower = valuationContext.franchiseEarningsFV(10, -5);
assert.equal(slowGrower.normalizedPE, 18);
const fastGrower = valuationContext.franchiseEarningsFV(10, 50);
assert.equal(fastGrower.normalizedPE, 30);

assert.equal(valuationContext.franchiseEarningsFV(0, 8), null);
assert.equal(valuationContext.earningsDCF(10, 8, false).toFixed(2), '181.58');

const archetypeStart = html.indexOf('const ARCHETYPE_OVERRIDES');
const archetypeEnd = html.indexOf('// --- Fair-value tuning knobs', archetypeStart);
assert.notEqual(archetypeStart, -1);
assert.notEqual(archetypeEnd, -1);

const archetypeContext = {
  CLOSED_END_FUND_TICKERS: new Set(['VCX']),
  WATCHLIST: {
    reit: ['O'],
    bdc: ['ARCC'],
    banking: ['JPM'],
    rawmaterials: ['FCX']
  }
};
vm.createContext(archetypeContext);
vm.runInContext(
  `${html.slice(archetypeStart, archetypeEnd)}
   this.getArchetype = getArchetype;`,
  archetypeContext
);

assert.equal(archetypeContext.getArchetype('MCD', false, 'Hotels, Restaurants & Leisure'), 'franchise');
assert.equal(archetypeContext.getArchetype('YUM', false, 'Hotels, Restaurants & Leisure'), 'franchise');
assert.equal(archetypeContext.getArchetype('SBUX', false, 'Hotels, Restaurants & Leisure'), 'earnings');
assert.equal(archetypeContext.getArchetype('JPM', false, 'Banking'), 'book');
assert.equal(archetypeContext.getArchetype('O', false, 'Real Estate'), 'nav');
assert.equal(archetypeContext.getArchetype('XOM', false, 'Oil & Gas'), 'cyclical');
assert.equal(archetypeContext.getArchetype('PAA', false, 'Oil & Gas'), 'yield');
assert.equal(archetypeContext.getArchetype('PAGP', false, 'Oil & Gas'), 'yield');
assert.equal(archetypeContext.getArchetype('SPY', true, 'Exchange Traded Fund'), 'etf');
assert.equal(archetypeContext.getArchetype('VCX', false, 'Asset Management'), 'closed-end');

console.log('valuation regression tests passed');
