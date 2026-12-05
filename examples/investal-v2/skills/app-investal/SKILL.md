---
name: app-investal
description: "Use Investal for the user: Learn to invest: markets, charts, news, a 1,000,000 USD simulator, backtests, coach and tutor. Read this before calling its tools, moving its screen or talking to it by voice."
license: Apache-2.0
metadata:
  swarm.kind: app
  swarm.version: 2.0.0
  swarm.protocol: "0.1"
  swarm.applies-to: agents,voice
  swarm.generated: swarm-build
---

# Investal

Learn to invest: markets, charts, news, a 1,000,000 USD simulator, backtests, coach and tutor

## Start here
1. Call `app_manifest` (or read references/mcp.md) to see the screens and rules.
2. Data changes go through the app's tools; the `ui_*` tools only move the user's open screen.
3. Delicate actions show a permission card to the person. Wait for it; never try to approve it yourself.
4. Never by voice: delete, credentials, billing.

## What you can do
- `user_set_level`: Changes the user's level, which sets how much the tutor explains: beginner, intermediate or pro.
- `market_quote`: Current price and day change of one or more symbols (stocks, ETFs, indices ^GSPC, gold GC=F, currencies USDMXN=X, crypto BTC-USD, Polymarket
- `market_candles`: OHLCV candles of a symbol. interval: 1m 5m 15m 30m 1h 1d 1wk 1mo. range (optional): 1d 5d 1mo 3mo 6mo 1y 2y 5y 10y max.
- `market_search`: Searches symbols by name or ticker across all exchanges.
- `market_overview`: Market overview: indices, ETFs, large stocks, commodities, currencies and crypto, with their day change.
- `market_analyze`: Technical analysis of a symbol: trend, RSI, MACD, volatility, volume, support/resistance, candlestick patterns, a -100..100 score and a prac
- `market_explain`: The tutor explains a symbol's chart in words, at the user's level, with news and the user's memories.
- `instrument_info`: An instrument's spec sheet as a broker gives it: kind (stock, ETF, future, forex, option, bond, fund, crypto), contract multiplier, tick and
- `asset_classes`: What can be traded in Investal by asset class, with example symbols: stocks (US and Mexican BMV), ETFs, futures (indices, metals, energy, gr
- `options_chain`: REAL option chain (Yahoo, with bid/ask, volume, open interest and implied volatility) of an underlying, with Greeks (delta, gamma, theta, ve
- `news`: Recent news (Bloomberg, CNBC, MarketWatch, Yahoo Finance, CoinDesk, El Financiero, Google News) with sentiment -1..1. Filter by symbol or to
- `polymarket_list`: Active Polymarket prediction markets, by volume. Each one trades in the simulator as PM:<slug> (Yes) or PM:<slug>:NO.
- `polymarket_market`: Detail of a Polymarket market: question, outcomes, probabilities, volume and closing date.
- `watchlist_get`: The organization's watchlist with current prices (and each symbol's section if it came from TradingView).
- `watchlist_import`: Imports a watchlist exported from TradingView (the .txt from "Download list as TXT": symbols with exchange, comma-separated, sections marked
- `watchlist_add`: Adds one or more symbols to the watchlist (optionally in a section, e.g. "Gold" or "Tech"). With check: true it only adds the ones that have
- `watchlist_update`: Edits a watchlist symbol: move it to another section (section; empty leaves it without one), rename a whole section (renameSection + the new
- `watchlist_remove`: Removes one or more symbols from the watchlist, or a whole section (section).
- `watchlist_reorder`: Orders the watchlist by hand: symbols in the desired order (the ones you leave out go after, in their current order). To move just one: symb
- `watchlist_sort`: Sorts the watchlist (and saves that order) by symbol (A-Z), changePct (day change), price or section. desc: true for highest to lowest.
- `watchlist_clear`: Empties the whole watchlist. Requires confirm: true.
- `sim_portfolio`: The simulator account (starts with 1,000,000 USD): cash, value, positions with P&L, and statistics.
- `sim_preview`: Explains an order before placing it: cost, commission, how much you lose if the stop is hit, and which of your rules it breaks.
- `sim_order`: Places an order in the simulator (paper money). Market fills now; limit/stop wait. With stopLoss/takeProfit it creates the exit orders.
- `sim_orders`: Simulator orders (all, or by status: open, filled, cancelled, rejected).
- `sim_cancel`: Cancels an open simulator order.
- `sim_trades`: Closed trades with their P&L, entry/exit context and the coach's review.
- `sim_ledger`: The simulator's cash register: every movement (opening, buys, sells, commissions, deposits, withdrawals, resets, settlements) with the balan
- `sim_cash`: Deposits or withdraws paper money in the simulator. It also adjusts the starting capital, so P&L is not inflated.
- `sim_modify`: Moves an open simulator order (limit, stop, stop-loss or target): new price and/or quantity. It is what happens when you drag its line on th
- `sim_bracket`: Sets, moves or removes the stop-loss and target of an open position (null or empty removes it).
- `sim_equity`: The simulator's equity curve.
- `sim_reset`: Resets the simulator to 1,000,000 USD: closes positions and cancels orders. The trade history and lessons are kept.
- `backtest_list`: Strategies available for backtesting, with parameters and an explanation.
- `backtest_run`: Backtests a strategy on a symbol with 1,000,000 USD, commissions and slippage. Returns metrics (CAGR, Sharpe, drawdown, win rate, profit fac
- `backtest_optimize`: Optimizes a strategy's parameters (walk-forward: 70% to fit, 30% to test) and says whether it is overfitted.
- `backtest_history`: Backtests the organization has run.
- `coach_lessons`: Lessons the coach drew from closed trades.
- `coach_rules`: The trader's active rules (set by the user or adjusted by the coach from their results).
- `coach_learn`: The coach reviews the whole history, finds the conditions in which the trader loses money and adjusts their rules.
- …and 13 more in references/mcp.md

## Screens
- `home`: Home — summary: account, watchlist and lessons
- `markets`: Markets — overview and watchlist with prices
- `chart`: Chart — candles of a symbol with indicators and analysis
- `news`: News — news with sentiment, by symbol or topic
- `polymarket`: Polymarket — prediction markets
- `simulator`: Simulator — 1,000,000 USD account: orders, positions, trades
- `algorithms`: Algorithms — strategy backtests
- `coach`: Coach — the trader's lessons and rules
- `learn`: Learn — glossary, learning path and tutor
- `brain`: Brain — organization and personal notes
- `settings`: Settings — AI, voice, permissions, connections and audit log

## References
- [API](references/api.md): REST endpoints, auth and errors.
- [MCP](references/mcp.md): connecting, every tool with its level.
- [UI](references/ui.md): moving the user's screen with ui_* verbs.
- [Voice](references/voice.md): what the voice can and cannot do.
