// swarm-build: find what an app is missing and build it, in order: API → MCP → UI → permissions →
// voice → skill. Each step is a probe plus a generator.
import fs from 'node:fs';
import path from 'node:path';
import { defineTool, UI_VERBS, slugish } from './util.js';
import { renderSkill, validateSkill } from '@hiveflow/swarm-skills';

const get = async (url, headers = {}) => {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, ok: r.ok, json, text, headers: r.headers };
  } catch (e) { return { status: 0, ok: false, error: e.message }; }
};
const rpc = async (base, token, method, params) => {
  try {
    const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(8000) });
    const t = await r.text();
    const json = t.startsWith('event:') || t.startsWith('data:') ? JSON.parse(t.split('\n').find((l) => l.startsWith('data:')).slice(5)) : JSON.parse(t);
    return { status: r.status, json };
  } catch (e) { return { status: 0, error: e.message }; }
};

/**
 * Probes a running app and says what it has and what is missing, in build order.
 * Works on any web app: a plain site, an app with an API, an MCP server, or a full Swarm app.
 */
export async function doctor(url, { token } = {}) {
  const base = url.replace(/\/$/, '');
  const steps = [];
  const add = (id, title, have, detail, next) => steps.push({ id, title, have, detail, next: have ? null : next });
  const home = await get(base);
  add('reach', 'The app answers', home.status > 0, home.error || `HTTP ${home.status}`, 'start the app or check the URL');
  const manifest = await get(`${base}/.well-known/swarm-app.json`);
  const m = manifest.ok ? manifest.json : null;
  const openapi = (await get(`${base}/api/openapi.json`)).json || (await get(`${base}/openapi.json`)).json || null;
  add('api', 'API described with OpenAPI', !!openapi?.paths, openapi ? `${Object.keys(openapi.paths || {}).length} paths` : 'no /api/openapi.json or /openapi.json',
    'describe the API in OpenAPI 3.1 (or let `swarm propose-api <src>` draft one from the code), then expose each operation as a tool');
  const noAuth = await rpc(base, null, 'ping', {});
  const mcpExists = noAuth.status === 401 || noAuth.status === 200;
  let tools = [];
  if (token && mcpExists) tools = (await rpc(base, token, 'tools/list', {})).json?.result?.tools || [];
  add('mcp', 'MCP endpoint (Streamable HTTP)', mcpExists, mcpExists ? `${noAuth.status === 401 ? 'asks for a token' : 'open (no auth!)'}${tools.length ? `, ${tools.length} tools` : ''}` : 'no /mcp',
    openapi ? 'wrap the API: `swarm openapi-to-tools openapi.json > tools.js` and serve them with createSwarmApp' : 'build the API first, then serve its tools with createSwarmApp');
  if (mcpExists && noAuth.status === 200) add('mcp-auth', 'MCP requires authentication', false, 'anyone can call it', 'require a bearer token or OAuth (createSwarmApp does)');
  add('manifest', 'Swarm manifest (/.well-known/swarm-app.json)', !!m, m ? `${m.name} ${m.protocol}` : 'missing', 'createSwarmApp publishes it; declare ui.sections');
  add('ui', 'UI control: sections, verbs and an open-screen channel', !!(m?.ui?.sections?.length && UI_VERBS.every((v) => m.ui.verbs?.includes(v))), m?.ui ? `${m.ui.sections?.length || 0} sections` : 'no UI declared',
    'add @hiveflow/swarm-web to the page (startSwarmPage) and mark controls with data-swarm ids; declare sections');
  const perms = token ? (await rpc(base, token, 'tools/call', { name: 'permissions_list', arguments: {} })).json?.result : null;
  add('permissions', 'Permissions with the manita (ask / allow / deny, never by voice)', !!(m?.consent?.voiceBlacklist && (perms ? !perms.isError : true)), m?.consent ? 'declared' : 'missing',
    'tools get a level (free, write, sensitive, critical); delete/credentials/billing tags keep them away from the voice');
  add('voice', 'Voice', !!m?.voice?.providers?.length, m?.voice?.providers?.join(', ') || 'none', 'add voicePlugin with Vapi, ElevenLabs, OpenAI Realtime or the browser');
  const skillOk = m?.skill?.url ? (await get(m.skill.url.startsWith('http') ? m.skill.url : base + m.skill.url)).ok : false;
  add('skill', 'App skill for the LLM (SKILL.md + api/mcp/ui/voice references)', skillOk, m?.skill?.name || 'none', 'generate it: `swarm skill <url> --out skills/`');
  const missing = steps.filter((s) => !s.have);
  return { url: base, steps, missing: missing.map((s) => s.id), next: missing[0]?.next || 'Run `swarm conformance` to check it end to end.' };
}

/** OpenAPI 3.x → swarm tools that call the API (the fastest way to get MCP for an existing API). */
export function toolsFromOpenAPI(spec, { baseUrl, headers = () => ({}) } = {}) {
  const server = baseUrl || spec.servers?.[0]?.url || '';
  const out = [];
  for (const [p, ops] of Object.entries(spec.paths || {})) {
    for (const [method, op] of Object.entries(ops)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      const name = slugish(op.operationId || `${method}_${p}`).slice(0, 64);
      const params = [...(ops.parameters || []), ...(op.parameters || [])].filter((x) => x.in === 'path' || x.in === 'query');
      const body = op.requestBody?.content?.['application/json']?.schema;
      const properties = {};
      const required = [];
      for (const prm of params) { properties[prm.name] = { ...(prm.schema || { type: 'string' }), description: prm.description }; if (prm.required || prm.in === 'path') required.push(prm.name); }
      if (body?.type === 'object' && body.properties) { Object.assign(properties, body.properties); required.push(...(body.required || [])); }
      else if (body) { properties.body = body; if (op.requestBody.required) required.push('body'); }
      const level = op['x-swarm-level'] || (method === 'get' ? 'free' : method === 'delete' ? 'sensitive' : 'write');
      out.push(defineTool({
        name, level, tags: op['x-swarm-tags'] || (method === 'delete' ? ['delete'] : []),
        description: `${String(op.summary || op.description || '').trim()} (${method.toUpperCase()} ${p})`.trim().slice(0, 1000),
        input: { type: 'object', properties, ...(required.length ? { required: [...new Set(required)] } : {}) },
        handler: async (ctx, a) => {
          let url = server + p.replace(/\{([^}]+)\}/g, (_, k) => encodeURIComponent(a[k]));
          const q = new URLSearchParams();
          for (const prm of params) if (prm.in === 'query' && a[prm.name] !== undefined) q.set(prm.name, a[prm.name]);
          if ([...q].length) url += `?${q}`;
          const payload = body ? (body.type === 'object' ? Object.fromEntries(Object.entries(a).filter(([k]) => !params.some((x) => x.name === k))) : a.body) : undefined;
          const r = await fetch(url, { method: method.toUpperCase(), headers: { 'content-type': 'application/json', ...(await headers(ctx)) }, body: payload === undefined ? undefined : JSON.stringify(payload) });
          const t = await r.text();
          if (!r.ok) throw Object.assign(new Error(`API ${r.status}: ${t.slice(0, 200)}`), { status: r.status >= 500 ? 502 : 400, code: 'api_error', expose: true });
          try { return JSON.parse(t); } catch { return t; }
        },
      }));
    }
  }
  return out;
}

/**
 * The app skill: one SKILL.md that tells an LLM how to use this app, with references for the API,
 * MCP, UI and voice. Built from the live manifest + tools list (or from objects you pass).
 */
export function appSkill({ manifest, tools = [], name } = {}) {
  const skillName = name || `app-${slugish(manifest.name).replace(/_/g, '-')}`.slice(0, 64);
  const levels = { free: [], write: [], sensitive: [], critical: [] };
  for (const t of tools) (levels[t._meta?.['swarm/level'] || t.level || 'write'] ||= []).push(t);
  const appTools = tools.filter((t) => !/^(ui_|approval|approvals_|permission|audit_log|app_manifest|whoami|skill)/.test(t.name));
  const sections = manifest.ui?.sections || [];
  const desc = `Use ${manifest.name} for the user: ${manifest.description || 'its data and screens'}. Read this before calling its tools, moving its screen or talking to it by voice.`.slice(0, 1024);
  const body = `# ${manifest.name}

${manifest.description || ''}

## Start here
1. Call \`app_manifest\` (or read references/mcp.md) to see the screens and rules.
2. Data changes go through the app's tools; the \`ui_*\` tools only move the user's open screen.
3. Delicate actions show a permission card to the person. Wait for it; never try to approve it yourself.
4. Never by voice: ${(manifest.consent?.voiceBlacklist || []).join(', ')}.

## What you can do
${appTools.slice(0, 40).map((t) => `- \`${t.name}\`: ${String(t.description).split('\n')[0].slice(0, 140)}`).join('\n') || '- (no app tools yet)'}${appTools.length > 40 ? `\n- …and ${appTools.length - 40} more in references/mcp.md` : ''}

## Screens
${sections.map((s) => `- \`${s.id}\`: ${s.label}${s.description ? ` — ${s.description}` : ''}`).join('\n') || '- (none declared)'}

## References
- [API](references/api.md): REST endpoints, auth and errors.
- [MCP](references/mcp.md): connecting, every tool with its level.
- [UI](references/ui.md): moving the user's screen with ui_* verbs.
- [Voice](references/voice.md): what the voice can and cannot do.
`;
  const toolLine = (t) => `### \`${t.name}\` (${t._meta?.['swarm/level'] || t.level || 'write'})\n${t.description}\n\n\`\`\`json\n${JSON.stringify(t.inputSchema || t.input || {}, null, 1)}\n\`\`\`\n`;
  const files = {
    'references/api.md': `# ${manifest.name} API\n\nEvery tool is also \`POST ${manifest.api?.base || '/api/tools'}/<tool>\` with the same JSON arguments. OpenAPI: ${manifest.api?.openapi || '/api/openapi.json'}.\n\n## Auth\n- Browser: the app's session cookie (same-origin requests only).\n- Agents and hubs: \`Authorization: Bearer <token>\`. A token can be marked "may approve permissions" by the person; agents never get that.\n- Optional headers: \`swarm-actor: voice|agent|user\`, \`swarm-agent: <name>\`.\n\n## Errors\n| HTTP | code | meaning |\n|---|---|---|\n| 400 | invalid_input | arguments do not match the schema |\n| 401 | unauthenticated | sign in or send a token |\n| 403 | permission_denied | the person said no |\n| 403 | not_by_voice | delete, credentials and billing are never done by voice |\n| 403 | no_screen_to_approve | delicate action and nobody can approve it now |\n| 409 | no_screen | the app is not open on the user's screen |\n| 429 | rate_limited | slow down |\n`,
    'references/mcp.md': `# ${manifest.name} over MCP\n\nURL: \`${manifest.mcp?.url || '/mcp'}\` (Streamable HTTP, stateless). Auth: ${(manifest.mcp?.auth || ['bearer']).join(' or ')}.\n\n## Tools by level\n${Object.entries(levels).map(([lv, ts]) => `- **${lv}** (${{ free: 'runs at once', write: 'allowed by default, can be set to ask', sensitive: 'asks the person', critical: 'asks every time, click only' }[lv]}): ${ts.map((t) => `\`${t.name}\``).join(', ') || '—'}`).join('\n')}\n\n## Every tool\n${tools.map(toolLine).join('\n')}`,
    'references/ui.md': `# Moving the screen of ${manifest.name}\n\nThe \`ui_*\` tools act on the screen the person has open (the one used last, or \`device\`). If the app is not open you get \`no_screen\`: ask them to open it.\n\n| Verb | Use |\n|---|---|\n| \`ui_state\` | what is on screen: section, panels, controls with ids |\n| \`ui_open\` | open a section${sections.length ? ` (${sections.map((s) => s.id).join(', ')})` : ''} |\n| \`ui_set\` | type or choose a value in a control (id from ui_state) |\n| \`ui_click\` | press a button; delicate ones ask the person first |\n| \`ui_scroll\` | top, bottom or a control |\n| \`ui_highlight\` | point something out with a short text |\n| \`ui_notify\` | a short message on screen |\n\nRules: call \`ui_state\` before \`ui_set\`/\`ui_click\`; passwords, keys and the permission card can never be touched; an agent connected from outside needs the person's permission (\`ui_remote\`) the first time.\n${manifest.ui?.ops?.length ? `\nExtra verbs of this app: ${manifest.ui.ops.join(', ')}.\n` : ''}`,
    'references/voice.md': `# Voice in ${manifest.name}\n\nProviders: ${(manifest.voice?.providers || ['browser']).join(', ')}. ${manifest.voice?.hint || ''}\n\n- The voice uses the same tools, as actor \`voice\`.\n- Never by voice: ${(manifest.consent?.voiceBlacklist || []).join(', ')}. Say it must be done on screen.\n- Delicate actions show the card: say "te pido permiso en la pantalla" and wait.\n- Messages can arrive while speaking: RESULTADO, AVANCE, RESPUESTA, PERMISO. Finish the sentence, then tell them in order.\n- Slow tools answer "working on it" first; the result arrives later as RESULTADO.\n`,
  };
  const frontmatter = { name: skillName, description: desc, license: 'Apache-2.0', metadata: { 'swarm.kind': 'app', 'swarm.version': String(manifest.version || '0.1.0').replace(/^(\d+\.\d+)$/, '$1.0'), 'swarm.protocol': String(manifest.protocol || 'swarm/0.1').replace(/^swarm\//, ''), 'swarm.applies-to': 'agents,voice', 'swarm.generated': 'swarm-build' } };
  const check = validateSkill({ dirName: skillName, frontmatter, body, files: Object.keys(files) });
  return { name: skillName, frontmatter, body, files, text: renderSkill({ frontmatter, body }), check };
}

export async function appSkillFromUrl(url, { token, name } = {}) {
  const base = url.replace(/\/$/, '');
  const m = await get(`${base}/.well-known/swarm-app.json`);
  if (!m.ok) throw new Error(`no manifest at ${base}/.well-known/swarm-app.json — run swarm doctor`);
  let tools = [];
  if (token) tools = (await rpc(base, token, 'tools/list', {})).json?.result?.tools || [];
  return appSkill({ manifest: m.json, tools, name });
}

export function writeSkill(skill, root) {
  const dir = path.join(root, skill.name);
  fs.mkdirSync(path.join(dir, 'references'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), skill.text);
  for (const [f, c] of Object.entries(skill.files)) fs.writeFileSync(path.join(dir, f), c);
  return dir;
}

/** Asks an LLM to propose an API (OpenAPI 3.1) for an app that has none, from its source files. */
export async function proposeApi(srcDir, { llm, maxChars = 120_000 } = {}) {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (/^(\.|node_modules|dist|build|coverage)/.test(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(m?[jt]sx?|py|rb|go|html)$/.test(e.name)) files.push(p); } };
  walk(srcDir);
  let corpus = '';
  for (const f of files) { const t = fs.readFileSync(f, 'utf8'); if (corpus.length + t.length > maxChars) break; corpus += `\n=== ${path.relative(srcDir, f)} ===\n${t}`; }
  const prompt = `You are designing the API that lets AI agents and a voice assistant use this app. Read the code and propose an OpenAPI 3.1 document: one operation per thing a person can do in the app (operationId in snake_case, summary written for an LLM, JSON request bodies). Mark each operation with x-swarm-level (free for reads, write, sensitive for things that affect others or cost money, critical for money movement or irreversible deletes) and x-swarm-tags (delete, credentials, billing where they apply). Answer with only the JSON.\n\n${corpus}`;
  const r = await llm.turn({ messages: [{ role: 'user', text: prompt }], tools: [] });
  const m = /\{[\s\S]*\}/.exec(r.text || '');
  if (!m) throw new Error('the model did not return JSON');
  return JSON.parse(m[0]);
}
