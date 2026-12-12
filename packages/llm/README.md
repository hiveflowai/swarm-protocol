# @swarmprotocol/llm

Swarm Protocol LLM layer: Claude, GPT, the Claude CLI, Hiveflow or a mock behind one interface, and a provider-neutral agent loop where every tool call passes the app's permissions.

Part of [Swarm Protocol](https://github.com/hiveflowai/swarm-protocol) — let AI agents and voice assistants use apps through MCP, REST and the open screen, with permissions the person controls.

```bash
npm install @swarmprotocol/llm
```

Bring your own key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), use the local Claude CLI, or use one Hiveflow key for the model:

```js
const llm = createLLM({ provider: 'hiveflow' });   // HIVEFLOW_API_KEY (scope compute:execute), billed by Hiveflow
```

The agent loop and the tools always run in your app; a provider only answers model steps.

Documentation: [`skills/swarm-protocol`](https://github.com/hiveflowai/swarm-protocol/blob/main/skills/swarm-protocol/SKILL.md)

License: Apache-2.0
