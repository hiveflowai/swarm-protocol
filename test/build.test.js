import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { doctor, appSkill, appSkillFromUrl, writeSkill, toolsFromOpenAPI, proposeApi } from '@hiveflow/swarm-build';
import { SkillLibrary } from '@hiveflow/swarm-skills';
import { createSwarmApp } from '@hiveflow/swarm-server';
import { mockProvider } from '@hiveflow/swarm-llm';
import { voicePlugin } from '@hiveflow/swarm-voice';
import { startFixture } from './helpers/fixture.js';

const run = promisify(execFile);
const CLI = new URL('../packages/build/bin/swarm.js', import.meta.url).pathname;

test('doctor on a plain website: everything but "reach" is missing, API first', async () => {
  const s = http.createServer((q, r) => { r.writeHead(q.url === '/' ? 200 : 404); r.end('<h1>hi</h1>'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const r = await doctor(`http://127.0.0.1:${s.address().port}`);
  s.close();
  assert.deepEqual(r.missing, ['api', 'mcp', 'manifest', 'ui', 'permissions', 'voice', 'skill']);
  assert.match(r.next, /OpenAPI/);
});

test('app skill: generated from a live app, valid, served by the app, and doctor turns green', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appskill-'));
  let f = await startFixture({ plugins: [voicePlugin({ providers: {} })] });
  try {
  let r = await doctor(f.base, { token: 't-agent' });
  assert.deepEqual(r.missing, ['skill']);
  const skill = await appSkillFromUrl(f.base, { token: 't-agent' });
  assert.equal(skill.name, 'app-fixture');
  assert.equal(skill.check.ok, true, skill.check.errors.join());
  assert.match(skill.files['references/mcp.md'], /\*\*sensitive\*\* .*`note_delete`/);
  assert.match(skill.files['references/ui.md'], /home, notes/);
  writeSkill(skill, dir);
  await f.close();
  f = await startFixture({ skillsDir: dir, plugins: [voicePlugin({ providers: {} })], appOptions: { appSkill: 'app-fixture' } });
  r = await doctor(f.base, { token: 't-agent' });
  assert.deepEqual(r.missing, [], JSON.stringify(r.steps.filter((s) => !s.have)));
  const pub = await (await fetch(`${f.base}/swarm/skills/app-fixture`)).json();
  assert.match(pub.content, /^---\nname: app-fixture/);
  } finally { await f.close(); }
});

test('OpenAPI → tools: an existing REST API becomes MCP tools behind the permission pipeline', async () => {
  const orders = new Map([['1', { id: '1', total: 10 }]]);
  const api = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x');
    let body = ''; for await (const c of q) body += c;
    r.setHeader('content-type', 'application/json');
    if (q.method === 'GET' && u.pathname === '/orders') return r.end(JSON.stringify([...orders.values()].filter((o) => !u.searchParams.get('min') || o.total >= +u.searchParams.get('min'))));
    if (q.method === 'POST' && u.pathname === '/orders') { const o = JSON.parse(body); orders.set(o.id, o); return r.end(JSON.stringify(o)); }
    if (q.method === 'DELETE' && u.pathname.startsWith('/orders/')) { orders.delete(u.pathname.split('/')[2]); return r.end('{"ok":true}'); }
    r.writeHead(404); r.end('{}');
  });
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  const spec = { openapi: '3.1.0', servers: [{ url: `http://127.0.0.1:${api.address().port}` }], paths: {
    '/orders': { get: { operationId: 'listOrders', summary: 'List orders', parameters: [{ name: 'min', in: 'query', schema: { type: 'number' } }] }, post: { operationId: 'createOrder', summary: 'Create an order', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['id', 'total'], properties: { id: { type: 'string' }, total: { type: 'number' } } } } } } } },
    '/orders/{id}': { delete: { operationId: 'deleteOrder', summary: 'Delete an order', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }] } },
  } };
  const tools = toolsFromOpenAPI(spec);
  assert.deepEqual(tools.map((t) => [t.name, t.level, t.tags.join()]), [['listorders', 'free', ''], ['createorder', 'write', ''], ['deleteorder', 'sensitive', 'delete']]);
  const app = createSwarmApp({ name: 'Orders', tools, auth: () => ({ userId: 'u', tenantId: 't', via: 'session' }) });
  const ctx = { userId: 'u', tenantId: 't', via: 'session', actor: 'user' };
  assert.equal((await app.run(ctx, 'createorder', { id: '2', total: 50 })).total, 50);
  assert.deepEqual((await app.run(ctx, 'listorders', { min: 20 })).map((o) => o.id), ['2']);
  await assert.rejects(app.run({ ...ctx, actor: 'voice' }, 'deleteorder', { id: '1' }), /voice/);
  await app.run(ctx, 'deleteorder', { id: '1' });
  assert.equal(orders.has('1'), false);
  api.close();
});

test('propose-api asks the LLM with the source and parses its OpenAPI', async () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'src-'));
  fs.writeFileSync(path.join(src, 'app.js'), 'function addTodo(text) {}\nfunction removeTodo(id) {}');
  const llm = mockProvider({ script: (messages) => ({ text: messages[0].text.includes('addTodo') ? 'Here:\n{"openapi":"3.1.0","paths":{"/todos":{"post":{"operationId":"add_todo"}}}}' : 'nope' }) });
  const spec = await proposeApi(src, { llm });
  assert.equal(spec.paths['/todos'].post.operationId, 'add_todo');
});

test('CLI: validate the framework skills, doctor exit code, openapi-to-tools', async () => {
  const v = await run('node', [CLI, 'validate', 'skills'], { cwd: new URL('..', import.meta.url).pathname }).catch((e) => e);
  assert.equal(v.code ?? 0, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /swarm-permissions/);
  const d = await run('node', [CLI, 'doctor', 'http://127.0.0.1:9']).catch((e) => e);
  assert.equal(d.code, 1);
  assert.match(d.stdout, /✗ The app answers/);
  const tmp = path.join(os.tmpdir(), `spec-${Date.now()}.json`);
  fs.writeFileSync(tmp, JSON.stringify({ openapi: '3.1.0', paths: { '/x': { get: { operationId: 'getX', summary: 'Get x' } } } }));
  const o = await run('node', [CLI, 'openapi-to-tools', tmp]);
  assert.match(o.stdout, /getx\s+free/);
});
