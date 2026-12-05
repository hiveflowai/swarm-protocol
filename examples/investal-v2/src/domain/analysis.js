// Reads a chart the way a trader would and explains it at the user's level.
// Output: trend, momentum, volatility, volume, levels, patterns, signals (with chart markers)
// and a plain-language explanation of each. Rules only: no model needed.
import * as I from './indicators.js';
import { currencyOf, currencyName, priceText } from './currency.js';

const pct = (a, b) => ((a - b) / b) * 100;
const f2 = (n) => (n == null ? '—' : Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(n < 2 ? 4 : 2));

export function analyze(data, { level = 'novato' } = {}) {
  const c = data.candles;
  if (!c || c.length < 30) return { symbol: data.symbol, error: 'no hay suficiente historia para analizar (se necesitan 30 velas o más)' };
  const ind = I.compute(c);
  const i = c.length - 1;
  const last = c[i].close;
  const n = level === 'novato';
  const cur = currencyOf(data.symbol, data.currency);
  const usd = /^USD[TC]?$/.test(cur);
  const px = (v) => priceText(v, { symbol: data.symbol, currency: cur, kind: data.kind }); // every price says its currency
  const points = []; // { area, title, text, score }
  const say = (area, title, text, score = 0, novice = '') => points.push({ area, title, text: n && novice ? `${text} ${novice}` : text, score });

  // ---- trend ----
  const s50 = ind.sma50[i], s200 = ind.sma200[i], s20 = ind.sma20[i];
  if (s200 != null) {
    if (last > s50 && s50 > s200) say('tendencia', 'Tendencia alcista', `El precio (${px(last)}) está arriba de la media de 50 (${px(s50)}), que a su vez está arriba de la de 200 (${px(s200)}).`, 25, 'Una media móvil es el precio promedio de los últimos N periodos; cuando el precio va por encima de sus medias, los compradores llevan el control.');
    else if (last < s50 && s50 < s200) say('tendencia', 'Tendencia bajista', `El precio (${px(last)}) está debajo de la media de 50 (${px(s50)}), que a su vez está debajo de la de 200 (${px(s200)}).`, -25, 'Cuando el precio va por debajo de sus medias, los vendedores llevan el control; comprar aquí es ir contra la corriente.');
    else say('tendencia', 'Sin tendencia clara', `El precio (${px(last)}) está entre sus medias (50: ${px(s50)}, 200: ${px(s200)}).`, 0, 'El mercado está indeciso; las rupturas fallan más seguido en este estado.');
  } else if (s50 != null) {
    say('tendencia', last > s50 ? 'Arriba de su media de 50' : 'Debajo de su media de 50', `Precio ${px(last)} contra media de 50 en ${px(s50)}.`, last > s50 ? 12 : -12);
  }
  // golden / death cross in the last 10 bars
  for (let k = Math.max(1, i - 10); k <= i; k++) {
    const a0 = ind.sma50[k - 1], b0 = ind.sma200[k - 1], a1 = ind.sma50[k], b1 = ind.sma200[k];
    if ([a0, b0, a1, b1].includes(null)) continue;
    if (a0 <= b0 && a1 > b1) say('tendencia', 'Cruce dorado', 'La media de 50 acaba de cruzar arriba de la de 200.', 15, 'Es una señal clásica de que una tendencia alcista de largo plazo puede estar empezando.');
    if (a0 >= b0 && a1 < b1) say('tendencia', 'Cruce de la muerte', 'La media de 50 acaba de cruzar abajo de la de 200.', -15, 'Señal clásica de debilidad de largo plazo; muchos fondos reducen exposición.');
  }

  // ---- momentum ----
  const r = ind.rsi14[i];
  if (r != null) {
    if (r >= 70) say('momento', `RSI en sobrecompra (${r.toFixed(0)})`, 'El RSI de 14 está arriba de 70.', -8, 'El RSI mide qué tan fuerte subió el precio contra lo que bajó (0 a 100). Arriba de 70 el movimiento está estirado: no es venta automática, pero comprar aquí tiene peor relación riesgo/beneficio.');
    else if (r <= 30) say('momento', `RSI en sobreventa (${r.toFixed(0)})`, 'El RSI de 14 está abajo de 30.', 8, 'Abajo de 30 el precio cayó muy rápido; a veces rebota, pero en tendencia bajista puede seguir en sobreventa mucho tiempo.');
    else say('momento', `RSI neutral (${r.toFixed(0)})`, r > 50 ? 'El RSI está arriba de 50: el momento favorece a los compradores.' : 'El RSI está abajo de 50: el momento favorece a los vendedores.', r > 50 ? 5 : -5);
  }
  const m = ind.macd;
  if (m.line[i] != null && m.signal[i] != null && m.signal[i - 1] != null) {
    if (m.line[i - 1] <= m.signal[i - 1] && m.line[i] > m.signal[i]) say('momento', 'MACD cruzó al alza', 'La línea MACD cruzó arriba de su señal.', 10, 'El MACD compara una media rápida contra una lenta; cuando cruza hacia arriba, el impulso está cambiando a favor de subir.');
    else if (m.line[i - 1] >= m.signal[i - 1] && m.line[i] < m.signal[i]) say('momento', 'MACD cruzó a la baja', 'La línea MACD cruzó abajo de su señal.', -10, 'El impulso está cambiando a favor de bajar.');
    else say('momento', m.hist[i] > 0 ? 'MACD positivo' : 'MACD negativo', `Histograma en ${f2(m.hist[i])}.`, m.hist[i] > 0 ? 4 : -4);
  }

  // ---- volatility ----
  const a = ind.atr14[i];
  if (a != null) {
    const ap = (a / last) * 100;
    say('volatilidad', `ATR ${px(a)} (${ap.toFixed(1)}% del precio)`, `En promedio el precio se mueve ${px(a)} por vela.`, 0, `El ATR sirve para poner el stop: un stop a menos de 1 ATR (${px(a)}) suele saltar por ruido normal. Para arriesgar 1% de 1,000,000 (10,000 USD) con stop a 2 ATR, la posición sería de unas ${Math.floor(10000 / (2 * a)).toLocaleString()} unidades${usd ? '' : ` (ojo: este precio está en ${currencyName(cur)} y la cuenta en dólares; convierte a USD antes de calcular)`}.`);
  }
  const bb = ind.bb;
  if (bb.upper[i] != null) {
    const width = (bb.upper[i] - bb.lower[i]) / bb.mid[i];
    const widths = bb.upper.map((u, k) => (u == null ? null : (u - bb.lower[k]) / bb.mid[k])).filter((x) => x != null).slice(-120);
    const rank = widths.filter((w) => w < width).length / widths.length;
    if (rank < 0.15) say('volatilidad', 'Compresión de Bollinger', 'Las bandas están de las más estrechas de los últimos meses.', 0, 'Después de una calma así suele venir un movimiento fuerte; la dirección la confirma la ruptura.');
    if (last > bb.upper[i]) say('volatilidad', 'Cerró arriba de la banda superior', 'Precio fuera de la banda de Bollinger superior.', -3, 'Fuerza, pero también extensión; en rango suele regresar a la media.');
    if (last < bb.lower[i]) say('volatilidad', 'Cerró abajo de la banda inferior', 'Precio fuera de la banda de Bollinger inferior.', 3, 'Debilidad o pánico; en rango suele regresar a la media.');
  }

  // ---- volume ----
  const vols = c.map((x) => x.volume || 0);
  if (vols.some((v) => v > 0)) {
    const avg = I.sma(vols, 20)[i];
    if (avg) {
      const ratio = vols[i] / avg;
      const up = c[i].close >= c[i].open;
      if (ratio > 1.8) say('volumen', `Volumen ${ratio.toFixed(1)}x el promedio`, `Vela ${up ? 'alcista' : 'bajista'} con mucho volumen.`, up ? 8 : -8, 'Un movimiento con mucho volumen tiene más convicción: hay dinero grande detrás.');
      else if (ratio < 0.5) say('volumen', 'Volumen bajo', 'Hoy se negocia la mitad de lo normal.', 0, 'Los movimientos con poco volumen son menos confiables.');
    }
  }

  // ---- levels & patterns ----
  const lv = I.levels(c);
  const sup = lv.supports[0], res = lv.resistances[0];
  if (sup) say('niveles', `Soporte en ${px(sup.price)}`, `${sup.touches} toques; está ${pct(last, sup.price).toFixed(1)}% abajo.`, 0, 'Un soporte es un precio donde antes aparecieron compradores; un buen lugar para el stop es un poco abajo de él.');
  if (res) say('niveles', `Resistencia en ${px(res.price)}`, `${res.touches} toques; está ${pct(res.price, last).toFixed(1)}% arriba.`, 0, 'Una resistencia es donde antes aparecieron vendedores; si la rompe con volumen, suele convertirse en soporte.');
  if (sup && res && a) {
    const rr = (res.price - last) / (last - sup.price + 1e-9);
    say('niveles', `Riesgo/beneficio hacia la resistencia: ${rr.toFixed(1)} a 1`, `Comprando aquí con stop bajo el soporte y objetivo en la resistencia.`, rr >= 2 ? 6 : rr < 1 ? -6 : 0, 'Los profesionales buscan ganar al menos 2 por cada 1 que arriesgan; así pueden fallar la mitad de las veces y aun así ganar.');
  }
  const pats = I.patterns(c).filter((p) => p.index >= i - 3);
  for (const p of pats) say('velas', `Patrón: ${p.name}`, `Hace ${i - p.index === 0 ? 'esta vela' : `${i - p.index} velas`}.`, p.bias === 'alcista' ? 4 : p.bias === 'bajista' ? -4 : 0, 'Los patrones de velas solo tienen valor cerca de un soporte o resistencia y con confirmación de la siguiente vela.');

  const score = Math.max(-100, Math.min(100, points.reduce((s, p) => s + p.score, 0)));
  const stance = score >= 30 ? 'alcista' : score <= -30 ? 'bajista' : score >= 10 ? 'ligeramente alcista' : score <= -10 ? 'ligeramente bajista' : 'neutral';

  // markers for the chart: every MACD cross, RSI extreme entries and patterns in the window
  const markers = [];
  for (let k = 1; k <= i; k++) {
    if (m.line[k - 1] != null && m.signal[k - 1] != null) {
      if (m.line[k - 1] <= m.signal[k - 1] && m.line[k] > m.signal[k]) markers.push({ time: c[k].time, position: 'belowBar', color: '#22c55e', shape: 'arrowUp', text: 'MACD↑', why: 'MACD cruzó arriba de su señal: el impulso cambió a favor de subir.' });
      if (m.line[k - 1] >= m.signal[k - 1] && m.line[k] < m.signal[k]) markers.push({ time: c[k].time, position: 'aboveBar', color: '#ef4444', shape: 'arrowDown', text: 'MACD↓', why: 'MACD cruzó abajo de su señal: el impulso cambió a favor de bajar.' });
    }
    const r0 = ind.rsi14[k - 1], r1 = ind.rsi14[k];
    if (r0 != null && r0 < 30 && r1 >= 30) markers.push({ time: c[k].time, position: 'belowBar', color: '#38bdf8', shape: 'circle', text: 'RSI', why: 'El RSI salió de sobreventa (cruzó 30 hacia arriba).' });
    if (r0 != null && r0 > 70 && r1 <= 70) markers.push({ time: c[k].time, position: 'aboveBar', color: '#f59e0b', shape: 'circle', text: 'RSI', why: 'El RSI salió de sobrecompra (cruzó 70 hacia abajo).' });
  }

  const summary = n
    ? `En resumen, ${data.name || data.symbol} (último precio ${px(last)}) se ve ${stance} (puntaje ${score} de -100 a 100).${points.filter((p) => p.score).slice(0, 3).map((p) => p.title).join('; ')}. Esto no es una recomendación: úsalo para practicar en el simulador y comparar con lo que pasa después.`
    : `${data.symbol} ${px(last)}: ${stance} (${score}).${points.filter((p) => p.score).map((p) => p.title).join(' · ')}`;

  return {
    symbol: data.symbol, name: data.name, kind: data.kind, currency: cur, currencyName: currencyName(cur), last, lastText: px(last), time: c[i].time, score, stance, summary, points,
    levels: lv, markers: markers.slice(-60), atr: a, rsi: r,
    plan: a && {
      stopLong: +(last - 2 * a).toFixed(4), targetLong: +(last + 3 * a).toFixed(4),
      stopShort: +(last + 2 * a).toFixed(4), targetShort: +(last - 3 * a).toFixed(4),
      sizeFor1pct: Math.floor(10000 / (2 * a)),
      currency: cur,
      note: `Stop a 2 ATR y objetivo a 3 ATR (1.5 a 1), precios en ${cur}. Tamaño para arriesgar 1% de 1,000,000 USD${usd ? '' : ` (convierte antes el precio de ${cur} a USD)`}.`,
    },
  };
}
