// Bundles the voice SDKs into web/vendor as ES modules, so the page has no build step.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const root = new URL('../../../', import.meta.url).pathname;
const out = new URL('../web/vendor/', import.meta.url).pathname;
fs.mkdirSync(out, { recursive: true });
for (const [entry, file] of [['@vapi-ai/web', 'vapi.js'], ['@elevenlabs/client', 'elevenlabs.js']]) {
  const stub = `${out}.entry-${file}`;
  fs.writeFileSync(stub, entry === '@vapi-ai/web' ? `import V from '${entry}'; export default (V && V.default) || V;` : `export * from '${entry}';`);
  try { execFileSync(`${root}node_modules/.bin/esbuild`, [stub, '--bundle', '--format=esm', '--minify', '--log-level=warning', '--platform=browser', `--outfile=${out}${file}`], { stdio: 'inherit', cwd: root }); }
  finally { fs.rmSync(stub, { force: true }); }
}
console.log('vendor: web/vendor/vapi.js, web/vendor/elevenlabs.js');
