// The optional "hiveflow" provider: one Hiveflow API key for the model (@swarmprotocol/llm) and the
// voice (@swarmprotocol/voice). A fake Hiveflow server stands in for api.hiveflow.ai; the contract it
// checks (paths, auth header, neutral messages, { data }) is the one the real backend implements.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLLM, runAgent, PROVIDERS } from '@swarmprotocol/llm';
import { voicePlugin, VOICE_PROVIDERS } from '@swarmprotocol/voice';
import { startFixture, session } from './helpers/fixture.js';

const calls = [];
let script = [];
let hf;
let hfBase;
test.before(async () => {
  hf = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ path: req.url, auth: req.headers.authorization, body });
      const reply = (status, j) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.headers.authorization !== 'Bearer hf_test') return reply(401, { success: false, message: 'bad key' });
      if (req.url === '/api/swarm/llm/step') {
        const next = script.shift();
        if (next === 402) return reply(402, { success: false, code: 'no_credits', message: 'Insufficient credits' });
        return reply(200, { success: true, data: { text: next?.text || '', calls: next?.calls || [], done: !next?.calls?.length, usage: { inputTokens: 10, outputTokens: 2 }, model: 'claude-x' } });
      }
      if (req.url === '/api/swarm/voice/session') {
        return reply(200, { success: true, data: { provider: 'vapi', webCall: { id: 'call_1', webCallUrl: 'https://vapi.daily.co/room1' }, sessionId: 'hs_1', maxSeconds: 900, expiresAt: '2099-01-01T00:00:00Z' } });
      }
      reply(404, {});
    });
  });
  await new Promise((r) => hf.listen(0, '127.0.0.1', r));
  hfBase = `http://127.0.0.1:${hf.address().port}`;
});
test.after(() => hf.close());

const alice = { userId: 'alice', tenantId: 'acme', via: 'token', tokenId: 'k1', actor: 'agent' };

test('hiveflow is listed and optional; it needs a key', async () => {
  assert.ok(PROVIDERS.some((p) => p.id === 'hiveflow' && p.env === 'HIVEFLOW_API_KEY'));
  assert.ok(VOICE_PROVIDERS.hiveflow.needs.includes('apiKey'));
  const saved = process.env.HIVEFLOW_API_KEY;
  delete process.env.HIVEFLOW_API_KEY;
  try { await assert.rejects(createLLM({ provider: 'hiveflow' }).turn({ messages: [], tools: [] }), /HIVEFLOW_API_KEY/); } finally { if (saved !== undefined) process.env.HIVEFLOW_API_KEY = saved; }
});

test('llm: the agent loop runs here; Hiveflow only takes model steps', async () => {
  const f = await startFixture();
  try {
    calls.length = 0;
    script = [
      { calls: [{ id: 'c1', name: 'notes_list', args: {} }, { id: 'c2', name: 'note_write', args: { id: 'from-hf', text: 'hola' } }] },
      { text: 'Saved.' },
    ];
    const llm = createLLM({ provider: 'hiveflow', apiKey: 'hf_test', baseUrl: `${hfBase}/` });
    const out = await runAgent({ llm, app: f.app, ctx: alice, prompt: 'save a note' });
    assert.equal(out.text, 'Saved.');
    assert.equal(f.notes.get('from-hf').text, 'hola', 'the tool ran in the app, with its permissions');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].path, '/api/swarm/llm/step');
    assert.equal(calls[0].auth, 'Bearer hf_test');
    const first = calls[0].body;
    assert.match(first.system, /app_manifest/);
    assert.ok(first.tools.every((t) => t.name && 'input' in t), 'neutral tool shape');
    assert.ok(!first.tools.some((t) => t.name === 'approval_decide'), 'the model never sees the approval tools');
    assert.deepEqual(first.messages, [{ role: 'user', text: 'save a note' }]);
    const second = calls[1].body.messages;
    assert.equal(second[1].role, 'assistant');
    assert.equal(second[1].calls.length, 2);
    assert.ok(!('raw' in second[1]), 'provider internals are not sent');
    assert.equal(second[2].role, 'tool');
    assert.deepEqual(second[2].results.map((r) => r.id), ['c1', 'c2']);
  } finally { await f.close(); }
});

test('llm: errors carry a code (no credits, bad key)', async () => {
  script = [402];
  const llm = createLLM({ provider: 'hiveflow', apiKey: 'hf_test', baseUrl: hfBase });
  await assert.rejects(llm.turn({ messages: [{ role: 'user', text: 'x' }], tools: [] }), (e) => e.code === 'no_credits');
  const bad = createLLM({ provider: 'hiveflow', apiKey: 'hf_wrong', baseUrl: hfBase });
  await assert.rejects(bad.turn({ messages: [{ role: 'user', text: 'x' }], tools: [] }), (e) => e.code === 'bad_key');
  const down = createLLM({ provider: 'hiveflow', apiKey: 'hf_test', baseUrl: 'http://127.0.0.1:1' });
  await assert.rejects(down.turn({ messages: [{ role: 'user', text: 'x' }], tools: [] }), (e) => e.code === 'provider_unreachable');
});

test('voice: Hiveflow creates the Vapi call; the browser only gets the room', async () => {
  const f = await startFixture({ plugins: [voicePlugin({ providers: { hiveflow: { apiKey: 'hf_test', baseUrl: hfBase } }, default: 'hiveflow', language: 'es' })] });
  try {
    calls.length = 0;
    const cfg = await (await fetch(`${f.base}/swarm/voice/config`, { headers: session() })).json();
    assert.ok(cfg.providers.some((p) => p.id === 'hiveflow'));
    const resp = await fetch(`${f.base}/swarm/voice/session`, { method: 'POST', headers: session('s-alice', { origin: f.base }), body: '{"provider":"hiveflow"}' });
    const r = await resp.json();
    assert.equal(resp.status, 200, JSON.stringify(r));
    assert.equal(r.provider, 'vapi', 'the browser runs it with the Vapi SDK');
    assert.equal(r.via, 'hiveflow');
    assert.deepEqual(r.webCall, { id: 'call_1', webCallUrl: 'https://vapi.daily.co/room1' });
    assert.equal(r.publicKey, undefined, 'no Vapi key reaches the browser');
    assert.equal(r.assistant, undefined, 'the assistant (and its billing claims) stay at Hiveflow');
    assert.ok(!JSON.stringify(r).includes('hf_test'), 'the Hiveflow key is never sent to the browser');
    const sent = calls.find((c) => c.path === '/api/swarm/voice/session').body;
    assert.equal(sent.origin, f.base, 'Hiveflow records the page origin with the session');
    assert.equal(sent.language, 'es');
    assert.match(sent.system, /You are the voice of Fixture/);
    assert.ok(sent.tools.some((t) => t.name === 'ui_open' && t.parameters));
    assert.ok(!sent.tools.some((t) => t.name === 'approval_decide'));
    await fetch(`${f.base}/swarm/voice/usage`, { method: 'POST', headers: session(), body: JSON.stringify({ session: r.session, seconds: 0, end: true }) });
  } finally { await f.close(); }
});
