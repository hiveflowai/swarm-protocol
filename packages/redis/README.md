# @swarmprotocol/redis

Run a Swarm app as several instances (Vercel and other serverless platforms, or replicas behind a load balancer) and keep the screen, approvals, permissions and the audit log working.

Without shared state, the page's stream (`/swarm/events`) is held by one instance and an agent's `ui_open` can land on another, which answers `no_screen`. With this package every instance finds the person's screens, any instance can take a screen's answer or the person's decision and hand it to the waiting call, and the audit log stays one hash chain.

```bash
npm install @swarmprotocol/redis ioredis
```

```js
import { createSwarmApp } from '@swarmprotocol/server';
import { connectRedis } from '@swarmprotocol/redis';

const redis = await connectRedis(process.env.REDIS_URL);   // redis:// or rediss://, Redis 6.2+
const app = createSwarmApp({ name: 'Notes', auth, tools, shared: redis.shared, store: redis.store });
```

Any Redis reachable over TCP works: Upstash (on Vercel: Storage → Upstash), Redis Cloud, ElastiCache or your own. `connectRedis(url, { prefix })` namespaces the keys (default `swarm:`); pass the same value to `createSwarmApp({ sharedPrefix })` when you change it.

You can also bring your own ioredis connections: `redisShared({ client, subscriber })` (the subscriber must be a second connection) and `new RedisStore({ client, prefix })`.

| What | Where in Redis |
|---|---|
| Open screens | hash `swarm:screens:<tenant>:<user>`, refreshed with each stream heartbeat, stale after 75 s |
| Events to screens | channel `swarm:user:<tenant>:<user>` |
| UI acks and decisions for a waiting call | channel `swarm:inst:<instance>` |
| Pending approvals | `swarm:approval:<id>` and hash `swarm:pending:<tenant>:<user>`, expire with the wait |
| Permission settings | hash `swarm:perm:<tenant>:<user>` |
| Audit log | list `swarm:audit:<tenant>`; appends are compare-and-append, so the chain never forks |

Tests: `REDIS_URL=redis://127.0.0.1:6379 npm test` runs the multi-instance scenarios (`test/shared.test.js`) and this package's tests against a real Redis.
