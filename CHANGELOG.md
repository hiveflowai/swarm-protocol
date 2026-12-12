# Changelog

## 0.1.0 — unreleased

First preview.

- Packages: `core`, `permissions`, `server`, `web`, `voice`, `llm`, `brain`, `skills`, `build`, `conformance` under the `@swarmprotocol` scope.
- MCP (Streamable HTTP), REST and OpenAPI from one tool definition.
- Permission levels, approvals on the open screen, never-by-voice rules, hash-chained audit log.
- UI verbs for agents and voice: `state`, `open`, `set`, `click`, `scroll`, `highlight`, `notify`, plus custom verbs.
- Voice providers: Vapi, ElevenLabs, OpenAI Realtime, browser speech. LLM providers: Anthropic, OpenAI, Claude CLI, mock.
- OAuth 2.1 with dynamic client registration and PKCE.
- Specification as Agent Skills; 30-item conformance checklist and runner.
- `swarm skills install` ships the protocol skills inside `@swarmprotocol/build` and keeps them up to date in a project.
- Optional WebMCP bridge in `@swarmprotocol/web` (`webmcp: 'auto' | 'on' | 'off'`): tools registered in `document.modelContext`, every call still through Swarm's permissions.
- Optional `hiveflow` provider for the LLM and the voice: one Hiveflow API key instead of provider accounts, billed by Hiveflow. Your own keys keep working without it.
- Release pipeline with changesets; all packages share one version.
- Example: Investal v2.
