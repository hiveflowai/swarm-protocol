// Several instances of one app (serverless functions, replicas) sharing state through a shared
// adapter: the screen's stream is held by one instance, the agent's call lands on another, and the
// screen's answer or the person's decision on a third. Runs on memoryShared() always, and on a real
// Redis when REDIS_URL is set (e.g. docker run -p 6379:6379 redis:7-alpine; REDIS_URL=redis://127.0.0.1:6379).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemorySpace, memoryShared, randomId } from '@swarmprotocol/core';
import { MemoryStore } from '@swarmprotocol/permissions';
import { voicePlugin, VoiceMeter } from '@swarmprotocol/voice';
import { startFixture, fakeScreen, callTool, session } from './helpers/fixture.js';

const backends = [['memory', async () => {
  const space = new MemorySpace();
  const store = new MemoryStore(); // stands in for RedisStore: one store for every instance
  return { make: () => ({ shared: memoryShared(space), store }), close: async () => {} };
}]];
if (process.env.REDIS_URL) {
  backends.push(['redis', async () => {
    const { connectRedis } = await import('@swarmprotocol/redis');
    const prefix = `swarmtest:${randomId()}:`;
    const conns = [];
    return {
      make: async () => { const r = await connectRedis(process.env.REDIS_URL, { prefix }); conns.push(r); return { shared: r.shared, store: r.store, sharedPrefix: prefix }; },
      close: async () => { await Promise.all(conns.map((c) => c.close())); },
    };
  }]);
}

for (const [label, backend] of backends) {
let a, b, c, be;
const t = (name, fn) => test(`[${label}] ${name}`, fn);
test.before(async () => {
  be = await backend();
  // each instance has its own voice meter object, as each serverless copy would
  const mk = async () => startFixture({ appOptions: await be.make(), plugins: [voicePlugin({ providers: { browser: {} }, meter: new VoiceMeter({ creditsPerMinute: 1, budget: () => 15 }) })] });
  [a, b, c] = await Promise.all([mk(), mk(), mk()]);
});
test.after(async () => { await Promise.all([a, b, c].map((x) => x.close())); await be.close(); });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

t('a UI verb called on one instance reaches the screen held by another; the ack lands on a third', async () => {
  const s = fakeScreen(a.base, { answerBase: c.base, onUi: (ev) => ({ ok: true, section: ev.args.section }) });
  await s.ready;
  try {
    const r2 = await fetch(`${b.base}/api/tools/ui_open`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ section: 'notes' }) });
    assert.equal(r2.status, 200);
    const body = await r2.json();
    assert.equal(body.section, 'notes');
    assert.equal(body.screen.id, s.screenId);
  } finally { s.close(); }
});

t('a permission card raised on one instance is answered on another, and the call goes on', async () => {
  const s = fakeScreen(a.base, { answerBase: c.base, onApproval: () => 'once' });
  await s.ready;
  try {
    const r = await callTool(b.base, 't-agent', 'send_email', { to: 'x@example.com' });
    assert.equal(r.isError, false, r.content?.[0]?.text);
    assert.ok(s.events.some((e) => e.type === 'approval' && e.key === 'send_email'));
    for (let i = 0; i < 100 && !s.events.some((e) => e.type === 'approval-done'); i++) await wait(10);
    assert.ok(s.events.some((e) => e.type === 'approval-done' && e.decision === 'once'));
  } finally { s.close(); }
});

t('deny on another instance stops the call; the first answer wins', async () => {
  let card;
  const s = fakeScreen(a.base, { onApproval: (ev) => { card = ev; return null; } });
  await s.ready;
  try {
    const pending = callTool(b.base, 't-agent', 'send_email', { to: 'y@example.com' });
    for (let i = 0; i < 100 && !card; i++) await wait(10);
    assert.ok(card);
    const listed = await (await fetch(`${c.base}/swarm/approvals`, { headers: session() })).json();
    assert.ok(listed.some((e) => e.id === card.id), 'pending approvals are visible from any instance');
    const first = await fetch(`${c.base}/swarm/approvals/${card.id}`, { method: 'POST', headers: session(), body: JSON.stringify({ decision: 'deny' }) });
    assert.equal(first.status, 200);
    const second = await fetch(`${a.base}/swarm/approvals/${card.id}`, { method: 'POST', headers: session(), body: JSON.stringify({ decision: 'once' }) });
    assert.equal(second.status, 404);
    const r = await pending;
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /permission_denied/);
  } finally { s.close(); }
});

t('the rules hold across instances: an agent cannot approve, another user cannot answer a screen', async () => {
  let card;
  const s = fakeScreen(a.base, { onApproval: (ev) => { card = ev; return null; } });
  await s.ready;
  try {
    const pending = callTool(b.base, 't-agent', 'send_email', { to: 'z@example.com' });
    for (let i = 0; i < 100 && !card; i++) await wait(10);
    const byAgent = await callTool(c.base, 't-agent', 'approval_decide', { id: card.id, decision: 'once' });
    assert.equal(byAgent.isError, true);
    const bob = await fetch(`${c.base}/swarm/approvals/${card.id}`, { method: 'POST', headers: session('s-bob'), body: JSON.stringify({ decision: 'once' }) });
    assert.equal(bob.status, 404);
    await fetch(`${c.base}/swarm/approvals/${card.id}`, { method: 'POST', headers: session(), body: JSON.stringify({ decision: 'deny' }) });
    assert.equal((await pending).isError, true);
    // a UI ack from another user is refused on any instance
    const bobAck = await fetch(`${b.base}/swarm/ui/ui_nope`, { method: 'POST', headers: session('s-bob'), body: '{}' });
    assert.equal(bobAck.status, 404);
  } finally { s.close(); }
});

t('no screen anywhere → no_screen; a closed screen leaves the shared registry', async () => {
  const s = fakeScreen(a.base);
  await s.ready;
  const who = async (base) => (await (await fetch(`${base}/api/tools/whoami`, { method: 'POST', headers: session(), body: '{}' })).json()).screens.length;
  assert.equal(await who(b.base), 1);
  s.close();
  for (let i = 0; i < 100 && (await who(b.base)) > 0; i++) await wait(10);
  assert.equal(await who(b.base), 0);
  const r = await fetch(`${b.base}/api/tools/ui_open`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ section: 'home' }) });
  assert.equal(r.status, 409);
});

t('"always" saved on one instance is honored by the others; the audit chain stays whole', async () => {
  const s = fakeScreen(a.base, { onApproval: () => 'always' });
  await s.ready;
  try {
    assert.equal((await callTool(b.base, 't-agent', 'note_delete', { id: 'n1' })).isError, false);
    s.events.length = 0;
    assert.equal((await callTool(c.base, 't-agent', 'note_delete', { id: 'n1' })).isError, false);
    assert.ok(!s.events.some((e) => e.type === 'approval'), 'no second card');
    await fetch(`${a.base}/swarm/permissions/note_delete`, { method: 'PUT', headers: session(), body: JSON.stringify({ value: 'ask' }) });
  } finally { s.close(); }
  await Promise.all([a, b, c].flatMap((x) => [1, 2, 3].map((i) => callTool(x.base, 't-agent', 'note_write', { id: `n${i}`, text: 'x' }))));
  const v = await (await fetch(`${b.base}/swarm/audit/verify`, { headers: session() })).json();
  assert.equal(v.ok, true);
});

t('a voice session started on one instance is metered on another and ended on a third', async () => {
  const st = await fetch(`${a.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"browser"}' });
  assert.equal(st.status, 200);
  const { session: id } = await st.json();
  await wait(1100);
  const tick = await fetch(`${b.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: id, seconds: 1 }) });
  assert.equal(tick.status, 200, await tick.clone().text());
  const bob = await fetch(`${c.base}/swarm/voice/usage`, { method: 'POST', headers: session('s-bob'), body: JSON.stringify({ session: id, seconds: 1 }) });
  assert.equal(bob.status, 404);
  const done = await (await fetch(`${c.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: id, seconds: 1, end: true }) })).json();
  assert.equal(done.seconds, 1);
  const again = await fetch(`${a.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: id, seconds: 1 }) });
  assert.equal(again.status, 404, 'an ended session is gone everywhere');
  const cfg = await (await fetch(`${b.base}/swarm/voice/config`, { headers: session() })).json();
  assert.ok(cfg.remainingCredits < 15, 'usage counted once for every instance');
});
}
