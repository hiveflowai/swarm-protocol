import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Brain, MemoryNotes, FolderNotes, parseNote, renderNote, linksOf, slugify } from '../src/index.js';

const alice = { userId: 'alice', tenantId: 'acme', actor: 'user' };
const bob = { userId: 'bob', tenantId: 'acme', actor: 'user' };
const carol = { userId: 'carol', tenantId: 'globex', actor: 'user' };

for (const [name, make] of [['memory', () => new MemoryNotes()], ['folder', () => new FolderNotes(fs.mkdtempSync(path.join(os.tmpdir(), 'brain-')))]]) {
  test(`brain on ${name}: write, read, links, backlinks, search, visibility, tenants, delete`, () => {
    const b = new Brain({ store: make() });
    assert.equal(b.write(alice, { title: 'Clientes/ACME', body: 'Contrato con [[Juan Pérez]] y [[precios|lista]].', tags: ['cliente'] }).slug, 'clientes/acme');
    b.write(alice, { title: 'Juan Pérez', body: 'Director de compras. Prefiere WhatsApp.' });
    b.write(alice, { title: 'Precios', body: 'Plan pro 49 USD' });
    b.write(alice, { title: 'Diario', body: 'cosas mías: renovar pasaporte', visibility: 'private' });
    assert.deepEqual(b.read(alice, 'clientes/acme').links, ['juan-perez', 'precios']);
    assert.deepEqual(b.read(bob, 'juan-perez').backlinks.map((x) => x.slug), ['clientes/acme']);
    assert.equal(b.search(bob, 'whatsapp compras')[0].slug, 'juan-perez');
    assert.equal(b.search(bob, 'pasaporte').length, 0, 'private notes are only for their owner');
    assert.equal(b.search(alice, 'pasaporte')[0].slug, 'diario');
    assert.throws(() => b.read(bob, 'diario'), /no note/);
    assert.throws(() => b.read(carol, 'precios'), /no note/, 'another organization sees nothing');
    assert.throws(() => b.delete(bob, 'diario'), /no note/);
    b.write(bob, { slug: 'precios', body: 'Plan team 99 USD', append: true });
    assert.match(b.read(alice, 'precios').body, /49 USD\n\nPlan team 99/);
    assert.equal(b.list(alice, { tag: 'cliente' }).length, 1);
    assert.equal(b.graph(alice).edges.length, 2);
    assert.match(b.contextFor(bob, 'precios'), /Plan pro/);
    assert.equal(b.delete(alice, 'precios').ok, true);
    assert.throws(() => b.read(alice, 'precios'));
    assert.equal(b.write(alice, { slug: '../../etc/passwd', body: 'x' }).slug, 'etc/passwd', 'slugs cannot climb out of the brain');
  });
}

test('note format helpers', () => {
  const t = renderNote({ meta: { title: 'X', tags: ['a'] }, body: 'hola [[Y]]' });
  assert.deepEqual(parseNote(t).meta, { title: 'X', tags: ['a'] });
  assert.deepEqual(linksOf('[[A b]] [[A b#sec]] [[c|alias]]'), ['a-b', 'c']);
  assert.equal(slugify('Árbol de Decisión!'), 'arbol-de-decision');
  assert.equal(slugify('../../x'), 'x');
});

test('brain tools: delete is tagged so the voice never gets it', () => {
  const tools = new Brain().tools();
  const del = tools.find((t) => t.name === 'brain_delete');
  assert.ok(del.tags.includes('delete'));
  assert.equal(del.level, 'sensitive');
});
