# Functional checklist (Swarm Protocol 0.1)

The same list the `swarm conformance` runner checks. **must** items decide conformance; **should** items are expected for a good experience; **may** are optional. Items marked manual are checked by a person with the app open.

Run it against a test organization, not production data:

```bash
swarm conformance https://app.example.com --token <agent token> --cookie "sid=…" \
  --approver-token <hub token> --other-cookie "sid=<another user>" --out conformance.md
```

| ID | Area | Level | How | Check |
|---|---|---|---|---|
| M1 | manifest | must | auto | Publishes /.well-known/swarm-app.json and it is valid — GET the manifest without auth; validate against app-manifest.schema.json |
| M2 | manifest | must | auto | The manifest lists UI sections, verbs and the voice blacklist — ui.sections non-empty, ui.verbs has the 7 verbs, consent.voiceBlacklist = delete, credentials, billing |
| M3 | skill | should | auto | Has an app skill (SKILL.md) that explains API, MCP, UI and voice — manifest.skill.url returns a valid SKILL.md with references api.md, mcp.md, ui.md, voice.md |
| P1 | mcp | must | auto | MCP endpoint refuses calls without a token (401) — POST /mcp without Authorization |
| P2 | mcp | must | auto | MCP initialize, tools/list and ping work — JSON-RPC over Streamable HTTP with the agent token |
| P3 | mcp | must | auto | Every tool has a description and an input schema of type object — inspect tools/list |
| P4 | mcp | must | auto | Built-in tools exist: app_manifest, whoami, ui_* verbs, approvals, permissions, audit — inspect tools/list |
| P5 | mcp | should | auto | Tool errors come back as results the model can read (isError), not protocol errors — call a tool with invalid arguments |
| P6 | mcp | should | auto | OAuth 2.1 discovery for MCP clients (PKCE S256, dynamic registration) — GET /.well-known/oauth-authorization-server and oauth-protected-resource |
| A1 | api | must | auto | Every MCP tool is also a REST endpoint described in OpenAPI 3.1 — GET /api/openapi.json; each tool has POST /api/tools/<name> |
| A2 | api | must | auto | Cookie-authenticated writes from another site are blocked — POST with the session cookie and a foreign Origin header → 403 |
| S1 | permissions | must | auto | Without an open screen, a delicate action from an agent is refused at once (not left hanging) — call a sensitive tool with the agent token and no screen |
| S2 | permissions | must | auto | The permission card reaches the open screen and 'once' lets the call through — open /swarm/events with the session, call a sensitive tool, answer once |
| S3 | permissions | must | auto | 'Deny' stops the call with permission_denied — same as S2, answer deny |
| S4 | permissions | must | auto | An agent token cannot approve permissions — approval_decide with the agent token → refused |
| S5 | permissions | must | auto | The voice never runs delete, credentials or billing actions, even if allowed — call a delete-tagged tool with swarm-actor: voice → 403 not_by_voice |
| S6 | permissions | must | auto | Critical actions have no 'always' and need a click on the app screen — approval event for a critical tool has canAllowAlways=false; approver token is refused |
| S7 | permissions | should | auto | 'Always' is remembered and can be reset by the person — answer always, call again with no card, PUT the permission back to ask |
| U1 | ui | must | auto | UI verbs say no_screen (409) when the app is not open — ui_open from a session with no screen |
| U2 | ui | must | auto | UI verbs reach the open screen and wait for its answer (ack) — fake screen answers ui_open; the result comes back to the caller |
| U3 | ui | must | auto | Only the same user can answer a screen request — another user's session posts to /swarm/ui/<id> → 404 |
| U4 | ui | must | manual | Controls have stable ids (data-swarm) and passwords, keys and the permission card are never touchable by the AI — open the app, call ui_state, check blocked controls |
| U5 | ui | should | manual | The person sees what the AI touches (highlight with 'voice'/'agent' label) and an activity log — drive ui_click by voice and watch the screen |
| U6 | ui | should | auto | Screen requests and permission cards work whichever server instance each request lands on — With one screen open, call ui_state 20 times and ask for 4 approvals in a row; every call must reach the screen. Fails on serverless or replicas without shared state (createSwarmApp({ shared, store }), e.g. @swarmprotocol/redis) |
| L1 | audit | must | auto | Writes and permission decisions are in the audit log with actor (user, voice, agent) — GET /swarm/audit after the checks above |
| L2 | audit | must | auto | The audit hash chain verifies — GET /swarm/audit/verify → ok |
| V1 | voice | should | auto | Voice config lists providers and never offers blacklisted tools to the voice — GET /swarm/voice/config with the session |
| V2 | voice | should | auto | Voice sessions are metered and keys never reach the browser — POST /swarm/voice/session for the browser provider; POST usage |
| V3 | voice | should | manual | A real call: 'open <section>' moves the screen, a delicate action shows the card, results are spoken in order — live call with the configured provider |
| B1 | brain | may | auto | Brain tools respect private notes — write a private note with the session, search it with another user |
| K1 | skills | should | auto | Skills are listed and readable through MCP (skills_list, skill_read) — call skills_list |
