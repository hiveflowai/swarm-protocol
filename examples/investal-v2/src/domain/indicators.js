// Technical indicators on arrays of candles ({ time, open, high, low, close, volume }).
// Each returns an array aligned with the input (null where there is not enough history yet).
// The pure math (sma, ema, rsi, atr and the TradingView-style ones: Ichimoku, Supertrend, Parabolic SAR,
// ADX/DMI, OBV, CCI, Williams %R, MFI, Stochastic RSI, Keltner, pivots, Heikin Ashi, 4h aggregation)
// lives in web/ind-math.js so the chart tab uses the very same formulas in the browser.
import { sma, ema, rsi, atr } from './ind-math.js';
export * from './ind-math.js';
const closes = (c) => c.map((x) => x.close);

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const f = ema(values, fast), s = ema(values, slow);
  const line = values.map((_, i) => (f[i] != null && s[i] != null ? f[i] - s[i] : null));
  const firstIdx = line.findIndex((v) => v != null);
  const sig = new Array(values.length).fill(null);
  if (firstIdx >= 0) ema(line.slice(firstIdx), signal).forEach((v, i) => { sig[firstIdx + i] = v; });
  return { line, signal: sig, hist: line.map((v, i) => (v != null && sig[i] != null ? v - sig[i] : null)) };
}

export function bollinger(values, n = 20, k = 2) {
  const mid = sma(values, n);
  const upper = [], lower = [];
  for (let i = 0; i < values.length; i++) {
    if (mid[i] == null) { upper.push(null); lower.push(null); continue; }
    const w = values.slice(i - n + 1, i + 1);
    const sd = Math.sqrt(w.reduce((a, v) => a + (v - mid[i]) ** 2, 0) / n);
    upper.push(mid[i] + k * sd); lower.push(mid[i] - k * sd);
  }
  return { mid, upper, lower };
}

export function stochastic(c, n = 14, d = 3) {
  const k = c.map((_, i) => {
    if (i < n - 1) return null;
    const w = c.slice(i - n + 1, i + 1);
    const hi = Math.max(...w.map((x) => x.high)), lo = Math.min(...w.map((x) => x.low));
    return hi === lo ? 50 : ((c[i].close - lo) / (hi - lo)) * 100;
  });
  const first = k.findIndex((v) => v != null);
  const dl = new Array(c.length).fill(null);
  if (first >= 0) sma(k.slice(first), d).forEach((v, i) => { dl[first + i] = v; });
  return { k, d: dl };
}

/** VWAP that restarts each calendar day (UTC) for intraday data; cumulative otherwise. */
export function vwap(c) {
  let pv = 0, vol = 0, day = null;
  return c.map((x) => {
    const dday = Math.floor(x.time / 86400);
    if (day !== null && dday !== day) { pv = 0; vol = 0; }
    day = dday;
    const tp = (x.high + x.low + x.close) / 3;
    pv += tp * (x.volume || 0); vol += x.volume || 0;
    return vol ? pv / vol : tp;
  });
}

export function donchian(c, n = 20) {
  return {
    upper: c.map((_, i) => (i < n ? null : Math.max(...c.slice(i - n, i).map((x) => x.high)))),
    lower: c.map((_, i) => (i < n ? null : Math.min(...c.slice(i - n, i).map((x) => x.low)))),
  };
}

/** Pivot highs/lows clustered into support and resistance levels near the current price. */
export function levels(c, { window = 5, max = 4 } = {}) {
  const piv = [];
  for (let i = window; i < c.length - window; i++) {
    const w = c.slice(i - window, i + window + 1);
    if (c[i].high === Math.max(...w.map((x) => x.high))) piv.push({ price: c[i].high, time: c[i].time, type: 'high' });
    if (c[i].low === Math.min(...w.map((x) => x.low))) piv.push({ price: c[i].low, time: c[i].time, type: 'low' });
  }
  const last = c.at(-1)?.close || 0;
  const tol = (atr(c).at(-1) || last * 0.01) * 0.6;
  const clusters = [];
  for (const p of piv.sort((a, b) => a.price - b.price)) {
    const cl = clusters.find((x) => Math.abs(x.price - p.price) <= tol);
    if (cl) { cl.touches++; cl.price = (cl.price * (cl.touches - 1) + p.price) / cl.touches; cl.last = Math.max(cl.last, p.time); }
    else clusters.push({ price: p.price, touches: 1, last: p.time });
  }
  const strong = clusters.filter((x) => x.touches >= 2).sort((a, b) => b.touches - a.touches);
  return {
    supports: strong.filter((x) => x.price < last).sort((a, b) => b.price - a.price).slice(0, max),
    resistances: strong.filter((x) => x.price >= last).sort((a, b) => a.price - b.price).slice(0, max),
  };
}

/** Candlestick patterns on the last bars: [{ index, time, name, bias }] */
export function patterns(c) {
  const out = [];
  for (let i = 1; i < c.length; i++) {
    const x = c[i], p = c[i - 1];
    const body = Math.abs(x.close - x.open), range = x.high - x.low || 1e-9;
    const upper = x.high - Math.max(x.open, x.close), lower = Math.min(x.open, x.close) - x.low;
    if (body / range < 0.1) out.push({ index: i, time: x.time, name: 'doji', bias: 'neutral' });
    else if (lower > body * 2 && upper < body * 0.6 && x.close < p.close) out.push({ index: i, time: x.time, name: 'martillo', bias: 'alcista' });
    else if (upper > body * 2 && lower < body * 0.6 && x.close > p.close) out.push({ index: i, time: x.time, name: 'estrella fugaz', bias: 'bajista' });
    if (p.close < p.open && x.close > x.open && x.close >= p.open && x.open <= p.close && body > Math.abs(p.close - p.open)) out.push({ index: i, time: x.time, name: 'envolvente alcista', bias: 'alcista' });
    if (p.close > p.open && x.close < x.open && x.open >= p.close && x.close <= p.open && body > Math.abs(p.close - p.open)) out.push({ index: i, time: x.time, name: 'envolvente bajista', bias: 'bajista' });
  }
  return out;
}

/** All the series the chart draws, in one object. */
export function compute(c) {
  const v = closes(c);
  return {
    sma20: sma(v, 20), sma50: sma(v, 50), sma200: sma(v, 200), ema9: ema(v, 9), ema21: ema(v, 21),
    rsi14: rsi(v, 14), macd: macd(v), bb: bollinger(v), atr14: atr(c), stoch: stochastic(c), vwap: vwap(c), donchian: donchian(c),
  };
}
