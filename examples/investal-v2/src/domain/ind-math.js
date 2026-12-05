// Pure indicator math shared by the server (src/indicators.js re-exports it) and the chart tab
// (web/chart.js). Browser-safe: no imports, no Node APIs. Candles are { time, open, high, low, close, volume }.
// Every function returns arrays aligned with the input, with null while there is not enough history.

export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    if (values[i] == null) continue;
    if (prev == null) { if (i >= n - 1) { prev = values.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n; out[i] = prev; } continue; }
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(values, n = 14) {
  const out = new Array(values.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= n) { gain += g; loss += l; if (i === n) { gain /= n; loss /= n; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); } continue; }
    gain = (gain * (n - 1) + g) / n; loss = (loss * (n - 1) + l) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** Average True Range (Wilder), seeded with the plain average of the first n true ranges. */
export function atr(c, n = 14) {
  const tr = c.map((x, i) => (i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close))));
  const out = new Array(c.length).fill(null);
  let prev = null;
  for (let i = 0; i < c.length; i++) {
    if (i < n - 1) continue;
    prev = prev == null ? tr.slice(0, n).reduce((a, b) => a + b, 0) / n : (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

/** simple average that tolerates nulls: null unless the whole window has values */
function smaN(values, n) {
  return values.map((_, i) => {
    if (i < n - 1) return null;
    const w = values.slice(i - n + 1, i + 1);
    return w.some((v) => v == null) ? null : w.reduce((a, b) => a + b, 0) / n;
  });
}
const hiLo = (c, i, n) => { let hi = -Infinity, lo = Infinity; for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, c[j].high); lo = Math.min(lo, c[j].low); } return { hi, lo }; };
const typical = (x) => (x.high + x.low + x.close) / 3;

/**
 * Ichimoku (9, 26, 52, 26). The arrays are NOT shifted: spanA[i] and spanB[i] are drawn `shift` bars
 * to the right (the cloud ahead of price) and chikou[i] (the close) `shift` bars to the left.
 */
export function ichimoku(c, { tenkan = 9, kijun = 26, senkouB = 52, shift = 26 } = {}) {
  const mid = (n) => c.map((_, i) => { if (i < n - 1) return null; const { hi, lo } = hiLo(c, i, n); return (hi + lo) / 2; });
  const t = mid(tenkan), k = mid(kijun);
  return { tenkan: t, kijun: k, spanA: t.map((v, i) => (v != null && k[i] != null ? (v + k[i]) / 2 : null)), spanB: mid(senkouB), chikou: c.map((x) => x.close), shift };
}

/** Supertrend (ATR 10, ×3): line = the active band, dir 1 = alcista (band below), -1 = bajista (band above). */
export function supertrend(c, n = 10, mult = 3) {
  const a = atr(c, n);
  const line = new Array(c.length).fill(null), dir = new Array(c.length).fill(null);
  let up = null, dn = null, d = 1;
  for (let i = 0; i < c.length; i++) {
    if (a[i] == null) continue;
    const hl2 = (c[i].high + c[i].low) / 2;
    const bUp = hl2 - mult * a[i], bDn = hl2 + mult * a[i];
    if (up == null) { up = bUp; dn = bDn; } else {
      const pc = c[i - 1].close, pUp = up, pDn = dn;
      up = pc > pUp ? Math.max(bUp, pUp) : bUp;
      dn = pc < pDn ? Math.min(bDn, pDn) : bDn;
      // the trend flips when the close crosses the previous opposite band
      if (d === -1 && c[i].close > pDn) d = 1;
      else if (d === 1 && c[i].close < pUp) d = -1;
    }
    line[i] = d === 1 ? up : dn; dir[i] = d;
  }
  return { line, dir };
}

/** Parabolic SAR (0.02, 0.02, 0.2): sar = the dot, dir 1 = dot below price (alcista), -1 = above. */
export function psar(c, step = 0.02, max = 0.2) {
  const sar = new Array(c.length).fill(null), dir = new Array(c.length).fill(null);
  if (c.length < 2) return { sar, dir };
  let upTrend = c[1].close >= c[0].close;
  let s = upTrend ? Math.min(c[0].low, c[1].low) : Math.max(c[0].high, c[1].high);
  let ep = upTrend ? Math.max(c[0].high, c[1].high) : Math.min(c[0].low, c[1].low);
  let af = step;
  sar[1] = s; dir[1] = upTrend ? 1 : -1;
  for (let i = 2; i < c.length; i++) {
    s += af * (ep - s);
    if (upTrend) {
      s = Math.min(s, c[i - 1].low, c[i - 2].low); // never inside the last two bars
      if (c[i].low < s) { upTrend = false; s = ep; ep = c[i].low; af = step; }
      else if (c[i].high > ep) { ep = c[i].high; af = Math.min(af + step, max); }
    } else {
      s = Math.max(s, c[i - 1].high, c[i - 2].high);
      if (c[i].high > s) { upTrend = true; s = ep; ep = c[i].high; af = step; }
      else if (c[i].low < ep) { ep = c[i].low; af = Math.min(af + step, max); }
    }
    sar[i] = s; dir[i] = upTrend ? 1 : -1;
  }
  return { sar, dir };
}

/** ADX with +DI / -DI (Wilder, 14). +DI and -DI start at bar n, ADX at bar 2n-1. */
export function adx(c, n = 14) {
  const len = c.length;
  const out = { adx: new Array(len).fill(null), plusDI: new Array(len).fill(null), minusDI: new Array(len).fill(null) };
  let tr = 0, pdm = 0, mdm = 0, dxSum = 0, a = null;
  for (let i = 1; i < len; i++) {
    const x = c[i], p = c[i - 1];
    const t = Math.max(x.high - x.low, Math.abs(x.high - p.close), Math.abs(x.low - p.close));
    const upMove = x.high - p.high, downMove = p.low - x.low;
    const pd = upMove > downMove && upMove > 0 ? upMove : 0, md = downMove > upMove && downMove > 0 ? downMove : 0;
    if (i <= n) { tr += t; pdm += pd; mdm += md; if (i < n) continue; }
    else { tr = tr - tr / n + t; pdm = pdm - pdm / n + pd; mdm = mdm - mdm / n + md; }
    const pDI = tr ? (100 * pdm) / tr : 0, mDI = tr ? (100 * mdm) / tr : 0;
    out.plusDI[i] = pDI; out.minusDI[i] = mDI;
    const dx = pDI + mDI ? (100 * Math.abs(pDI - mDI)) / (pDI + mDI) : 0;
    if (i < 2 * n - 1) { dxSum += dx; continue; }
    a = a == null ? (dxSum + dx) / n : (a * (n - 1) + dx) / n;
    out.adx[i] = a;
  }
  return out;
}

/** On-Balance Volume: adds the volume on up closes, subtracts it on down closes. */
export function obv(c) {
  let v = 0;
  return c.map((x, i) => { if (i > 0) v += x.close > c[i - 1].close ? x.volume || 0 : x.close < c[i - 1].close ? -(x.volume || 0) : 0; return v; });
}

/** Commodity Channel Index (20): (typical price − its average) ÷ (0.015 × mean deviation). */
export function cci(c, n = 20) {
  const tp = c.map(typical), m = sma(tp, n);
  return tp.map((v, i) => {
    if (m[i] == null) return null;
    let md = 0; for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]);
    md /= n;
    return md === 0 ? 0 : (v - m[i]) / (0.015 * md);
  });
}

/** Williams %R (14): 0 = close at the high of the window, -100 = at the low. */
export function williamsR(c, n = 14) {
  return c.map((x, i) => { if (i < n - 1) return null; const { hi, lo } = hiLo(c, i, n); return hi === lo ? -50 : ((hi - x.close) / (hi - lo)) * -100; });
}

/** Money Flow Index (14): an RSI that weighs each move by its volume. */
export function mfi(c, n = 14) {
  const tp = c.map(typical);
  return c.map((_, i) => {
    if (i < n) return null;
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) { const f = tp[j] * (c[j].volume || 0); if (tp[j] > tp[j - 1]) pos += f; else if (tp[j] < tp[j - 1]) neg += f; }
    if (neg === 0) return pos === 0 ? 50 : 100;
    return 100 - 100 / (1 + pos / neg);
  });
}

/** Stochastic RSI (RSI 14, stochastic 14, %K 3, %D 3) on 0..100. */
export function stochRsi(values, { rsiN = 14, n = 14, k = 3, d = 3 } = {}) {
  const r = rsi(values, rsiN);
  const raw = r.map((v, i) => {
    if (v == null || i < n - 1) return null;
    const w = r.slice(i - n + 1, i + 1);
    if (w.some((x) => x == null)) return null;
    const hi = Math.max(...w), lo = Math.min(...w);
    return hi === lo ? 50 : ((v - lo) / (hi - lo)) * 100;
  });
  const kk = smaN(raw, k);
  return { k: kk, d: smaN(kk, d) };
}

/** Keltner channels: EMA 20 ± 2 × ATR 10 (TradingView's default). */
export function keltner(c, n = 20, mult = 2, atrN = 10) {
  const mid = ema(c.map((x) => x.close), n), a = atr(c, atrN);
  return { mid, upper: mid.map((m, i) => (m != null && a[i] != null ? m + mult * a[i] : null)), lower: mid.map((m, i) => (m != null && a[i] != null ? m - mult * a[i] : null)) };
}

// period keys for pivots (UTC): day, week (starts Monday), month, year
const PERIOD = {
  day: (t) => Math.floor(t / 86400),
  week: (t) => Math.floor((Math.floor(t / 86400) + 3) / 7),
  month: (t) => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); },
  year: (t) => new Date(t * 1000).getUTCFullYear(),
};
/** the period pivots use for an interval: intraday → day, 1d → week, 1wk → month, 1mo → year */
export const pivotPeriod = (interval) => ({ '1d': 'week', '1wk': 'month', '1mo': 'year' }[interval] || 'day');

/**
 * Classic floor pivots for the period of the last candle, from the high, low and close of the
 * previous period: { P, R1, R2, R3, S1, S2, S3 } or null when there is no complete previous period.
 */
export function pivots(c, period = 'day') {
  const key = PERIOD[period] || PERIOD.day;
  if (!c.length) return null;
  const now = key(c.at(-1).time);
  let i = c.length - 1;
  while (i >= 0 && key(c[i].time) === now) i--;
  if (i < 0) return null;
  const prev = key(c[i].time);
  let H = -Infinity, L = Infinity; const C = c[i].close;
  for (; i >= 0 && key(c[i].time) === prev; i--) { H = Math.max(H, c[i].high); L = Math.min(L, c[i].low); }
  const P = (H + L + C) / 3;
  return { P, R1: 2 * P - L, S1: 2 * P - H, R2: P + (H - L), S2: P - (H - L), R3: H + 2 * (P - L), S3: L - 2 * (H - P) };
}

/** Heikin Ashi candles on the same times: smoothed bodies that make trends easier to see. */
export function heikinAshi(c) {
  const out = [];
  for (let i = 0; i < c.length; i++) {
    const x = c[i];
    const close = (x.open + x.high + x.low + x.close) / 4;
    const open = i === 0 ? (x.open + x.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    out.push({ ...x, open, close, high: Math.max(x.high, open, close), low: Math.min(x.low, open, close) });
  }
  return out;
}

/**
 * Groups candles into longer ones (4h from 1h: seconds = 14400). A group starts at the first candle
 * of each UTC day and every `seconds` after it, so stock sessions split like TradingView
 * (9:30–13:30, 13:30–16:00 New York) and 24h markets at 0, 4, 8… UTC.
 */
export function aggregate(c, seconds = 14400) {
  const out = [];
  let g = null, start = 0, day = null;
  for (const x of c) {
    const d = Math.floor(x.time / 86400);
    if (!g || d !== day || x.time - start >= seconds) {
      if (d !== day) { day = d; start = x.time; } else start += Math.floor((x.time - start) / seconds) * seconds;
      g = { time: x.time, open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume || 0 };
      out.push(g);
      continue;
    }
    g.high = Math.max(g.high, x.high); g.low = Math.min(g.low, x.low); g.close = x.close; g.volume += x.volume || 0;
  }
  return out;
}
