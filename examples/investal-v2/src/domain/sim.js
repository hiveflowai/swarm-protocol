// Paper trading with $1,000,000: stocks, ETFs, crypto, gold and other futures, FX, options and
// Polymarket shares. Market / limit / stop orders, stop-loss and take-profit, long and short.
// Every entry stores the market context (trend, RSI, ATR, news mood, hour) so the coach can
// later learn which conditions work for this trader.
import { id, now, json, parse } from './db.js';
import * as M from './market.js';
import * as O from './options.js';
import { analyze } from './analysis.js';
import { news } from './news.js';
import { httpError } from './auth.js';
import { config } from './config.js';
import { currencyOf, currencyName, moneyIn } from './currency.js';
import { spec, usesMargin } from './instruments.js';

const SLIPPAGE = { stock: 0.0005, etf: 0.0003, crypto: 0.001, commodity: 0.0002, future: 0.0002, fx: 0.00005, index: 0.0005, option: 0.01, polymarket: 0.005, bond: 0.0005, fund: 0 };
/**
 * Commission in DOLLARS, like a low-cost broker: stocks/ETFs 0.005 per share (min 1), options 0.65
 * per contract, futures 2.25 per contract, FX 0.2 bp of the value, crypto 0.1%, bonds 1 per bond,
 * funds and Polymarket 0. `usdValue` is the order's value in dollars (for the % ones).
 */
export function commission(kind, qty, price, usdValue = Math.abs(qty * price)) {
  const q = Math.abs(qty);
  if (kind === 'option') return 0.65 * q;
  if (kind === 'crypto') return 0.001 * usdValue;
  if (kind === 'polymarket' || kind === 'fund') return 0;
  if (kind === 'fx') return Math.max(2, 0.00002 * usdValue);
  if (kind === 'commodity' || kind === 'future') return 2.25 * q;
  if (kind === 'bond') return Math.max(1, 1 * q);
  return Math.max(1, 0.005 * q);
}
/** Contract multiplier of an instrument (options 100, gold futures 100, ES 50…). */
export const multiplier = (kind, symbol) => spec(symbol, kind).mult;
/** The currency an instrument's price is in: the quote currency for FX pairs. */
const curOf = (symbol, kind, hint) => { const sp = spec(symbol, kind); return sp.kind === 'fx' ? sp.quote : sp.currency || currencyOf(symbol, hint); };

/** Dollars per one unit of a currency, from the FX quotes (cached a minute). USD-pegged coins = 1. */
const fxCache = new Map();
export async function toUsd(cur) {
  const c = String(cur || 'USD');
  if (['USD', 'USDT', 'USDC'].includes(c.toUpperCase())) return 1;
  const minor = { GBp: ['GBP', 100], ILA: ['ILS', 100], ZAc: ['ZAR', 100] }[c];
  const code = minor ? minor[0] : c.toUpperCase();
  const hit = fxCache.get(code);
  if (hit && Date.now() - hit.at < 60e3) return hit.v / (minor ? minor[1] : 1);
  const [q] = await M.quote([`USD${code}=X`]);
  if (!q || q.error || !(q.price > 0)) throw httpError(502, `no tengo el tipo de cambio de ${code} a USD`);
  fxCache.set(code, { at: Date.now(), v: 1 / q.price });
  return 1 / q.price / (minor ? minor[1] : 1);
}

/** Current tradeable price of any supported symbol. */
export async function priceOf(symbol) {
  symbol = String(symbol).trim().toUpperCase();
  if (O.parseOcc(symbol)) { const p = await O.price(symbol); return { symbol, kind: 'option', price: +p.price.toFixed(2), info: p }; }
  if (symbol.startsWith('PM:')) {
    const [, slug, side] = symbol.split(':');
    const m = await M.polymarketMarket(slug.toLowerCase());
    if (m.closed) throw httpError(400, 'ese mercado de Polymarket ya cerró');
    const i = side === 'NO' ? 1 : 0;
    return { symbol: `PM:${slug.toLowerCase()}${side === 'NO' ? ':NO' : ''}`, kind: 'polymarket', price: m.prices[i], info: { question: m.question, outcome: m.outcomes[i] } };
  }
  const [q] = await M.quote([symbol]);
  if (!q || q.error || q.price == null) throw httpError(404, `no encontré precio para ${symbol}${q?.error ? ` (${q.error})` : ''}`);
  return { symbol, kind: q.kind, price: q.price, info: { name: q.name, currency: q.currency, time: q.time, yield: q.yield ?? undefined } };
}

export class Sim {
  constructor(db, { priceFn = priceOf, contextFn = marketContext, onTrade = () => {}, fxFn = toUsd } = {}) {
    this.db = db; this.priceFn = priceFn; this.contextFn = contextFn; this.onTrade = onTrade; this.fxFn = fxFn;
  }
  async rate(cur) { try { return await this.fxFn(cur); } catch { return 1; } }

  /** Value, P&L and margin of one position in dollars. Futures and FX hold margin: their "value" is their P&L. */
  valuePos(p, last, rateNow) {
    const sp = spec(p.symbol, p.kind), meta = parse(p.meta, {});
    const rIn = meta.fx || rateNow;
    const notional = Math.abs(p.qty) * last * sp.mult * rateNow;
    const pnl = usesMargin(sp) ? (last - p.avg_price) * p.qty * sp.mult * rateNow : (last * rateNow - p.avg_price * rIn) * p.qty * sp.mult;
    return { sp, meta, notional, pnl, value: usesMargin(sp) ? pnl : p.qty * last * sp.mult * rateNow, margin: usesMargin(sp) ? notional * sp.margin : 0 };
  }
  /** Margin held by the open futures and FX positions (at their entry price, in dollars). */
  marginUsed(a) {
    return this.db.all('SELECT * FROM positions WHERE account_id = ?', a.id).reduce((t, p) => { const sp = spec(p.symbol, p.kind); return usesMargin(sp) ? t + Math.abs(p.qty) * p.avg_price * sp.mult * (parse(p.meta, {}).fx || 1) * sp.margin : t; }, 0);
  }

  ensureAccount(tenantId) {
    const a = this.db.get('SELECT * FROM accounts WHERE tenant_id = ? ORDER BY created_at LIMIT 1', tenantId);
    if (a) return a;
    const aid = id('a_');
    this.db.run('INSERT INTO accounts (id, tenant_id, name, cash, starting_cash, created_at) VALUES (?,?,?,?,?,?)', aid, tenantId, 'Simulador', config.startingCash, config.startingCash, now());
    this.db.run('INSERT INTO equity (account_id, at, value) VALUES (?,?,?)', aid, now(), config.startingCash);
    return this.db.get('SELECT * FROM accounts WHERE id = ?', aid);
  }
  account(ctx) { return this.ensureAccount(ctx.tenantId); }

  // ---- cash register: every movement of money with the balance after it ----
  ledgerAdd(a, { kind, symbol = null, qty = null, price = null, amount, fee = 0, orderId = null, note = null, at = now() }) {
    const balance = this.db.get('SELECT cash FROM accounts WHERE id = ?', a.id).cash;
    this.db.run('INSERT INTO cash_ledger (id, tenant_id, account_id, at, kind, symbol, qty, price, amount, fee, balance, order_id, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id('cl_'), a.tenant_id, a.id, at, kind, symbol, qty, price, +amount.toFixed(2), +fee.toFixed(2), +balance.toFixed(2), orderId, note);
  }
  /** Accounts from before the register get it rebuilt from their filled orders, then squared with the real cash. */
  ensureLedger(a) {
    if (this.db.get('SELECT 1 FROM cash_ledger WHERE account_id = ? LIMIT 1', a.id)) return;
    let bal = a.starting_cash;
    const rows = [{ at: a.created_at, kind: 'apertura', amount: a.starting_cash, fee: 0, balance: bal, note: 'saldo inicial del simulador' }];
    for (const o of this.db.all("SELECT * FROM orders WHERE account_id = ? AND status = 'filled' ORDER BY filled_at", a.id)) {
      const fee = parse(o.meta, {})?.fee || 0, dir = o.side === 'buy' ? 1 : -1;
      const amount = usesMargin(spec(o.symbol, o.kind)) ? -fee : -dir * o.qty * o.fill_price * multiplier(o.kind, o.symbol) - fee;
      bal += amount;
      rows.push({ at: o.filled_at, kind: o.side === 'buy' ? 'compra' : 'venta', symbol: o.symbol, qty: o.qty, price: o.fill_price, amount, fee, balance: bal, order: o.id, note: o.note });
    }
    if (Math.abs(bal - a.cash) > 0.01) rows.push({ at: now(), kind: 'ajuste', amount: a.cash - bal, fee: 0, balance: a.cash, note: 'cuadre con el efectivo actual (reinicios anteriores al registro)' });
    for (const r of rows) this.db.run('INSERT INTO cash_ledger (id, tenant_id, account_id, at, kind, symbol, qty, price, amount, fee, balance, order_id, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id('cl_'), a.tenant_id, a.id, r.at, r.kind, r.symbol || null, r.qty ?? null, r.price ?? null, +r.amount.toFixed(2), +r.fee.toFixed(2), +r.balance.toFixed(2), r.order || null, r.note || null);
  }
  ledger(ctx, { limit = 200, kind } = {}) {
    const a = this.account(ctx);
    this.ensureLedger(a);
    const rows = kind ? this.db.all('SELECT * FROM cash_ledger WHERE account_id = ? AND kind = ? ORDER BY at DESC, rowid DESC LIMIT ?', a.id, kind, limit) : this.db.all('SELECT * FROM cash_ledger WHERE account_id = ? ORDER BY at DESC, rowid DESC LIMIT ?', a.id, limit);
    const sum = (k) => this.db.get('SELECT COALESCE(SUM(amount), 0) AS s FROM cash_ledger WHERE account_id = ? AND kind = ?', a.id, k).s;
    const fees = this.db.get('SELECT COALESCE(SUM(fee), 0) AS s FROM cash_ledger WHERE account_id = ?', a.id).s;
    return { cash: a.cash, totals: { depositos: sum('deposito'), retiros: sum('retiro'), comisiones: fees }, rows };
  }
  /** Paper money in or out. Deposits and withdrawals also move the starting capital, so P&L stays honest. */
  cashMove(ctx, { action, amount, note }) {
    const a = this.account(ctx);
    const n = Number(amount);
    if (!(n > 0) || n > 1e9) throw httpError(400, 'monto: un número mayor a 0');
    if (!['deposit', 'withdraw'].includes(action)) throw httpError(400, 'action: deposit o withdraw');
    if (action === 'withdraw' && n > a.cash) throw httpError(400, `solo tienes ${money(a.cash)} en efectivo`);
    this.ensureLedger(a);
    const signed = action === 'deposit' ? n : -n;
    this.db.tx(() => {
      this.db.run('UPDATE accounts SET cash = cash + ?, starting_cash = starting_cash + ? WHERE id = ?', signed, signed, a.id);
      this.ledgerAdd(a, { kind: action === 'deposit' ? 'deposito' : 'retiro', amount: signed, note: note ? String(note).slice(0, 200) : null });
    });
    return { ok: true, cash: this.account(ctx).cash, startingCash: this.account(ctx).starting_cash };
  }

  reset(ctx) {
    const a = this.account(ctx);
    this.ensureLedger(a);
    this.db.tx(() => {
      for (const t of ['positions', 'equity']) this.db.run(`DELETE FROM ${t} WHERE account_id = ?`, a.id);
      this.db.run("UPDATE orders SET status = 'cancelled' WHERE account_id = ? AND status = 'open'", a.id);
      this.db.run('UPDATE accounts SET cash = starting_cash WHERE id = ?', a.id);
      this.db.run('INSERT INTO equity (account_id, at, value) VALUES (?,?,?)', a.id, now(), a.starting_cash);
      this.ledgerAdd(a, { kind: 'reinicio', amount: a.starting_cash - a.cash, note: 'reinicio del simulador: posiciones cerradas sin operar' });
    });
    return { ok: true, cash: a.starting_cash };
  }

  /** Explains an order before sending it, in plain words: cost, risk to the stop, margin, rule warnings. */
  async preview(ctx, o) {
    const p = await this.priceFn(o.symbol);
    if (!(p.price > 0)) throw httpError(400, `${p.symbol} cotiza en 0: no hay nada que comprar o vender ahí (¿una opción que vence sin valor?)`);
    const qty = Number(o.qty);
    if (!(qty > 0)) throw httpError(400, 'la cantidad debe ser mayor a 0');
    const side = o.side === 'sell' ? 'sell' : 'buy';
    const sp = spec(p.symbol, p.kind);
    const mult = sp.mult;
    const price = o.type === 'limit' ? Number(o.limitPrice) : o.type === 'stop' ? Number(o.stopPrice) : p.price;
    const cur = curOf(p.symbol, p.kind, p.info?.currency); // every price and amount says its currency
    const rate = await this.rate(cur);
    const notional = qty * price * mult;          // in the instrument's currency
    const notionalUsd = notional * rate;
    const fee = commission(p.kind, qty, price, notionalUsd);
    const margin = usesMargin(sp) ? notionalUsd * sp.margin : null;
    const a = this.account(ctx);
    const pos = this.db.get('SELECT * FROM positions WHERE account_id = ? AND symbol = ?', a.id, p.symbol);
    const lines = [];
    const opening = !pos || Math.sign(pos.qty) === (side === 'buy' ? 1 : -1);
    const usd = (v) => money(v);
    const inCur = (v) => (cur === 'USD' ? usd(v) : `${moneyIn(v, cur)} (≈ ${usd(v * rate)})`);
    const unitTxt = sp.kind === 'future' ? (qty === 1 ? 'contrato' : 'contratos') : unit(p.kind);
    if (side === 'buy') lines.push(opening ? `Compras ${qty} ${unitTxt} de ${p.symbol} a ~${fmt(price)} ${cur}${usesMargin(sp) ? `: controlas ${inCur(notional)}` : ` = ${inCur(notional)}`} + comisión ${usd(fee)}.` : `Recompras ${qty} para cerrar (o reducir) tu venta en corto.`);
    else lines.push(pos && pos.qty > 0 ? `Vendes ${qty} de tus ${pos.qty} ${unitTxt} de ${p.symbol} a ~${fmt(price)} ${cur} (${inCur(notional)}).` : `Vendes en corto ${qty} ${unitTxt} de ${p.symbol} a ~${fmt(price)} ${cur}: ganas si baja, pierdes si sube.`);
    if (sp.kind === 'future') {
      lines.push(`Futuro de ${sp.name}: cada contrato son ${mult.toLocaleString('en-US')} ${sp.unit}, así que cada 1.00 que se mueve el precio son ${inCur(mult)} por contrato (el mínimo, ${sp.tick}, son ${inCur(sp.tickValue)}).`);
      lines.push(`No pagas el valor completo: se aparta un margen de ~${usd(margin)} (${(sp.margin * 100).toFixed(0)}% del valor, aproximado). Tu efectivo sube o baja con la ganancia o la pérdida, que puede ser mayor que el margen.`);
      if (sp.front) lines.push(`El precio sigue el contrato del frente (${sp.front.code}, ${sp.front.month}); los futuros vencen, y antes de eso se "ruedan" al siguiente.`);
      if (sp.unknown) lines.push('No tengo la ficha de este futuro: tomo multiplicador 1. Verifica el tamaño del contrato antes de practicar con él.');
    }
    if (sp.kind === 'fx') {
      const lots = qty / sp.lot, pipValue = qty * sp.pip * rate;
      lines.push(`En forex se opera en lotes: ${qty.toLocaleString('en-US')} ${sp.base} = ${lots >= 0.01 ? lots.toFixed(2) : lots} lote(s) estándar (100,000). Un pip (${sp.pip}) vale ~${usd(pipValue)} con esta cantidad.`);
      lines.push(`Apalancamiento ${sp.leverage}:1 (${sp.major ? 'par mayor' : 'par menor o exótico'}): se apartan ~${usd(margin)} de margen. Ganas o pierdes en ${cur} y se convierte a dólares.`);
    }
    if (sp.kind === 'bond') lines.push(`${sp.name}: el precio es por cada 100 de valor nominal y sale de su rendimiento (bono cupón cero, aproximado). Si las tasas suben, el precio baja. Cada bono vale ${sp.face.toLocaleString('en-US')} ${sp.currency} al vencer.`);
    if (sp.kind === 'fund') lines.push('Es un fondo mutuo: las órdenes se ejecutan una vez al día, al precio de cierre (NAV) que el fondo publica después de que cierra el mercado. Por eso la orden queda pendiente hasta ese precio.');
    if (cur !== 'USD' && sp.kind !== 'fx' && !/^USD[TC]?$/.test(cur)) lines.push(`${p.symbol} cotiza en ${currencyName(cur)} (${cur}); tu cuenta está en dólares, al tipo de cambio de ~${(1 / rate).toFixed(4)} ${cur} por USD. Si el ${cur} se mueve, también cambia tu resultado.`);
    if (p.kind === 'option') {
      lines.push(`Cada contrato controla 100 acciones${side === 'buy' ? `; pagas la prima completa (${inCur(notional)}) y es lo máximo que puedes perder comprando` : ''}.`);
      const oc = O.parseOcc(p.symbol);
      if (side === 'sell' && opening && oc) lines.push(oc.type === 'call' ? `Vender un call (lanzar): cobras la prima, pero te obligas a vender 100 acciones de ${oc.underlying} a ${oc.strike} por contrato. En el simulador necesitas tener esas acciones (call cubierto).` : `Vender un put: cobras la prima, pero te obligas a comprar 100 acciones de ${oc.underlying} a ${oc.strike} por contrato. En el simulador necesitas el efectivo para eso (put con efectivo garantizado).`);
    }
    if (p.kind === 'polymarket') lines.push(`Cada acción paga 1 USDC (un dólar digital) si "${p.info.outcome}" resulta cierto y 0 si no. El precio ${fmt(price)} USDC equivale a ${Math.round(price * 100)}% de probabilidad según el mercado.`);
    let risk = null;
    if (o.stopLoss) {
      risk = Math.abs(price - Number(o.stopLoss)) * qty * mult * rate;
      lines.push(`Si el precio llega a tu stop (${fmt(o.stopLoss)} ${cur}) pierdes ~${usd(risk)} (${((risk / this.equity(ctx).equity) * 100).toFixed(2)}% de tu cuenta).`);
    } else if (opening) lines.push('No pusiste stop-loss: no hay un límite a lo que puedes perder en esta operación.');
    if (o.takeProfit) lines.push(`Si llega a tu objetivo (${fmt(o.takeProfit)} ${cur}) ganas ~${usd(Math.abs(Number(o.takeProfit) - price) * qty * mult * rate)}.`);
    let context = null;
    if (opening && this.db.get("SELECT 1 FROM rules WHERE tenant_id = ? AND key IN ('trendFilter', 'avoidOverbought')", ctx.tenantId)) { try { context = await this.contextFn(p.symbol, p.kind); } catch { /* */ } }
    const warnings = opening ? this.checkRules(ctx, { ...o, price, notional: margin ?? notionalUsd, risk, kind: p.kind, side, context }) : [];
    return { symbol: p.symbol, kind: p.kind, instrument: sp.kind, currency: cur, rate, side, qty, price, mult, notional, notionalUsd, margin, fee, risk, explain: lines, warnings, info: p.info, spec: { label: sp.label, mult, margin: sp.margin, tick: sp.tick, front: sp.front, lot: sp.lot, pip: sp.pip } };
  }

  checkRules(ctx, o) {
    const rules = Object.fromEntries(this.db.all('SELECT key, value FROM rules WHERE tenant_id = ?', ctx.tenantId).map((r) => [r.key, parse(r.value)]));
    const eq = this.equity(ctx).equity;
    const w = [];
    if (rules.requireStop?.on && !o.stopLoss && !['option', 'polymarket'].includes(o.kind)) w.push({ rule: 'requireStop', text: `Tu regla: siempre con stop-loss. ${rules.requireStop.why || ''}`.trim() });
    if (rules.maxRiskPct?.value && o.risk != null && (o.risk / eq) * 100 > rules.maxRiskPct.value) w.push({ rule: 'maxRiskPct', text: `Arriesgas ${((o.risk / eq) * 100).toFixed(2)}% y tu límite es ${rules.maxRiskPct.value}% por operación.` });
    if (rules.maxPositionPct?.value && (o.notional / eq) * 100 > rules.maxPositionPct.value) w.push({ rule: 'maxPositionPct', text: `La posición sería ${((o.notional / eq) * 100).toFixed(1)}% de tu cuenta y tu límite es ${rules.maxPositionPct.value}%.` });
    if (rules.blockedHours?.hours?.length && rules.blockedHours.hours.includes(new Date().getUTCHours())) w.push({ rule: 'blockedHours', text: `A esta hora (UTC ${new Date().getUTCHours()}) tus operaciones han salido mal: ${rules.blockedHours.why || ''}`.trim() });
    const dir = o.side === 'buy' ? 1 : -1;
    if (rules.trendFilter?.on && o.context?.aboveSma50 != null && (o.context.aboveSma50 ? 1 : -1) !== dir) w.push({ rule: 'trendFilter', text: `Vas contra la tendencia (precio ${o.context.aboveSma50 ? 'arriba' : 'abajo'} de su media de 50). ${rules.trendFilter.why || ''}`.trim() });
    if (rules.avoidOverbought?.on && dir > 0 && o.context?.rsi > 70) w.push({ rule: 'avoidOverbought', text: `El RSI está en ${o.context.rsi}: compras en sobrecompra. ${rules.avoidOverbought.why || ''}`.trim() });
    if (rules.blockedKinds?.kinds?.includes(o.kind)) w.push({ rule: 'blockedKinds', text: `Tu historial en ${o.kind} va en pérdida; la regla te pide practicar ahí con tamaño menor.` });
    return w;
  }

  async place(ctx, o) {
    const a = this.account(ctx);
    const pv = await this.preview(ctx, o);
    const type = ['market', 'limit', 'stop'].includes(o.type) ? o.type : 'market';
    if (type === 'limit' && !(Number(o.limitPrice) > 0)) throw httpError(400, 'una orden límite necesita precio límite');
    if (type === 'stop' && !(Number(o.stopPrice) > 0)) throw httpError(400, 'una orden stop necesita precio de activación');
    const block = pv.warnings.filter((w) => this.ruleMode(ctx, w.rule) === 'block');
    if (block.length && !o.override) throw httpError(422, `bloqueada por tus reglas: ${block.map((b) => b.text).join(' ')}`);
    let context = null;
    try { context = await this.contextFn(pv.symbol, pv.kind); } catch { /* context is best-effort */ }
    const oid = id('o_');
    this.db.run('INSERT INTO orders (id, tenant_id, account_id, symbol, kind, side, qty, type, limit_price, stop_price, stop_loss, take_profit, status, note, context, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      oid, ctx.tenantId, a.id, pv.symbol, pv.kind, pv.side, pv.qty, type, num(o.limitPrice), num(o.stopPrice), num(o.stopLoss), num(o.takeProfit), 'open', o.note ? String(o.note).slice(0, 500) : null, json(context), now());
    if (type === 'market' && pv.kind === 'fund') this.db.run('UPDATE orders SET meta = ? WHERE id = ?', json({ nav: true }), oid); // a fund order waits for today's closing price
    else if (type === 'market') await this.fill(ctx, oid, (await this.priceFn(pv.symbol)).price);
    else await this.processPending(ctx);
    return { order: this.order(ctx, oid), preview: pv };
  }
  ruleMode(ctx, key) { return parse(this.db.get('SELECT value FROM rules WHERE tenant_id = ? AND key = ?', ctx.tenantId, key)?.value, {})?.mode || 'warn'; }

  order(ctx, oid) {
    const o = this.db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', oid, ctx.tenantId);
    return o && { ...o, context: parse(o.context), meta: parse(o.meta) };
  }
  orders(ctx, { status, limit = 100 } = {}) {
    const a = this.account(ctx);
    const rows = status ? this.db.all('SELECT * FROM orders WHERE account_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?', a.id, status, limit) : this.db.all('SELECT * FROM orders WHERE account_id = ? ORDER BY created_at DESC LIMIT ?', a.id, limit);
    return rows.map((o) => ({ ...o, context: parse(o.context), meta: parse(o.meta) }));
  }
  cancel(ctx, oid) {
    const o = this.db.get("SELECT * FROM orders WHERE id = ? AND tenant_id = ? AND status = 'open'", oid, ctx.tenantId);
    const r = this.db.run("UPDATE orders SET status = 'cancelled' WHERE id = ? AND tenant_id = ? AND status = 'open'", oid, ctx.tenantId);
    if (!r.changes) throw httpError(404, 'no hay una orden abierta con ese id');
    const b = parse(o?.meta, {})?.bracket;
    if (b) this.setPositionMeta(o.account_id, o.symbol, { [b === 'sl' ? 'stopLoss' : 'takeProfit']: null });
    return { ok: true };
  }
  setPositionMeta(accountId, symbol, patch) {
    const p = this.db.get('SELECT meta FROM positions WHERE account_id = ? AND symbol = ?', accountId, symbol);
    if (!p) return;
    this.db.run('UPDATE positions SET meta = ? WHERE account_id = ? AND symbol = ?', json({ ...parse(p.meta, {}), ...patch }), accountId, symbol);
  }
  /** Moves a resting order (dragging its line on the chart): new price and/or quantity. */
  async modify(ctx, oid, { price, qty, note } = {}) {
    const o = this.db.get("SELECT * FROM orders WHERE id = ? AND tenant_id = ? AND status = 'open'", oid, ctx.tenantId);
    if (!o) throw httpError(404, 'no hay una orden abierta con ese id');
    if (o.type === 'market') throw httpError(400, 'una orden de mercado no tiene precio que mover');
    const px = price === undefined || price === null || price === '' ? null : Number(price);
    if (px !== null && !(px > 0)) throw httpError(400, 'el precio debe ser mayor a 0');
    const q = qty === undefined || qty === null || qty === '' ? null : Number(qty);
    if (q !== null && !(q > 0)) throw httpError(400, 'la cantidad debe ser mayor a 0');
    if (px !== null) this.db.run(`UPDATE orders SET ${o.type === 'limit' ? 'limit_price' : 'stop_price'} = ? WHERE id = ?`, +px.toFixed(6), o.id);
    if (q !== null) this.db.run('UPDATE orders SET qty = ? WHERE id = ?', q, o.id);
    if (note !== undefined && note !== null) this.db.run('UPDATE orders SET note = ? WHERE id = ?', String(note).trim().slice(0, 200) || null, o.id);
    const b = parse(o.meta, {})?.bracket;
    if (b && px !== null) this.setPositionMeta(o.account_id, o.symbol, { [b === 'sl' ? 'stopLoss' : 'takeProfit']: +px.toFixed(6) });
    await this.processPending(ctx); // moved past the market: it fills now, like a real broker
    return { order: this.order(ctx, o.id) };
  }
  /** Adds, moves or removes the stop-loss / take-profit of an open position (null removes). */
  async bracket(ctx, symbol, { stopLoss, takeProfit } = {}) {
    const a = this.account(ctx);
    const sym = String(symbol || '').trim();
    const pos = this.db.get('SELECT * FROM positions WHERE account_id = ? AND symbol = ?', a.id, sym) || this.db.get('SELECT * FROM positions WHERE account_id = ? AND upper(symbol) = upper(?)', a.id, sym);
    if (!pos) throw httpError(404, `no tienes una posición abierta en ${sym}`);
    const close = pos.qty > 0 ? 'sell' : 'buy';
    const open = this.db.all("SELECT * FROM orders WHERE account_id = ? AND symbol = ? AND status = 'open' AND meta LIKE '%\"bracket\"%'", a.id, pos.symbol);
    const set = async (kind, value) => {
      if (value === undefined) return;
      const cur = open.find((o) => parse(o.meta, {}).bracket === kind);
      if (value === null || value === '') { if (cur) this.cancel(ctx, cur.id); return; }
      const v = Number(value);
      if (!(v > 0)) throw httpError(400, `${kind === 'sl' ? 'stop-loss' : 'objetivo'}: un precio mayor a 0`);
      if (cur) { await this.modify(ctx, cur.id, { price: v }); return; }
      this.db.run(`INSERT INTO orders (id, tenant_id, account_id, symbol, kind, side, qty, type, ${kind === 'sl' ? 'stop_price' : 'limit_price'}, status, note, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?,'open',?,?,?)`, id('o_'), ctx.tenantId, a.id, pos.symbol, pos.kind, close, Math.abs(pos.qty), kind === 'sl' ? 'stop' : 'limit', v, kind === 'sl' ? 'stop-loss' : 'take-profit', json({ bracket: kind }), now());
      this.setPositionMeta(a.id, pos.symbol, { [kind === 'sl' ? 'stopLoss' : 'takeProfit']: v });
    };
    await set('sl', stopLoss);
    await set('tp', takeProfit);
    await this.processPending(ctx);
    const after = this.db.get('SELECT meta FROM positions WHERE account_id = ? AND symbol = ?', a.id, pos.symbol);
    return { symbol: pos.symbol, stopLoss: parse(after?.meta, {})?.stopLoss ?? null, takeProfit: parse(after?.meta, {})?.takeProfit ?? null, open: after ? true : false };
  }

  /** Executes an order at `px` (+ slippage), updates cash and position, and records closed trades. */
  async fill(ctx, oid, px, { settlement = false } = {}) {
    const o = this.db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', oid, ctx.tenantId);
    if (!o || o.status !== 'open') return null;
    const a = this.db.get('SELECT * FROM accounts WHERE id = ?', o.account_id);
    this.ensureLedger(a); // accounts from before the register get it built first, without this order
    const sp = spec(o.symbol, o.kind);
    const margined = usesMargin(sp);
    const dir = o.side === 'buy' ? 1 : -1;
    const price = settlement || sp.kind === 'fund' ? px : +(px * (1 + dir * (SLIPPAGE[sp.kind] ?? SLIPPAGE[o.kind] ?? 0.0005))).toFixed(o.kind === 'polymarket' ? 4 : 6);
    const mult = sp.mult;
    const rate = await this.rate(curOf(o.symbol, o.kind));
    const fee = settlement ? 0 : commission(o.kind, o.qty, price, o.qty * price * mult * rate);
    const pos = this.db.get('SELECT * FROM positions WHERE account_id = ? AND symbol = ?', a.id, o.symbol);
    const cur = pos?.qty || 0;
    const delta = dir * o.qty;
    const after = cur + delta;
    const closing = cur !== 0 && Math.sign(delta) !== Math.sign(cur);
    const closedQty = closing ? Math.min(Math.abs(delta), Math.abs(cur)) : 0;
    const pMeta = parse(pos?.meta, {});
    const rIn = pMeta.fx || rate;
    // what the closed part made, in dollars (futures and FX at today's rate; the rest with the rate of each side)
    const realized = closing ? (margined ? (price - pos.avg_price) * closedQty * Math.sign(cur) * mult * rate : (price * rate - pos.avg_price * rIn) * closedQty * Math.sign(cur) * mult) : 0;
    // cash: futures/FX only move by P&L and fees; everything else pays or collects its full value
    const cashDelta = margined ? realized - fee : -delta * price * mult * rate - fee;
    // the part of this order that adds exposure (the rest only closes what is already open)
    const opening = cur === 0 || Math.sign(delta) === Math.sign(cur) ? Math.abs(delta) : Math.max(0, Math.abs(delta) - Math.abs(cur));
    if (opening > 0) {
      const free = a.cash - this.marginUsed(a);
      if (after < 0 && o.kind === 'polymarket') { this.reject(o, 'en el simulador no se venden en corto acciones de Polymarket'); return null; }
      if (after < 0 && sp.kind === 'fund') { this.reject(o, 'los fondos mutuos no se venden en corto'); return null; }
      if (after < 0 && o.kind === 'option') {
        // writing options: only covered calls and cash-secured puts
        const oc = O.parseOcc(o.symbol);
        const contracts = Math.abs(after);
        if (oc?.type === 'call') {
          const shares = this.db.get('SELECT qty FROM positions WHERE account_id = ? AND symbol = ?', a.id, oc.underlying)?.qty || 0;
          if (shares < contracts * 100) { this.reject(o, `para vender ${contracts} call(s) necesitas ${contracts * 100} acciones de ${oc.underlying} (tienes ${shares}): en el simulador solo se permiten calls cubiertos`); return null; }
        } else if (oc) {
          const need = oc.strike * 100 * contracts * (await this.rate(curOf(oc.underlying, 'stock')));
          if (need > free + opening * price * mult * rate) { this.reject(o, `para vender ${contracts} put(s) necesitas ${money(need)} libres para comprar las acciones si te las asignan (put con efectivo garantizado)`); return null; }
        }
      }
      const freed = !margined && opening < Math.abs(delta) ? Math.abs(cur) * price * mult * rate * (dir > 0 ? -1 : 1) : 0; // cash from the part that closes
      const need = margined ? opening * price * mult * rate * sp.margin + fee : dir > 0 ? opening * price * mult * rate + fee : opening * price * mult * rate * 0.5 + fee;
      if (need > free + Math.max(0, freed) + Math.max(0, realized) + 1e-6) { this.reject(o, `no alcanza ${margined ? 'el margen' : 'el efectivo'}: necesitas ${money(need)} y tienes ${money(free)} libres`); return null; }
    }
    let exitCtx = null;
    if (closing) { try { exitCtx = await this.contextFn(o.symbol, o.kind); } catch { /* */ } }
    const closed = [];
    this.db.tx(() => {
      this.db.run("UPDATE orders SET status = 'filled', fill_price = ?, filled_at = ?, meta = ? WHERE id = ?", price, now(), json({ ...parse(o.meta, {}), fee, fx: rate }), o.id);
      this.db.run('UPDATE accounts SET cash = cash + ? WHERE id = ?', cashDelta, a.id);
      const what = settlement ? 'liquidacion' : o.side === 'buy' ? (cur < 0 ? 'recompra' : 'compra') : (cur > 0 ? 'venta' : 'venta en corto');
      this.ledgerAdd(a, { kind: what, symbol: o.symbol, qty: o.qty, price, amount: cashDelta, fee, orderId: o.id, note: [margined ? (closing ? `${sp.kind === 'future' ? 'futuro' : 'forex'}: resultado ${money(realized)}` : `${sp.kind === 'future' ? 'futuro' : 'forex'}: margen apartado`) : null, rate !== 1 ? `tipo de cambio ${(1 / rate).toFixed(4)}` : null, o.note].filter(Boolean).join(' · ') || null });
      if (closing) {
        // closing (part of) the position: book a trade
        const pnl = realized - fee - (pMeta.entryFee || 0) * (closedQty / Math.abs(cur));
        const tid = id('tr_');
        this.db.run('INSERT INTO trades (id, tenant_id, account_id, symbol, kind, direction, qty, entry_price, exit_price, entry_at, exit_at, pnl, entry_context, exit_context) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          tid, ctx.tenantId, a.id, o.symbol, o.kind, cur > 0 ? 'long' : 'short', closedQty, pos.avg_price, price, pos.opened_at, now(), +pnl.toFixed(2), json({ ...pMeta.entry, stopLoss: pMeta.stopLoss, takeProfit: pMeta.takeProfit, note: pMeta.note }), json({ ...exitCtx, reason: o.note || o.type }));
        closed.push(tid);
        if (after === 0 || Math.sign(after) !== Math.sign(cur)) this.db.run("UPDATE orders SET status = 'cancelled' WHERE account_id = ? AND symbol = ? AND status = 'open' AND meta LIKE '%\"bracket\"%'", a.id, o.symbol);
      }
      if (after === 0) this.db.run('DELETE FROM positions WHERE account_id = ? AND symbol = ?', a.id, o.symbol);
      else if (cur === 0 || Math.sign(after) !== Math.sign(cur)) {
        const meta = { entry: parse(o.context), stopLoss: o.stop_loss, takeProfit: o.take_profit, note: o.note, entryFee: fee, fx: rate };
        this.db.run('INSERT OR REPLACE INTO positions (account_id, symbol, kind, qty, avg_price, opened_at, meta) VALUES (?,?,?,?,?,?,?)', a.id, o.symbol, o.kind, after, price, now(), json(meta));
      } else if (Math.abs(after) > Math.abs(cur)) {
        const avg = (pos.avg_price * Math.abs(cur) + price * Math.abs(delta)) / Math.abs(after);
        const meta = { ...pMeta }; meta.entryFee = (meta.entryFee || 0) + fee;
        meta.fx = ((pMeta.fx || rate) * Math.abs(cur) + rate * Math.abs(delta)) / Math.abs(after); // average entry rate
        if (o.stop_loss) meta.stopLoss = o.stop_loss; if (o.take_profit) meta.takeProfit = o.take_profit;
        this.db.run('UPDATE positions SET qty = ?, avg_price = ?, meta = ? WHERE account_id = ? AND symbol = ?', after, avg, json(meta), a.id, o.symbol);
      } else this.db.run('UPDATE positions SET qty = ? WHERE account_id = ? AND symbol = ?', after, a.id, o.symbol);
      // bracket: stop-loss and take-profit become resting orders on the opposite side
      if (cur === 0 || Math.sign(after) !== Math.sign(cur)) {
        const close = after > 0 ? 'sell' : 'buy';
        if (o.stop_loss) this.db.run("INSERT INTO orders (id, tenant_id, account_id, symbol, kind, side, qty, type, stop_price, status, note, meta, created_at) VALUES (?,?,?,?,?,?,?,'stop',?,'open','stop-loss',?,?)", id('o_'), ctx.tenantId, a.id, o.symbol, o.kind, close, Math.abs(after), o.stop_loss, json({ bracket: 'sl' }), now());
        if (o.take_profit) this.db.run("INSERT INTO orders (id, tenant_id, account_id, symbol, kind, side, qty, type, limit_price, status, note, meta, created_at) VALUES (?,?,?,?,?,?,?,'limit',?,'open','take-profit',?,?)", id('o_'), ctx.tenantId, a.id, o.symbol, o.kind, close, Math.abs(after), o.take_profit, json({ bracket: 'tp' }), now());
      }
    });
    for (const tid of closed) { try { await this.onTrade(ctx, this.trade(ctx, tid)); } catch (e) { console.warn('[investal] coach:', e.message); } }
    await this.snapshot(ctx, true);
    return { price, fee, closed };
  }
  reject(o, why) { this.db.run("UPDATE orders SET status = 'rejected', meta = ? WHERE id = ?", json({ reason: why }), o.id); }

  /** Checks resting orders against current prices and fills the ones that triggered. */
  async processPending(ctx) {
    const a = this.account(ctx);
    const open = this.db.all("SELECT * FROM orders WHERE account_id = ? AND status = 'open' AND type != 'market'", a.id);
    const prices = new Map();
    let filled = 0;
    for (const o of open) {
      let px = prices.get(o.symbol);
      if (px == null) { try { px = (await this.priceFn(o.symbol)).price; } catch { continue; } prices.set(o.symbol, px); }
      const hit = o.type === 'limit' ? (o.side === 'buy' ? px <= o.limit_price : px >= o.limit_price) : (o.side === 'buy' ? px >= o.stop_price : px <= o.stop_price);
      if (hit && this.db.get("SELECT status FROM orders WHERE id = ?", o.id)?.status === 'open') { await this.fill(ctx, o.id, o.type === 'limit' ? (o.side === 'buy' ? Math.min(px, o.limit_price) : Math.max(px, o.limit_price)) : px); filled++; }
    }
    // mutual funds: fill at the first closing price (NAV) published after the order
    for (const o of this.db.all("SELECT * FROM orders WHERE account_id = ? AND status = 'open' AND type = 'market' AND meta LIKE '%\"nav\"%'", a.id)) {
      let p; try { p = await this.priceFn(o.symbol); } catch { continue; }
      const navAt = Number(p.info?.time || p.time || 0) * 1000;
      if (navAt > o.created_at && p.price > 0) { await this.fill(ctx, o.id, p.price); filled++; }
    }
    const settled = await this.settle(ctx);
    return { checked: open.length, filled, settled };
  }

  /** Expired options settle at intrinsic value; resolved Polymarket markets pay 1 or 0. */
  async settle(ctx) {
    const a = this.account(ctx);
    let n = 0;
    for (const p of this.db.all("SELECT * FROM positions WHERE account_id = ? AND kind IN ('option', 'polymarket')", a.id)) {
      let px = null, why = null;
      if (p.kind === 'option') {
        const o = O.parseOcc(p.symbol);
        if (!o || O.yearsTo(o.expiry) > 0) continue;
        try { const [q] = await M.quote([o.underlying]); if (q?.price == null) continue; px = o.type === 'call' ? Math.max(0, q.price - o.strike) : Math.max(0, o.strike - q.price); } catch { continue; }
        why = `vencimiento ${o.expiry}`;
      } else {
        try {
          const [, slug, side] = p.symbol.split(':');
          const m = await M.polymarketMarket(slug);
          if (!m.closed) continue;
          const i = side === 'NO' ? 1 : 0;
          if (!(m.prices[i] <= 0.01 || m.prices[i] >= 0.99)) continue; // closed but not resolved yet
          px = m.prices[i] >= 0.99 ? 1 : 0;
          why = `resolución: ${m.outcomes[i]} ${px ? 'ocurrió' : 'no ocurrió'}`;
        } catch { continue; }
      }
      const oid = id('o_');
      this.db.run("INSERT INTO orders (id, tenant_id, account_id, symbol, kind, side, qty, type, status, note, created_at) VALUES (?,?,?,?,?,?,?,'market','open',?,?)", oid, ctx.tenantId, a.id, p.symbol, p.kind, p.qty > 0 ? 'sell' : 'buy', Math.abs(p.qty), why, now());
      await this.fill(ctx, oid, px, { settlement: true });
      n++;
    }
    return n;
  }

  async portfolio(ctx) {
    await this.processPending(ctx);
    const a = this.account(ctx);
    const rows = this.db.all('SELECT * FROM positions WHERE account_id = ? ORDER BY opened_at', a.id);
    const positions = await Promise.all(rows.map(async (p) => {
      let last = p.avg_price, info = {};
      try { const q = await this.priceFn(p.symbol); last = q.price; info = q.info || {}; } catch { /* keep the entry price */ }
      const currency = curOf(p.symbol, p.kind, info.currency);
      const rate = await this.rate(currency);
      const v = this.valuePos(p, last, rate);
      const cost = Math.abs(p.qty) * p.avg_price * v.sp.mult * (v.meta.fx || rate);
      return { symbol: p.symbol, kind: p.kind, instrument: v.sp.kind, currency, qty: p.qty, avgPrice: p.avg_price, last, mult: v.sp.mult, value: v.value, notional: v.notional, margin: v.margin, pnl: v.pnl, pnlPct: cost ? (v.pnl / cost) * 100 : 0, openedAt: p.opened_at, stopLoss: v.meta.stopLoss, takeProfit: v.meta.takeProfit, front: v.sp.front?.code, label: v.sp.label };
    }));
    const equity = a.cash + positions.reduce((t, p) => t + p.value, 0);
    const marginUsed = positions.reduce((t, p) => t + p.margin, 0);
    this.lastEquity = { ...this.lastEquity, [a.id]: equity };
    await this.snapshot(ctx);
    const stats = this.stats(ctx);
    return { account: { id: a.id, currency: 'USD', cash: a.cash, startingCash: a.starting_cash, equity, pnl: equity - a.starting_cash, pnlPct: ((equity - a.starting_cash) / a.starting_cash) * 100, marginUsed, available: a.cash - this.marginUsed(a) }, positions, stats };
  }
  equity(ctx) {
    const a = this.account(ctx);
    if (this.lastEquity?.[a.id] != null) return { equity: this.lastEquity[a.id] };
    // without fresh prices: futures/FX at zero P&L, the rest at cost
    return { equity: a.cash + this.db.all('SELECT * FROM positions WHERE account_id = ?', a.id).reduce((t, p) => { const sp = spec(p.symbol, p.kind); return usesMargin(sp) ? t : t + p.qty * p.avg_price * sp.mult * (parse(p.meta, {}).fx || 1); }, 0) };
  }
  async snapshot(ctx, force = false) {
    const a = this.account(ctx);
    const last = this.db.get('SELECT at FROM equity WHERE account_id = ? ORDER BY at DESC LIMIT 1', a.id);
    if (!force && last && now() - last.at < 3600e3) return;
    const rows = this.db.all('SELECT * FROM positions WHERE account_id = ?', a.id);
    let value = this.db.get('SELECT cash FROM accounts WHERE id = ?', a.id).cash;
    for (const p of rows) {
      let px = p.avg_price, info = {};
      try { const q = await this.priceFn(p.symbol); px = q.price; info = q.info || {}; } catch { /* */ }
      value += this.valuePos(p, px, await this.rate(curOf(p.symbol, p.kind, info.currency))).value;
    }
    this.db.run('INSERT OR REPLACE INTO equity (account_id, at, value) VALUES (?,?,?)', a.id, now(), value);
  }
  equityCurve(ctx) { return this.db.all('SELECT at, value FROM equity WHERE account_id = ? ORDER BY at', this.account(ctx).id); }

  trade(ctx, tid) { const t = this.db.get('SELECT * FROM trades WHERE id = ? AND tenant_id = ?', tid, ctx.tenantId); return t && hydrate(t); }
  trades(ctx, limit = 200) { return this.db.all('SELECT * FROM trades WHERE account_id = ? ORDER BY exit_at DESC LIMIT ?', this.account(ctx).id, limit).map(hydrate); }

  stats(ctx) {
    const t = this.db.all('SELECT pnl, kind, direction FROM trades WHERE account_id = ?', this.account(ctx).id);
    const wins = t.filter((x) => x.pnl > 0), losses = t.filter((x) => x.pnl <= 0);
    const gw = wins.reduce((s, x) => s + x.pnl, 0), gl = -losses.reduce((s, x) => s + x.pnl, 0);
    return { trades: t.length, wins: wins.length, losses: losses.length, winRate: t.length ? (wins.length / t.length) * 100 : 0, profitFactor: gl ? gw / gl : wins.length ? Infinity : 0, avgWin: wins.length ? gw / wins.length : 0, avgLoss: losses.length ? gl / losses.length : 0, net: gw - gl };
  }
}

const hydrate = (t) => ({ ...t, entry_context: parse(t.entry_context), exit_context: parse(t.exit_context), review: parse(t.review) });
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const unit = (k) => ({ option: 'contratos', polymarket: 'acciones del resultado', crypto: 'unidades', fx: 'unidades', commodity: 'contratos', future: 'contratos', bond: 'bonos', fund: 'participaciones' }[k] || 'acciones');
export const money = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmt = (n) => (Number(n) < 2 ? Number(n).toFixed(4) : Number(n).toFixed(2));

/** Market conditions at the moment of an order; what the coach compares wins and losses on. */
export async function marketContext(symbol, kind) {
  const at = new Date();
  const base = { at: at.toISOString(), hourUtc: at.getUTCHours(), weekday: at.getUTCDay(), kind };
  if (kind === 'option') { const o = O.parseOcc(symbol); symbol = o.underlying; base.option = o; }
  if (kind === 'polymarket') return base;
  const [c, n] = await Promise.all([M.candles(symbol, '1d', '1y'), news({ symbol, limit: 15 }).catch(() => ({ mood: 0 }))]);
  const a = analyze(c, { level: 'pro' });
  const s50 = c.candles.length >= 50 ? c.candles.slice(-50).reduce((s, x) => s + x.close, 0) / 50 : null;
  return { ...base, price: a.last, score: a.score, stance: a.stance, rsi: a.rsi != null ? +a.rsi.toFixed(1) : null, atr: a.atr, atrPct: a.atr ? +((a.atr / a.last) * 100).toFixed(2) : null, aboveSma50: s50 ? a.last > s50 : null, newsMood: n.mood };
}
