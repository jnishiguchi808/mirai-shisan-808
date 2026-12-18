import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readUniverse } from './growth-cash.mjs';

export function parseFundNAV(html, ticker) {
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\btype="application\/json"/.test(match[1]) || !match[1].includes('/finance/quoteSummary/')) continue;
    const response = JSON.parse(match[2]);
    if (response.status !== 200 || typeof response.body !== 'string') continue;
    const payload = JSON.parse(response.body);
    const quote = payload.quoteSummary?.result?.find(item => item.price?.symbol === ticker.replaceAll('.', '-'));
    if (!quote) continue;
    const nav = quote.summaryDetail?.navPrice?.raw;
    if (quote.price.quoteType !== 'ETF') throw new Error('Source does not identify this symbol as an ETF');
    if (quote.price.currency !== 'USD' || quote.summaryDetail.currency !== 'USD') {
      throw new Error('NAV and share price must both be denominated in USD');
    }
    if (!Number.isFinite(nav) || nav <= 0) throw new Error('Positive reported NAV per share unavailable');
    return { nav, currency: 'USD' };
  }
  throw new Error('Matching fund NAV payload unavailable');
}

export function readFundNAVSnapshot(html) {
  const match = html.match(/<script id="fund-nav-snapshot" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) throw new Error('Fund NAV snapshot element missing');
  const snapshot = JSON.parse(match[1]);
  if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.entries)) throw new Error('Invalid fund NAV snapshot');
  return snapshot;
}

export function embedFundNAVSnapshot(html, snapshot) {
  readFundNAVSnapshot(html);
  const json = JSON.stringify(snapshot).replaceAll('<', '\\u003c');
  return html.replace(/(<script id="fund-nav-snapshot" type="application\/json">)[\s\S]*?(<\/script>)/,
    (_, start, end) => `${start}\n${json}\n${end}`);
}

export function failedFundNAV(ticker, previous, error) {
  return previous?.nav > 0
    ? { ...previous, status: 'retained', error }
    : { ticker, status: 'unavailable', error };
}

async function refresh() {
  const file = fileURLToPath(new URL('../index.html', import.meta.url));
  const html = await readFile(file, 'utf8');
  const tickers = readUniverse(html).filter(item => item.excludedReason?.startsWith('Fund:')).map(item => item.ticker);
  const previous = new Map(readFundNAVSnapshot(html).entries.map(item => [item.ticker, item]));
  const entries = [];
  let next = 0;
  let success = 0;
  async function worker() {
    while (next < tickers.length) {
      const ticker = tickers[next++];
      const source = `https://finance.yahoo.com/quote/${ticker.replaceAll('.', '-')}/`;
      try {
        const response = await fetch(source, {
          signal: AbortSignal.timeout(25000),
          headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/html' },
          redirect: 'error'
        });
        if (!response.ok) throw new Error(`NAV source HTTP ${response.status}`);
        const point = parseFundNAV(await response.text(), ticker);
        entries.push({ ticker, ...point, status: 'ok', source, retrievedAt: new Date().toISOString() });
        success++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        entries.push({ ...failedFundNAV(ticker, previous.get(ticker), message), source });
        console.warn(`${ticker}: ${message}`);
      }
      if (entries.length % 50 === 0) console.log(`Checked ${entries.length}/${tickers.length} funds`);
      await new Promise(resolve => setTimeout(resolve, 750));
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  if (!success) throw new Error('No fund NAV refreshed; existing snapshot left unchanged');
  entries.sort((a, b) => a.ticker.localeCompare(b.ticker));
  const snapshot = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), success, failures: entries.length - success,
    source: 'Yahoo Finance reported NAV per share; NAV valuation date not supplied by source',
    entries
  };
  await writeFile(file, embedFundNAVSnapshot(await readFile(file, 'utf8'), snapshot), 'utf8');
  console.log(`Saved ${success} fund NAVs; ${snapshot.failures} unavailable / retained.`);
  if (snapshot.failures && process.env.GITHUB_ACTIONS) {
    console.log(`::warning::${snapshot.failures} fund NAVs could not be refreshed; reasons are shown in P/B tooltips.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await refresh();
