# @swarmprotocol/build

## 0.3.1

### Patch Changes

- 5cd1e32: swarm-build skill: install from npm (tarballs only for unreleased changes); add `@swarmprotocol/redis` for apps with several instances.
- @swarmprotocol/conformance@0.3.1
  - @swarmprotocol/core@0.3.1
  - @swarmprotocol/llm@0.3.1
  - @swarmprotocol/skills@0.3.1

## 0.3.0

### Minor Changes

- b69fd3f: New check U6 (should): with one screen open, `swarm conformance` calls `ui_state` many times (`repeat`, default 20) and asks for 4 approvals in a row; every call must reach the screen. It fails on serverless or replicas without shared state. The `swarm-apps` skill adds guidance for agents that run inside the person's browser: run UI verbs through the page's WebMCP tools when present.

### Patch Changes

- Updated dependencies [b69fd3f]
- Updated dependencies [740bfd8]
  - @swarmprotocol/conformance@0.3.0
  - @swarmprotocol/core@0.3.0
  - @swarmprotocol/llm@0.3.0
  - @swarmprotocol/skills@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [3050260]
  - @swarmprotocol/llm@0.2.0
  - @swarmprotocol/conformance@0.2.0
  - @swarmprotocol/core@0.2.0
  - @swarmprotocol/skills@0.2.0
