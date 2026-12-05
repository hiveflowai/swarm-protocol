// Strategy library and backtest engine. A strategy looks at bars up to i (never later) and says
// what position it wants: { dir: 1 | -1 | 0, stop?, target? }. The engine executes at the next
// bar's open, checks stops/targets inside each bar with its high/low, charges commission and
// slippage, and reports the numbers a pro looks at. Optimization is walk-forward: tune on the
// first 70%, judge on the last 30%, so overfitting shows instead of hiding.
import * as I from './indicators.js';

const C = (c) => c.map((x) => x.close);

export const STRATEGIES = {
  buy_hold: {
    name: 'Comprar y mantener', params: {},
    explain: 'Compra el primer día y no vende. Es la vara para medir: si una estrategia no le gana a esto después de comisiones, no vale la pena.',
    build: (c) => c.map(() => ({ dir: 1 })),
  },
  sma_cross: {
    name: 'Cruce de medias', params: { fast: 20, slow: 50, short: 0 }, grid: { fast: [10, 20, 30], slow: [50, 100, 200] },
    explain: 'Compra cuando la media rápida cruza arriba de la lenta y sale cuando cruza abajo. Gana en tendencias largas; pierde en mercados de lado porque entra y sale tarde.',
    build: (c, p) => { const f = I.sma(C(c), p.fast), s = I.sma(C(c), p.slow); return c.map((_, i) => ({ dir: f[i] == null || s[i] == null ? 0 : f[i] > s[i] ? 1 : p.short ? -1 : 0 })); },
  },
  ema_cross: {
    name: 'Cruce de EMAs 9/21', params: { fast: 9, slow: 21, short: 0 }, grid: { fast: [5, 9, 12], slow: [21, 34, 55] },
    explain: 'Igual que el cruce de medias pero con medias exponenciales, que reaccionan más rápido. Más señales, más falsas alarmas.',
    build: (c, p) => { const f = I.ema(C(c), p.fast), s = I.ema(C(c), p.slow); return c.map((_, i) => ({ dir: f[i] == null || s[i] == null ? 0 : f[i] > s[i] ? 1 : p.short ? -1 : 0 })); },
  },
  rsi_reversion: {
    name: 'RSI: comprar la sobreventa', params: { period: 14, low: 30, exit: 55, trend: 200 }, grid: { low: [25, 30, 35], exit: [50, 55, 65] },
    explain: 'Compra cuando el RSI cae abajo de 30 (pánico) y sale cuando se recupera. Solo compra si el precio está arriba de su media de 200 (tendencia sana). Muchas ganancias pequeñas; el riesgo es una caída que no rebota.',
    build: (c, p) => {
      const r = I.rsi(C(c), p.period), t = p.trend ? I.sma(C(c), p.trend) : null;
      let dir = 0;
      return c.map((x, i) => { if (r[i] == null) return { dir: 0 }; if (!dir && r[i] < p.low && (!t || (t[i] != null && x.close > t[i]))) dir = 1; else if (dir && r[i] > p.exit) dir = 0; return { dir }; });
    },
  },
  bollinger_reversion: {
    name: 'Regreso a la media (Bollinger)', params: { n: 20, k: 2 }, grid: { n: [15, 20, 30], k: [1.5, 2, 2.5] },
    explain: 'Compra cuando el precio cierra abajo de la banda inferior y vende cuando regresa a la media. Funciona en rangos; en una caída fuerte compra demasiado pronto.',
    build: (c, p) => { const b = I.bollinger(C(c), p.n, p.k); let dir = 0; return c.map((x, i) => { if (b.lower[i] == null) return { dir: 0 }; if (!dir && x.close < b.lower[i]) dir = 1; else if (dir && x.close >= b.mid[i]) dir = 0; return { dir }; }); },
  },
  donchian_breakout: {
    name: 'Ruptura de Donchian (tortugas)', params: { entry: 20, exit: 10, atrStop: 2, short: 0 }, grid: { entry: [20, 55], exit: [10, 20], atrStop: [2, 3] },
    explain: 'El sistema de las Tortugas: compra cuando el precio rompe el máximo de 20 días, sale al romper el mínimo de 10 o con un stop de 2 ATR. Pierde seguido en poco, gana pocas veces en mucho.',
    build: (c, p) => {
      const up = I.donchian(c, p.entry), dn = I.donchian(c, p.exit), a = I.atr(c);
      let pos = { dir: 0 };
      return c.map((x, i) => {
        if (up.upper[i] == null || dn.lower[i] == null || a[i] == null) return { dir: 0 };
        if (pos.dir === 0 && x.close > up.upper[i]) pos = { dir: 1, stop: x.close - p.atrStop * a[i] };
        else if (pos.dir === 0 && p.short && x.close < up.lower[i]) pos = { dir: -1, stop: x.close + p.atrStop * a[i] };
        else if (pos.dir === 1 && x.close < dn.lower[i]) pos = { dir: 0 };
        else if (pos.dir === -1 && x.close > dn.upper[i]) pos = { dir: 0 };
        return { ...pos };
      });
    },
  },
  macd_trend: {
    name: 'MACD con filtro de tendencia', params: { fast: 12, slow: 26, signal: 9, trend: 100 }, grid: { trend: [50, 100, 200] },
    explain: 'Compra cuando el MACD cruza arriba de su señal y el precio está arriba de su media de 100; sale cuando el MACD cruza abajo.',
    build: (c, p) => { const m = I.macd(C(c), p.fast, p.slow, p.signal), t = I.sma(C(c), p.trend); return c.map((x, i) => ({ dir: m.line[i] != null && m.signal[i] != null && t[i] != null && m.line[i] > m.signal[i] && x.close > t[i] ? 1 : 0 })); },
  },
  session_breakout: {
    name: 'Ruptura del rango de sesión (Tokio)', params: { rangeStartUtc: 0, rangeEndUtc: 2, exitUtc: 20, rr: 1.5, both: 1 }, grid: { rr: [1, 1.5, 2, 3], rangeEndUtc: [1, 2, 3] },
    intraday: true,
    explain: 'Marca el máximo y el mínimo de 9:00 a 11:00 de Tokio (00:00–02:00 UTC). Después compra si el precio rompe el máximo o vende si rompe el mínimo; stop al otro lado del rango y objetivo a 1.5 veces el rango; cierra al final del día. Es el bot de USDJPY del reel: pierde más de la mitad de las veces y gana porque las ganadoras pagan más.',
    build: (c, p) => {
      let day = null, hi = -Infinity, lo = Infinity, pos = { dir: 0 }, traded = false;
      return c.map((x) => {
        const d = new Date(x.time * 1000), h = d.getUTCHours(), dd = d.toISOString().slice(0, 10);
        if (dd !== day) { day = dd; hi = -Infinity; lo = Infinity; traded = false; if (pos.dir) pos = { dir: 0 }; }
        if (h >= p.rangeStartUtc && h < p.rangeEndUtc) { hi = Math.max(hi, x.high); lo = Math.min(lo, x.low); return { dir: 0 }; }
        if (h >= p.exitUtc) { pos = { dir: 0 }; return pos; }
        if (!traded && hi > lo && h >= p.rangeEndUtc) {
          const r = hi - lo;
          if (x.close > hi) { pos = { dir: 1, stop: lo, target: hi + p.rr * r }; traded = true; }
          else if (p.both && x.close < lo) { pos = { dir: -1, stop: hi, target: lo - p.rr * r }; traded = true; }
        }
        return { ...pos };
      });
    },
  },
};

export function run(candles, { strategy = 'sma_cross', params = {}, cash = 1_000_000, commissionBps = 5, slippageBps = 2, fraction = 1, from = 0 } = {}) {
  const S = STRATEGIES[strategy];
  if (!S) throw Object.assign(new Error(`estrategia desconocida: ${strategy}`), { status: 400 });
  const p = { ...S.params, ...clean(params) };
  const c = candles;
  if (c.length < 30) throw Object.assign(new Error('se necesitan al menos 30 velas'), { status: 400 });
  const want = S.build(c, p);
  const cost = (commissionBps + slippageBps) / 1e4;
  let equity = cash, qty = 0, entry = null, dir = 0, stop = null, target = null, blocked = 0;
  const curve = [], trades = [];
  const close = (i, px, why) => {
    const fill = px * (1 - dir * cost);
    const pnl = (fill - entry.price) * qty * dir;
    equity += pnl;
    trades.push({ entryTime: entry.time, exitTime: c[i].time, dir, entry: entry.price, exit: fill, qty, pnl, ret: ((fill - entry.price) / entry.price) * dir, why });
    qty = 0; dir = 0; entry = null; stop = null; target = null;
  };
  for (let i = 0; i < c.length; i++) {
    const x = c[i];
    if (x.time < from) continue; // warm-up bars: indicators see them, the account does not trade them
    // 1) stops and targets inside this bar (stop first: the conservative assumption)
    if (dir) {
      const was = dir;
      if (stop != null && (dir > 0 ? x.low <= stop : x.high >= stop)) close(i, dir > 0 ? Math.min(x.open, stop) : Math.max(x.open, stop), 'stop');
      else if (target != null && (dir > 0 ? x.high >= target : x.low <= target)) close(i, dir > 0 ? Math.max(x.open, target) : Math.min(x.open, target), 'objetivo');
      if (!dir) blocked = was; // after a stop or target, wait for a new signal instead of re-entering the same one
    }
    // 2) act at this bar's open on the signal of the previous bar
    const sig = c[i - 1]?.time >= from ? want[i - 1] : null;
    if (i > 0 && sig) {
      if (blocked && sig.dir !== blocked) blocked = 0;
      if (dir && sig.dir !== dir) close(i, x.open, 'señal');
      if (!dir && sig.dir && sig.dir !== blocked) {
        const fill = x.open * (1 + sig.dir * cost);
        qty = (equity * fraction) / fill; dir = sig.dir; entry = { price: fill, time: x.time }; stop = sig.stop ?? null; target = sig.target ?? null;
      } else if (dir && sig.dir === dir) { if (sig.stop != null) stop = sig.stop; if (sig.target != null) target = sig.target; }
    }
    curve.push({ time: x.time, value: dir ? equity + (x.close - entry.price) * qty * dir : equity });
  }
  if (dir) close(c.length - 1, c.at(-1).close, 'fin');
  curve[curve.length - 1].value = equity;
  const traded = c.filter((x) => x.time >= from);
  return { strategy, name: S.name, explain: S.explain, params: p, metrics: metrics(curve, trades, traded, cash), trades, curve };
}

function metrics(curve, trades, c, cash) {
  const end = curve.at(-1).value;
  const years = Math.max(1 / 365, (c.at(-1).time - c[0].time) / (365.25 * 86400));
  const barsPerYear = curve.length / years;
  const rets = curve.slice(1).map((p, i) => p.value / curve[i].value - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  let peak = cash, mdd = 0;
  for (const p of curve) { peak = Math.max(peak, p.value); mdd = Math.min(mdd, p.value / peak - 1); }
  const wins = trades.filter((t) => t.pnl > 0), losses = trades.filter((t) => t.pnl <= 0);
  const gw = wins.reduce((s, t) => s + t.pnl, 0), gl = -losses.reduce((s, t) => s + t.pnl, 0);
  const bh = c.at(-1).close / c[0].close - 1;
  const inMarket = curve.filter((p, i) => i > 0 && p.value !== curve[i - 1].value).length / curve.length;
  return {
    start: cash, end: +end.toFixed(2), totalReturnPct: +((end / cash - 1) * 100).toFixed(2), cagrPct: +((Math.pow(end / cash, 1 / years) - 1) * 100).toFixed(2),
    maxDrawdownPct: +(mdd * 100).toFixed(2), sharpe: sd ? +((mean / sd) * Math.sqrt(barsPerYear)).toFixed(2) : 0,
    trades: trades.length, winRatePct: trades.length ? +((wins.length / trades.length) * 100).toFixed(1) : 0,
    profitFactor: gl ? +(gw / gl).toFixed(2) : wins.length ? null : 0, avgWinPct: wins.length ? +((wins.reduce((s, t) => s + t.ret, 0) / wins.length) * 100).toFixed(2) : 0,
    avgLossPct: losses.length ? +((losses.reduce((s, t) => s + t.ret, 0) / losses.length) * 100).toFixed(2) : 0, exposurePct: +(inMarket * 100).toFixed(1),
    buyHoldPct: +(bh * 100).toFixed(2), years: +years.toFixed(2),
  };
}

const clean = (p) => Object.fromEntries(Object.entries(p || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, Number.isFinite(Number(v)) ? Number(v) : v]));

/** Grid search on the first 70% of the data, then the best parameters run on the last 30%. */
export function optimize(candles, { strategy, metric = 'sharpe', ...opts } = {}) {
  const S = STRATEGIES[strategy];
  if (!S?.grid) throw Object.assign(new Error('esa estrategia no tiene parámetros para optimizar'), { status: 400 });
  const split = Math.floor(candles.length * 0.7);
  const train = candles.slice(0, split), test = candles.slice(split - 250 > 0 ? split - 250 : 0); // warm-up bars for indicators
  const keys = Object.keys(S.grid);
  const combos = keys.reduce((acc, k) => acc.flatMap((a) => S.grid[k].map((v) => ({ ...a, [k]: v }))), [{}]);
  const results = combos.map((params) => { try { const r = run(train, { strategy, params, ...opts }); return { params, train: r.metrics }; } catch { return null; } }).filter(Boolean)
    .filter((r) => !(strategy.includes('cross') && r.params.fast >= r.params.slow));
  results.sort((a, b) => (b.train[metric] ?? -1e9) - (a.train[metric] ?? -1e9));
  const best = results[0];
  const testRun = run(test, { strategy, params: best.params, ...opts, from: candles[split].time });
  const out = { strategy, metric, tried: results.length, best: best.params, train: best.train, test: testRun.metrics, top: results.slice(0, 5) };
  const drop = +((best.train[metric] || 0) - (testRun.metrics[metric] || 0)).toFixed(2);
  out.verdict = best.train.sharpe > 0 && testRun.metrics.sharpe < best.train.sharpe * 0.4
    ? `Cuidado: en los datos de prueba el ${metric} cae de ${best.train[metric]} a ${testRun.metrics[metric]}. Lo más probable es que los parámetros estén sobreajustados al pasado.`
    : `Los parámetros aguantan fuera de muestra (${metric} ${best.train[metric]} → ${testRun.metrics[metric]}).`;
  out.testFrom = candles[split].time;
  out.overfit = drop;
  return out;
}

export const list = () => Object.entries(STRATEGIES).map(([key, s]) => ({ key, name: s.name, params: s.params, grid: s.grid || null, intraday: !!s.intraday, explain: s.explain }));
