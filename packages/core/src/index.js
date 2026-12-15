// Swarm Protocol core: the shared vocabulary every package speaks.
// Plain ESM, no dependencies, works in Node 22+ and in the browser.

export const PROTOCOL = 'swarm/0.1';
export const PROTOCOL_VERSION = '0.1.0';

/** Who is acting. Every tool call carries one. */
export const ACTORS = Object.freeze(['user', 'voice', 'agent']);
/** Names accepted on the wire. Apps with older clients can add their own with createSwarmApp({ compat: { actorAliases } }). */
export const ACTOR_ALIASES = Object.freeze({ user: 'user', human: 'user', voice: 'voice', agent: 'agent' });
/** Risk level of an action. */
export const LEVELS = Object.freeze(['free', 'write', 'sensitive', 'critical']);
/** Stored setting per user × org × action. */
export const VALUES = Object.freeze(['ask', 'allow', 'deny']);
/** What a person answers on the permission card. */
export const DECISIONS = Object.freeze(['once', 'always', 'deny']);
/** How the person answered. */
export const VIAS = Object.freeze(['click', 'voice']);
/** Categories that are never allowed by voice (a protocol rule). */
export const VOICE_BLACKLIST = Object.freeze(['delete', 'credentials', 'billing']);
/** The UI verbs every Swarm app understands. */
export const UI_VERBS = Object.freeze(['state', 'open', 'set', 'click', 'scroll', 'highlight', 'notify']);
/** Default for each level when the user has not chosen. */
export const LEVEL_DEFAULTS = Object.freeze({ free: 'allow', write: 'allow', sensitive: 'ask', critical: 'ask' });

export function normalizeActor(a, fallback = 'agent', extraAliases = null) {
  const k = String(a ?? '').trim().toLowerCase();
  const v = ACTOR_ALIASES[k] || extraAliases?.[k];
  return v || fallback;
}

// ---------------------------------------------------------------- errors

export class SwarmError extends Error {
  /**
   * @param {number} status HTTP-like status (400 bad input, 401, 403 denied, 404, 409 no screen, 429, 504 timeout)
   * @param {string} code stable machine code, e.g. 'permission_denied', 'no_screen'
   * @param {string} message human message, safe to show
   * @param {object} [data] extra fields for the caller
   */
  constructor(status, code, message, data) {
    super(message);
    this.name = 'SwarmError';
    this.status = status;
    this.code = code;
    this.expose = true;
    if (data) this.data = data;
  }
  toJSON() { return { error: this.message, code: this.code, ...(this.data ? { data: this.data } : {}) }; }
}
export const swarmError = (status, code, message, data) => new SwarmError(status, code, message, data);

// ---------------------------------------------------------------- JSON Schema (the subset tools need)

/**
 * Validates a value against a JSON Schema subset: type (incl. arrays of types), properties, required,
 * additionalProperties (bool or schema), items, enum, const, minLength, maxLength, pattern, minimum,
 * maximum, minItems, maxItems, anyOf, oneOf. Returns a list of errors (empty = valid).
 */
export function validate(schema, value, path = '$') {
  const errors = [];
  check(schema, value, path, errors);
  return errors;
}
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
function typeMatches(t, v) {
  const actual = typeOf(v);
  if (t === 'number') return actual === 'number' || actual === 'integer';
  return t === actual;
}
function check(s, v, p, errors) {
  if (!s || s === true) return;
  if (s === false) { errors.push(`${p}: not allowed`); return; }
  if (s.anyOf) {
    if (!s.anyOf.some((sub) => validate(sub, v, p).length === 0)) errors.push(`${p}: does not match any allowed shape`);
  }
  if (s.oneOf) {
    const n = s.oneOf.filter((sub) => validate(sub, v, p).length === 0).length;
    if (n !== 1) errors.push(`${p}: must match exactly one shape`);
  }
  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t) => typeMatches(t, v))) { errors.push(`${p}: expected ${types.join(' or ')}, got ${typeOf(v)}`); return; }
  }
  if (s.const !== undefined && JSON.stringify(v) !== JSON.stringify(s.const)) errors.push(`${p}: must be ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) errors.push(`${p}: must be one of ${s.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  if (typeof v === 'string') {
    if (s.minLength !== undefined && v.length < s.minLength) errors.push(`${p}: shorter than ${s.minLength}`);
    if (s.maxLength !== undefined && v.length > s.maxLength) errors.push(`${p}: longer than ${s.maxLength}`);
    if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) errors.push(`${p}: does not match ${s.pattern}`);
  }
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) errors.push(`${p}: below ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) errors.push(`${p}: above ${s.maximum}`);
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) errors.push(`${p}: fewer than ${s.minItems} items`);
    if (s.maxItems !== undefined && v.length > s.maxItems) errors.push(`${p}: more than ${s.maxItems} items`);
    if (s.items) v.forEach((item, i) => check(s.items, item, `${p}[${i}]`, errors));
  }
  if (typeOf(v) === 'object') {
    for (const r of s.required || []) if (!(r in v) || v[r] === undefined) errors.push(`${p}.${r}: required`);
    const props = s.properties || {};
    for (const [k, val] of Object.entries(v)) {
      if (props[k]) check(props[k], val, `${p}.${k}`, errors);
      else if (s.additionalProperties === false) errors.push(`${p}.${k}: unknown field`);
      else if (s.additionalProperties && typeof s.additionalProperties === 'object') check(s.additionalProperties, val, `${p}.${k}`, errors);
    }
  }
}
/** Throws a 400 SwarmError listing every problem. */
export function assertValid(schema, value, what = 'input') {
  const errors = validate(schema, value);
  if (errors.length) throw new SwarmError(400, 'invalid_input', `${what} is not valid: ${errors.slice(0, 8).join('; ')}`, { errors });
  return value;
}

// ---------------------------------------------------------------- tools

const NAME_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;

/**
 * A Swarm tool. One definition feeds MCP, REST (OpenAPI), the voice and agents.
 * @param {object} t
 * @param {string} t.name snake_case name, unique in the app
 * @param {string} t.description what it does and when to use it ("Use when the user says …")
 * @param {object} [t.input] JSON Schema of the arguments (type object)
 * @param {'free'|'write'|'sensitive'|'critical'} [t.level] risk; default 'free' if readOnly else 'write'
 * @param {string[]} [t.tags] categories, e.g. ['delete'], ['credentials'], ['billing'], ['ui'], ['money']
 * @param {string} [t.permission] permission key (defaults to the tool name)
 * @param {string} [t.label] human label for the permission card
 * @param {boolean} [t.readOnly] true if it changes nothing
 * @param {boolean} [t.instant] true if the voice can run it without delegating to an agent (fast, < 1 s)
 * @param {string[]} [t.phrases] example user phrases, for the voice and the app skill
 * @param {(ctx: object, args: object) => any} t.handler
 * @param {(args: object) => string} [t.summarize] one line for the permission card
 */
export function defineTool(t) {
  if (!t || typeof t !== 'object') throw new TypeError('defineTool: expected an object');
  if (!NAME_RE.test(String(t.name || ''))) throw new TypeError(`defineTool: invalid name "${t.name}"`);
  if (!t.description || String(t.description).length < 8) throw new TypeError(`defineTool(${t.name}): description is required (at least 8 characters)`);
  if (typeof t.handler !== 'function') throw new TypeError(`defineTool(${t.name}): handler must be a function`);
  const readOnly = t.readOnly ?? (t.level === 'free');
  const level = t.level || (readOnly ? 'free' : 'write');
  if (!LEVELS.includes(level)) throw new TypeError(`defineTool(${t.name}): level must be one of ${LEVELS.join(', ')}`);
  const input = t.input || { type: 'object', properties: {} };
  if (input.type !== 'object') throw new TypeError(`defineTool(${t.name}): input schema must be type object`);
  const tags = [...new Set(t.tags || [])];
  if (level !== 'free' && /^(delete|remove|destroy|purge)_|_(delete|remove|destroy|purge)$/.test(t.name) && !tags.includes('delete')) tags.push('delete');
  return Object.freeze({
    name: t.name,
    description: String(t.description),
    input,
    level,
    tags,
    permission: t.permission || t.name,
    label: t.label || t.name.replace(/_/g, ' '),
    readOnly: !!readOnly,
    instant: !!t.instant,
    phrases: t.phrases || [],
    handler: t.handler,
    summarize: t.summarize,
    annotations: {
      title: t.label || undefined,
      readOnlyHint: !!readOnly,
      destructiveHint: tags.includes('delete') || level === 'critical',
      idempotentHint: !!t.idempotent,
      openWorldHint: !!t.openWorld,
    },
  });
}

/** MCP tools/list shape. */
export function toMcpTool(t) {
  const ann = Object.fromEntries(Object.entries(t.annotations).filter(([, v]) => v !== undefined));
  return {
    name: t.name,
    description: t.description,
    inputSchema: t.input,
    annotations: ann,
    _meta: { 'swarm/level': t.level, 'swarm/tags': t.tags, 'swarm/instant': t.instant },
  };
}

/** Tool result → MCP content. */
export function toMcpResult(out) {
  if (out && typeof out === 'object' && Array.isArray(out.content)) return out;
  const text = typeof out === 'string' ? out : JSON.stringify(out ?? { ok: true }, null, 1);
  return { content: [{ type: 'text', text }], structuredContent: out && typeof out === 'object' && !Array.isArray(out) ? out : undefined, isError: false };
}

// ---------------------------------------------------------------- hashing (audit chain)

/** JSON with sorted keys, so the same object always hashes the same. */
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
}
export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function randomId(prefix = '', bytes = 9) {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return prefix + [...a].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, bytes * 2);
}

// ---------------------------------------------------------------- events

/**
 * In-process pub/sub keyed by user. A multi-replica deployment passes a `bridge` (e.g. Redis) with
 * publish(channel, msg) / subscribe(channel, fn) so events reach the replica that holds the screen.
 */
export class EventHub {
  constructor({ bridge } = {}) {
    this.subs = new Map(); // key -> Set<fn>
    this.bridge = bridge || null;
    if (this.bridge) this.bridge.subscribe('swarm-events', (m) => this.#deliver(m.key, m.event));
  }
  key(userId, tenantId) { return `${tenantId ?? '-'}:${userId}`; }
  subscribe(userId, tenantId, fn) {
    const k = this.key(userId, tenantId);
    if (!this.subs.has(k)) this.subs.set(k, new Set());
    this.subs.get(k).add(fn);
    return () => { const s = this.subs.get(k); s?.delete(fn); if (s && !s.size) this.subs.delete(k); };
  }
  /** How many local screens listen for this user (the bridge cannot know remote ones synchronously). */
  listeners(userId, tenantId) { return this.subs.get(this.key(userId, tenantId))?.size || 0; }
  emit(userId, tenantId, event) {
    const k = this.key(userId, tenantId);
    if (this.bridge) { this.bridge.publish('swarm-events', { key: k, event }); return this.listeners(userId, tenantId) || (this.bridge.remoteListeners?.(k) ?? 0); }
    return this.#deliver(k, event);
  }
  /** Everyone of an organization (e.g. "the watchlist changed"). Returns local deliveries. */
  emitTenant(tenantId, event) {
    let n = 0;
    const prefix = `${tenantId ?? '-'}:`;
    for (const k of [...this.subs.keys()]) if (k.startsWith(prefix)) n += this.emit(k.slice(prefix.length), tenantId, event) || 0;
    return n;
  }
  #deliver(k, event) {
    const s = this.subs.get(k);
    if (!s) return 0;
    for (const fn of s) { try { fn(event); } catch { /* one bad listener must not break the rest */ } }
    return s.size;
  }
}

/** Short human text for an approval card. */
export function describeCall(tool, args) {
  try { if (tool.summarize) return String(tool.summarize(args)).slice(0, 400); } catch { /* fall through */ }
  const parts = Object.entries(args || {}).filter(([, v]) => v !== undefined && typeof v !== 'object').slice(0, 6).map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`);
  return `${tool.label}${parts.length ? ` (${parts.join(', ')})` : ''}`.slice(0, 400);
}
export * from './shared.js';
