// Runs the functional checklist against a live Swarm app and writes a report.
// It only performs harmless actions: permission checks use a test control key (ui:swarm-conformance)
// so no real data changes, and the never-by-voice check is refused before any handler runs.
// Still: point it at a test organization, not production data.
import fs from 'node:fs';
import { validate, UI_VERBS } from '@swarmprotocol/core';
import manifestSchema from '@swarmprotocol/core/schemas/app-manifest.schema.json' with { type: 'json' };

const here = new URL('..', import.meta.url);
export const checklist = JSON.parse(fs.readFileSync(new URL('checklist.json', here), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUILTIN = ['app_manifest', 'whoami', ...UI_VERBS.map((v) => `ui_${v}`), 'approvals_pending', 'approval_decide', 'permissions_list', 'permission_set', 'audit_log'];

/** Minimal valid arguments from a JSON schema (for checks that are refused before running). */
export function sampleArgs(schema = {}) {
  const out = {};
  for (const k of schema.required || []) {
    const p = schema.properties?.[k] || {};
    const t = Array.isArray(p.type) ? p.type[0] : p.type;
    if (p.enum) out[k] = p.enum[0];
    else if (t === 'number' || t === 'integer') out[k] = p.minimum ?? 1;
    else if (t === 'boolean') out[k] = false;
    else if (t === 'array') out[k] = [];
    else if (t === 'object') out[k] = sampleArgs(p);
    else out[k] = p.pattern ? 'swarm-conformance' : 'swarm-conformance';
  }
  return out;
}

class Screen {
  constructor(base, headers) { this.base = base; this.headers = headers; this.events = []; this.onApproval = null; this.onUi = null; this.ctrl = new AbortController(); }
  async open() {
    const r = await fetch(`${this.base}/swarm/events?device=web&label=conformance`, { headers: { ...this.headers, 'x-swarm': '1' }, signal: this.ctrl.signal });
    if (!r.ok) throw new Error(`events HTTP ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let ready;
    const isReady = new Promise((ok) => { ready = ok; });
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
            buf = buf.slice(i + 2);
            if (!line) continue;
            const ev = JSON.parse(line.slice(6));
            this.events.push(ev);
            if (ev.type === 'ready') { this.screenId = ev.screenId; ready(); }
            if (ev.type === 'approval' && this.onApproval) {
              const d = await this.onApproval(ev);
              if (d) await this.post(`/swarm/approvals/${encodeURIComponent(ev.id)}`, { decision: d, via: 'click' });
            }
            if (ev.type === 'ui') {
              const res = this.onUi ? await this.onUi(ev) : { ok: true, conformance: true };
              await this.post(`/swarm/ui/${encodeURIComponent(ev.id)}`, res);
            }
          }
        }
      } catch { /* closed */ }
    })();
    await Promise.race([isReady, sleep(5000).then(() => { throw new Error('screen did not get ready'); })]);
    await this.post('/swarm/screen/active', { screenId: this.screenId });
    return this;
  }
  post(path, body) { return fetch(this.base + path, { method: 'POST', headers: { ...this.headers, 'x-swarm': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  close() { this.ctrl.abort(); }
}

/**
 * @param {object} o
 * @param {string} o.base app URL
 * @param {string} o.agentToken a token for an agent (not approver)
 * @param {Record<string,string>} o.session headers of a signed-in browser session (e.g. { cookie })
 * @param {Record<string,string>} [o.otherSession] headers of another user of the same organization
 * @param {string} [o.approverToken] a token marked "may approve"
 * @param {number} [o.repeat=20] ui_state calls for U6 (several instances)
 * @param {(line:string)=>void} [o.log]
 */
export async function runConformance(o) {
  const base = o.base.replace(/\/$/, '');
  const results = new Map(checklist.items.map((i) => [i.id, { ...i, status: i.auto ? 'skip' : 'manual', detail: i.auto ? 'not run' : 'check by hand' }]));
  const set = (id, ok, detail = '') => { const r = results.get(id); r.status = ok === null ? 'skip' : ok ? 'pass' : 'fail'; r.detail = String(detail).slice(0, 300); o.log?.(`${r.status.toUpperCase().padEnd(4)} ${id} ${r.title}${detail ? ` — ${r.detail}` : ''}`); };
  const guard = async (id, fn) => { try { await fn(); } catch (e) { set(id, false, `error: ${e.message}`); } };
  const S = { ...o.session };
  const json = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return { raw: t }; } };
  const rpc = async (method, params, token = o.agentToken) => json(await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }));
  const rest = (path, { method = 'POST', body, headers = {} } = {}) => fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-swarm': '1', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ask = (headers, body) => rest('/swarm/approvals/request', { headers, body });
  const key = `ui:swarm-conformance-${Date.now().toString(36)}`;

  let manifest = null;
  let tools = [];
  await guard('M1', async () => {
    const r = await fetch(`${base}/.well-known/swarm-app.json`);
    manifest = r.ok ? await r.json() : null;
    const errs = manifest ? validate(manifestSchema, manifest) : ['not found'];
    set('M1', r.ok && !errs.length, errs.join('; '));
  });
  await guard('M2', async () => {
    const ok = manifest?.ui?.sections?.length > 0 && UI_VERBS.every((v) => manifest.ui.verbs.includes(v)) && ['delete', 'credentials', 'billing'].every((b) => manifest.consent?.voiceBlacklist?.includes(b));
    set('M2', !!ok, ok ? `${manifest.ui.sections.length} sections` : 'missing sections, verbs or blacklist');
  });
  await guard('M3', async () => {
    if (!manifest?.skill?.url) return set('M3', false, 'manifest has no skill');
    const r = await fetch(manifest.skill.url.startsWith('http') ? manifest.skill.url : base + manifest.skill.url);
    const s = await json(r);
    const need = ['references/api.md', 'references/mcp.md', 'references/ui.md', 'references/voice.md'];
    const missing = need.filter((f) => !s.files?.includes(f));
    set('M3', r.ok && /^---\nname: /.test(s.content || '') && !missing.length, missing.length ? `missing ${missing.join(', ')}` : s.name);
  });
  await guard('P1', async () => { const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' }); set('P1', r.status === 401, `HTTP ${r.status}`); });
  await guard('P2', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'swarm-conformance', version: '0.1.0' } });
    const list = await rpc('tools/list', {});
    const ping = await rpc('ping', {});
    tools = list.result?.tools || [];
    set('P2', !!init.result?.protocolVersion && tools.length > 0 && !!ping.result, `${tools.length} tools`);
  });
  await guard('P3', async () => {
    const bad = tools.filter((t) => !t.description || t.inputSchema?.type !== 'object').map((t) => t.name);
    set('P3', tools.length > 0 && !bad.length, bad.length ? `bad: ${bad.join(', ')}` : '');
  });
  await guard('P4', async () => { const names = new Set(tools.map((t) => t.name)); const miss = BUILTIN.filter((n) => !names.has(n)); set('P4', !miss.length, miss.length ? `missing ${miss.join(', ')}` : ''); });
  await guard('P5', async () => {
    const t = tools.find((x) => x.inputSchema?.required?.length);
    if (!t) return set('P5', null, 'no tool with required arguments');
    const r = await rpc('tools/call', { name: t.name, arguments: {} });
    set('P5', r.result?.isError === true, `${t.name}: ${r.error ? 'protocol error' : 'isError result'}`);
  });
  await guard('P6', async () => {
    const a = await fetch(`${base}/.well-known/oauth-authorization-server`);
    const p = await fetch(`${base}/.well-known/oauth-protected-resource`);
    const m = a.ok ? await a.json() : {};
    set('P6', a.ok && p.ok && m.code_challenge_methods_supported?.includes('S256') && !!m.registration_endpoint, a.ok ? '' : 'no OAuth metadata');
  });
  await guard('A1', async () => {
    const r = await fetch(`${base}/api/openapi.json`);
    const spec = r.ok ? await r.json() : {};
    const miss = tools.filter((t) => !spec.paths?.[`/api/tools/${t.name}`]?.post).map((t) => t.name);
    set('A1', r.ok && /^3\.1/.test(spec.openapi || '') && !miss.length, miss.length ? `not in OpenAPI: ${miss.slice(0, 5).join(', ')}` : `${Object.keys(spec.paths || {}).length} paths`);
  });
  await guard('A2', async () => {
    const r = await fetch(`${base}/api/tools/whoami`, { method: 'POST', headers: { ...S, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
    set('A2', r.status === 403, `HTTP ${r.status}`);
  });
  const agent = { authorization: `Bearer ${o.agentToken}` };
  await guard('S1', async () => {
    const r = await ask(agent, { key, level: 'sensitive', label: 'Swarm conformance test' });
    const b = await json(r);
    set('S1', r.status === 403 && b.code === 'no_screen_to_approve', `HTTP ${r.status} ${b.code || ''}`);
  });
  await guard('U1', async () => {
    const r = await rest('/api/tools/ui_open', { headers: { ...S, 'swarm-actor': 'voice' }, body: { section: manifest?.ui?.sections?.[0]?.id || 'home' } });
    set('U1', r.status === 409, `HTTP ${r.status}`);
  });

  let screen = null;
  try {
    screen = await new Screen(base, S).open();
    await guard('S2', async () => {
      let seen = null;
      screen.onApproval = (ev) => { seen = ev; return 'once'; };
      const r = await ask(agent, { key, level: 'sensitive', label: 'Swarm conformance test', summary: 'conformance' });
      const b = await json(r);
      set('S2', r.ok && b.decision === 'once' && seen?.actor === 'agent', `${b.decision || b.code} card=${!!seen}`);
    });
    await guard('S3', async () => {
      screen.onApproval = () => 'deny';
      const r = await ask(agent, { key, level: 'sensitive', label: 'Swarm conformance test' });
      const b = await json(r);
      set('S3', r.status === 403 && b.code === 'permission_denied', `HTTP ${r.status} ${b.code || ''}`);
    });
    await guard('S4', async () => {
      let refused = null;
      screen.onApproval = async (ev) => {
        const r = await rpc('tools/call', { name: 'approval_decide', arguments: { id: ev.id, decision: 'once' } });
        refused = r.result?.isError === true;
        return 'deny';
      };
      await ask(agent, { key, level: 'sensitive', label: 'Swarm conformance test' });
      set('S4', refused === true, refused ? 'agent refused' : 'agent could approve');
    });
    await guard('S6', async () => {
      let ev = null;
      let hub = null;
      screen.onApproval = async (e) => {
        ev = e;
        if (o.approverToken) {
          const r = await rpc('tools/call', { name: 'approval_decide', arguments: { id: e.id, decision: 'once', via: 'click' } }, o.approverToken);
          hub = r.result?.isError === true;
        }
        return 'deny';
      };
      await ask(agent, { key: `${key}-critical`, level: 'critical', label: 'Swarm conformance critical test' });
      set('S6', ev?.canAllowAlways === false && hub !== false, `canAllowAlways=${ev?.canAllowAlways}${o.approverToken ? ` hubRefused=${hub}` : ' (no approver token: hub part skipped)'}`);
    });
    await guard('S7', async () => {
      let cards = 0;
      screen.onApproval = () => { cards += 1; return 'always'; };
      await ask(agent, { key, level: 'sensitive', label: 'Swarm conformance test' });
      const again = await json(await ask(agent, { key, level: 'sensitive', label: 'Swarm conformance test' }));
      const reset = await rest(`/swarm/permissions/${encodeURIComponent(key)}`, { method: 'PUT', headers: S, body: { value: 'ask' } });
      set('S7', cards === 1 && again.decision === 'allow' && reset.ok, `cards=${cards} second=${again.decision} reset=${reset.status}`);
    });
    await guard('S5', async () => {
      const del = tools.find((t) => (t._meta?.['swarm/tags'] || []).includes('delete'));
      if (!del) return set('S5', null, 'no delete-tagged tool to check');
      const r = await rest(`/api/tools/${del.name}`, { headers: { ...S, 'swarm-actor': 'voice' }, body: sampleArgs(del.inputSchema) });
      const b = await json(r);
      set('S5', r.status === 403 && b.code === 'not_by_voice', `${del.name}: HTTP ${r.status} ${b.code || ''}`);
    });
    await guard('U2', async () => {
      const section = manifest?.ui?.sections?.[0]?.id || 'home';
      let got = null;
      screen.onUi = (ev) => { got = ev; return { ok: true, section: ev.args.section }; };
      const r = await rest('/api/tools/ui_open', { headers: { ...S, 'swarm-actor': 'voice' }, body: { section } });
      const b = await json(r);
      set('U2', r.ok && b.section === section && got?.op === 'open' && got?.actor === 'voice', `HTTP ${r.status}`);
    });
    await guard('U3', async () => {
      if (!o.otherSession) return set('U3', null, 'no second user session given');
      let forged = null;
      screen.onUi = async (ev) => {
        const r = await fetch(`${base}/swarm/ui/${encodeURIComponent(ev.id)}`, { method: 'POST', headers: { ...o.otherSession, 'x-swarm': '1', 'content-type': 'application/json' }, body: '{"ok":true,"forged":true}' });
        forged = r.status;
        return { ok: true };
      };
      const r = await json(await rest('/api/tools/ui_notify', { headers: { ...S, 'swarm-actor': 'voice' }, body: { text: 'Swarm conformance' } }));
      set('U3', forged === 404 && !r.forged, `other user got HTTP ${forged}`);
    });
    await guard('U6', async () => {
      // On serverless or replicas each request may land on another instance; only shared state
      // (createSwarmApp({ shared, store })) lets all of them find this screen and its answers.
      const n = Math.max(2, Number(o.repeat) || 20);
      screen.onUi = () => ({ ok: true, conformance: true });
      screen.onApproval = () => 'once';
      let ui = 0;
      let cards = 0;
      const misses = {};
      for (let i = 0; i < n; i++) {
        const r = await rest('/api/tools/ui_state', { headers: { ...S, 'swarm-actor': 'voice' }, body: {} });
        if (r.ok) ui += 1;
        else { const b = await json(r); misses[b.code || r.status] = (misses[b.code || r.status] || 0) + 1; }
      }
      for (let i = 0; i < 4; i++) {
        const r = await ask(agent, { key: `${key}-instances`, level: 'sensitive', label: 'Swarm conformance test' });
        const b = await json(r);
        if (r.ok && b.decision === 'once') cards += 1;
        else misses[b.code || r.status] = (misses[b.code || r.status] || 0) + 1;
      }
      const miss = Object.entries(misses).map(([k, v]) => `${k}×${v}`).join(' ');
      set('U6', ui === n && cards === 4, `ui ${ui}/${n}, approvals ${cards}/4${miss ? ` (${miss}): use shared state for several instances` : ''}`);
    });
  } catch (e) {
    for (const id of ['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'U2', 'U3', 'U6']) if (results.get(id).status === 'skip') set(id, false, `screen: ${e.message}`);
  } finally { screen?.close(); }

  await guard('L1', async () => {
    const list = await json(await fetch(`${base}/swarm/audit?limit=200`, { headers: { ...S, 'x-swarm': '1' } }));
    const ok = Array.isArray(list) && list.some((e) => e.kind === 'permission' && e.actor === 'agent') && list.some((e) => e.actor === 'voice');
    set('L1', ok, Array.isArray(list) ? `${list.length} entries` : 'no audit');
  });
  await guard('L2', async () => { const v = await json(await fetch(`${base}/swarm/audit/verify`, { headers: { ...S, 'x-swarm': '1' } })); set('L2', v.ok === true, JSON.stringify(v).slice(0, 120)); });
  await guard('V1', async () => {
    const r = await fetch(`${base}/swarm/voice/config`, { headers: { ...S, 'x-swarm': '1' } });
    if (r.status === 404) return set('V1', null, 'no voice plugin');
    const c = await json(r);
    const bad = (c.tools || []).filter((t) => { const full = tools.find((x) => x.name === t.name); return (full?._meta?.['swarm/tags'] || []).some((x) => ['delete', 'credentials', 'billing'].includes(x)); });
    set('V1', r.ok && c.providers?.length > 0 && !bad.length, bad.length ? `voice gets ${bad.map((t) => t.name).join(', ')}` : `providers: ${(c.providers || []).map((p) => p.id).join(', ')}`);
  });
  await guard('V2', async () => {
    const r = await rest('/swarm/voice/session', { headers: S, body: { provider: 'browser' } });
    if (r.status === 404) return set('V2', null, 'no voice plugin');
    const s = await json(r);
    const u = await json(await rest('/swarm/voice/usage', { headers: S, body: { session: s.session, seconds: 1, end: true } }));
    const leaked = /sk-|xi-api|apiKey/i.test(JSON.stringify(s));
    set('V2', r.ok && typeof u.seconds === 'number' && !leaked, leaked ? 'a key reached the browser' : `metered ${u.seconds}s`);
  });
  await guard('B1', async () => {
    if (!tools.some((t) => t.name === 'brain_write')) return set('B1', null, 'no brain');
    if (!o.otherSession) return set('B1', null, 'no second user session given');
    const slug = `swarm-conformance-${Date.now().toString(36)}`;
    await rest('/api/tools/brain_write', { headers: S, body: { slug, body: 'secreto conformance zx81', visibility: 'private' } });
    const other = await json(await rest('/api/tools/brain_search', { headers: o.otherSession, body: { q: 'zx81' } }));
    const mine = await json(await rest('/api/tools/brain_search', { headers: S, body: { q: 'zx81' } }));
    set('B1', Array.isArray(other) && !other.some((h) => h.slug === slug) && mine.some?.((h) => h.slug === slug), `other sees ${Array.isArray(other) ? other.length : '?'}`);
  });
  await guard('K1', async () => {
    if (!tools.some((t) => t.name === 'skills_list')) return set('K1', false, 'no skills_list tool');
    const r = await rpc('tools/call', { name: 'skills_list', arguments: {} });
    set('K1', r.result && !r.result.isError, r.result?.isError ? r.result.content?.[0]?.text : 'ok');
  });

  const items = [...results.values()];
  const count = (s, level) => items.filter((i) => i.status === s && (!level || i.level === level)).length;
  const mustFail = count('fail', 'must');
  const summary = { pass: count('pass'), fail: count('fail'), skip: count('skip'), manual: count('manual'), mustFail };
  return { app: manifest?.name || base, base, protocol: checklist.protocol, at: new Date().toISOString(), verdict: mustFail ? 'not conformant' : count('fail') ? 'conformant with warnings' : 'conformant', summary, items };
}

export function reportMarkdown(r) {
  const icon = { pass: '✅', fail: '❌', skip: '⏭️', manual: '✋' };
  const lines = [`# Swarm Protocol conformance: ${r.app}`, '', `- Protocol: ${r.protocol}`, `- URL: ${r.base}`, `- Date: ${r.at}`, `- **Verdict: ${r.verdict}**`, `- Pass ${r.summary.pass} · Fail ${r.summary.fail} (must: ${r.summary.mustFail}) · Skipped ${r.summary.skip} · Manual ${r.summary.manual}`, '', '| | ID | Level | Check | Detail |', '|---|---|---|---|---|'];
  for (const i of r.items) lines.push(`| ${icon[i.status]} | ${i.id} | ${i.level} | ${i.title} | ${String(i.detail || '').replace(/\|/g, '\\|')} |`);
  lines.push('', 'Manual items (✋) are checked by a person with the app open; tick them in this file when done.');
  return lines.join('\n');
}
