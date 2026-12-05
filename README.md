# Swarm Protocol

An open protocol and framework that lets AI agents and a voice assistant use an app the way a person does — through its API, MCP and its open screen — while the person stays in charge of every delicate action.

> Status: **0.1, private**. Not published to npm yet.

## What you get

| Package | What it does |
|---|---|
| `@hiveflow/swarm-core` | Protocol constants, `defineTool`, JSON Schema validation, schemas (manifest, UI command, approval, audit entry) |
| `@hiveflow/swarm-server` | `createSwarmApp`: MCP (Streamable HTTP), REST + OpenAPI, the open-screen channel, approvals, audit, OAuth 2.1 |
| `@hiveflow/swarm-permissions` | The "manita": levels, allow once / always / deny, never by voice, critical = click only, hash-chained audit log (memory or SQLite) |
| `@hiveflow/swarm-web` | The page side: control inventory with `data-swarm` ids, UI verbs with ack, permission card, embed transport |
| `@hiveflow/swarm-voice` | Vapi, ElevenLabs, OpenAI Realtime or the browser behind one contract; credentials minted server-side; minutes metered |
| `@hiveflow/swarm-llm` | Claude, GPT, the Claude CLI or a mock behind one interface; a provider-neutral agent loop gated by permissions |
| `@hiveflow/swarm-brain` | One markdown brain per organization, private notes per person, wikilinks, backlinks, search |
| `@hiveflow/swarm-skills` | Agent Skills (SKILL.md) loading, validation, catalog, export/import, MCP tools |
| `@hiveflow/swarm-build` | `swarm` CLI: doctor, app-skill generator, OpenAPI → tools, propose-api, validate, conformance |
| `@hiveflow/swarm-conformance` | The functional checklist and its runner |

All documentation is in [`skills/`](skills) as Agent Skills — start with [`skills/swarm-protocol/SKILL.md`](skills/swarm-protocol/SKILL.md).

## Ten lines

```js
import http from 'node:http';
import { createSwarmApp } from '@hiveflow/swarm-server';
import { defineTool } from '@hiveflow/swarm-core';

const app = createSwarmApp({
  name: 'Notes',
  auth: (req) => mySession(req),   // { userId, tenantId, via: 'session' | 'token', approver }
  tools: [defineTool({ name: 'notes_list', readOnly: true, description: 'List the notes', handler: () => db.notes() })],
  ui: { sections: [{ id: 'home', label: 'Home' }] },
});
http.createServer(app.handle).listen(3000);
```

## Example: Investal v2

[`examples/investal-v2`](examples/investal-v2) rebuilds Investal on the framework: v1's trading domain is copied unchanged, everything else comes from Swarm. See [COVERAGE.md](examples/investal-v2/COVERAGE.md) (69 of 106 v1 tools covered, with 566 lines of its own) and [CONFORMANCE.md](examples/investal-v2/CONFORMANCE.md) (conformant).

```bash
npm install && npm run vendor
npm run investal-v2        # http://127.0.0.1:7821
```

## Tests

```bash
npm test             # unit + integration (81)
npm run test:e2e     # real Chromium with Playwright (8)
npm run test:live    # real services: Claude CLI over MCP, Yahoo market data, voice SDKs (opt-in)
npx swarm validate skills
```

## Versions

- **0.1** — skills, permissions, voice, brain, UI control by MCP and voice, swarm-build, conformance.
- **0.2** — third-party apps through a local bridge or remote browser; mobile screens.
- **0.3** — SwarmAuth: identity and delegation between agents.
- **0.4** — SwarmMind: shared memory between agents.
