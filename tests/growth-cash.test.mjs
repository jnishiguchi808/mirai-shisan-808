import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseFinancials, calculatePoint, refreshFailure, readUniverse, readSnapshot, embedSnapshot } from '../scripts/growth-cash.mjs';

const dates = ['2026-06-30','2026-03-31','2025-12-31','2025-09-30','2025-06-30','2025-03-31','2024-12-31','2024-09-30'];
const quarterData = () => ({
  revenue: dates.map((date, index) => ({ date, value: index < 4 ? 37.5 : 25 })),
  fcf: dates.slice(0,4).map(date => ({ date, value: 7.5 })),
  currency: 'USD', units: 'millions'
});
const row = (label, values) => `<tr><td>${label}</td>${values.map(value => `<td>${value}</td>`).join('')}</tr>`;
const source = () => {
  const headers = row('Fiscal Quarter', dates.map((_, i) => `Q${4 - i % 4} 2026`)) +
    row('Period Ending', dates.map(date => `<span>Short date</span><span>${new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})}</span>`));
  return `Financials in millions USD. <table>${headers}${row('Revenue Revenue Growth', [37.5,37.5,37.5,37.5,25,25,25,25])}${row('Revenue Growth', Array(8).fill('50%'))}</table>` +
    `<table>${headers}${row('Free Cash Flow Free Cash Flow Growth', [7.5,7.5,7.5,7.5,'-','-','-','-'])}</table>`;
};

test('TTM comparison uses eight quarters, not YTD or same-period FCF margin', () => {
  const point = calculatePoint(quarterData(), Date.parse('2026-07-10'));
  assert.equal(point.revenueTTM, 150);
  assert.equal(point.priorRevenueTTM, 100);
  assert.equal(point.fcfTTM, 30);
  assert.equal(point.growth, 50);
  assert.equal(point.cashRatio, 30);
  assert.equal(point.periodEnd, '2026-06-30');
  const negative = quarterData();
  negative.fcf.forEach(item => { item.value = -5; });
  assert.equal(calculatePoint(negative).cashRatio, -20);
});

test('HTML parser aligns each table to its own quarter dates, ignoring growth rows', () => {
  assert.deepEqual(parseFinancials(source()), {
    ...quarterData(),
    fcf: [...quarterData().fcf, ...dates.slice(4).map(date => ({date,value:null}))]
  });
  assert.equal(calculatePoint(parseFinancials(source())).cashRatio, 30);
  assert.throws(() => parseFinancials(source().replace('37.5', '37.5%')), /Unrecognized/);
  assert.throws(() => parseFinancials(source().replace('Financials in millions USD.', '')), /units/);
  assert.throws(() => parseFinancials(source().replaceAll('Fiscal Quarter', 'Fiscal Year')), /unavailable/);
});

test('missing history, zero denominators, future dates and mismatched quarters do not create points', () => {
  const cases = [
    [data => { data.revenue.pop(); }, /Eight/],
    [data => { data.revenue[5].value = null; }, /revenue/],
    [data => { data.revenue.slice(4).forEach(item => { item.value = 0; }); }, /positive/],
    [data => { data.fcf[0].value = null; }, /FCF/],
    [data => { data.fcf[0].date = '2026-03-31'; }, /misaligned/],
    [data => { data.revenue[5].date = '2024-03-31'; }, /comparable|consecutive/]
  ];
  for (const [mutate, expected] of cases) {
    const data = quarterData();
    mutate(data);
    assert.throws(() => calculatePoint(data), expected);
  }
  assert.throws(() => calculatePoint(quarterData(), Date.parse('2026-06-01')), /Future/);
});

test('12/16-week retail fiscal quarters remain comparable without treating a missing quarter as valid', () => {
  const data = quarterData();
  const retailDates = ['2026-08-30','2026-05-10','2026-02-15','2025-11-23','2025-08-31','2025-05-11','2025-02-16','2024-11-24'];
  data.revenue.forEach((quarter,index) => { quarter.date = retailDates[index]; });
  data.fcf.forEach((quarter,index) => { quarter.date = retailDates[index]; });
  assert.equal(calculatePoint(data).growth, 50);
  data.revenue[1].date = '2026-03-01';
  assert.throws(() => calculatePoint(data), /consecutive/);
});

test('failed refresh retains last good values without falsely updating their retrieval date', () => {
  const previous = { point: calculatePoint(quarterData()), retrievedAt:'2026-07-01T00:00:00Z' };
  const retained = refreshFailure({ticker:'TEST'}, previous, 'HTTP 503');
  assert.equal(retained.status, 'retained');
  assert.equal(retained.retrievedAt, previous.retrievedAt);
  assert.equal(retained.point, previous.point);
  assert.equal(refreshFailure({ticker:'NEW'}, null, 'No history').status, 'unavailable');
});

test('snapshot embeds safely and universe deduplicates all watchlists with explicit exclusions', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const universe = readUniverse(html);
  assert.equal(new Set(universe.map(item => item.ticker)).size, universe.length);
  assert.ok(universe.find(item => item.ticker === 'NVDA').watchlists.length > 1);
  assert.match(universe.find(item => item.ticker === 'SPY').excludedReason, /Fund/);
  assert.match(universe.find(item => item.ticker === 'URA').excludedReason, /Fund/);
  assert.match(universe.find(item => item.ticker === 'VCX').excludedReason, /Fund/);
  const pays = universe.find(item => item.ticker === 'PAYS');
  assert.deepEqual(pays.watchlists, ['fintech', 'medical']);
  assert.equal(pays.excludedReason, null);
  assert.match(universe.find(item => item.ticker === 'JPM').excludedReason, /not comparable/);
  const template = '<script id="growth-cash-snapshot" type="application/json">{}</script>';
  const data = {schemaVersion:1, entries:[{ticker:'TEST',error:'</script><script>unexpected</script>'}]};
  const embedded = embedSnapshot(template, data);
  assert.equal((embedded.match(/<\/script>/g) || []).length, 1);
  assert.deepEqual(readSnapshot(embedded), data);
});

test('chart medians include zero and negative points; non-finite / missing metrics are not plotted', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const source = html.split('// BEGIN GROWTH CASH VIEW')[1].split('// END GROWTH CASH VIEW')[0];
  const context = vm.createContext({});
  vm.runInContext(source, context);
  assert.equal(context.gcMedian([50,-10,20,0]), 10);
  assert.equal(context.gcMedian([50,-10,20]), 20);
  assert.equal(context.gcMedian([]), null);
  assert.equal(context.gcEligiblePoint({point:{growth:0,cashRatio:-20}}), true);
  assert.equal(context.gcEligiblePoint({point:{growth:null,cashRatio:20}}), false);
  assert.equal(context.gcEligiblePoint({point:{growth:20,cashRatio:Infinity}}), false);
  assert.equal(context.gcEligiblePoint({status:'unavailable'}), false);
  assert.equal(context.gcEscape('<script>&"'), '&lt;script&gt;&amp;&quot;');
  const withOutlier = [...Array(100).fill(10),10000];
  assert.ok(context.gcDomain(withOutlier,true)[1] < 10000);
  assert.ok(context.gcDomain(withOutlier,false)[1] > 10000);
});
