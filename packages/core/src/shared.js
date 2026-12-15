// Shared state for apps that run as several instances (serverless functions, replicas behind a
// load balancer). The open screen's stream, a tool call that moves it, the screen's answer and the
// person's permission decision can each land on a different instance; they meet here.
//
// An adapter is a small async interface (Redis implements it in @swarmprotocol/redis):
//
//   get(key) → value | null            set(key, value, ttlMs)          take(key) → value | null (get + delete, atomic)
//   hset(hash, field, value, ttlMs)    hdel(hash, field)               hgetall(hash) → { field: value }
//   publish(channel, message)          subscribe(channel, fn) → Promise<unsubscribe>
//
// Values are JSON-serializable. `MemorySpace` + `memoryShared()` give the same behaviour in one
// process, so tests can run two "instances" against one space.
import { randomId } from './index.js';

export const SHARED_METHODS = ['get', 'set', 'take', 'hset', 'hdel', 'hgetall', 'publish', 'subscribe'];

export function assertShared(s) {
  const missing = SHARED_METHODS.filter((m) => typeof s?.[m] !== 'function');
  if (missing.length) throw new TypeError(`shared adapter is missing: ${missing.join(', ')}`);
  return s;
}

/** One shared space in memory (what Redis is for real instances). */
export class MemorySpace {
  constructor() { this.kv = new Map(); this.channels = new Map(); }
  #alive(key) {
    const e = this.kv.get(key);
    if (!e) return null;
    if (e.exp && e.exp < Date.now()) { this.kv.delete(key); return null; }
    return e;
  }
  get(key) { return structuredClone(this.#alive(key)?.v ?? null); }
  set(key, v, ttlMs) { this.kv.set(key, { v: structuredClone(v), exp: ttlMs ? Date.now() + ttlMs : 0 }); }
  take(key) { const e = this.#alive(key); this.kv.delete(key); return e ? structuredClone(e.v) : null; }
  hset(hash, field, v, ttlMs) {
    const e = this.#alive(hash) || { v: {}, exp: 0 };
    e.v[field] = structuredClone(v);
    if (ttlMs) e.exp = Date.now() + ttlMs;
    this.kv.set(hash, e);
  }
  hdel(hash, field) { const e = this.#alive(hash); if (e) { delete e.v[field]; if (!Object.keys(e.v).length) this.kv.delete(hash); } }
  hgetall(hash) { return structuredClone(this.#alive(hash)?.v ?? {}); }
  publish(channel, msg) {
    const subs = this.channels.get(channel);
    // asynchronous, like a real bus: the publisher never runs a subscriber inline
    if (subs) for (const fn of [...subs]) queueMicrotask(() => { try { fn(structuredClone(msg)); } catch { /* */ } });
    return subs?.size || 0;
  }
  subscribe(channel, fn) {
    if (!this.channels.has(channel)) this.channels.set(channel, new Set());
    this.channels.get(channel).add(fn);
    return () => { const s = this.channels.get(channel); s?.delete(fn); if (s && !s.size) this.channels.delete(channel); };
  }
}

/** An adapter over a MemorySpace: what one instance sees. */
export function memoryShared(space = new MemorySpace()) {
  return {
    space,
    async get(k) { return space.get(k); },
    async set(k, v, ttl) { space.set(k, v, ttl); },
    async take(k) { return space.take(k); },
    async hset(h, f, v, ttl) { space.hset(h, f, v, ttl); },
    async hdel(h, f) { space.hdel(h, f); },
    async hgetall(h) { return space.hgetall(h); },
    async publish(c, m) { space.publish(c, m); },
    async subscribe(c, fn) { return space.subscribe(c, fn); },
  };
}

/**
 * This instance on the shared space: its id, a mailbox other instances can write to, and
 * channels it listens on with reference counts (subscribe once, release when the last user leaves).
 */
export class SharedRuntime {
  constructor(adapter, { prefix = 'swarm:' } = {}) {
    this.s = assertShared(adapter);
    this.prefix = prefix;
    this.instanceId = randomId('inst_');
    this.handlers = new Map(); // mailbox message type -> fn
    this.listens = new Map(); // channel -> { fns: Set, ready: Promise<unsubscribe> }
    this.mailboxReady = null;
  }
  k(...parts) { return this.prefix + parts.join(':'); }

  /** Messages addressed to this instance ({ type, ... }). */
  onMail(type, fn) {
    this.handlers.set(type, fn);
    if (!this.mailboxReady) {
      this.mailboxReady = this.s.subscribe(this.k('inst', this.instanceId), (m) => {
        try { this.handlers.get(m?.type)?.(m); } catch { /* */ }
      });
    }
    return this.mailboxReady;
  }
  mail(instanceId, msg) { return this.s.publish(this.k('inst', instanceId), msg); }

  /** Listen on a channel while at least one listener needs it. Resolves once subscribed. */
  async listen(channel, fn) {
    let l = this.listens.get(channel);
    if (!l) {
      l = { fns: new Set(), ready: null };
      this.listens.set(channel, l);
      l.ready = this.s.subscribe(channel, (m) => { for (const f of l.fns) { try { f(m); } catch { /* */ } } });
    }
    l.fns.add(fn);
    await l.ready;
    return async () => {
      l.fns.delete(fn);
      if (!l.fns.size && this.listens.get(channel) === l) {
        this.listens.delete(channel);
        try { (await l.ready)?.(); } catch { /* */ }
      }
    };
  }
}
