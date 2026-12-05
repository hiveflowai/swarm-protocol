// News from public RSS feeds (Bloomberg Markets, CNBC, MarketWatch, Yahoo Finance, Google News per
// symbol), with a simple word-list sentiment so the coach and the chart can use it. Bloomberg
// Terminal content needs a BLPAPI license and lives behind a connector, not here.
let fetchImpl = (...a) => fetch(...a);
export const setFetch = (f) => { fetchImpl = f; cache.clear(); };
const cache = new Map();

export const FEEDS = {
  bloomberg: { name: 'Bloomberg Markets', url: 'https://feeds.bloomberg.com/markets/news.rss' },
  bloombergTech: { name: 'Bloomberg Technology', url: 'https://feeds.bloomberg.com/technology/news.rss' },
  cnbc: { name: 'CNBC', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html' },
  cnbcMarkets: { name: 'CNBC Markets', url: 'https://www.cnbc.com/id/20910258/device/rss/rss.html' },
  marketwatch: { name: 'MarketWatch', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories' },
  yahoo: { name: 'Yahoo Finance', url: 'https://finance.yahoo.com/news/rssindex' },
  coindesk: { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  elfinanciero: { name: 'El Financiero', url: 'https://www.elfinanciero.com.mx/arc/outboundfeeds/rss/?outputType=xml' },
};

const decode = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;|&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/\s+/g, ' ').trim();
const tag = (block, name) => decode((new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(block) || [])[1]);

export function parseRss(xml, source) {
  const items = [];
  for (const m of String(xml).matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)) {
    const b = m[0];
    const link = tag(b, 'link') || (/<link[^>]+href="([^"]+)"/i.exec(b) || [])[1] || '';
    const title = tag(b, 'title');
    if (!title) continue;
    const date = Date.parse(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')) || null;
    items.push({ title, link, source: tag(b, 'source') || source, published: date, summary: tag(b, 'description').slice(0, 400) });
  }
  return items;
}

// headline words for the sentiment score; the Spanish ones cover the El Financiero feed
const POS = ['beat', 'beats', 'surge', 'surges', 'soar', 'soars', 'rally', 'rallies', 'jump', 'jumps', 'record', 'upgrade', 'upgraded', 'growth', 'profit', 'gains', 'rises', 'rise', 'bullish', 'strong', 'raises', 'hikes outlook', 'approval', 'sube', 'gana', 'récord', 'crece', 'alza'];
const NEG = ['miss', 'misses', 'plunge', 'plunges', 'slump', 'tumble', 'tumbles', 'falls', 'fall', 'drop', 'drops', 'downgrade', 'downgraded', 'loss', 'losses', 'cut', 'cuts', 'lawsuit', 'probe', 'recession', 'bearish', 'weak', 'warns', 'layoffs', 'crash', 'fraud', 'baja', 'cae', 'pierde', 'caída', 'recorte'];
export function sentiment(text) {
  const t = ` ${String(text).toLowerCase()} `;
  let s = 0;
  for (const w of POS) if (t.includes(` ${w} `) || t.includes(` ${w},`) || t.includes(` ${w}.`)) s++;
  for (const w of NEG) if (t.includes(` ${w} `) || t.includes(` ${w},`) || t.includes(` ${w}.`)) s--;
  return Math.max(-1, Math.min(1, s / 2));
}

async function feed(url, source) {
  const c = cache.get(url);
  if (c && Date.now() - c.at < 5 * 60e3) return c.items;
  try {
    const r = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0 Investal/0.1', accept: 'application/rss+xml, application/xml, text/xml' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(String(r.status));
    const items = parseRss(await r.text(), source).map((x) => ({ ...x, sentiment: sentiment(`${x.title} ${x.summary}`) }));
    cache.set(url, { at: Date.now(), items });
    return items;
  } catch { return c?.items || []; }
}

/** Headlines: general (all feeds) or for a symbol/topic (Google News search + filtered feeds). */
export async function news({ symbol, q, sources, limit = 40 } = {}) {
  const topic = q || (symbol ? symbolTopic(symbol) : '');
  const keys = sources?.length ? sources.filter((k) => FEEDS[k]) : Object.keys(FEEDS);
  const lists = await Promise.all([
    ...keys.map((k) => feed(FEEDS[k].url, FEEDS[k].name)),
    topic ? feed(`https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-US&gl=US&ceid=US:en`, 'Google News') : Promise.resolve([]),
    topic ? feed(`https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=es-419&gl=MX&ceid=MX:es-419`, 'Google News (MX)') : Promise.resolve([]),
  ]);
  let all = lists.flat();
  if (topic) {
    const words = topic.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && !['stock', 'price', 'acciones'].includes(w));
    all = all.filter((x) => x.source.startsWith('Google') || words.some((w) => `${x.title} ${x.summary}`.toLowerCase().includes(w)));
  }
  const seen = new Set();
  all = all.filter((x) => { const k = x.title.toLowerCase().slice(0, 80); if (seen.has(k)) return false; seen.add(k); return true; });
  all.sort((a, b) => (b.published || 0) - (a.published || 0));
  const items = all.slice(0, limit);
  const mood = items.length ? items.reduce((s, x) => s + x.sentiment, 0) / items.length : 0;
  return { topic: topic || null, mood: +mood.toFixed(2), items };
}

const NAMES = { 'GC=F': 'gold price', 'SI=F': 'silver price', 'CL=F': 'oil price', 'BTC-USD': 'bitcoin', 'ETH-USD': 'ethereum', 'SOL-USD': 'solana', '^GSPC': 'S&P 500', '^NDX': 'Nasdaq 100', 'USDMXN=X': 'peso dollar', 'USDJPY=X': 'yen dollar', 'EURUSD=X': 'euro dollar', SPY: 'S&P 500 SPY', GLD: 'gold GLD' };
export function symbolTopic(symbol) {
  const s = String(symbol).toUpperCase();
  if (NAMES[s]) return NAMES[s];
  if (s.startsWith('PM:')) return s.slice(3).replace(/-/g, ' ');
  return `${s.replace(/\.MX$/, '').replace(/[=^]/g, '')} stock`;
}
