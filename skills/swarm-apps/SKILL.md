---
name: swarm-apps
description: How a Swarm app exposes itself to AI — one tool pipeline for MCP, REST/OpenAPI and voice, the manifest, OAuth 2.1 for MCP clients, and control of the user's open screen with the ui_* verbs (state, open, set, click, scroll, highlight, notify). Use it when building the server or the page of an app, or when an agent needs to move the user's screen.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Apps: API, MCP and the screen

## Server

`createSwarmApp({ name, auth, tools, ui, skills, oauth, plugins })` returns `{ handle(req, res, next) }` for node:http, Express or anything similar. It serves:

| Route | What |
|---|---|
| `GET /.well-known/swarm-app.json` | the manifest (public) |
| `POST /mcp` | MCP, Streamable HTTP, stateless JSON |
| `POST /api/tools/<name>`, `GET /api/openapi.json` | the same tools as REST |
| `GET /swarm/events` | the open screen's event stream (SSE) |
| `POST /swarm/ui/<id>` | the screen's answer (ack) to a UI verb |
| `/swarm/approvals*`, `/swarm/permissions*`, `/swarm/audit*` | permissions, approvals and the audit log |
| `/.well-known/oauth-*`, `/oauth/*` | OAuth 2.1 when `oauth: new OAuthServer()` |

`auth(req)` is your own sign-in: return `{ userId, tenantId, via: 'session' }` for the browser, `{ …, via: 'token', tokenId, approver }` for API tokens, or `null`. Session writes must be same-origin (CSRF check). Use `allowedHosts` for local apps (DNS rebinding) and a `SqliteStore` (or your database) in production.

### Several instances (serverless, replicas)

Open screens, UI acks and pending approvals live in the process by default. On Vercel, Netlify, Lambda or any app with more than one instance, the screen's stream, the agent's call, the screen's answer and the person's decision can land on different instances: without shared state the call answers `no_screen` (or waits for a card nobody can answer). Pass a shared adapter and a shared store:

```js
import { connectRedis } from '@swarmprotocol/redis';          // + npm install ioredis
const redis = await connectRedis(process.env.REDIS_URL);       // any Redis 6.2+ over TCP (Upstash works)
createSwarmApp({ …, shared: redis.shared, store: redis.store });
```

Every instance then finds the person's screens, any instance can take a screen's ack or a decision and hand it to the waiting call (the first answer wins), "always" holds everywhere, and the audit log stays one hash chain. Check it with `swarm conformance`: item U6 calls the screen and asks for approvals many times in a row and fails when requests land on instances that do not share state. On serverless, also route every Swarm path (`/mcp`, `/api/tools/*`, `/api/openapi.json`, `/.well-known/swarm-app.json`, `/swarm/*`) to one function, and give `/swarm/events` the longest duration the platform allows: the page reconnects when it is cut.

## The screen

The AI does not click pixels. The page lists its controls and runs verbs for it:

| Verb | Level | Does |
|---|---|---|
| `ui_state` | free | section, panels and every control `{ id, kind, label, value, permission }` |
| `ui_open` | free | open a section (ids from the manifest) |
| `ui_set` | write | set a value (field, select, slider, checkbox) |
| `ui_click` | write | press a control; delicate ones ask first |
| `ui_scroll`, `ui_highlight`, `ui_notify` | free | show things |

A verb goes to **one** screen of that person — the one used last, or `device: web|desktop|ios|android` — and waits for its answer. No screen → `409 no_screen`. An agent connected from outside needs the `ui_remote` permission the first time.

## The page

```js
import { startSwarmPage } from '@swarmprotocol/web';
const swarm = startSwarmPage({
  sections: { home: { label: 'Home', open: () => show('home') }, notes: { label: 'Notes', open: (p, id) => show('notes', id) } },
  currentSection: () => state.tab,
  sensitive: [['#send-all', 'ui:send_all', 'sensitive', 'Send to everyone']],
});
```

Mark controls in HTML: `data-swarm="note-save"` (stable id), `data-swarm-level="sensitive"` (asks before the AI presses it), `data-swarm-never` (the AI never touches it). Passwords, file inputs and the permission card are never touchable. What the AI touches is outlined with a "voice"/"agent" label. The permission card and these labels are English by default; pass `strings` to `startSwarmPage` (merged over `DEFAULT_STRINGS`) to localize them. The consent page of `OAuthServer` takes a `strings` option too.

Custom verbs (a chart, a drawing tool) go in `ops: { chart: (args, actor) => … }` and in the manifest `ui.ops`.

## Embedded apps

Inside a hub (an iframe), `listenEmbed(ui, { allowedOrigins })` takes verbs by `postMessage`; the hub uses `embedClient(iframe, origin).request('open', { section })`.

## Errors

`invalid_input` (400), `unauthenticated` (401), permission errors (403, see `swarm-permissions`), `no_screen` (409), `screen_timeout` (504), `rate_limited` (429). MCP tool errors come back as results with `isError: true` so the model can read and adapt.

## WebMCP (optional)

Browsers are adding WebMCP (`document.modelContext`, W3C WebML Community Group draft): a page registers tools and in-browser agents call them. Swarm works without it, and supports it when present:

```js
startSwarmPage({ ..., webmcp: 'auto' })   // default: register when the browser supports WebMCP
startSwarmPage({ ..., webmcp: 'off' })    // never
startSwarmPage({ ..., webmcp: { mode: 'on', exclude: ['sim_reset'], exposedTo: ['https://partner.example'] } })
```

- Tools come from the app's `/api/openapi.json`. Each `execute` posts to `/api/tools/<name>` as `actor: agent` (agent name `webmcp`), so validation, never-by-voice, permissions, the permission card on the page and the audit log all apply. Registering a tool grants nothing.
- UI verbs (`ui_open`, `ui_click`, …) run on the page itself, with the same rules: `data-swarm-never` controls are refused, `data-swarm-level="sensitive"` ones ask first.
- `approval_decide`, `permission_set` and `approvals_pending` are never registered.
- Hints: `readOnlyHint` for `free` tools; `consequentialHint` for `sensitive`, `critical` and tools tagged `delete`, `credentials` or `billing`.
- Errors are returned as `{ isError: true, error, code }`, not thrown: browsers hide thrown messages from the agent, and the agent needs to tell a denial (`permission_denied`) from a bug.

### Agents that run inside the person's browser

A browser extension or built-in browser agent already sits next to the open page. It SHOULD run UI verbs (`ui_*`, and the app's screen tools when the page registers them) through the page's WebMCP tools when they are there, and use the app's REST or MCP endpoints for everything else:

- The verb runs on the page that is open, with no server round trip, so it works even when the app runs as several instances without shared state, and it is faster.
- The page's rules still apply: `data-swarm-never` controls are refused and `data-swarm-level="sensitive"` controls ask first; the highlight shows the agent's label.
- If the page has no WebMCP tools (the browser lacks WebMCP or the app set `webmcp: 'off'`), fall back to REST with the person's session.
- Voice stays on REST: WebMCP cannot say `actor: voice`, and the never-by-voice rule depends on it.

Apps still need shared state for agents outside the browser (see "Several instances").
