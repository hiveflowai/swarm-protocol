// The currency a price is quoted in, so every answer says "120.50 MXN" and not just "120.50".
// Yahoo's own `currency` wins when we have it; otherwise it comes from the shape of the symbol:
// exchange suffix (.MX pesos, .L pence, .TO canadian dollars…), FX pair (USDMXN=X is pesos per
// dollar), crypto pair (BTC-USD), Polymarket (USDC). Indices are points, not money.

export const NAMES = {
  USD: 'US dollars', MXN: 'Mexican pesos', EUR: 'euros', GBP: 'British pounds', GBp: 'pence (hundredths of a pound)',
  JPY: 'Japanese yen', CAD: 'Canadian dollars', CHF: 'Swiss francs', AUD: 'Australian dollars', BRL: 'Brazilian reais',
  CNY: 'Chinese yuan', HKD: 'Hong Kong dollars', INR: 'Indian rupees', KRW: 'South Korean won', ARS: 'Argentine pesos', CLP: 'Chilean pesos',
  COP: 'Colombian pesos', PEN: 'Peruvian soles', USDT: 'USDT (digital dollar)', USDC: 'USDC (digital dollar)', ILA: 'agorot (hundredths of a shekel)',
  ZAc: 'South African cents',
};

// Yahoo exchange suffix → currency
const SUFFIX = {
  MX: 'MXN', L: 'GBp', IL: 'GBp', TO: 'CAD', V: 'CAD', NE: 'CAD', T: 'JPY', DE: 'EUR', F: 'EUR', PA: 'EUR', MC: 'EUR', AS: 'EUR',
  MI: 'EUR', BR: 'EUR', LS: 'EUR', VI: 'EUR', HE: 'EUR', IR: 'EUR', SW: 'CHF', AX: 'AUD', SA: 'BRL', HK: 'HKD', SS: 'CNY',
  SZ: 'CNY', NS: 'INR', BO: 'INR', KS: 'KRW', KQ: 'KRW', BA: 'ARS', SN: 'CLP', CL: 'COP', LM: 'PEN', TA: 'ILA', JO: 'ZAc',
};
// index → currency of its market (the value itself is in points)
const INDEX = { '^MXX': 'MXN', '^N225': 'JPY', '^FTSE': 'GBP', '^GDAXI': 'EUR', '^FCHI': 'EUR', '^STOXX50E': 'EUR', '^IBEX': 'EUR', '^HSI': 'HKD', '^BVSP': 'BRL', '^GSPTSE': 'CAD', '^AXJO': 'AUD', '^MERV': 'ARS' };

const MINOR = new Set(['GBp', 'ILA', 'ZAc']); // Yahoo quotes London, Tel Aviv and Johannesburg in cents

/** ISO code of the currency `symbol` trades in. `hint` is the currency the data source reported. */
export function currencyOf(symbol, hint) {
  if (hint) return MINOR.has(hint) ? hint : String(hint).toUpperCase();
  const s = String(symbol || '').trim().toUpperCase();
  if (s.startsWith('PM:')) return 'USDC';
  const occ = /^([A-Z.]+?)\d{6}[CP]\d{8}$/.exec(s);
  if (occ) return currencyOf(occ[1]);
  const fx = /^([A-Z]{3})?([A-Z]{3})=X$/.exec(s);
  if (fx) return fx[2]; // EURUSD=X → USD per EUR; MXN=X → MXN per USD
  const cr = /-(USDT|USDC|USD|EUR|MXN|GBP|JPY)$/.exec(s);
  if (cr) return cr[1];
  if (s.startsWith('^')) return INDEX[s] || 'USD';
  const dot = /\.([A-Z]{1,2})$/.exec(s);
  if (dot && SUFFIX[dot[1]]) return SUFFIX[dot[1]];
  return 'USD';
}

/** For FX pairs, the base currency the price is "per": USDMXN=X → USD. */
export function baseOf(symbol) {
  const fx = /^([A-Z]{3})?([A-Z]{3})=X$/.exec(String(symbol || '').toUpperCase());
  return fx ? fx[1] || 'USD' : null;
}

export const currencyName = (code) => NAMES[code] || code;

/** "1,234.50 MXN", "17.2310 MXN per USD", "5,900.12 points". */
export function priceText(n, { symbol, currency, kind } = {}) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  n = Number(n);
  const v = Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n.toFixed(Math.abs(n) < 2 ? 4 : 2);
  const s = String(symbol || '').toUpperCase();
  kind = kind || (s.startsWith('^') ? 'index' : s.endsWith('=X') ? 'fx' : '');
  const cur = currency || currencyOf(symbol);
  if (kind === 'index') return `${v} points`;
  if (kind === 'fx') { const b = baseOf(symbol); return b ? `${v} ${cur} per ${b}` : `${v} ${cur}`; }
  return `${v} ${cur}`;
}

/** Money amounts (cost, risk, P&L): "$1,000.00 USD", "-$250.00 MXN". */
export const moneyIn = (n, cur = 'USD') => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
