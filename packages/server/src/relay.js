// The user's open screens (SSE connections) and the UI relay: a UI verb is sent to ONE screen
// (the one the user touched last, or the device asked for) and the call waits for that screen's ack.
import { SwarmError, randomId } from '@hiveflow/swarm-core';

export class Screens {
  constructor() { this.byUser = new Map(); }
  key(ctx) { return `${ctx.tenantId ?? '-'}:${ctx.userId}`; }
  add(ctx, { send, device = 'web', label = '' }) {
    const k = this.key(ctx);
    const screen = { id: randomId('scr_'), send, device, label, activeAt: Date.now(), openedAt: Date.now() };
    if (!this.byUser.has(k)) this.byUser.set(k, new Map());
    this.byUser.get(k).set(screen.id, screen);
    return screen;
  }
  remove(ctx, id) {
    const m = this.byUser.get(this.key(ctx));
    m?.delete(id);
    if (m && !m.size) this.byUser.delete(this.key(ctx));
  }
  list(ctx) { return [...(this.byUser.get(this.key(ctx))?.values() || [])]; }
  touch(ctx, id) { const s = this.byUser.get(this.key(ctx))?.get(id); if (s) s.activeAt = Date.now(); return !!s; }
  count(ctx) { return this.byUser.get(this.key(ctx))?.size || 0; }
  /** Every screen gets it (approval cards, notifications). Returns how many. */
  broadcast(ctx, event) {
    let n = 0;
    for (const s of this.list(ctx)) { try { s.send(event); n += 1; } catch { /* closed */ } }
    return n;
  }
  /** The screen to act on: the device asked for, else the most recently active. */
  pick(ctx, device) {
    const all = this.list(ctx);
    const pool = device ? all.filter((s) => s.device === device) : all;
    return pool.sort((a, b) => b.activeAt - a.activeAt)[0] || null;
  }
}

const TIMEOUTS = { click: 130_000, set: 130_000, open: 15_000, state: 10_000, scroll: 8_000, highlight: 8_000, notify: 8_000 };

export class UiRelay {
  constructor(screens, { timeouts = {} } = {}) {
    this.screens = screens;
    this.waiting = new Map();
    this.timeouts = { ...TIMEOUTS, ...timeouts };
  }
  /** Sends a verb to one screen and resolves with its answer. Throws 409 no_screen when nothing is open. */
  request(ctx, op, args = {}, { device, timeoutMs } = {}) {
    const screen = this.screens.pick(ctx, device);
    if (!screen) {
      return Promise.reject(new SwarmError(409, 'no_screen', device
        ? `the app is not open on a ${device} screen: there is no screen to move`
        : 'the app is not open on any screen of this user: there is nothing to move. Ask them to open it.'));
    }
    const id = randomId('ui_');
    const ms = timeoutMs || this.timeouts[op] || 30_000;
    const deadline = Date.now() + ms;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new SwarmError(504, 'screen_timeout', 'the screen did not answer in time')); }, ms);
      timer.unref?.();
      this.waiting.set(id, {
        key: this.screens.key(ctx), screenId: screen.id,
        done: (r) => {
          clearTimeout(timer);
          this.waiting.delete(id);
          if (r && r.error) reject(new SwarmError(r.status || 400, r.code || 'ui_error', String(r.error)));
          else resolve({ ...(r || { ok: true }), screen: { id: screen.id, device: screen.device } });
        },
      });
      try { screen.send({ type: 'ui', id, op, args, actor: ctx.actor, agentId: ctx.agentId ?? null, deadline }); }
      catch { clearTimeout(timer); this.waiting.delete(id); reject(new SwarmError(409, 'no_screen', 'the screen closed')); }
    });
  }
  /** The screen's ack. Only the same user and tenant can answer. */
  answer(ctx, id, result) {
    const w = this.waiting.get(id);
    if (!w || w.key !== this.screens.key(ctx)) return false;
    w.done(result);
    return true;
  }
}
