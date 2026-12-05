// The "manita": what an AI (voice or agent) may do on a person's behalf, the card that asks
// "Permitir una vez / Permitir siempre / Denegar", who may answer it, and the audit log.
import {
  LEVELS, VALUES, DECISIONS, VIAS, VOICE_BLACKLIST, LEVEL_DEFAULTS,
  SwarmError, canonicalJson, sha256Hex, randomId,
} from '@hiveflow/swarm-core';

export { MemoryStore } from './memory.js';

const DEFAULT_WAIT_MS = 120_000;
const APPROVER_WINDOW_MS = 30_000;

/**
 * @typedef {object} Ctx who is calling
 * @property {string} userId
 * @property {string|null} [tenantId]
 * @property {'user'|'voice'|'agent'} actor
 * @property {'session'|'token'|'oauth'} [via] how they authenticated (a browser session is the person at the screen)
 * @property {string} [tokenId] the token or grant used, if any
 * @property {boolean} [approver] the token was granted "may approve permissions" by the user
 * @property {string} [agentId]
 */

export class Permissions {
  /**
   * @param {object} o
   * @param {object} o.store MemoryStore or SqliteStore
   * @param {Audit} [o.audit]
   * @param {(ctx: Ctx, event: object) => number} [o.notify] shows the card on the user's screens; returns how many got it
   * @param {number} [o.waitMs] how long a request waits for an answer (default 120 s)
   * @param {string[]} [o.voiceBlacklist] tag categories the voice may never run
   */
  constructor({ store, audit, notify, waitMs = DEFAULT_WAIT_MS, voiceBlacklist = VOICE_BLACKLIST } = {}) {
    if (!store) throw new TypeError('Permissions: store is required');
    this.store = store;
    this.audit = audit || null;
    this.notify = notify || (() => 0);
    this.waitMs = waitMs;
    this.voiceBlacklist = new Set(voiceBlacklist);
    this.registry = new Map(); // key -> { level, label, tags }
    this.pending = new Map(); // id -> request
    this.approverSeen = new Map(); // tenant:user -> ms
  }

  /** Declares an action. Tools register themselves; UI controls register as `ui:<id>`. */
  register(key, { level = 'write', label, tags = [] } = {}) {
    if (!LEVELS.includes(level)) throw new TypeError(`register(${key}): bad level ${level}`);
    this.registry.set(key, { key, level, label: label || key, tags: [...tags] });
    return this;
  }
  registerTool(tool) { return this.register(tool.permission, { level: tool.level, label: tool.label, tags: tool.tags }); }

  meta(key) {
    const m = this.registry.get(key);
    if (m) return m;
    if (key.startsWith('ui:')) return { key, level: 'sensitive', label: `Pantalla: ${key.slice(3)}`, tags: ['ui'] };
    return { key, level: 'free', label: key, tags: [] };
  }

  /** The stored value, falling back to the level default. Critical never resolves to allow. */
  get(ctx, key) {
    const m = this.meta(key);
    if (m.level === 'free') return 'allow';
    const v = this.store.getValue(ctx.userId, ctx.tenantId ?? null, key) || LEVEL_DEFAULTS[m.level];
    return m.level === 'critical' && v === 'allow' ? 'ask' : v;
  }

  /** Only the person changes their own settings; "allow" for critical actions does not exist. */
  set(ctx, key, value) {
    if (!VALUES.includes(value)) throw new SwarmError(400, 'invalid_value', `value must be one of ${VALUES.join(', ')}`);
    const m = this.meta(key);
    if (m.level === 'free') throw new SwarmError(400, 'not_needed', 'that action needs no permission');
    if (m.level === 'critical' && value === 'allow') throw new SwarmError(400, 'critical_always_asks', 'a critical action always asks');
    if (ctx.actor !== 'user') {
      // an AI may tighten (ask/deny) through an approver token, never loosen
      if (value === 'allow' || !ctx.approver) throw new SwarmError(403, 'only_user', 'only the user changes permissions');
    }
    this.store.setValue(ctx.userId, ctx.tenantId ?? null, key, value);
    return { key, value };
  }

  list(ctx) {
    const saved = new Map(this.store.listValues(ctx.userId, ctx.tenantId ?? null).map((r) => [r.key, r]));
    const keys = new Set([...this.registry.keys(), ...saved.keys()]);
    return [...keys].map((key) => this.meta(key)).filter((m) => m.level !== 'free').map((m) => ({
      key: m.key, label: m.label, level: m.level, tags: m.tags,
      value: this.get(ctx, m.key), saved: saved.has(m.key), updatedAt: saved.get(m.key)?.updatedAt ?? null,
      canAllowAlways: m.level !== 'critical',
      voiceAllowed: !m.tags.some((t) => this.voiceBlacklist.has(t)),
    }));
  }

  /** True when the action is never allowed by voice. */
  blockedForVoice(key, extraTags = []) {
    const m = this.meta(key);
    return [...m.tags, ...extraTags].some((t) => this.voiceBlacklist.has(t));
  }

  /** An approver client (Panal, the Hiveflow hub) is polling this user's approvals. */
  approverPolled(ctx) { this.approverSeen.set(`${ctx.tenantId ?? '-'}:${ctx.userId}`, Date.now()); }
  approverWatching(ctx) { return Date.now() - (this.approverSeen.get(`${ctx.tenantId ?? '-'}:${ctx.userId}`) || 0) < APPROVER_WINDOW_MS; }

  /**
   * Resolves when the caller may go on ('allow' | 'once' | 'always'); throws a 403 SwarmError otherwise.
   * A person acting on their own screen (actor user, via session) is never asked.
   */
  async require(ctx, key, { summary = '', tags = [] } = {}) {
    const m = this.meta(key);
    const allTags = [...new Set([...m.tags, ...tags])];
    if (ctx.actor === 'voice' && allTags.some((t) => this.voiceBlacklist.has(t))) {
      await this.#log(ctx, key, { summary, decision: 'never by voice' }, 'denied');
      throw new SwarmError(403, 'not_by_voice', `"${m.label}" is never done by voice (${allTags.filter((t) => this.voiceBlacklist.has(t)).join(', ')}). Do it on the screen.`);
    }
    if (ctx.actor === 'user' && ctx.via === 'session') return 'allow';
    const value = this.get(ctx, key);
    if (value === 'allow') return 'allow';
    if (value === 'deny') {
      await this.#log(ctx, key, { summary, decision: 'denied by setting' }, 'denied');
      throw new SwarmError(403, 'permission_denied', `Permission denied: ${m.label}. The user can change it in their permission settings.`);
    }
    const id = randomId('ap_');
    const expiresAt = Date.now() + this.waitMs;
    const event = {
      type: 'approval', id, key, label: m.label, level: m.level, summary: String(summary).slice(0, 400),
      actor: ctx.actor, agentId: ctx.agentId ?? null, canAllowAlways: m.level !== 'critical',
      voiceCanApprove: m.level !== 'critical', expiresAt,
    };
    // register first: a fast screen may answer before notify() returns
    let timer;
    const answered = new Promise((resolve) => {
      timer = setTimeout(() => { this.pending.delete(id); resolve('timeout'); }, this.waitMs);
      timer.unref?.();
      this.pending.set(id, { id, ctx, key, event, resolve: (d) => { clearTimeout(timer); resolve(d); } });
    });
    const screens = this.notify(ctx, event) || 0;
    if (!screens && !this.approverWatching(ctx)) {
      clearTimeout(timer);
      this.pending.delete(id);
      await this.#log(ctx, key, { summary, decision: 'no screen to ask' }, 'denied');
      throw new SwarmError(403, 'no_screen_to_approve', `Your permission is needed for: ${m.label}. Open the app to approve it.`);
    }
    await this.#log(ctx, key, { summary, decision: 'asked' }, 'pending');
    const decision = await answered;
    this.notify(ctx, { type: 'approval-done', id, decision });
    if (decision === 'always') this.store.setValue(ctx.userId, ctx.tenantId ?? null, key, 'allow');
    if (decision === 'once' || decision === 'always') return decision;
    throw new SwarmError(403, decision === 'timeout' ? 'approval_timeout' : 'permission_denied',
      decision === 'timeout' ? `Nobody approved in time: ${m.label}.` : `The user did not allow: ${m.label}.`);
  }

  /**
   * The person answers. Rules:
   * - an agent never decides; a token decides only if the user marked it "may approve";
   * - the token that asked cannot approve its own request;
   * - a critical action is approved only with a click on the app's own screen (session), never by voice,
   *   never "always"; denying is always possible.
   */
  async decide(ctx, id, decision, { via = 'click' } = {}) {
    const p = this.pending.get(id);
    if (!p || p.ctx.userId !== ctx.userId || (p.ctx.tenantId ?? null) !== (ctx.tenantId ?? null)) {
      throw new SwarmError(404, 'not_pending', 'that request is no longer pending (maybe another screen answered)');
    }
    if (!DECISIONS.includes(decision)) throw new SwarmError(400, 'invalid_decision', `decision must be one of ${DECISIONS.join(', ')}`);
    if (!VIAS.includes(via)) throw new SwarmError(400, 'invalid_via', `via must be one of ${VIAS.join(', ')}`);
    const m = this.meta(p.key);
    const critical = m.level === 'critical';
    if (decision !== 'deny') {
      if (ctx.actor === 'agent') throw new SwarmError(403, 'agent_cannot_approve', 'an agent never approves permissions');
      if (ctx.via !== 'session') {
        if (!ctx.approver) throw new SwarmError(403, 'not_approver', 'this connection may not approve permissions');
        if (critical) throw new SwarmError(403, 'critical_needs_click', 'a critical action is approved only with a click on the app screen');
        if (p.ctx.tokenId && p.ctx.tokenId === ctx.tokenId) throw new SwarmError(403, 'self_approval', 'a request cannot be approved with the same token that made it');
      }
      if (critical && via === 'voice') throw new SwarmError(403, 'critical_not_by_voice', 'a critical action cannot be approved by voice; only denied');
      if (critical && decision === 'always') throw new SwarmError(400, 'critical_no_always', 'a critical action has no "always"');
      if (via === 'voice' && ctx.actor !== 'user' && ctx.actor !== 'voice') throw new SwarmError(403, 'agent_cannot_approve', 'only the person approves');
    }
    this.pending.delete(id);
    await this.#log({ ...ctx, actor: 'user' }, p.key, { decision, via, requestedBy: p.ctx.actor }, decision === 'deny' ? 'denied' : 'ok');
    p.resolve(decision);
    return { ok: true, id, decision };
  }

  pendingFor(ctx) {
    return [...this.pending.values()]
      .filter((p) => p.ctx.userId === ctx.userId && (p.ctx.tenantId ?? null) === (ctx.tenantId ?? null))
      .map((p) => p.event);
  }

  async #log(ctx, key, detail, result) {
    if (!this.audit) return;
    try { await this.audit.log(ctx, { kind: 'permission', action: key, detail, result }); } catch { /* the log never blocks a decision */ }
  }
}

// ---------------------------------------------------------------- audit

const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|private[-_]?key|card|cvv|iban|clabe/i;
export function redact(v, depth = 0) {
  if (depth > 6 || v === null || typeof v !== 'object') return typeof v === 'string' ? v.slice(0, 2000) : v;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redact(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? '•••' : redact(x, depth + 1)]));
}

/**
 * Append-only log, one hash chain per tenant: hash = sha256(prev + canonical(entry without hash)).
 * Changing or deleting any entry breaks verify().
 */
export class Audit {
  constructor({ store, onEntry } = {}) {
    if (!store) throw new TypeError('Audit: store is required');
    this.store = store;
    this.onEntry = onEntry || null;
    this.queues = new Map(); // tenant -> Promise (serializes appends)
  }
  log(ctx, { kind, action, detail = {}, result = 'ok' }) {
    const tenantId = ctx.tenantId ?? null;
    const q = this.queues.get(tenantId) || Promise.resolve();
    const next = q.then(async () => {
      const last = this.store.auditLast(tenantId);
      const base = {
        seq: (last?.seq || 0) + 1, at: Date.now(), tenantId, userId: ctx.userId ?? null,
        actor: ctx.actor || 'agent', agentId: ctx.agentId ?? null, via: ctx.via ?? null,
        kind, action: String(action).slice(0, 200), detail: redact(detail), result, prev: last?.hash || '0'.repeat(64),
      };
      const hash = await sha256Hex(base.prev + canonicalJson({ ...base, prev: undefined }));
      const entry = { ...base, hash };
      this.store.auditAppend(entry);
      try { this.onEntry?.(entry); } catch { /* listeners never break the log */ }
      return entry;
    });
    this.queues.set(tenantId, next.catch(() => {}));
    return next;
  }
  list(tenantId, opts) { return this.store.auditList(tenantId ?? null, opts); }
  async verify(tenantId) {
    let prev = '0'.repeat(64);
    let count = 0;
    for (const e of this.store.auditAll(tenantId ?? null)) {
      count += 1;
      if (e.prev !== prev) return { ok: false, count, brokenAt: e.seq, reason: 'prev hash does not match' };
      const { hash, ...rest } = e;
      const expect = await sha256Hex(e.prev + canonicalJson({ ...rest, prev: undefined }));
      if (expect !== hash) return { ok: false, count, brokenAt: e.seq, reason: 'entry was modified' };
      prev = hash;
    }
    return { ok: true, count };
  }
}
