---
name: swarm-permissions
description: The Swarm permission model — tool levels, allow once / always / deny, who may approve, never by voice, critical actions, and the hash-chained audit log. Use it when defining tools, answering an approval, building a hub that approves, or explaining to a user why an action asked.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Permissions

## Levels

| Level | Default | Examples |
|---|---|---|
| `free` | allow, not logged | read, list, search, move the screen |
| `write` | allow (the person can set "ask") | create, edit |
| `sensitive` | ask | delete, send to other people, change settings |
| `critical` | ask **every time** | pay, transfer, irreversible deletes |

Each tool declares its level with `defineTool({ level })`. `readOnly: true` means `free`. A tool named `*_delete`/`delete_*` gets the `delete` tag automatically.

## Who is asking

`ctx.actor` is `user` (the person clicking in the app), `voice` (the voice assistant) or `agent` (an AI connected by MCP or a token). The person at their own screen is never asked.

## The card

When a call needs permission, every open screen of that person gets a card: "The voice wants to: Send email (to: x@y.z)" with **Allow once**, **Allow always** (not for critical) and **Deny**. The texts are English by default; pass `strings` to `startSwarmPage`/`createConsent` to localize them. The call waits up to 120 s. If no screen is open and no hub that may approve is listening, the call is refused at once with `no_screen_to_approve` — it never hangs.

## Who may approve

- The person, with a click on the app screen. Always.
- A token the person marked **"may approve permissions"** when connecting it (a hub: an app the person trusts to show their approvals). It answers by click or by voice.
- **Never an agent.** Never the token that made the request.
- **Critical** actions: only a click on the app's own screen. Never by voice, never "always".

## Never by voice

Tools tagged `delete`, `credentials` or `billing` are refused to the voice (`403 not_by_voice`) even if the person set them to "allow". The voice must say: "that is done on the screen". The voice never even sees them in its tool list.

## Changing settings

`permission_set` lets an AI only make a setting **stricter** (allow → ask → deny), and only from an approver connection. Loosening is done by the person on screen (`PUT /swarm/permissions/<key>`).

## Audit log

Every write, permission decision, voice session and denied call is an entry: `seq, at, tenantId, userId, actor, agentId, kind, action, detail, result, prev, hash`, where `hash = sha256(prev + canonicalJson(entry))`. Secrets in `detail` are redacted. `GET /swarm/audit/verify` recomputes the chain; any edited row breaks it.

## For tool authors

```js
defineTool({
  name: 'invoice_pay', level: 'critical', tags: ['billing'],
  description: 'Pay an invoice',
  input: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  summarize: (a) => `Pay invoice ${a.id}`,     // the line on the card
  handler: (ctx, a) => billing.pay(a.id),
});
```

Errors you will see: `permission_denied`, `approval_timeout`, `no_screen_to_approve`, `not_by_voice`, `agent_cannot_approve`, `not_approver`, `critical_needs_click`.
