// TradingView watchlist export (Watchlist → Advanced view → "Download list as TXT"): symbols with
// their exchange prefix, separated by commas, and sections as "###Name". This turns each one into
// the symbol Investal uses (Yahoo Finance style): NASDAQ:ANT → ANT, BMV:WALMEX → WALMEX.MX,
// COMEX:GC1! → GC=F, FX:USDJPY → USDJPY=X, BINANCE:BTCUSDT → BTC-USD, SP:SPX → ^GSPC.

// exchanges whose tickers are plain US tickers on Yahoo
const US = new Set(['NASDAQ', 'NYSE', 'AMEX', 'NYSEARCA', 'ARCA', 'NYSEAMERICAN', 'BATS', 'CBOE', 'CBOEBZX', 'OTC', 'OTCMKTS', 'IEX', 'NYSEMKT']);
// other stock exchanges → Yahoo suffix
const SUFFIX = { BMV: '.MX', BIVA: '.MX', TSX: '.TO', TSXV: '.V', LSE: '.L', XETR: '.DE', FWB: '.F', EURONEXT: '.PA', BME: '.MC', MIL: '.MI', SIX: '.SW', ASX: '.AX', HKEX: '.HK', TSE: '.T', BOVESPA: '.SA', BCBA: '.BA', BCS: '.SN', BVC: '.CL', NSE: '.NS', BSE: '.BO', KRX: '.KS', SGX: '.SI' };
const FX = new Set(['FX', 'FX_IDC', 'OANDA', 'FOREXCOM', 'SAXO', 'FXCM', 'PEPPERSTONE', 'ICMARKETS', 'CAPITALCOM', 'EIGHTCAP', 'BLACKBULL']);
const CRYPTO = new Set(['BINANCE', 'BINANCEUS', 'COINBASE', 'BITSTAMP', 'KRAKEN', 'BITSO', 'BYBIT', 'OKX', 'BITFINEX', 'GEMINI', 'KUCOIN', 'CRYPTO', 'CRYPTOCAP', 'BITGET', 'MEXC', 'HTX', 'POLONIEX', 'BITMEX', 'DERIBIT', 'PHEMEX']);
const FUTURES = new Set(['COMEX', 'NYMEX', 'CBOT', 'CME', 'CME_MINI', 'ICEUS', 'ICEEUR', 'COMEX_MINI', 'NYMEX_MINI', 'CBOT_MINI', 'MEXDER']);
// well-known index and CFD names
const KNOWN = {
  'SP:SPX': '^GSPC', 'TVC:SPX': '^GSPC', 'SPX': '^GSPC', 'NASDAQ:NDX': '^NDX', 'TVC:NDX': '^NDX', 'NASDAQ:IXIC': '^IXIC', 'TVC:IXIC': '^IXIC',
  'DJ:DJI': '^DJI', 'TVC:DJI': '^DJI', 'TVC:RUT': '^RUT', 'RUSSELL:RUT': '^RUT', 'TVC:VIX': '^VIX', 'CBOE:VIX': '^VIX',
  'BMV:ME': '^MXX', 'TVC:MXX': '^MXX', 'BMV:IPC': '^MXX', 'TVC:DXY': 'DX-Y.NYB', 'TVC:GOLD': 'GC=F', 'OANDA:XAUUSD': 'GC=F', 'TVC:SILVER': 'SI=F', 'OANDA:XAGUSD': 'SI=F',
  'TVC:USOIL': 'CL=F', 'TVC:UKOIL': 'BZ=F', 'TVC:US10Y': '^TNX', 'TVC:US30Y': '^TYX', 'TVC:US05Y': '^FVX', 'TVC:NI225': '^N225', 'TVC:DEU40': '^GDAXI', 'TVC:UKX': '^FTSE', 'TVC:HSI': '^HSI',
  'CRYPTOCAP:BTC': 'BTC-USD', 'CRYPTOCAP:ETH': 'ETH-USD',
};
const QUOTES = ['USDT', 'USDC', 'BUSD', 'USD', 'MXN', 'EUR', 'BTC', 'ETH'];

/** One TradingView symbol → { symbol, how } (symbol null when it can't be mapped). */
export function mapSymbol(raw) {
  const tv = String(raw || '').trim().toUpperCase();
  if (!tv) return { symbol: null, how: 'empty' };
  if (KNOWN[tv]) return { symbol: KNOWN[tv], how: 'known index or CFD' };
  const [ex, tick] = tv.includes(':') ? tv.split(':', 2) : ['', tv];
  const t = tick.replace(/\s+/g, '');
  if (!t) return { symbol: null, how: 'no ticker' };
  if (/[!]$/.test(t) || FUTURES.has(ex)) {
    const root = t.replace(/\d*!$/, '').replace(/[FGHJKMNQUVXZ]\d{4}$/, ''); // GC1!, ES1!, CLZ2026 → GC, ES, CL
    return root ? { symbol: `${root}=F`, how: 'continuous future' } : { symbol: null, how: 'future without a root' };
  }
  if (FX.has(ex) || (/^[A-Z]{6}$/.test(t) && ex === '')) {
    if (/^X(AU|AG|PT|PD)USD$/.test(t)) return { symbol: { XAU: 'GC=F', XAG: 'SI=F', XPT: 'PL=F', XPD: 'PA=F' }[t.slice(0, 3)], how: 'metal (future)' };
    if (/^[A-Z]{6}$/.test(t)) return { symbol: `${t}=X`, how: 'currency pair' };
  }
  if (CRYPTO.has(ex)) {
    const q = QUOTES.find((x) => t.endsWith(x) && t.length > x.length);
    if (ex === 'CRYPTOCAP') return { symbol: `${t}-USD`, how: 'crypto' };
    if (!q) return { symbol: `${t}-USD`, how: 'crypto' };
    const base = t.slice(0, -q.length);
    return { symbol: `${base}-${['USDT', 'USDC', 'BUSD'].includes(q) ? 'USD' : q}`, how: 'crypto' };
  }
  if (SUFFIX[ex]) return { symbol: `${t.replace(/\*$/, '')}${SUFFIX[ex]}`, how: `stock (${ex})` };
  if (US.has(ex) || ex === '') return { symbol: t.replace(/\./g, '-'), how: ex ? `stock or ETF (${ex})` : 'no exchange: taken as US' };
  if (ex === 'TVC' || ex === 'INDEX') return { symbol: `^${t}`, how: 'index (to be confirmed)' };
  return { symbol: t.replace(/\./g, '-'), how: `exchange ${ex} has no mapping: the ticker is taken as is` };
}

/** The whole .txt → [{ tv, symbol, how, section }] in order, without duplicates. */
export function parseWatchlist(text) {
  const out = [], seen = new Set();
  let section = null;
  for (const part of String(text || '').replace(/\r/g, '').split(/[,\n]/)) {
    const p = part.trim();
    if (!p) continue;
    if (p.startsWith('###')) { section = p.replace(/^#+/, '').trim() || null; continue; }
    const m = mapSymbol(p);
    const key = m.symbol || p;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ tv: p, symbol: m.symbol, how: m.how, section });
  }
  return out;
}
