// The best open-source projects for market analysis. Kronos (the candlestick foundation model) is
// listed as installed when KRONOS_DIR points to a clone of github.com/shiyu-coder/Kronos; v2 does not
// run it (v1's kronos_forecast tool is not ported).
import path from 'node:path';
import fs from 'node:fs';

export const CATALOG = [
  { repo: 'shiyu-coder/Kronos', area: 'AI forecasting', license: 'MIT', what: 'Foundation model trained on 12 billion candles from 45 exchanges; forecasts the next candles.', use: 'Forecasting' },
  { repo: 'freqtrade/freqtrade', area: 'Crypto bots', license: 'GPL-3.0', what: 'Crypto bot with backtesting, hyperopt optimization and FreqAI (machine learning).', use: 'Run crypto strategies 24/7' },
  { repo: 'nautechsystems/nautilus_trader', area: 'Professional engine', license: 'LGPL-3.0', what: 'Event-driven trading engine (Rust + Python), same code in backtest and live. Connects to IBKR, Binance, Polymarket and more.', use: 'Go from prototype to production' },
  { repo: 'polakowo/vectorbt', area: 'Research', license: 'Apache-2.0 + Commons Clause', what: 'Vectorized backtests: tests thousands of parameter combinations in seconds.', use: 'Explore ideas fast' },
  { repo: 'kernc/backtesting.py', area: 'Backtesting', license: 'AGPL-3.0', what: 'Simple backtesting in Python with interactive charts.', use: 'Learn to backtest' },
  { repo: 'hummingbot/hummingbot', area: 'Market making', license: 'Apache-2.0', what: 'Market-making and arbitrage bots on centralized and decentralized exchanges.', use: 'Provide liquidity / arbitrage' },
  { repo: 'microsoft/qlib', area: 'AI quant', license: 'MIT', what: 'Microsoft\'s quantitative investment platform: data, models, backtest and factor analysis.', use: 'Factor models and ML' },
  { repo: 'stefan-jansen/machine-learning-for-trading', area: 'Education', license: 'MIT', what: 'The book and notebooks on ML for trading: from alpha factors to deep learning and RL.', use: 'Study' },
  { repo: 'ranaroussi/yfinance', area: 'Data', license: 'Apache-2.0', what: 'Yahoo Finance data in Python: prices, fundamentals, options.', use: 'Download data' },
  { repo: 'twopirllc/pandas-ta', area: 'Indicators', license: 'MIT', what: 'More than 150 technical indicators for pandas.', use: 'Indicators in Python' },
  { repo: 'TA-Lib/ta-lib-python', area: 'Indicators', license: 'BSD', what: 'The classic library of indicators and candlestick patterns.', use: 'Fast indicators' },
  { repo: 'tradingview/lightweight-charts', area: 'Charts', license: 'Apache-2.0', what: 'TradingView\'s charting library.', use: 'Charts' },
  { repo: 'Polymarket/py-clob-client', area: 'Polymarket', license: 'MIT', what: 'Official client for trading on Polymarket\'s order book.', use: 'Trade real Polymarket' },
  { repo: 'Polymarket/agents', area: 'Polymarket', license: 'MIT', what: 'Official AI agents that analyze and trade on Polymarket.', use: 'Prediction agents' },
  { repo: 'alpacahq/alpaca-py', area: 'Broker', license: 'Apache-2.0', what: 'Alpaca\'s official SDK: stocks, options and crypto with a paper account.', use: 'Connect Alpaca' },
  { repo: 'ib-api-reloaded/ib_async', area: 'Broker', license: 'BSD', what: 'Modern client for the Interactive Brokers API (successor of ib_insync).', use: 'Connect IBKR' },
  { repo: 'AI4Finance-Foundation/FinRL', area: 'Reinforcement learning', license: 'MIT', what: 'Trading agents with reinforcement learning.', use: 'RL research' },
  { repo: 'AI4Finance-Foundation/FinGPT', area: 'LLMs', license: 'MIT', what: 'Language models for finance: news sentiment, forecasting.', use: 'News sentiment' },
  { repo: 'jesse-ai/jesse', area: 'Crypto bots', license: 'MIT', what: 'Crypto framework with accurate backtests and a live mode.', use: 'Crypto' },
  { repo: 'QuantConnect/Lean', area: 'Professional engine', license: 'Apache-2.0', what: 'The QuantConnect engine: stocks, options, futures, crypto; backtest and live.', use: 'Institutional multi-asset' },
];
export const WARNINGS = 'Beware of "Polymarket trading bot" repos with thousands of freshly created stars: many are malware that steals the wallet\'s private key. Read the code before running any bot and never give it your private key.';

export const kronosReady = () => !!process.env.KRONOS_DIR && fs.existsSync(path.join(process.env.KRONOS_DIR, 'model'));
