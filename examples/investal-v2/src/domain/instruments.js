// What each instrument IS, the way a multi-asset broker (Interactive Brokers) models it: contract
// multiplier, tick, how much margin it takes, contract months, FX lots and pips, how a bond is
// priced from its yield, and when a mutual fund order fills. The simulator and the ticket read
// everything from here, so P&L, margin and costs come out right for each asset class.
// Margins are approximate (a % of the contract's value): real ones change with volatility.

// ---- futures: root → contract ----
// mult = units per contract (P&L per 1.00 of price); tick = minimum move; months = listed months
const Q = 'HMUZ', ALL = 'FGHJKMNQUVXZ';
export const FUTURES = {
  ES: { name: 'E-mini S&P 500', mult: 50, tick: 0.25, margin: 0.06, months: Q, exchange: 'CME', unit: 'puntos del índice' },
  MES: { name: 'Micro E-mini S&P 500', mult: 5, tick: 0.25, margin: 0.06, months: Q, exchange: 'CME', unit: 'puntos del índice' },
  NQ: { name: 'E-mini Nasdaq 100', mult: 20, tick: 0.25, margin: 0.07, months: Q, exchange: 'CME', unit: 'puntos del índice' },
  MNQ: { name: 'Micro E-mini Nasdaq 100', mult: 2, tick: 0.25, margin: 0.07, months: Q, exchange: 'CME', unit: 'puntos del índice' },
  YM: { name: 'E-mini Dow', mult: 5, tick: 1, margin: 0.06, months: Q, exchange: 'CBOT', unit: 'puntos del índice' },
  MYM: { name: 'Micro E-mini Dow', mult: 0.5, tick: 1, margin: 0.06, months: Q, exchange: 'CBOT', unit: 'puntos del índice' },
  RTY: { name: 'E-mini Russell 2000', mult: 50, tick: 0.1, margin: 0.07, months: Q, exchange: 'CME', unit: 'puntos del índice' },
  M2K: { name: 'Micro E-mini Russell 2000', mult: 5, tick: 0.1, margin: 0.07, months: Q, exchange: 'CME', unit: 'puntos del índice' },
  GC: { name: 'Oro', mult: 100, tick: 0.1, margin: 0.08, months: 'GJMQVZ', exchange: 'COMEX', unit: 'onzas troy' },
  MGC: { name: 'Micro oro', mult: 10, tick: 0.1, margin: 0.08, months: 'GJMQVZ', exchange: 'COMEX', unit: 'onzas troy' },
  SI: { name: 'Plata', mult: 5000, tick: 0.005, margin: 0.1, months: 'HKNUZ', exchange: 'COMEX', unit: 'onzas troy' },
  SIL: { name: 'Micro plata', mult: 1000, tick: 0.005, margin: 0.1, months: 'HKNUZ', exchange: 'COMEX', unit: 'onzas troy' },
  HG: { name: 'Cobre', mult: 25000, tick: 0.0005, margin: 0.08, months: 'HKNUZ', exchange: 'COMEX', unit: 'libras' },
  PL: { name: 'Platino', mult: 50, tick: 0.1, margin: 0.08, months: 'FJNV', exchange: 'NYMEX', unit: 'onzas troy' },
  PA: { name: 'Paladio', mult: 100, tick: 0.5, margin: 0.12, months: 'HMUZ', exchange: 'NYMEX', unit: 'onzas troy' },
  CL: { name: 'Petróleo WTI', mult: 1000, tick: 0.01, margin: 0.1, months: ALL, exchange: 'NYMEX', unit: 'barriles' },
  MCL: { name: 'Micro petróleo WTI', mult: 100, tick: 0.01, margin: 0.1, months: ALL, exchange: 'NYMEX', unit: 'barriles' },
  BZ: { name: 'Petróleo Brent', mult: 1000, tick: 0.01, margin: 0.1, months: ALL, exchange: 'NYMEX', unit: 'barriles' },
  NG: { name: 'Gas natural', mult: 10000, tick: 0.001, margin: 0.15, months: ALL, exchange: 'NYMEX', unit: 'MMBtu' },
  RB: { name: 'Gasolina RBOB', mult: 42000, tick: 0.0001, margin: 0.1, months: ALL, exchange: 'NYMEX', unit: 'galones' },
  HO: { name: 'Diésel (heating oil)', mult: 42000, tick: 0.0001, margin: 0.1, months: ALL, exchange: 'NYMEX', unit: 'galones' },
  ZC: { name: 'Maíz', mult: 50, tick: 0.25, margin: 0.06, months: 'HKNUZ', exchange: 'CBOT', unit: 'centavos por bushel (×5,000 bushels)' },
  ZS: { name: 'Soya', mult: 50, tick: 0.25, margin: 0.06, months: 'FHKNQUX', exchange: 'CBOT', unit: 'centavos por bushel (×5,000 bushels)' },
  ZW: { name: 'Trigo', mult: 50, tick: 0.25, margin: 0.07, months: 'HKNUZ', exchange: 'CBOT', unit: 'centavos por bushel (×5,000 bushels)' },
  KC: { name: 'Café', mult: 375, tick: 0.05, margin: 0.1, months: 'HKNUZ', exchange: 'ICE', unit: 'centavos por libra (×37,500 libras)' },
  SB: { name: 'Azúcar', mult: 1120, tick: 0.01, margin: 0.08, months: 'HKNV', exchange: 'ICE', unit: 'centavos por libra (×112,000 libras)' },
  CC: { name: 'Cacao', mult: 10, tick: 1, margin: 0.15, months: 'HKNUZ', exchange: 'ICE', unit: 'toneladas métricas' },
  ZB: { name: 'Bono del Tesoro 30 años', mult: 1000, tick: 1 / 32, margin: 0.04, months: Q, exchange: 'CBOT', unit: 'puntos de 1,000 USD' },
  ZN: { name: 'Nota del Tesoro 10 años', mult: 1000, tick: 1 / 64, margin: 0.03, months: Q, exchange: 'CBOT', unit: 'puntos de 1,000 USD' },
  ZF: { name: 'Nota del Tesoro 5 años', mult: 1000, tick: 1 / 128, margin: 0.02, months: Q, exchange: 'CBOT', unit: 'puntos de 1,000 USD' },
  ZT: { name: 'Nota del Tesoro 2 años', mult: 2000, tick: 1 / 256, margin: 0.015, months: Q, exchange: 'CBOT', unit: 'puntos de 2,000 USD' },
  '6E': { name: 'Euro', mult: 125000, tick: 0.00005, margin: 0.03, months: Q, exchange: 'CME', unit: 'euros' },
  '6J': { name: 'Yen', mult: 12500000, tick: 0.0000005, margin: 0.04, months: Q, exchange: 'CME', unit: 'yenes' },
  '6B': { name: 'Libra', mult: 62500, tick: 0.0001, margin: 0.04, months: Q, exchange: 'CME', unit: 'libras' },
  '6M': { name: 'Peso mexicano', mult: 500000, tick: 0.00001, margin: 0.05, months: Q, exchange: 'CME', unit: 'pesos' },
  '6C': { name: 'Dólar canadiense', mult: 100000, tick: 0.00005, margin: 0.03, months: Q, exchange: 'CME', unit: 'dólares canadienses' },
  BTC: { name: 'Bitcoin (CME)', mult: 5, tick: 5, margin: 0.4, months: ALL, exchange: 'CME', unit: 'bitcoins' },
  MBT: { name: 'Micro Bitcoin (CME)', mult: 0.1, tick: 5, margin: 0.4, months: ALL, exchange: 'CME', unit: 'bitcoins' },
  ETH: { name: 'Ether (CME)', mult: 50, tick: 0.25, margin: 0.45, months: ALL, exchange: 'CME', unit: 'ethers' },
  VX: { name: 'Futuro del VIX', mult: 1000, tick: 0.05, margin: 0.25, months: ALL, exchange: 'CFE', unit: 'puntos del VIX' },
};
const MONTH_CODE = 'FGHJKMNQUVXZ';
export const MONTH_NAME = { F: 'enero', G: 'febrero', H: 'marzo', J: 'abril', K: 'mayo', M: 'junio', N: 'julio', Q: 'agosto', U: 'septiembre', V: 'octubre', X: 'noviembre', Z: 'diciembre' };

/** The front contract a continuous future (GC=F) points at: code like GCZ26 and its month. */
export function frontContract(root, at = new Date()) {
  const f = FUTURES[root];
  if (!f) return null;
  // the front month rolls about a week before the month ends; quarterly index futures expire the 3rd Friday
  for (let k = 0; k < 24; k++) {
    const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + k, 1));
    const code = MONTH_CODE[d.getUTCMonth()];
    if (!f.months.includes(code)) continue;
    const roll = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), f.months === Q ? 10 : -6));
    if (roll <= at) continue;
    return { code: `${root}${code}${String(d.getUTCFullYear()).slice(2)}`, month: `${MONTH_NAME[code]} ${d.getUTCFullYear()}`, rollsAround: roll.toISOString().slice(0, 10) };
  }
  return null;
}

// ---- forex ----
const MAJORS = new Set(['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'NZDUSD']);
export function fxSpec(symbol) {
  const m = /^([A-Z]{3})([A-Z]{3})=X$/.exec(String(symbol).toUpperCase());
  if (!m) return null;
  const [, base, quote] = m, pair = base + quote;
  const major = MAJORS.has(pair);
  return {
    base, quote, pair, major,
    pip: quote === 'JPY' ? 0.01 : 0.0001,
    lot: 100000, mini: 10000, micro: 1000,
    leverage: major ? 50 : 20, margin: major ? 0.02 : 0.05, // US retail limits: 50:1 majors, 20:1 the rest
  };
}

// ---- bonds (from their yield) ----
// BOND:US3M … BOND:US30Y follow the Treasury yields Yahoo publishes; CETES need a Banxico token.
export const BONDS = {
  US3M: { name: 'Bono del Tesoro EE.UU. 3 meses', yield: '^IRX', years: 0.25, currency: 'USD', face: 1000 },
  US5Y: { name: 'Nota del Tesoro EE.UU. 5 años', yield: '^FVX', years: 5, currency: 'USD', face: 1000 },
  US10Y: { name: 'Nota del Tesoro EE.UU. 10 años', yield: '^TNX', years: 10, currency: 'USD', face: 1000 },
  US30Y: { name: 'Bono del Tesoro EE.UU. 30 años', yield: '^TYX', years: 30, currency: 'USD', face: 1000 },
  CETES28: { name: 'CETES 28 días', banxico: 'SF43936', years: 28 / 360, currency: 'MXN', face: 10 },
  CETES91: { name: 'CETES 91 días', banxico: 'SF43939', years: 91 / 360, currency: 'MXN', face: 10 },
  CETES182: { name: 'CETES 182 días', banxico: 'SF43942', years: 182 / 360, currency: 'MXN', face: 10 },
  CETES364: { name: 'CETES 364 días', banxico: 'SF43945', years: 364 / 360, currency: 'MXN', face: 10 },
};
/** Price per 100 of face of a zero-coupon bond at yield y% for `years` (CETES: simple discount). */
export function bondPrice(yieldPct, years, { simple = false } = {}) {
  const y = Number(yieldPct) / 100;
  return simple ? 100 / (1 + y * years) : 100 / Math.pow(1 + y, years);
}

// ---- everything together ----
const FUT_RE = /^([A-Z0-9]{1,4})=F$/;
/**
 * spec(symbol, kind) → how the simulator must treat it:
 * { kind, mult, margin (fraction of notional, null = pay in full), tick, currency hint, label, ... }
 */
export function spec(symbol, kind) {
  const s = String(symbol || '').toUpperCase();
  if (kind === 'option' || /^[A-Z.]+\d{6}[CP]\d{8}$/.test(s)) return { kind: 'option', mult: 100, margin: null, label: 'contrato de opción (100 acciones)' };
  const fut = FUT_RE.exec(s);
  if (fut) {
    const f = FUTURES[fut[1]];
    if (f) return { kind: 'future', root: fut[1], mult: f.mult, tick: f.tick, tickValue: f.tick * f.mult, margin: f.margin, name: f.name, exchange: f.exchange, unit: f.unit, front: frontContract(fut[1]), label: `contrato de ${f.name} (${f.mult.toLocaleString('en-US')} ${f.unit})` };
    return { kind: 'future', root: fut[1], mult: 1, margin: 0.1, label: 'contrato de futuro (multiplicador desconocido: se toma 1)', unknown: true };
  }
  if (s.endsWith('=X')) { const fx = fxSpec(s); if (fx) return { kind: 'fx', mult: 1, margin: fx.margin, ...fx, label: `unidades de ${fx.base} (1 lote = 100,000)` }; }
  if (s.startsWith('BOND:')) { const b = BONDS[s.slice(5)]; if (b) return { kind: 'bond', mult: b.face / 100, margin: null, ...b, label: `bonos de ${b.face.toLocaleString('en-US')} ${b.currency} de valor nominal` }; }
  if (kind === 'fund') return { kind: 'fund', mult: 1, margin: null, nav: true, label: 'participaciones del fondo (al precio de cierre del día)' };
  if (kind === 'polymarket') return { kind, mult: 1, margin: null, label: 'acciones del resultado' };
  if (kind === 'crypto') return { kind, mult: 1, margin: null, label: 'unidades' };
  return { kind: kind || 'stock', mult: 1, margin: null, label: kind === 'etf' ? 'acciones del ETF' : 'acciones' };
}
/** Instruments whose position holds margin, not the full value (futures, FX): cash moves only by P&L. */
export const usesMargin = (sp) => sp.kind === 'future' || sp.kind === 'fx';
