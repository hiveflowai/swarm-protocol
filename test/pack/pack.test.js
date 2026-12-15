// Packs every @swarmprotocol package as npm would publish it, installs the tarballs into a blank
// project and uses them from there: the server over MCP, and `swarm skills install`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('published packages install and work in a blank project', { timeout: 240_000 }, () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-pack-'));
  const tgz = path.join(work, 'tgz'); const app = path.join(work, 'app');
  fs.mkdirSync(tgz); fs.mkdirSync(app);
  try {
    for (const d of fs.readdirSync(path.join(ROOT, 'packages'))) run('npm', ['pack', '-w', `./packages/${d}`, '--pack-destination', tgz, '--silent'], ROOT);
    const tarballs = fs.readdirSync(tgz).map((f) => path.join(tgz, f));
    assert.equal(tarballs.length, fs.readdirSync(path.join(ROOT, 'packages')).length);
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'blank', private: true, type: 'module' }));
    run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', ...tarballs], app);
    fs.writeFileSync(path.join(app, 'server.js'), `
import http from 'node:http';
import { createSwarmApp } from '@swarmprotocol/server';
import { defineTool } from '@swarmprotocol/core';
import { redisShared, RedisStore, connectRedis } from '@swarmprotocol/redis';
if (typeof redisShared !== 'function' || typeof RedisStore !== 'function') throw new Error('redis package exports');
await connectRedis('redis://127.0.0.1:1').then(() => { throw new Error('should need ioredis'); }, (e) => { if (!/ioredis/.test(e.message)) throw e; });
const notes = new Map([['n1', 'hello']]);
const app = createSwarmApp({
  name: 'Notes',
  auth: (req) => (req.headers.authorization === 'Bearer t1' ? { userId: 'u1', tenantId: 'acme', via: 'token' } : null),
  tools: [
    defineTool({ name: 'notes_list', readOnly: true, description: 'List the notes', handler: () => [...notes.keys()] }),
    defineTool({ name: 'note_delete', level: 'sensitive', tags: ['delete'], description: 'Delete a note by id', input: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }, handler: (ctx, { id }) => ({ ok: notes.delete(id) }) }),
  ],
});
const server = http.createServer(app.handle).listen(0, async () => {
  const rpc = (name, args) => fetch('http://127.0.0.1:' + server.address().port + '/mcp', { method: 'POST', headers: { authorization: 'Bearer t1', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then((r) => r.json());
  const list = await rpc('notes_list', {});
  const del = await rpc('note_delete', { id: 'n1' });
  console.log(JSON.stringify({ list: list.result.content[0].text, denied: del.result.isError, kept: notes.has('n1') }));
  server.close(); app.close?.();
});`);
    const out = JSON.parse(run('node', ['--disable-warning=ExperimentalWarning', 'server.js'], app).trim().split('\n').at(-1));
    assert.match(out.list, /n1/);
    assert.equal(out.denied, true, 'an agent cannot delete without the person');
    assert.equal(out.kept, true);
    run(path.join(app, 'node_modules', '.bin', 'swarm'), ['skills', 'install'], app);
    const installed = fs.readdirSync(path.join(app, '.claude', 'skills')).sort();
    assert.deepEqual(installed, fs.readdirSync(path.join(ROOT, 'skills')).filter((d) => fs.existsSync(path.join(ROOT, 'skills', d, 'SKILL.md'))).sort());
    assert.ok(!fs.existsSync(path.join(ROOT, 'packages', 'build', 'skills')), 'postpack removed the bundled copy');
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});
