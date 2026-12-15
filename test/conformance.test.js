import test from 'node:test';
import assert from 'node:assert/strict';
import { runConformance, reportMarkdown, checklist, sampleArgs } from '@swarmprotocol/conformance';
import { voicePlugin } from '@swarmprotocol/voice';
import { Brain, brainPlugin } from '@swarmprotocol/brain';
import http from 'node:http';
import { MemorySpace, memoryShared } from '@swarmprotocol/core';
import { MemoryStore } from '@swarmprotocol/permissions';
import { startFixture } from './helpers/fixture.js';

/** Two instances of the fixture behind a round-robin proxy, like serverless spreading requests. */
async function twoInstances(appOptions) {
  // short waits: without shared state the misses are timeouts, and the test should not take minutes
  const fast = { sections: [{ id: 'home', label: 'Home' }, { id: 'notes', label: 'Notes' }], timeouts: Object.fromEntries(['state', 'open', 'set', 'click', 'scroll', 'highlight', 'notify'].map((v) => [v, 800])) };
  const mk = () => startFixture({ approvalWaitMs: 800, appOptions: { ui: fast, ...appOptions() } });
  const [a, b] = await Promise.all([mk(), mk()]);
  let n = 0;
  const proxy = http.createServer((req, res) => {
    const target = new URL([a, b][n++ % 2].base);
    const p = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => { if (!res.writableEnded) p.destroy(); });
    req.pipe(p);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${proxy.address().port}`,
    close: async () => { proxy.closeAllConnections?.(); await new Promise((r) => proxy.close(r)); await Promise.all([a.close(), b.close()]); },
  };
}

test('checklist is well formed', () => {
  const ids = checklist.items.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const i of checklist.items) assert.ok(['must', 'should', 'may'].includes(i.level) && i.title && i.how, i.id);
  assert.deepEqual(sampleArgs({ required: ['a', 'b', 'c'], properties: { a: { type: 'number', minimum: 3 }, b: { enum: ['x'] }, c: { type: 'string' } } }), { a: 3, b: 'x', c: 'swarm-conformance' });
});

test('the fixture app passes every automatic MUST check', async () => {
  const f = await startFixture({ oauth: true, plugins: [voicePlugin({ providers: {} }), brainPlugin(new Brain())] });
  try {
    const r = await runConformance({ base: f.base, agentToken: 't-agent', approverToken: 't-hub', session: { cookie: 'sid=s-alice' }, otherSession: { cookie: 'sid=s-bob' } });
    const failed = r.items.filter((i) => i.status === 'fail');
    assert.equal(r.summary.mustFail, 0, JSON.stringify(failed, null, 1));
    assert.deepEqual(failed.map((i) => i.id), ['M3'], 'only the app skill is missing in the bare fixture');
    assert.equal(r.verdict, 'conformant with warnings');
    assert.match(reportMarkdown(r), /\| ✅ \| S2 \|/);
  } finally { await f.close(); }
});

test('a broken app fails: no blacklist enforcement and no manifest', async () => {
  // an app that lets the voice delete: blacklist disabled on purpose
  const f = await startFixture({ appOptions: { permissions: undefined } });
  f.app.permissions.voiceBlacklist.clear();
  await fetch(`${f.base}/swarm/permissions/note_delete`, { method: 'PUT', headers: { cookie: 'sid=s-alice', 'x-swarm': '1', 'content-type': 'application/json' }, body: '{"value":"allow"}' });
  try {
    const r = await runConformance({ base: f.base, agentToken: 't-agent', session: { cookie: 'sid=s-alice' } });
    assert.equal(r.items.find((i) => i.id === 'S5').status, 'fail');
    assert.equal(r.verdict, 'not conformant');
  } finally { await f.close(); }
  const dead = await runConformance({ base: 'http://127.0.0.1:9', agentToken: 'x', session: {} });
  assert.equal(dead.items.find((i) => i.id === 'M1').status, 'fail');
});

test('U6: several instances without shared state fail; with shared state they pass', async () => {
  const opts = { agentToken: 't-agent', session: { cookie: 'sid=s-alice' }, repeat: 6 };
  const alone = await twoInstances(() => ({}));
  try {
    const r = await runConformance({ base: alone.base, ...opts });
    const u6 = r.items.find((i) => i.id === 'U6');
    assert.equal(u6.status, 'fail', u6.detail);
    assert.match(u6.detail, /shared state/);
  } finally { await alone.close(); }
  const space = new MemorySpace();
  const store = new MemoryStore();
  const shared = await twoInstances(() => ({ shared: memoryShared(space), store }));
  try {
    const r = await runConformance({ base: shared.base, ...opts });
    const u6 = r.items.find((i) => i.id === 'U6');
    assert.equal(u6.status, 'pass', u6.detail);
    assert.equal(r.summary.mustFail, 0, JSON.stringify(r.items.filter((i) => i.status === 'fail' && i.level === 'must')));
  } finally { await shared.close(); }
});
