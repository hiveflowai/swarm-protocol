// Reads a chart the way a trader would and explains it at the user's level.
// Output: trend, momentum, volatility, volume, levels, patterns, signals (with chart markers)
// and a plain-language explanation of each. Rules only: no model needed.
import * as I from './indicators.js';
import { currencyOf, currencyName, priceText } from './currency.js';

const pct = (a, b) => ((a - b) / b) * 100;
const f2 = (n) => (n == null ? '—' : Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(n < 2 ? 4 : 2));

export function analyze(data, { level = 'beginner' } = {}) {
  const c = data.candles;
  if (!c || c.length < 30) return { symbol: data.symbol, error: 'not enough history to analyze (30 candles or more are needed)' };
  const ind = I.compute(c);
  const i = c.length - 1;
  const last = c[i].close;
  const n = level === 'beginner';
  const cur = currencyOf(data.symbol, data.currency);
  const usd = /^USD[TC]?$/.test(cur);
  const px = (v) => priceText(v, { symbol: data.symbol, currency: cur, kind: data.kind }); // every price says its currency
  const points = []; // { area, title, text, score }
  const say = (area, title, text, score = 0, novice = '') => points.push({ area, title, text: n && novice ? `${text} ${novice}` : text, score });

  // ---- trend ----
  const s50 = ind.sma50[i], s200 = ind.sma200[i], s20 = ind.sma20[i];
  if (s200 != null) {
    if (last > s50 && s50 > s200) say('trend', 'Uptrend', `The price (${px(last)}) is above the 50-day average (${px(s50)}), which is itself above the 200-day (${px(s200)}).`, 25, 'A moving average is the average price of the last N periods; when the price runs above its averages, buyers are in control.');
    else if (last < s50 && s50 < s200) say('trend', 'Downtrend', `The price (${px(last)}) is below the 50-day average (${px(s50)}), which is itself below the 200-day (${px(s200)}).`, -25, 'When the price runs below its averages, sellers are in control; buying here is going against the current.');
    else say('trend', 'No clear trend', `The price (${px(last)}) is between its averages (50: ${px(s50)}, 200: ${px(s200)}).`, 0, 'The market is undecided; breakouts fail more often in this state.');
  } else if (s50 != null) {
    say('trend', last > s50 ? 'Above its 50-day average' : 'Below its 50-day average', `Price ${px(last)} against a 50-day average at ${px(s50)}.`, last > s50 ? 12 : -12);
  }
  // golden / death cross in the last 10 bars
  for (let k = Math.max(1, i - 10); k <= i; k++) {
    const a0 = ind.sma50[k - 1], b0 = ind.sma200[k - 1], a1 = ind.sma50[k], b1 = ind.sma200[k];
    if ([a0, b0, a1, b1].includes(null)) continue;
    if (a0 <= b0 && a1 > b1) say('trend', 'Golden cross', 'The 50-day average just crossed above the 200-day.', 15, 'A classic sign that a long-term uptrend may be starting.');
    if (a0 >= b0 && a1 < b1) say('trend', 'Death cross', 'The 50-day average just crossed below the 200-day.', -15, 'A classic sign of long-term weakness; many funds cut exposure.');
  }

  // ---- momentum ----
  const r = ind.rsi14[i];
  if (r != null) {
    if (r >= 70) say('momentum', `RSI overbought (${r.toFixed(0)})`, 'The 14-period RSI is above 70.', -8, 'RSI measures how strongly the price rose compared with how much it fell (0 to 100). Above 70 the move is stretched: it is not an automatic sell, but buying here has a worse risk/reward.');
    else if (r <= 30) say('momentum', `RSI oversold (${r.toFixed(0)})`, 'The 14-period RSI is below 30.', 8, 'Below 30 the price fell very fast; sometimes it bounces, but in a downtrend it can stay oversold for a long time.');
    else say('momentum', `RSI neutral (${r.toFixed(0)})`, r > 50 ? 'RSI is above 50: momentum favors buyers.' : 'RSI is below 50: momentum favors sellers.', r > 50 ? 5 : -5);
  }
  const m = ind.macd;
  if (m.line[i] != null && m.signal[i] != null && m.signal[i - 1] != null) {
    if (m.line[i - 1] <= m.signal[i - 1] && m.line[i] > m.signal[i]) say('momentum', 'MACD crossed up', 'The MACD line crossed above its signal.', 10, 'MACD compares a fast average with a slow one; when it crosses up, momentum is turning upward.');
    else if (m.line[i - 1] >= m.signal[i - 1] && m.line[i] < m.signal[i]) say('momentum', 'MACD crossed down', 'The MACD line crossed below its signal.', -10, 'Momentum is turning downward.');
    else say('momentum', m.hist[i] > 0 ? 'MACD positive' : 'MACD negative', `Histogram at ${f2(m.hist[i])}.`, m.hist[i] > 0 ? 4 : -4);
  }

  // ---- volatility ----
  const a = ind.atr14[i];
  if (a != null) {
    const ap = (a / last) * 100;
    say('volatility', `ATR ${px(a)} (${ap.toFixed(1)}% of the price)`, `On average the price moves ${px(a)} per candle.`, 0, `ATR helps you place the stop: a stop closer than 1 ATR (${px(a)}) tends to get hit by normal noise. To risk 1% of 1,000,000 (10,000 USD) with a stop at 2 ATR, the position would be about ${Math.floor(10000 / (2 * a)).toLocaleString('en-US')} units${usd ? '' : ` (careful: this price is in ${currencyName(cur)} and the account is in dollars; convert to USD before calculating)`}.`);
  }
  const bb = ind.bb;
  if (bb.upper[i] != null) {
    const width = (bb.upper[i] - bb.lower[i]) / bb.mid[i];
    const widths = bb.upper.map((u, k) => (u == null ? null : (u - bb.lower[k]) / bb.mid[k])).filter((x) => x != null).slice(-120);
    const rank = widths.filter((w) => w < width).length / widths.length;
    if (rank < 0.15) say('volatility', 'Bollinger squeeze', 'The bands are among the narrowest of recent months.', 0, 'A calm like this is often followed by a strong move; the breakout confirms the direction.');
    if (last > bb.upper[i]) say('volatility', 'Closed above the upper band', 'Price outside the upper Bollinger band.', -3, 'Strength, but also extension; in a range it tends to return to the average.');
    if (last < bb.lower[i]) say('volatility', 'Closed below the lower band', 'Price outside the lower Bollinger band.', 3, 'Weakness or panic; in a range it tends to return to the average.');
  }

  // ---- volume ----
  const vols = c.map((x) => x.volume || 0);
  if (vols.some((v) => v > 0)) {
    const avg = I.sma(vols, 20)[i];
    if (avg) {
      const ratio = vols[i] / avg;
      const up = c[i].close >= c[i].open;
      if (ratio > 1.8) say('volume', `Volume ${ratio.toFixed(1)}x the average`, `${up ? 'Bullish' : 'Bearish'} candle on heavy volume.`, up ? 8 : -8, 'A move on heavy volume has more conviction: there is big money behind it.');
      else if (ratio < 0.5) say('volume', 'Low volume', 'Today trades half the usual volume.', 0, 'Moves on low volume are less reliable.');
    }
  }

  // ---- levels & patterns ----
  const lv = I.levels(c);
  const sup = lv.supports[0], res = lv.resistances[0];
  if (sup) say('levels', `Support at ${px(sup.price)}`, `${sup.touches} touches; it is ${pct(last, sup.price).toFixed(1)}% below.`, 0, 'Support is a price where buyers showed up before; a good place for the stop is a little below it.');
  if (res) say('levels', `Resistance at ${px(res.price)}`, `${res.touches} touches; it is ${pct(res.price, last).toFixed(1)}% above.`, 0, 'Resistance is where sellers showed up before; if the price breaks it on volume, it often becomes support.');
  if (sup && res && a) {
    const rr = (res.price - last) / (last - sup.price + 1e-9);
    say('levels', `Risk/reward to resistance: ${rr.toFixed(1)} to 1`, `Buying here with the stop below support and the target at resistance.`, rr >= 2 ? 6 : rr < 1 ? -6 : 0, 'Professionals look to make at least 2 for every 1 they risk; that way they can be wrong half the time and still come out ahead.');
  }
  const pats = I.patterns(c).filter((p) => p.index >= i - 3);
  for (const p of pats) say('candles', `Pattern: ${p.name}`, `${i - p.index === 0 ? 'On this candle' : `${i - p.index} candles ago`}.`, p.bias === 'bullish' ? 4 : p.bias === 'bearish' ? -4 : 0, 'Candlestick patterns only matter near support or resistance and when the next candle confirms them.');

  const score = Math.max(-100, Math.min(100, points.reduce((s, p) => s + p.score, 0)));
  const stance = score >= 30 ? 'bullish' : score <= -30 ? 'bearish' : score >= 10 ? 'slightly bullish' : score <= -10 ? 'slightly bearish' : 'neutral';

  // markers for the chart: every MACD cross, RSI extreme entries and patterns in the window
  const markers = [];
  for (let k = 1; k <= i; k++) {
    if (m.line[k - 1] != null && m.signal[k - 1] != null) {
      if (m.line[k - 1] <= m.signal[k - 1] && m.line[k] > m.signal[k]) markers.push({ time: c[k].time, position: 'belowBar', color: '#22c55e', shape: 'arrowUp', text: 'MACD↑', why: 'MACD crossed above its signal: momentum turned upward.' });
      if (m.line[k - 1] >= m.signal[k - 1] && m.line[k] < m.signal[k]) markers.push({ time: c[k].time, position: 'aboveBar', color: '#ef4444', shape: 'arrowDown', text: 'MACD↓', why: 'MACD crossed below its signal: momentum turned downward.' });
    }
    const r0 = ind.rsi14[k - 1], r1 = ind.rsi14[k];
    if (r0 != null && r0 < 30 && r1 >= 30) markers.push({ time: c[k].time, position: 'belowBar', color: '#38bdf8', shape: 'circle', text: 'RSI', why: 'RSI left oversold (crossed 30 upward).' });
    if (r0 != null && r0 > 70 && r1 <= 70) markers.push({ time: c[k].time, position: 'aboveBar', color: '#f59e0b', shape: 'circle', text: 'RSI', why: 'RSI left overbought (crossed 70 downward).' });
  }

  const summary = n
    ? `In short, ${data.name || data.symbol} (last price ${px(last)}) looks ${stance} (score ${score} on a -100 to 100 scale). ${points.filter((p) => p.score).slice(0, 3).map((p) => p.title).join('; ')}. This is not a recommendation: use it to practice in the simulator and compare with what happens next.`
    : `${data.symbol} ${px(last)}: ${stance} (${score}). ${points.filter((p) => p.score).map((p) => p.title).join(' · ')}`;

  return {
    symbol: data.symbol, name: data.name, kind: data.kind, currency: cur, currencyName: currencyName(cur), last, lastText: px(last), time: c[i].time, score, stance, summary, points,
    levels: lv, markers: markers.slice(-60), atr: a, rsi: r,
    plan: a && {
      stopLong: +(last - 2 * a).toFixed(4), targetLong: +(last + 3 * a).toFixed(4),
      stopShort: +(last + 2 * a).toFixed(4), targetShort: +(last - 3 * a).toFixed(4),
      sizeFor1pct: Math.floor(10000 / (2 * a)),
      currency: cur,
      note: `Stop at 2 ATR and target at 3 ATR (1.5 to 1), prices in ${cur}. Size to risk 1% of 1,000,000 USD${usd ? '' : ` (convert the price from ${cur} to USD first)`}.`,
    },
  };
}
