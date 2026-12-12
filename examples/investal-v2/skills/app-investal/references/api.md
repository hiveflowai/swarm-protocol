# Investal API

Every tool is also `POST http://127.0.0.1:54579/api/tools/<tool>` with the same JSON arguments. OpenAPI: http://127.0.0.1:54579/api/openapi.json.

## Auth
- Browser: the app's session cookie (same-origin requests only).
- Agents and hubs: `Authorization: Bearer <token>`. A token can be marked "may approve permissions" by the person; agents never get that.
- Optional headers: `swarm-actor: voice|agent|user`, `swarm-agent: <name>`.

## Errors
| HTTP | code | meaning |
|---|---|---|
| 400 | invalid_input | arguments do not match the schema |
| 401 | unauthenticated | sign in or send a token |
| 403 | permission_denied | the person said no |
| 403 | not_by_voice | delete, credentials and billing are never done by voice |
| 403 | no_screen_to_approve | delicate action and nobody can approve it now |
| 409 | no_screen | the app is not open on the user's screen |
| 429 | rate_limited | slow down |
