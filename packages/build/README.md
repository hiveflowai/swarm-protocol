# @swarmprotocol/build

swarm CLI: doctor (what an app is missing to speak Swarm Protocol), the app skill generator (API, MCP, UI and voice explained to the LLM), OpenAPI → tools, skill validation and the conformance runner.

Part of [Swarm Protocol](https://github.com/hiveflowai/swarm-protocol) — let AI agents and voice assistants use apps through MCP, REST and the open screen, with permissions the person controls.

```bash
npm install @swarmprotocol/build
```

The `swarm` command:

```bash
npx swarm doctor https://your-app.example --token <agent-token>
npx swarm skills install          # teach your coding agent the protocol (.claude/skills)
npx swarm skills install --check  # are the installed skills up to date?
```

Documentation: [`skills/swarm-build`](https://github.com/hiveflowai/swarm-protocol/blob/main/skills/swarm-build/SKILL.md)

License: Apache-2.0
