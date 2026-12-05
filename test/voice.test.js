import test from 'node:test';
import assert from 'node:assert/strict';
import { voicePlugin, VoiceMeter, toolsFor, voicePrompt } from '@swarmprotocol/voice';
import { startFixture, session } from './helpers/fixture.js';

const seen = [];
const fakeFetch = async (url, init = {}) => {
  seen.push({ url, init });
  if (url.includes('elevenlabs')) return new Response(JSON.stringify(url.includes('/token') ? { token: 'el-tok' } : { signed_url: 'wss://x' }), { status: init.headers?.['xi-api-key'] === 'bad' ? 401 : 200 });
  if (url.includes('openai.com')) return new Response(JSON.stringify({ value: 'ek_123', expires_at: 1 }), { status: 200 });
  return new Response('{}', { status: 404 });
};

let f;
let enabled = true;
const meter = new VoiceMeter({ creditsPerMinute: 0.15, budget: () => 0.3 });
test.before(async () => {
  f = await startFixture({ plugins: [voicePlugin({
    providers: { vapi: { publicKey: 'pk_test' }, elevenlabs: { apiKey: 'k', agentId: 'agent_1' }, openai: { apiKey: 'sk' } },
    default: 'vapi', fetch: fakeFetch, meter, enabled: () => enabled,
  })] });
});
test.after(async () => { await f.close(); });

test('tool formats per provider', () => {
  const tools = [{ name: 'a', description: 'd', input: { type: 'object' } }];
  assert.deepEqual(toolsFor('vapi', tools)[0], { type: 'function', async: true, function: { name: 'a', description: 'd', parameters: { type: 'object' } } });
  assert.deepEqual(toolsFor('openai', tools)[0], { type: 'function', name: 'a', description: 'd', parameters: { type: 'object' } });
  assert.equal(toolsFor('elevenlabs', tools)[0].expects_response, true);
  assert.match(voicePrompt({ appName: 'X' }), /Never by voice: delete/);
  assert.doesNotMatch(voicePrompt({ appName: 'X' }), /Always speak to the user in/);
  assert.match(voicePrompt({ appName: 'X', language: 'es-MX' }), /Always speak to the user in .*\(es-MX\)/);
});

test('config lists configured providers and the voice tools without blacklisted ones', async () => {
  const c = await (await fetch(`${f.base}/swarm/voice/config`, { headers: session() })).json();
  assert.deepEqual(c.providers.map((p) => p.id).sort(), ['browser', 'elevenlabs', 'openai', 'vapi']);
  assert.equal(c.default, 'vapi');
  const names = c.tools.map((t) => t.name);
  assert.ok(names.includes('ui_open') && names.includes('note_write'));
  assert.ok(!names.includes('note_delete'), 'delete never reaches the voice');
  assert.ok(!names.includes('pay_invoice'), 'billing never reaches the voice');
  assert.ok(!names.includes('approval_decide'));
  const m = await (await fetch(`${f.base}/.well-known/swarm-app.json`)).json();
  assert.equal(m.voice.default, 'vapi');
  assert.ok(m.voice.providers.includes('openai'));
});

test('voice starts only from a session, and the admin switch turns it off', async () => {
  let r = await fetch(`${f.base}/swarm/voice/config`, { headers: { authorization: 'Bearer t-agent' } });
  assert.equal(r.status, 403);
  enabled = false;
  r = await fetch(`${f.base}/swarm/voice/config`, { headers: session() });
  assert.equal((await r.json()).code, 'voice_disabled');
  enabled = true;
});

test('sessions: vapi assistant, elevenlabs token, openai client secret (keys never leave the server)', async () => {
  let r = await (await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"vapi"}' })).json();
  assert.equal(r.publicKey, 'pk_test');
  assert.equal(r.assistant.model.tools[0].type, 'function');
  assert.match(r.assistant.model.messages[0].content, /You are the voice of Fixture/);
  assert.ok(r.assistant.maxDurationSeconds <= 120, 'capped by the remaining budget');
  await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: r.session, seconds: 0, end: true }) });
  r = await (await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"elevenlabs"}' })).json();
  assert.equal(r.conversationToken, 'el-tok');
  assert.ok(r.toolNames.includes('ui_open'));
  assert.ok(!JSON.stringify(r).includes('"k"'), 'api key not returned');
  assert.equal(seen.at(-1).init.headers['xi-api-key'], 'k');
  await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: r.session, seconds: 0, end: true }) });
  r = await (await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"openai"}' })).json();
  assert.equal(r.clientSecret, 'ek_123');
  const body = JSON.parse(seen.at(-1).init.body);
  assert.equal(body.session.model, 'gpt-realtime-2.1');
  assert.equal(body.session.tools[0].type, 'function');
  assert.ok(!('function' in body.session.tools[0]), 'flat tool shape');
  await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: r.session, seconds: 0, end: true }) });
  r = await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"gemini"}' });
  assert.equal(r.status, 400);
});

test('metering: cannot report more than wall-clock, budget runs out with 402, other users cannot touch a session', async () => {
  const s = await (await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"browser"}' })).json();
  let u = await (await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: s.session, seconds: 9999 }) })).json();
  assert.ok(u.seconds <= 6, `capped at wall clock, got ${u.seconds}`);
  const bob = await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session('s-bob'), body: JSON.stringify({ session: s.session, seconds: 1 }) });
  assert.equal(bob.status, 404);
  await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: s.session, seconds: 1, end: true }) });
  // exhaust the budget directly on the meter (0.3 credits = 2 minutes)
  meter.store.set('acme', { seconds: 120, credits: 0.3 });
  const r = await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session(), body: '{"provider":"vapi"}' });
  assert.equal(r.status, 402);
  const audit = await (await fetch(`${f.base}/swarm/audit?limit=50`, { headers: session() })).json();
  assert.ok(audit.some((e) => e.action === 'voice_start' && e.kind === 'voice'));
});
