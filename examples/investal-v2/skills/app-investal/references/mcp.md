# Investal over MCP

URL: `http://127.0.0.1:56576/mcp` (Streamable HTTP, stateless). Auth: bearer or oauth2.

## Tools by level
- **free** (runs at once): `market_quote`, `market_candles`, `market_search`, `market_overview`, `market_analyze`, `market_explain`, `instrument_info`, `asset_classes`, `options_chain`, `news`, `polymarket_list`, `polymarket_market`, `watchlist_get`, `sim_portfolio`, `sim_preview`, `sim_orders`, `sim_trades`, `sim_ledger`, `sim_equity`, `backtest_list`, `backtest_optimize`, `backtest_history`, `coach_lessons`, `coach_rules`, `learn_glossary`, `learn_path`, `tutor_ask`, `repos_catalog`, `app_manifest`, `whoami`, `ui_state`, `ui_open`, `ui_scroll`, `ui_highlight`, `ui_notify`, `approvals_pending`, `permissions_list`, `audit_log`, `skills_list`, `skill_read`, `brain_search`, `brain_read`, `brain_list`
- **write** (allowed by default, can be set to ask): `user_set_level`, `watchlist_import`, `watchlist_add`, `watchlist_update`, `watchlist_remove`, `watchlist_reorder`, `watchlist_sort`, `backtest_run`, `coach_learn`, `chart_control`, `agent_ask`, `ui_set`, `ui_click`, `approval_decide`, `permission_set`, `brain_write`
- **sensitive** (asks the person): `watchlist_clear`, `sim_order`, `sim_cancel`, `sim_cash`, `sim_modify`, `sim_bracket`, `sim_reset`, `coach_set_rule`, `coach_remove_rule`, `brain_delete`
- **critical** (asks every time, click only): —

## Every tool
### `user_set_level` (write)
Cambia el nivel del usuario, que ajusta cuánto explica el tutor: novato, intermedio o pro.

```json
{
 "type": "object",
 "properties": {
  "level": {
   "type": "string",
   "description": "novato | intermedio | pro",
   "enum": [
    "novato",
    "intermedio",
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
Precio actual y cambio del día de uno o varios símbolos (acciones, ETFs, índices ^GSPC, oro GC=F, divisas USDMXN=X, cripto BTC-USD, Polymarket PM:<slug>). Cada uno trae su moneda (currency, currencyName) y priceText ("54.30 MXN"): al responder, di siempre la moneda.

```json
{
 "type": "object",
 "properties": {
  "symbols": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "description": "símbolos"
  }
 },
 "required": [
  "symbols"
 ],
 "additionalProperties": false
}
```

### `market_candles` (free)
Velas OHLCV de un símbolo. interval: 1m 5m 15m 30m 1h 1d 1wk 1mo. range (opcional): 1d 5d 1mo 3mo 6mo 1y 2y 5y 10y max.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
  },
  "interval": {
   "type": "string",
   "description": "intervalo",
   "default": "1d"
  },
  "range": {
   "type": "string",
   "description": "rango"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `market_search` (free)
Busca símbolos por nombre o ticker en todas las bolsas.

```json
{
 "type": "object",
 "properties": {
  "q": {
   "type": "string",
   "description": "texto"
  }
 },
 "required": [
  "q"
 ],
 "additionalProperties": false
}
```

### `market_overview` (free)
Panorama de mercados: índices, ETFs, acciones grandes, materias primas, divisas y cripto, con su cambio del día.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `market_analyze` (free)
Análisis técnico de un símbolo: tendencia, RSI, MACD, volatilidad, volumen, soportes/resistencias, patrones de velas, puntaje -100..100 y plan de práctica con stop. Explicado según el nivel del usuario.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
  },
  "interval": {
   "type": "string",
   "description": "intervalo",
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
El tutor explica la gráfica de un símbolo en palabras, al nivel del usuario, con noticias y sus memorias.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
  },
  "interval": {
   "type": "string",
   "description": "intervalo",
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
Ficha de un instrumento como la da un bróker: tipo (acción, ETF, futuro, forex, opción, bono, fondo, cripto), multiplicador del contrato, tick y su valor, margen, contrato del frente de un futuro, lote y pip de forex, moneda.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo, p. ej. GC=F, ES=F, EURUSD=X, BOND:US10Y, VFIAX, AAPL261218C00200000"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `asset_classes` (free)
Qué se puede operar en Investal por clase de activo, con ejemplos de símbolos: acciones (EE.UU. y BMV), ETFs, futuros (índices, metales, energía, granos, bonos, divisas, cripto), forex, opciones (cadena real), bonos del Tesoro y CETES, fondos mutuos, cripto en USD y MXN, Polymarket.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `options_chain` (free)
Cadena de opciones REAL (Yahoo, con bid/ask, volumen, interés abierto y volatilidad implícita) de un subyacente, con griegas (delta, gamma, theta, vega); si no hay, precios teóricos. Los símbolos que devuelve se operan con sim_order (comprar, o vender calls cubiertos y puts con efectivo).

```json
{
 "type": "object",
 "properties": {
  "underlying": {
   "type": "string",
   "description": "subyacente, p. ej. AAPL"
  },
  "expiry": {
   "type": "string",
   "description": "vencimiento YYYY-MM-DD (opcional)"
  }
 },
 "required": [
  "underlying"
 ],
 "additionalProperties": false
}
```

### `news` (free)
Noticias recientes (Bloomberg, CNBC, MarketWatch, Yahoo Finance, CoinDesk, El Financiero, Google News) con sentimiento -1..1. Filtra por símbolo o tema.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo (opcional)"
  },
  "q": {
   "type": "string",
   "description": "tema (opcional)"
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
   "description": "máximo",
   "default": 30
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `polymarket_list` (free)
Mercados de predicción activos de Polymarket, por volumen. Cada uno se opera en el simulador como PM:<slug> (Sí) o PM:<slug>:NO.

```json
{
 "type": "object",
 "properties": {
  "q": {
   "type": "string",
   "description": "buscar (opcional)"
  },
  "limit": {
   "type": "number",
   "description": "máximo",
   "default": 30
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `polymarket_market` (free)
Detalle de un mercado de Polymarket: pregunta, resultados, probabilidades, volumen y fecha de cierre.

```json
{
 "type": "object",
 "properties": {
  "slug": {
   "type": "string",
   "description": "slug del mercado"
  }
 },
 "required": [
  "slug"
 ],
 "additionalProperties": false
}
```

### `watchlist_get` (free)
Watchlist de la organización con precios actuales (y la sección de cada símbolo si vino de TradingView).

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_import` (write)
Importa una watchlist exportada de TradingView (el .txt de "Download list as TXT": símbolos con bolsa, separados por comas, secciones con ###). Traduce cada símbolo al de Investal y revisa que exista. Con dryRun solo muestra la vista previa.

```json
{
 "type": "object",
 "properties": {
  "text": {
   "type": "string",
   "description": "contenido del .txt"
  },
  "dryRun": {
   "type": "boolean",
   "description": "solo vista previa"
  },
  "replace": {
   "type": "boolean",
   "description": "reemplazar la watchlist actual en vez de agregar"
  }
 },
 "required": [
  "text"
 ],
 "additionalProperties": false
}
```

### `watchlist_add` (write)
Agrega uno o varios símbolos a la watchlist (opcional: en una sección, p. ej. "Oro" o "Tecnología"). Con check: true solo agrega los que tienen precio.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
  },
  "symbols": {
   "type": "array",
   "items": {
    "type": "string"
   },
   "maxItems": 200,
   "description": "varios símbolos"
  },
  "section": {
   "type": "string",
   "description": "sección (opcional)"
  },
  "check": {
   "type": "boolean",
   "description": "verificar que tengan precio antes de agregarlos"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_update` (write)
Edita un símbolo de la watchlist: cambiarlo de sección (section; vacío lo deja sin sección), renombrar una sección completa (renameSection + section nueva) o cambiar el símbolo por otro (newSymbol).

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo a editar"
  },
  "section": {
   "type": "string",
   "description": "sección nueva"
  },
  "newSymbol": {
   "type": "string",
   "description": "símbolo nuevo"
  },
  "renameSection": {
   "type": "string",
   "description": "sección a renombrar (todas sus filas)"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_remove` (write)
Quita uno o varios símbolos de la watchlist, o una sección completa (section).

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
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
   "description": "quitar toda esta sección"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_reorder` (write)
Ordena la watchlist a mano: symbols en el orden deseado (los que no pongas quedan después, en su orden actual). Para mover uno solo: symbol + position (1 = primero) o before/after otro símbolo.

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
   "description": "orden deseado"
  },
  "symbol": {
   "type": "string",
   "description": "símbolo a mover"
  },
  "position": {
   "type": "number",
   "description": "posición nueva (1 = primero)"
  },
  "before": {
   "type": "string",
   "description": "ponerlo antes de este símbolo"
  },
  "after": {
   "type": "string",
   "description": "ponerlo después de este símbolo"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `watchlist_sort` (write)
Ordena la watchlist (y guarda ese orden) por symbol (A-Z), changePct (cambio del día), price o section. desc: true para de mayor a menor.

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
   "description": "de mayor a menor (Z-A)"
  }
 },
 "required": [
  "by"
 ],
 "additionalProperties": false
}
```

### `watchlist_clear` (sensitive)
Vacía la watchlist completa. Pide confirm: true.

```json
{
 "type": "object",
 "properties": {
  "confirm": {
   "type": "boolean",
   "description": "true para confirmar"
  }
 },
 "required": [
  "confirm"
 ],
 "additionalProperties": false
}
```

### `sim_portfolio` (free)
Cuenta del simulador (empieza con 1,000,000 USD): efectivo, valor, posiciones con P&L y estadísticas.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `sim_preview` (free)
Explica una orden antes de mandarla: costo, comisión, cuánto pierdes si salta el stop y qué reglas tuyas rompe.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo: acción, ETF, GC=F, BTC-USD, EURUSD=X, opción OCC (AAPL261218C00200000) o PM:<slug>[:NO]"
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
   "description": "cantidad (acciones, unidades, contratos o acciones del resultado)"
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
   "description": "precio límite"
  },
  "stopPrice": {
   "type": "number",
   "description": "precio de activación"
  },
  "stopLoss": {
   "type": "number",
   "description": "stop-loss (cierra la posición si el precio llega aquí)"
  },
  "takeProfit": {
   "type": "number",
   "description": "objetivo (cierra con ganancia aquí)"
  },
  "note": {
   "type": "string",
   "description": "por qué entras: el coach lo usa al revisar"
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
Manda una orden al simulador (dinero ficticio). Market se ejecuta ya; limit/stop quedan esperando. Con stopLoss/takeProfit crea las órdenes de salida.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo: acción, ETF, GC=F, BTC-USD, EURUSD=X, opción OCC (AAPL261218C00200000) o PM:<slug>[:NO]"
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
   "description": "cantidad (acciones, unidades, contratos o acciones del resultado)"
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
   "description": "precio límite"
  },
  "stopPrice": {
   "type": "number",
   "description": "precio de activación"
  },
  "stopLoss": {
   "type": "number",
   "description": "stop-loss (cierra la posición si el precio llega aquí)"
  },
  "takeProfit": {
   "type": "number",
   "description": "objetivo (cierra con ganancia aquí)"
  },
  "note": {
   "type": "string",
   "description": "por qué entras: el coach lo usa al revisar"
  },
  "override": {
   "type": "boolean",
   "description": "ignorar reglas en modo bloqueo"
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
Órdenes del simulador (todas o por estado: open, filled, cancelled, rejected).

```json
{
 "type": "object",
 "properties": {
  "status": {
   "type": "string",
   "description": "estado",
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
Cancela una orden abierta del simulador.

```json
{
 "type": "object",
 "properties": {
  "id": {
   "type": "string",
   "description": "id de la orden"
  }
 },
 "required": [
  "id"
 ],
 "additionalProperties": false
}
```

### `sim_trades` (free)
Operaciones cerradas con su P&L, contexto de entrada/salida y revisión del coach.

```json
{
 "type": "object",
 "properties": {
  "limit": {
   "type": "number",
   "description": "máximo",
   "default": 50
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `sim_ledger` (free)
Registro de efectivo del simulador: cada movimiento (apertura, compras, ventas, comisiones, depósitos, retiros, reinicios, liquidaciones) con el saldo después de cada uno.

```json
{
 "type": "object",
 "properties": {
  "limit": {
   "type": "number",
   "description": "máximo",
   "default": 100
  },
  "kind": {
   "type": "string",
   "description": "filtrar por tipo (compra, venta, deposito, retiro…)"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `sim_cash` (sensitive)
Deposita o retira dinero ficticio del simulador. También ajusta el capital inicial, así el P&L no se infla.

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
   "description": "monto en USD"
  },
  "note": {
   "type": "string",
   "description": "nota (opcional)"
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
Mueve una orden abierta del simulador (límite, stop, stop-loss u objetivo): nuevo precio y/o cantidad. Es lo que pasa al arrastrar su línea en la gráfica.

```json
{
 "type": "object",
 "properties": {
  "id": {
   "type": "string",
   "description": "id de la orden"
  },
  "price": {
   "type": "number",
   "description": "nuevo precio"
  },
  "qty": {
   "type": "number",
   "description": "nueva cantidad"
  },
  "note": {
   "type": "string",
   "description": "nombre o nota de la orden"
  }
 },
 "required": [
  "id"
 ],
 "additionalProperties": false
}
```

### `sim_bracket` (sensitive)
Pone, mueve o quita el stop-loss y el objetivo de una posición abierta (null o vacío lo quita).

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo de la posición"
  },
  "stopLoss": {
   "type": [
    "number",
    "null"
   ],
   "description": "precio del stop-loss"
  },
  "takeProfit": {
   "type": [
    "number",
    "null"
   ],
   "description": "precio del objetivo"
  }
 },
 "required": [
  "symbol"
 ],
 "additionalProperties": false
}
```

### `sim_equity` (free)
Curva de capital del simulador.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `sim_reset` (sensitive)
Reinicia el simulador a 1,000,000 USD: cierra posiciones y cancela órdenes. El historial de operaciones y lecciones se conserva.

```json
{
 "type": "object",
 "properties": {
  "confirm": {
   "type": "boolean",
   "description": "true para confirmar"
  }
 },
 "required": [
  "confirm"
 ],
 "additionalProperties": false
}
```

### `backtest_list` (free)
Estrategias disponibles para backtest, con parámetros y explicación.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `backtest_run` (write)
Backtest de una estrategia en un símbolo con 1,000,000 USD, comisiones y deslizamiento. Devuelve métricas (CAGR, Sharpe, drawdown, % aciertos, profit factor), operaciones y curva.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
  },
  "strategy": {
   "type": "string",
   "description": "clave de estrategia (backtest_list)"
  },
  "interval": {
   "type": "string",
   "description": "intervalo",
   "default": "1d"
  },
  "range": {
   "type": "string",
   "description": "rango, p. ej. 5y"
  },
  "params": {
   "type": "object",
   "description": "parámetros de la estrategia"
  },
  "commissionBps": {
   "type": "number",
   "description": "comisión por lado en puntos base (por defecto según el activo)"
  },
  "slippageBps": {
   "type": "number",
   "description": "deslizamiento por lado en puntos base"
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
Optimiza los parámetros de una estrategia (walk-forward: 70% para ajustar, 30% para probar) y dice si hay sobreajuste.

```json
{
 "type": "object",
 "properties": {
  "symbol": {
   "type": "string",
   "description": "símbolo"
  },
  "strategy": {
   "type": "string",
   "description": "estrategia"
  },
  "interval": {
   "type": "string",
   "description": "intervalo"
  },
  "range": {
   "type": "string",
   "description": "rango"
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
Backtests que ha corrido la organización.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_lessons` (free)
Lecciones que el coach sacó de las operaciones cerradas.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_rules` (free)
Reglas activas del trader (las pone el usuario o las ajusta el coach con sus resultados).

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_learn` (write)
El coach revisa todo el historial, encuentra en qué condiciones pierde dinero el trader y ajusta sus reglas.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `coach_set_rule` (sensitive)
Crea o cambia una regla. Claves: requireStop {on}, maxRiskPct {value}, maxPositionPct {value}, trendFilter {on}, avoidOverbought {on}, blockedHours {hours:[UTC]}, blockedKinds {kinds:[]}. mode: warn (avisa) o block (impide la orden).

```json
{
 "type": "object",
 "properties": {
  "key": {
   "type": "string",
   "description": "clave",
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
   "description": "valor de la regla, con mode"
  },
  "reason": {
   "type": "string",
   "description": "por qué"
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
Quita una regla.

```json
{
 "type": "object",
 "properties": {
  "key": {
   "type": "string",
   "description": "clave"
  }
 },
 "required": [
  "key"
 ],
 "additionalProperties": false
}
```

### `learn_glossary` (free)
Glosario de trading explicado para novatos. Sin q, todo el glosario.

```json
{
 "type": "object",
 "properties": {
  "q": {
   "type": "string",
   "description": "término (opcional)"
  }
 },
 "required": [],
 "additionalProperties": false
}
```

### `learn_path` (free)
Ruta de aprendizaje de novato a pro, con una práctica dentro de la app en cada paso.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `tutor_ask` (free)
Pregunta libre al tutor de trading; usa las memorias y la cuenta del usuario.

```json
{
 "type": "object",
 "properties": {
  "question": {
   "type": "string",
   "description": "pregunta"
  }
 },
 "required": [
  "question"
 ],
 "additionalProperties": false
}
```

### `repos_catalog` (free)
Los mejores repos de GitHub para analizar mercados, con para qué sirve cada uno y avisos de seguridad.

```json
{
 "type": "object",
 "properties": {},
 "required": [],
 "additionalProperties": false
}
```

### `chart_control` (write)
Maneja la gráfica abierta del usuario: symbol, interval (1d, 1h, 1wk…), type (candles o line) e indicadores (sma20, sma50, ema20, bollinger, rsi). Abre la pestaña Gráfica si hace falta.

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
Le pide algo al agente de Investal (Claude o GPT según Ajustes), que usa las mismas herramientas con los permisos del usuario. Úsalo para tareas de varios pasos.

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
Open a section of the app on the user's screen (inicio, mercados, grafica, noticias, polymarket, simulador, algoritmos, coach, aprender, cerebro, ajustes), optionally with an item id or params.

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
    "inicio",
    "mercados",
    "grafica",
    "noticias",
    "polymarket",
    "simulador",
    "algoritmos",
    "coach",
    "aprender",
    "cerebro",
    "ajustes"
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
   "description": "note name, e.g. clientes/acme"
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
   "description": "note name, e.g. clientes/acme"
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
   "description": "note name, e.g. clientes/acme"
  }
 },
 "additionalProperties": false
}
```
