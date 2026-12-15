---
name: swarm-build
description: Take any web app to Swarm Protocol — swarm doctor finds what is missing (API, MCP, UI, permissions, voice, skill), the generators build it in order, and swarm conformance checks the functional checklist against the live app. Use it when adopting Swarm in an existing app or deciding whether an app is done.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.1"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Build

## Adopting Swarm in an existing app

Read this whole skill, then `swarm-protocol` (overview), `swarm-apps`, `swarm-permissions` and, if the app talks, `swarm-voice`. Then:

1. **Inventory first, code second.** List what the app already has: its operations (routes, server actions, an existing tool list), how a person signs in, any MCP server, any voice, any approval or audit feature. Write the plan as a table: operation → tool name → level → tags. Show the plan before building.
2. **Keep what works.** Swarm is added next to the app, not instead of it. If the app already serves MCP or voice, keep them running until the Swarm ones cover the same tools; then point them at the same handlers (one pipeline) instead of keeping two copies of the logic. Do not change the app's sign-in: `auth(req)` reads the session the app already has.
3. **Reuse the handlers.** Each tool calls the function the app's own route calls. Do not reimplement business logic inside tools.
4. **Follow the order below**, one step per commit, with tests for each step.

### Getting the packages

The packages are on npm (Node >= 22.13). All `@swarmprotocol/*` packages share one version: install the same version of each.

```bash
npm install @swarmprotocol/server @swarmprotocol/core @swarmprotocol/build
npm install @swarmprotocol/voice                 # if the app talks
npm install @swarmprotocol/redis ioredis         # if it runs as several instances (serverless, replicas)
npx swarm skills install                         # copies these skills to .claude/skills
```

To try an unreleased change, pack the packages from a clone of this repository (`npm pack -w ./packages/<name>`) and install the tarballs; go back to npm versions once it is released.

### Levels for common operations

| Operation | Level | Tags |
|---|---|---|
| read, search, list, quote, chart, analyse | `free` (`readOnly: true`) | |
| create or edit the person's own data, a simulated or paper action | `write` | |
| send to other people, publish, real orders or money movement, bulk changes | `sensitive` | `billing` if it spends money |
| delete, transfer funds, change credentials, plan or billing | `critical` | `delete`, `credentials`, `billing` |

When in doubt, choose the stricter level. Never expose `approval_decide`, `permission_set` or `approvals_pending` to agents.

## Order

Always in this order; each step stands on the one before:

1. **API** — every thing a person can do is an operation. No API? `swarm propose-api ./src` drafts an OpenAPI with an LLM; review it.
2. **MCP** — `createSwarmApp({ tools })`. For an existing REST API: `toolsFromOpenAPI(spec, { baseUrl, headers })`.
3. **UI** — declare `ui.sections`, add `startSwarmPage` to the page, give controls `data-swarm` ids.
4. **Permissions** — set each tool's level; tag `delete`, `credentials`, `billing`.
5. **Voice** — `voicePlugin` with the providers you have.
6. **App skill** — `swarm skill <url> --out skills/` writes `app-<name>/` with SKILL.md and `references/api.md`, `mcp.md`, `ui.md`, `voice.md`, so any LLM knows how to use the app. Serve it with `appSkill: 'app-<name>'`.

## Commands

```bash
swarm doctor https://app.example.com --token <agent token>
swarm skill https://app.example.com --token <agent token> --out skills/
swarm openapi-to-tools openapi.json
swarm validate skills/
swarm conformance https://app.example.com --token <agent> --cookie "sid=…" \
  --approver-token <hub> --other-cookie "sid=<other user>" --out conformance.md
```

`doctor` exits 1 while something is missing and prints the next step. `conformance` exits 1 while a MUST item fails.

## Check it from a browser agent

Browser agents (for example the Hiveflow extension) find a Swarm app on the page the person has open and call it with the person's own session. On the app's origin they:

1. `GET /.well-known/swarm-app.json` (no auth, `application/json`). `protocol` must contain `swarm`; `api.openapi` must be on the same origin.
2. `GET` that OpenAPI document. Each tool is `POST /api/tools/<name>` with `operationId` = name and `x-swarm-level`.
3. `POST /api/tools/<name>` with the session cookie and the headers `x-swarm: 1`, `swarm-actor: agent | voice` and `swarm-agent: <client>`. A 2xx body is the result; an error is `{ "error", "code" }` with its HTTP status.

`createSwarmApp` serves all of this. If the app has its own server and only mounts parts of the SDK, check these three requests by hand with `curl` and the session cookie. Common reasons a browser agent does not see the app: the manifest is behind the sign-in, it is served as HTML by a single-page-app fallback, or it is on another origin than the page.

## When is it done?

When `swarm conformance` says **conformant**: every automatic MUST item passes. Then tick the manual items (stable control ids, nothing secret touchable, a real voice call) in the report. The full list is in the `swarm-protocol` skill, [references/checklist.md](../swarm-protocol/references/checklist.md).

Run conformance against a test organization: it uses a harmless test control for the permission checks, but it does call the app.

For an existing app, also:

- the app's own test suite still passes, and what worked before (sign-in, existing MCP, existing voice) still works;
- the three browser-agent requests above work against a running copy with a real session;
- the app skill is generated (`swarm skill`) and committed;
- the report lists each tool with its level, what was left out and why, and the conformance result.

Do not deploy to production as part of adopting: open a pull request and let the owner deploy.

If the app runs as several instances (serverless functions such as Vercel, or replicas), it needs shared state before UI verbs and approvals work reliably: see "Several instances" in `swarm-apps`. A sign that it is missing: `ui_*` calls answer `no_screen` some of the time while the page is open.
