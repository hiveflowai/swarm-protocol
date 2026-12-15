<div align="center">

# 🐝 Swarm Protocol

**Let AI agents and voice assistants use your app the way a person does — and keep the person in charge.**

One permission model for every caller: Claude over MCP, a voice call, a script with a token, or the person's own click.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Protocol](https://img.shields.io/badge/protocol-v0.1-orange.svg)](skills/swarm-protocol/SKILL.md)
[![Node](https://img.shields.io/badge/node-%3E%3D22.13-339933.svg)](package.json)
[![Tests](https://img.shields.io/badge/tests-unit%20%7C%20e2e%20%7C%20live-brightgreen.svg)](#testing)
[![Status](https://img.shields.io/badge/status-preview-yellow.svg)](#roadmap)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Packages](#packages) · [Docs](skills/swarm-protocol/SKILL.md) · [Example app](examples/investal-v2) · [Roadmap](#roadmap) · [Contributing](CONTRIBUTING.md)

</div>

---

## Why

AI can already call your API. What is missing is everything around the call:

- **Who is acting?** The person, their voice assistant, or an agent with a token — and is it allowed?
- **Who approves?** A delicate action (send money, delete data) should stop and ask the person, on the screen they have open.
- **What is on screen?** An agent should be able to read the page, open a section, fill a form and press a button — with the same rules a person follows.
- **What happened?** Every action, by anyone, should land in one tamper-evident log.

Swarm Protocol is a small, open specification plus a reference SDK that answers those four questions the same way for every app.

## Features

| | |
|---|---|
| 🔌 **MCP + REST from one definition** | Define a tool once; it is served over MCP (Streamable HTTP), REST and OpenAPI — and, optionally, to in-browser agents through [WebMCP](https://github.com/webmachinelearning/webmcp). |
| ✋ **Permissions the person controls** | Four risk levels (`free`, `write`, `sensitive`, `critical`). *Allow once / always / deny*, per user and organization. Agents can never approve. Critical actions need a click. |
| 🖥️ **The open screen as an interface** | Agents read and drive the page through seven UI verbs (`state`, `open`, `set`, `click`, `scroll`, `highlight`, `notify`), with acknowledgements. Controls the AI must never touch are marked in HTML. |
| 🎙️ **Voice, any provider** | Vapi, ElevenLabs, OpenAI Realtime or the browser's own speech, behind one contract. Credentials are minted server-side. Deleting, credentials and billing are never allowed by voice. Minutes are metered. |
| 🧠 **Any model** | Claude, GPT, the Claude CLI or a mock behind one interface, with a provider-neutral agent loop that obeys the same permissions. |
| 📒 **Shared brain** | A markdown knowledge base per organization (private notes per person, wikilinks, backlinks, search) exposed as tools. |
| 🔐 **OAuth 2.1 for MCP clients** | Dynamic client registration, PKCE (S256), rotating refresh tokens, and an explicit "may approve" flag for trusted hubs. |
| 🧾 **Hash-chained audit log** | Every call — allowed, denied or failed — is recorded and verifiable. |
| 📚 **Docs as Agent Skills** | The whole spec is written as `SKILL.md` files, so any LLM can load it and build with it. |
| ✅ **Conformance suite** | A 30-item functional checklist and a runner that tells you whether your app speaks the protocol. |

## Add it to your app

Tell your coding agent (Claude Code, Cursor, Codex…), from your app's folder:

> Follow https://github.com/hiveflowai/swarm-protocol/blob/main/adopt.md to add Swarm Protocol to this app.

It installs the packages and the protocol skills, shows you a plan of tools and permission levels, builds it step by step and checks it with the conformance suite. It never deploys.

## Quick start

```bash
npm install @swarmprotocol/server @swarmprotocol/core   # the server side
npm install @swarmprotocol/web                          # the page side (optional)
npx swarm skills install                                # teach your coding agent the protocol
```

> Not published yet? Clone the repo, `npm install`, and use the workspace packages.

A complete Swarm app in a few lines:

```js
import http from 'node:http';
import { createSwarmApp } from '@swarmprotocol/server';
import { defineTool } from '@swarmprotocol/core';

const app = createSwarmApp({
  name: 'Notes',
  // Your own sign-in. Return who is calling, or null.
  auth: (req) => mySession(req), // { userId, tenantId, via: 'session' | 'token', approver? }
  tools: [
    defineTool({
      name: 'notes_list',
      description: 'List the notes of the current organization',
      readOnly: true,
      handler: (ctx) => db.notes(ctx.tenantId),
    }),
    defineTool({
      name: 'note_delete',
      description: 'Delete a note by id',
      level: 'sensitive',
      tags: ['delete'], // never by voice
      input: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      handler: (ctx, { id }) => db.deleteNote(ctx.tenantId, id),
    }),
  ],
  ui: { sections: [{ id: 'home', label: 'Home' }, { id: 'notes', label: 'Notes' }] },
});

http.createServer(app.handle).listen(3000);
```

You now have:

- `POST /mcp` — connect Claude, ChatGPT or any MCP client
- `POST /api/tools/<name>` and `GET /api/openapi.json`
- `GET /.well-known/swarm-app.json` — the app manifest
- `/swarm/events`, `/swarm/approvals`, `/swarm/permissions`, `/swarm/audit` — screen channel, approvals, settings and audit

On the page, one call connects the open screen:

```js
import { startSwarmPage } from '@swarmprotocol/web';

startSwarmPage({
  sections: {
    home: { label: 'Home', open: () => (location.hash = 'home') },
    notes: { label: 'Notes', open: () => (location.hash = 'notes') },
  },
  currentSection: () => location.hash.slice(1) || 'home',
});
```

```html
<button data-swarm="note-save">Save</button>
<button data-swarm="note-delete" data-swarm-level="sensitive">Delete</button>
<input data-swarm="card-number" data-swarm-never>   <!-- the AI can never touch this -->
```

Check what your app is still missing:

```bash
npx swarm doctor http://localhost:3000 --token <agent-token>
npx swarm conformance http://localhost:3000 --token <agent-token> --cookie "<session cookie>"
```

## How it works

```mermaid
flowchart LR
  subgraph Callers
    A[Agent over MCP]
    V[Voice call]
    S[Script with a token]
    P[Person clicking]
  end
  A & V & S & P --> G{Swarm pipeline}
  G --> C1[1 · Validate input]
  C1 --> C2[2 · Voice rules]
  C2 --> C3[3 · Permissions]
  C3 -->|ask| K[Permission card on the open screen]
  K -->|allow| H
  C3 -->|allow| H[4 · Your handler]
  H --> L[5 · Hash-chained audit log]
```

Every call carries a context: **who** (`userId`, `tenantId`), **as what** (`user`, `voice` or `agent`) and **how** (`session`, `token` or `oauth`). The same five steps run for all of them, so there is no "AI path" that skips the rules.

**The permission rules in one table:**

| Level | Default | Agent | Voice | Notes |
|---|---|---|---|---|
| `free` | allow | ✅ | ✅ | Reads |
| `write` | allow | ✅ | ✅ | Ordinary changes |
| `sensitive` | ask | asks the person | asks the person | *Allow always* is possible |
| `critical` | ask | asks the person | ❌ | Click only, every time |
| tagged `delete` / `credentials` / `billing` | — | rules above | ❌ | Never by voice |

## Packages

| Package | What it does |
|---|---|
| [`@swarmprotocol/core`](packages/core) | Constants, `defineTool`, JSON Schema validation, protocol schemas |
| [`@swarmprotocol/server`](packages/server) | `createSwarmApp`: MCP, REST/OpenAPI, screen channel, approvals, audit, OAuth 2.1 |
| [`@swarmprotocol/permissions`](packages/permissions) | Levels, decisions, voice rules, hash-chained audit (memory or SQLite) |
| [`@swarmprotocol/redis`](packages/redis) | Several instances (serverless, replicas): shared screens, acks, approvals, permissions and audit in Redis |
| [`@swarmprotocol/web`](packages/web) | Browser side: control inventory, UI verbs, permission card, iframe embedding |
| [`@swarmprotocol/voice`](packages/voice) | Vapi, ElevenLabs, OpenAI Realtime and browser speech behind one contract |
| [`@swarmprotocol/llm`](packages/llm) | Claude, GPT, Claude CLI and mock providers; a permission-aware agent loop |
| [`@swarmprotocol/brain`](packages/brain) | Markdown knowledge base per organization, as tools |
| [`@swarmprotocol/skills`](packages/skills) | Load, validate, catalog and serve Agent Skills (`SKILL.md`) |
| [`@swarmprotocol/build`](packages/build) | The `swarm` CLI: `doctor`, `skill`, `validate`, `openapi-to-tools`, `propose-api`, `conformance` |
| [`@swarmprotocol/conformance`](packages/conformance) | The functional checklist and its runner |

**Choosing providers** is one option, not a rewrite:

```js
import { createLLM } from '@swarmprotocol/llm';
import { voicePlugin } from '@swarmprotocol/voice';

const llm = createLLM({ provider: 'anthropic' });   // or 'openai', 'claude-cli', 'mock'

createSwarmApp({
  // ...
  plugins: [voicePlugin({
    providers: {
      vapi: { publicKey: process.env.VAPI_PUBLIC_KEY },
      elevenlabs: { apiKey: process.env.ELEVENLABS_API_KEY, agentId: process.env.ELEVENLABS_AGENT_ID },
      openai: { apiKey: process.env.OPENAI_API_KEY },
      browser: {},
    },
    default: 'vapi',
  })],
});
```

## Updating

All `@swarmprotocol/*` packages share one version and follow [semver](https://semver.org) (while on 0.x, a minor release may include breaking changes; read the [changelog](CHANGELOG.md)).

```bash
npm install @swarmprotocol/server@latest @swarmprotocol/core@latest   # or let Dependabot/Renovate open the PR
npx swarm skills install --check   # are your agent's protocol skills current?
npx swarm skills install           # update them
npx swarm conformance <url> ...    # confirm your app still conforms
```

Agents connected to a running Swarm app need nothing: they read the app's manifest (`/.well-known/swarm-app.json`, which states the protocol version) and its skills (`/swarm/skills`) live, so they always see the version the app runs.

## Documentation

The specification is written as [Agent Skills](https://agentskills.io) — readable by people, loadable by any LLM:

| Skill | Covers |
|---|---|
| [`swarm-protocol`](skills/swarm-protocol/SKILL.md) | Start here: concepts, pipeline, wire format, [conformance checklist](skills/swarm-protocol/references/checklist.md) |
| [`swarm-permissions`](skills/swarm-permissions/SKILL.md) | Levels, approvals, voice rules, audit |
| [`swarm-apps`](skills/swarm-apps/SKILL.md) | Manifest, MCP, REST, the screen channel and UI verbs |
| [`swarm-voice`](skills/swarm-voice/SKILL.md) | Voice providers, sessions, metering |
| [`swarm-brain`](skills/swarm-brain/SKILL.md) | The shared knowledge base |
| [`swarm-skills`](skills/swarm-skills/SKILL.md) | Skills inside apps |
| [`swarm-build`](skills/swarm-build/SKILL.md) | Making an existing app speak Swarm |

## Example: a full app on the framework

[`examples/investal-v2`](examples/investal-v2) is a trading-education app (market data, indicators, backtests, a paper-trading simulator, a coach and a tutor) rebuilt on Swarm Protocol from an earlier standalone version. Its domain logic was ported as-is; MCP, permissions, the screen channel, voice, the brain, OAuth and the app skill all come from the framework.

- [COVERAGE.md](examples/investal-v2/COVERAGE.md) — feature-by-feature comparison with the original app
- [CONFORMANCE.md](examples/investal-v2/CONFORMANCE.md) — the conformance report

```bash
npm run vendor        # bundles the Vapi and ElevenLabs browser SDKs
npm run investal-v2   # http://127.0.0.1:7821 — sign in with any e-mail
```

## Testing

```bash
npm test              # unit + integration
npm run test:e2e      # real Chromium via Playwright
npm run test:live     # opt-in: real services (Claude CLI over MCP, market data, voice SDKs)
npm run validate:skills
```

Live tests read keys only from environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `VAPI_PUBLIC_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID`) and never print them.

## Roadmap

- [x] **0.1** — tools, permissions, audit, MCP/REST, UI control by agents and voice, voice providers, LLM providers, brain, skills, build CLI, conformance
- [ ] **0.2** — third-party apps (local bridge and remote browser), mobile screens
- [ ] **0.3** — SwarmAuth: identity and delegation between agents
- [ ] **0.4** — SwarmMind: shared memory between agents
- [ ] Publish packages to npm

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

[Apache-2.0](LICENSE)
