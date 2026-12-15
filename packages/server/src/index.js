// createSwarmApp: one tool pipeline for MCP, REST and voice. Every call is validated, checked
// against the person's permissions (allow once / always / deny), run, and written to the audit log, whether it
// came from Claude over MCP, the voice in the browser, or a hub (an approver client the person trusts).
import {
  PROTOCOL, UI_VERBS, SwarmError, defineTool, assertValid, describeCall, normalizeActor, EventHub, SharedRuntime,
} from '@swarmprotocol/core';
import { Permissions, Audit, MemoryStore } from '@swarmprotocol/permissions';
import { Screens, UiRelay } from './relay.js';
import { handleRpc } from './mcp.js';
import { send, sendHtml, redirect, readBody, bearer, sameOrigin, originOf, errorBody, RateLimit } from './http.js';
import { errorPage } from './oauth.js';

export { Screens, UiRelay } from './relay.js';
export { handleRpc, SUPPORTED_VERSIONS } from './mcp.js';
export { OAuthServer } from './oauth.js';
export * from './http.js';

const ACTOR_HEADERS = ['swarm-actor'];
const AGENT_HEADERS = ['swarm-agent'];
const header = (req, names) => names.map((n) => req.headers[n]).find((v) => v);

/**
 * @param {object} o
 * @param {string} o.name app name
 * @param {string} [o.version]
 * @param {string} [o.description]
 * @param {string} [o.instructions] what an agent should know first (MCP `instructions`)
 * @param {string} [o.publicUrl] e.g. https://app.example.com (used in the manifest and OAuth)
 * @param {object[]} [o.tools] defineTool() results
 * @param {(req) => Promise<object|null>|object|null} o.auth the app's own sign-in: a browser session
 *   returns { userId, tenantId, via: 'session', email }, an API token returns { userId, tenantId,
 *   via: 'token', tokenId, approver }. OAuth bearer tokens are resolved before this when `oauth` is set.
 * @param {object} [o.store] permissions + audit store (MemoryStore by default; SqliteStore for one process,
 *   RedisStore from @swarmprotocol/redis for several instances)
 * @param {object} [o.shared] shared-state adapter (redisShared() from @swarmprotocol/redis, or memoryShared()) for
 *   apps that run as several instances (serverless, replicas): open screens, UI acks and pending approvals
 *   are found from any instance. Without it they live in this process only.
 * @param {object} [o.oauth] an OAuthServer
 * @param {(req) => object|null} [o.currentUser] signed-in person for the OAuth consent screen
 * @param {string} [o.loginUrl] where to send someone who must sign in (OAuth); gets ?next=
 * @param {object} [o.skills] a SkillLibrary
 * @param {object} [o.ui] { sections: [{id,label,description,params}], ops: string[], transport: string[], remoteUiLevel }
 * @param {object} [o.voice] { hint, language, providers }
 * @param {object} [o.compat] for apps with older clients: { actorHeaders: ['x-old-actor'], agentHeaders: [...], actorAliases: { human2: 'user' } }
 * @param {object[]} [o.plugins] { name, tools?(app), routes?(req,res,url,app) → bool, manifest?(m), instructions?(ctx) }
 * @param {string[]} [o.allowedHosts] Host header allow list (DNS rebinding protection for local apps)
 * @param {boolean} [o.auditReads] also log read-only calls (default false)
 * @param {object} [o.rateLimit] { max, windowMs } per caller
 */
export function createSwarmApp(o) {
  const actorHeaders = [...ACTOR_HEADERS, ...(o.compat?.actorHeaders || [])].map((h) => h.toLowerCase());
  const agentHeaders = [...AGENT_HEADERS, ...(o.compat?.agentHeaders || [])].map((h) => h.toLowerCase());
  if (!o?.name) throw new TypeError('createSwarmApp: name is required');
  if (typeof o.auth !== 'function') throw new TypeError('createSwarmApp: auth(req) is required');
  const store = o.store || new MemoryStore();
  const shared = o.shared ? (o.shared instanceof SharedRuntime ? o.shared : new SharedRuntime(o.shared, { prefix: o.sharedPrefix })) : null;
  const screens = new Screens({ shared });
  const hub = o.hub || new EventHub();
  const audit = o.audit || new Audit({ store, onEntry: (e) => { if (e.userId) screens.broadcast({ userId: e.userId, tenantId: e.tenantId }, { type: 'audit', entry: e }).catch(() => {}); } });
  const permissions = o.permissions || new Permissions({
    store, audit, waitMs: o.approvalWaitMs, shared,
    notify: async (ctx, ev) => { hub.emit(ctx.userId, ctx.tenantId, ev); return screens.broadcast(ctx, ev); },
  });
  const relay = new UiRelay(screens, { timeouts: o.ui?.timeouts, shared });
  const limiter = new RateLimit(o.rateLimit);
  const ui = { transport: ['server'], ops: [], sections: [], remoteUiLevel: 'sensitive', ...(o.ui || {}) };
  const app = {
    info: { name: o.name, version: o.version || '0.1.0', title: o.title, description: o.description || '' },
    publicUrl: o.publicUrl || null,
    store, shared, screens, relay, hub, audit, permissions, skills: o.skills || null, oauth: o.oauth || null,
    plugins: o.plugins || [],
    tools: new Map(),
  };

  // ------------------------------------------------------------ tools
  const add = (t) => {
    if (app.tools.has(t.name)) throw new TypeError(`duplicate tool ${t.name}`);
    app.tools.set(t.name, t);
    permissions.registerTool(t);
  };
  for (const t of o.tools || []) add(t);
  for (const t of builtinTools(app, ui, o)) add(t);
  for (const t of app.skills?.tools() || []) add(t);
  for (const p of app.plugins) for (const t of p.tools?.(app) || []) add(t);
  // moving someone's screen from a remote agent is its own permission (decision 6, 2026-11-18)
  permissions.register('ui_remote', { level: ui.remoteUiLevel, label: 'Control your screen from a connected agent', tags: ['ui'] });

  app.toolsFor = () => [...app.tools.values()];
  app.instructions = (ctx) => {
    const base = o.instructions || `${o.name}${o.description ? `: ${o.description}` : ''}.`;
    const extra = app.plugins.map((p) => p.instructions?.(ctx)).filter(Boolean);
    const skills = app.skills ? app.skills.contextFor(ctx || {}, { appliesTo: 'agents' }) : '';
    return [base, 'Start with app_manifest to learn what this app is, its screens and its rules. Changes to data go through tools; the ui_* tools only show things on the user\'s open screen.', ...extra, skills].filter(Boolean).join('\n\n');
  };

  /**
   * The one pipeline. ctx = { userId, tenantId, actor, via, tokenId, approver, agentId }.
   * @returns the tool's result
   */
  app.run = async (ctx, name, args = {}) => {
    const tool = app.tools.get(name);
    if (!tool) throw new SwarmError(404, 'unknown_tool', `unknown tool: ${name}`);
    if (!ctx?.userId) throw new SwarmError(401, 'unauthenticated', 'sign in first');
    limiter.take(ctx.tokenId || `${ctx.tenantId}:${ctx.userId}`);
    const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    assertValid(tool.input, input, `${name} arguments`);
    const summary = describeCall(tool, input);
    await permissions.require(ctx, tool.permission, { summary, tags: tool.tags });
    const logIt = tool.level !== 'free' || o.auditReads;
    try {
      const out = await tool.handler(ctx, input, { app, tool });
      if (logIt) audit.log(ctx, { kind: 'tool', action: name, detail: { summary, args: input }, result: 'ok' }).catch(() => {});
      return out;
    } catch (e) {
      audit.log(ctx, { kind: 'tool', action: name, detail: { summary, args: input, error: String(e?.message || e).slice(0, 300) }, result: e?.status === 403 ? 'denied' : 'error' }).catch(() => {});
      throw e;
    }
  };

  // ------------------------------------------------------------ manifest
  app.manifest = (origin = app.publicUrl || '') => {
    let m = {
      protocol: PROTOCOL,
      name: o.name,
      version: app.info.version,
      description: app.info.description,
      url: origin || undefined,
      embedUrl: o.embedUrl || origin || undefined,
      mcp: { url: `${origin}/mcp`, auth: app.oauth ? ['bearer', 'oauth2'] : ['bearer'] },
      api: { openapi: `${origin}/api/openapi.json`, base: `${origin}/api/tools` },
      ui: { transport: ui.transport, verbs: [...UI_VERBS], ops: ui.ops, sections: ui.sections },
      consent: { levels: true, approver: 'token flag "may approve permissions"', voiceBlacklist: [...permissions.voiceBlacklist] },
      voice: o.voice || undefined,
      skill: o.appSkill ? { name: o.appSkill, url: `${origin}/swarm/skills/${o.appSkill}` } : undefined,
      brain: app.plugins.some((p) => p.name === 'brain'),
    };
    for (const p of app.plugins) if (p.manifest) m = p.manifest(m, app) || m;
    return JSON.parse(JSON.stringify(m));
  };

  app.openapi = (origin = app.publicUrl || '') => ({
    openapi: '3.1.0',
    info: { title: o.name, version: app.info.version, description: app.info.description },
    servers: origin ? [{ url: origin }] : [],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearer: [] }],
    paths: Object.fromEntries([...app.tools.values()].map((t) => [`/api/tools/${t.name}`, {
      post: {
        operationId: t.name, summary: t.label, description: t.description,
        'x-swarm-level': t.level, 'x-swarm-tags': t.tags,
        requestBody: { required: false, content: { 'application/json': { schema: t.input } } },
        responses: { 200: { description: 'result' }, 400: { description: 'invalid arguments' }, 403: { description: 'permission denied or never by voice' }, 409: { description: 'no screen open' } },
      },
    }])),
  });

  // ------------------------------------------------------------ auth
  app.authenticate = async (req) => {
    let ctx = null;
    const tok = bearer(req);
    if (tok && app.oauth) ctx = app.oauth.verify(tok);
    if (!ctx) ctx = await o.auth(req);
    if (!ctx || !ctx.userId) return null;
    const claimed = header(req, actorHeaders);
    // a browser session is the person; its page may say "this is my voice" or "an agent asked me"
    const actor = claimed ? normalizeActor(claimed, 'agent', o.compat?.actorAliases) : (ctx.via === 'session' ? 'user' : 'agent');
    return { ...ctx, tenantId: ctx.tenantId ?? null, actor, agentId: header(req, agentHeaders) || ctx.agentId || null };
  };

  // ------------------------------------------------------------ HTTP
  const hosts = o.allowedHosts ? new Set(o.allowedHosts.map((h) => h.toLowerCase())) : null;
  app.handle = async (req, res, next) => {
    try {
      if (hosts) {
        const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
        if (!hosts.has(h) && !hosts.has('*')) return send(res, 421, { error: 'host not allowed', code: 'bad_host' });
      }
      const url = new URL(req.url, 'http://x');
      const handled = await route(app, o, req, res, url);
      if (handled === false) {
        for (const p of app.plugins) if (p.routes && (await p.routes(req, res, url, app)) !== false) return;
        if (next) return next();
        return send(res, 404, { error: 'not found', code: 'not_found' });
      }
    } catch (e) {
      const { status, body } = errorBody(e);
      if (status >= 500) console.error(`[swarm:${o.name}]`, req.method, req.url, e);
      send(res, status, body);
    }
  };
  app.close = () => { for (const p of app.plugins) p.close?.(); };
  return app;
}

async function requireUser(app, req, res, { session = false, csrf = true } = {}) {
  const ctx = await app.authenticate(req);
  if (!ctx) { send(res, 401, { error: 'sign in first', code: 'unauthenticated' }); return null; }
  if (session && ctx.via !== 'session') { send(res, 403, { error: 'only from the app itself', code: 'session_only' }); return null; }
  if (csrf && req.method !== 'GET' && ctx.via === 'session' && !sameOrigin(req)) { send(res, 403, { error: 'cross-site request blocked', code: 'csrf' }); return null; }
  return ctx;
}

async function route(app, o, req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const origin = originOf(req, app.publicUrl);

  if (m === 'GET' && p === '/.well-known/swarm-app.json') return send(res, 200, app.manifest(origin), { 'access-control-allow-origin': '*' });
  if (m === 'GET' && p === '/swarm/health') return send(res, 200, { ok: true, protocol: PROTOCOL, name: o.name });

  // OAuth 2.1
  if (app.oauth) {
    if (m === 'GET' && (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp')) return send(res, 200, app.oauth.resource(origin), { 'access-control-allow-origin': '*' });
    if (m === 'GET' && p === '/.well-known/oauth-authorization-server') return send(res, 200, app.oauth.metadata(origin), { 'access-control-allow-origin': '*' });
    if (m === 'OPTIONS' && (p.startsWith('/oauth/') || p.startsWith('/.well-known/'))) {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, authorization' });
      return res.end();
    }
    if (m === 'POST' && p === '/oauth/register') { const r = app.oauth.register(await readBody(req, 64e3)); return send(res, r.status, r.body, { 'access-control-allow-origin': '*' }); }
    if (m === 'POST' && p === '/oauth/token') { const r = app.oauth.token(await readBody(req, 64e3)); return send(res, r.status, r.body, { 'access-control-allow-origin': '*' }); }
    if (p === '/oauth/authorize') {
      const who = await o.currentUser?.(req);
      if (m === 'GET') {
        const r = app.oauth.authorize(url.searchParams, who);
        if (r.login) return redirect(res, `${o.loginUrl || '/login'}?next=${encodeURIComponent(url.pathname + url.search)}`);
        return r.redirect ? redirect(res, r.redirect) : sendHtml(res, 200, r.page);
      }
      if (m === 'POST') {
        if (!sameOrigin(req)) return sendHtml(res, 403, errorPage(o.name, 'Cross-site request blocked.', app.oauth.strings));
        const r = app.oauth.decide(await readBody(req, 64e3), who);
        return r.redirect ? redirect(res, r.redirect) : sendHtml(res, 400, r.page);
      }
    }
  }

  // MCP
  if (p === '/mcp') {
    if (m === 'GET' || m === 'DELETE') return send(res, 405, { error: 'stateless server: POST JSON-RPC only' }, { allow: 'POST' });
    if (m !== 'POST') return false;
    const ctx = await app.authenticate(req);
    if (!ctx || (ctx.via === 'session' && !o.mcpAllowSession)) {
      const hdr = app.oauth ? { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` } : {};
      return send(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: send Authorization: Bearer <token>' } }, hdr);
    }
    let body;
    try { body = await readBody(req, 2e6); } catch (e) { return send(res, e.status === 413 ? 413 : 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'batch must have 1 to 20 calls' } });
      const out = (await Promise.all(body.map((b) => handleRpc(app, b, ctx)))).filter(Boolean);
      return out.length ? send(res, 200, out) : (res.writeHead(202), res.end());
    }
    const out = await handleRpc(app, body, ctx);
    if (!out) { res.writeHead(202); return res.end(); }
    return send(res, 200, out, { 'mcp-protocol-version': '2025-11-25' });
  }

  // REST: the same tools
  if (m === 'GET' && p === '/api/openapi.json') return send(res, 200, app.openapi(origin));
  if (m === 'POST' && p.startsWith('/api/tools/')) {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    const name = decodeURIComponent(p.slice('/api/tools/'.length));
    const out = await app.run(ctx, name, await readBody(req));
    return send(res, 200, out === undefined ? { ok: true } : out);
  }

  // the open screen: events in, acks out
  if (m === 'GET' && p === '/swarm/events') {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const write = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    let closed = false;
    const screen = await app.screens.add(ctx, { send: write, device: String(url.searchParams.get('device') || 'web').slice(0, 20), label: String(url.searchParams.get('label') || '').slice(0, 60) });
    const off = app.hub.subscribe(ctx.userId, ctx.tenantId, (ev) => { if (ev.type !== 'approval' && ev.type !== 'approval-done') write(ev); });
    const beat = setInterval(() => { res.write(': ping\n\n'); app.screens.refresh(ctx, screen.id).catch(() => {}); }, 25_000);
    beat.unref?.();
    req.on('close', () => { closed = true; clearInterval(beat); off(); app.screens.remove(ctx, screen.id).catch(() => {}); });
    if (!closed) write({ type: 'ready', screenId: screen.id, protocol: PROTOCOL, pending: await app.permissions.pendingFor(ctx) });
    return;
  }
  if (m === 'POST' && p === '/swarm/screen/active') {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    const b = await readBody(req, 4e3);
    return send(res, 200, { ok: await app.screens.touch(ctx, String(b.screenId || '')) });
  }
  if (m === 'POST' && p.startsWith('/swarm/ui/')) {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    const ok = await app.relay.answer(ctx, decodeURIComponent(p.slice('/swarm/ui/'.length)), await readBody(req, 2e6));
    return send(res, ok ? 200 : 404, { ok });
  }

  // permissions and approvals
  if (m === 'GET' && p === '/swarm/approvals') {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    if (ctx.approver) await app.permissions.approverPolled(ctx);
    return send(res, 200, await app.permissions.pendingFor(ctx));
  }
  if (m === 'POST' && p === '/swarm/approvals/request') {
    // the page asks before the AI presses a delicate control (ui:<key>)
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    const b = await readBody(req, 8e3);
    const key = String(b.key || '');
    if (!/^ui:[a-z0-9_.:-]{1,80}$/i.test(key) && !app.tools.has(key)) return send(res, 400, { error: 'key must be ui:<control> or a tool name', code: 'bad_key' });
    if (ctx.actor === 'user') return send(res, 200, { decision: 'allow' });
    if (b.level && key.startsWith('ui:') && !app.permissions.registry.has(key)) app.permissions.register(key, { level: ['write', 'sensitive', 'critical'].includes(b.level) ? b.level : 'sensitive', label: String(b.label || key).slice(0, 120), tags: Array.isArray(b.tags) ? b.tags.map(String).slice(0, 5) : ['ui'] });
    const decision = await app.permissions.require(ctx, key, { summary: String(b.summary || '').slice(0, 400) });
    return send(res, 200, { decision });
  }
  if (m === 'POST' && p.startsWith('/swarm/approvals/')) {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    const b = await readBody(req, 4e3);
    const r = await app.permissions.decide(ctx, decodeURIComponent(p.slice('/swarm/approvals/'.length)), String(b.decision || ''), { via: b.via || 'click' });
    return send(res, 200, r);
  }
  if (m === 'GET' && p === '/swarm/permissions') {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    return send(res, 200, await app.permissions.list(ctx));
  }
  if (m === 'PUT' && p.startsWith('/swarm/permissions/')) {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    const b = await readBody(req, 4e3);
    return send(res, 200, await app.permissions.set(ctx, decodeURIComponent(p.slice('/swarm/permissions/'.length)), String(b.value || '')));
  }
  if (m === 'GET' && p === '/swarm/audit') {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    return send(res, 200, await app.audit.list(ctx.tenantId, { limit: Math.min(+url.searchParams.get('limit') || 100, 500), beforeSeq: +url.searchParams.get('before') || undefined }));
  }
  if (m === 'GET' && p === '/swarm/audit/verify') {
    const ctx = await requireUser(app, req, res);
    if (!ctx) return;
    return send(res, 200, await app.audit.verify(ctx.tenantId));
  }

  // skills
  if (app.skills && p.startsWith('/swarm/skills')) {
    const rest = p.slice('/swarm/skills'.length).replace(/^\//, '');
    if (m === 'GET' && !rest) {
      const ctx = await app.authenticate(req);
      return send(res, 200, app.skills.catalog(ctx || { userId: null }).filter((s) => ctx || app.skills.get({}, s.name).visibility === 'public' || s.name === o.appSkill));
    }
    if (m === 'GET' && rest.endsWith('/export')) {
      const ctx = await requireUser(app, req, res);
      if (!ctx) return;
      return send(res, 200, app.skills.export(ctx, decodeURIComponent(rest.slice(0, -'/export'.length))));
    }
    if (m === 'GET' && rest) {
      const name = decodeURIComponent(rest);
      const ctx = await app.authenticate(req);
      const s = app.skills.skills.get(name);
      // the app's own skill and public skills can be read without signing in (so a client can install them)
      if (!ctx && !(s && (s.visibility === 'public' || name === o.appSkill))) return send(res, 401, { error: 'sign in first', code: 'unauthenticated' });
      return send(res, 200, app.skills.read(ctx || {}, name, url.searchParams.get('file') || undefined));
    }
    if (m === 'POST' && rest === 'import') {
      const ctx = await requireUser(app, req, res, { session: true });
      if (!ctx) return;
      const r = app.skills.import(await readBody(req, 8e6), { owner: ctx.userId });
      await app.audit.log(ctx, { kind: 'system', action: 'skill_import', detail: r });
      return send(res, 200, r);
    }
  }
  return false;
}

// ------------------------------------------------------------ built-in tools
function builtinTools(app, ui, o) {
  const verbTool = (verb, { level, description, input, instant = true, phrases = [] }) => defineTool({
    name: `ui_${verb}`, level, instant, phrases, tags: ['ui'], label: `Screen: ${verb}`,
    description,
    input,
    handler: async (ctx, a) => {
      // an agent connected from outside needs its own permission to move the person's screen
      if (ctx.actor === 'agent' && ctx.via !== 'session') await app.permissions.require(ctx, 'ui_remote', { summary: `ui_${verb} ${JSON.stringify(a).slice(0, 200)}` });
      const { device, ...args } = a;
      return app.relay.request(ctx, verb, args, { device });
    },
  });
  const device = { type: 'string', description: 'web, desktop, ios or android; default: the screen used last' };
  const sectionIds = ui.sections.map((s) => s.id);
  return [
    defineTool({
      name: 'app_manifest', readOnly: true, instant: true, label: 'App manifest',
      description: 'What this app is: its screens (sections), UI verbs, permission rules, voice hints and the name of its skill. Call it first.',
      handler: () => app.manifest(app.publicUrl || ''),
    }),
    defineTool({
      name: 'whoami', readOnly: true, instant: true, label: 'Who am I',
      description: 'Who is calling: user, organization, actor (user, voice or agent) and whether this connection may approve permissions.',
      handler: async (ctx) => ({ userId: ctx.userId, tenantId: ctx.tenantId, actor: ctx.actor, via: ctx.via, approver: !!ctx.approver, agentId: ctx.agentId, screens: (await app.screens.list(ctx)).map((s) => ({ device: s.device, label: s.label, activeAt: s.activeAt })) }),
    }),
    verbTool('state', { level: 'free', description: 'What the user sees right now on their open screen: the section, its panels and every control (id, kind, label, value). Use the ids with ui_set and ui_click.', input: { type: 'object', properties: { all: { type: 'boolean', description: 'include menus and headers' }, device }, additionalProperties: false } }),
    verbTool('open', { level: 'free', phrases: ['open…', 'take me to…', 'show me…'], description: `Open a section of the app on the user's screen${sectionIds.length ? ` (${sectionIds.join(', ')})` : ''}, optionally with an item id or params.`, input: { type: 'object', required: ['section'], properties: { section: sectionIds.length ? { type: 'string', enum: sectionIds } : { type: 'string' }, id: { type: 'string' }, params: { type: 'object' }, device }, additionalProperties: false } }),
    verbTool('set', { level: 'write', description: 'Set a value on a control of the open screen (type in a field, pick an option, move a slider, tick a box). Get control ids from ui_state.', input: { type: 'object', required: ['control', 'value'], properties: { control: { type: 'string' }, value: { type: ['string', 'number', 'boolean'] }, device }, additionalProperties: false } }),
    verbTool('click', { level: 'write', description: 'Press a button or link on the open screen. Delicate buttons ask the user first. Get control ids from ui_state.', input: { type: 'object', required: ['control'], properties: { control: { type: 'string' }, device }, additionalProperties: false } }),
    verbTool('scroll', { level: 'free', description: 'Scroll the open screen to top, bottom or a control id.', input: { type: 'object', required: ['to'], properties: { to: { type: 'string' }, device }, additionalProperties: false } }),
    verbTool('highlight', { level: 'free', description: 'Point something out to the user: outline a control with an optional short text.', input: { type: 'object', required: ['control'], properties: { control: { type: 'string' }, text: { type: 'string', maxLength: 140 }, device }, additionalProperties: false } }),
    verbTool('notify', { level: 'free', description: 'Show a short message on the open screen.', input: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 300 }, level: { type: 'string', enum: ['info', 'success', 'warning', 'error'] }, device }, additionalProperties: false } }),
    defineTool({
      name: 'approvals_pending', readOnly: true, instant: true, label: 'Pending permissions',
      description: 'What is waiting for the user\'s permission right now. A hub that may approve polls this.',
      handler: async (ctx) => { if (ctx.approver) await app.permissions.approverPolled(ctx); return app.permissions.pendingFor(ctx); },
    }),
    defineTool({
      name: 'approval_decide', level: 'write', instant: true, label: 'Answer a permission',
      description: 'Answer a pending permission for the user: once, always or deny. Only a connection the user marked "may approve" can allow; agents never approve; critical actions are approved only with a click on the app screen.',
      input: { type: 'object', required: ['id', 'decision'], properties: { id: { type: 'string' }, decision: { type: 'string', enum: ['once', 'always', 'deny'] }, via: { type: 'string', enum: ['click', 'voice'] } }, additionalProperties: false },
      handler: (ctx, a) => app.permissions.decide(ctx, a.id, a.decision, { via: a.via || 'click' }),
    }),
    defineTool({
      name: 'permissions_list', readOnly: true, instant: true, label: 'View permissions',
      description: 'The user\'s permission settings: each action, its level and whether it asks, is allowed or denied, and whether the voice may do it.',
      handler: (ctx) => app.permissions.list(ctx),
    }),
    defineTool({
      name: 'permission_set', level: 'write', tags: ['permissions'], label: 'Change a permission',
      description: 'Change one permission setting (ask, allow, deny). An AI can only make it stricter, and only through a connection the user marked "may approve".',
      input: { type: 'object', required: ['key', 'value'], properties: { key: { type: 'string' }, value: { type: 'string', enum: ['ask', 'allow', 'deny'] } }, additionalProperties: false },
      handler: (ctx, a) => app.permissions.set(ctx, a.key, a.value),
    }),
    defineTool({
      name: 'audit_log', readOnly: true, label: 'Audit log',
      description: 'Recent entries of the audit log: who did what (user, voice or agent), when, and the result.',
      input: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 200 } }, additionalProperties: false },
      handler: (ctx, a) => app.audit.list(ctx.tenantId, { limit: a.limit || 30 }),
    }),
  ];
}
