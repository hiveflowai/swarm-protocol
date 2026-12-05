// Tutor: glossary, a path from beginner to pro with practice tasks inside the app, and
// "explain this" for charts, orders and terms. the configured model writes the answer when there is one;
// otherwise the rule-based analysis and the glossary answer.
import * as ai from './ai.js';
import { currencyName, priceText } from './currency.js';

export const GLOSSARY = {
  'stock': 'A piece of a company. If you buy a share of Apple, you own a tiny fraction of Apple and gain if its price rises or if it pays dividends.',
  'ETF': 'A fund you buy like a stock that holds many things at once. SPY holds the 500 largest US companies; GLD tracks the price of gold. It is the simplest way to diversify.',
  'index': 'A number that summarizes a group of stocks, like the S&P 500 or Mexico\'s IPC. You cannot buy it directly: you buy an ETF that tracks it.',
  'option': 'A contract that gives you the right (not the obligation) to buy (call) or sell (put) 100 shares at a fixed price (strike) before a date (expiry). You pay a premium; when buying, the most you can lose is that premium.',
  'call': 'An option to buy: it gains value if the price rises above the strike.',
  'put': 'An option to sell: it gains value if the price falls below the strike. Used as insurance for a portfolio.',
  'strike': 'The fixed price at which an option lets you buy or sell.',
  'premium': 'What an option costs. It is quoted per share, and each contract is 100 shares: a premium of 2.50 costs 250 USD.',
  'delta': 'How much an option\'s price changes if the underlying rises 1 USD. Delta 0.50 = the option rises 0.50. It is also roughly the probability that it ends with value.',
  'theta': 'The value an option loses each day just from time passing. It works against the option buyer.',
  'volatility': 'How much a price moves. More volatility = more risk and more expensive options.',
  'future': 'A contract to buy or sell something (gold, oil, an index) on a future date at a price set today. GC=F is the gold future.',
  'currency pair': 'One currency against another. USDMXN = how many pesos one dollar costs.',
  'crypto': 'Digital currencies like Bitcoin. They trade 24/7 and are much more volatile than stocks.',
  'Polymarket': 'A prediction market: you buy "Yes" or "No" shares on an event. Each share pays 1 USD if you are right. The price is the probability the market gives the event.',
  'candle': 'Each bar on the chart: it shows the open, high, low and close of a period. Green if it closed above where it opened, red if it closed below.',
  'trend': 'The general direction of the price. Up: ever higher highs and lows. Down: ever lower ones.',
  'moving average': 'The average price of the last N periods. It smooths out the noise and shows the trend. The most used: 20, 50 and 200.',
  'EMA': 'Exponential moving average: gives more weight to recent prices, so it reacts faster.',
  'RSI': 'Relative strength index (0 to 100). Above 70 = overbought (it rose very fast); below 30 = oversold.',
  'MACD': 'The difference between a fast and a slow average, with a signal line. When it crosses its signal upward, momentum is bullish.',
  'Bollinger': 'Bands 2 standard deviations from the 20-period average. The price spends ~95% of the time inside them; when they narrow, a strong move often follows.',
  'ATR': 'Average true range: how much the price moves per candle on average. Used to place stops and size positions.',
  'VWAP': 'The day\'s volume-weighted average price. Institutions use it as an intraday "fair price" reference.',
  'support': 'A price where buyers showed up before and the price bounced.',
  'resistance': 'A price where sellers showed up before and the price stalled.',
  'volume': 'How many shares or contracts traded. A move on heavy volume has more conviction.',
  'stop-loss': 'An order that sells automatically if the price reaches a level, to limit the loss. The number one tool of a trader who survives.',
  'take-profit': 'An order that closes the trade at a profit when the price reaches your target.',
  'market order': 'Buy or sell now, at the best available price.',
  'limit order': 'Buy only if the price falls to your limit (or sell only if it rises to it). There is no guarantee it fills.',
  'stop order': 'Triggers when the price touches a level; used to get out of losses or to enter breakouts.',
  'short': 'Selling something you do not own (borrowed) to buy it back cheaper. You gain if it falls. The loss has no cap if it rises.',
  'leverage': 'Trading with more money than you have. It multiplies gains and losses alike.',
  'R': 'The unit of risk: what you lose if your stop is hit. Making 2R is making twice what you risked.',
  'risk/reward': 'How much you can gain against how much you risk. At 2 to 1 you can be right only 40% of the time and still come out ahead.',
  'drawdown': 'The fall from your account\'s highest point. A 50% drawdown needs +100% to recover.',
  'Sharpe': 'Return divided by its volatility. Above 1 is good; above 2 is excellent (or overfitted).',
  'profit factor': 'Total gains divided by total losses. Above 1.5 is a solid strategy.',
  'backtest': 'Testing a strategy on past data to see how it would have done. It does not guarantee the future.',
  'overfitting': 'When a strategy fits the past so closely that it memorizes the noise and fails on new data. You catch it by testing out of sample.',
  'slippage': 'The difference between the price you expected and the one you got. It grows with large orders or illiquid markets.',
  'diversification': 'Spreading money across things that do not move together, so one mistake does not knock you out of the game.',
  'position size': 'How many shares to buy. Professional rule: size = (account × % risk) ÷ distance to the stop.',
};

export const PATH = [
  { level: 'beginner', title: '1. How to read a candle', goal: 'Open the daily SPY chart and find 3 big green candles and 3 red ones.', terms: ['candle', 'trend', 'volume'], tab: 'chart', symbol: 'SPY' },
  { level: 'beginner', title: '2. Stocks, ETFs, gold and crypto', goal: 'Add a stock, an ETF, gold (GC=F) and Bitcoin (BTC-USD) to your watchlist and compare how much they moved today.', terms: ['stock', 'ETF', 'future', 'crypto'], tab: 'markets' },
  { level: 'beginner', title: '3. Your first buy with a stop', goal: 'Buy 10 shares of SPY in the simulator with a stop-loss at 2 ATR.', terms: ['market order', 'stop-loss', 'ATR'], tab: 'simulator', symbol: 'SPY' },
  { level: 'beginner', title: '4. Moving averages and trend', goal: 'On the chart, turn on the 50 and 200 averages. Is the price above or below them?', terms: ['moving average', 'trend'], tab: 'chart', symbol: 'AAPL' },
  { level: 'beginner', title: '5. How much to risk', goal: 'Use the analysis plan to work out the size that risks 1% of your account.', terms: ['position size', 'R', 'risk/reward'], tab: 'chart' },
  { level: 'intermediate', title: '6. RSI and MACD', goal: 'On the NVDA chart, find the last time RSI left oversold and see what happened next.', terms: ['RSI', 'MACD'], tab: 'chart', symbol: 'NVDA' },
  { level: 'intermediate', title: '7. Support and resistance', goal: 'Place a buy limit order at the nearest support of some ETF.', terms: ['support', 'resistance', 'limit order'], tab: 'simulator' },
  { level: 'intermediate', title: '8. News and price', goal: 'Read the news for a symbol that moved more than 3% today and write in your journal why you think it moved.', terms: ['volatility'], tab: 'news' },
  { level: 'intermediate', title: '9. Your first backtest', goal: 'Run the moving-average crossover on SPY and compare it with buy and hold.', terms: ['backtest', 'drawdown', 'Sharpe'], tab: 'algorithms' },
  { level: 'intermediate', title: '10. Prediction markets', goal: 'Buy 100 "Yes" shares of a Polymarket market you think is mispriced and write down why.', terms: ['Polymarket'], tab: 'polymarket' },
  { level: 'pro', title: '11. Options: calls and puts', goal: 'Open the AAPL option chain and buy a call with a delta near 0.30.', terms: ['option', 'call', 'put', 'delta', 'theta', 'premium'], tab: 'simulator' },
  { level: 'pro', title: '12. Optimize without fooling yourself', goal: 'Optimize the Donchian breakout and check whether the parameters hold up out of sample.', terms: ['overfitting', 'profit factor'], tab: 'algorithms' },
  { level: 'pro', title: '13. Intraday session breakout', goal: 'Test the Tokyo range breakout on USDJPY=X with 1-hour candles.', terms: ['slippage'], tab: 'algorithms', symbol: 'USDJPY=X' },
  { level: 'pro', title: '14. Your system', goal: 'Close 20 trades in the simulator and let the coach adjust your rules. Check which ones it changed and why.', terms: ['diversification', 'leverage'], tab: 'coach' },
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

/** Explanation of a chart for this user, with the model if available, else the rule-based reading. */
export async function explainChart({ analysis, candles, news, level, profile }) {
  const px = (v) => priceText(v, analysis);
  const fallback = [analysis.summary, ...analysis.points.map((p) => `• ${p.title}: ${p.text}`), analysis.plan ? `\nPractice plan: ${analysis.plan.note} Long stop ${px(analysis.plan.stopLong)}, target ${px(analysis.plan.targetLong)}.` : ''].join('\n');
  const last = candles.slice(-30).map((c) => [new Date(c.time * 1000).toISOString().slice(0, 10), +c.open.toFixed(4), +c.high.toFixed(4), +c.low.toFixed(4), +c.close.toFixed(4), c.volume]);
  const text = await ai.ask({
    effort: 'medium',
    prompt: `User level: ${level}.\nExplain the chart of ${analysis.name || analysis.symbol} (${analysis.symbol}, ${analysis.kind}). Prices are in ${analysis.currency} (${currencyName(analysis.currency)})${analysis.kind === 'index' ? '; the index value is in points' : ''}: write the currency next to every price. Start with what the chart shows in one sentence, then trend, momentum, levels and risk, and finish with how to practice it in the simulator (with a stop).\nRule-based reading: ${JSON.stringify({ score: analysis.score, stance: analysis.stance, points: analysis.points.map((p) => `${p.title}: ${p.text}`), levels: analysis.levels, plan: analysis.plan })}\nLast 30 candles [date, open, high, low, close, volume]: ${JSON.stringify(last)}\nRecent headlines: ${(news?.items || []).slice(0, 8).map((n) => `${n.title} (${n.source})`).join(' | ') || '—'}\nWhat I know about the user:\n${profile}`,
  });
  return { text: text || fallback, by: text ? 'claude' : 'rules' };
}

/** Free question to the tutor, with the trader's memories and portfolio as context. */
export async function askTutor({ question, level, profile, portfolio, history = [] }) {
  const t = term(question.replace(/[?]/g, '').trim().replace(/^(what is|what are|what's|what does)( an| a| the)?\s+/i, '').replace(/\s+mean$/i, '').trim());
  const text = await ai.ask({
    effort: 'medium', history,
    prompt: `Level: ${level}.\nQuestion: ${question}\nUser memories:\n${profile}\nTheir simulator account: ${JSON.stringify(portfolio?.account || {})}, positions: ${JSON.stringify((portfolio?.positions || []).map((p) => ({ s: p.symbol, q: p.qty, pnl: Math.round(p.pnl) })))}`,
  });
  if (text) return { text, by: 'claude' };
  if (t) return { text: `**${t.term}**: ${t.text}`, by: 'glossary' };
  return { text: 'With no model configured, the tutor answers from the glossary and the chart analysis. Ask me about a term ("what is RSI?") or open a chart and press "Explain this chart". For free-form answers, pick Claude or GPT in Settings (or set ANTHROPIC_API_KEY / OPENAI_API_KEY on the server).', by: 'rules' };
}
