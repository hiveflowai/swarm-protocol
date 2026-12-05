# Investal over MCP

URL: `http://127.0.0.1:61941/mcp` (Streamable HTTP, stateless). Auth: bearer or oauth2.

## Tools by level
- **free** (runs at once): `market_quote`, `market_candles`, `market_search`, `market_overview`, `market_analyze`, `market_explain`, `instrument_info`, `asset_classes`, `options_chain`, `news`, `polymarket_list`, `polymarket_market`, `watchlist_get`, `sim_portfolio`, `sim_preview`, `sim_orders`, `sim_trades`, `sim_ledger`, `sim_equity`, `backtest_list`, `backtest_optimize`, `backtest_history`, `coach_lessons`, `coach_rules`, `learn_glossary`, `learn_path`, `tutor_ask`, `repos_catalog`, `app_manifest`, `whoami`, `ui_state`, `ui_open`, `ui_scroll`, `ui_highlight`, `ui_notify`, `approvals_pending`, `permissions_list`, `audit_log`, `skills_list`, `skill_read`, `brain_search`, `brain_read`, `brain_list`
- **write** (allowed by default, can be set to ask): `user_set_level`, `watchlist_import`, `watchlist_add`, `watchlist_update`, `watchlist_remove`, `watchlist_reorder`, `watchlist_sort`, `backtest_run`, `coach_learn`, `chart_control`, `agent_ask`, `ui_set`, `ui_click`, `approval_decide`, `permission_set`, `brain_write`
- **sensitive** (asks the person): `watchlist_clear`, `sim_order`, `sim_cancel`, `sim_cash`, `sim_modify`, `sim_bracket`, `sim_reset`, `coach_set_rule`, `coach_remove_rule`, `brain_delete`
- **critical** (asks every time, click only): —

## Every tool
### `user_set_level` (write)
Changes the user's level, which sets how much the tutor explains: beginner, intermediate or pro.

```json
{
 "type": "object",
 "properties": {
  "level": {
   "type": "string",
   "description": "beginner | intermediate | pro",
   "enum": [
    "beginner",
    "intermediate",
    "pro"
   ]
  }
 },
 "required": [
  "level"
 ],
 "additionalProperties": false
}
```

### `market_quote` (free)
Current price and day change of one or more symbols (stocks, ETFs, indices ^GSPC, gold GC=F, currencies USDMXN=X, crypto BTC-USD, Polymarket PM:<slug>). Each one carries its currency (currency, currencyName) and priceText ("54.30 MXN"): always say the currency when answering.

```json
{
 "type": "object",
 "properties": {
  "symbols": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "description": "symbols"
  }
 },
 "required": [
  "symbols"
 ],
 "additionalProperties": false
}
```

### `market_candles` (free)
OHLCV candles of a symbol. interval: 1m 5m 15m 30m 1h 1d 1wk 1mo. range (optional): 1d 5d 1mo 3mo 6mo 1y 2y 5y 10y max.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "interval": {
   "type": "string",
   "description": "interval",
   "default": "1d"
  },
  "range": {
   "type": "string",
   "description": "range"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `market_search` (free)
Searches symbols by name or ticker across all exchanges.

```json
{
 "type": "object",
 "properties": {
  "q": {
   "type": "string",
   "description": "text"
  }
 },
 "required": [
  "q"
 ],
 "additionalProperties": false
}
```

### `market_overview` (free)
Market overview: indices, ETFs, large stocks, commodities, currencies and crypto, with their day change.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `market_analyze` (free)
Technical analysis of a symbol: trend, RSI, MACD, volatility, volume, support/resistance, candlestick patterns, a -100..100 score and a practice plan with a stop. Explained at the user's level.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "interval": {
   "type": "string",
   "description": "interval",
   "default": "1d"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `market_explain` (free)
The tutor explains a symbol's chart in words, at the user's level, with news and the user's memories.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "interval": {
   "type": "string",
   "description": "interval",
   "default": "1d"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `instrument_info` (free)
An instrument's spec sheet as a broker gives it: kind (stock, ETF, future, forex, option, bond, fund, crypto), contract multiplier, tick and its value, margin, a future's front contract, forex lot and pip, currency.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol, e.g. GC=F, ES=F, EURUSD=X, BOND:US10Y, VFIAX, AAPL261218C00200000"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `asset_classes` (free)
What can be traded in Investal by asset class, with example symbols: stocks (US and Mexican BMV), ETFs, futures (indices, metals, energy, grains, bonds, currencies, crypto), forex, options (real chain), Treasury bonds and CETES, mutual funds, crypto in USD and MXN, Polymarket.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `options_chain` (free)
REAL option chain (Yahoo, with bid/ask, volume, open interest and implied volatility) of an underlying, with Greeks (delta, gamma, theta, vega); if there is none, theoretical prices. The symbols it returns trade with sim_order (buy, or sell covered calls and cash-secured puts).

```json
{
 "type": "object",
 "properties": {
  "underlying": {
   "type": "string",
   "description": "underlying, e.g. AAPL"
  },
  "expiry": {
   "type": "string",
   "description": "expiry YYYY-MM-DD (optional)"
  }
 },
 "required": [
  "underlying"
 ],
 "additionalProperties": false
}
```

### `news` (free)
Recent news (Bloomberg, CNBC, MarketWatch, Yahoo Finance, CoinDesk, El Financiero, Google News) with sentiment -1..1. Filter by symbol or topic.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol (optional)"
  },
  "q": {
   "type": "string",
   "description": "topic (optional)"
  },
  "sources": {
   "type": "array",
   "items": {
    "type": "string",
    "enum": [
     "bloomberg",
     "bloombergTech",
     "cnbc",
     "cnbcMarkets",
     "marketwatch",
     "yahoo",
     "coindesk",
     "elfinanciero"
    ]
   }
  },
  "limit": {
   "type": "number",
   "description": "maximum",
   "default": 30
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `polymarket_list` (free)
Active Polymarket prediction markets, by volume. Each one trades in the simulator as PM:<slug> (Yes) or PM:<slug>:NO.

```json
{
 "type": "object",
 "properties": {
  "q": {
   "type": "string",
   "description": "search (optional)"
  },
  "limit": {
   "type": "number",
   "description": "maximum",
   "default": 30
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `polymarket_market` (free)
Detail of a Polymarket market: question, outcomes, probabilities, volume and closing date.

```json
{
 "type": "object",
 "properties": {
  "slug": {
   "type": "string",
   "description": "market slug"
  }
 },
 "required": [
  "slug"
 ],
 "additionalProperties": false
}
```

### `watchlist_get` (free)
The organization's watchlist with current prices (and each symbol's section if it came from TradingView).

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_import` (write)
Imports a watchlist exported from TradingView (the .txt from "Download list as TXT": symbols with exchange, comma-separated, sections marked with ###). Maps each symbol to Investal's and checks that it exists. With dryRun it only shows the preview.

```json
{
 "type": "object",
 "properties": {
  "text": {
   "type": "string",
   "description": "content of the .txt"
  },
  "dryRun": {
   "type": "boolean",
   "description": "preview only"
  },
  "replace": {
   "type": "boolean",
   "description": "replace the current watchlist instead of adding"
  }
 },
 "required": [
  "text"
 ],
 "additionalProperties": false
}
```

### `watchlist_add` (write)
Adds one or more symbols to the watchlist (optionally in a section, e.g. "Gold" or "Tech"). With check: true it only adds the ones that have a price.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "symbols": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "maxItems": 200,
   "description": "several symbols"
  },
  "section": {
   "type": "string",
   "description": "section (optional)"
  },
  "check": {
   "type": "boolean",
   "description": "check that they have a price before adding them"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_update` (write)
Edits a watchlist symbol: move it to another section (section; empty leaves it without one), rename a whole section (renameSection + the new section) or swap the symbol for another (newSymbol).

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol to edit"
  },
  "section": {
   "type": "string",
   "description": "new section"
  },
  "newSymbol": {
   "type": "string",
   "description": "new symbol"
  },
  "renameSection": {
   "type": "string",
   "description": "section to rename (all its rows)"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_remove` (write)
Removes one or more symbols from the watchlist, or a whole section (section).

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "symbols": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "maxItems": 200
  },
  "section": {
   "type": "string",
   "description": "remove this whole section"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_reorder` (write)
Orders the watchlist by hand: symbols in the desired order (the ones you leave out go after, in their current order). To move just one: symbol + position (1 = first) or before/after another symbol.

```json
{
 "type": "object",
 "properties": {
  "symbols": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "maxItems": 500,
   "description": "desired order"
  },
  "symbol": {
   "type": "string",
   "description": "symbol to move"
  },
  "position": {
   "type": "number",
   "description": "new position (1 = first)"
  },
  "before": {
   "type": "string",
   "description": "put it before this symbol"
  },
  "after": {
   "type": "string",
   "description": "put it after this symbol"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_sort` (write)
Sorts the watchlist (and saves that order) by symbol (A-Z), changePct (day change), price or section. desc: true for highest to lowest.

```json
{
 "type": "object",
 "properties": {
  "by": {
   "type": "string",
   "description": "symbol | changePct | price | section",
   "enum": [
    "symbol",
    "changePct",
    "price",
    "section"
   ]
  },
  "desc": {
   "type": "boolean",
   "description": "highest to lowest (Z-A)"
  }
 },
 "required": [
  "by"
 ],
 "additionalProperties": false
}
```

### `watchlist_clear` (sensitive)
Empties the whole watchlist. Requires confirm: true.

```json
{
 "type": "object",
 "properties": {
  "confirm": {
   "type": "boolean",
   "description": "true to confirm"
  }
 },
 "required": [
  "confirm"
 ],
 "additionalProperties": false
}
```

### `sim_portfolio` (free)
The simulator account (starts with 1,000,000 USD): cash, value, positions with P&L, and statistics.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `sim_preview` (free)
Explains an order before placing it: cost, commission, how much you lose if the stop is hit, and which of your rules it breaks.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol: stock, ETF, GC=F, BTC-USD, EURUSD=X, OCC option (AAPL261218C00200000) or PM:<slug>[:NO]"
  },
  "side": {
   "type": "string",
   "description": "buy | sell",
   "enum": [
    "buy",
    "sell"
   ]
  },
  "qty": {
   "type": "number",
   "description": "quantity (shares, units, contracts or outcome shares)"
  },
  "type": {
   "type": "string",
   "description": "market | limit | stop",
   "enum": [
    "market",
    "limit",
    "stop"
   ],
   "default": "market"
  },
  "limitPrice": {
   "type": "number",
   "description": "limit price"
  },
  "stopPrice": {
   "type": "number",
   "description": "trigger price"
  },
  "stopLoss": {
   "type": "number",
   "description": "stop-loss (closes the position if the price gets here)"
  },
  "takeProfit": {
   "type": "number",
   "description": "target (closes at a profit here)"
  },
  "note": {
   "type": "string",
   "description": "why you are entering: the coach uses it in the review"
  }
 },
 "required": [
  "symbol",
  "side",
  "qty"
 ],
 "additionalProperties": false
}
```

### `sim_order` (sensitive)
Places an order in the simulator (paper money). Market fills now; limit/stop wait. With stopLoss/takeProfit it creates the exit orders.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol: stock, ETF, GC=F, BTC-USD, EURUSD=X, OCC option (AAPL261218C00200000) or PM:<slug>[:NO]"
  },
  "side": {
   "type": "string",
   "description": "buy | sell",
   "enum": [
    "buy",
    "sell"
   ]
  },
  "qty": {
   "type": "number",
   "description": "quantity (shares, units, contracts or outcome shares)"
  },
  "type": {
   "type": "string",
   "description": "market | limit | stop",
   "enum": [
    "market",
    "limit",
    "stop"
   ],
   "default": "market"
  },
  "limitPrice": {
   "type": "number",
   "description": "limit price"
  },
  "stopPrice": {
   "type": "number",
   "description": "trigger price"
  },
  "stopLoss": {
   "type": "number",
   "description": "stop-loss (closes the position if the price gets here)"
  },
  "takeProfit": {
   "type": "number",
   "description": "target (closes at a profit here)"
  },
  "note": {
   "type": "string",
   "description": "why you are entering: the coach uses it in the review"
  },
  "override": {
   "type": "boolean",
   "description": "ignore rules in block mode"
  }
 },
 "required": [
  "symbol",
  "side",
  "qty"
 ],
 "additionalProperties": false
}
```

### `sim_orders` (free)
Simulator orders (all, or by status: open, filled, cancelled, rejected).

```json
{
 "type": "object",
 "properties": {
  "status": {
   "type": "string",
   "description": "status",
   "enum": [
    "open",
    "filled",
    "cancelled",
    "rejected"
   ]
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `sim_cancel` (sensitive)
Cancels an open simulator order.

```json
{
 "type": "object",
 "properties": {
  "id": {
   "type": "string",
   "description": "order id"
  }
 },
 "required": [
  "id"
 ],
 "additionalProperties": false
}
```

### `sim_trades` (free)
Closed trades with their P&L, entry/exit context and the coach's review.

```json
{
 "type": "object",
 "properties": {
  "limit": {
   "type": "number",
   "description": "maximum",
   "default": 50
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `sim_ledger` (free)
The simulator's cash register: every movement (opening, buys, sells, commissions, deposits, withdrawals, resets, settlements) with the balance after each one.

```json
{
 "type": "object",
 "properties": {
  "limit": {
   "type": "number",
   "description": "maximum",
   "default": 100
  },
  "kind": {
   "type": "string",
   "description": "filter by kind (buy, sell, deposit, withdrawal…)"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `sim_cash` (sensitive)
Deposits or withdraws paper money in the simulator. It also adjusts the starting capital, so P&L is not inflated.

```json
{
 "type": "object",
 "properties": {
  "action": {
   "type": "string",
   "description": "deposit | withdraw",
   "enum": [
    "deposit",
    "withdraw"
   ]
  },
  "amount": {
   "type": "number",
   "description": "amount in USD"
  },
  "note": {
   "type": "string",
   "description": "note (optional)"
  }
 },
 "required": [
  "action",
  "amount"
 ],
 "additionalProperties": false
}
```

### `sim_modify` (sensitive)
Moves an open simulator order (limit, stop, stop-loss or target): new price and/or quantity. It is what happens when you drag its line on the chart.

```json
{
 "type": "object",
 "properties": {
  "id": {
   "type": "string",
   "description": "order id"
  },
  "price": {
   "type": "number",
   "description": "new price"
  },
  "qty": {
   "type": "number",
   "description": "new quantity"
  },
  "note": {
   "type": "string",
   "description": "name or note of the order"
  }
 },
 "required": [
  "id"
 ],
 "additionalProperties": false
}
```

### `sim_bracket` (sensitive)
Sets, moves or removes the stop-loss and target of an open position (null or empty removes it).

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol of the position"
  },
  "stopLoss": {
   "type": [
    "number",
    "null"
   ],
   "description": "stop-loss price"
  },
  "takeProfit": {
   "type": [
    "number",
    "null"
   ],
   "description": "target price"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `sim_equity` (free)
The simulator's equity curve.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `sim_reset` (sensitive)
Resets the simulator to 1,000,000 USD: closes positions and cancels orders. The trade history and lessons are kept.

```json
{
 "type": "object",
 "properties": {
  "confirm": {
   "type": "boolean",
   "description": "true to confirm"
  }
 },
 "required": [
  "confirm"
 ],
 "additionalProperties": false
}
```

### `backtest_list` (free)
Strategies available for backtesting, with parameters and an explanation.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `backtest_run` (write)
Backtests a strategy on a symbol with 1,000,000 USD, commissions and slippage. Returns metrics (CAGR, Sharpe, drawdown, win rate, profit factor), trades and the curve.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "strategy": {
   "type": "string",
   "description": "strategy key (backtest_list)"
  },
  "interval": {
   "type": "string",
   "description": "interval",
   "default": "1d"
  },
  "range": {
   "type": "string",
   "description": "range, e.g. 5y"
  },
  "params": {
   "type": "object",
   "description": "strategy parameters"
  },
  "commissionBps": {
   "type": "number",
   "description": "commission per side in basis points (default by asset class)"
  },
  "slippageBps": {
   "type": "number",
   "description": "slippage per side in basis points"
  }
 },
 "required": [
  "symbol",
  "strategy"
 ],
 "additionalProperties": false
}
```

### `backtest_optimize` (free)
Optimizes a strategy's parameters (walk-forward: 70% to fit, 30% to test) and says whether it is overfitted.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "symbol"
  },
  "strategy": {
   "type": "string",
   "description": "strategy"
  },
  "interval": {
   "type": "string",
   "description": "interval"
  },
  "range": {
   "type": "string",
   "description": "range"
  },
  "metric": {
   "type": "string",
   "description": "sharpe | totalReturnPct | profitFactor",
   "default": "sharpe"
  }
 },
 "required": [
  "symbol",
  "strategy"
 ],
 "additionalProperties": false
}
```

### `backtest_history` (free)
Backtests the organization has run.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_lessons` (free)
Lessons the coach drew from closed trades.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_rules` (free)
The trader's active rules (set by the user or adjusted by the coach from their results).

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_learn` (write)
The coach reviews the whole history, finds the conditions in which the trader loses money and adjusts their rules.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_set_rule` (sensitive)
Creates or changes a rule. Keys: requireStop {on}, maxRiskPct {value}, maxPositionPct {value}, trendFilter {on}, avoidOverbought {on}, blockedHours {hours:[UTC]}, blockedKinds {kinds:[]}. mode: warn (warns) or block (stops the order).

```json
{
 "type": "object",
 "properties": {
  "key": {
   "type": "string",
   "description": "key",
   "enum": [
    "requireStop",
    "maxRiskPct",
    "maxPositionPct",
    "trendFilter",
    "avoidOverbought",
    "blockedHours",
    "blockedKinds"
   ]
  },
  "value": {
   "type": "object",
   "description": "rule value, with mode"
  },
  "reason": {
   "type": "string",
   "description": "why"
  }
 },
 "required": [
  "key",
  "value"
 ],
 "additionalProperties": false
}
```

### `coach_remove_rule` (sensitive)
Removes a rule.

```json
{
 "type": "object",
 "properties": {
  "key": {
   "type": "string",
   "description": "key"
  }
 },
 "required": [
  "key"
 ],
 "additionalProperties": false
}
```

### `learn_glossary` (free)
Trading glossary explained for beginners. Without q, the whole glossary.

```json
{
 "type": "object",
 "properties": {
  "q": {
   "type": "string",
   "description": "term (optional)"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `learn_path` (free)
Learning path from beginner to pro, with a practice task inside the app at each step.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `tutor_ask` (free)
A free-form question to the trading tutor; it uses the user's memories and account.

```json
{
 "type": "object",
 "properties": {
  "question": {
   "type": "string",
   "description": "question"
  }
 },
 "required": [
  "question"
 ],
 "additionalProperties": false
}
```

### `repos_catalog` (free)
The best GitHub repos for market analysis, with what each one is for and security warnings.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `chart_control` (write)
Controls the user's open chart: symbol, interval (1d, 1h, 1wk…), type (candles or line) and indicators (sma20, sma50, ema20, bollinger, rsi). Opens the Chart tab if needed.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string"
  },
  "interval": {
   "type": "string",
   "enum": [
    "5m",
    "15m",
    "1h",
    "1d",
    "1wk",
    "1mo"
   ]
  },
  "type": {
   "type": "string",
   "enum": [
    "candles",
    "line"
   ]
  },
  "indicators": {
   "type": "array",
   "items": {
    "type": "string",
    "enum": [
     "sma20",
     "sma50",
     "ema20",
     "bollinger",
     "rsi"
    ]
   }
  },
  "device": {
   "type": "string"
  }
 },
 "additionalProperties": false
}
```

### `agent_ask` (write)
Asks the Investal agent (Claude or GPT, as chosen in Settings) for something; it uses the same tools with the user's permissions. Use it for multi-step tasks.

```json
{
 "type": "object",
 "required": [
  "text"
 ],
 "properties": {
  "text": {
   "type": "string",
   "maxLength": 4000
  }
 },
 "additionalProperties": false
}
```

### `app_manifest` (free)
What this app is: its screens (sections), UI verbs, permission rules, voice hints and the name of its skill. Call it first.

```json
{
 "type": "object",
 "properties": {}
}
```

### `whoami` (free)
Who is calling: user, organization, actor (user, voice or agent) and whether this connection may approve permissions.

```json
{
 "type": "object",
 "properties": {}
}
```

### `ui_state` (free)
What the user sees right now on their open screen: the section, its panels and every control (id, kind, label, value). Use the ids with ui_set and ui_click.

```json
{
 "type": "object",
 "properties": {
  "all": {
   "type": "boolean",
   "description": "include menus and headers"
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `ui_open` (free)
Open a section of the app on the user's screen (home, markets, chart, news, polymarket, simulator, algorithms, coach, learn, brain, settings), optionally with an item id or params.

```json
{
 "type": "object",
 "required": [
  "section"
 ],
 "properties": {
  "section": {
   "type": "string",
   "enum": [
    "home",
    "markets",
    "chart",
    "news",
    "polymarket",
    "simulator",
    "algorithms",
    "coach",
    "learn",
    "brain",
    "settings"
   ]
  },
  "id": {
   "type": "string"
  },
  "params": {
   "type": "object"
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `ui_set` (write)
Set a value on a control of the open screen (type in a field, pick an option, move a slider, tick a box). Get control ids from ui_state.

```json
{
 "type": "object",
 "required": [
  "control",
  "value"
 ],
 "properties": {
  "control": {
   "type": "string"
  },
  "value": {
   "type": [
    "string",
    "number",
    "boolean"
   ]
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `ui_click` (write)
Press a button or link on the open screen. Delicate buttons ask the user first. Get control ids from ui_state.

```json
{
 "type": "object",
 "required": [
  "control"
 ],
 "properties": {
  "control": {
   "type": "string"
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `ui_scroll` (free)
Scroll the open screen to top, bottom or a control id.

```json
{
 "type": "object",
 "required": [
  "to"
 ],
 "properties": {
  "to": {
   "type": "string"
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `ui_highlight` (free)
Point something out to the user: outline a control with an optional short text.

```json
{
 "type": "object",
 "required": [
  "control"
 ],
 "properties": {
  "control": {
   "type": "string"
  },
  "text": {
   "type": "string",
   "maxLength": 140
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `ui_notify` (free)
Show a short message on the open screen.

```json
{
 "type": "object",
 "required": [
  "text"
 ],
 "properties": {
  "text": {
   "type": "string",
   "maxLength": 300
  },
  "level": {
   "type": "string",
   "enum": [
    "info",
    "success",
    "warning",
    "error"
   ]
  },
  "device": {
   "type": "string",
   "description": "web, desktop, ios or android; default: the screen used last"
  }
 },
 "additionalProperties": false
}
```

### `approvals_pending` (free)
What is waiting for the user's permission right now. A hub that may approve polls this.

```json
{
 "type": "object",
 "properties": {}
}
```

### `approval_decide` (write)
Answer a pending permission for the user: once, always or deny. Only a connection the user marked "may approve" can allow; agents never approve; critical actions are approved only with a click on the app screen.

```json
{
 "type": "object",
 "required": [
  "id",
  "decision"
 ],
 "properties": {
  "id": {
   "type": "string"
  },
  "decision": {
   "type": "string",
   "enum": [
    "once",
    "always",
    "deny"
   ]
  },
  "via": {
   "type": "string",
   "enum": [
    "click",
    "voice"
   ]
  }
 },
 "additionalProperties": false
}
```

### `permissions_list` (free)
The user's permission settings: each action, its level and whether it asks, is allowed or denied, and whether the voice may do it.

```json
{
 "type": "object",
 "properties": {}
}
```

### `permission_set` (write)
Change one permission setting (ask, allow, deny). An AI can only make it stricter, and only through a connection the user marked "may approve".

```json
{
 "type": "object",
 "required": [
  "key",
  "value"
 ],
 "properties": {
  "key": {
   "type": "string"
  },
  "value": {
   "type": "string",
   "enum": [
    "ask",
    "allow",
    "deny"
   ]
  }
 },
 "additionalProperties": false
}
```

### `audit_log` (free)
Recent entries of the audit log: who did what (user, voice or agent), when, and the result.

```json
{
 "type": "object",
 "properties": {
  "limit": {
   "type": "integer",
   "minimum": 1,
   "maximum": 200
  }
 },
 "additionalProperties": false
}
```

### `skills_list` (free)
List the skills available here: name, description and kind. Read one with skill_read before doing a task it describes.

```json
{
 "type": "object",
 "properties": {
  "appliesTo": {
   "type": "string",
   "enum": [
    "all",
    "genius",
    "flows",
    "hiveapps",
    "flow-generator",
    "voice",
    "agents"
   ]
  }
 },
 "additionalProperties": false
}
```

### `skill_read` (free)
Read a skill: without file, its SKILL.md; with file, one of its references/, assets/ or scripts/ files.

```json
{
 "type": "object",
 "required": [
  "name"
 ],
 "properties": {
  "name": {
   "type": "string"
  },
  "file": {
   "type": "string"
  }
 },
 "additionalProperties": false
}
```

### `brain_search` (free)
Search the organization brain (and the user's private notes). Returns titles, slugs and snippets.

```json
{
 "type": "object",
 "required": [
  "q"
 ],
 "properties": {
  "q": {
   "type": "string",
   "minLength": 1
  },
  "limit": {
   "type": "integer",
   "minimum": 1,
   "maximum": 30
  }
 },
 "additionalProperties": false
}
```

### `brain_read` (free)
Read a note with its links and backlinks.

```json
{
 "type": "object",
 "required": [
  "slug"
 ],
 "properties": {
  "slug": {
   "type": "string",
   "description": "note name, e.g. clients/acme"
  }
 },
 "additionalProperties": false
}
```

### `brain_list` (free)
List notes, optionally by tag or folder prefix.

```json
{
 "type": "object",
 "properties": {
  "tag": {
   "type": "string"
  },
  "prefix": {
   "type": "string"
  }
 },
 "additionalProperties": false
}
```

### `brain_write` (write)
Create or update a note in markdown. Link other notes with [[name]]. visibility: org (everyone in the organization) or private (only this user). append adds to the end.

```json
{
 "type": "object",
 "properties": {
  "slug": {
   "type": "string",
   "description": "note name, e.g. clients/acme"
  },
  "title": {
   "type": "string",
   "maxLength": 200
  },
  "body": {
   "type": "string",
   "maxLength": 200000
  },
  "tags": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "maxItems": 20
  },
  "visibility": {
   "type": "string",
   "enum": [
    "org",
    "private"
   ]
  },
  "append": {
   "type": "boolean"
  }
 },
 "additionalProperties": false
}
```

### `brain_delete` (sensitive)
Delete a note.

```json
{
 "type": "object",
 "required": [
  "slug"
 ],
 "properties": {
  "slug": {
   "type": "string",
   "description": "note name, e.g. clients/acme"
  }
 },
 "additionalProperties": false
}
```
