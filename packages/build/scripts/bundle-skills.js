// Runs on `npm pack` / `npm publish`: copies the repo's protocol skills into this package so
// `swarm skills install` works from npm. `--clean` removes the copy afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(pkg, 'skills');
fs.rmSync(target, { recursive: true, force: true });
if (!process.argv.includes('--clean')) {
  fs.cpSync(path.join(pkg, '..', '..', 'skills'), target, { recursive: true });
  console.log(`bundle-skills: ${fs.readdirSync(target).length} skills copied`);
}
