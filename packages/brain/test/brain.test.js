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
    assert.equal(b.write(alice, { title: 'Clients/ACME', body: 'Contract with [[Zoë Martin]] and [[pricing|price list]].', tags: ['client'] }).slug, 'clients/acme');
    b.write(alice, { title: 'Zoë Martin', body: 'Head of purchasing. Prefers WhatsApp.' });
    b.write(alice, { title: 'Pricing', body: 'Plan pro 49 USD' });
    b.write(alice, { title: 'Diary', body: 'my own things: renew passport', visibility: 'private' });
    assert.deepEqual(b.read(alice, 'clients/acme').links, ['zoe-martin', 'pricing']);
    assert.deepEqual(b.read(bob, 'zoe-martin').backlinks.map((x) => x.slug), ['clients/acme']);
    assert.equal(b.search(bob, 'whatsapp purchasing')[0].slug, 'zoe-martin');
    assert.equal(b.search(bob, 'passport').length, 0, 'private notes are only for their owner');
    assert.equal(b.search(alice, 'passport')[0].slug, 'diary');
    assert.throws(() => b.read(bob, 'diary'), /no note/);
    assert.throws(() => b.read(carol, 'pricing'), /no note/, 'another organization sees nothing');
    assert.throws(() => b.delete(bob, 'diary'), /no note/);
    b.write(bob, { slug: 'pricing', body: 'Plan team 99 USD', append: true });
    assert.match(b.read(alice, 'pricing').body, /49 USD\n\nPlan team 99/);
    assert.equal(b.list(alice, { tag: 'client' }).length, 1);
    assert.equal(b.graph(alice).edges.length, 2);
    assert.match(b.contextFor(bob, 'pricing'), /Plan pro/);
    assert.equal(b.delete(alice, 'pricing').ok, true);
    assert.throws(() => b.read(alice, 'pricing'));
    assert.equal(b.write(alice, { slug: '../../etc/passwd', body: 'x' }).slug, 'etc/passwd', 'slugs cannot climb out of the brain');
  });
}

test('note format helpers', () => {
  const t = renderNote({ meta: { title: 'X', tags: ['a'] }, body: 'hello [[Y]]' });
  assert.deepEqual(parseNote(t).meta, { title: 'X', tags: ['a'] });
  assert.deepEqual(linksOf('[[A b]] [[A b#sec]] [[c|alias]]'), ['a-b', 'c']);
  assert.equal(slugify('Café Déjà Vu!'), 'cafe-deja-vu');
  assert.equal(slugify('../../x'), 'x');
});

test('brain tools: delete is tagged so the voice never gets it', () => {
  const tools = new Brain().tools();
  const del = tools.find((t) => t.name === 'brain_delete');
  assert.ok(del.tags.includes('delete'));
  assert.equal(del.level, 'sensitive');
});
