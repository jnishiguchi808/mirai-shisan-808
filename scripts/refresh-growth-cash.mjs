import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readUniverse, parseFinancials, calculatePoint, refreshFailure, readSnapshot, embedSnapshot } from './growth-cash.mjs';

const file = fileURLToPath(new URL('../index.html', import.meta.url));
const html = await readFile(file, 'utf8');
const universe = readUniverse(html);
const previous = readSnapshot(html);
const oldEntries = new Map((previous?.entries || []).map(item => [item.ticker, item]));
const generatedAt = new Date().toISOString();
const entries = [];
let success = 0;
let failures = 0;

for (const item of universe) {
  if (item.excludedReason) {
    entries.push({ ...item, status: 'excluded' });
    continue;
  }
  const source = `https://stockanalysis.com/stocks/${item.ticker.toLowerCase()}/financials/?p=quarterly`;
  try {
    const response = await fetch(source, {
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'MiraiShisan808/1.0 (daily financial snapshot)' },
      redirect: 'error'
    });
    if (!response.ok) throw new Error(`Financial source HTTP ${response.status}`);
    const point = calculatePoint(parseFinancials(await response.text()));
    entries.push({ ...item, status: 'ok', source, retrievedAt: new Date().toISOString(), point });
    success++;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    entries.push({ ...refreshFailure(item, oldEntries.get(item.ticker), message), source });
    failures++;
    console.warn(`${item.ticker}: ${message}`);
  }
  if ((success + failures) % 50 === 0) console.log(`Checked ${success + failures} companies`);
  await new Promise(resolve => setTimeout(resolve, 750));
}

if (!success) throw new Error('No companies refreshed; existing snapshot left unchanged');
const snapshot = {
  schemaVersion: 1, generatedAt, success, failures,
  source: 'StockAnalysis quarterly financial statements',
  method: 'TTM revenue growth and TTM FCF / prior-year TTM revenue; eight consecutive reported quarters',
  entries
};
await writeFile(file, embedSnapshot(await readFile(file, 'utf8'), snapshot), 'utf8');
console.log(`Saved ${success} refreshed, ${failures} unavailable / retained, ${entries.length - success - failures} excluded.`);
if (failures && process.env.GITHUB_ACTIONS) {
  console.log(`::warning::${failures} companies could not be refreshed; individual reasons are shown in the chart coverage table.`);
}
