import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { validate } from '@swarmprotocol/core';
import { startFixture, fakeScreen, mcp, callTool, session } from './helpers/fixture.js';
import manifestSchema from '../packages/core/schemas/app-manifest.schema.json' with { type: 'json' };
import approvalSchema from '../packages/core/schemas/approval.schema.json' with { type: 'json' };
import auditSchema from '../packages/core/schemas/audit-entry.schema.json' with { type: 'json' };

let f;
test.before(async () => { f = await startFixture({ oauth: true }); });
test.after(async () => { await f.close(); });

test('manifest is public, valid against the schema, and lists sections, verbs and the voice blacklist', async () => {
  const m = await (await fetch(`${f.base}/.well-known/swarm-app.json`)).json();
  assert.deepEqual(validate(manifestSchema, m), []);
  assert.equal(m.protocol, 'swarm/0.1');
  assert.deepEqual(m.ui.sections.map((s) => s.id), ['home', 'notes']);
  assert.ok(m.ui.verbs.includes('click'));
  assert.deepEqual(m.consent.voiceBlacklist, ['delete', 'credentials', 'billing']);
  assert.ok(m.mcp.auth.includes('oauth2'));
});

test('MCP: 401 with resource metadata without a token; initialize, discover, tools/list, ping, unknown method, notifications', async () => {
  const r = await fetch(`${f.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata=/);
  const init = await mcp(f.base, 't-agent', 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.match(init.body.result.instructions, /app_manifest/);
  const disc = await mcp(f.base, 't-agent', 'server/discover', {});
  assert.ok(disc.body.result.supportedVersions.includes('2026-07-28'));
  const list = await mcp(f.base, 't-agent', 'tools/list', {});
  const names = list.body.result.tools.map((t) => t.name);
  for (const n of ['app_manifest', 'ui_state', 'ui_open', 'ui_set', 'ui_click', 'ui_scroll', 'ui_highlight', 'ui_notify', 'approvals_pending', 'approval_decide', 'permissions_list', 'permission_set', 'audit_log', 'notes_list', 'note_delete', 'skills_list']) assert.ok(names.includes(n), n);
  const del = list.body.result.tools.find((t) => t.name === 'note_delete');
  assert.equal(del.annotations.destructiveHint, true);
  assert.equal((await mcp(f.base, 't-agent', 'ping', {})).body.result.constructor, Object);
  assert.equal((await mcp(f.base, 't-agent', 'nope/x', {})).body.error.code, -32601);
  assert.equal((await mcp(f.base, 't-agent', 'notifications/initialized', undefined)).status, 202);
  const g = await fetch(`${f.base}/mcp`, { headers: { authorization: 'Bearer t-agent' } });
  assert.equal(g.status, 405);
});

test('MCP batch and invalid JSON', async () => {
  const r = await fetch(`${f.base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer t-agent', 'content-type': 'application/json' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]) });
  const out = await r.json();
  assert.equal(out.length, 2);
  const bad = await fetch(`${f.base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer t-agent', 'content-type': 'application/json' }, body: '{nope' });
  assert.equal(bad.status, 400);
});

test('tools: argument validation, tool errors as results, unknown tool', async () => {
  let r = await callTool(f.base, 't-agent', 'note_write', { id: 'Bad Id', text: 'x' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /invalid_input/);
  r = await callTool(f.base, 't-agent', 'note_write', { id: 'n2', text: 'ok', extra: 1 });
  assert.equal(r.isError, true);
  r = await callTool(f.base, 't-agent', 'note_write', { id: 'n2', text: 'ok' });
  assert.equal(r.isError, false);
  assert.equal(r.structuredContent.note.id, 'n2');
  r = await callTool(f.base, 't-agent', 'boom');
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /kaboom|internal/);
  const u = await mcp(f.base, 't-agent', 'tools/call', { name: 'nope' });
  assert.equal(u.body.error.code, -32602);
});

test('REST and OpenAPI expose the same tools with the same pipeline', async () => {
  const spec = await (await fetch(`${f.base}/api/openapi.json`)).json();
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/api/tools/note_write'].post.requestBody.content['application/json'].schema.required.includes('text'));
  let r = await fetch(`${f.base}/api/tools/notes_list`, { method: 'POST', headers: session() });
  assert.equal(r.status, 200);
  r = await fetch(`${f.base}/api/tools/notes_list`, { method: 'POST', headers: { cookie: 'sid=s-alice', 'content-type': 'application/json', origin: 'https://evil.example' } });
  assert.equal(r.status, 403, 'cross-site session write is blocked');
  r = await fetch(`${f.base}/api/tools/note_write`, { method: 'POST', headers: { authorization: 'Bearer t-agent', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'r1', text: 'x' }) });
  assert.equal(r.status, 200);
  r = await fetch(`${f.base}/api/tools/note_write`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401);
});

test('no screen: a sensitive tool from an agent is denied at once; a UI verb says no_screen', async () => {
  let r = await callTool(f.base, 't-agent', 'send_email', { to: 'x@y.z' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /no_screen_to_approve/);
  r = await callTool(f.base, 't-hub', 'ui_notify', { text: 'hello' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /no_screen|ui_remote|no_screen_to_approve/);
});

test('permissions end to end: agent asks, the card reaches the screen, once / always / deny', async () => {
  const decisions = ['once', 'always'];
  const s = fakeScreen(f.base, { onApproval: (ev) => { assert.deepEqual(validate(approvalSchema, ev), []); return decisions.shift() || 'deny'; } });
  await s.ready;
  let r = await callTool(f.base, 't-agent', 'send_email', { to: 'a@b.c' });
  assert.equal(r.isError, false, JSON.stringify(r));
  r = await callTool(f.base, 't-agent', 'send_email', { to: 'a@b.c' });
  assert.equal(r.isError, false);
  // now "always": no card
  const before = s.events.filter((e) => e.type === 'approval').length;
  r = await callTool(f.base, 't-agent', 'send_email', { to: 'a@b.c' });
  assert.equal(r.isError, false);
  assert.equal(s.events.filter((e) => e.type === 'approval').length, before);
  // reset to ask, then deny
  await fetch(`${f.base}/swarm/permissions/send_email`, { method: 'PUT', headers: session(), body: JSON.stringify({ value: 'ask' }) });
  r = await callTool(f.base, 't-agent', 'send_email', { to: 'a@b.c' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /permission_denied/);
  s.close();
});

test('critical: "always" is not offered and the hub cannot approve it; a click on the screen can', async () => {
  let seen;
  const s = fakeScreen(f.base, { onApproval: async (ev) => {
    seen = ev;
    assert.equal(ev.canAllowAlways, false);
    // the hub (approver token) tries and is refused
    const hub = await callTool(f.base, 't-hub', 'approval_decide', { id: ev.id, decision: 'once', via: 'click' }, { 'swarm-actor': 'user' });
    assert.equal(hub.isError, true);
    assert.match(hub.content[0].text, /critical_needs_click/);
    return 'once';
  } });
  await s.ready;
  const r = await callTool(f.base, 't-agent', 'pay_invoice', { amount: 10 });
  assert.equal(r.isError, false, JSON.stringify(r));
  assert.equal(seen.summary, 'pay 10 USD');
  s.close();
});

test('voice blacklist over HTTP: delete and billing are never run by voice, even when allowed', async () => {
  await fetch(`${f.base}/swarm/permissions/note_delete`, { method: 'PUT', headers: session(), body: JSON.stringify({ value: 'allow' }) });
  let r = await fetch(`${f.base}/api/tools/note_delete`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ id: 'n1' }) });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, 'not_by_voice');
  r = await fetch(`${f.base}/api/tools/pay_invoice`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ amount: 1 }) });
  assert.equal((await r.json()).code, 'not_by_voice');
  // the person clicking in their own app is not asked
  r = await fetch(`${f.base}/api/tools/note_delete`, { method: 'POST', headers: session(), body: JSON.stringify({ id: 'n1' }) });
  assert.equal(r.status, 200);
});

test('a hub token marked "may approve" answers by voice; a plain agent token cannot approve; self-approval is refused', async () => {
  const s = fakeScreen(f.base);
  await s.ready;
  await fetch(`${f.base}/swarm/permissions/send_email`, { method: 'PUT', headers: session(), body: JSON.stringify({ value: 'ask' }) });
  const pending = callTool(f.base, 't-agent', 'send_email', { to: 'q@q.q' });
  let list = [];
  for (let i = 0; i < 50 && !list.length; i++) { await new Promise((ok) => setTimeout(ok, 20)); list = (await callTool(f.base, 't-hub', 'approvals_pending')).structuredContent || JSON.parse((await callTool(f.base, 't-hub', 'approvals_pending')).content[0].text); }
  const id = (Array.isArray(list) ? list : JSON.parse(list))[0].id;
  let r = await callTool(f.base, 't-agent', 'approval_decide', { id, decision: 'once' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /not_approver|agent_cannot_approve/);
  r = await callTool(f.base, 't-hub', 'approval_decide', { id, decision: 'once', via: 'voice' }, { 'swarm-actor': 'voice' });
  assert.equal(r.isError, false, JSON.stringify(r));
  assert.equal((await pending).isError, false);
  s.close();
});

test('UI relay: verbs reach the most recently active screen, ack comes back, device targeting, remote agent needs ui_remote', async () => {
  const got = { a: [], b: [] };
  const a = fakeScreen(f.base, { device: 'web', onUi: (ev) => { got.a.push(ev); return { ok: true, where: 'a' }; } });
  const b = fakeScreen(f.base, { device: 'ios', onUi: (ev) => { got.b.push(ev); return { ok: true, where: 'b' }; } });
  await a.ready; await b.ready;
  await a.touch();
  // the voice (session) moves the screen at once
  let r = await fetch(`${f.base}/api/tools/ui_open`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ section: 'notes' }) });
  let out = await r.json();
  assert.equal(out.where, 'a');
  assert.equal(got.a[0].actor, 'voice');
  r = await fetch(`${f.base}/api/tools/ui_open`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ section: 'home', device: 'ios' }) });
  out = await r.json();
  assert.equal(out.where, 'b');
  r = await fetch(`${f.base}/api/tools/ui_open`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ section: 'nowhere' }) });
  assert.equal(r.status, 400, 'section must be one of the manifest sections');
  // a remote agent asks for ui_remote the first time (a screen answers the card)
  const c = fakeScreen(f.base, { onApproval: () => 'always' });
  await c.ready;
  await a.touch();
  const t = await callTool(f.base, 't-agent', 'ui_highlight', { control: 'x', text: 'mira' });
  assert.equal(t.isError, false, JSON.stringify(t));
  a.close(); b.close(); c.close();
});

test('UI relay: an error from the screen comes back as an error; another user cannot ack', async () => {
  const s = fakeScreen(f.base, { onUi: () => ({ error: 'control x is not on the screen', code: 'no_control' }) });
  await s.ready;
  const r = await fetch(`${f.base}/api/tools/ui_click`, { method: 'POST', headers: session('s-alice', { 'swarm-actor': 'voice' }), body: JSON.stringify({ control: 'x' }) });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).code, 'no_control');
  const forged = await fetch(`${f.base}/swarm/ui/whatever`, { method: 'POST', headers: session('s-bob'), body: '{"ok":true}' });
  assert.equal(forged.status, 404);
  s.close();
});

test('audit log: entries are valid, chained, separated by tenant, and verify', async () => {
  const list = await (await fetch(`${f.base}/swarm/audit?limit=50`, { headers: session() })).json();
  assert.ok(list.length > 5);
  for (const e of list) assert.deepEqual(validate(auditSchema, e), [], JSON.stringify(e));
  assert.ok(list.some((e) => e.actor === 'voice' && e.result === 'denied'));
  assert.ok(list.some((e) => e.kind === 'permission' && e.detail.decision === 'always'));
  const v = await (await fetch(`${f.base}/swarm/audit/verify`, { headers: session() })).json();
  assert.equal(v.ok, true);
  const other = await callTool(f.base, 't-other', 'audit_log', {});
  assert.equal(JSON.parse(other.content[0].text).length, 0, 'another tenant sees nothing');
});

test('rate limiting returns 429', async () => {
  const g = await startFixture({ appOptions: { rateLimit: { max: 5, windowMs: 60_000 } } });
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await fetch(`${g.base}/api/tools/notes_list`, { method: 'POST', headers: { authorization: 'Bearer t-agent' } })).status);
  assert.deepEqual(codes.slice(-2), [429, 429]);
  await g.close();
});

test('allowedHosts blocks DNS rebinding', async () => {
  const g = await startFixture({ appOptions: { allowedHosts: ['localhost'] } });
  const r = await fetch(`${g.base}/swarm/health`);
  assert.equal(r.status, 421);
  await g.close();
});

test('OAuth 2.1: discovery, registration, PKCE, consent with approver flag, token, MCP call, refresh rotation, revoke', async () => {
  const meta = await (await fetch(`${f.base}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);
  const prm = await (await fetch(`${f.base}/.well-known/oauth-protected-resource`)).json();
  assert.equal(prm.resource, `${f.base}/mcp`);
  let r = await fetch(meta.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Hub', redirect_uris: ['http://127.0.0.1:9/cb'] }) });
  assert.equal(r.status, 201);
  const client = await r.json();
  r = await fetch(meta.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) });
  assert.equal(r.status, 400, 'plain http to a non-loopback host is refused');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const authUrl = `${meta.authorization_endpoint}?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9/cb')}&code_challenge=${challenge}&code_challenge_method=S256&state=xyz`;
  r = await fetch(authUrl, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /login\?next=/);
  r = await fetch(authUrl, { headers: { cookie: 'sid=s-alice' } });
  const html = await r.text();
  const pid = /name="request" value="([^"]+)"/.exec(html)[1];
  r = await fetch(`${f.base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { cookie: 'sid=s-alice', origin: f.base, 'content-type': 'application/x-www-form-urlencoded' }, body: `request=${pid}&decision=allow&approver=1` });
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.searchParams.get('state'), 'xyz');
  const code = loc.searchParams.get('code');
  r = await fetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: 'http://127.0.0.1:9/cb', code_verifier: 'wrong' }) });
  assert.equal(r.status, 400, 'wrong verifier; the code is single use either way');
  // a fresh code
  r = await fetch(authUrl, { headers: { cookie: 'sid=s-alice' } });
  const pid2 = /name="request" value="([^"]+)"/.exec(await r.text())[1];
  r = await fetch(`${f.base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { cookie: 'sid=s-alice', origin: f.base, 'content-type': 'application/x-www-form-urlencoded' }, body: `request=${pid2}&decision=allow&approver=1` });
  const code2 = new URL(r.headers.get('location')).searchParams.get('code');
  r = await fetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, client_id: client.client_id, redirect_uri: 'http://127.0.0.1:9/cb', code_verifier: verifier }) });
  const tok = await r.json();
  assert.ok(tok.access_token.startsWith('sw_'));
  const who = JSON.parse((await callTool(f.base, tok.access_token, 'whoami')).content[0].text);
  assert.equal(who.userId, 'alice');
  assert.equal(who.via, 'oauth');
  assert.equal(who.approver, true);
  r = await fetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: client.client_id }) });
  const tok2 = await r.json();
  assert.ok(tok2.access_token && tok2.access_token !== tok.access_token);
  r = await fetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tok.refresh_token }) });
  assert.equal(r.status, 400, 'a refresh token works once');
  assert.equal((await mcp(f.base, tok.access_token, 'ping', {})).status, 401, 'the old access token stopped working after refresh');
  const grants = f.app.oauth.grants('alice');
  f.app.oauth.revoke('alice', grants[0].id);
  assert.equal((await mcp(f.base, tok2.access_token, 'ping', {})).status, 401, 'revoked');
});

test('compat: an old actor header and an actor alias map to a protocol actor', async () => {
  const g = await startFixture({ appOptions: { compat: { actorHeaders: ['x-old-actor'], actorAliases: { person: 'user' } } } });
  const whoami = async (base, headers) => (await fetch(`${base}/api/tools/whoami`, { method: 'POST', headers: { authorization: 'Bearer t-agent', 'content-type': 'application/json', ...headers }, body: '{}' })).json();
  assert.equal((await whoami(g.base, { 'x-old-actor': 'person' })).actor, 'user');
  assert.equal((await whoami(g.base, {})).actor, 'agent', 'a token without the header is an agent');
  assert.equal((await whoami(f.base, { 'x-old-actor': 'person' })).actor, 'agent', 'without compat the old header is ignored');
  await g.close();
});

test('OAuth consent page: English by default, texts can be overridden', async () => {
  const { OAuthServer } = await import('@swarmprotocol/server');
  const run = (oauth) => {
    const client = oauth.register({ client_name: 'Hub', redirect_uris: ['http://127.0.0.1:9/cb'] }).body;
    const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: 'http://127.0.0.1:9/cb', code_challenge: 'x', code_challenge_method: 'S256' });
    return oauth.authorize(q, { userId: 'alice', email: 'alice@example.com' }).page;
  };
  const en = run(new OAuthServer({ appName: 'Fixture' }));
  assert.match(en, /<html lang="en">/);
  assert.match(en, /Connect <b>Hub<\/b> to Fixture\?/);
  assert.match(en, /May approve permissions/);
  const custom = run(new OAuthServer({ appName: 'Fixture', strings: { lang: 'fr', allow: 'Autoriser', heading: (c, a) => `Link <b>${c}</b> with ${a}` } }));
  assert.match(custom, /<html lang="fr">/);
  assert.match(custom, />Autoriser</);
  assert.match(custom, /Link <b>Hub<\/b> with Fixture/);
  assert.match(custom, /May approve permissions/, 'texts not overridden stay in English');
});
