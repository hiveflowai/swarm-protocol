import test from 'node:test';
import assert from 'node:assert/strict';
import { mockProvider } from '@hiveflow/swarm-llm';
import { runConformance } from '@hiveflow/swarm-conformance';
import { appSkillFromUrl, writeSkill } from '@hiveflow/swarm-build';
import { createInvestal, listen, PORTED } from '../src/app.js';
import { fakeFetch, PRICES } from './fake-market.js';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const priceFn = async (s) => ({ symbol: s.toUpperCase(), kind: 'stock', price: PRICES[s.toUpperCase()] ?? 100, info: {} });
const contextFn = async () => ({ hourUtc: 15, rsi: 50, aboveSma50: true, newsMood: 0 });
const llm = mockProvider({ script: (messages, tools) => {
  const last = messages.at(-1);
  if (tools.length && last.role === 'user') return { calls: [{ name: 'sim_portfolio' }] };
  if (last.role === 'tool') return { text: 'Tienes 1,000,000 USD de efectivo.' };
  return { text: 'El RSI mide la fuerza del movimiento reciente (mock).' };
} });

let app; let server; let base; let alice; let bob;
const H = (cookie, extra = {}) => ({ cookie, 'x-swarm': '1', 'content-type': 'application/json', ...extra });
const call = async (cookie, name, args = {}, extra) => { const r = await fetch(`${base}/api/tools/${name}`, { method: 'POST', headers: H(cookie, extra), body: JSON.stringify(args) }); return { status: r.status, body: await r.json() }; };
const login = async (email) => { const r = await fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-swarm': '1' }, body: JSON.stringify({ email, name: email.split('@')[0] }) }); return r.headers.get('set-cookie').split(';')[0]; };
const token = async (cookie, approver = false) => (await (await fetch(`${base}/api/tokens`, { method: 'POST', headers: H(cookie), body: JSON.stringify({ name: approver ? 'hub' : 'claude', approver }) })).json()).token;
async function screen(cookie, onApproval) {
  const ctrl = new AbortController();
  const r = await fetch(`${base}/swarm/events`, { headers: { cookie, 'x-swarm': '1' }, signal: ctrl.signal });
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  let ready; const isReady = new Promise((ok) => { ready = ok; });
  const events = [];
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const line = buf.slice(0, i).split('\n').find((x) => x.startsWith('data: ')); buf = buf.slice(i + 2); if (!line) continue; const ev = JSON.parse(line.slice(6)); events.push(ev); if (ev.type === 'ready') ready(); if (ev.type === 'approval' && onApproval) { const d = await onApproval(ev); await fetch(`${base}/swarm/approvals/${ev.id}`, { method: 'POST', headers: H(cookie), body: JSON.stringify({ decision: d, via: 'click' }) }); } if (ev.type === 'ui') await fetch(`${base}/swarm/ui/${ev.id}`, { method: 'POST', headers: H(cookie), body: JSON.stringify({ ok: true, op: ev.op, args: ev.args }) }); } } } catch { /* closed */ } })();
  await isReady;
  return { events, close: () => ctrl.abort() };
}

test.before(async () => {
  app = createInvestal({ devLogin: true, llm, marketFetch: fakeFetch, priceFn, contextFn, approvalWaitMs: 3000 });
  server = await listen(app, { port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
  alice = await login('alice@example.com');
  bob = await login('bob@example.com');
});
test.after(() => { server.closeAllConnections?.(); server.close(); app.close(); });

test('v2 serves the ported v1 tools plus the framework ones', async () => {
  const names = [...app.tools.keys()];
  for (const n of PORTED) assert.ok(names.includes(n), n);
  for (const n of ['ui_open', 'ui_state', 'ui_click', 'chart_control', 'brain_search', 'brain_write', 'audit_log', 'approval_decide', 'skills_list', 'agent_ask']) assert.ok(names.includes(n), n);
  assert.equal(app.tools.get('sim_order').level, 'sensitive');
  assert.ok(app.tools.get('sim_reset').tags.includes('delete'));
  assert.equal(app.tools.get('market_quote').level, 'free');
});

test('market data, analysis, options and news through the ported domain', async () => {
  let r = await call(alice, 'market_quote', { symbols: ['AAPL', 'SPY'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.find((q) => q.symbol === 'AAPL').price, 200);
  r = await call(alice, 'market_analyze', { symbol: 'AAPL' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(typeof r.body.score === 'number');
  r = await call(alice, 'market_candles', { symbol: 'NOPE' });
  assert.ok(r.status >= 400);
  r = await call(alice, 'news', { symbol: 'AAPL', limit: 5 });
  assert.equal(r.status, 200);
  r = await call(alice, 'learn_glossary', { q: 'RSI' });
  assert.equal(r.status, 200);
});

test('simulator: a person trades directly; an agent needs the card; the voice cannot reset', async () => {
  let r = await call(alice, 'sim_order', { symbol: 'AAPL', side: 'buy', qty: 10, stopLoss: 180, note: 'prueba' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pf = (await call(alice, 'sim_portfolio')).body;
  assert.equal(pf.positions.find((p) => p.symbol === 'AAPL').qty, 10);
  const agent = await token(alice);
  const viaMcp = (name, args) => fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${agent}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then((x) => x.json());
  let m = await viaMcp('sim_order', { symbol: 'SPY', side: 'buy', qty: 1 });
  assert.match(m.result.content[0].text, /no_screen_to_approve/);
  const s = await screen(alice, () => 'once');
  m = await viaMcp('sim_order', { symbol: 'SPY', side: 'buy', qty: 1 });
  assert.equal(m.result.isError, false, JSON.stringify(m));
  assert.ok(s.events.some((e) => e.type === 'approval' && e.actor === 'agent'));
  r = await call(alice, 'sim_reset', { confirm: true }, { 'swarm-actor': 'voice' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'not_by_voice');
  s.close();
});

test('coach reviews a closed trade and writes the lesson into the Swarm brain', async () => {
  await call(alice, 'sim_order', { symbol: 'MSFT', side: 'buy', qty: 5, note: 'entrada de prueba' });
  const r = await call(alice, 'sim_order', { symbol: 'MSFT', side: 'sell', qty: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let lessons = [];
  for (let i = 0; i < 40 && !lessons.length; i++) { await new Promise((ok) => setTimeout(ok, 50)); lessons = (await call(alice, 'coach_lessons')).body; }
  assert.ok(lessons.length > 0, 'a lesson was written');
  const note = (await call(alice, 'brain_read', { slug: 'lecciones' })).body;
  assert.match(note.body, /Calificación/);
  const other = await call(bob, 'brain_search', { q: 'Calificación' });
  assert.equal(other.body.length, 0, 'another organization does not see it');
});

test('backtest runs on candles and is saved per organization', async () => {
  const list = (await call(alice, 'backtest_list')).body;
  const key = Array.isArray(list) ? (list[0].key || list[0].id) : Object.keys(list)[0];
  const r = await call(alice, 'backtest_run', { symbol: 'SPY', strategy: key });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.equal((await call(alice, 'backtest_history')).body.length, 1);
  assert.equal((await call(bob, 'backtest_history')).body.length, 0);
});

test('tutor and agent use the configured model (mock here); settings choose Claude or GPT per organization', async () => {
  const t = await call(alice, 'tutor_ask', { question: '¿qué es el RSI?' });
  assert.match(t.body.text, /RSI/);
  const a = await call(alice, 'agent_ask', { text: '¿cuánto efectivo tengo?' });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.deepEqual(a.body.steps.map((s) => s.tool), ['sim_portfolio']);
  const s = await (await fetch(`${base}/api/settings`, { headers: H(alice) })).json();
  assert.deepEqual(s.llmProviders.map((p) => p.id), ['anthropic', 'openai', 'claude-cli']);
  let r = await fetch(`${base}/api/settings`, { method: 'PUT', headers: H(alice), body: JSON.stringify({ llm: { provider: 'nope' } }) });
  assert.equal(r.status, 400);
  r = await fetch(`${base}/api/settings`, { method: 'PUT', headers: H(alice), body: JSON.stringify({ llm: { provider: 'openai', model: 'gpt-6.2-sol' } }) });
  assert.equal(r.status, 200);
  assert.equal((await (await fetch(`${base}/api/settings`, { headers: H(alice) })).json()).llmActive, 'openai');
  await fetch(`${base}/api/settings`, { method: 'PUT', headers: H(alice), body: JSON.stringify({ llm: null }) });
});

test('chart_control is a custom UI verb that reaches the open screen', async () => {
  const s = await screen(alice);
  const r = await call(alice, 'chart_control', { symbol: 'GC=F', interval: '1wk', indicators: ['sma20'] }, { 'swarm-actor': 'voice' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.op, 'chart');
  assert.equal(r.body.args.symbol, 'GC=F');
  s.close();
});

test('app skill is generated from the live app and conformance passes every automatic MUST', async () => {
  const agent = await token(alice);
  const hub = await token(alice, true);
  const skill = await appSkillFromUrl(base, { token: agent, name: 'app-investal' });
  assert.equal(skill.check.ok, true, skill.check.errors.join());
  writeSkill(skill, path.join(HERE, '..', 'skills'));
  app.skills.loadAll(path.join(HERE, '..', 'skills'));
  const r = await runConformance({ base, agentToken: agent, approverToken: hub, session: { cookie: alice }, otherSession: { cookie: bob } });
  fs.writeFileSync(path.join(HERE, '..', 'conformance.json'), JSON.stringify(r, null, 2));
  const fails = r.items.filter((i) => i.status === 'fail');
  assert.deepEqual(fails, [], JSON.stringify(fails, null, 1));
  assert.equal(r.verdict, 'conformant');
});
