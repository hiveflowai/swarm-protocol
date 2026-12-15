# Adopt Swarm Protocol in this app

You are a coding agent. The person you work for wants the app in the current folder to speak
[Swarm Protocol](https://github.com/hiveflowai/swarm-protocol): AI agents and voice assistants use
the app the way a person does, through its API, MCP and its open screen, with permissions the
person controls. Follow these steps in order. Ask the person only when a step says so.

## 1. Set up

1. Work on a new branch (for example `feat/swarm-protocol`), never directly on `main` or another shared branch.
2. Check the app runs on Node.js 22.13 or later, and note how it starts, how a person signs in and how its tests run.
3. Install the packages and the protocol skills:

   ```bash
   npm install @swarmprotocol/server @swarmprotocol/core @swarmprotocol/build
   npx swarm skills install        # writes the protocol docs to .claude/skills/
   ```

   Add `@swarmprotocol/voice` if the app should talk, `@swarmprotocol/brain` if it should keep a shared knowledge base.

   If the packages are not on npm yet, clone `https://github.com/hiveflowai/swarm-protocol`, run
   `npm install`, pack every package with `npm pack -w ./packages/<name> --pack-destination <app>/vendor/swarmprotocol`,
   install the tarballs in the app and commit them, then run `npx swarm skills install`.

## 2. Learn the protocol

Read `.claude/skills/swarm-protocol/SKILL.md` first, then `swarm-build`, `swarm-apps` and
`swarm-permissions` (and `swarm-voice` if the app talks). These skills are the specification;
when this page and a skill disagree, the skill wins.

## 3. Plan, then wait

Inventory what the app already has: every operation a person can do, how sign-in works, any
existing API, MCP server, voice or approval feature. Write a plan as a table:
operation → tool name → level (`free`, `write`, `sensitive`, `critical`) → tags (`delete`,
`credentials`, `billing`). **Show the plan to the person and wait for their answer before building.**

## 4. Build

Follow the `swarm-build` skill: API, MCP, UI, permissions, voice, app skill, in that order, one
commit per step, with tests for each. Keep what already works: reuse the app's own handlers and
sign-in, and keep an existing MCP or voice running until the Swarm one covers the same tools.

## 5. Check

- The app's own tests pass, and what worked before still works.
- `npx swarm doctor <url>` finds nothing missing.
- `npx swarm conformance <url> …` says **conformant** (run it against a test account, see `swarm-build`).
- The three browser-agent requests in `swarm-build` ("Check it from a browser agent") work with a real session.

## 6. Hand over

Do not deploy. Open a pull request (or leave the branch) and tell the person, in a short
report: the tools and their levels, what was left out and why, the conformance result, and
what they must do next (environment variables, voice keys, deploying).
