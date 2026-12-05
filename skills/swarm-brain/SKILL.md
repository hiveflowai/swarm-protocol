---
name: swarm-brain
description: The Swarm brain — one markdown brain per organization with private notes per person, [[wikilinks]], backlinks, search and brain_* tools. Use it when an app or agent must remember things about the organization, look them up before answering, or connect a person's own notes.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Brain

## Model

- One brain per organization. Notes with `visibility: org` are seen by everyone in it.
- Each person can have `visibility: private` notes: their personal brain, connected. Only the owner sees, edits or deletes them.
- A note is markdown with YAML frontmatter (`title`, `tags`, `visibility`, `owner`, `updated`). Links are `[[Note name]]`, `[[name#section]]` or `[[name|alias]]`.
- Slugs are folder-like: `clientes/acme`. They are normalized (no accents, lower case) and cannot climb out of the brain.

## Tools

| Tool | Level | Does |
|---|---|---|
| `brain_search` | free | ranked search over titles, tags and text, with snippets |
| `brain_read` | free | a note with its links and backlinks |
| `brain_list` | free | notes by tag or folder |
| `brain_write` | write | create, replace or `append` to a note |
| `brain_delete` | sensitive, tag `delete` | delete a note (never by voice) |

## In code

```js
import { Brain, FolderNotes, brainPlugin } from '@hiveflow/swarm-brain';
const brain = new Brain({ store: new FolderNotes('./data/brain') });   // or MemoryNotes, or your database
createSwarmApp({ …, plugins: [brainPlugin(brain)] });
const context = brain.contextFor(ctx, question);   // notes for a model prompt, cut to a budget
```

`FolderNotes` writes `<root>/<tenant>/<slug>.md`, so the brain can be opened in any markdown editor or kept in git.

## Rules for agents

- Search before answering questions about the organization; cite the note (`[[slug]]`).
- Save what should be remembered with `brain_write`, linking related notes.
- Never write secrets (keys, passwords) into notes.
