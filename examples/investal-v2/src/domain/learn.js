// Tutor: glossary, a path from beginner to pro with practice tasks inside the app, and
// "explain this" for charts, orders and terms. Claude writes the answer when a key is set;
// otherwise the rule-based analysis and the glossary answer.
import * as ai from './ai.js';
import { currencyName, priceText } from './currency.js';

export const GLOSSARY = {
  'acción': 'Una parte de una empresa. Si compras una acción de Apple, eres dueño de una fracción pequeñísima de Apple y ganas si sube su precio o si paga dividendos.',
  'ETF': 'Un fondo que se compra como si fuera una acción y que contiene muchas cosas a la vez. SPY trae las 500 empresas grandes de EE.UU.; GLD sigue el precio del oro. Es la forma más simple de diversificar.',
  'índice': 'Un número que resume un grupo de acciones, como el S&P 500 o el IPC de México. No se compra directo: se compra con un ETF que lo sigue.',
  'opción': 'Un contrato que te da el derecho (no la obligación) de comprar (call) o vender (put) 100 acciones a un precio fijo (strike) antes de una fecha (vencimiento). Pagas una prima; comprando, lo máximo que pierdes es esa prima.',
  'call': 'Opción de compra: gana valor si el precio sube arriba del strike.',
  'put': 'Opción de venta: gana valor si el precio baja abajo del strike. Se usa como seguro de una cartera.',
  'strike': 'El precio fijo al que una opción te deja comprar o vender.',
  'prima': 'Lo que cuesta una opción. Se paga por acción, y cada contrato son 100 acciones: una prima de 2.50 cuesta 250 USD.',
  'delta': 'Cuánto cambia el precio de una opción si el subyacente sube 1 USD. Delta 0.50 = la opción sube 0.50. También es más o menos la probabilidad de que termine con valor.',
  'theta': 'Lo que una opción pierde de valor cada día solo por el paso del tiempo. Juega en contra del que compra opciones.',
  'volatilidad': 'Qué tanto se mueve un precio. Más volatilidad = más riesgo y opciones más caras.',
  'futuro': 'Contrato para comprar o vender algo (oro, petróleo, un índice) en una fecha futura a un precio fijado hoy. GC=F es el futuro del oro.',
  'divisa': 'Una moneda contra otra. USDMXN = cuántos pesos cuesta un dólar.',
  'cripto': 'Monedas digitales como Bitcoin. Operan 24/7 y son mucho más volátiles que las acciones.',
  'Polymarket': 'Un mercado de predicciones: compras acciones de "Sí" o "No" sobre un evento. Cada acción paga 1 USD si aciertas. El precio es la probabilidad que el mercado le da al evento.',
  'vela': 'Cada barra de la gráfica: muestra el precio de apertura, máximo, mínimo y cierre de un periodo. Verde si cerró arriba de donde abrió, roja si cerró abajo.',
  'tendencia': 'La dirección general del precio. Alcista: máximos y mínimos cada vez más altos. Bajista: cada vez más bajos.',
  'media móvil': 'El promedio del precio de los últimos N periodos. Suaviza el ruido y muestra la tendencia. Las más usadas: 20, 50 y 200.',
  'EMA': 'Media móvil exponencial: da más peso a los precios recientes, así reacciona más rápido.',
  'RSI': 'Índice de fuerza relativa (0 a 100). Arriba de 70 = sobrecompra (subió muy rápido); abajo de 30 = sobreventa.',
  'MACD': 'Diferencia entre una media rápida y una lenta, con una línea de señal. Cuando cruza su señal hacia arriba, el impulso es alcista.',
  'Bollinger': 'Bandas a 2 desviaciones estándar de la media de 20. El precio pasa ~95% del tiempo dentro de ellas; cuando se estrechan, suele venir un movimiento fuerte.',
  'ATR': 'Rango verdadero promedio: cuánto se mueve el precio por vela en promedio. Sirve para poner stops y calcular el tamaño de la posición.',
  'VWAP': 'Precio promedio ponderado por volumen del día. Los institucionales lo usan como referencia de "precio justo" intradía.',
  'soporte': 'Un precio donde antes aparecieron compradores y el precio rebotó.',
  'resistencia': 'Un precio donde antes aparecieron vendedores y el precio se frenó.',
  'volumen': 'Cuántas acciones o contratos se negociaron. Un movimiento con mucho volumen tiene más convicción.',
  'stop-loss': 'Una orden que vende automáticamente si el precio llega a un nivel, para limitar la pérdida. La herramienta número uno de un trader que sobrevive.',
  'take-profit': 'Una orden que cierra la operación con ganancia cuando el precio llega a tu objetivo.',
  'orden de mercado': 'Compra o vende ya, al mejor precio disponible.',
  'orden límite': 'Compra solo si el precio baja a tu límite (o vende solo si sube a él). No tienes garantía de que se ejecute.',
  'orden stop': 'Se activa cuando el precio toca un nivel; se usa para salir de pérdidas o para entrar en rupturas.',
  'corto': 'Vender algo que no tienes (prestado) para recomprarlo más barato. Ganas si baja. La pérdida no tiene tope si sube.',
  'apalancamiento': 'Operar con más dinero del que tienes. Multiplica ganancias y pérdidas por igual.',
  'R': 'La unidad de riesgo: lo que pierdes si salta tu stop. Ganar 2R es ganar el doble de lo que arriesgaste.',
  'riesgo/beneficio': 'Cuánto puedes ganar contra cuánto arriesgas. Con 2 a 1 puedes acertar solo 40% de las veces y aun así ganar.',
  'drawdown': 'La caída desde el punto más alto de tu cuenta. Un drawdown de 50% necesita +100% para recuperarse.',
  'Sharpe': 'Rendimiento dividido entre su volatilidad. Arriba de 1 es bueno; arriba de 2 es excelente (o está sobreajustado).',
  'profit factor': 'Ganancias totales entre pérdidas totales. Arriba de 1.5 es una estrategia sólida.',
  'backtest': 'Probar una estrategia con datos del pasado para ver cómo le habría ido. No garantiza el futuro.',
  'sobreajuste': 'Cuando una estrategia se ajusta tanto al pasado que memoriza el ruido y falla en datos nuevos. Se detecta probando fuera de muestra.',
  'deslizamiento': 'La diferencia entre el precio que esperabas y el que obtuviste. Crece con órdenes grandes o mercados poco líquidos.',
  'diversificación': 'Repartir el dinero en cosas que no se mueven igual, para que un error no te saque del juego.',
  'tamaño de posición': 'Cuántas acciones comprar. Regla profesional: tamaño = (cuenta × % de riesgo) ÷ distancia al stop.',
};

export const PATH = [
  { level: 'novato', title: '1. Cómo leer una vela', goal: 'Abre la gráfica de SPY en diario y encuentra 3 velas verdes grandes y 3 rojas.', terms: ['vela', 'tendencia', 'volumen'], tab: 'grafica', symbol: 'SPY' },
  { level: 'novato', title: '2. Acciones, ETFs, oro y cripto', goal: 'Agrega a tu watchlist una acción, un ETF, el oro (GC=F) y Bitcoin (BTC-USD) y compara cuánto se movieron hoy.', terms: ['acción', 'ETF', 'futuro', 'cripto'], tab: 'mercados' },
  { level: 'novato', title: '3. Tu primera compra con stop', goal: 'Compra 10 acciones de SPY en el simulador con un stop-loss a 2 ATR.', terms: ['orden de mercado', 'stop-loss', 'ATR'], tab: 'simulador', symbol: 'SPY' },
  { level: 'novato', title: '4. Medias móviles y tendencia', goal: 'En la gráfica, activa las medias de 50 y 200. ¿El precio está arriba o abajo de ellas?', terms: ['media móvil', 'tendencia'], tab: 'grafica', symbol: 'AAPL' },
  { level: 'novato', title: '5. Cuánto arriesgar', goal: 'Usa el plan del análisis para calcular el tamaño que arriesga 1% de tu cuenta.', terms: ['tamaño de posición', 'R', 'riesgo/beneficio'], tab: 'grafica' },
  { level: 'intermedio', title: '6. RSI y MACD', goal: 'Encuentra en la gráfica de NVDA la última vez que el RSI salió de sobreventa y mira qué pasó después.', terms: ['RSI', 'MACD'], tab: 'grafica', symbol: 'NVDA' },
  { level: 'intermedio', title: '7. Soportes y resistencias', goal: 'Coloca una orden límite de compra en el soporte más cercano de algún ETF.', terms: ['soporte', 'resistencia', 'orden límite'], tab: 'simulador' },
  { level: 'intermedio', title: '8. Noticias y precio', goal: 'Lee las noticias de un símbolo que se movió más de 3% hoy y explica en tu diario por qué crees que se movió.', terms: ['volatilidad'], tab: 'noticias' },
  { level: 'intermedio', title: '9. Tu primer backtest', goal: 'Corre el cruce de medias en SPY y compáralo contra comprar y mantener.', terms: ['backtest', 'drawdown', 'Sharpe'], tab: 'algoritmos' },
  { level: 'intermedio', title: '10. Mercados de predicción', goal: 'Compra 100 acciones de "Sí" de un mercado de Polymarket que creas que está mal valuado y anota por qué.', terms: ['Polymarket'], tab: 'polymarket' },
  { level: 'pro', title: '11. Opciones: calls y puts', goal: 'Abre la cadena de opciones de AAPL y compra un call con delta cercano a 0.30.', terms: ['opción', 'call', 'put', 'delta', 'theta', 'prima'], tab: 'simulador' },
  { level: 'pro', title: '12. Optimizar sin engañarte', goal: 'Optimiza la ruptura de Donchian y revisa si los parámetros aguantan fuera de muestra.', terms: ['sobreajuste', 'profit factor'], tab: 'algoritmos' },
  { level: 'pro', title: '13. Ruptura de sesión intradía', goal: 'Prueba la ruptura del rango de Tokio en USDJPY=X con velas de 1 hora.', terms: ['deslizamiento'], tab: 'algoritmos', symbol: 'USDJPY=X' },
  { level: 'pro', title: '14. Tu sistema', goal: 'Cierra 20 operaciones en el simulador y deja que el coach ajuste tus reglas. Revisa cuáles cambió y por qué.', terms: ['diversificación', 'apalancamiento'], tab: 'coach' },
];

export function term(q) {
  const s = String(q || '').toLowerCase().trim();
  if (!s) return null;
  const keys = Object.keys(GLOSSARY);
  const words = new Set(s.split(/[^\p{L}\d/-]+/u));
  // exact, then a whole word of the question, then (only for long queries) a partial match; longest term wins
  const k = keys.find((x) => x.toLowerCase() === s)
    || keys.filter((x) => (x.includes(' ') ? s.includes(x.toLowerCase()) : words.has(x.toLowerCase()))).sort((a, b) => b.length - a.length)[0]
    || (s.length >= 4 ? keys.find((x) => x.length >= 4 && x.toLowerCase().includes(s)) : null);
  return k ? { term: k, text: GLOSSARY[k] } : null;
}

/** Explanation of a chart for this user, with Claude if available, else the rule-based reading. */
export async function explainChart({ analysis, candles, news, level, profile }) {
  const px = (v) => priceText(v, analysis);
  const fallback = [analysis.summary, ...analysis.points.map((p) => `• ${p.title}: ${p.text}`), analysis.plan ? `\nPlan de práctica: ${analysis.plan.note} Stop compra ${px(analysis.plan.stopLong)}, objetivo ${px(analysis.plan.targetLong)}.` : ''].join('\n');
  const last = candles.slice(-30).map((c) => [new Date(c.time * 1000).toISOString().slice(0, 10), +c.open.toFixed(4), +c.high.toFixed(4), +c.low.toFixed(4), +c.close.toFixed(4), c.volume]);
  const text = await ai.ask({
    effort: 'medium',
    prompt: `Nivel del usuario: ${level}.\nExplica la gráfica de ${analysis.name || analysis.symbol} (${analysis.symbol}, ${analysis.kind}). Los precios están en ${analysis.currency} (${currencyName(analysis.currency)})${analysis.kind === 'index' ? '; el valor del índice son puntos' : ''}: escribe la moneda junto a cada precio. Empieza con lo que se ve en una frase, luego tendencia, momento, niveles y riesgo, y termina con cómo practicarlo en el simulador (con stop).\nLectura por reglas: ${JSON.stringify({ score: analysis.score, stance: analysis.stance, points: analysis.points.map((p) => `${p.title}: ${p.text}`), levels: analysis.levels, plan: analysis.plan })}\nÚltimas 30 velas [fecha, apertura, máximo, mínimo, cierre, volumen]: ${JSON.stringify(last)}\nTitulares recientes: ${(news?.items || []).slice(0, 8).map((n) => `${n.title} (${n.source})`).join(' | ') || '—'}\nLo que sé del usuario:\n${profile}`,
  });
  return { text: text || fallback, by: text ? 'claude' : 'reglas' };
}

/** Free question to the tutor, with the trader's memories and portfolio as context. */
export async function askTutor({ question, level, profile, portfolio, history = [] }) {
  const t = term(question.replace(/^(qué|que) (es|son|significa)( un| una| el| la)?\s*/i, '').replace(/[?¿]/g, '').trim());
  const text = await ai.ask({
    effort: 'medium', history,
    prompt: `Nivel: ${level}.\nPregunta: ${question}\nMemorias del usuario:\n${profile}\nSu cuenta de simulador: ${JSON.stringify(portfolio?.account || {})}, posiciones: ${JSON.stringify((portfolio?.positions || []).map((p) => ({ s: p.symbol, q: p.qty, pnl: Math.round(p.pnl) })))}`,
  });
  if (text) return { text, by: 'claude' };
  if (t) return { text: `**${t.term}**: ${t.text}`, by: 'glosario' };
  return { text: 'Sin una API key de Anthropic el tutor responde con el glosario y el análisis de la gráfica. Pregúntame por un término ("¿qué es el RSI?") o abre una gráfica y pulsa "Explícame esta gráfica". Para respuestas libres, agrega ANTHROPIC_API_KEY en Ajustes del servidor.', by: 'reglas' };
}
