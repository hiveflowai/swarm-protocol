// End to end in a real browser (Playwright Chromium): Investal v2's page with @swarmprotocol/web and
// @swarmprotocol/voice. An agent moves the screen over MCP, the permission card shows up in the
// page and a click answers it, the voice adapters run tools through the same pipeline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createInvestal, listen } from '../../examples/investal-v2/src/app.js';
import { fakeFetch, PRICES } from '../../examples/investal-v2/test/fake-market.js';
import { mockProvider } from '@swarmprotocol/llm';

const priceFn = async (s) => ({ symbol: s.toUpperCase(), kind: 'stock', price: PRICES[s.toUpperCase()] ?? 100, info: {} });
let app; let server; let base; let browser; let page; let agent;
const mcp = (name, args = {}) => fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${agent}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then((r) => r.json()).then((j) => j.result);
const text = (r) => { try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; } };

test.before(async () => {
  app = createInvestal({ devLogin: true, llm: mockProvider({ script: () => ({ text: 'ok' }) }), marketFetch: fakeFetch, priceFn, contextFn: async () => ({ hourUtc: 15, rsi: 50 }), approvalWaitMs: 15000, voice: { vapi: { publicKey: 'pk_test' }, elevenlabs: { apiKey: 'k', agentId: 'ag' } } });
  // ElevenLabs token minting is faked at the plugin level by pointing fetch at a stub
  server = await listen(app, { port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  const ctx = await browser.newContext({ locale: 'en-US' });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.goto(`${base}/login`);
  await page.fill('[data-swarm="login-email"]', 'ana@example.com');
  await page.click('[data-swarm="login-go"]');
  await page.waitForURL(`${base}/`);
  await page.waitForSelector('h1:has-text("Hello")');
  agent = await page.evaluate(async () => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swarm': '1' }, body: JSON.stringify({ name: 'claude' }) })).json()).token);
});
test.after(async () => { await browser?.close(); server.closeAllConnections?.(); server.close(); app.close(); });

test('an agent reads the screen and opens a section (after the person allows ui_remote once)', async () => {
  const pending = mcp('ui_state', { all: true });
  const card = page.locator('.swarm-card');
  await card.waitFor();
  assert.match(await card.innerText(), /An agent wants to: Control your screen from a connected agent/);
  await card.locator('[data-d="always"]').click();
  const st = text(await pending);
  assert.equal(st.section, 'home');
  assert.ok(st.controls.some((c) => c.id === 'tab-simulator'), 'controls carry data-swarm ids');
  const open = await mcp('ui_open', { section: 'simulator' });
  assert.equal(open.isError, false, JSON.stringify(open));
  await page.waitForSelector('[data-swarm="order-send"]');
  assert.equal(await page.locator('#tabs .active').innerText(), 'Simulator');
});

test('the AI fills a form; a delicate button asks first; never-touch controls are refused', async () => {
  for (const [control, value] of [['order-symbol', 'AAPL'], ['order-qty', '3']]) {
    const r = await mcp('ui_set', { control, value });
    assert.equal(r.isError, false, JSON.stringify(r));
  }
  assert.equal(await page.inputValue('[data-swarm="order-symbol"]'), 'AAPL');
  const click = mcp('ui_click', { control: 'order-send' });
  const card = page.locator('.swarm-card').filter({ hasText: 'Place orders in the simulator' }).first();
  await card.waitFor();
  await card.locator('[data-d="once"]').click();
  const r = await click;
  assert.equal(r.isError, false, JSON.stringify(r));
  let pf = null;
  for (let i = 0; i < 50 && !pf?.positions?.some((p) => p.symbol === 'AAPL'); i++) {
    await new Promise((ok) => setTimeout(ok, 100));
    pf = await page.evaluate(async () => (await (await fetch('/api/tools/sim_portfolio', { method: 'POST', headers: { 'x-swarm': '1' } })).json()));
  }
  assert.equal(pf.positions.find((p) => p.symbol === 'AAPL')?.qty, 3, JSON.stringify(await page.locator('.swarm-toast').allInnerTexts()));
  const never = await mcp('ui_click', { control: 'sim-reset' });
  assert.equal(never.isError, true);
  assert.match(never.content[0].text, /forbidden_control|only the user/);
  const pw = await page.evaluate(() => window.swarm.ui.controls({ all: true }).find((c) => c.id === 'voice-btn' || c.id === '#voice-btn'));
  assert.equal(pw?.blocked, 'only the user');
});

test('custom verb: chart_control draws the chart on the open screen', async () => {
  const r = await mcp('chart_control', { symbol: 'GC=F', interval: '1wk', indicators: ['sma20', 'sma50'] });
  assert.equal(r.isError, false, JSON.stringify(r));
  await page.waitForSelector('svg.chart');
  assert.match(await page.locator('#chart-box p').innerText(), /GC=F 1wk/);
});

test('the activity panel shows what the agent did', async () => {
  const items = await page.locator('#activity-list li').allInnerTexts();
  assert.ok(items.some((t) => /agent/.test(t)), items.slice(0, 5).join(' | '));
});

test('browser voice: "open coach" moves the screen; a blacklisted action is refused to the voice', async () => {
  const r = await page.evaluate(async () => {
    await window.voice.start('browser');
    await window.voice.handle.heard('open coach');
    const refused = await window.voice.run('sim_reset', { confirm: true }).then(() => 'ran', (e) => e.code);
    await window.voice.stop();
    return { refused };
  });
  await page.waitForSelector('#tabs .active:has-text("Coach")');
  assert.equal(r.refused, 'not_by_voice');
});

test('Vapi adapter with a fake SDK: tool-calls run, results go back as add-message', async () => {
  const out = await page.evaluate(async () => {
    const { createVoice } = await import('/m/swarm-voice.js');
    const sent = [];
    class FakeVapi {
      constructor(key) { this.key = key; this.h = {}; FakeVapi.last = this; }
      on(ev, fn) { this.h[ev] = fn; }
      async start(assistant) { this.assistant = assistant; this.h['call-start']?.(); }
      send(m) { sent.push(m); }
      stop() { this.h['call-end']?.(); }
      setMuted() {}
    }
    const v = createVoice({ ui: window.swarm.ui, sdk: { vapi: FakeVapi }, slowAfterMs: 4000 });
    await v.start('vapi');
    const fake = FakeVapi.last;
    fake.h.message({ type: 'tool-calls', toolCallList: [{ id: 't1', function: { name: 'ui_open', arguments: '{"section":"markets"}' } }, { id: 't2', function: { name: 'market_quote', arguments: { symbols: ['AAPL'] } } }] });
    await new Promise((r) => setTimeout(r, 1500));
    const toolNames = fake.assistant.model.tools.map((t) => t.function.name);
    await v.stop();
    return { key: fake.key, sent, toolNames, firstSystem: fake.assistant.model.messages[0].content };
  });
  assert.equal(out.key, 'pk_test');
  assert.ok(out.toolNames.includes('sim_order') && !out.toolNames.includes('sim_reset') && !out.toolNames.includes('watchlist_clear'), 'blacklisted tools never reach the voice');
  assert.match(out.firstSystem, /You are the voice of Investal/);
  const msgs = out.sent.map((m) => m.message.content).join('\n');
  assert.match(msgs, /RESULT of ui_open/);
  assert.match(msgs, /RESULT of market_quote: .*AAPL/);
  await page.waitForSelector('#tabs .active:has-text("Markets")');
});

test('ElevenLabs adapter with a fake SDK: client tools return values to the agent', async () => {
  // the server mints the token with the real API; stub it for this test
  const plugin = app.plugins.find((p) => p.name === 'voice');
  void plugin;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes('elevenlabs.io') ? new Response(JSON.stringify({ token: 'conv_tok' }), { status: 200 }) : realFetch(url, init));
  try {
    const out = await page.evaluate(async () => {
      const { createVoice } = await import('/m/swarm-voice.js');
      let opts;
      const Conversation = { async startSession(o) { opts = o; o.onConnect?.({ conversationId: 'c1' }); return { sendUserMessage() {}, sendContextualUpdate() {}, endSession: async () => {}, setMicMuted() {} }; } };
      const v = createVoice({ ui: window.swarm.ui, sdk: { elevenlabs: Conversation } });
      await v.start('elevenlabs');
      const r1 = await opts.clientTools.ui_open({ section: 'learn' });
      const r2 = await opts.clientTools.learn_glossary({ q: 'RSI' });
      const hasDelete = 'sim_reset' in opts.clientTools;
      await v.stop();
      return { token: opts.conversationToken, prompt: opts.overrides.agent.prompt.prompt, r1, r2, hasDelete };
    });
    assert.equal(out.token, 'conv_tok');
    assert.match(out.prompt, /Investal/);
    assert.match(out.r1, /"section":"learn"/);
    assert.match(out.r2, /RSI/);
    assert.equal(out.hasDelete, false);
  } finally { globalThis.fetch = realFetch; }
});

test('voice minutes were metered and logged', async () => {
  const audit = await page.evaluate(async () => (await (await fetch('/swarm/audit?limit=200', { headers: { 'x-swarm': '1' } })).json()));
  assert.ok(audit.filter((e) => e.action === 'voice_start').length >= 3);
  assert.ok(audit.some((e) => e.action === 'voice_end'));
  const v = await page.evaluate(async () => (await (await fetch('/swarm/audit/verify', { headers: { 'x-swarm': '1' } })).json()));
  assert.equal(v.ok, true);
});
