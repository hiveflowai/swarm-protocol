---
"@swarmprotocol/core": minor
"@swarmprotocol/server": minor
"@swarmprotocol/permissions": minor
"@swarmprotocol/redis": minor
"@swarmprotocol/voice": minor
---

Run a Swarm app as several instances (serverless, replicas). `createSwarmApp({ shared, store })` with the new `@swarmprotocol/redis` (`connectRedis(url)`) shares open screens, UI acks, pending approvals, permission settings, voice sessions and usage, and the audit log, so a UI verb or a permission card works whichever instance each request lands on. `memoryShared()` in core does the same in one process for tests.

Breaking (0.x): `Permissions.get/set/list/pendingFor/approverPolled/approverWatching`, `Audit.list`, `Screens.*` and `UiRelay.answer` and `VoiceMeter.used/remaining/start/tick` now return promises, and stores may be async. `MemoryStore.auditAppend` refuses an out-of-order seq (returns false) so concurrent writers keep one chain.
