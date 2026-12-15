// Swarm Protocol on several instances: serverless functions (Vercel, Netlify, Lambda) or replicas
// behind a load balancer. The screen's stream, the agent's call, the screen's answer and the
// person's decision can each land on a different instance; Redis is where they meet.
//
//   import { connectRedis } from '@swarmprotocol/redis';
//   const redis = await connectRedis(process.env.REDIS_URL);            // needs `ioredis`
//   createSwarmApp({ …, shared: redis.shared, store: redis.store });
//
// Works with any Redis 6.2+ reachable over TCP (Upstash, Redis Cloud, ElastiCache, your own).
// You can also pass your own ioredis clients to redisShared() and RedisStore.

/** The shared-state adapter (see SharedRuntime in @swarmprotocol/core). */
export function redisShared({ client, subscriber }) {
  if (!client || !subscriber) throw new TypeError('redisShared: client and subscriber (a second connection) are required');
  const parse = (v) => (v == null ? null : JSON.parse(v));
  const fns = new Map(); // channel -> Set<fn>
  subscriber.on('message', (channel, raw) => {
    const set = fns.get(channel);
    if (!set) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    for (const fn of set) { try { fn(msg); } catch { /* one bad listener must not break the rest */ } }
  });
  return {
    async get(k) { return parse(await client.get(k)); },
    async set(k, v, ttlMs) {
      if (ttlMs) await client.set(k, JSON.stringify(v), 'PX', Math.ceil(ttlMs));
      else await client.set(k, JSON.stringify(v));
    },
    async take(k) { return parse(await client.getdel(k)); },
    async hset(h, f, v, ttlMs) {
      const m = client.multi().hset(h, f, JSON.stringify(v));
      if (ttlMs) m.pexpire(h, Math.ceil(ttlMs));
      await m.exec();
    },
    async hdel(h, f) { await client.hdel(h, f); },
    async hgetall(h) {
      const raw = await client.hgetall(h);
      return Object.fromEntries(Object.entries(raw || {}).map(([f, v]) => [f, parse(v)]));
    },
    async publish(c, m) { await client.publish(c, JSON.stringify(m)); },
    async subscribe(c, fn) {
      if (!fns.has(c)) { fns.set(c, new Set()); await subscriber.subscribe(c); }
      fns.get(c).add(fn);
      return async () => {
        const set = fns.get(c);
        set?.delete(fn);
        if (set && !set.size) { fns.delete(c); await subscriber.unsubscribe(c).catch(() => {}); }
      };
    },
  };
}

// The chain stays one chain with several writers: append only if the new entry follows the last.
const APPEND = `
local last = redis.call('LINDEX', KEYS[1], -1)
local seq = 0
if last then seq = cjson.decode(last)['seq'] end
if seq + 1 ~= tonumber(ARGV[1]) then return 0 end
redis.call('RPUSH', KEYS[1], ARGV[2])
return 1`;

/** Permissions and the audit log in Redis (the async counterpart of MemoryStore and SqliteStore). */
export class RedisStore {
  constructor({ client, prefix = 'swarm:' }) {
    if (!client) throw new TypeError('RedisStore: client is required');
    this.r = client;
    this.p = prefix;
  }
  #t(t) { return t ?? '-'; }
  #perm(u, t) { return `${this.p}perm:${this.#t(t)}:${u}`; }
  #audit(t) { return `${this.p}audit:${this.#t(t)}`; }

  async getValue(userId, tenantId, key) {
    const v = await this.r.hget(this.#perm(userId, tenantId), key);
    return v ? JSON.parse(v).value : null;
  }
  async setValue(userId, tenantId, key, value) {
    await this.r.hset(this.#perm(userId, tenantId), key, JSON.stringify({ value, updatedAt: Date.now() }));
  }
  async listValues(userId, tenantId) {
    const all = await this.r.hgetall(this.#perm(userId, tenantId));
    return Object.entries(all || {}).map(([key, v]) => ({ key, ...JSON.parse(v) }));
  }

  async auditLast(tenantId) {
    const v = await this.r.lindex(this.#audit(tenantId), -1);
    return v ? JSON.parse(v) : null;
  }
  /** False when another writer took this seq first (the Audit retries on the new last entry). */
  async auditAppend(e) {
    return (await this.r.eval(APPEND, 1, this.#audit(e.tenantId), String(e.seq), JSON.stringify(e))) === 1;
  }
  async auditList(tenantId, { limit = 100, beforeSeq } = {}) {
    const n = Math.min(limit, 1000);
    const key = this.#audit(tenantId);
    // seq N is at index N - 1
    let rows;
    if (beforeSeq) {
      const end = beforeSeq - 2;
      if (end < 0) return [];
      rows = await this.r.lrange(key, Math.max(0, end - n + 1), end);
    } else {
      rows = await this.r.lrange(key, -n, -1);
    }
    return rows.map((x) => JSON.parse(x)).reverse();
  }
  async *auditAll(tenantId) {
    const key = this.#audit(tenantId);
    for (let i = 0; ; i += 500) {
      const rows = await this.r.lrange(key, i, i + 499);
      for (const x of rows) yield JSON.parse(x);
      if (rows.length < 500) return;
    }
  }
}

/**
 * Opens the two connections (commands and subscriptions) with ioredis and returns the adapter and
 * the store. `prefix` namespaces every key, so several apps can share one database.
 */
export async function connectRedis(url, { prefix = 'swarm:', options = {} } = {}) {
  if (!url) throw new TypeError('connectRedis: a redis:// or rediss:// URL is required');
  let Redis;
  try { ({ default: Redis } = await import('ioredis')); } catch {
    throw new Error('connectRedis needs the "ioredis" package: npm install ioredis');
  }
  const opts = { maxRetriesPerRequest: 3, enableAutoPipelining: true, ...options };
  const client = new Redis(url, opts);
  const subscriber = new Redis(url, { ...opts, enableAutoPipelining: false });
  return {
    client,
    subscriber,
    prefix,
    shared: redisShared({ client, subscriber }),
    store: new RedisStore({ client, prefix }),
    async close() { await Promise.allSettled([client.quit(), subscriber.quit()]); },
  };
}
