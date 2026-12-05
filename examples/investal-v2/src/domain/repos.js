// The best open-source projects for market analysis, and an optional bridge to Kronos (the
// candlestick foundation model) through Python. Kronos runs only if KRONOS_DIR points to a clone
// of github.com/shiyu-coder/Kronos with its requirements installed.
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { httpError } from './auth.js';

export const CATALOG = [
  { repo: 'shiyu-coder/Kronos', area: 'Pronóstico con IA', license: 'MIT', what: 'Modelo base entrenado con 12 mil millones de velas de 45 bolsas; pronostica las siguientes velas. Integrado aquí como pronóstico opcional.', use: 'Pronóstico' },
  { repo: 'freqtrade/freqtrade', area: 'Bots de cripto', license: 'GPL-3.0', what: 'Bot de cripto con backtesting, optimización con hyperopt y FreqAI (machine learning).', use: 'Ejecutar estrategias de cripto 24/7' },
  { repo: 'nautechsystems/nautilus_trader', area: 'Motor profesional', license: 'LGPL-3.0', what: 'Motor de trading orientado a eventos (Rust + Python), mismo código en backtest y en vivo. Conecta con IBKR, Binance, Polymarket y más.', use: 'Pasar de prototipo a producción' },
  { repo: 'polakowo/vectorbt', area: 'Investigación', license: 'Apache-2.0 + Commons Clause', what: 'Backtests vectorizados: prueba miles de combinaciones de parámetros en segundos.', use: 'Explorar ideas rápido' },
  { repo: 'kernc/backtesting.py', area: 'Backtesting', license: 'AGPL-3.0', what: 'Backtesting simple en Python con gráficas interactivas.', use: 'Aprender a hacer backtests' },
  { repo: 'hummingbot/hummingbot', area: 'Market making', license: 'Apache-2.0', what: 'Bots de market making y arbitraje en exchanges centralizados y descentralizados.', use: 'Proveer liquidez / arbitraje' },
  { repo: 'microsoft/qlib', area: 'Quant con IA', license: 'MIT', what: 'Plataforma de inversión cuantitativa de Microsoft: datos, modelos, backtest y análisis de factores.', use: 'Modelos de factores y ML' },
  { repo: 'stefan-jansen/machine-learning-for-trading', area: 'Educación', license: 'MIT', what: 'El libro y los notebooks de ML para trading: de factores alfa a deep learning y RL.', use: 'Estudiar' },
  { repo: 'ranaroussi/yfinance', area: 'Datos', license: 'Apache-2.0', what: 'Datos de Yahoo Finance en Python: precios, fundamentales, opciones.', use: 'Bajar datos' },
  { repo: 'twopirllc/pandas-ta', area: 'Indicadores', license: 'MIT', what: 'Más de 150 indicadores técnicos para pandas.', use: 'Indicadores en Python' },
  { repo: 'TA-Lib/ta-lib-python', area: 'Indicadores', license: 'BSD', what: 'La librería clásica de indicadores y patrones de velas.', use: 'Indicadores rápidos' },
  { repo: 'tradingview/lightweight-charts', area: 'Gráficas', license: 'Apache-2.0', what: 'La librería de gráficas de TradingView. Es la que dibuja las gráficas de esta app.', use: 'Gráficas' },
  { repo: 'Polymarket/py-clob-client', area: 'Polymarket', license: 'MIT', what: 'Cliente oficial para operar en el libro de órdenes de Polymarket.', use: 'Operar Polymarket real' },
  { repo: 'Polymarket/agents', area: 'Polymarket', license: 'MIT', what: 'Agentes de IA oficiales que analizan y operan en Polymarket.', use: 'Agentes de predicción' },
  { repo: 'alpacahq/alpaca-py', area: 'Bróker', license: 'Apache-2.0', what: 'SDK oficial de Alpaca: acciones, opciones y cripto con cuenta paper.', use: 'Conectar Alpaca' },
  { repo: 'ib-api-reloaded/ib_async', area: 'Bróker', license: 'BSD', what: 'Cliente moderno de la API de Interactive Brokers (sucesor de ib_insync).', use: 'Conectar IBKR' },
  { repo: 'AI4Finance-Foundation/FinRL', area: 'Aprendizaje por refuerzo', license: 'MIT', what: 'Agentes de trading con aprendizaje por refuerzo.', use: 'Investigación RL' },
  { repo: 'AI4Finance-Foundation/FinGPT', area: 'LLMs', license: 'MIT', what: 'Modelos de lenguaje para finanzas: sentimiento de noticias, pronóstico.', use: 'Sentimiento de noticias' },
  { repo: 'jesse-ai/jesse', area: 'Bots de cripto', license: 'MIT', what: 'Framework de cripto con backtests precisos y modo en vivo.', use: 'Cripto' },
  { repo: 'QuantConnect/Lean', area: 'Motor profesional', license: 'Apache-2.0', what: 'El motor de QuantConnect: acciones, opciones, futuros, cripto; backtest y vivo.', use: 'Multi-activo institucional' },
];
export const WARNINGS = 'Ojo con los repos de "Polymarket trading bot" con miles de estrellas recién creadas: muchos son malware que roba la llave privada de la wallet. Revisa el código antes de correr cualquier bot y nunca le des tu llave privada.';

const here = path.dirname(fileURLToPath(import.meta.url));
export const kronosReady = () => !!process.env.KRONOS_DIR && fs.existsSync(path.join(process.env.KRONOS_DIR, 'model'));

/** Forecast the next `steps` candles with Kronos. Input: candles with time/open/high/low/close/volume. */
export function kronos(candles, { steps = 24, model = 'NeoQuasar/Kronos-small' } = {}) {
  if (!kronosReady()) throw httpError(501, 'Kronos no está instalado. Clona github.com/shiyu-coder/Kronos, instala sus requirements y define KRONOS_DIR con esa ruta.');
  return new Promise((ok, no) => {
    const py = spawn(process.env.KRONOS_PYTHON || 'python3', ['-I', path.join(here, '..', 'scripts', 'kronos_predict.py'), process.env.KRONOS_DIR, model, String(steps)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    py.stdout.on('data', (d) => { out += d; });
    py.stderr.on('data', (d) => { err += d; });
    py.on('close', (code) => { if (code) return no(httpError(500, `Kronos falló: ${err.slice(-400)}`)); try { ok(JSON.parse(out)); } catch { no(httpError(500, 'Kronos devolvió algo que no es JSON')); } });
    py.stdin.end(JSON.stringify(candles.slice(-400)));
  });
}
