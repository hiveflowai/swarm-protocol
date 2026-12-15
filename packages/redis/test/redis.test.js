// Needs a Redis: REDIS_URL=redis://127.0.0.1:6379 (skipped without it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomId } from '@swarmprotocol/core';
import { Audit, Permissions } from '@swarmprotocol/permissions';
import { connectRedis } from '@swarmprotocol/redis';

const url = process.env.REDIS_URL;
const opts = { skip: !url && 'REDIS_URL not set' };
const user = { userId: 'u1', tenantId: 't1', actor: 'user', via: 'session' };
const agent = { userId: 'u1', tenantId: 't1', actor: 'agent', via: 'token', tokenId: 'k' };

let r1, r2;
test.before(async () => {
  if (!url) return;
  const prefix = `swarmtest:${randomId()}:`;
  [r1, r2] = await Promise.all([connectRedis(url, { prefix }), connectRedis(url, { prefix })]);
});
test.after(async () => { await r1?.close(); await r2?.close(); });

test('permission values are shared and listed', opts, async () => {
  const p1 = new Permissions({ store: r1.store }).register('send', { level: 'sensitive' });
  const p2 = new Permissions({ store: r2.store }).register('send', { level: 'sensitive' });
  assert.equal(await p2.get(agent, 'send'), 'ask');
  await p1.set(user, 'send', 'allow');
  assert.equal(await p2.get(agent, 'send'), 'allow');
  const l = await p2.list(user);
  assert.equal(l.find((x) => x.key === 'send').saved, true);
});

test('two instances appending at once keep one hash chain', opts, async () => {
  const a1 = new Audit({ store: r1.store });
  const a2 = new Audit({ store: r2.store });
  await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a1 : a2).log(agent, { kind: 'tool', action: `c${i}` })));
  assert.deepEqual(await a1.verify('t1'), { ok: true, count: 40 });
  const page = await a2.list('t1', { limit: 10 });
  assert.deepEqual(page.map((e) => e.seq), [40, 39, 38, 37, 36, 35, 34, 33, 32, 31]);
  const older = await a2.list('t1', { limit: 5, beforeSeq: 31 });
  assert.deepEqual(older.map((e) => e.seq), [30, 29, 28, 27, 26]);
  assert.deepEqual(await a2.list('t1', { limit: 5, beforeSeq: 1 }), []);
});

test('an edited entry breaks verify', opts, async () => {
  const a = new Audit({ store: r1.store });
  await a.log({ ...agent, tenantId: 't9' }, { kind: 'tool', action: 'x', detail: { n: 1 } });
  await a.log({ ...agent, tenantId: 't9' }, { kind: 'tool', action: 'y', detail: { n: 2 } });
  const key = `${r1.prefix}audit:t9`;
  const e = JSON.parse(await r1.client.lindex(key, 0));
  e.detail.n = 999;
  await r1.client.lset(key, 0, JSON.stringify(e));
  const v = await a.verify('t9');
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 1);
});

test('take is atomic: only one of many callers gets the value', opts, async () => {
  const k = `${r1.prefix}once`;
  await r1.shared.set(k, { v: 1 }, 5000);
  const got = await Promise.all([r1, r2, r1, r2].map((r) => r.shared.take(k)));
  assert.equal(got.filter(Boolean).length, 1);
});

test('publish reaches a subscriber on another connection; unsubscribe stops it', opts, async () => {
  const ch = `${r1.prefix}ch`;
  const seen = [];
  const off = await r2.shared.subscribe(ch, (m) => seen.push(m));
  await r1.shared.publish(ch, { hello: 1 });
  for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, [{ hello: 1 }]);
  await off();
  await r1.shared.publish(ch, { hello: 2 });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(seen.length, 1);
});
