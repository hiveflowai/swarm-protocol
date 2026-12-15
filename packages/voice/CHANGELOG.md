# @swarmprotocol/voice

## 0.3.1

### Patch Changes

- @swarmprotocol/core@0.3.1
  - @swarmprotocol/server@0.3.1

## 0.3.0

### Minor Changes

- 740bfd8: Run a Swarm app as several instances (serverless, replicas). `createSwarmApp({ shared, store })` with the new `@swarmprotocol/redis` (`connectRedis(url)`) shares open screens, UI acks, pending approvals, permission settings, voice sessions and usage, and the audit log, so a UI verb or a permission card works whichever instance each request lands on. `memoryShared()` in core does the same in one process for tests.
  
  Breaking (0.x): `Permissions.get/set/list/pendingFor/approverPolled/approverWatching`, `Audit.list`, `Screens.*` and `UiRelay.answer` and `VoiceMeter.used/remaining/start/tick` now return promises, and stores may be async. `MemoryStore.auditAppend` refuses an out-of-order seq (returns false) so concurrent writers keep one chain.

### Patch Changes

- Updated dependencies [740bfd8]
  - @swarmprotocol/core@0.3.0
  - @swarmprotocol/server@0.3.0

## 0.2.0

### Minor Changes

- 3050260: Add the optional `hiveflow` provider: one Hiveflow API key for model steps (`createLLM({ provider: 'hiveflow' })`) and for voice (`voicePlugin({ providers: { hiveflow: { apiKey } } })`), billed by Hiveflow.

### Patch Changes

- @swarmprotocol/core@0.2.0
  - @swarmprotocol/server@0.2.0
