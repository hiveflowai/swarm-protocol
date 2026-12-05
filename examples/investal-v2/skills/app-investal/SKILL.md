---
name: app-investal
description: "Use Investal for the user: Aprende a invertir: mercados, gráficas, noticias, simulador de 1,000,000 USD, backtests, coach y tutor. Read this before calling its tools, moving its screen or talking to it by voice."
license: Apache-2.0
metadata:
  swarm.kind: app
  swarm.version: 2.0.0
  swarm.protocol: "0.1"
  swarm.applies-to: agents,voice
  swarm.generated: swarm-build
---

# Investal

Aprende a invertir: mercados, gráficas, noticias, simulador de 1,000,000 USD, backtests, coach y tutor

## Start here
1. Call `app_manifest` (or read references/mcp.md) to see the screens and rules.
2. Data changes go through the app's tools; the `ui_*` tools only move the user's open screen.
3. Delicate actions show a permission card to the person. Wait for it; never try to approve it yourself.
4. Never by voice: delete, credentials, billing.

## What you can do
- `user_set_level`: Cambia el nivel del usuario, que ajusta cuánto explica el tutor: novato, intermedio o pro.
- `market_quote`: Precio actual y cambio del día de uno o varios símbolos (acciones, ETFs, índices ^GSPC, oro GC=F, divisas USDMXN=X, cripto BTC-USD, Polymark
- `market_candles`: Velas OHLCV de un símbolo. interval: 1m 5m 15m 30m 1h 1d 1wk 1mo. range (opcional): 1d 5d 1mo 3mo 6mo 1y 2y 5y 10y max.
- `market_search`: Busca símbolos por nombre o ticker en todas las bolsas.
- `market_overview`: Panorama de mercados: índices, ETFs, acciones grandes, materias primas, divisas y cripto, con su cambio del día.
- `market_analyze`: Análisis técnico de un símbolo: tendencia, RSI, MACD, volatilidad, volumen, soportes/resistencias, patrones de velas, puntaje -100..100 y pl
- `market_explain`: El tutor explica la gráfica de un símbolo en palabras, al nivel del usuario, con noticias y sus memorias.
- `instrument_info`: Ficha de un instrumento como la da un bróker: tipo (acción, ETF, futuro, forex, opción, bono, fondo, cripto), multiplicador del contrato, ti
- `asset_classes`: Qué se puede operar en Investal por clase de activo, con ejemplos de símbolos: acciones (EE.UU. y BMV), ETFs, futuros (índices, metales, ene
- `options_chain`: Cadena de opciones REAL (Yahoo, con bid/ask, volumen, interés abierto y volatilidad implícita) de un subyacente, con griegas (delta, gamma, 
- `news`: Noticias recientes (Bloomberg, CNBC, MarketWatch, Yahoo Finance, CoinDesk, El Financiero, Google News) con sentimiento -1..1. Filtra por sím
- `polymarket_list`: Mercados de predicción activos de Polymarket, por volumen. Cada uno se opera en el simulador como PM:<slug> (Sí) o PM:<slug>:NO.
- `polymarket_market`: Detalle de un mercado de Polymarket: pregunta, resultados, probabilidades, volumen y fecha de cierre.
- `watchlist_get`: Watchlist de la organización con precios actuales (y la sección de cada símbolo si vino de TradingView).
- `watchlist_import`: Importa una watchlist exportada de TradingView (el .txt de "Download list as TXT": símbolos con bolsa, separados por comas, secciones con ##
- `watchlist_add`: Agrega uno o varios símbolos a la watchlist (opcional: en una sección, p. ej. "Oro" o "Tecnología"). Con check: true solo agrega los que tie
- `watchlist_update`: Edita un símbolo de la watchlist: cambiarlo de sección (section; vacío lo deja sin sección), renombrar una sección completa (renameSection +
- `watchlist_remove`: Quita uno o varios símbolos de la watchlist, o una sección completa (section).
- `watchlist_reorder`: Ordena la watchlist a mano: symbols en el orden deseado (los que no pongas quedan después, en su orden actual). Para mover uno solo: symbol 
- `watchlist_sort`: Ordena la watchlist (y guarda ese orden) por symbol (A-Z), changePct (cambio del día), price o section. desc: true para de mayor a menor.
- `watchlist_clear`: Vacía la watchlist completa. Pide confirm: true.
- `sim_portfolio`: Cuenta del simulador (empieza con 1,000,000 USD): efectivo, valor, posiciones con P&L y estadísticas.
- `sim_preview`: Explica una orden antes de mandarla: costo, comisión, cuánto pierdes si salta el stop y qué reglas tuyas rompe.
- `sim_order`: Manda una orden al simulador (dinero ficticio). Market se ejecuta ya; limit/stop quedan esperando. Con stopLoss/takeProfit crea las órdenes 
- `sim_orders`: Órdenes del simulador (todas o por estado: open, filled, cancelled, rejected).
- `sim_cancel`: Cancela una orden abierta del simulador.
- `sim_trades`: Operaciones cerradas con su P&L, contexto de entrada/salida y revisión del coach.
- `sim_ledger`: Registro de efectivo del simulador: cada movimiento (apertura, compras, ventas, comisiones, depósitos, retiros, reinicios, liquidaciones) co
- `sim_cash`: Deposita o retira dinero ficticio del simulador. También ajusta el capital inicial, así el P&L no se infla.
- `sim_modify`: Mueve una orden abierta del simulador (límite, stop, stop-loss u objetivo): nuevo precio y/o cantidad. Es lo que pasa al arrastrar su línea 
- `sim_bracket`: Pone, mueve o quita el stop-loss y el objetivo de una posición abierta (null o vacío lo quita).
- `sim_equity`: Curva de capital del simulador.
- `sim_reset`: Reinicia el simulador a 1,000,000 USD: cierra posiciones y cancela órdenes. El historial de operaciones y lecciones se conserva.
- `backtest_list`: Estrategias disponibles para backtest, con parámetros y explicación.
- `backtest_run`: Backtest de una estrategia en un símbolo con 1,000,000 USD, comisiones y deslizamiento. Devuelve métricas (CAGR, Sharpe, drawdown, % acierto
- `backtest_optimize`: Optimiza los parámetros de una estrategia (walk-forward: 70% para ajustar, 30% para probar) y dice si hay sobreajuste.
- `backtest_history`: Backtests que ha corrido la organización.
- `coach_lessons`: Lecciones que el coach sacó de las operaciones cerradas.
- `coach_rules`: Reglas activas del trader (las pone el usuario o las ajusta el coach con sus resultados).
- `coach_learn`: El coach revisa todo el historial, encuentra en qué condiciones pierde dinero el trader y ajusta sus reglas.
- …and 13 more in references/mcp.md

## Screens
- `inicio`: Inicio — resumen: cuenta, watchlist y lecciones
- `mercados`: Mercados — panorama y watchlist con precios
- `grafica`: Gráfica — velas de un símbolo con indicadores y análisis
- `noticias`: Noticias — noticias con sentimiento, por símbolo o tema
- `polymarket`: Polymarket — mercados de predicción
- `simulador`: Simulador — cuenta de 1,000,000 USD: órdenes, posiciones, operaciones
- `algoritmos`: Algoritmos — backtests de estrategias
- `coach`: Coach — lecciones y reglas del trader
- `aprender`: Aprender — glosario, ruta y tutor
- `cerebro`: Cerebro — notas de la organización y personales
- `ajustes`: Ajustes — IA, voz, permisos, conexiones y bitácora

## References
- [API](references/api.md): REST endpoints, auth and errors.
- [MCP](references/mcp.md): connecting, every tool with its level.
- [UI](references/ui.md): moving the user's screen with ui_* verbs.
- [Voice](references/voice.md): what the voice can and cannot do.
