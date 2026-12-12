// WebMCP against the real browser API (Chromium with --enable-features=WebMCP): the page registers
// its Swarm tools in document.modelContext, an in-browser agent discovers and runs them, and every
// call still goes through Swarm's permissions — the card appears on the page for delicate ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createInvestal, listen } from '../../examples/investal-v2/src/app.js';
import { fakeFetch, PRICES } from '../../examples/investal-v2/test/fake-market.js';

const priceFn = async (s) => ({ symbol: s.toUpperCase(), kind: 'stock', price: PRICES[s.toUpperCase()] ?? 100, info: {} });
let app; let server; let base; let browser; let page;

// what an in-browser agent does: discover the page's tools and call one
const agentCall = (name, input) => page.evaluate(async ([n, i]) => {
  const tools = await document.modelContext.getTools();
  const tool = tools.find((t) => t.name === n);
  if (!tool) return { missing: n };
  try {
    const out = JSON.parse(await document.modelContext.executeTool(tool, i));
    return out?.isError ? { error: `${out.code}: ${out.error}`, code: out.code } : { ok: out };
  } catch (e) { return { thrown: String(e.message || e) }; }
}, [name, input]);

test.before(async () => {
  app = createInvestal({ devLogin: true, marketFetch: fakeFetch, priceFn, contextFn: async () => ({ hourUtc: 15, rsi: 50 }), approvalWaitMs: 15000 });
  server = await listen(app, { port: 0 });
  base = `http://localhost:${server.address().port}`; // a secure context: WebMCP needs one
  browser = await chromium.launch({ args: ['--enable-features=WebMCP'] });
  page = await browser.newPage();
  await page.goto(`${base}/login`);
  await page.fill('[data-swarm="login-email"]', 'webmcp@example.com');
  await page.click('[data-swarm="login-go"]');
  await page.waitForURL(`${base}/`);
  await page.waitForFunction(() => window.swarm?.webmcp);
});
test.after(async () => { await browser?.close(); server.closeAllConnections?.(); server.close(); app.close(); });

test('the page registers its Swarm tools with WebMCP, with hints from Swarm levels', async () => {
  const r = await page.evaluate(async () => {
    const w = await window.swarm.webmcp;
    const tools = await document.modelContext.getTools();
    const pick = (n) => { const t = tools.find((x) => x.name === n); return t && { readOnly: t.annotations?.readOnlyHint, consequential: t.annotations?.consequentialHint, schema: !!t.inputSchema }; };
    return { reason: w.reason, count: w.registered.length, names: tools.map((t) => t.name), quote: pick('market_quote'), order: pick('sim_order'), reset: pick('sim_reset') };
  });
  assert.equal(r.reason, 'ok');
  assert.ok(r.count > 40, `registered ${r.count}`);
  for (const n of ['market_quote', 'sim_order', 'ui_open', 'chart_control']) assert.ok(r.names.includes(n), n);
  for (const n of ['approval_decide', 'permission_set', 'approvals_pending']) assert.ok(!r.names.includes(n), `${n} must never reach an agent`);
  assert.deepEqual(r.quote, { readOnly: true, consequential: false, schema: true });
  assert.equal(r.order.consequential, true);
  assert.equal(r.reset.consequential, true);
});

test('an in-browser agent reads data and moves the screen', async () => {
  const q = await agentCall('market_quote', { symbols: ['AAPL'] });
  assert.equal(q.ok?.[0]?.price, 200, JSON.stringify(q));
  const o = await agentCall('ui_open', { section: 'markets' });
  assert.equal(o.ok?.section, 'markets', JSON.stringify(o));
  await page.waitForSelector('#tabs .active:has-text("Markets")');
});

test('a delicate tool called through WebMCP waits for the person: the card shows, a click allows it', async () => {
  const pending = agentCall('sim_order', { symbol: 'AAPL', side: 'buy', qty: 1 });
  const card = page.locator('.swarm-card').first();
  await card.waitFor();
  assert.match(await card.innerText(), /An agent \(webmcp\) wants to: Place orders in the simulator/);
  await card.locator('[data-d="once"]').click();
  const r = await pending;
  assert.ok(r.ok, JSON.stringify(r));
  const audit = await page.evaluate(async () => (await (await fetch('/swarm/audit?limit=20', { headers: { 'x-swarm': '1' } })).json()));
  assert.ok(audit.some((e) => e.action === 'sim_order' && e.actor === 'agent' && e.result === 'ok'), 'recorded as the agent');
});

test('denied by the person → the agent gets an error, nothing runs', async () => {
  const pending = agentCall('sim_order', { symbol: 'SPY', side: 'buy', qty: 1 });
  const card = page.locator('.swarm-card').first();
  await card.waitFor();
  await card.locator('[data-d="deny"]').click();
  const r = await pending;
  assert.equal(r.code, 'permission_denied', JSON.stringify(r));
  const pf = await page.evaluate(async () => (await (await fetch('/api/tools/sim_portfolio', { method: 'POST', headers: { 'x-swarm': '1' } })).json()));
  assert.ok(!pf.positions.some((p) => p.symbol === 'SPY'));
});

test('never-touch controls stay out of reach through WebMCP too', async () => {
  await agentCall('ui_open', { section: 'simulator' });
  await page.waitForSelector('[data-swarm="sim-reset"]');
  const r = await agentCall('ui_click', { control: 'sim-reset' });
  assert.equal(r.code, 'forbidden_control', JSON.stringify(r));
});

test('webmcp: "off" registers nothing (Swarm keeps working without WebMCP)', async () => {
  const r = await page.evaluate(async () => {
    const { exposeWebMcp } = await import('/m/swarm-web.js');
    const off = await exposeWebMcp({ mode: 'off' });
    return { off: off.reason, n: off.registered.length };
  });
  assert.deepEqual(r, { off: 'off', n: 0 });
});
