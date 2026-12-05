---
name: swarm-skills
description: How documentation works in Swarm Protocol — every guide, brand kit, app manual and protocol doc is an Agent Skills folder (SKILL.md plus references/, scripts/, assets/). Use it when writing, validating, loading, sharing or exposing skills to agents over MCP.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Skills

Swarm uses the open [Agent Skills](https://agentskills.io/specification) format, unchanged. Swarm-specific data goes in `metadata` with `swarm.` keys, so any Agent Skills client can read a Swarm skill.

## Format

```markdown
---
name: app-notes                 # 1-64 chars, a-z 0-9 and hyphens; equals the folder name
description: What it does and when to use it (max 1024 chars).
license: Apache-2.0
metadata:
  swarm.kind: app               # instructions | brand | package | protocol | app
  swarm.visibility: org         # private | workspace | org | public
  swarm.applies-to: agents,voice
  swarm.version: "1.0.0"
---
# Body: steps, examples, rules (keep it under 500 lines / ~5000 tokens)
```

Folders: `references/` (docs loaded on demand), `scripts/` (code), `assets/` (templates, images). One level deep.

## Loading in three levels

1. **Catalog** — name + description of every skill (~100 tokens each), always in context.
2. **Body** — the SKILL.md, read when the task matches.
3. **Files** — one reference or asset, read when the body points to it.

Set `swarm.always-loaded: "true"` only for short skills every conversation needs (a brand voice).

## In code

```js
import { SkillLibrary } from '@hiveflow/swarm-skills';
const skills = new SkillLibrary();
skills.loadAll('./skills');                 // { loaded, problems }
createSwarmApp({ …, skills, appSkill: 'app-notes' });
```

The app then exposes `skills_list` and `skill_read` over MCP, `GET /swarm/skills` and `GET /swarm/skills/<name>?file=references/api.md`. Public skills and the app's own skill can be read without signing in, so a client can install them.

## Visibility

- `private`: only the owner. `workspace`: the workspace. `org`: everyone in the organization. `public`: anyone.
- Reading a file is confined to the skill folder; symlinks are not followed.

## Validate

```bash
swarm validate skills/
```

Errors: bad name, name ≠ folder, missing description, description > 1024, non-string metadata, unknown `swarm.kind` or `swarm.visibility`. Warnings: body over 500 lines or ~5000 tokens, files more than one level deep, links to missing files, unknown frontmatter fields.

## Share

`export` turns a skill into a bundle `{ "name/SKILL.md": text, "name/references/x.md": text }`; `import` takes it back and validates it. `POST /swarm/skills/import` does it over HTTP (only from the app's own screen).
