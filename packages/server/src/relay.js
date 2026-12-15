// The user's open screens (SSE connections) and the UI relay: a UI verb is sent to ONE screen
// (the one the user touched last, or the device asked for) and the call waits for that screen's ack.
//
// With a SharedRuntime (several instances), each instance keeps the streams it holds and publishes
// them in a shared registry; events for a user travel on a shared channel, and a screen's ack is
// mailed back to the instance whose call is waiting. Without one, everything stays in this process.
import { SwarmError, randomId } from '@swarmprotocol/core';

/** A screen not seen for this long is gone (its instance died without saying so). */
const SCREEN_STALE_MS = 75_000;
const SCREEN_TTL_MS = 120_000;

export class Screens {
  /** @param {object} [o] @param {import('@swarmprotocol/core').SharedRuntime} [o.shared] */
  constructor({ shared = null } = {}) {
    this.byUser = new Map(); // local streams: key -> Map<screenId, screen>
    this.shared = shared;
    this.unlisten = new Map(); // key -> Promise<() => void>
  }
  key(ctx) { return `${ctx.tenantId ?? '-'}:${ctx.userId}`; }
  #reg(k) { return this.shared.k('screens', k); }
  #chan(k) { return this.shared.k('user', k); }
  #public(s) { return { id: s.id, device: s.device, label: s.label, activeAt: s.activeAt, openedAt: s.openedAt }; }

  #deliverLocal(k, { to, event }) {
    const m = this.byUser.get(k);
    if (!m) return 0;
    let n = 0;
    for (const s of m.values()) {
      if (to && s.id !== to) continue;
      try { s.send(event); n += 1; } catch { /* closed */ }
    }
    return n;
  }

  /** A stream opened on this instance. Resolves once it can receive events from other instances. */
  async add(ctx, { send, device = 'web', label = '' }) {
    const k = this.key(ctx);
    const screen = { id: randomId('scr_'), send, device, label, activeAt: Date.now(), openedAt: Date.now() };
    if (!this.byUser.has(k)) this.byUser.set(k, new Map());
    this.byUser.get(k).set(screen.id, screen);
    if (this.shared) {
      if (!this.unlisten.has(k)) this.unlisten.set(k, this.shared.listen(this.#chan(k), (m) => this.#deliverLocal(k, m)));
      await this.unlisten.get(k);
      await this.#publish(k, screen);
    }
    return screen;
  }
  #publish(k, s) {
    return this.shared.s.hset(this.#reg(k), s.id, { ...this.#public(s), instance: this.shared.instanceId, seenAt: Date.now() }, SCREEN_TTL_MS);
  }
  /** Keeps a stream's shared entry alive (call it with the stream's heartbeat). */
  async refresh(ctx, id) {
    const s = this.byUser.get(this.key(ctx))?.get(id);
    if (s && this.shared) await this.#publish(this.key(ctx), s);
  }
  async remove(ctx, id) {
    const k = this.key(ctx);
    const m = this.byUser.get(k);
    m?.delete(id);
    if (m && !m.size) this.byUser.delete(k);
    if (!this.shared) return;
    await this.shared.s.hdel(this.#reg(k), id);
    if (!this.byUser.has(k) && this.unlisten.has(k)) {
      const off = this.unlisten.get(k);
      this.unlisten.delete(k);
      try { (await off)?.(); } catch { /* */ }
    }
  }
  /** Every open screen of this person, on any instance. */
  async list(ctx) {
    const k = this.key(ctx);
    if (!this.shared) return [...(this.byUser.get(k)?.values() || [])];
    const all = Object.values(await this.shared.s.hgetall(this.#reg(k)));
    const fresh = Date.now() - SCREEN_STALE_MS;
    const local = this.byUser.get(k);
    return all.filter((s) => s.seenAt > fresh || local?.has(s.id)).map((s) => {
      const mine = local?.get(s.id);
      return mine ? { ...this.#public(mine), activeAt: Math.max(mine.activeAt, s.activeAt) } : s;
    });
  }
  async touch(ctx, id) {
    const k = this.key(ctx);
    const mine = this.byUser.get(k)?.get(id);
    if (mine) mine.activeAt = Date.now();
    if (!this.shared) return !!mine;
    const cur = (await this.shared.s.hgetall(this.#reg(k)))[id];
    if (!cur) return false;
    await this.shared.s.hset(this.#reg(k), id, { ...cur, activeAt: Date.now() }, SCREEN_TTL_MS);
    return true;
  }
  async count(ctx) { return (await this.list(ctx)).length; }
  /** Every screen gets it (approval cards, notifications). Returns how many screens are open. */
  async broadcast(ctx, event) {
    const k = this.key(ctx);
    if (!this.shared) return this.#deliverLocal(k, { event });
    const n = (await this.list(ctx)).length;
    if (n) await this.shared.s.publish(this.#chan(k), { event });
    return n;
  }
  /** One screen gets it, wherever it is held. */
  async sendTo(ctx, screenId, event) {
    const k = this.key(ctx);
    if (this.byUser.get(k)?.has(screenId)) return this.#deliverLocal(k, { to: screenId, event }) > 0;
    if (!this.shared) return false;
    await this.shared.s.publish(this.#chan(k), { to: screenId, event });
    return true;
  }
  /** The screen to act on: the device asked for, else the most recently active. */
  async pick(ctx, device) {
    const all = await this.list(ctx);
    const pool = device ? all.filter((s) => s.device === device) : all;
    return pool.sort((a, b) => b.activeAt - a.activeAt)[0] || null;
  }
}

const TIMEOUTS = { click: 130_000, set: 130_000, open: 15_000, state: 10_000, scroll: 8_000, highlight: 8_000, notify: 8_000 };

export class UiRelay {
  constructor(screens, { timeouts = {}, shared = null } = {}) {
    this.screens = screens;
    this.shared = shared;
    this.waiting = new Map();
    this.timeouts = { ...TIMEOUTS, ...timeouts };
    if (shared) shared.onMail('ui-ack', (m) => this.waiting.get(m.id)?.done(m.result));
  }
  /** Sends a verb to one screen and resolves with its answer. Throws 409 no_screen when nothing is open. */
  async request(ctx, op, args = {}, { device, timeoutMs } = {}) {
    const screen = await this.screens.pick(ctx, device);
    if (!screen) {
      throw new SwarmError(409, 'no_screen', device
        ? `the app is not open on a ${device} screen: there is no screen to move`
        : 'the app is not open on any screen of this user: there is nothing to move. Ask them to open it.');
    }
    const id = randomId('ui_');
    const ms = timeoutMs || this.timeouts[op] || 30_000;
    const deadline = Date.now() + ms;
    const key = this.screens.key(ctx);
    if (this.shared) {
      await this.shared.mailboxReady;
      await this.shared.s.set(this.shared.k('ui', id), { instance: this.shared.instanceId, key }, ms + 5_000);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new SwarmError(504, 'screen_timeout', 'the screen did not answer in time'));
      }, ms);
      this.waiting.set(id, {
        key, screenId: screen.id,
        done: (r) => {
          clearTimeout(timer);
          this.waiting.delete(id);
          if (r && r.error) reject(new SwarmError(r.status || 400, r.code || 'ui_error', String(r.error)));
          else resolve({ ...(r || { ok: true }), screen: { id: screen.id, device: screen.device } });
        },
      });
      this.screens.sendTo(ctx, screen.id, { type: 'ui', id, op, args, actor: ctx.actor, agentId: ctx.agentId ?? null, deadline })
        .then((sent) => { if (!sent) throw new Error('closed'); })
        .catch(() => { clearTimeout(timer); this.waiting.delete(id); reject(new SwarmError(409, 'no_screen', 'the screen closed')); });
    });
  }
  /** The screen's ack. Only the same user and tenant can answer. */
  async answer(ctx, id, result) {
    const key = this.screens.key(ctx);
    const w = this.waiting.get(id);
    if (w) {
      if (w.key !== key) return false;
      if (this.shared) await this.shared.s.take(this.shared.k('ui', id));
      w.done(result);
      return true;
    }
    if (!this.shared) return false;
    const rec = await this.shared.s.get(this.shared.k('ui', id));
    if (!rec || rec.key !== key) return false;
    if (!(await this.shared.s.take(this.shared.k('ui', id)))) return false; // another instance answered first
    await this.shared.mail(rec.instance, { type: 'ui-ack', id, result });
    return true;
  }
}
