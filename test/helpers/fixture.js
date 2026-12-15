// A tiny Swarm app for tests: sessions by cookie, tokens by bearer, a notes "database".
import http from 'node:http';
import { defineTool } from '@swarmprotocol/core';
import { createSwarmApp, cookies, bearer, OAuthServer } from '@swarmprotocol/server';
import { SkillLibrary } from '@swarmprotocol/skills';

export async function startFixture(opts = {}) {
  const notes = new Map([['n1', { id: 'n1', text: 'hello' }]]);
  const sessions = new Map([['s-alice', { userId: 'alice', tenantId: 'acme', email: 'alice@example.com' }], ['s-bob', { userId: 'bob', tenantId: 'acme', email: 'bob@example.com' }]]);
  const tokens = new Map([
    ['t-agent', { userId: 'alice', tenantId: 'acme', tokenId: 'k1', approver: false }],
    ['t-hub', { userId: 'alice', tenantId: 'acme', tokenId: 'k2', approver: true }],
    ['t-other', { userId: 'carol', tenantId: 'globex', tokenId: 'k3', approver: true }],
  ]);
  const tools = [
    defineTool({ name: 'notes_list', readOnly: true, instant: true, description: 'List the notes of the organization', handler: () => [...notes.values()] }),
    defineTool({ name: 'note_write', description: 'Create or replace a note', input: { type: 'object', required: ['id', 'text'], properties: { id: { type: 'string', pattern: '^[a-z0-9-]+$' }, text: { type: 'string', maxLength: 1000 } }, additionalProperties: false }, handler: (ctx, a) => { notes.set(a.id, a); return { ok: true, note: a }; } }),
    defineTool({ name: 'note_delete', level: 'sensitive', description: 'Delete a note forever', input: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }, handler: (ctx, a) => ({ ok: notes.delete(a.id) }) }),
    defineTool({ name: 'pay_invoice', level: 'critical', tags: ['money', 'billing'], description: 'Pay an invoice with real money', input: { type: 'object', required: ['amount'], properties: { amount: { type: 'number', minimum: 0 } } }, summarize: (a) => `pay ${a.amount} USD`, handler: (ctx, a) => ({ paid: a.amount }) }),
    defineTool({ name: 'send_email', level: 'sensitive', description: 'Send an email to a customer', input: { type: 'object', required: ['to'], properties: { to: { type: 'string' } } }, handler: (ctx, a) => ({ sent: a.to }) }),
    defineTool({ name: 'boom', description: 'Always fails, for tests', handler: () => { throw new Error('kaboom'); } }),
  ];
  const skills = new SkillLibrary();
  if (opts.skillsDir) skills.loadAll(opts.skillsDir);
  const oauth = opts.oauth ? new OAuthServer({ appName: 'Fixture' }) : undefined;
  const app = createSwarmApp({
    name: 'Fixture', version: '1.0.0', description: 'test app', tools, skills, oauth,
    approvalWaitMs: opts.approvalWaitMs || 3000,
    ui: { sections: [{ id: 'home', label: 'Home' }, { id: 'notes', label: 'Notes' }] },
    voice: { hint: 'Say "open notes".', language: 'en' },
    auth: (req) => {
      const t = bearer(req);
      if (t && tokens.has(t)) return { ...tokens.get(t), via: 'token' };
      const s = cookies(req).sid;
      if (s && sessions.has(s)) return { ...sessions.get(s), via: 'session' };
      return null;
    },
    currentUser: (req) => sessions.get(cookies(req).sid) || null,
    plugins: opts.plugins,
    ...opts.appOptions,
  });
  const server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, server, base, notes, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

/** A headless "screen": listens on /swarm/events and answers UI verbs and approvals with handlers. */
export function fakeScreen(base, { sid = 's-alice', device = 'web', onUi = () => ({ ok: true }), onApproval, answerBase = base } = {}) {
  const ctrl = new AbortController();
  const events = [];
  let screenId = null;
  const ready = new Promise((resolveReady, rejectReady) => {
    (async () => {
      const r = await fetch(`${base}/swarm/events?device=${device}`, { headers: { cookie: `sid=${sid}`, 'x-swarm': '1' }, signal: ctrl.signal });
      if (!r.ok) return rejectReady(new Error(`events ${r.status}`));
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
            buf = buf.slice(i + 2);
            if (!line) continue;
            const ev = JSON.parse(line.slice(6));
            events.push(ev);
            if (ev.type === 'ready') { screenId = ev.screenId; resolveReady(); }
            if (ev.type === 'ui') {
              const result = await onUi(ev);
              await fetch(`${answerBase}/swarm/ui/${ev.id}`, { method: 'POST', headers: { cookie: `sid=${sid}`, 'x-swarm': '1', 'content-type': 'application/json' }, body: JSON.stringify(result) });
            }
            if (ev.type === 'approval' && onApproval) {
              const d = await onApproval(ev);
              if (d) await fetch(`${answerBase}/swarm/approvals/${ev.id}`, { method: 'POST', headers: { cookie: `sid=${sid}`, 'x-swarm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ decision: d, via: 'click' }) });
            }
          }
        }
      } catch (e) { if (e.name !== 'AbortError') throw e; }
    })().catch(() => {});
  });
  return { ready, events, get screenId() { return screenId; }, close: () => ctrl.abort(), touch: () => fetch(`${base}/swarm/screen/active`, { method: 'POST', headers: { cookie: `sid=${sid}`, 'x-swarm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ screenId }) }) };
}

export async function mcp(base, token, method, params, headers = {}) {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: r.status, body: r.status === 202 ? null : await r.json(), headers: r.headers };
}
export async function callTool(base, token, name, args = {}, headers) {
  const r = await mcp(base, token, 'tools/call', { name, arguments: args }, headers);
  return r.body.result;
}
export const session = (sid = 's-alice', extra = {}) => ({ cookie: `sid=${sid}`, 'x-swarm': '1', 'content-type': 'application/json', ...extra });
