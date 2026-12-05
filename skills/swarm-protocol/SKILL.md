---
name: swarm-protocol
description: Overview of Swarm Protocol, the open protocol that lets AI agents and a voice assistant use an app the way a person does — through its API, MCP and its open screen — with permissions the person controls. Read it first when building or connecting a Swarm app; it points to the skill for each piece.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Swarm Protocol 0.1

An app speaks Swarm Protocol when an AI can do in it what a person does, and the person stays in charge.

## The pieces

| Piece | Skill | What it gives |
|---|---|---|
| Skills | `swarm-skills` | All documentation as SKILL.md folders (this file is one) |
| Permissions | `swarm-permissions` | The "manita": allow once / always / deny, never by voice, audit log |
| Apps | `swarm-apps` | One tool pipeline for MCP + REST, and control of the user's open screen |
| Voice | `swarm-voice` | Vapi, ElevenLabs, OpenAI Realtime or the browser behind one contract |
| Brain | `swarm-brain` | One markdown brain per organization, private notes per person |
| Build | `swarm-build` | Doctor, generators and the conformance checklist |

## The one rule

Every action — from Claude over MCP, a voice call, a hub like Hiveflow, or the person's own click — goes through the same pipeline:

1. validate the arguments against the tool's schema;
2. never-by-voice check (delete, credentials, billing);
3. permission check, which may show the card on the person's screen and wait;
4. run the handler;
5. write the audit log (hash-chained per organization).

## Minimal app

```js
import { createSwarmApp } from '@hiveflow/swarm-server';
import { defineTool } from '@hiveflow/swarm-core';

const app = createSwarmApp({
  name: 'Notes',
  auth: (req) => mySession(req),           // { userId, tenantId, via: 'session' | 'token', approver }
  tools: [defineTool({ name: 'notes_list', readOnly: true, description: 'List notes', handler: () => db.notes() })],
  ui: { sections: [{ id: 'home', label: 'Inicio' }] },
});
http.createServer(app.handle).listen(3000);
```

That serves `/.well-known/swarm-app.json`, `/mcp`, `/api/tools/*`, `/api/openapi.json`, the screen channel and the approval endpoints. Then:

- add `@hiveflow/swarm-web` to the page so the AI can move the screen (`swarm-apps`);
- add `voicePlugin` (`swarm-voice`) and `brainPlugin` (`swarm-brain`) if you want them;
- run `swarm doctor <url>` and `swarm conformance <url>` (`swarm-build`).

## Is it done?

An app is **conformant** when every automatic MUST item of the checklist passes. See [the checklist](references/checklist.md).

## Versions

- 0.1: skills, permissions, voice, brain, UI control by MCP and voice, swarm-build.
- 0.2: third-party apps through a local bridge or remote browser; mobile screens.
- 0.3: SwarmAuth (identity and delegation between agents).
- 0.4: SwarmMind (shared memory between agents).
