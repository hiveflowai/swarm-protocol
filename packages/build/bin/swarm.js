#!/usr/bin/env node
// swarm — the Swarm Protocol command line.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { doctor, appSkillFromUrl, writeSkill, toolsFromOpenAPI, proposeApi } from '../src/index.js';
import { installSkills } from '../src/skills-install.js';
import { SkillLibrary, loadSkillDir } from '@swarmprotocol/skills';
import { runConformance, reportMarkdown } from '@swarmprotocol/conformance';
import { createLLM } from '@swarmprotocol/llm';

const HELP = `swarm — Swarm Protocol tools

  swarm doctor <url> [--token T]                 what the app has and what is missing, in build order
  swarm skill <url> [--token T] [--out dir]      generate the app skill (SKILL.md + api/mcp/ui/voice)
  swarm validate <dir>                           validate every SKILL.md under dir
  swarm skills install [--dir D] [--check] [--force]
                                                 install or update the protocol skills for coding agents
                                                 (default dir: .claude/skills)
  swarm openapi-to-tools <openapi.json>          list the tools an existing API becomes
  swarm propose-api <src> [--provider P]         draft an OpenAPI for an app without API (uses an LLM)
  swarm conformance <url> --token T --cookie C [--approver-token T2] [--other-cookie C2] [--out report.md]
                                                 run the functional checklist against a live app
Tokens can also come from SWARM_TOKEN, SWARM_COOKIE, SWARM_APPROVER_TOKEN, SWARM_OTHER_COOKIE.`;

const { values: v, positionals: [cmd, arg, arg2] } = parseArgs({
  allowPositionals: true,
  options: { dir: { type: 'string' }, check: { type: 'boolean' }, force: { type: 'boolean' }, token: { type: 'string' }, out: { type: 'string' }, cookie: { type: 'string' }, 'approver-token': { type: 'string' }, 'other-cookie': { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
});
const token = v.token || process.env.SWARM_TOKEN;
const die = (m) => { console.error(m); process.exit(2); };

try {
  if (!cmd || v.help) { console.log(HELP); process.exit(0); }
  if (cmd === 'doctor') {
    if (!arg) die('swarm doctor <url>');
    const r = await doctor(arg, { token });
    if (v.json) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`Swarm doctor: ${r.url}\n`);
      for (const s of r.steps) console.log(`${s.have ? '✓' : '✗'} ${s.title.padEnd(62)} ${s.detail}${s.next ? `\n    → ${s.next}` : ''}`);
      console.log(`\nNext: ${r.next}`);
    }
    process.exit(r.missing.length ? 1 : 0);
  }
  if (cmd === 'skill') {
    if (!arg) die('swarm skill <url> [--out dir]');
    const s = await appSkillFromUrl(arg, { token });
    if (!s.check.ok) die(`generated skill is invalid: ${s.check.errors.join('; ')}`);
    if (v.out) console.log(`wrote ${writeSkill(s, v.out)}`);
    else console.log(s.text);
    process.exit(0);
  }
  if (cmd === 'skills') {
    if (arg !== 'install') die('swarm skills install [--dir D] [--check] [--force]');
    void arg2;
    const r = installSkills({ dest: v.dir, check: v.check, force: v.force });
    if (v.json) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`Swarm Protocol skills → ${r.dest}${v.check ? ' (check only)' : ''}\n`);
      const mark = { install: '+', update: '↑', current: '=', 'newer-installed': '!', reinstalled: '↻' };
      for (const i of r.items) console.log(`${mark[i.action]} ${i.name.padEnd(20)} ${i.installed ? `${i.installed} → ` : ''}${i.available}  ${i.action}`);
    }
    const pending = r.items.some((i) => i.action === 'install' || i.action === 'update');
    process.exit(v.check && pending ? 1 : 0);
  }
  if (cmd === 'validate') {
    const dir = arg || 'skills';
    const lib = new SkillLibrary({ strict: false });
    const r = lib.loadAll(dir);
    let bad = r.problems.length;
    for (const p of r.problems) console.log(`✗ ${p.dir}: ${p.error}`);
    for (const s of lib.skills.values()) {
      const c = s.check;
      console.log(`${c.ok ? '✓' : '✗'} ${s.name} (~${s.tokens} tokens)${c.errors.map((e) => `\n    error: ${e}`).join('')}${c.warnings.map((w) => `\n    warning: ${w}`).join('')}`);
      if (!c.ok) bad += 1;
    }
    console.log(`\n${lib.skills.size} skills, ${bad} with errors`);
    process.exit(bad ? 1 : 0);
  }
  if (cmd === 'openapi-to-tools') {
    if (!arg) die('swarm openapi-to-tools <openapi.json>');
    const tools = toolsFromOpenAPI(JSON.parse(fs.readFileSync(arg, 'utf8')));
    for (const t of tools) console.log(`${t.name.padEnd(36)} ${t.level.padEnd(9)} ${t.tags.join(',').padEnd(10)} ${t.description.slice(0, 80)}`);
    console.log(`\n${tools.length} tools. In code: createSwarmApp({ tools: toolsFromOpenAPI(spec, { baseUrl, headers }) })`);
    process.exit(0);
  }
  if (cmd === 'propose-api') {
    if (!arg) die('swarm propose-api <src dir>');
    const spec = await proposeApi(path.resolve(arg), { llm: createLLM({ provider: v.provider, model: v.model }) });
    const out = v.out || 'openapi.proposed.json';
    fs.writeFileSync(out, JSON.stringify(spec, null, 2));
    console.log(`wrote ${out} with ${Object.keys(spec.paths || {}).length} paths — review it before building`);
    process.exit(0);
  }
  if (cmd === 'conformance') {
    if (!arg) die('swarm conformance <url> --token T --cookie C');
    const cookie = v.cookie || process.env.SWARM_COOKIE;
    if (!token || !cookie) die('needs --token (agent) and --cookie (a signed-in browser session)');
    const other = v['other-cookie'] || process.env.SWARM_OTHER_COOKIE;
    const r = await runConformance({ base: arg, agentToken: token, approverToken: v['approver-token'] || process.env.SWARM_APPROVER_TOKEN, session: { cookie }, otherSession: other ? { cookie: other } : undefined, log: (l) => console.log(l) });
    const md = reportMarkdown(r);
    if (v.out) { fs.writeFileSync(v.out, md); fs.writeFileSync(v.out.replace(/\.md$/, '') + '.json', JSON.stringify(r, null, 2)); console.log(`\nreport: ${v.out}`); }
    console.log(`\n${r.verdict.toUpperCase()} — pass ${r.summary.pass}, fail ${r.summary.fail} (must ${r.summary.mustFail}), manual ${r.summary.manual}`);
    process.exit(r.summary.mustFail ? 1 : 0);
  }
  die(`unknown command ${cmd}\n\n${HELP}`);
} catch (e) { die(`swarm ${cmd}: ${e.message}`); }
