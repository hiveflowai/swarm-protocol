import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installSkills, compareVersions, bundledSkillsDir } from '../packages/build/src/skills-install.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-skills-'));
const setVersion = (dir, v) => { const f = path.join(dir, 'SKILL.md'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/swarm\.version: "[^"]+"/, `swarm.version: "${v}"`)); };

test('compareVersions orders semver', () => {
  assert.equal(compareVersions('0.2.0', '0.1.9'), 1);
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
  assert.equal(compareVersions('0.1.0', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), 0);
});

test('installs the protocol skills, then reports them current', () => {
  const dest = tmp();
  const first = installSkills({ dest });
  const names = fs.readdirSync(bundledSkillsDir()).filter((d) => fs.existsSync(path.join(bundledSkillsDir(), d, 'SKILL.md')));
  assert.deepEqual(first.items.map((i) => i.name), names.sort());
  assert.ok(first.items.every((i) => i.action === 'install'));
  assert.ok(fs.existsSync(path.join(dest, 'swarm-protocol', 'references', 'checklist.md')));
  assert.ok(installSkills({ dest, check: true }).items.every((i) => i.action === 'current'));
});

test('updates older copies, keeps newer ones unless forced, and --check writes nothing', () => {
  const dest = tmp();
  installSkills({ dest });
  setVersion(path.join(dest, 'swarm-voice'), '0.0.1');
  setVersion(path.join(dest, 'swarm-brain'), '9.0.0');
  fs.writeFileSync(path.join(dest, 'swarm-voice', 'stale.md'), 'old file');
  const check = installSkills({ dest, check: true });
  assert.equal(check.items.find((i) => i.name === 'swarm-voice').action, 'update');
  assert.ok(fs.existsSync(path.join(dest, 'swarm-voice', 'stale.md')), 'check mode does not write');
  const r = installSkills({ dest });
  assert.equal(r.items.find((i) => i.name === 'swarm-voice').action, 'update');
  assert.equal(r.items.find((i) => i.name === 'swarm-brain').action, 'newer-installed');
  assert.ok(!fs.existsSync(path.join(dest, 'swarm-voice', 'stale.md')), 'an update replaces the whole folder');
  assert.match(fs.readFileSync(path.join(dest, 'swarm-brain', 'SKILL.md'), 'utf8'), /9\.0\.0/);
  assert.equal(installSkills({ dest, force: true }).items.find((i) => i.name === 'swarm-brain').action, 'reinstalled');
});
