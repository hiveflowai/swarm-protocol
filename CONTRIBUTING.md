# Contributing to Swarm Protocol

Thanks for helping. This project is a specification (the skills in `skills/`) and a reference SDK (`packages/`). Changes to one usually need the other.

## Setup

```bash
npm install
npx playwright install chromium   # for the e2e tests
npm test && npm run test:e2e
```

Requires Node 22.13 or newer (the SQLite store uses `node:sqlite`).

## Ground rules

- **Plain ESM, no build step.** Packages ship their source. Keep dependencies at zero unless a package wraps a third-party SDK (then make it an optional peer dependency).
- **Every behavior has a test.** Protocol behavior goes in `test/` (integration, against a real HTTP server); package internals go in `packages/*/test/`.
- **Spec and code move together.** If you change how the protocol behaves, update the matching `SKILL.md` and, when relevant, `packages/conformance/checklist.json` (then regenerate `skills/swarm-protocol/references/checklist.md`).
- **Security rules are not optional.** Agents never approve; critical actions need a click; deleting, credentials and billing are never allowed by voice. Pull requests that weaken these will not be merged.
- **English everywhere** — code, comments, docs, messages. User-facing strings must be overridable (`strings` options) so apps can localize them.

## Pull requests

1. Branch from `develop`.
2. `npm test`, `npm run test:e2e`, `npm run test:pack` and `npm run validate:skills` must pass.
3. Describe the behavior change and link the affected skill or checklist item.

## Changesets and releases

If your pull request changes a published package, run `npx changeset` and commit the file it creates (see [.changeset/README.md](.changeset/README.md)).

Releases are automatic: on `main`, the release workflow opens a "Version packages" pull request that bumps versions and writes the changelogs; merging it publishes every `@swarmprotocol/*` package to npm. Publishing is locked until the repository variable `RELEASE_ENABLED` is `true`, and needs the `NPM_TOKEN` secret.

Before a release, `npm run test:pack` packs every package as npm would, installs the tarballs into a blank project and uses them from there.

## Commit messages

Short imperative subject in English (`Add ui_scroll acknowledgement timeout`), a body when the why is not obvious.
