import test from 'node:test';
import assert from 'node:assert/strict';
import { Permissions, Audit, MemoryStore, redact } from '@swarmprotocol/permissions';
import { SqliteStore } from '@swarmprotocol/permissions/sqlite';

const user = { userId: 'u1', tenantId: 't1', actor: 'user', via: 'session' };
const agent = { userId: 'u1', tenantId: 't1', actor: 'agent', via: 'token', tokenId: 'tokA' };
const voice = { userId: 'u1', tenantId: 't1', actor: 'voice', via: 'session' };
const hub = { userId: 'u1', tenantId: 't1', actor: 'user', via: 'token', tokenId: 'tokHub', approver: true };

function setup(store = new MemoryStore(), { screens = 1, waitMs = 2000 } = {}) {
  const audit = new Audit({ store });
  const events = [];
  const perms = new Permissions({ store, audit, waitMs, notify: (ctx, ev) => { events.push(ev); return screens; } });
  perms.register('sim_order', { level: 'sensitive', label: 'Send orders' });
  perms.register('broker_order', { level: 'critical', label: 'Real-money order', tags: ['money'] });
  perms.register('note_write', { level: 'write', label: 'Write notes' });
  perms.register('note_delete', { level: 'sensitive', label: 'Delete notes', tags: ['delete'] });
  perms.register('api_key_set', { level: 'sensitive', label: 'Set API key', tags: ['credentials'] });
  return { perms, audit, events, store };
}
const nextApproval = (events) => new Promise((ok) => { const t = setInterval(() => { const e = events.find((x) => x.type === 'approval' && !x.seen); if (e) { e.seen = true; clearInterval(t); ok(e); } }, 5); });

for (const [name, mk] of [['memory', () => new MemoryStore()], ['sqlite', () => new SqliteStore(':memory:')]]) {
  test(`[${name}] defaults: free allow, write allow, sensitive ask, critical ask`, async () => {
    const { perms } = setup(mk());
    assert.equal(await perms.get(agent, 'whatever'), 'allow');
    assert.equal(await perms.get(agent, 'note_write'), 'allow');
    assert.equal(await perms.get(agent, 'sim_order'), 'ask');
    assert.equal(await perms.get(agent, 'broker_order'), 'ask');
  });

  test(`[${name}] once / always / deny from the card`, async () => {
    const { perms, events } = setup(mk());
    let p = perms.require(agent, 'sim_order', { summary: 'buy 1 AAPL' });
    let ev = await nextApproval(events);
    assert.equal(ev.summary, 'buy 1 AAPL');
    assert.equal(ev.canAllowAlways, true);
    await perms.decide(user, ev.id, 'once');
    assert.equal(await p, 'once');
    assert.equal(await perms.get(agent, 'sim_order'), 'ask');
    p = perms.require(agent, 'sim_order');
    ev = await nextApproval(events);
    await perms.decide(user, ev.id, 'always');
    assert.equal(await p, 'always');
    assert.equal(await perms.get(agent, 'sim_order'), 'allow');
    assert.equal(await perms.require(agent, 'sim_order'), 'allow');
    await perms.set(user, 'sim_order', 'ask');
    p = perms.require(agent, 'sim_order');
    ev = await nextApproval(events);
    await perms.decide(user, ev.id, 'deny');
    await assert.rejects(p, { code: 'permission_denied', status: 403 });
  });

  test(`[${name}] critical: no always, never by voice approval, only a click on the screen`, async () => {
    const { perms, events } = setup(mk());
    await assert.rejects(perms.set(user, 'broker_order', 'allow'), { code: 'critical_always_asks' });
    const p = perms.require(agent, 'broker_order', { summary: 'buy 10 TSLA real' });
    const ev = await nextApproval(events);
    assert.equal(ev.canAllowAlways, false);
    await assert.rejects(perms.decide(user, ev.id, 'always'), { code: 'critical_no_always' });
    await assert.rejects(perms.decide(user, ev.id, 'once', { via: 'voice' }), { code: 'critical_not_by_voice' });
    await assert.rejects(perms.decide(hub, ev.id, 'once', { via: 'click' }), { code: 'critical_needs_click' });
    await perms.decide(user, ev.id, 'once', { via: 'click' });
    assert.equal(await p, 'once');
  });

  test(`[${name}] an agent never approves; a token never approves its own request; a non-approver token cannot approve`, async () => {
    const { perms, events } = setup(mk());
    const p = perms.require({ ...hub, actor: 'agent' }, 'sim_order');
    const ev = await nextApproval(events);
    await assert.rejects(perms.decide({ ...agent, approver: true }, ev.id, 'once'), { code: 'agent_cannot_approve' });
    await assert.rejects(perms.decide({ ...hub }, ev.id, 'once'), { code: 'self_approval' });
    await assert.rejects(perms.decide({ ...hub, tokenId: 'other', approver: false }, ev.id, 'once'), { code: 'not_approver' });
    await perms.decide({ ...hub, tokenId: 'other' }, ev.id, 'once', { via: 'voice' });
    assert.equal(await p, 'once');
  });

  test(`[${name}] voice blacklist: delete, credentials, billing are never run by voice`, async () => {
    const { perms } = setup(mk());
    await assert.rejects(perms.require(voice, 'note_delete'), { code: 'not_by_voice' });
    await assert.rejects(perms.require(voice, 'api_key_set'), { code: 'not_by_voice' });
    await assert.rejects(perms.require(voice, 'anything', { tags: ['billing'] }), { code: 'not_by_voice' });
    await perms.set(user, 'note_delete', 'allow');
    await assert.rejects(perms.require(voice, 'note_delete'), { code: 'not_by_voice' });
    assert.equal(await perms.require(agent, 'note_delete'), 'allow');
    assert.equal(await perms.require(voice, 'note_write'), 'allow');
  });

  test(`[${name}] nobody to ask → immediate 403; approver polling lets it wait; timeout`, async () => {
    const { perms } = setup(mk(), { screens: 0, waitMs: 80 });
    await assert.rejects(perms.require(agent, 'sim_order'), { code: 'no_screen_to_approve' });
    await perms.approverPolled(hub);
    await assert.rejects(perms.require(agent, 'sim_order'), { code: 'approval_timeout' });
  });

  test(`[${name}] only the user loosens settings; an approver token may tighten`, async () => {
    const { perms } = setup(mk());
    await assert.rejects(perms.set(agent, 'sim_order', 'allow'), { code: 'only_user' });
    await assert.rejects(perms.set({ ...hub, actor: 'voice' }, 'sim_order', 'allow'), { code: 'only_user' });
    assert.deepEqual(await perms.set({ ...hub, actor: 'voice' }, 'sim_order', 'deny'), { key: 'sim_order', value: 'deny' });
    const l = await perms.list(user);
    assert.equal(l.find((x) => x.key === 'sim_order').value, 'deny');
    assert.equal(l.find((x) => x.key === 'note_delete').voiceAllowed, false);
  });

  test(`[${name}] user at their own screen is never asked`, async () => {
    const { perms } = setup(mk());
    assert.equal(await perms.require(user, 'broker_order'), 'allow');
  });

  test(`[${name}] audit chain verifies and detects tampering`, async () => {
    const store = mk();
    const audit = new Audit({ store });
    for (let i = 0; i < 20; i++) await audit.log(agent, { kind: 'tool', action: `t${i}`, detail: { password: 'x', n: i } });
    await audit.log({ ...agent, tenantId: 't2' }, { kind: 'tool', action: 'other tenant' });
    assert.deepEqual(await audit.verify('t1'), { ok: true, count: 20 });
    assert.deepEqual(await audit.verify('t2'), { ok: true, count: 1 });
    const list = await audit.list('t1', { limit: 5 });
    assert.equal(list.length, 5);
    assert.equal(list[0].seq, 20);
    assert.equal(list[0].detail.password, '•••');
    if (store instanceof MemoryStore) store.audit.get('t1')[4].detail.n = 999;
    else store.db.prepare("UPDATE swarm_audit SET json = replace(json, '\"n\":4', '\"n\":999') WHERE tenant_id = 't1' AND seq = 5").run();
    const v = await audit.verify('t1');
    assert.equal(v.ok, false);
    assert.equal(v.brokenAt, 5);
  });

  test(`[${name}] concurrent appends keep one chain`, async () => {
    const store = mk();
    const audit = new Audit({ store });
    await Promise.all(Array.from({ length: 50 }, (_, i) => audit.log(agent, { kind: 'tool', action: `c${i}` })));
    assert.deepEqual(await audit.verify('t1'), { ok: true, count: 50 });
  });
}

test('redact hides secrets at any depth', () => {
  assert.deepEqual(redact({ a: { apiKey: 'k', b: [{ token: 't', ok: 1 }] } }), { a: { apiKey: '•••', b: [{ token: '•••', ok: 1 }] } });
});
