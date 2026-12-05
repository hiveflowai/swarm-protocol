import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const HOME_DIR = process.env.INVESTAL_HOME || path.join(os.homedir(), '.investal');
// Market data from free public sources, cached in memory.
//   Yahoo Finance chart API: stocks, ETFs, indices (^GSPC), futures/commodities (GC=F gold),
//   FX (EURUSD=X), crypto (BTC-USD). Binance: crypto fallback. Polymarket Gamma + CLOB: prediction
//   markets. `fetchImpl` can be swapped in tests.
import { currencyOf, currencyName, priceText } from './currency.js';
import { BONDS, bondPrice } from './instruments.js';
import { config } from './config.js';

const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh) Investal/0.1', accept: 'application/json' };
const cache = new Map();
let fetchImpl = (...a) => fetch(...a);
export const setFetch = (f) => { fetchImpl = f; cache.clear(); };

async function getJson(url, ttlMs, headers = UA) {
  const c = cache.get(url);
  if (c && Date.now() - c.at < ttlMs) return c.value;
  const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw Object.assign(new Error(`fuente de datos respondió ${r.status}`), { status: 502 });
  const value = await r.json();
  cache.set(url, { at: Date.now(), value });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return value;
}

export const INTERVALS = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '1d': '1d', '1wk': '1wk', '1mo': '1mo' };
const RANGE_FOR = { '1m': '5d', '5m': '1mo', '15m': '1mo', '30m': '1mo', '1h': '3mo', '1d': '2y', '1wk': '10y', '1mo': 'max' };

/** What kind of instrument a symbol is, from its shape (Yahoo's own type wins when we have it). */
export function kindOf(symbol, yahooType) {
  const s = String(symbol).toUpperCase();
  if (s.startsWith('PM:')) return 'polymarket';
  if (s.startsWith('BOND:')) return 'bond';
  if (/^[A-Z]+\d{6}[CP]\d{8}$/.test(s)) return 'option'; // OCC style: AAPL261218C00200000
  const t = String(yahooType || '').toUpperCase();
  if (t === 'MUTUALFUND') return 'fund'; // mutual funds trade once a day at their closing price (NAV)
  if (t === 'ETF') return 'etf';
  if (t === 'CRYPTOCURRENCY' || /-(USDT?|USDC|MXN)$/.test(s)) return 'crypto';
  if (t === 'CURRENCY' || s.endsWith('=X')) return 'fx';
  if (t === 'FUTURE' || s.endsWith('=F')) return 'commodity';
  if (t === 'INDEX' || s.startsWith('^')) return 'index';
  return 'stock';
}

/** OHLCV candles: [{ time (s), open, high, low, close, volume }] plus meta. */
export async function candles(symbol, interval = '1d', range) {
  symbol = String(symbol).trim();
  if (/^pm:/i.test(symbol)) return polymarketCandles(symbol.slice(3).split(':')[0].toLowerCase(), interval);
  symbol = symbol.toUpperCase();
  if (symbol.startsWith('BOND:')) return bondCandles(symbol, interval, range);
  if (/-MXN$/.test(symbol)) return pesoCryptoCandles(symbol, interval, range);
  const iv = INTERVALS[interval] || '1d';
  const rg = range || RANGE_FOR[interval] || '1y';
  try {
    const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${rg}&interval=${iv}&includePrePost=false`, iv.endsWith('m') ? 30e3 : 5 * 60e3);
    const res = j?.chart?.result?.[0];
    if (!res) throw new Error(j?.chart?.error?.description || 'símbolo no encontrado');
    const q = res.indicators?.quote?.[0] || {};
    const out = [];
    (res.timestamp || []).forEach((t, i) => {
      if (q.open?.[i] == null || q.close?.[i] == null) return;
      const o = q.open[i], c = q.close[i];
      out.push({ time: t, open: o, high: Math.max(q.high[i] ?? c, o, c), low: Math.min(q.low[i] ?? c, o, c), close: c, volume: q.volume?.[i] || 0 }); // Yahoo sometimes sends an open outside the high/low
    });
    const m = res.meta || {};
    return { symbol, kind: kindOf(symbol, m.instrumentType), currency: currencyOf(symbol, m.currency), exchange: m.fullExchangeName || m.exchangeName, timezone: m.exchangeTimezoneName, name: m.longName || m.shortName || symbol, interval, candles: out };
  } catch (e) {
    if (kindOf(symbol) === 'crypto') return binanceCandles(symbol, interval);
    throw Object.assign(e, { status: e.status || 404 });
  }
}

async function binanceCandles(symbol, interval) {
  const pair = symbol.replace(/-USDT?$/, '') + 'USDT';
  const iv = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '1d': '1d', '1wk': '1w', '1mo': '1M' }[interval] || '1d';
  const rows = await getJson(`https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${iv}&limit=1000`, 30e3);
  return { symbol, kind: 'crypto', currency: 'USDT', exchange: 'Binance', name: pair, interval, candles: rows.map((r) => ({ time: Math.floor(r[0] / 1000), open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] })) };
}

/** Latest price and day change for one or more symbols, with the currency it is quoted in. */
export async function quote(symbols) {
  const list = (Array.isArray(symbols) ? symbols : String(symbols).split(',')).map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 40);
  const withCurrency = (q) => ({ ...q, currencyName: currencyName(q.currency), priceText: priceText(q.price, q) });
  return Promise.all(list.map(async (symbol) => {
    try {
      if (symbol.startsWith('PM:')) {
        const [, slug, side] = symbol.split(':');
        const m = await polymarketMarket(slug);
        const i = side === 'NO' ? 1 : 0;
        return withCurrency({ symbol, kind: 'polymarket', name: `${m.question} (${m.outcomes[i] || ''})`, price: m.prices[i], change: null, changePct: null, currency: 'USDC' });
      }
      if (symbol.startsWith('BOND:') || /-MXN$/.test(symbol)) {
        const c = await candles(symbol, '1d', '1mo');
        const last = c.candles.at(-1), prev = c.candles.at(-2);
        const price = symbol.endsWith('-MXN') ? (await bitsoLast(symbol)) ?? last?.close : last?.close;
        return withCurrency({ symbol, kind: c.kind, name: c.name, price, change: prev ? price - prev.close : null, changePct: prev ? ((price - prev.close) / prev.close) * 100 : null, currency: c.currency, time: last?.time, yield: c.yield ?? null });
      }
      const c = await candles(symbol, '1d', '5d');
      const last = c.candles.at(-1), prev = c.candles.at(-2);
      const j = cache.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d&includePrePost=false`)?.value;
      const meta = j?.chart?.result?.[0]?.meta || {};
      const price = meta.regularMarketPrice ?? last?.close;
      const ref = meta.chartPreviousClose && c.candles.length < 2 ? meta.chartPreviousClose : prev?.close;
      return withCurrency({ symbol, kind: c.kind, name: c.name, price, change: ref ? price - ref : null, changePct: ref ? ((price - ref) / ref) * 100 : null, currency: c.currency, time: meta.regularMarketTime || last?.time });
    } catch (e) { return { symbol, error: e.message }; }
  }));
}

// ---- bonds: priced from their yield (zero-coupon), so their P&L moves when rates move ----
async function bondCandles(symbol, interval, range) {
  const key = symbol.slice(5), b = BONDS[key];
  if (!b) throw Object.assign(new Error(`bono desconocido: usa ${Object.keys(BONDS).map((k) => `BOND:${k}`).join(', ')}`), { status: 404 });
  let ys;
  if (b.yield) ys = (await candles(b.yield, ['1d', '1wk', '1mo'].includes(interval) ? interval : '1d', range || '1y')).candles; // Yahoo: ^TNX = 4.25 means 4.25%
  else ys = await banxicoSeries(b.banxico);
  const px = (y) => +bondPrice(y, b.years, { simple: !!b.banxico }).toFixed(4);
  // a higher yield is a lower price: high and low swap
  const out = ys.map((x) => ({ time: x.time, open: px(x.open), high: px(x.low), low: px(x.high), close: px(x.close), volume: 0 }));
  return { symbol, kind: 'bond', currency: b.currency, exchange: b.yield ? 'Tesoro de EE.UU. (rendimiento de Yahoo)' : 'Banxico (subasta primaria)', name: `${b.name} · precio por 100 de valor nominal`, interval, candles: out, yield: ys.at(-1)?.close ?? null };
}
const banxicoToken = () => process.env.BANXICO_TOKEN || (() => { try { return fs.readFileSync(path.join(config.home || HOME_DIR, 'banxico.key'), 'utf8').trim() || null; } catch { return null; } })();
async function banxicoSeries(id) {
  const token = banxicoToken();
  if (!token) throw Object.assign(new Error('los CETES vienen de Banxico: crea un token gratis en banxico.org.mx/SieAPIRest y ponlo en BANXICO_TOKEN (o ~/.investal/banxico.key)'), { status: 501 });
  const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const j = await getJson(`https://www.banxico.org.mx/SieAPIRest/service/v1/series/${id}/datos/${from}/${to}?token=${encodeURIComponent(token)}`, 3600e3, { accept: 'application/json', 'user-agent': 'Investal/0.1' });
  const datos = j?.bmx?.series?.[0]?.datos || [];
  return datos.map((d) => { const [dd, mm, yy] = d.fecha.split('/'); const v = Number(String(d.dato).replace(/,/g, '')); return { time: Date.UTC(+yy, +mm - 1, +dd) / 1000, open: v, high: v, low: v, close: v }; }).filter((x) => Number.isFinite(x.close));
}

// ---- crypto in pesos: Bitso's real price; the history is the dollar one times the peso rate ----
async function bitsoLast(symbol) {
  try { const j = await getJson(`https://bitso.com/api/v3/ticker/?book=${symbol.replace('-', '_').toLowerCase()}`, 15e3); return Number(j?.payload?.last) || null; } catch { return null; }
}
async function pesoCryptoCandles(symbol, interval, range) {
  const usd = await candles(symbol.replace(/-MXN$/, '-USD'), interval, range);
  const fx = (await candles('USDMXN=X', '1d', '5d')).candles.at(-1)?.close;
  if (!fx) throw Object.assign(new Error('no tengo el tipo de cambio USD/MXN'), { status: 502 });
  const k = (v) => +(v * fx).toFixed(2);
  return { ...usd, symbol, currency: 'MXN', exchange: 'Bitso (precio actual) · historia en USD × tipo de cambio', name: `${usd.name} en pesos`, candles: usd.candles.map((x) => ({ ...x, open: k(x.open), high: k(x.high), low: k(x.low), close: k(x.close) })) };
}

export async function search(q) {
  const j = await getJson(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0`, 10 * 60e3);
  return (j.quotes || []).filter((x) => x.symbol).map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, kind: kindOf(x.symbol, x.quoteType), exchange: x.exchDisp, currency: currencyOf(x.symbol) }));
}

// ---- Polymarket ----
const GAMMA = 'https://gamma-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';
const pmShape = (m) => {
  const arr = (v) => { try { return Array.isArray(v) ? v : JSON.parse(v || '[]'); } catch { return []; } };
  return {
    id: m.id, slug: m.slug, symbol: `PM:${m.slug}`, question: m.question, outcomes: arr(m.outcomes), prices: arr(m.outcomePrices).map(Number),
    tokens: arr(m.clobTokenIds), volume24h: Number(m.volume24hr || 0), liquidity: Number(m.liquidity || 0), endDate: m.endDate, image: m.image,
    category: m.category || m.events?.[0]?.title || '', closed: !!m.closed, description: (m.description || '').slice(0, 1200),
  };
};
export async function polymarketList({ q = '', limit = 30 } = {}) {
  const rows = await getJson(`${GAMMA}/markets?limit=${Math.min(100, limit * (q ? 4 : 1))}&active=true&closed=false&order=volume24hr&ascending=false`, 60e3);
  const needle = String(q).toLowerCase();
  return rows.map(pmShape).filter((m) => !needle || m.question.toLowerCase().includes(needle) || m.slug.includes(needle)).slice(0, limit);
}
export async function polymarketMarket(slug) {
  const rows = await getJson(`${GAMMA}/markets?slug=${encodeURIComponent(String(slug).toLowerCase())}`, 30e3);
  if (!rows?.length) throw Object.assign(new Error('mercado de Polymarket no encontrado'), { status: 404 });
  return pmShape(rows[0]);
}
async function polymarketCandles(slug, interval) {
  const m = await polymarketMarket(slug);
  const span = { '1h': '1d', '1d': 'max', '1wk': 'max' }[interval] || '1w';
  const fidelity = interval === '1d' ? 1440 : 60;
  const h = await getJson(`${CLOB}/prices-history?market=${m.tokens[0]}&interval=${span}&fidelity=${fidelity}`, 60e3);
  const pts = (h.history || []).map((p) => ({ t: p.t, p: p.p }));
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[i - 1]?.p ?? pts[i].p;
    out.push({ time: pts[i].t, open: prev, high: Math.max(prev, pts[i].p), low: Math.min(prev, pts[i].p), close: pts[i].p, volume: 0 });
  }
  return { symbol: `PM:${slug}`, kind: 'polymarket', currency: 'USDC', exchange: 'Polymarket', name: `${m.question} (${m.outcomes[0] || 'Sí'})`, interval, candles: out, market: m };
}

// Lists for the Markets tab: a sensible default universe a pro would watch.
export const UNIVERSE = {
  indices: ['^GSPC', '^NDX', '^DJI', '^RUT', '^VIX', '^MXX'],
  etfs: ['SPY', 'QQQ', 'IWM', 'DIA', 'GLD', 'SLV', 'TLT', 'XLE', 'XLF', 'ARKK', 'EEM', 'NAFTRAC.MX'],
  acciones: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'JPM', 'WALMEX.MX', 'AMXB.MX'],
  materias: ['GC=F', 'SI=F', 'CL=F', 'NG=F', 'HG=F'],
  futuros: ['ES=F', 'NQ=F', 'YM=F', 'RTY=F', 'ZN=F', '6M=F', 'BTC=F'],
  bonos: ['BOND:US3M', 'BOND:US5Y', 'BOND:US10Y', 'BOND:US30Y'],
  fondos: ['VFIAX', 'FXAIX', 'VTSAX', 'VBTLX'],
  divisas: ['USDMXN=X', 'EURUSD=X', 'USDJPY=X', 'GBPUSD=X', 'DX-Y.NYB'],
  cripto: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'BTC-MXN', 'ETH-MXN'],
};
