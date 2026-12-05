// Options: OCC symbols, Black-Scholes prices and greeks, and a synthetic chain built from the
// underlying's historical volatility. Real chains come from a broker connector when one is set.
import { candles } from './market.js';

export const RATE = 0.04;
const SQ2PI = Math.sqrt(2 * Math.PI);
const pdf = (x) => Math.exp(-x * x / 2) / SQ2PI;
function cdf(x) { // Abramowitz-Stegun 26.2.17
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function blackScholes({ spot, strike, years, vol, rate = RATE, type = 'call' }) {
  if (years <= 0) { const intrinsic = type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot); return { price: intrinsic, delta: intrinsic > 0 ? (type === 'call' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0 }; }
  const sq = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + vol * vol / 2) * years) / (vol * sq);
  const d2 = d1 - vol * sq;
  const disc = Math.exp(-rate * years);
  const price = type === 'call' ? spot * cdf(d1) - strike * disc * cdf(d2) : strike * disc * cdf(-d2) - spot * cdf(-d1);
  const delta = type === 'call' ? cdf(d1) : cdf(d1) - 1;
  const gamma = pdf(d1) / (spot * vol * sq);
  const vega = spot * pdf(d1) * sq / 100; // per 1 vol point
  const theta = (-(spot * pdf(d1) * vol) / (2 * sq) - (type === 'call' ? 1 : -1) * rate * strike * disc * cdf(type === 'call' ? d2 : -d2)) / 365; // per day
  return { price, delta, gamma, theta, vega };
}

/** OCC: ROOT + YYMMDD + C/P + strike*1000 (8 digits). */
export function parseOcc(sym) {
  const m = /^([A-Z.^=-]+?)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(String(sym).toUpperCase());
  if (!m) return null;
  return { underlying: m[1], expiry: `20${m[2]}-${m[3]}-${m[4]}`, type: m[5] === 'C' ? 'call' : 'put', strike: Number(m[6]) / 1000 };
}
export function occ(underlying, expiry, type, strike) {
  const [y, mo, d] = expiry.split('-');
  return `${underlying.toUpperCase()}${y.slice(2)}${mo}${d}${type === 'call' ? 'C' : 'P'}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}

/** Annualized volatility from daily log returns (last 30 sessions). */
export async function histVol(symbol) {
  const c = (await candles(symbol, '1d', '6mo')).candles;
  const r = [];
  for (let i = Math.max(1, c.length - 30); i < c.length; i++) r.push(Math.log(c[i].close / c[i - 1].close));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
  const crypto = /-USD$/.test(symbol);
  return { vol: Math.max(0.05, sd * Math.sqrt(crypto ? 365 : 252)), spot: c.at(-1).close };
}

const thirdFriday = (y, m) => { const d = new Date(Date.UTC(y, m, 1)); const first = (5 - d.getUTCDay() + 7) % 7 + 1; return new Date(Date.UTC(y, m, first + 14)); };
export function expiries(n = 4, from = new Date()) {
  const out = [];
  for (let k = 0; out.length < n; k++) {
    const d = thirdFriday(from.getUTCFullYear(), from.getUTCMonth() + k);
    if (d - from > 3 * 864e5) out.push(d.toISOString().slice(0, 10)); // skip expiries less than 3 days away
  }
  return out;
}
export const yearsTo = (expiry, at = Date.now()) => Math.max(0, (Date.parse(`${expiry}T20:00:00Z`) - at) / (365 * 864e5));

// ---- the real chain, from Yahoo (needs its session cookie and "crumb"); theoretical when it fails ----
let yahoo = null; // { cookie, crumb, at }
let fetchImpl = (...a) => fetch(...a);
export const setOptionsFetch = (f) => { fetchImpl = f; yahoo = null; realCache.clear(); };
async function yahooSession() {
  if (yahoo && Date.now() - yahoo.at < 3600e3) return yahoo;
  const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh) Investal/0.1' };
  const r = await fetchImpl('https://fc.yahoo.com', { headers: UA, redirect: 'manual', signal: AbortSignal.timeout(8000) });
  const cookie = (r.headers.getSetCookie?.() || [r.headers.get('set-cookie')].filter(Boolean)).map((c) => c.split(';')[0]).join('; ');
  const c = await fetchImpl('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { ...UA, cookie }, signal: AbortSignal.timeout(8000) });
  const crumb = (await c.text()).trim();
  if (!cookie || !crumb || crumb.length > 40 || /</.test(crumb)) throw new Error('Yahoo no dio sesión para opciones');
  yahoo = { cookie, crumb, at: Date.now() };
  return yahoo;
}
const realCache = new Map(); // `${underlying}:${unixDate|''}` -> { at, value }
async function yahooChain(underlying, unixDate) {
  const key = `${underlying}:${unixDate || ''}`;
  const hit = realCache.get(key);
  if (hit && Date.now() - hit.at < 60e3) return hit.value;
  const ses = await yahooSession();
  const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(underlying)}?crumb=${encodeURIComponent(ses.crumb)}${unixDate ? `&date=${unixDate}` : ''}`;
  const r = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) Investal/0.1', cookie: ses.cookie }, signal: AbortSignal.timeout(10000) });
  if (r.status === 401 || r.status === 403) { yahoo = null; throw new Error('sesión de Yahoo vencida'); }
  const j = await r.json();
  const res = j?.optionChain?.result?.[0];
  if (!res?.options?.length) throw new Error('Yahoo no tiene cadena para este símbolo');
  realCache.set(key, { at: Date.now(), value: res });
  return res;
}
const isoOf = (unix) => new Date(unix * 1000).toISOString().slice(0, 10);
const mid = (c) => (c.bid > 0 && c.ask > 0 ? (c.bid + c.ask) / 2 : c.lastPrice || 0);

export async function price(sym) {
  const o = parseOcc(sym);
  if (!o) throw Object.assign(new Error('símbolo de opción no válido (formato OCC, p. ej. AAPL261218C00200000)'), { status: 400 });
  const { vol, spot } = await histVol(o.underlying);
  const years = yearsTo(o.expiry);
  try { // the market's price (middle of bid and ask) when the contract trades
    const res = await yahooChain(o.underlying, Date.parse(`${o.expiry}T00:00:00Z`) / 1000);
    const list = res.options[0][o.type === 'call' ? 'calls' : 'puts'] || [];
    const c = list.find((x) => x.contractSymbol === String(sym).toUpperCase()) || list.find((x) => Math.abs(x.strike - o.strike) < 1e-6);
    if (c && mid(c) > 0) {
      const iv = c.impliedVolatility > 0.01 ? c.impliedVolatility : vol;
      return { ...o, spot: res.quote?.regularMarketPrice ?? spot, vol: iv, ...blackScholes({ spot: res.quote?.regularMarketPrice ?? spot, strike: o.strike, years, vol: iv, type: o.type }), price: mid(c), bid: c.bid, ask: c.ask, last: c.lastPrice, source: 'mercado' };
    }
  } catch { /* fall back to the theoretical price */ }
  return { ...o, spot, vol, ...blackScholes({ spot, strike: o.strike, years, vol, type: o.type }), source: 'teórico' };
}

export async function chain(underlying, { expiry } = {}) {
  underlying = underlying.toUpperCase();
  const { vol, spot } = await histVol(underlying);
  // real chain first
  try {
    const first = await yahooChain(underlying);
    const exps = (first.expirationDates || []).map(isoOf);
    const exp = exps.includes(expiry) ? expiry : exps[0];
    const res = exp === isoOf(first.expirationDates[0]) ? first : await yahooChain(underlying, Date.parse(`${exp}T00:00:00Z`) / 1000);
    const S = res.quote?.regularMarketPrice ?? spot;
    const years = yearsTo(exp);
    const by = new Map();
    for (const side of ['calls', 'puts']) for (const c of res.options[0][side] || []) {
      const row = by.get(c.strike) || { strike: c.strike };
      const iv = c.impliedVolatility > 0.01 ? c.impliedVolatility : vol;
      const g = blackScholes({ spot: S, strike: c.strike, years, vol: iv, type: side === 'calls' ? 'call' : 'put' });
      row[side === 'calls' ? 'call' : 'put'] = { symbol: c.contractSymbol, price: +mid(c).toFixed(2), bid: c.bid ?? null, ask: c.ask ?? null, last: c.lastPrice ?? null, iv: +iv.toFixed(4), volume: c.volume ?? 0, openInterest: c.openInterest ?? 0, itm: !!c.inTheMoney, ...round({ ...g, price: mid(c) }) };
      by.set(c.strike, row);
    }
    // the 25 strikes around the price, with both sides
    const all = [...by.values()].filter((r) => r.call && r.put).sort((a, b) => a.strike - b.strike);
    const at = all.findIndex((r) => r.strike >= S);
    const rows = all.slice(Math.max(0, at - 12), Math.max(0, at - 12) + 25);
    if (rows.length) return { underlying, spot: S, vol: +vol.toFixed(4), expiry: exp, expiries: exps.slice(0, 24), rows, source: 'mercado', note: 'Cadena real (Yahoo Finance, puede venir con retraso): precio = punto medio entre bid y ask; griegas con la volatilidad implícita de cada contrato.' };
  } catch { /* theoretical below */ }
  const exps = expiries(4);
  const exp = exps.includes(expiry) ? expiry : exps[0];
  const step = spot > 500 ? 10 : spot > 100 ? 5 : spot > 20 ? 1 : 0.5;
  const atm = Math.round(spot / step) * step;
  const strikes = Array.from({ length: 15 }, (_, k) => +(atm + (k - 7) * step).toFixed(2)).filter((k) => k > 0);
  const years = yearsTo(exp);
  const rows = strikes.map((strike) => {
    const c = blackScholes({ spot, strike, years, vol, type: 'call' });
    const p = blackScholes({ spot, strike, years, vol, type: 'put' });
    return { strike, call: { symbol: occ(underlying, exp, 'call', strike), ...round(c) }, put: { symbol: occ(underlying, exp, 'put', strike), ...round(p) } };
  });
  return { underlying, spot, vol: +vol.toFixed(4), expiry: exp, expiries: exps, rows, source: 'teórico', note: 'Precios teóricos (Black-Scholes con volatilidad histórica de 30 días): no encontré la cadena real de este símbolo.' };
}
const round = (g) => ({ price: +g.price.toFixed(2), delta: +g.delta.toFixed(3), gamma: +g.gamma.toFixed(4), theta: +g.theta.toFixed(3), vega: +g.vega.toFixed(3) });
