// v1's tool list, trimmed to the tools v2 serves (see PORTED in src/app.js). In v2 the framework
// serves them at POST /api/tools/<name>, over MCP at /mcp and to the voice. Each handler gets the
// caller's context ({ userId, tenantId, role }) so every tool is scoped to one organization.
import * as M from './market.js';
import * as O from './options.js';
import * as I from './instruments.js';
import * as BT from './backtest.js';
import * as L from './learn.js';
import { analyze } from './analysis.js';
import { news, FEEDS } from './news.js';
import { CATALOG, WARNINGS, kronosReady } from './repos.js';
import { parseWatchlist } from './tvwatchlist.js';
import { id, now, json, parse } from './db.js';
import { httpError } from './auth.js';

const S = (props = {}, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const numb = (description, extra = {}) => ({ type: 'number', description, ...extra });
const RO = { readOnlyHint: true };

export function buildTools(app) {
  const { db, auth, sim, coach, brain, events } = app;
  const level = (ctx) => db.get('SELECT level FROM users WHERE id = ?', ctx.userId)?.level || 'beginner';
  const T = [];
  const tool = (name, description, inputSchema, handler, annotations) => T.push({ name, description, inputSchema, handler, annotations });

  // ---- account ----
  tool('user_set_level', 'Changes the user\'s level, which sets how much the tutor explains: beginner, intermediate or pro.', S({ level: str('beginner | intermediate | pro', { enum: ['beginner', 'intermediate', 'pro'] }) }, ['level']), (ctx, a) => { auth.setLevel(ctx, a.level); return { ok: true, level: a.level }; });

  // ---- market data ----
  tool('market_quote', 'Current price and day change of one or more symbols (stocks, ETFs, indices ^GSPC, gold GC=F, currencies USDMXN=X, crypto BTC-USD, Polymarket PM:<slug>). Each one carries its currency (currency, currencyName) and priceText ("54.30 MXN"): always say the currency when answering.', S({ symbols: { type: 'array', items: { type: 'string' }, description: 'symbols' } }, ['symbols']), (_, a) => M.quote(a.symbols), RO);
  tool('market_candles', 'OHLCV candles of a symbol. interval: 1m 5m 15m 30m 1h 1d 1wk 1mo. range (optional): 1d 5d 1mo 3mo 6mo 1y 2y 5y 10y max.', S({ symbol: str('symbol'), interval: str('interval', { default: '1d' }), range: str('range') }, ['symbol']), async (_, a) => { const c = await M.candles(a.symbol, a.interval || '1d', a.range); return { ...c, candles: c.candles.slice(-3000) }; }, RO);
  tool('market_search', 'Searches symbols by name or ticker across all exchanges.', S({ q: str('text') }, ['q']), (_, a) => M.search(a.q), RO);
  tool('market_overview', 'Market overview: indices, ETFs, large stocks, commodities, currencies and crypto, with their day change.', S(), async () => Object.fromEntries(await Promise.all(Object.entries(M.UNIVERSE).map(async ([k, list]) => [k, await M.quote(list)]))), RO);
  tool('market_analyze', 'Technical analysis of a symbol: trend, RSI, MACD, volatility, volume, support/resistance, candlestick patterns, a -100..100 score and a practice plan with a stop. Explained at the user\'s level.', S({ symbol: str('symbol'), interval: str('interval', { default: '1d' }) }, ['symbol']), async (ctx, a) => analyze(await M.candles(a.symbol, a.interval || '1d'), { level: level(ctx) }), RO);
  tool('market_explain', 'The tutor explains a symbol\'s chart in words, at the user\'s level, with news and the user\'s memories.', S({ symbol: str('symbol'), interval: str('interval', { default: '1d' }) }, ['symbol']), async (ctx, a) => {
    const c = await M.candles(a.symbol, a.interval || '1d');
    const [an, n] = [analyze(c, { level: level(ctx) }), await news({ symbol: a.symbol, limit: 10 }).catch(() => null)];
    return { ...(await L.explainChart({ analysis: an, candles: c.candles, news: n, level: level(ctx), profile: brain.profile(ctx) })), analysis: an };
  }, RO);
  tool('instrument_info', 'An instrument\'s spec sheet as a broker gives it: kind (stock, ETF, future, forex, option, bond, fund, crypto), contract multiplier, tick and its value, margin, a future\'s front contract, forex lot and pip, currency.', S({ symbol: str('symbol, e.g. GC=F, ES=F, EURUSD=X, BOND:US10Y, VFIAX, AAPL261218C00200000') }, ['symbol']), (_, a) => { const sym = String(a.symbol).toUpperCase(); const kind = M.kindOf(sym); return { symbol: sym, kind, ...I.spec(sym, kind) }; }, RO),
  tool('asset_classes', 'What can be traded in Investal by asset class, with example symbols: stocks (US and Mexican BMV), ETFs, futures (indices, metals, energy, grains, bonds, currencies, crypto), forex, options (real chain), Treasury bonds and CETES, mutual funds, crypto in USD and MXN, Polymarket.', S(), () => ({
    stocks: { examples: ['AAPL', 'MSFT', 'AMXL.MX', 'WALMEX.MX'], note: 'BMV stocks are quoted in pesos and converted to dollars' },
    etfs: { examples: ['SPY', 'QQQ', 'GLD', 'TLT', 'NAFTRAC.MX'] },
    futures: Object.entries(I.FUTURES).map(([root, f]) => ({ symbol: `${root}=F`, name: f.name, mult: f.mult, tick: f.tick, margin: `${Math.round(f.margin * 100)}%`, exchange: f.exchange })),
    forex: { examples: ['EURUSD=X', 'USDMXN=X', 'USDJPY=X', 'GBPUSD=X'], note: 'in units of the base currency; 1 lot = 100,000; leverage 50:1 for majors, 20:1 for the rest' },
    options: { example: 'options_chain AAPL', note: 'real chain from Yahoo; buy calls/puts, sell covered calls and cash-secured puts' },
    bonds: Object.entries(I.BONDS).map(([k, b]) => ({ symbol: `BOND:${k}`, name: b.name, currency: b.currency, ...(b.banxico ? { requires: 'BANXICO_TOKEN' } : {}) })),
    funds: { examples: ['VFIAX', 'FXAIX', 'VTSAX'], note: 'fill at the day\'s closing price (NAV)' },
    crypto: { examples: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'BTC-MXN', 'ETH-MXN'] },
    polymarket: { example: 'PM:<slug>[:NO]' },
  }), RO),
  tool('options_chain', 'REAL option chain (Yahoo, with bid/ask, volume, open interest and implied volatility) of an underlying, with Greeks (delta, gamma, theta, vega); if there is none, theoretical prices. The symbols it returns trade with sim_order (buy, or sell covered calls and cash-secured puts).', S({ underlying: str('underlying, e.g. AAPL'), expiry: str('expiry YYYY-MM-DD (optional)') }, ['underlying']), (_, a) => O.chain(a.underlying, { expiry: a.expiry }), RO);

  // ---- news ----
  tool('news', 'Recent news (Bloomberg, CNBC, MarketWatch, Yahoo Finance, CoinDesk, El Financiero, Google News) with sentiment -1..1. Filter by symbol or topic.', S({ symbol: str('symbol (optional)'), q: str('topic (optional)'), sources: { type: 'array', items: { type: 'string', enum: Object.keys(FEEDS) } }, limit: numb('maximum', { default: 30 }) }), (_, a) => news({ symbol: a.symbol, q: a.q, sources: a.sources, limit: Math.min(100, a.limit || 30) }), RO);

  // ---- polymarket ----
  tool('polymarket_list', 'Active Polymarket prediction markets, by volume. Each one trades in the simulator as PM:<slug> (Yes) or PM:<slug>:NO.', S({ q: str('search (optional)'), limit: numb('maximum', { default: 30 }) }), (_, a) => M.polymarketList({ q: a.q, limit: Math.min(100, a.limit || 30) }), RO);
  tool('polymarket_market', 'Detail of a Polymarket market: question, outcomes, probabilities, volume and closing date.', S({ slug: str('market slug') }, ['slug']), (_, a) => M.polymarketMarket(a.slug), RO);

  // ---- watchlist ----
  tool('watchlist_get', 'The organization\'s watchlist with current prices (and each symbol\'s section if it came from TradingView).', S(), async (ctx) => {
    const rows = db.all('SELECT symbol, section FROM watchlist WHERE tenant_id = ? ORDER BY pos IS NULL, pos, added_at', ctx.tenantId);
    if (!rows.length) return [];
    const quotes = [];
    for (let i = 0; i < rows.length; i += 40) quotes.push(...(await M.quote(rows.slice(i, i + 40).map((r) => r.symbol))));
    const sec = new Map(rows.map((r) => [r.symbol.toUpperCase(), r.section]));
    return quotes.map((q) => ({ ...q, section: sec.get(String(q.symbol).toUpperCase()) || null }));
  }, RO);
  tool('watchlist_import', 'Imports a watchlist exported from TradingView (the .txt from "Download list as TXT": symbols with exchange, comma-separated, sections marked with ###). Maps each symbol to Investal\'s and checks that it exists. With dryRun it only shows the preview.', S({ text: str('content of the .txt'), dryRun: { type: 'boolean', description: 'preview only' }, replace: { type: 'boolean', description: 'replace the current watchlist instead of adding' } }, ['text']), async (ctx, a) => {
    const items = parseWatchlist(a.text).slice(0, 300);
    if (!items.length) throw httpError(400, 'no symbols found: export the list in TradingView with "Download list as TXT"');
    // check that each one exists, 40 at a time
    const sym = items.filter((x) => x.symbol).map((x) => x.symbol);
    const found = new Map();
    for (let i = 0; i < sym.length; i += 40) for (const q of await M.quote(sym.slice(i, i + 40))) found.set(String(q.symbol).toUpperCase(), q);
    // crypto quoted in pesos (BITSO:BTCMXN) has no Yahoo symbol: fall back to its dollar quote
    const retry = items.filter((x) => x.symbol && /-(?!USD$)[A-Z]{3,4}$/.test(x.symbol) && x.how === 'crypto' && !(found.get(x.symbol.toUpperCase())?.price > 0));
    if (retry.length) for (const q of await M.quote(retry.map((x) => x.symbol.replace(/-[A-Z]+$/, '-USD')))) found.set(String(q.symbol).toUpperCase(), q);
    for (const x of retry) { const alt = x.symbol.replace(/-[A-Z]+$/, '-USD'); if (found.get(alt)?.price > 0) { x.how = `crypto: using ${alt} (no quote in ${x.symbol.split('-')[1]})`; x.symbol = alt; } }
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
  // ---- watchlist CRUD (the MCP and the voice edit it like the user does in Markets) ----
  const wlSyms = (a) => [...new Set([...(Array.isArray(a.symbols) ? a.symbols : []), ...(a.symbol ? [a.symbol] : [])].map((x) => String(x).trim().toUpperCase()).filter((x) => x && x.length <= 40))].slice(0, 200);
  const wlEvent = (ctx) => events.emit(ctx.tenantId, { type: 'watchlist' });
  tool('watchlist_add', 'Adds one or more symbols to the watchlist (optionally in a section, e.g. "Gold" or "Tech"). With check: true it only adds the ones that have a price.', S({ symbol: str('symbol'), symbols: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'several symbols' }, section: str('section (optional)'), check: { type: 'boolean', description: 'check that they have a price before adding them' } }), async (ctx, a) => {
    let list = wlSyms(a);
    if (!list.length) throw httpError(400, 'symbol or symbols is required');
    const missing = [];
    if (a.check) { const q = await M.quote(list); const bad = new Set(q.filter((x) => x.error || x.price == null).map((x) => x.symbol)); missing.push(...list.filter((x) => bad.has(x))); list = list.filter((x) => !bad.has(x)); }
    const section = a.section ? String(a.section).trim().slice(0, 60) : null;
    let added = 0;
    db.tx(() => { for (const sym of list) { const had = db.get('SELECT 1 FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, sym); if (had) { if (section) db.run('UPDATE watchlist SET section = ? WHERE tenant_id = ? AND UPPER(symbol) = ?', section, ctx.tenantId, sym); } else { db.run('INSERT INTO watchlist (tenant_id, symbol, added_at, section, source, pos) VALUES (?,?,?,?,?,(SELECT COALESCE(MAX(pos), 0) + 1 FROM watchlist WHERE tenant_id = ?))', ctx.tenantId, sym, now(), section, ctx.actor === 'user' ? 'user' : 'ai', ctx.tenantId); added++; } } });
    wlEvent(ctx);
    return { ok: true, added, already: list.length - added, missing };
  });
  tool('watchlist_update', 'Edits a watchlist symbol: move it to another section (section; empty leaves it without one), rename a whole section (renameSection + the new section) or swap the symbol for another (newSymbol).', S({ symbol: str('symbol to edit'), section: str('new section'), newSymbol: str('new symbol'), renameSection: str('section to rename (all its rows)') }), (ctx, a) => {
    if (a.renameSection != null) {
      const r = db.run('UPDATE watchlist SET section = ? WHERE tenant_id = ? AND section = ?', String(a.section || '').trim().slice(0, 60) || null, ctx.tenantId, String(a.renameSection));
      wlEvent(ctx); return { ok: true, changed: r.changes };
    }
    const sym = String(a.symbol || '').trim().toUpperCase();
    if (!db.get('SELECT 1 FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, sym)) throw httpError(404, `${sym} is not in the watchlist`);
    if (a.section !== undefined) db.run('UPDATE watchlist SET section = ? WHERE tenant_id = ? AND UPPER(symbol) = ?', String(a.section || '').trim().slice(0, 60) || null, ctx.tenantId, sym);
    if (a.newSymbol) {
      const ns = String(a.newSymbol).trim().toUpperCase();
      if (db.get('SELECT 1 FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, ns)) throw httpError(409, `${ns} is already in the watchlist`);
      db.run('UPDATE watchlist SET symbol = ? WHERE tenant_id = ? AND UPPER(symbol) = ?', ns, ctx.tenantId, sym);
    }
    wlEvent(ctx);
    return { ok: true };
  });
  tool('watchlist_remove', 'Removes one or more symbols from the watchlist, or a whole section (section).', S({ symbol: str('symbol'), symbols: { type: 'array', items: { type: 'string' }, maxItems: 200 }, section: str('remove this whole section') }), (ctx, a) => {
    let removed = 0;
    if (a.section) removed += db.run('DELETE FROM watchlist WHERE tenant_id = ? AND section = ?', ctx.tenantId, String(a.section)).changes;
    for (const sym of wlSyms(a)) removed += db.run('DELETE FROM watchlist WHERE tenant_id = ? AND UPPER(symbol) = ?', ctx.tenantId, sym).changes;
    if (!a.section && !wlSyms(a).length) throw httpError(400, 'symbol, symbols or section is required');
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
  tool('watchlist_reorder', 'Orders the watchlist by hand: symbols in the desired order (the ones you leave out go after, in their current order). To move just one: symbol + position (1 = first) or before/after another symbol.', S({ symbols: { type: 'array', items: { type: 'string' }, maxItems: 500, description: 'desired order' }, symbol: str('symbol to move'), position: numb('new position (1 = first)'), before: str('put it before this symbol'), after: str('put it after this symbol') }), (ctx, a) => {
    if (Array.isArray(a.symbols) && a.symbols.length) return { ok: true, order: wlOrder(ctx, a.symbols.map((x) => String(x).trim().toUpperCase())) };
    const sym = String(a.symbol || '').trim().toUpperCase();
    const cur = db.all('SELECT symbol FROM watchlist WHERE tenant_id = ? ORDER BY pos IS NULL, pos, added_at', ctx.tenantId).map((r) => r.symbol.toUpperCase());
    if (!cur.includes(sym)) throw httpError(404, `${sym || 'that symbol'} is not in the watchlist`);
    const rest = cur.filter((x) => x !== sym);
    let at = rest.length;
    if (a.position != null) at = Math.max(0, Math.min(rest.length, Math.round(Number(a.position)) - 1));
    else if (a.before || a.after) { const ref = String(a.before || a.after).trim().toUpperCase(); const k = rest.indexOf(ref); if (k < 0) throw httpError(404, `${ref} is not in the watchlist`); at = a.before ? k : k + 1; }
    else throw httpError(400, 'symbols is required, or symbol with position / before / after');
    rest.splice(at, 0, sym);
    return { ok: true, order: wlOrder(ctx, rest) };
  });
  tool('watchlist_sort', 'Sorts the watchlist (and saves that order) by symbol (A-Z), changePct (day change), price or section. desc: true for highest to lowest.', S({ by: str('symbol | changePct | price | section', { enum: ['symbol', 'changePct', 'price', 'section'] }), desc: { type: 'boolean', description: 'highest to lowest (Z-A)' } }, ['by']), async (ctx, a) => {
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
      return (typeof u === 'number' ? u - v : String(u).localeCompare(String(v), 'en')) * dir;
    });
    return { ok: true, order: wlOrder(ctx, sorted.map((x) => x.toUpperCase())) };
  });
  tool('watchlist_clear', 'Empties the whole watchlist. Requires confirm: true.', S({ confirm: { type: 'boolean', description: 'true to confirm' } }, ['confirm']), (ctx, a) => {
    if (a.confirm !== true) throw httpError(400, 'confirm with confirm: true');
    const r = db.run('DELETE FROM watchlist WHERE tenant_id = ?', ctx.tenantId);
    wlEvent(ctx);
    return { ok: true, removed: r.changes };
  }, { destructiveHint: true });

  // ---- simulator ----
  const orderSchema = {
    symbol: str('symbol: stock, ETF, GC=F, BTC-USD, EURUSD=X, OCC option (AAPL261218C00200000) or PM:<slug>[:NO]'),
    side: str('buy | sell', { enum: ['buy', 'sell'] }), qty: numb('quantity (shares, units, contracts or outcome shares)'),
    type: str('market | limit | stop', { enum: ['market', 'limit', 'stop'], default: 'market' }), limitPrice: numb('limit price'), stopPrice: numb('trigger price'),
    stopLoss: numb('stop-loss (closes the position if the price gets here)'), takeProfit: numb('target (closes at a profit here)'), note: str('why you are entering: the coach uses it in the review'),
  };
  tool('sim_portfolio', 'The simulator account (starts with 1,000,000 USD): cash, value, positions with P&L, and statistics.', S(), (ctx) => sim.portfolio(ctx), RO);
  tool('sim_preview', 'Explains an order before placing it: cost, commission, how much you lose if the stop is hit, and which of your rules it breaks.', S(orderSchema, ['symbol', 'side', 'qty']), (ctx, a) => sim.preview(ctx, a), RO);
  tool('sim_order', 'Places an order in the simulator (paper money). Market fills now; limit/stop wait. With stopLoss/takeProfit it creates the exit orders.', S({ ...orderSchema, override: { type: 'boolean', description: 'ignore rules in block mode' } }, ['symbol', 'side', 'qty']), async (ctx, a) => { const r = await sim.place(ctx, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_orders', 'Simulator orders (all, or by status: open, filled, cancelled, rejected).', S({ status: str('status', { enum: ['open', 'filled', 'cancelled', 'rejected'] }) }), (ctx, a) => sim.orders(ctx, { status: a.status }), RO);
  tool('sim_cancel', 'Cancels an open simulator order.', S({ id: str('order id') }, ['id']), (ctx, a) => sim.cancel(ctx, a.id));
  tool('sim_trades', 'Closed trades with their P&L, entry/exit context and the coach\'s review.', S({ limit: numb('maximum', { default: 50 }) }), (ctx, a) => sim.trades(ctx, Math.min(500, a.limit || 50)), RO);
  tool('sim_ledger', 'The simulator\'s cash register: every movement (opening, buys, sells, commissions, deposits, withdrawals, resets, settlements) with the balance after each one.', S({ limit: numb('maximum', { default: 100 }), kind: str('filter by kind (buy, sell, deposit, withdrawal…)') }), (ctx, a) => sim.ledger(ctx, { limit: Math.min(1000, a.limit || 100), kind: a.kind }), RO);
  tool('sim_cash', 'Deposits or withdraws paper money in the simulator. It also adjusts the starting capital, so P&L is not inflated.', S({ action: str('deposit | withdraw', { enum: ['deposit', 'withdraw'] }), amount: numb('amount in USD'), note: str('note (optional)') }, ['action', 'amount']), async (ctx, a) => { const r = sim.cashMove(ctx, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_modify', 'Moves an open simulator order (limit, stop, stop-loss or target): new price and/or quantity. It is what happens when you drag its line on the chart.', S({ id: str('order id'), price: numb('new price'), qty: numb('new quantity'), note: str('name or note of the order') }, ['id']), async (ctx, a) => { const r = await sim.modify(ctx, a.id, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_bracket', 'Sets, moves or removes the stop-loss and target of an open position (null or empty removes it).', S({ symbol: str('symbol of the position'), stopLoss: { type: ['number', 'null'], description: 'stop-loss price' }, takeProfit: { type: ['number', 'null'], description: 'target price' } }, ['symbol']), async (ctx, a) => { const r = await sim.bracket(ctx, a.symbol, a); events.emit(ctx.tenantId, { type: 'portfolio' }); return r; });
  tool('sim_equity', 'The simulator\'s equity curve.', S(), (ctx) => sim.equityCurve(ctx), RO);
  tool('sim_reset', 'Resets the simulator to 1,000,000 USD: closes positions and cancels orders. The trade history and lessons are kept.', S({ confirm: { type: 'boolean', description: 'true to confirm' } }, ['confirm']), (ctx, a) => { if (a.confirm !== true) throw httpError(400, 'confirm with confirm: true'); return sim.reset(ctx); }, { destructiveHint: true });

  // ---- algorithms ----
  tool('backtest_list', 'Strategies available for backtesting, with parameters and an explanation.', S(), () => BT.list(), RO);
  tool('backtest_run', 'Backtests a strategy on a symbol with 1,000,000 USD, commissions and slippage. Returns metrics (CAGR, Sharpe, drawdown, win rate, profit factor), trades and the curve.', S({ symbol: str('symbol'), strategy: str('strategy key (backtest_list)'), interval: str('interval', { default: '1d' }), range: str('range, e.g. 5y'), params: { type: 'object', description: 'strategy parameters' }, commissionBps: numb('commission per side in basis points (default by asset class)'), slippageBps: numb('slippage per side in basis points') }, ['symbol', 'strategy']), async (ctx, a) => {
    const c = await M.candles(a.symbol, a.interval || (BT.STRATEGIES[a.strategy]?.intraday ? '1h' : '1d'), a.range || (BT.STRATEGIES[a.strategy]?.intraday ? '2y' : '10y'));
    const r = BT.run(c.candles, { strategy: a.strategy, params: a.params, ...costs(c.kind, a) });
    const bid = id('b_');
    db.run('INSERT INTO backtests (id, tenant_id, strategy, symbol, params, summary, created_at) VALUES (?,?,?,?,?,?,?)', bid, ctx.tenantId, a.strategy, c.symbol, json(r.params), json(r.metrics), now());
    return { id: bid, symbol: c.symbol, interval: c.interval, ...r, trades: r.trades.slice(-300), curve: thin(r.curve, 600) };
  });
  tool('backtest_optimize', 'Optimizes a strategy\'s parameters (walk-forward: 70% to fit, 30% to test) and says whether it is overfitted.', S({ symbol: str('symbol'), strategy: str('strategy'), interval: str('interval'), range: str('range'), metric: str('sharpe | totalReturnPct | profitFactor', { default: 'sharpe' }) }, ['symbol', 'strategy']), async (_, a) => {
    const c = await M.candles(a.symbol, a.interval || (BT.STRATEGIES[a.strategy]?.intraday ? '1h' : '1d'), a.range || (BT.STRATEGIES[a.strategy]?.intraday ? '2y' : '10y'));
    return { symbol: c.symbol, ...BT.optimize(c.candles, { strategy: a.strategy, metric: a.metric || 'sharpe', ...costs(c.kind, a) }) };
  }, RO);
  tool('backtest_history', 'Backtests the organization has run.', S(), (ctx) => db.all('SELECT * FROM backtests WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50', ctx.tenantId).map((b) => ({ ...b, params: parse(b.params), summary: parse(b.summary) })), RO);

  // ---- coach ----
  tool('coach_lessons', 'Lessons the coach drew from closed trades.', S(), (ctx) => coach.lessons(ctx), RO);
  tool('coach_rules', 'The trader\'s active rules (set by the user or adjusted by the coach from their results).', S(), (ctx) => coach.rules(ctx), RO);
  tool('coach_learn', 'The coach reviews the whole history, finds the conditions in which the trader loses money and adjusts their rules.', S(), (ctx) => coach.learn(ctx));
  tool('coach_set_rule', 'Creates or changes a rule. Keys: requireStop {on}, maxRiskPct {value}, maxPositionPct {value}, trendFilter {on}, avoidOverbought {on}, blockedHours {hours:[UTC]}, blockedKinds {kinds:[]}. mode: warn (warns) or block (stops the order).', S({ key: str('key', { enum: ['requireStop', 'maxRiskPct', 'maxPositionPct', 'trendFilter', 'avoidOverbought', 'blockedHours', 'blockedKinds'] }), value: { type: 'object', description: 'rule value, with mode' }, reason: str('why') }, ['key', 'value']), (ctx, a) => coach.setRule(ctx, a.key, a.value, a.reason || 'set by the user') || { unchanged: true });
  tool('coach_remove_rule', 'Removes a rule.', S({ key: str('key') }, ['key']), (ctx, a) => coach.removeRule(ctx, a.key));

  // ---- learning ----
  tool('learn_glossary', 'Trading glossary explained for beginners. Without q, the whole glossary.', S({ q: str('term (optional)') }), (_, a) => (a.q ? L.term(a.q) || { error: 'not in the glossary' } : Object.entries(L.GLOSSARY).map(([term, text]) => ({ term, text }))), RO);
  tool('learn_path', 'Learning path from beginner to pro, with a practice task inside the app at each step.', S(), (ctx) => ({ level: level(ctx), steps: L.PATH }), RO);
  tool('tutor_ask', 'A free-form question to the trading tutor; it uses the user\'s memories and account.', S({ question: str('question') }, ['question']), async (ctx, a) => L.askTutor({ question: a.question, level: level(ctx), profile: brain.profile(ctx), portfolio: await sim.portfolio(ctx).catch(() => null) }), RO);

  // ---- references ----
  tool('repos_catalog', 'The best GitHub repos for market analysis, with what each one is for and security warnings.', S(), () => ({ repos: CATALOG, warning: WARNINGS, kronosInstalled: kronosReady() }), RO);

  return T;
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
