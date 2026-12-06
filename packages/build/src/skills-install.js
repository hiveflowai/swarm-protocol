// Install or update the Swarm Protocol skills (the spec, written as Agent Skills) into a project,
// so coding agents such as Claude Code learn the protocol from the version of the package installed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkillDir, SKILL_FILE } from '@swarmprotocol/skills';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Where the bundled skills live: inside the published package, or the repo root during development. */
export function bundledSkillsDir() {
  for (const dir of [path.join(HERE, '..', 'skills'), path.join(HERE, '..', '..', '..', 'skills')]) {
    if (fs.existsSync(dir) && fs.readdirSync(dir).some((d) => fs.existsSync(path.join(dir, d, SKILL_FILE)))) return dir;
  }
  throw new Error('bundled skills not found; reinstall @swarmprotocol/build');
}

/** Compare two semver strings ("0.1.0"); returns -1, 0 or 1. Prerelease tags are ignored. */
export function compareVersions(a, b) {
  const pa = String(a || '0').split('-')[0].split('.').map(Number);
  const pb = String(b || '0').split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name); const d = path.join(to, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

/**
 * @param {object} [o]
 * @param {string} [o.dest] target folder (default .claude/skills in the current directory)
 * @param {string} [o.from] source folder (default: the skills bundled with this package)
 * @param {boolean} [o.check] only report, write nothing
 * @param {boolean} [o.force] overwrite even when the installed copy is the same or newer
 * @returns {{ dest, items: { name, installed, available, action: 'install'|'update'|'current'|'newer-installed' }[] }}
 */
export function installSkills(o = {}) {
  const from = o.from || bundledSkillsDir();
  const dest = path.resolve(o.dest || path.join('.claude', 'skills'));
  const items = [];
  for (const name of fs.readdirSync(from).sort()) {
    const src = path.join(from, name);
    if (!fs.existsSync(path.join(src, SKILL_FILE))) continue;
    const available = loadSkillDir(src).version;
    const target = path.join(dest, name);
    const installed = fs.existsSync(path.join(target, SKILL_FILE)) ? loadSkillDir(target).version : null;
    const cmp = installed ? compareVersions(available, installed) : 1;
    const action = !installed ? 'install' : cmp > 0 ? 'update' : cmp === 0 ? 'current' : 'newer-installed';
    const write = !o.check && (action === 'install' || action === 'update' || o.force);
    if (write) { fs.rmSync(target, { recursive: true, force: true }); copyDir(src, target); }
    items.push({ name, installed, available, action: write && o.force && (action === 'current' || action === 'newer-installed') ? 'reinstalled' : action });
  }
  return { dest, from, items };
}
