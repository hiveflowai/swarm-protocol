---
name: swarm-build
description: Take any web app to Swarm Protocol — swarm doctor finds what is missing (API, MCP, UI, permissions, voice, skill), the generators build it in order, and swarm conformance checks the functional checklist against the live app. Use it when adopting Swarm in an existing app or deciding whether an app is done.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Build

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

## When is it done?

When `swarm conformance` says **conformant**: every automatic MUST item passes. Then tick the manual items (stable control ids, nothing secret touchable, a real voice call) in the report. The full list is in the `swarm-protocol` skill, [references/checklist.md](../swarm-protocol/references/checklist.md).

Run conformance against a test organization: it uses a harmless test control for the permission checks, but it does call the app.
