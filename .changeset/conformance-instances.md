---
"@swarmprotocol/conformance": minor
"@swarmprotocol/build": minor
---

New check U6 (should): with one screen open, `swarm conformance` calls `ui_state` many times (`repeat`, default 20) and asks for 4 approvals in a row; every call must reach the screen. It fails on serverless or replicas without shared state. The `swarm-apps` skill adds guidance for agents that run inside the person's browser: run UI verbs through the page's WebMCP tools when present.
