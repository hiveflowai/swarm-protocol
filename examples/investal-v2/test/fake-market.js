// Deterministic market data in Yahoo's shapes, so the ported v1 domain runs offline in tests.
export const PRICES = { AAPL: 200, SPY: 500, 'GC=F': 2400, MSFT: 400 };
function series(symbol, n = 400) {
  const base = PRICES[symbol] ?? 100;
  const t0 = 1_700_000_000;
  const ts = []; const o = []; const h = []; const l = []; const c = []; const v = [];
  for (let i = 0; i < n; i++) {
    const p = base * (1 + 0.15 * Math.sin(i / 17) + 0.0005 * i);
    ts.push(t0 + i * 86400); o.push(p * 0.998); c.push(p); h.push(p * 1.01); l.push(p * 0.99); v.push(1e6 + i);
  }
  c[n - 1] = base; // last close = the price tests expect
  return { ts, o, h, l, c, v };
}
export async function fakeFetch(url) {
  const u = new URL(String(url));
  const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
  const m = /\/v8\/finance\/chart\/([^?]+)/.exec(u.pathname);
  if (m) {
    const symbol = decodeURIComponent(m[1]).toUpperCase();
    if (symbol === 'NOPE') return json({ chart: { result: null, error: { description: 'No data found' } } });
    const n = u.searchParams.get('range') === '5d' ? 5 : 400;
    const s = series(symbol, n);
    return json({ chart: { result: [{ meta: { symbol, currency: 'USD', regularMarketPrice: PRICES[symbol] ?? 100, instrumentType: symbol.endsWith('=F') ? 'FUTURE' : 'EQUITY', shortName: `${symbol} Inc`, exchangeName: 'NMS' }, timestamp: s.ts, indicators: { quote: [{ open: s.o, high: s.h, low: s.l, close: s.c, volume: s.v }] } }] } });
  }
  if (u.pathname.includes('/v1/finance/search')) return json({ quotes: [{ symbol: 'AAPL', shortname: 'Apple Inc.', quoteType: 'EQUITY', exchange: 'NMS' }] });
  if (u.hostname.includes('polymarket')) return json([]);
  if (u.hostname.includes('binance')) return json([]);
  return new Response('<?xml version="1.0"?><rss><channel><item><title>Apple sube tras resultados</title><link>https://example.com/a</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>', { status: 200, headers: { 'content-type': 'application/rss+xml' } });
}
