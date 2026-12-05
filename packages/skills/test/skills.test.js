import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSkill, renderSkill, validateSkill, SkillLibrary, loadSkillDir, NAME_RE } from '../src/index.js';

const SKILL = (name, extra = '') => `---\nname: ${name}\ndescription: Does ${name} things. Use it when the user asks for ${name}.\nlicense: Apache-2.0\nmetadata:\n  swarm.kind: instructions\n  swarm.version: "0.1.0"${extra}\n---\n\n# ${name}\n\nSteps go here.\n`;

function tmpLib(skills) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-skills-'));
  for (const [dir, { md, files = {} }] of Object.entries(skills)) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, 'SKILL.md'), md);
    for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, dir, f)), { recursive: true }); fs.writeFileSync(path.join(root, dir, f), c); }
  }
  return root;
}

test('name rule of the Agent Skills spec', () => {
  for (const ok of ['a', 'pdf-tools', 'x1', 'a'.repeat(64)]) assert.ok(NAME_RE.test(ok), ok);
  for (const bad of ['', '-a', 'a-', 'a--b', 'A', 'a_b', 'a.b', 'a'.repeat(65), 'á']) assert.ok(!NAME_RE.test(bad), bad);
});

test('parse and render round trip', () => {
  const { frontmatter, body } = parseSkill(SKILL('demo'));
  assert.equal(frontmatter.name, 'demo');
  assert.equal(frontmatter.metadata["swarm.version"], "0.1.0");
  const again = parseSkill(renderSkill({ frontmatter, body }));
  assert.deepEqual(again.frontmatter, frontmatter);
  assert.equal(again.body.trim(), body.trim());
  assert.throws(() => parseSkill('# no frontmatter'));
});

test('validation: errors and warnings', () => {
  const v = (fm, opts = {}) => validateSkill({ dirName: opts.dir ?? fm.name, frontmatter: fm, body: opts.body ?? 'x', files: opts.files ?? [] });
  assert.equal(v({ name: 'ok', description: 'd' }).ok, true);
  assert.match(v({ name: 'ok', description: 'd' }, { dir: 'other' }).errors.join(), /folder/);
  assert.equal(v({ name: 'Bad', description: 'd' }).ok, false);
  assert.equal(v({ name: 'ok' }).ok, false);
  assert.equal(v({ name: 'ok', description: 'x'.repeat(1025) }).ok, false);
  assert.equal(v({ name: 'ok', description: 'd', compatibility: 'x'.repeat(501) }).ok, false);
  assert.equal(v({ name: 'ok', description: 'd', metadata: { n: 1 } }).ok, false, 'metadata values are strings');
  assert.equal(v({ name: 'ok', description: 'd', metadata: { 'swarm.kind': 'nope' } }).ok, false);
  assert.equal(v({ name: 'ok', description: 'd', metadata: { 'swarm.visibility': 'secret' } }).ok, false);
  assert.ok(v({ name: 'ok', description: 'd', unknown: 1 }).warnings.some((w) => /unknown/.test(w)), 'unknown fields warn (clients add their own)');
  assert.ok(v({ name: 'ok', description: 'd' }, { body: 'line\n'.repeat(600) }).warnings.length > 0);
  assert.ok(v({ name: 'ok', description: 'd' }, { files: ['references/a/b/c.md'] }).warnings.length > 0);
});

test('library: load, catalog with visibility and applies-to, read files, confinement, context', () => {
  const root = tmpLib({
    alpha: { md: SKILL('alpha', '\n  swarm.always-loaded: "true"'), files: { 'references/api.md': '# API', 'assets/logo.png': 'PNG' } },
    beta: { md: SKILL('beta', '\n  swarm.applies-to: voice') },
    mine: { md: SKILL('mine', '\n  swarm.visibility: private') },
    'bad-dir': { md: SKILL('not-matching') },
  });
  const lib = new SkillLibrary();
  const r = lib.loadAll(root, { owner: 'alice' });
  assert.equal(r.loaded, 3);
  assert.equal(r.problems.length, 1);
  assert.deepEqual(lib.catalog({ userId: 'alice' }).map((s) => s.name), ['alpha', 'beta', 'mine']);
  assert.deepEqual(lib.catalog({ userId: 'bob' }).map((s) => s.name), ['alpha', 'beta']);
  assert.deepEqual(lib.catalog({ userId: 'bob' }, { appliesTo: 'agents' }).map((s) => s.name), ['alpha']);
  assert.throws(() => lib.get({ userId: 'bob' }, 'mine'), /no skill/);
  assert.equal(lib.read({}, 'alpha', 'references/api.md').content, '# API');
  assert.throws(() => lib.read({}, 'alpha', '../beta/SKILL.md'));
  assert.throws(() => lib.read({}, 'alpha', 'references/../../beta/SKILL.md'));
  assert.match(lib.read({}, 'alpha').content, /^---\nname: alpha/);
  const ctx = lib.contextFor({ userId: 'bob' });
  assert.match(ctx, /- alpha:/);
  assert.match(ctx, /## Skill alpha\n# alpha/);
});

test('export / import round trip and bundle checks', () => {
  const root = tmpLib({ alpha: { md: SKILL('alpha'), files: { 'references/api.md': '# API' } } });
  const a = new SkillLibrary();
  a.add(loadSkillDir(path.join(root, 'alpha')));
  const bundle = a.export({}, 'alpha');
  assert.deepEqual(Object.keys(bundle).sort(), ['alpha/SKILL.md', 'alpha/references/api.md']);
  const b = new SkillLibrary();
  assert.equal(b.import(bundle).name, 'alpha');
  assert.equal(b.read({}, 'alpha', 'references/api.md').content, '# API');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-out-'));
  b.writeTo({}, 'alpha', out);
  assert.equal(fs.readFileSync(path.join(out, 'alpha/references/api.md'), 'utf8'), '# API');
  assert.throws(() => b.import({ 'x.md': 'nope' }), /invalid_bundle|SKILL/);
  assert.throws(() => b.import({ 'alpha/SKILL.md': SKILL('alpha'), 'alpha/../evil.md': 'x' }));
  assert.throws(() => b.import({ 'zeta/SKILL.md': SKILL('alpha') }), /folder|invalid/);
});

test('tools: skills_list and skill_read', async () => {
  const root = tmpLib({ alpha: { md: SKILL('alpha') } });
  const lib = new SkillLibrary();
  lib.loadAll(root);
  const [list, read] = lib.tools();
  assert.equal((await list.handler({}, {}))[0].name, 'alpha');
  assert.match((await read.handler({}, { name: 'alpha' })).content, /Steps go here/);
});
