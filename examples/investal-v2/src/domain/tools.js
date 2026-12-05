// One list of tools for everything: the web calls them at POST /api/tools/<name>, agents call
// them over MCP at /mcp, and the voice assistant calls the same ones. Each handler gets the
// caller's context ({ userId, tenantId, role }) so every tool is scoped to one organization.
import * as M from './market.js';
import * as O from './options.js';
import * as I from './instruments.js';
import * as BT from './backtest.js';
import * as L from './learn.js';
import { analyze } from './analysis.js';
import { news, FEEDS } from './news.js';
import { CATALOG, WARNINGS, kronos, kronosReady } from './repos.js';
import { parseWatchlist } from './tvwatchlist.js';
import { id, now, json, parse } from './db.js';
import { httpError } from './auth.js';
import { config } from './config.js';

export const TABS = ['inicio', 'mercados', 'grafica', 'noticias', 'polymarket', 'simulador', 'algoritmos', 'coach', 'aprender', 'cerebro', 'conexiones', 'actividad', 'ajustes', 'developer'];

const S = (props = {}, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const numb = (description, extra = {}) => ({ type: 'number', description, ...extra });
const RO = { readOnlyHint: true };

export function buildTools(app) {
  const { db, auth, sim, coach, brain, connectors, mcp, events } = app; // app.ui and app.activity are read lazily
  const level = (ctx) => db.get('SELECT level FROM users WHERE id = ?', ctx.userId)?.level || 'novato';
  const T = [];
  const tool = (name, description, inputSchema, handler, annotations) => T.push({ name, description, inputSchema, handler, annotations });

  // ---- account ----
  tool('whoami', 'Quién soy: usuario, organización activa, nivel (novato/intermedio/pro) y organizaciones.', S(), (ctx) => auth.me(ctx), RO);
  tool('user_set_level', 'Cambia el nivel del usuario, que ajusta cuánto explica el tutor: novato, intermedio o pro.', S({ level: str('novato | intermedio | pro', { enum: ['novato', 'intermedio', 'pro'] }) }, ['level']), (ctx, a) => { auth.setLevel(ctx, a.level); return { ok: true, level: a.level }; });
  tool('org_members', 'Miembros de la organización activa.', S(), (ctx) => auth.members(ctx), RO);
  tool('org_add_member', 'Agrega a la organización a alguien que ya tiene cuenta (solo el dueño).', S({ email: str('correo'), role: str('member | owner', { enum: ['member', 'owner'] }) }, ['email']), (ctx, a) => auth.addMember(ctx, a.email, a.role));

  // ---- market data ----
  tool('market_quote', 'Precio actual y cambio del día de uno o varios símbolos (acciones, ETFs, índices ^GSPC, oro GC=F, divisas USDMXN=X, cripto BTC-USD, Polymarket PM:<slug>). Cada uno trae su moneda (currency, currencyName) y priceText ("54.30 MXN"): al responder, di siempre la moneda.', S({ symbols: { type: 'array', items: { type: 'string' }, description: 'símbolos' } }, ['symbols']), (_, a) => M.quote(a.symbols), RO);
  tool('market_candles', 'Velas OHLCV de un símbolo. interval: 1m 5m 15m 30m 1h 1d 1wk 1mo. range (opcional): 1d 5d 1mo 3mo 6mo 1y 2y 5y 10y max.', S({ symbol: str('símbolo'), interval: str('intervalo', { default: '1d' }), range: str('rango') }, ['symbol']), async (_, a) => { const c = await M.candles(a.symbol, a.interval || '1d', a.range); return { ...c, candles: c.candles.slice(-3000) }; }, RO);
  tool('market_search', 'Busca símbolos por nombre o ticker en todas las bolsas.', S({ q: str('texto') }, ['q']), (_, a) => M.search(a.q), RO);
  tool('market_overview', 'Panorama de mercados: índices, ETFs, acciones grandes, materias primas, divisas y cripto, con su cambio del día.', S(), async () => Object.fromEntries(await Promise.all(Object.entries(M.UNIVERSE).map(async ([k, list]) => [k, await M.quote(list)]))), RO);
  tool('market_analyze', 'Análisis técnico de un símbolo: tendencia, RSI, MACD, volatilidad, volumen, soportes/resistencias, patrones de velas, puntaje -100..100 y plan de práctica con stop. Explicado según el nivel del usuario.', S({ symbol: str('símbolo'), interval: str('intervalo', { default: '1d' }) }, ['symbol']), async (ctx, a) => analyze(await M.candles(a.symbol, a.interval || '1d'), { level: level(ctx) }), RO);
  tool('market_explain', 'El tutor explica la gráfica de un símbolo en palabras, al nivel del usuario, con noticias y sus memorias.', S({ symbol: str('símbolo'), interval: str('intervalo', { default: '1d' }) }, ['symbol']), async (ctx, a) => {
    const c = await M.candles(a.symbol, a.interval || '1d');
    const [an, n] = [analyze(c, { level: level(ctx) }), await news({ symbol: a.symbol, limit: 10 }).catch(() => null)];
    return { ...(await L.explainChart({ analysis: an, candles: c.candles, news: n, level: level(ctx), profile: brain.profile(ctx) })), analysis: an };
  }, RO);
  tool('instrument_info', 'Ficha de un instrumento como la da un bróker: tipo (acción, ETF, futuro, forex, opción, bono, fondo, cripto), multiplicador del contrato, tick y su valor, margen, contrato del frente de un futuro, lote y pip de forex, moneda.', S({ symbol: str('símbolo, p. ej. GC=F, ES=F, EURUSD=X, BOND:US10Y, VFIAX, AAPL261218C00200000') }, ['symbol']), (_, a) => { const sym = String(a.symbol).toUpperCase(); const kind = M.kindOf(sym); return { symbol: sym, kind, ...I.spec(sym, kind) }; }, RO),
  tool('asset_classes', 'Qué se puede operar en Investal por clase de activo, con ejemplos de símbolos: acciones (EE.UU. y BMV), ETFs, futuros (índices, metales, energía, granos, bonos, divisas, cripto), forex, opciones (cadena real), bonos del Tesoro y CETES, fondos mutuos, cripto en USD y MXN, Polymarket.', S(), () => ({
    stocks: { ejemplos: ['AAPL', 'MSFT', 'AMXL.MX', 'WALMEX.MX'], nota: 'las de la BMV cotizan en pesos y se convierten a dólares' },
    etfs: { ejemplos: ['SPY', 'QQQ', 'GLD', 'TLT', 'NAFTRAC.MX'] },
    futures: Object.entries(I.FUTURES).map(([root, f]) => ({ symbol: `${root}=F`, name: f.name, mult: f.mult, tick: f.tick, margen: `${Math.round(f.margin * 100)}%`, exchange: f.exchange })),
    forex: { ejemplos: ['EURUSD=X', 'USDMXN=X', 'USDJPY=X', 'GBPUSD=X'], nota: 'en unidades de la moneda base; 1 lote = 100,000; apalancamiento 50:1 mayores, 20:1 el resto' },
    options: { ejemplo: 'options_chain AAPL', nota: 'cadena real de Yahoo; compra calls/puts, vende calls cubiertos y puts con efectivo garantizado' },
    bonds: Object.entries(I.BONDS).map(([k, b]) => ({ symbol: `BOND:${k}`, name: b.name, currency: b.currency, ...(b.banxico ? { requiere: 'BANXICO_TOKEN' } : {}) })),
    funds: { ejemplos: ['VFIAX', 'FXAIX', 'VTSAX'], nota: 'se ejecutan al precio de cierre (NAV) del día' },
    crypto: { ejemplos: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'BTC-MXN', 'ETH-MXN'] },
    polymarket: { ejemplo: 'PM:<slug>[:NO]' },
  }), RO),
  tool('options_chain', 'Cadena de opciones REAL (Yahoo, con bid/ask, volumen, interés abierto y volatilidad implícita) de un subyacente, con griegas (delta, gamma, theta, vega); si no hay, precios teóricos. Los símbolos que devuelve se operan con sim_order (comprar, o vender calls cubiertos y puts con efectivo).', S({ underlying: str('subyacente, p. ej. AAPL'), expiry: str('vencimiento YYYY-MM-DD (opcional)') }, ['underlying']), (_, a) => O.chain(a.underlying, { expiry: a.expiry }), RO);
  tool('kronos_forecast', 'Pronóstico de las siguientes velas con Kronos (modelo base de velas). Requiere KRONOS_DIR en el servidor.', S({ symbol: str('símbolo'), interval: str('intervalo', { default: '1d' }), steps: numb('velas a pronosticar', { default: 24 }) }, ['symbol']), async (_, a) => {
    const c = await M.candles(a.symbol, a.interval || '1d');
    return { symbol: c.symbol, ...(await kronos(c.candles, { steps: Math.min(120, a.steps || 24) })) };
  }, RO);

  // ---- news ----
  tool('news', 'Noticias recientes (Bloomberg, CNBC, MarketWatch, Yahoo Finance, CoinDesk, El Financiero, Google News) con sentimiento -1..1. Filtra por símbolo o tema.', S({ symbol: str('símbolo (opcional)'), q: str('tema (opcional)'), sources: { type: 'array', items: { type: 'string', enum: Object.keys(FEEDS) } }, limit: numb('máximo', { default: 30 }) }), (_, a) => news({ symbol: a.symbol, q: a.q, sources: a.sources, limit: Math.min(100, a.limit || 30) }), RO);

  // ---- polymarket ----
  tool('polymarket_list', 'Mercados de predicción activos de Polymarket, por volumen. Cada uno se opera en el simulador como PM:<slug> (Sí) o PM:<slug>:NO.', S({ q: str('buscar (opcional)'), limit: numb('máximo', { default: 30 }) }), (_, a) => M.polymarketList({ q: a.q, limit: Math.min(100, a.limit || 30) }), RO);
  tool('polymarket_market', 'Detalle de un mercado de Polymarket: pregunta, resultados, probabilidades, volumen y fecha de cierre.', S({ slug: str('slug del mercado') }, ['slug']), (_, a) => M.polymarketMarket(a.slug), RO);

  // ---- watchlist ----
  tool('watchlist_get', 'Watchlist de la organización con precios actuales (y la sección de cada símbolo si vino de TradingView).', S(), async (ctx) => {
    const rows = db.all('SELECT symbol, section FROM watchlist WHERE tenant_id = ? ORDER BY pos IS NULL, pos, added_at', ctx.tenantId);
    if (!rows.length) return [];
    const quotes = [];
    for (let i = 0; i < rows.length; i += 40) quotes.push(...(await M.quote(rows.slice(i, i + 40).map((r) => r.symbol))));
    const sec = new Map(rows.map((r) => [r.symbol.toUpperCase(), r.section]));
    return quotes.map((q) => ({ ...q, section: sec.get(String(q.symbol).toUpperCase()) || null }));
  }, RO);
  tool('watchlist_import', 'Importa una watchlist exportada de TradingView (el .txt de "Download list as TXT": símbolos con bolsa, separados por comas, secciones con ###). Traduce cada símbolo al de Investal y revisa que exista. Con dryRun solo muestra la vista previa.', S({ text: str('contenido del .txt'), dryRun: { type: 'boolean', description: 'solo vista previa' }, replace: { type: 'boolean', description: 'reemplazar la watchlist actual en vez de agregar' } }, ['text']), async (ctx, a) => {
    const items = parseWatchlist(a.text).slice(0, 300);
    if (!items.length) throw httpError(400, 'no encontré símbolos: exporta la lista en TradingView con "Download list as TXT"');
    // check that each one exists, 40 at a time
    const sym = items.filter((x) => x.symbol).map((x) => x.symbol);
    const found = new Map();
    for (let i = 0; i < sym.length; i += 40) for (const q of await M.quote(sym.slice(i, i + 40))) found.set(String(q.symbol).toUpperCase(), q);
    // crypto quoted in pesos (BITSO:BTCMXN) has no Yahoo symbol: fall back to its dollar quote
    const retry = items.filter((x) => x.symbol && /-(?!USD$)[A-Z]{3,4}$/.test(x.symbol) && x.how === 'cripto' && !(found.get(x.symbol.toUpperCase())?.price > 0));
    if (retry.length) for (const q of await M.quote(retry.map((x) => x.symbol.replace(/-[A-Z]+$/, '-USD')))) found.set(String(q.symbol).toUpperCase(), q);
    for (const x of retry) { const alt = x.symbol.replace(/-[A-Z]+$/, '-USD'); if (found.get(alt)?.price > 0) { x.how = `cripto: se usa ${alt} (no hay cotización en ${x.symbol.split('-')[1]})`; x.symbol = alt; } }
    for (const x of items) {
      const q = x.symbol && found.get(x.symbol.toUpperCase());
      x.ok = !!(q && !q.error && q.price != null);
      if (x.ok) Object.assign(x, { name: q.name, price: q.price, kind: q.kind });
    }
    const ok = items.filter((x) => x.ok);
    if (!a.dryRun) {
      db.tx(() => {
        if (a.replace) db.run('DELETE FROM watchlist WHERE tenant_id = ?', ctx.tenantId);
        ok.forEach((x, i) => db.run('INSERT INTO watchlist (tenant_id, symbol, added_at, section, source) VALUES (?,?,?,?,?) ON CONFLICT (tenant_id, symbol) DO UPDATE SET section = excluded.section, source = excluded.source', ctx.tenantId, x.symbol.toUpperCase(), now() + i, x.section, `tradingview:${x.tv}`));
      });
      events.emit(ctx.tenantId, { type: 'watchlist' });
    }
    return { dryRun: !!a.dryRun, total: items.length, imported: a.dryRun ? 0 : ok.length, missing: items.filter((x) => !x.ok).map((x) => x.tv), items };
  });
  // ---- watchlist CRUD (the MCP and the voice edit it like the user does in Mercados) ----
  const wlSyms = (a) => [...new Set([...(Array.isArray(a.symbols) ? a.symbols : []), ...(a.symbol ? [a.symbol] : [])].map((x) => String(x).trim().toUpperCase()).filter((x) => x && x.length <= 40))].slice(0, 200);
  const wlEvent = (ctx) => events.emit(ctx.tenantId, { type: 'watchlist' });
  tool('watchlist_add', 'Agrega uno o varios símbolos a la watchlist (opcional: en una sección, p. ej. "Oro" o "Tecnología"). Con check: true solo agrega los que tienen precio.', S({ symbol: str('símbolo'), symbols: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'varios símbolos' }, section: str('sección (opcional)'), check: { type: 'boolean', description: 'verificar que tengan precio antes de agregarlos' } }), async (ctx, a) => {
    let list = wlSyms(a);
    if (!list.length) throw httpError(400, 'falta symbol o symbols');
    const missing = [];
    if (a.check) { const q = await M.quote(list); const bad = new Set(q.filter((x) => x.error || x.price == null).map((x) => x.symbol)); missing.push(...list.filter((x) => bad.has(x))); list = list.filter((x) => !bad.has(x)); }
    const section = a.section ? String(a.section).trim().slice(0, 60) : null;
    let added = 0;
    db.tx(() => { for (const sym of list) { const had = db.get('SELECT 1 FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, sym); if (had) { if (section) db.run('UPDATE watchlist SET section = ? WHERE tenant_id = ? AND UPPER(symbol) = ?', section, ctx.tenantId, sym); } else { db.run('INSERT INTO watchlist (tenant_id, symbol, added_at, section, source, pos) VALUES (?,?,?,?,?,(SELECT COALESCE(MAX(pos), 0) + 1 FROM watchlist WHERE tenant_id = ?))', ctx.tenantId, sym, now(), section, ctx.actor === 'usuario' ? 'usuario' : 'ia', ctx.tenantId); added++; } } });
    wlEvent(ctx);
    return { ok: true, added, already: list.length - added, missing };
  });
  tool('watchlist_update', 'Edita un símbolo de la watchlist: cambiarlo de sección (section; vacío lo deja sin sección), renombrar una sección completa (renameSection + section nueva) o cambiar el símbolo por otro (newSymbol).', S({ symbol: str('símbolo a editar'), section: str('sección nueva'), newSymbol: str('símbolo nuevo'), renameSection: str('sección a renombrar (todas sus filas)') }), (ctx, a) => {
    if (a.renameSection != null) {
      const r = db.run('UPDATE watchlist SET section = ? WHERE tenant_id = ? AND section = ?', String(a.section || '').trim().slice(0, 60) || null, ctx.tenantId, String(a.renameSection));
      wlEvent(ctx); return { ok: true, changed: r.changes };
    }
    const sym = String(a.symbol || '').trim().toUpperCase();
    if (!db.get('SELECT 1 FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, sym)) throw httpError(404, `${sym} no está en la watchlist`);
    if (a.section !== undefined) db.run('UPDATE watchlist SET section = ? WHERE tenant_id = ? AND UPPER(symbol) = ?', String(a.section || '').trim().slice(0, 60) || null, ctx.tenantId, sym);
    if (a.newSymbol) {
      const ns = String(a.newSymbol).trim().toUpperCase();
      if (db.get('SELECT 1 FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, ns)) throw httpError(409, `${ns} ya está en la watchlist`);
      db.run('UPDATE watchlist SET symbol = ? WHERE tenant_id = ? AND UPPER(symbol) = ?', ns, ctx.tenantId, sym);
    }
    wlEvent(ctx);
    return { ok: true };
  });
  tool('watchlist_remove', 'Quita uno o varios símbolos de la watchlist, o una sección completa (section).', S({ symbol: str('símbolo'), symbols: { type: 'array', items: { type: 'string' }, maxItems: 200 }, section: str('quitar toda esta sección') }), (ctx, a) => {
    let removed = 0;
    if (a.section) removed += db.run('DELETE FROM watchlist WHERE tenant_id = ? AND section = ?', ctx.tenantId, String(a.section)).changes;
    for (const sym of wlSyms(a)) removed += db.run('DELETE FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, sym).changes;
    if (!a.section && !wlSyms(a).length) throw httpError(400, 'falta symbol, symbols o section');
    wlEvent(ctx);
    return { ok: true, removed };
  });
  /** Writes positions 1..n: `first` in that order, then everything else in its current order. */
  const wlOrder = (ctx, first) => {
    const cur = db.all('SELECT symbol FROM watchlist WHERE tenant_id = ? ORDER BY pos IS NULL, pos, added_at', ctx.tenantId).map((r) => r.symbol);
    const want = first.map((x) => cur.find((c) => c.toUpperCase() === x)).filter(Boolean);
    const order = [...new Set([...want, ...cur])];
    db.tx(() => order.forEach((sym, i) => db.run('UPDATE watchlist SET pos = ? WHERE tenant_id = ? AND symbol = ?', i + 1, ctx.tenantId, sym)));
    wlEvent(ctx);
    return order;
  };
  tool('watchlist_reorder', 'Ordena la watchlist a mano: symbols en el orden deseado (los que no pongas quedan después, en su orden actual). Para mover uno solo: symbol + position (1 = primero) o before/after otro símbolo.', S({ symbols: { type: 'array', items: { type: 'string' }, maxItems: 500, description: 'orden deseado' }, symbol: str('símbolo a mover'), position: numb('posición nueva (1 = primero)'), before: str('ponerlo antes de este símbolo'), after: str('ponerlo después de este símbolo') }), (ctx, a) => {
    if (Array.isArray(a.symbols) && a.symbols.length) return { ok: true, order: wlOrder(ctx, a.symbols.map((x) => String(x).trim().toUpperCase())) };
    const sym = String(a.symbol || '').trim().toUpperCase();
    const cur = db.all('SELECT symbol FROM watchlist WHERE tenant_id = ? ORDER BY pos IS NULL, pos, added_at', ctx.tenantId).map((r) => r.symbol.toUpperCase());
    if (!cur.includes(sym)) throw httpError(404, `${sym || 'ese símbolo'} no está en la watchlist`);
    const rest = cur.filter((x) => x !== sym);
    let at = rest.length;
    if (a.position != null) at = Math.max(0, Math.min(rest.length, Math.round(Number(a.position)) - 1));
    else if (a.before || a.after) { const ref = String(a.before || a.after).trim().toUpperCase(); const k = rest.indexOf(ref); if (k < 0) throw httpError(404, `${ref} no está en la watchlist`); at = a.before ? k : k + 1; }
    else throw httpError(400, 'falta symbols, o symbol con position / before / after');
    rest.splice(at, 0, sym);
    return { ok: true, order: wlOrder(ctx, rest) };
  });
  tool('watchlist_sort', 'Ordena la watchlist (y guarda ese orden) por symbol (A-Z), changePct (cambio del día), price o section. desc: true para de mayor a menor.', S({ by: str('symbol | changePct | price | section', { enum: ['symbol', 'changePct', 'price', 'section'] }), desc: { type: 'boolean', description: 'de mayor a menor (Z-A)' } }, ['by']), async (ctx, a) => {
    const rows = db.all('SELECT symbol, section FROM watchlist WHERE tenant_id = ? ORDER BY pos IS NULL, pos, added_at', ctx.tenantId);
    let vals = new Map(rows.map((r) => [r.symbol, a.by === 'section' ? r.section || '' : r.symbol]));
    if (a.by === 'changePct' || a.by === 'price') {
      const q = [];
      for (let i = 0; i < rows.length; i += 40) q.push(...(await M.quote(rows.slice(i, i + 40).map((r) => r.symbol))));
      const by = new Map(q.map((x) => [String(x.symbol).toUpperCase(), x[a.by]]));
      vals = new Map(rows.map((r) => [r.symbol, by.get(r.symbol.toUpperCase())]));
    }
    const dir = a.desc ? -1 : 1;
    const sorted = rows.map((r) => r.symbol).sort((x, y) => {
      const u = vals.get(x), v = vals.get(y);
      if (u == null && v == null) return 0; if (u == null) return 1; if (v == null) return -1; // no data at the end
      return (typeof u === 'number' ? u - v : String(u).localeCompare(String(v), 'es')) * dir;
    });
    return { ok: true, order: wlOrder(ctx, sorted.map((x) => x.toUpperCase())) };
  });
  tool('watchlist_clear', 'Vacía la watchlist completa. Pide confirm: true.', S({ confirm: { type: 'boolean', description: 'true para confirmar' } }, ['confirm']), (ctx, a) => {
    if (a.confirm !== true) throw httpError(400, 'confirma con confirm: true');
    const r = db.run('DELETE FROM watchlist WHERE tenant_id = ?', ctx.tenantId);
    wlEvent(ctx);
    return { ok: true, removed: r.changes };
  }, { destructiveHint: true });

  // ---- simulator ----
  const orderSchema = {
    symbol: str('símbolo: acción, ETF, GC=F, BTC-USD, EURUSD=X, opción OCC (AAPL261218C00200000) o PM:<slug>[:NO]'),
    side: str('buy | sell', { enum: ['buy', 'sell'] }), qty: numb('cantidad (acciones, unidades, contratos o acciones del resultado)'),
    type: str('market | limit | stop', { enum: ['market', 'limit', 'stop'], default: 'market' }), limitPrice: numb('precio límite'), stopPrice: numb('precio de activación'),
    stopLoss: numb('stop-loss (cierra la posición si el precio llega aquí)'), takeProfit: numb('objetivo (cierra con ganancia aquí)'), note: str('por qué entras: el coach lo usa al revisar'),
  };
  tool('sim_portfolio', 'Cuenta del simulador (empieza con 1,000,000 USD): efectivo, valor, posiciones con P&L y estadísticas.', S(), (ctx) => sim.portfolio(ctx), RO);
  tool('sim_preview', 'Explica una orden antes de mandarla: costo, comisión, cuánto pierdes si salta el stop y qué reglas tuyas rompe.', S(orderSchema, ['symbol', 'side', 'qty']), (ctx, a) => sim.preview(ctx, a), RO);
  tool('sim_order', 'Manda una orden al simulador (dinero ficticio). Market se ejecuta ya; limit/stop quedan esperando. Con stopLoss/takeProfit crea las órdenes de salida.', S({ ...orderSchema, override: { type: 'boolean', description: 'ignorar reglas en modo bloqueo' } }, ['symbol', 'side', 'qty']), async (ctx, a) => { const r = await sim.place(ctx, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_orders', 'Órdenes del simulador (todas o por estado: open, filled, cancelled, rejected).', S({ status: str('estado', { enum: ['open', 'filled', 'cancelled', 'rejected'] }) }), (ctx, a) => sim.orders(ctx, { status: a.status }), RO);
  tool('sim_cancel', 'Cancela una orden abierta del simulador.', S({ id: str('id de la orden') }, ['id']), (ctx, a) => sim.cancel(ctx, a.id));
  tool('sim_trades', 'Operaciones cerradas con su P&L, contexto de entrada/salida y revisión del coach.', S({ limit: numb('máximo', { default: 50 }) }), (ctx, a) => sim.trades(ctx, Math.min(500, a.limit || 50)), RO);
  tool('sim_ledger', 'Registro de efectivo del simulador: cada movimiento (apertura, compras, ventas, comisiones, depósitos, retiros, reinicios, liquidaciones) con el saldo después de cada uno.', S({ limit: numb('máximo', { default: 100 }), kind: str('filtrar por tipo (compra, venta, deposito, retiro…)') }), (ctx, a) => sim.ledger(ctx, { limit: Math.min(1000, a.limit || 100), kind: a.kind }), RO);
  tool('sim_cash', 'Deposita o retira dinero ficticio del simulador. También ajusta el capital inicial, así el P&L no se infla.', S({ action: str('deposit | withdraw', { enum: ['deposit', 'withdraw'] }), amount: numb('monto en USD'), note: str('nota (opcional)') }, ['action', 'amount']), async (ctx, a) => { const r = sim.cashMove(ctx, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_modify', 'Mueve una orden abierta del simulador (límite, stop, stop-loss u objetivo): nuevo precio y/o cantidad. Es lo que pasa al arrastrar su línea en la gráfica.', S({ id: str('id de la orden'), price: numb('nuevo precio'), qty: numb('nueva cantidad'), note: str('nombre o nota de la orden') }, ['id']), async (ctx, a) => { const r = await sim.modify(ctx, a.id, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_bracket', 'Pone, mueve o quita el stop-loss y el objetivo de una posición abierta (null o vacío lo quita).', S({ symbol: str('símbolo de la posición'), stopLoss: { type: ['number', 'null'], description: 'precio del stop-loss' }, takeProfit: { type: ['number', 'null'], description: 'precio del objetivo' } }, ['symbol']), async (ctx, a) => { const r = await sim.bracket(ctx, a.symbol, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_equity', 'Curva de capital del simulador.', S(), (ctx) => sim.equityCurve(ctx), RO);
  tool('sim_reset', 'Reinicia el simulador a 1,000,000 USD: cierra posiciones y cancela órdenes. El historial de operaciones y lecciones se conserva.', S({ confirm: { type: 'boolean', description: 'true para confirmar' } }, ['confirm']), (ctx, a) => { if (a.confirm !== true) throw httpError(400, 'confirma con confirm: true'); return sim.reset(ctx); }, { destructiveHint: true });

  // ---- algorithms ----
  tool('backtest_list', 'Estrategias disponibles para backtest, con parámetros y explicación.', S(), () => BT.list(), RO);
  tool('backtest_run', 'Backtest de una estrategia en un símbolo con 1,000,000 USD, comisiones y deslizamiento. Devuelve métricas (CAGR, Sharpe, drawdown, % aciertos, profit factor), operaciones y curva.', S({ symbol: str('símbolo'), strategy: str('clave de estrategia (backtest_list)'), interval: str('intervalo', { default: '1d' }), range: str('rango, p. ej. 5y'), params: { type: 'object', description: 'parámetros de la estrategia' }, commissionBps: numb('comisión por lado en puntos base (por defecto según el activo)'), slippageBps: numb('deslizamiento por lado en puntos base') }, ['symbol', 'strategy']), async (ctx, a) => {
    const c = await M.candles(a.symbol, a.interval || (BT.STRATEGIES[a.strategy]?.intraday ? '1h' : '1d'), a.range || (BT.STRATEGIES[a.strategy]?.intraday ? '2y' : '10y'));
    const r = BT.run(c.candles, { strategy: a.strategy, params: a.params, ...costs(c.kind, a) });
    const bid = id('b_');
    db.run('INSERT INTO backtests (id, tenant_id, strategy, symbol, params, summary, created_at) VALUES (?,?,?,?,?,?,?)', bid, ctx.tenantId, a.strategy, c.symbol, json(r.params), json(r.metrics), now());
    return { id: bid, symbol: c.symbol, interval: c.interval, ...r, trades: r.trades.slice(-300), curve: thin(r.curve, 600) };
  });
  tool('backtest_optimize', 'Optimiza los parámetros de una estrategia (walk-forward: 70% para ajustar, 30% para probar) y dice si hay sobreajuste.', S({ symbol: str('símbolo'), strategy: str('estrategia'), interval: str('intervalo'), range: str('rango'), metric: str('sharpe | totalReturnPct | profitFactor', { default: 'sharpe' }) }, ['symbol', 'strategy']), async (_, a) => {
    const c = await M.candles(a.symbol, a.interval || (BT.STRATEGIES[a.strategy]?.intraday ? '1h' : '1d'), a.range || (BT.STRATEGIES[a.strategy]?.intraday ? '2y' : '10y'));
    return { symbol: c.symbol, ...BT.optimize(c.candles, { strategy: a.strategy, metric: a.metric || 'sharpe', ...costs(c.kind, a) }) };
  }, RO);
  tool('backtest_history', 'Backtests que ha corrido la organización.', S(), (ctx) => db.all('SELECT * FROM backtests WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50', ctx.tenantId).map((b) => ({ ...b, params: parse(b.params), summary: parse(b.summary) })), RO);

  // ---- coach ----
  tool('coach_lessons', 'Lecciones que el coach sacó de las operaciones cerradas.', S(), (ctx) => coach.lessons(ctx), RO);
  tool('coach_rules', 'Reglas activas del trader (las pone el usuario o las ajusta el coach con sus resultados).', S(), (ctx) => coach.rules(ctx), RO);
  tool('coach_learn', 'El coach revisa todo el historial, encuentra en qué condiciones pierde dinero el trader y ajusta sus reglas.', S(), (ctx) => coach.learn(ctx));
  tool('coach_set_rule', 'Crea o cambia una regla. Claves: requireStop {on}, maxRiskPct {value}, maxPositionPct {value}, trendFilter {on}, avoidOverbought {on}, blockedHours {hours:[UTC]}, blockedKinds {kinds:[]}. mode: warn (avisa) o block (impide la orden).', S({ key: str('clave', { enum: ['requireStop', 'maxRiskPct', 'maxPositionPct', 'trendFilter', 'avoidOverbought', 'blockedHours', 'blockedKinds'] }), value: { type: 'object', description: 'valor de la regla, con mode' }, reason: str('por qué') }, ['key', 'value']), (ctx, a) => coach.setRule(ctx, a.key, a.value, a.reason || 'puesta por el usuario') || { unchanged: true });
  tool('coach_remove_rule', 'Quita una regla.', S({ key: str('clave') }, ['key']), (ctx, a) => coach.removeRule(ctx, a.key));

  // ---- learning ----
  tool('learn_glossary', 'Glosario de trading explicado para novatos. Sin q, todo el glosario.', S({ q: str('término (opcional)') }), (_, a) => (a.q ? L.term(a.q) || { error: 'no está en el glosario' } : Object.entries(L.GLOSSARY).map(([term, text]) => ({ term, text }))), RO);
  tool('learn_path', 'Ruta de aprendizaje de novato a pro, con una práctica dentro de la app en cada paso.', S(), (ctx) => ({ level: level(ctx), steps: L.PATH }), RO);
  tool('tutor_ask', 'Pregunta libre al tutor de trading; usa las memorias y la cuenta del usuario.', S({ question: str('pregunta') }, ['question']), async (ctx, a) => L.askTutor({ question: a.question, level: level(ctx), profile: brain.profile(ctx), portfolio: await sim.portfolio(ctx).catch(() => null) }), RO);

  // ---- second brain ----
  tool('brain_list', 'Notas del segundo cerebro.', S(), (ctx) => brain.list(ctx), RO);
  tool('brain_read', 'Lee una nota (con enlaces y backlinks).', S({ path: str('ruta, p. ej. Diario.md o estrategias/oro.md') }, ['path']), (ctx, a) => brain.read(ctx, a.path), RO);
  tool('brain_write', 'Crea o reemplaza una nota markdown. Usa [[enlaces]] a otras notas y #etiquetas.', S({ path: str('ruta'), body: str('contenido markdown') }, ['path', 'body']), (ctx, a) => { const r = brain.write(ctx, a.path, a.body); events.emit(ctx.tenantId, { type: 'brain' }); return r; });
  tool('brain_append', 'Agrega texto al final de una nota (la crea si no existe).', S({ path: str('ruta'), text: str('texto') }, ['path', 'text']), (ctx, a) => { const r = brain.append(ctx, a.path, a.text); events.emit(ctx.tenantId, { type: 'brain' }); return r; });
  tool('brain_search', 'Busca en las notas.', S({ q: str('texto') }, ['q']), (ctx, a) => brain.search(ctx, a.q), RO);
  tool('brain_graph', 'Grafo de notas y enlaces.', S(), (ctx) => brain.graph(ctx), RO);
  tool('brain_map', 'Mapa completo del segundo cerebro para dibujarlo: notas, memorias, lecciones del coach, reglas, símbolos que sigues o tienes, y estrategias probadas, con sus enlaces.', S(), (ctx) => brainMap(db, brain, ctx), RO);
  tool('brain_delete', 'Borra una nota.', S({ path: str('ruta') }, ['path']), (ctx, a) => brain.remove(ctx, a.path), { destructiveHint: true });
  tool('memory_add', 'Guarda una memoria corta sobre el trader (hecho, preferencia, leccion, objetivo o regla). El tutor y el coach las leen.', S({ text: str('memoria'), kind: str('tipo', { enum: ['hecho', 'preferencia', 'leccion', 'objetivo', 'regla'] }) }, ['text']), (ctx, a) => brain.remember(ctx, { kind: a.kind, text: a.text, source: ctx.via === 'token' ? 'agente' : 'usuario' }));
  tool('memory_list', 'Memorias guardadas.', S({ kind: str('tipo (opcional)') }), (ctx, a) => brain.memories(ctx, { kind: a.kind }), RO);
  tool('memory_forget', 'Borra una memoria.', S({ id: str('id') }, ['id']), (ctx, a) => brain.forget(ctx, a.id));
  // several brains (versions or approaches); notes and memories are always those of the brain in use
  const brainChanged = (ctx, r) => { events.emit(ctx.tenantId, { type: 'brain', brains: true }); return r; };
  tool('brain_brains', 'Cerebros de la organización (versiones o enfoques) con su estatus (activo, pausado, archivado), cuál está en uso, cuántas notas y memorias tiene y cuándo cambió.', S(), (ctx) => brain.brains(ctx), RO);
  tool('brain_use', 'Cambia el cerebro en uso: desde ahí leen y escriben el tutor, el coach y la voz. Usar uno pausado o archivado lo reactiva.', S({ id: str('id del cerebro (de brain_brains)') }, ['id']), (ctx, a) => brainChanged(ctx, brain.useBrain(ctx, a.id)));
  tool('brain_create', 'Crea otro cerebro y lo pone en uso. from: semilla (glosario, ruta y estrategias), vacio (solo las notas de inicio) o copia (copia del cerebro en uso, para hacer una versión).', S({ name: str('nombre'), from: str('origen', { enum: ['semilla', 'vacio', 'copia'], default: 'semilla' }) }, ['name']), (ctx, a) => brainChanged(ctx, brain.createBrain(ctx, { name: a.name, from: a.from })));
  tool('brain_update', 'Renombra un cerebro o cambia su estatus (activo, pausado, archivado). El que está en uso no se puede pausar ni archivar.', S({ id: str('id del cerebro'), name: str('nombre nuevo (opcional)'), status: str('estatus (opcional)', { enum: ['activo', 'pausado', 'archivado'] }) }, ['id']), (ctx, a) => brainChanged(ctx, brain.updateBrain(ctx, a.id, { name: a.name, status: a.status })));

  // ---- connectors ----
  tool('connectors_list', 'Brókers y datos de México y EE.UU.: cuáles se conectan por API, cuáles se importan por CSV, cuáles tienen API pendiente de integrar y cuáles requieren convenio; y cuáles están conectados.', S(), (ctx) => connectors.list(ctx), RO);
  tool('broker_account', 'Cuenta real o paper en un bróker conectado (o las posiciones importadas por CSV de una casa de bolsa): efectivo, valor y posiciones.', S({ kind: str('clave del bróker (connectors_list)') }, ['kind']), (ctx, a) => connectors.account(ctx, a.kind), RO);
  tool('broker_order', 'Manda una orden a un bróker conectado (Alpaca, Interactive Brokers, Schwab, Bitso). En conexiones reales exige confirm: true y SOLO debe usarse si el usuario confirmó la orden exacta. Bitso: symbol como btc_mxn.', S({ kind: str('alpaca | ibkr | schwab | bitso', { enum: ['alpaca', 'ibkr', 'schwab', 'bitso'] }), symbol: str('símbolo'), side: str('buy | sell', { enum: ['buy', 'sell'] }), qty: numb('cantidad'), type: str('market | limit | stop'), limitPrice: numb('límite'), stopPrice: numb('stop'), stopLoss: numb('stop-loss'), takeProfit: numb('objetivo'), confirm: { type: 'boolean' } }, ['kind', 'symbol', 'side', 'qty']), (ctx, a) => (owner(ctx), 0) || connectors.order(ctx, a.kind, a), { destructiveHint: true });
  tool('broker_orders', 'Órdenes abiertas en un bróker conectado.', S({ kind: str('alpaca | ibkr | schwab | bitso', { enum: ['alpaca', 'ibkr', 'schwab', 'bitso'] }) }, ['kind']), (ctx, a) => connectors.openOrders(ctx, a.kind), RO);
  tool('broker_cancel', 'Cancela una orden en un bróker conectado. En conexiones reales exige confirm: true y SOLO si el usuario lo confirmó.', S({ kind: str('alpaca | ibkr | schwab | bitso', { enum: ['alpaca', 'ibkr', 'schwab', 'bitso'] }), id: str('id de la orden'), confirm: { type: 'boolean' } }, ['kind', 'id']), (ctx, a) => (owner(ctx), 0) || connectors.cancelOrder(ctx, a.kind, a.id, a), { destructiveHint: true });
  tool('gbm_import', 'Importa las posiciones de GBM+ desde el CSV que se descarga en GBM+ (columnas Emisora, Títulos, Costo promedio).', S({ csv: str('contenido del CSV') }, ['csv']), (ctx, a) => connectors.importGbm(ctx, a.csv));
  tool('broker_import', 'Importa las posiciones de una casa de bolsa sin API (GBM+, Actinver, Monex, Finamex, Banorte, Kuspit, Bursanet, Vector) desde su CSV.', S({ kind: str('clave del bróker'), csv: str('contenido del CSV'), market: str('mx (agrega .MX) | us', { enum: ['mx', 'us'] }) }, ['kind', 'csv']), (ctx, a) => (owner(ctx), 0) || connectors.importStatement(ctx, a.kind, a.csv, { market: a.market }));
  tool('bloomberg_reference', 'Datos de referencia de Bloomberg (BLPAPI) por el puente configurado.', S({ securities: { type: 'array', items: { type: 'string' } }, fields: { type: 'array', items: { type: 'string' } } }, ['securities']), (ctx, a) => connectors.bloomberg(ctx, a), RO);
  tool('mcp_servers_list', 'Servidores MCP externos conectados a la organización.', S(), (ctx) => mcp.list(ctx), RO);
  tool('mcp_server_tools', 'Herramientas que ofrece un servidor MCP conectado.', S({ name: str('nombre del servidor') }, ['name']), (ctx, a) => mcp.tools(ctx, a.name), RO);
  tool('mcp_server_call', 'Llama una herramienta de un servidor MCP conectado.', S({ name: str('servidor'), tool: str('herramienta'), arguments: { type: 'object' } }, ['name', 'tool']), (ctx, a) => (owner(ctx), 0) || mcp.callTool(ctx, a.name, a.tool, a.arguments || {}));

  // ---- references ----
  tool('repos_catalog', 'Los mejores repos de GitHub para analizar mercados, con para qué sirve cada uno y avisos de seguridad.', S(), () => ({ repos: CATALOG, warning: WARNINGS, kronosInstalled: kronosReady() }), RO);

  // ---- interface (moves the open web app of this organization) ----
  tool('ui_open', `Cambia la pestaña de la app abierta en el navegador del usuario. Pestañas: ${TABS.join(', ')}. Con symbol abre ese símbolo (gráfica, noticias, simulador).`, S({ tab: str('pestaña', { enum: TABS }), symbol: str('símbolo (opcional)'), interval: str('intervalo (opcional)') }, ['tab']), (ctx, a) => app.ui.request(ctx, 'open', a), RO);
  const pt = { type: 'object', properties: { time: str('fecha u hora: "2026-10-01", "2026-10-01T14:30:00Z" o segundos unix'), bar: numb('vela relativa en vez de time: 0 = la última, -20 = hace 20 velas, 5 = cinco velas en el futuro'), price: numb('precio (si falta, el cierre de esa vela)') }, additionalProperties: false };
  tool('chart_control', 'Maneja TODA la gráfica abierta del usuario, como sus menús y su barra izquierda (estilo TradingView). Todo opcional; manda solo lo que cambias. symbol/interval/type (candles, ha = Heikin Ashi, bars, line, area, baseline); indicators {clave: true/false} o indicator + on (claves: vol, sma20, sma50, sma200, ema9, ema21, bb, vwap, keltner, ichimoku, supertrend, psar, pivots, rsi, macd, stochrsi, adx, atr, obv, cci, wr, mfi, levels, signals, mine); clearIndicators; scale normal|log|percent|indexed; invert, autoScale, reset (restablecer vista), zoom in|out, bars (ver las últimas N velas); crosshair normal|magnet|magnet_ohlc|hidden; grid, watermark, timeVisible, lastValue, priceLine; cursor cross|dot|arrow|eraser; tool (deja lista una herramienta de dibujo para que el usuario haga los clics: trend, ray, extended, hline, hray, vline, channel, fib, fibext, pitchfork, rect, ellipse, triangle, zone, brush, position, measure, text, callout); magnet, stayDrawing, lockDrawings, hideDrawings, clearDrawings (con confirm true); drawing {id, action clone|front|back|up|down|lock|unlock}; orderAt {side buy|sell, type limit|stop, price, qty} deja el ticket listo (no manda la orden); fullscreen true/false (solo la gráfica); screenshot (descarga un PNG en su navegador). Responde el estado de la gráfica. Para dibujar tú, usa chart_draw.', S({
    symbol: str('símbolo a abrir antes'), interval: str('intervalo', { enum: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1wk', '1mo'] }), type: str('tipo de gráfica', { enum: ['candles', 'ha', 'bars', 'line', 'area', 'baseline'] }),
    indicators: { type: 'object', additionalProperties: { type: 'boolean' }, description: 'indicadores a prender (true) o apagar (false)' }, indicator: str('un indicador'), on: { type: 'boolean', description: 'prender (true) o apagar (false) `indicator`' }, clearIndicators: { type: 'boolean' },
    scale: str('escala de precios', { enum: ['normal', 'log', 'percent', 'indexed'] }), invert: { type: 'boolean' }, autoScale: { type: 'boolean' }, reset: { type: 'boolean', description: 'restablecer la vista' }, zoom: str('acercar o alejar', { enum: ['in', 'out'] }), bars: numb('ver las últimas N velas'),
    crosshair: str('cruz del cursor', { enum: ['normal', 'magnet', 'magnet_ohlc', 'hidden'] }), grid: { type: 'boolean' }, watermark: { type: 'boolean' }, timeVisible: { type: 'boolean' }, lastValue: { type: 'boolean' }, priceLine: { type: 'boolean' },
    cursor: str('cursor', { enum: ['cross', 'dot', 'arrow', 'eraser'] }), tool: str('herramienta de dibujo a dejar activa'), magnet: { type: 'boolean' }, stayDrawing: { type: 'boolean' }, lockDrawings: { type: 'boolean' }, hideDrawings: { type: 'boolean' }, clearDrawings: { type: 'boolean' }, confirm: { type: 'boolean', description: 'true para borrar todos los dibujos' },
    drawing: { type: 'object', properties: { id: { type: 'string' }, action: { type: 'string', enum: ['clone', 'front', 'back', 'up', 'down', 'lock', 'unlock'] } }, description: 'acción sobre un dibujo (ids en chart_draw list)' },
    orderAt: { type: 'object', properties: { side: { type: 'string', enum: ['buy', 'sell'] }, type: { type: 'string', enum: ['limit', 'stop'] }, price: { type: 'number' }, qty: { type: 'number' } }, description: 'deja listo el ticket con una orden en ese precio' },
    fullscreen: { type: 'boolean', description: 'gráfica en pantalla completa (true) o vista normal (false)' }, screenshot: { type: 'boolean' },
  }), (ctx, a) => {
    if (a.clearDrawings && a.confirm !== true) throw httpError(400, 'para borrar todos los dibujos manda confirm: true (y díselo al usuario antes)');
    return app.ui.request(ctx, 'chart', a);
  }),
  tool('chart_draw', 'Dibuja en la gráfica abierta del usuario, como las herramientas de TradingView, para explicarle con la vista. type: hline (línea horizontal en price: soporte, resistencia, stop), zone (franja entre price y price2), vline (línea vertical en un momento), trend (línea de tendencia entre 2 points), ray (rayo desde el punto 1 pasando por el 2), rect (rectángulo entre 2 points: rango, consolidación), fib (retroceso de Fibonacci del punto 1 al 2), arrow (flecha en una vela, dir up/down), text (nota en un punto), position (posición long/short con entry, stop y target; muestra riesgo y beneficio), extended (línea infinita por 2 points), hray (rayo horizontal a la derecha desde 1 point), channel (canal paralelo: 3 points, el tercero da el ancho), fibext (extensión de Fibonacci: 3 points A-B-C), pitchfork (tridente de Andrews: 3 points), measure (medir entre 2 points; mode price | date | both), callout (globo con text: punto de anclaje y caja), ellipse (2 points), triangle (3 points), brush (trazo libre, hasta 200 points). locked: true lo bloquea para que no se mueva. action: add, update (cambia por id), remove (por id), clear (borra todo) o list (lo dibujado, la última vela y el rango visible con su máximo y mínimo, para escoger precios y fechas). Los precios salen de market_analyze o de list. Con symbol abre esa gráfica primero. Lo dibujado por la IA se marca en azul. Dibuja mientras lo explicas y di qué es cada cosa.', S({
    action: str('add | update | remove | clear | list', { enum: ['add', 'update', 'remove', 'clear', 'list'] }),
    type: str('tipo de dibujo', { enum: ['hline', 'zone', 'vline', 'trend', 'ray', 'rect', 'fib', 'arrow', 'text', 'position', 'extended', 'hray', 'channel', 'fibext', 'pitchfork', 'measure', 'callout', 'ellipse', 'triangle', 'brush'] }),
    mode: str('en measure: price, date o both', { enum: ['price', 'date', 'both'] }), locked: { type: 'boolean', description: 'bloquear el dibujo' },
    id: str('id del dibujo para update/remove; en add, opcional, un nombre corto como "soporte1"'),
    points: { type: 'array', items: pt, maxItems: 200, description: 'puntos: 1 para vline/arrow/text/hray, 2 para trend/ray/rect/fib/extended/measure/ellipse/callout, 3 para channel/fibext/pitchfork/triangle, hasta 200 para brush (en position, inicio y fin opcionales)' },
    price: numb('precio de hline, o piso de zone'), price2: numb('techo de zone'),
    text: str('etiqueta corta que se ve en la gráfica'), color: str('verde, rojo, azul, amarillo, morado, rosa, naranja, blanco, gris o #hex'),
    style: str('solid | dashed | dotted', { enum: ['solid', 'dashed', 'dotted'] }), width: numb('grosor 1 a 5'), textColor: str('color del texto del dibujo (#rrggbb)'), textSize: numb('tamaño del texto, 9 a 24 px'),
    dir: str('flecha: up | down', { enum: ['up', 'down'] }),
    side: str('posición: long | short', { enum: ['long', 'short'] }), entry: numb('entrada de la posición (si falta, el último cierre)'), stop: numb('stop-loss de la posición'), target: numb('objetivo de la posición'),
    symbol: str('símbolo (opcional): abre su gráfica antes de dibujar'), interval: str('intervalo (opcional)'),
  }, ['action']), (ctx, a) => app.ui.request(ctx, 'draw', a));
  // ---- saved charts (the user's catalog in the chart tab) ----
  const ivs = str('intervalo: 1m 5m 15m 30m 1h 1d 1wk 1mo', { enum: ['1m', '5m', '15m', '30m', '1h', '1d', '1wk', '1mo'] });
  const ind = { type: 'object', description: 'indicadores prendidos o apagados, p. ej. { "sma50": true, "rsi": true, "bb": false }. Claves: vol sma20 sma50 sma200 ema9 ema21 bb vwap rsi macd levels signals mine' };
  const brief = (c) => ({ id: c.id, name: c.name, symbol: c.symbol, interval: c.interval, indicators: c.indicators });
  tool('charts_list', 'Catálogo de gráficas guardadas del usuario (panel izquierdo de la pestaña Gráfica): id, nombre, símbolo, intervalo y cuántos dibujos tiene cada una.', S(), (ctx) => app.charts.list(ctx), RO);
  tool('chart_create', 'Guarda una gráfica nueva en el catálogo del usuario con nombre, símbolo, intervalo e indicadores. Para verla, luego chart_open.', S({ name: str('nombre, p. ej. "Oro largo plazo" (si falta, símbolo · intervalo)'), symbol: str('símbolo'), interval: ivs, indicators: ind }, ['symbol']), (ctx, a) => brief(app.charts.create(ctx, a)));
  tool('chart_update', 'Cambia una gráfica guardada: renombrarla, cambiarle símbolo, intervalo o indicadores. id = id o nombre exacto (charts_list). Los dibujos se cambian con chart_draw sobre la gráfica abierta.', S({ id: str('id o nombre de la gráfica'), name: str('nombre nuevo'), symbol: str('símbolo'), interval: ivs, indicators: ind }, ['id']), (ctx, a) => brief(app.charts.update(ctx, a.id, { name: a.name, symbol: a.symbol, interval: a.interval, indicators: a.indicators })));
  tool('chart_delete', 'Borra una gráfica guardada del catálogo, con sus dibujos.', S({ id: str('id o nombre de la gráfica') }, ['id']), (ctx, a) => app.charts.remove(ctx, a.id), { destructiveHint: true });
  tool('chart_open', 'Abre en la pantalla del usuario una gráfica guardada del catálogo (con su símbolo, intervalo, indicadores y dibujos).', S({ id: str('id o nombre de la gráfica') }, ['id']), (ctx, a) => app.ui.request(ctx, 'open', { tab: 'grafica', chart: app.charts.get(ctx, a.id).id }), RO);
  // ---- EN VIVO: the right-hand panel of live video (news and markets streams) ----
  const lv = (ctx, a) => app.ui.request(ctx, 'lives', a);
  tool('lives_list', 'Canales en vivo del usuario (Bloomberg, Yahoo Finance, CNBC, Reuters, Milenio, El Financiero, Kitco, CoinDesk…) con categoría y si transmiten ahora (live, título del programa).', S({ refresh: { type: 'boolean', description: 'volver a revisar quién está al aire' } }), (ctx, a) => app.lives.list(ctx, { refresh: !!a.refresh }), RO);
  tool('lives_show', 'Maneja EN VIVO en la pantalla del usuario. Panel derecho (un video y una lista corta): state open | collapsed (franja, sigue sonando) | hidden; channel = canal a poner. Muro (ventana solo de videos): wall true/false, layout 4 | 6 | 9 | 12, channels = varios canales a la vez. sound = canal que se escucha (los demás se silencian); muted true silencia todo. expand = canal (o true para el elegido) para verlo en grande; expand false lo regresa al muro. width = ancho del panel en px o "normal".', S({ state: str('open | collapsed | hidden', { enum: ['open', 'collapsed', 'hidden'] }), channel: str('canal a poner, p. ej. "Bloomberg" o "Milenio"'), tile: numb('en el muro: recuadro donde ponerlo (1 = primero)'), wall: { type: 'boolean', description: 'abrir (true) o cerrar (false) el muro de videos' }, layout: numb('videos en el muro: 4, 6, 9 o 12'), channels: { type: 'array', items: { type: 'string' }, maxItems: 12, description: 'varios canales para el muro, en orden' }, sound: str('canal que se escucha'), muted: { type: 'boolean', description: 'true silencia todo; false da sonido al video elegido' }, expand: { type: ['string', 'boolean'], description: 'canal a ver en grande (true = el elegido); false = volver al muro' }, width: { type: ['number', 'string'], description: 'ancho del panel EN VIVO en px, o "normal"' } }), async (ctx, a) => {
    const args = { ...a };
    const idOf = (c) => app.lives.get(ctx, c).id;
    if (typeof a.expand === 'string') args.expand = idOf(a.expand);
    if (a.channel) args.channel = idOf(a.channel);
    if (Array.isArray(a.channels)) args.channels = a.channels.map(idOf);
    if (a.sound) { args.soundOn = idOf(a.sound); delete args.sound; }
    if (a.layout != null && ![4, 6, 9, 12].includes(Number(a.layout))) throw httpError(400, 'layout: 4, 6, 9 o 12');
    return lv(ctx, args);
  });
  tool('brain_view', 'Cambia la forma del cerebro 3D en la pantalla del usuario (Inicio y el cerebro chico del menú), como en Panal: brain (Cerebro), panal (Panal, con view 3d o 2d = desde arriba), sun (Sol), saturn (Saturno), milkyway (Vía Láctea, la galaxia), natural (Natural) o trees (Árboles).', S({ shape: str('forma', { enum: ['brain', 'panal', 'sun', 'saturn', 'milkyway', 'natural', 'trees'] }), view: str('solo para panal: 3d o 2d (desde arriba)', { enum: ['3d', '2d'] }) }), (ctx, a) => app.ui.request(ctx, 'brain', a));
  tool('ui_cards', 'Las tarjetas de una pestaña (Cerebros, Conversación, Watchlist, Coach, Lectura de la gráfica…) como el usuario las acomoda: action list (cuáles hay y su estado), collapse (minimizar), expand (abrir), hide (ocultar), show (mostrar), move (to: up, down, top, bottom o la posición 1, 2, 3…) o reset (como venían). card = su título; tab = la pestaña (si falta, la abierta).', S({ action: str('list | collapse | expand | hide | show | move | reset', { enum: ['list', 'collapse', 'expand', 'hide', 'show', 'move', 'reset'] }), card: str('título de la tarjeta, p. ej. "Conversación"'), tab: str('pestaña (inicio, grafica, simulador…)'), to: { type: ['string', 'number'], description: 'para move: up, down, top, bottom o posición 1, 2, 3…' } }, ['action']), (ctx, a) => app.ui.request(ctx, 'cards', a));
  tool('ui_layout', 'Menús laterales en la pantalla del usuario: menu (izquierdo) = "open" (desplegado), "rail" (solo íconos), "hidden" (oculto), "normal" o un ancho en px; lives (panel EN VIVO) en px o "normal" (para abrirlo, plegarlo u ocultarlo usa lives_show).', S({ menu: { type: ['number', 'string'], description: 'open | rail | hidden | normal | px' }, lives: { type: ['number', 'string'], description: 'px o "normal"' } }), (ctx, a) => app.ui.request(ctx, 'layout', a));
  tool('ui_theme', 'Cambia el tema de la app del usuario y lo guarda en su perfil: terminal = modo oscuro (negro y ámbar estilo Bloomberg, el predeterminado), claro = modo claro (mismo estilo con fondo claro) o grafito (gris, dorado y verde).', S({ theme: str('grafito | claro | terminal', { enum: ['grafito', 'claro', 'terminal'] }) }, ['theme']), async (ctx, a) => { const r = app.brand.setTheme(ctx, a.theme); app.events.emitUser(ctx.userId, { type: 'theme', theme: a.theme }, ctx.tenantId); return r; });
  tool('lives_add', 'Agrega un canal de YouTube a los lives del usuario: channel = @usuario, enlace del canal o id UC…; name y category (mercados, noticias, mexico, cripto) opcionales.', S({ channel: str('@usuario, enlace o id del canal de YouTube'), name: str('nombre a mostrar'), category: str('mercados | noticias | mexico | cripto', { enum: ['mercados', 'noticias', 'mexico', 'cripto'] }) }, ['channel']), async (ctx, a) => { const r = await app.lives.add(ctx, a); events.emitUser(ctx.userId, { type: 'lives' }, ctx.tenantId); return r; });
  tool('lives_update', 'Renombra un canal de los lives o le cambia la categoría.', S({ channel: str('nombre o id del canal'), name: str('nombre nuevo'), category: str('mercados | noticias | mexico | cripto', { enum: ['mercados', 'noticias', 'mexico', 'cripto'] }) }, ['channel']), (ctx, a) => { const row = app.lives.get(ctx, a.channel); const r = app.lives.update(ctx, row.id, a); events.emitUser(ctx.userId, { type: 'lives' }, ctx.tenantId); return r; });
  tool('lives_remove', 'Quita un canal de los lives del usuario.', S({ channel: str('nombre o id del canal') }, ['channel']), (ctx, a) => { const r = app.lives.remove(ctx, a.channel); events.emitUser(ctx.userId, { type: 'lives' }, ctx.tenantId); return r; });
  tool('lives_reorder', 'Ordena los canales de los lives: channels en el orden deseado (nombres o ids); los demás quedan después.', S({ channels: { type: 'array', items: { type: 'string' }, maxItems: 100 } }, ['channels']), (ctx, a) => { const ids = a.channels.map((c) => { try { return app.lives.get(ctx, c).id; } catch { return null; } }).filter(Boolean); const r = app.lives.reorder(ctx, ids); events.emitUser(ctx.userId, { type: 'lives' }, ctx.tenantId); return r; });
  tool('ui_notify','Muestra un aviso en la app abierta del usuario.', S({ text: str('texto') }, ['text']), (ctx, a) => ({ ok: true, screens: events.emitUser(ctx.userId, { type: 'toast', text: String(a.text).slice(0, 300) }) }), RO);
  tool('ui_state', 'Lo que el usuario ve ahora en Investal: la pestaña abierta, los títulos de los paneles y TODOS los controles de la pantalla (botones, campos, selectores, sliders, casillas) con su id, etiqueta, valor actual y si son delicados. Úsalo antes de ui_set o ui_click.', S({ all: { type: 'boolean', description: 'incluir controles de la barra lateral y del encabezado' } }), (ctx, a) => app.ui.request(ctx, 'state', a), RO);
  tool('ui_set', 'Cambia el valor de un control de la pantalla: escribe en un campo, elige una opción, mueve un slider o marca una casilla. control = id que dio ui_state.', S({ control: str('id del control (de ui_state)'), value: { type: 'string', description: 'nuevo valor (números y true/false también como texto)' } }, ['control', 'value']), (ctx, a) => app.ui.request(ctx, 'set', a));
  tool('ui_click', 'Pulsa un botón, pestaña o enlace de la pantalla. Los botones delicados (mandar orden, cerrar posición, borrar, desconectar…) piden permiso al usuario.', S({ control: str('id del control (de ui_state)') }, ['control']), (ctx, a) => app.ui.request(ctx, 'click', a));
  tool('ui_scroll', 'Desplaza la pantalla: arriba, abajo, o hasta un control.', S({ to: str('top | bottom | id de un control') }, ['to']), (ctx, a) => app.ui.request(ctx, 'scroll', a), RO);
  tool('ui_highlight', 'Resalta un control o panel para señalárselo al usuario mientras le explicas algo.', S({ control: str('id del control'), text: str('nota corta junto al control (opcional)') }, ['control']), (ctx, a) => app.ui.request(ctx, 'highlight', a), RO);
  // ---- panal-app/1: Panal discovers Investal, drives its screen and answers its permission prompts ----
  const approver = (ctx) => (ctx.via === 'session' && ctx.actor === 'usuario') || ctx.approver === true;
  const mustApprove = (ctx) => { if (!approver(ctx)) throw httpError(403, 'este token no puede aprobar permisos: créalo en Conexiones marcando "puede aprobar permisos (Panal)"'); };
  tool('app_manifest', 'Descubrimiento panal-app/1: qué es Investal, dónde se muestra y qué sabe hacer (pantalla por servidor, aprobaciones).', S(), () => ({
    protocol: 'panal-app/1', name: 'Investal', version: '0.1.0',
    embedUrl: `${(config.publicUrl || `http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`).replace(/\/$/, '')}/`,
    ui: { transport: 'server', ops: ['state', 'open', 'set', 'click', 'scroll', 'highlight', 'notify'], tabs: TABS },
    approvals: true,
    voiceHint: 'Investal: terminal de trading. Gráficas de acciones, ETFs, oro, divisas, cripto y Polymarket con análisis explicado; noticias; simulador con 1,000,000 USD; backtests; coach que aprende de tus operaciones; tutor; cerebro de notas y memorias. Para mostrarle algo al usuario usa ui_open (pestañas en ui.tabs) y ui_state antes de ui_set/ui_click.',
  }), RO);
  tool('permissions_list', 'Permisos de la IA del usuario: cada acción con su nivel (write, sensitive, critical), su valor (ask, allow, deny) y si admite "permitir siempre".', S(), (ctx) => app.perms.list(ctx).map(({ key, label, level, value, canAllowAlways }) => ({ key, label, level, value, canAllowAlways })), RO);
  tool('approvals_pending', 'Solicitudes de permiso que esperan respuesta del usuario ahora mismo (de la voz, de agentes MCP o de Panal).', S(), (ctx) => { if (ctx.approver) app.perms.approverPolled(ctx); return app.perms.pendingFor(ctx); }, RO);
  tool('permission_set', 'Cambia un permiso del usuario (ask, allow, deny). Solo con un token aprobador; las acciones críticas no admiten allow.', S({ key: str('clave del permiso (permissions_list)'), value: str('ask | allow | deny', { enum: ['ask', 'allow', 'deny'] }) }, ['key', 'value']), (ctx, a) => {
    mustApprove(ctx);
    // loosening (allow) only when Panal says the person did it; an agent behind the token can only tighten
    if (a.value === 'allow' && ctx.panal?.actor !== 'usuario') throw httpError(403, 'solo el usuario (en Panal o en la web) puede poner un permiso en "permitir"; un agente solo puede poner ask o deny');
    const r = app.perms.set(ctx, a.key, a.value);
    app.activity.log({ ...ctx, actor: 'usuario' }, { kind: 'permiso', action: a.key, detail: { cambio: a.value, desde: ctx.via }, result: 'ok' });
    return r;
  });
  tool('approval_decide', 'Responde una solicitud de permiso pendiente: once (una vez), always (siempre) o deny. via = click si el usuario pulsó, voice si lo dijo en voz alta. Las críticas no aceptan voice ni always. Solo con un token aprobador.', S({ id: str('id de approvals_pending'), decision: str('once | always | deny', { enum: ['once', 'always', 'deny'] }), via: str('click | voice', { enum: ['click', 'voice'] }) }, ['id', 'decision', 'via']), (ctx, a) => { mustApprove(ctx); return app.perms.decide(ctx, a.id, a.decision, { via: a.via || 'click' }); });
  tool('activity_log', 'Bitácora de lo que pasó en Investal: quién hizo qué (usuario, ia-voz, ia-mcp), cuándo y con qué resultado.', S({ actor: str('usuario | ia | ia-voz | ia-mcp'), kind: str('tool | ui | nav | permiso | sesion'), q: str('buscar'), limit: numb('máximo', { default: 50 }) }), (ctx, a) => app.activity.list(ctx, { ...a, limit: Math.min(200, a.limit || 50) }), RO);

  return T;
}
/** Real-money accounts and outside servers belong to the owner of the organization. */
function owner(ctx) { if (ctx.role !== 'owner') throw httpError(403, 'solo el dueño de la organización puede hacer esto con el bróker o servidores conectados'); }

function brainMap(db, brain, ctx) {
  const g = brain.graph(ctx);
  const FOLDER = { glosario: 'glosario', ruta: 'ruta', estrategias: 'estrategias' };
  const nodes = g.nodes.map((n) => ({ id: n.id, name: n.name, group: FOLDER[n.id.split('/')[0]] && n.id.includes('/') ? FOLDER[n.id.split('/')[0]] : 'notas' }));
  const links = g.links.map((l) => ({ source: l.source, target: l.target }));
  const have = new Set(nodes.map((n) => n.id));
  const add = (id, name, group, ...to) => {
    if (!have.has(id)) { nodes.push({ id, name: String(name).slice(0, 60), group }); have.add(id); }
    for (const t of to) if (t && have.has(t) && t !== id) links.push({ source: id, target: t });
  };
  const hub = (file) => (have.has(file) ? file : null);
  const sym = (s) => { add(`sym:${s}`, s, 'mercado', hub('Watchlist.md')); return `sym:${s}`; };
  for (const w of db.all('SELECT symbol FROM watchlist WHERE tenant_id = ?', ctx.tenantId)) sym(w.symbol);
  const acct = db.get('SELECT id FROM accounts WHERE tenant_id = ?', ctx.tenantId);
  if (acct) {
    add('hub:sim', 'Simulador', 'simulador', hub('Inicio.md'));
    for (const p of db.all('SELECT symbol FROM positions WHERE account_id = ?', acct.id)) links.push({ source: sym(p.symbol.split(':').slice(0, 2).join(':')), target: 'hub:sim' });
  }
  for (const m of brain.memories(ctx, { limit: 150 })) add(`mem:${m.id}`, m.text, 'memorias', hub('Inicio.md'));
  for (const l of db.all('SELECT l.id, l.title, t.symbol FROM lessons l LEFT JOIN trades t ON t.id = l.trade_id WHERE l.tenant_id = ? ORDER BY l.created_at DESC LIMIT 150', ctx.tenantId)) add(`les:${l.id}`, l.title, 'lecciones', hub('Lecciones.md'), l.symbol ? sym(l.symbol.split(':').slice(0, 2).join(':')) : null);
  for (const r of db.all('SELECT key FROM rules WHERE tenant_id = ?', ctx.tenantId)) add(`rule:${r.key}`, r.key, 'reglas', hub('Mis reglas.md'));
  for (const b of db.all('SELECT DISTINCT strategy, symbol FROM backtests WHERE tenant_id = ? LIMIT 100', ctx.tenantId)) add(`bt:${b.strategy}:${b.symbol}`, `${b.strategy} · ${b.symbol}`, 'algoritmos', sym(b.symbol));
  const cur = brain.current(ctx);
  return { nodes, links, brain: { id: cur, name: db.get('SELECT name FROM brains WHERE tenant_id = ? AND id = ?', ctx.tenantId, cur)?.name || 'Principal' } };
}

// realistic default costs per side, in basis points, by asset class
const COSTS = { fx: [0.5, 0.5], crypto: [10, 5], commodity: [1, 2], future: [1, 2], bond: [1, 1], fund: [0, 0], etf: [1, 1], stock: [1, 2], index: [1, 2], polymarket: [0, 50] };
function costs(kind, a) {
  const [c, s] = COSTS[kind] || [1, 2];
  return { commissionBps: a.commissionBps ?? c, slippageBps: a.slippageBps ?? s };
}

function thin(curve, max) {
  if (curve.length <= max) return curve;
  const step = curve.length / max;
  const out = [];
  for (let i = 0; i < max; i++) out.push(curve[Math.floor(i * step)]);
  out.push(curve.at(-1));
  return out;
}
