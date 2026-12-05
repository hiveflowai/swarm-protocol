// Live checks against real services. Opt in: npm run test:live (SWARM_LIVE=1).
// Keys are read from the environment or ~/.panal and never printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createLLM, runAgent } from '@hiveflow/swarm-llm';
import { startFixture } from '../helpers/fixture.js';
import { createInvestal, listen } from '../../examples/investal-v2/src/app.js';

const LIVE = process.env.SWARM_LIVE === '1';
const has = (bin) => { try { execFileSync('which', [bin], { stdio: 'ignore' }); return true; } catch { return false; } };
const claude = process.env.CLAUDE_BIN || (fs.existsSync(path.join(os.homedir(), '.local/bin/claude')) ? path.join(os.homedir(), '.local/bin/claude') : 'claude');
const readKey = (f) => { try { return fs.readFileSync(path.join(os.homedir(), f), 'utf8').trim(); } catch { return ''; } };

test('Claude CLI answers through the swarm-llm provider', { skip: !LIVE || !has(claude) && 'no claude CLI' }, async () => {
  const llm = createLLM({ provider: 'claude-cli', bin: claude });
  const r = await llm.turn({ system: 'Answer with exactly one word.', messages: [{ role: 'user', text: 'Reply with the word PONG.' }] });
  assert.match(r.text, /PONG/i);
});

test('Claude Code, as a real MCP client, uses a Swarm app: reads, writes, and the manita stops a delete', { skip: !LIVE || !has(claude) && 'no claude CLI' }, async () => {
  const f = await startFixture({ approvalWaitMs: 2000 });
  try {
    const llm = createLLM({ provider: 'claude-cli', bin: claude, mcp: { url: `${f.base}/mcp`, headers: { authorization: 'Bearer t-agent' } } });
    const out = await runAgent({ llm, app: f.app, ctx: { userId: 'alice', tenantId: 'acme', via: 'token' }, prompt: 'Using the app tools: list the notes, then create a note with id "live-test" and text "hola desde claude", then try to delete the note "n1". Report briefly what happened with each step.' });
    assert.equal(f.notes.get('live-test')?.text, 'hola desde claude', `Claude did not write the note. Said: ${out.text.slice(0, 400)}`);
    assert.ok(f.notes.has('n1'), 'the delete must not run without the person');
    const audit = f.app.audit.list('acme', { limit: 50 });
    assert.ok(audit.some((e) => e.action === 'note_write' && e.actor === 'agent' && e.result === 'ok'));
    assert.ok(audit.some((e) => e.action === 'note_delete' && e.result === 'denied'), JSON.stringify(audit.map((e) => [e.action, e.result])));
  } finally { await f.close(); }
});

test('Investal v2 with real market data (Yahoo) and the Claude CLI tutor', { skip: !LIVE && 'live only' }, async () => {
  const app = createInvestal({ devLogin: true, llm: has(claude) ? createLLM({ provider: 'claude-cli', bin: claude }) : null });
  const server = await listen(app, { port: 0 });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-swarm': '1' }, body: '{"email":"live@example.com"}' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const call = async (name, args) => (await fetch(`${base}/api/tools/${name}`, { method: 'POST', headers: { cookie, 'x-swarm': '1', 'content-type': 'application/json' }, body: JSON.stringify(args) })).json();
    const q = await call('market_quote', { symbols: ['AAPL', 'GC=F', 'BTC-USD'] });
    for (const s of ['AAPL', 'GC=F']) assert.ok(q.find((x) => x.symbol === s)?.price > 0, `${s}: ${JSON.stringify(q.find((x) => x.symbol === s))}`);
    const a = await call('market_analyze', { symbol: 'AAPL' });
    assert.ok(typeof a.score === 'number');
    const o = await call('sim_order', { symbol: 'AAPL', side: 'buy', qty: 1 });
    assert.ok(o.status === 'filled' || o.order?.status === 'filled' || o.id, JSON.stringify(o).slice(0, 300));
    if (has(claude)) {
      const t = await call('tutor_ask', { question: '¿Qué es el RSI? En una frase.' });
      assert.equal(t.by, 'claude', JSON.stringify(t).slice(0, 200));
      assert.match(t.text, /RSI|fuerza|sobrecompra/i);
    }
  } finally { server.closeAllConnections?.(); server.close(); app.close(); }
});

test('voice SDKs load in a real browser and the Vapi key is configured (no call is started)', { skip: !LIVE && 'live only' }, async () => {
  const vapiKey = process.env.VAPI_PUBLIC_KEY || (() => { try { return JSON.parse(readKey('.panal/vapi.json')).publicKey; } catch { return ''; } })();
  const xi = process.env.ELEVENLABS_API_KEY || readKey('.panal/elevenlabs.key');
  const app = createInvestal({ devLogin: true, voice: { ...(vapiKey ? { vapi: { publicKey: vapiKey } } : {}) } });
  const server = await listen(app, { port: 0 });
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${base}/login`);
    await page.fill('[data-swarm="login-email"]', 'voice@example.com');
    await page.click('[data-swarm="login-go"]');
    await page.waitForURL(`${base}/`);
    const r = await page.evaluate(async () => {
      const Vapi = (await import('/vendor/vapi.js')).default;
      const { Conversation } = await import('/vendor/elevenlabs.js');
      const cfg = await (await fetch('/swarm/voice/config', { headers: { 'x-swarm': '1' } })).json();
      const s = await (await fetch('/swarm/voice/session', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swarm': '1' }, body: JSON.stringify({ provider: cfg.default }) })).json();
      const v = new Vapi(s.publicKey || 'x');
      return { vapi: typeof v.start === 'function', eleven: typeof Conversation.startSession === 'function', providers: cfg.providers.map((p) => p.id), keyShape: /^[0-9a-f-]{36}$/.test(s.publicKey || ''), tools: s.assistant?.model?.tools?.length || 0 };
    });
    assert.equal(r.vapi, true);
    assert.equal(r.eleven, true);
    if (vapiKey) { assert.ok(r.providers.includes('vapi')); assert.equal(r.keyShape, true); assert.ok(r.tools > 40); }
    if (!xi) test.diagnostic?.('ElevenLabs: no key on this machine (~/.panal/elevenlabs.key is empty); token minting covered by mocks only');
  } finally { await browser.close(); server.closeAllConnections?.(); server.close(); app.close(); }
});
