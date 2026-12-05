import test from 'node:test';
import assert from 'node:assert/strict';
import { runConformance, reportMarkdown, checklist, sampleArgs } from '@hiveflow/swarm-conformance';
import { voicePlugin } from '@hiveflow/swarm-voice';
import { Brain, brainPlugin } from '@hiveflow/swarm-brain';
import { startFixture } from './helpers/fixture.js';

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
