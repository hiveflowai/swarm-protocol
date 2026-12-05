// Investal v2: the same trading domain as v1 (copied unchanged into src/domain), on Swarm Protocol.
// v1 wrote its own MCP server, REST layer, permissions, activity log, UI relay, voice wiring, OAuth
// and brain (~3,000 lines). v2 gets all of that from the framework and keeps only:
//   - the domain (market, indicators, analysis, options, backtest, simulator, coach, tutor, news);
//   - a small account layer (sign in, organizations, API tokens);
//   - the page (web/).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineTool, SwarmError } from '@hiveflow/swarm-core';
import { createSwarmApp, OAuthServer, send, readBody, cookies, bearer, sameOrigin } from '@hiveflow/swarm-server';
import { SqliteStore } from '@hiveflow/swarm-permissions/sqlite';
import { SkillLibrary } from '@hiveflow/swarm-skills';
import { Brain, MemoryNotes, FolderNotes, brainPlugin, slugify } from '@hiveflow/swarm-brain';
import { voicePlugin, VoiceMeter } from '@hiveflow/swarm-voice';
import { createLLM, runAgent, PROVIDERS } from '@hiveflow/swarm-llm';
import { openDb, id, now } from './domain/db.js';
import { buildTools, TABS } from './domain/tools.js';
import { RISK } from './domain/risk.js';
import { Sim } from './domain/sim.js';
import { Coach } from './domain/coach.js';
import * as ai from './domain/ai.js';
import * as market from './domain/market.js';
import * as news from './domain/news.js';
import * as options from './domain/options.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..', 'web');
const ROOT = path.join(HERE, '..', '..', '..');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** v1 tools that v2 serves as they are (domain code unchanged). */
export const PORTED = [
  'market_quote', 'market_candles', 'market_search', 'market_overview', 'market_analyze', 'market_explain', 'instrument_info', 'asset_classes', 'options_chain',
  'news', 'polymarket_list', 'polymarket_market',
  'watchlist_get', 'watchlist_import', 'watchlist_add', 'watchlist_update', 'watchlist_remove', 'watchlist_reorder', 'watchlist_sort', 'watchlist_clear',
  'sim_portfolio', 'sim_preview', 'sim_order', 'sim_orders', 'sim_cancel', 'sim_trades', 'sim_ledger', 'sim_cash', 'sim_modify', 'sim_bracket', 'sim_equity', 'sim_reset',
  'backtest_list', 'backtest_run', 'backtest_optimize', 'backtest_history',
  'coach_lessons', 'coach_rules', 'coach_learn', 'coach_set_rule', 'coach_remove_rule',
  'learn_glossary', 'learn_path', 'tutor_ask', 'repos_catalog', 'user_set_level',
];
/** Tags that keep a tool away from the voice (Swarm never-by-voice rule). */
const TAGS = { watchlist_clear: ['delete'], sim_reset: ['delete'], coach_remove_rule: ['delete'], watchlist_remove: [] };

export const SECTIONS = [
  { id: 'inicio', label: 'Inicio', description: 'resumen: cuenta, watchlist y lecciones' },
  { id: 'mercados', label: 'Mercados', description: 'panorama y watchlist con precios' },
  { id: 'grafica', label: 'Gráfica', description: 'velas de un símbolo con indicadores y análisis' },
  { id: 'noticias', label: 'Noticias', description: 'noticias con sentimiento, por símbolo o tema' },
  { id: 'polymarket', label: 'Polymarket', description: 'mercados de predicción' },
  { id: 'simulador', label: 'Simulador', description: 'cuenta de 1,000,000 USD: órdenes, posiciones, operaciones' },
  { id: 'algoritmos', label: 'Algoritmos', description: 'backtests de estrategias' },
  { id: 'coach', label: 'Coach', description: 'lecciones y reglas del trader' },
  { id: 'aprender', label: 'Aprender', description: 'glosario, ruta y tutor' },
  { id: 'cerebro', label: 'Cerebro', description: 'notas de la organización y personales' },
  { id: 'ajustes', label: 'Ajustes', description: 'IA, voz, permisos, conexiones y bitácora' },
];

/** The coach and the tutor of v1 talk to "the brain"; this adapter gives them the Swarm brain. */
function brainAdapter(brain) {
  return {
    profile(ctx) {
      const parts = [];
      for (const slug of ['perfil', 'memorias']) { try { parts.push(brain.read(ctx, slug).body.trim()); } catch { /* not yet */ } }
      return parts.join('\n').slice(0, 4000) || '(sin memorias todavía)';
    },
    append(ctx, file, text) { const name = String(file).replace(/\.md$/i, ''); return brain.write(ctx, { slug: slugify(name), title: name, body: text, append: true }); },
    remember(ctx, { kind = 'hecho', text, source }) { return brain.write(ctx, { slug: 'memorias', title: 'Memorias', body: `- [${kind}] ${text}${source ? ` (${source})` : ''}`, append: true }); },
  };
}

/**
 * @param {object} o
 * @param {string} [o.dbFile] ':memory:' for tests
 * @param {string} [o.dataDir] where the brain notes go (default: memory)
 * @param {object} [o.llm] an LLM from createLLM (default: from settings / environment)
 * @param {object} [o.voice] voice providers { vapi: { publicKey }, … }
 * @param {boolean} [o.devLogin] sign in with just an e-mail (local and tests)
 * @param {string} [o.publicUrl]
 * @param {object} [o.marketFetch] replace fetch for market/news/options (tests)
 */
export function createInvestal(o = {}) {
  if (o.marketFetch) { market.setFetch(o.marketFetch); news.setFetch(o.marketFetch); options.setOptionsFetch?.(o.marketFetch); }
  const db = openDb(o.dbFile || ':memory:');
  db.raw.exec(`CREATE TABLE IF NOT EXISTS v2_settings (tenant_id TEXT PRIMARY KEY, llm TEXT, voice TEXT, voice_on INTEGER NOT NULL DEFAULT 1);`);
  const store = new SqliteStore(o.dbFile ? o.dbFile.replace(/(\.db)?$/, '.swarm.db') : ':memory:');
  const brain = new Brain({ store: o.dataDir ? new FolderNotes(path.join(o.dataDir, 'brain')) : new MemoryNotes() });
  const adapter = brainAdapter(brain);
  const coach = new Coach(db, adapter);
  let app;
  const sim = new Sim(db, { ...(o.priceFn ? { priceFn: o.priceFn } : {}), ...(o.contextFn ? { contextFn: o.contextFn } : {}), ...(o.fxFn ? { fxFn: o.fxFn } : {}), onTrade: (ctx, t) => coach.review(ctx, t).then((r) => { app?.hub.emitTenant(ctx.tenantId, { type: 'lesson', title: r.lesson.title }); return r; }) });
  const events = { emit: (tenantId, ev) => app?.hub.emitTenant(tenantId, ev), emitUser: (userId, ev) => app?.hub.emit(userId, null, ev) };

  // the model: from settings per organization, else the one passed in, else the environment
  const llms = new Map();
  const llmFor = (ctx) => {
    const row = ctx?.tenantId ? db.get('SELECT llm FROM v2_settings WHERE tenant_id = ?', ctx.tenantId) : null;
    const pick = row?.llm ? JSON.parse(row.llm) : null;
    if (!pick) return o.llm || null;
    const k = `${pick.provider}:${pick.model || ''}`;
    if (!llms.has(k)) llms.set(k, createLLM(pick));
    return llms.get(k);
  };
  ai.setLLM(o.llm || null);

  // v1's tool list, built by v1's own code; v2 keeps the ported ones and gives each a Swarm level
  const v1 = buildTools({ db, sim, coach, brain: adapter, events, auth: { me: () => ({}), setLevel: (ctx, level) => db.run('UPDATE users SET level = ? WHERE id = ?', level, ctx.userId) }, connectors: null, mcp: null });
  const tools = v1.filter((t) => PORTED.includes(t.name)).map((t) => defineTool({
    name: t.name,
    description: t.description,
    input: t.inputSchema,
    level: RISK[t.name]?.level || (t.annotations?.readOnlyHint ? 'free' : 'write'),
    label: RISK[t.name]?.label,
    tags: TAGS[t.name] || [],
    instant: !!t.annotations?.readOnlyHint && !/^(market_explain|tutor_ask|backtest_|coach_learn)/.test(t.name),
    handler: (ctx, a) => ai.scope.run({ llm: llmFor(ctx) }, () => t.handler(ctx, a)),
  }));
  // the chart is a custom UI verb: the page draws it; the tool just moves the user's screen
  tools.push(defineTool({
    name: 'chart_control', level: 'write', label: RISK.chart_control.label, instant: true,
    description: 'Maneja la gráfica abierta del usuario: symbol, interval (1d, 1h, 1wk…), type (candles o line) e indicadores (sma20, sma50, ema20, bollinger, rsi). Abre la pestaña Gráfica si hace falta.',
    input: { type: 'object', properties: { symbol: { type: 'string' }, interval: { type: 'string', enum: ['5m', '15m', '1h', '1d', '1wk', '1mo'] }, type: { type: 'string', enum: ['candles', 'line'] }, indicators: { type: 'array', items: { type: 'string', enum: ['sma20', 'sma50', 'ema20', 'bollinger', 'rsi'] } }, device: { type: 'string' } }, additionalProperties: false },
    handler: (ctx, a) => { const { device, ...args } = a; return app.relay.request(ctx, 'chart', args, { device }); },
  }));
  tools.push(defineTool({
    name: 'agent_ask', level: 'write', label: 'Preguntarle al agente de Investal',
    description: 'Le pide algo al agente de Investal (Claude o GPT según Ajustes), que usa las mismas herramientas con los permisos del usuario. Úsalo para tareas de varios pasos.',
    input: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 4000 } }, additionalProperties: false },
    handler: async (ctx, a) => {
      const m = llmFor(ctx);
      if (!m) throw new SwarmError(400, 'no_llm', 'no hay modelo configurado: elige Claude o GPT en Ajustes');
      const r = await runAgent({ llm: m, app, ctx: { ...ctx, actor: 'agent', agentId: 'investal-agent' }, prompt: a.text, maxSteps: 10, tools: (t) => !['agent_ask', 'approval_decide', 'permission_set', 'approvals_pending'].includes(t.name) });
      return { text: r.text, steps: r.steps.map((s) => ({ tool: s.name, error: s.isError })) };
    },
  }));

  const skills = new SkillLibrary();
  skills.loadAll(path.join(ROOT, 'skills'));
  if (fs.existsSync(path.join(HERE, '..', 'skills'))) skills.loadAll(path.join(HERE, '..', 'skills'));

  // ---------------------------------------------------------------- accounts (v2's own, small)
  const SESSION_MS = 30 * 24 * 3600e3;
  const who = (req) => {
    const sid = cookies(req).inv2;
    if (!sid) return null;
    const s = db.get('SELECT * FROM sessions WHERE id_hash = ? AND exp > ?', sha(sid), now());
    if (!s) return null;
    const u = db.get('SELECT id, email, name, level FROM users WHERE id = ?', s.user_id);
    return u ? { userId: u.id, tenantId: s.tenant_id, email: u.email, name: u.name, level: u.level, via: 'session' } : null;
  };
  const byToken = (req) => {
    const t = bearer(req);
    if (!t || !t.startsWith('inv_')) return null;
    const row = db.get('SELECT * FROM api_tokens WHERE token_hash = ?', sha(t));
    if (!row || (row.exp && row.exp < now())) return null;
    db.run('UPDATE api_tokens SET last_used = ? WHERE id = ?', now(), row.id);
    return { userId: row.user_id, tenantId: row.tenant_id, via: 'token', tokenId: row.id, approver: !!row.approver };
  };
  function signIn(email, name) {
    const e = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new SwarmError(400, 'bad_email', 'correo inválido');
    let u = db.get('SELECT * FROM users WHERE email = ?', e);
    let tenantId;
    if (!u) {
      const uid = id('u_');
      tenantId = id('t_');
      db.tx(() => {
        db.run('INSERT INTO users (id, email, name, level, created_at) VALUES (?,?,?,?,?)', uid, e, String(name || e.split('@')[0]).slice(0, 60), 'novato', now());
        db.run('INSERT INTO tenants (id, name, created_at) VALUES (?,?,?)', tenantId, `${String(name || e.split('@')[0]).slice(0, 40)} (org)`, now());
        db.run('INSERT INTO memberships (tenant_id, user_id, role) VALUES (?,?,?)', tenantId, uid, 'owner');
      });
      u = db.get('SELECT * FROM users WHERE id = ?', uid);
      brain.write({ userId: uid, tenantId, actor: 'user' }, { slug: 'inicio', title: 'Inicio', body: 'El cerebro de la organización. Notas enlazadas con [[Lecciones]], [[Mis reglas]] y [[Memorias]].' });
    } else tenantId = db.get('SELECT tenant_id FROM memberships WHERE user_id = ? ORDER BY role DESC LIMIT 1', u.id).tenant_id;
    const sid = crypto.randomBytes(24).toString('base64url');
    db.run('INSERT INTO sessions (id_hash, user_id, tenant_id, exp) VALUES (?,?,?,?)', sha(sid), u.id, tenantId, now() + SESSION_MS);
    return { sid, userId: u.id, tenantId };
  }

  const voiceProviders = { ...(o.voice || {}) };
  const voice = voicePlugin({
    providers: voiceProviders, default: o.voiceDefault || Object.keys(voiceProviders)[0] || 'browser', language: 'es',
    meter: o.voiceMeter || new VoiceMeter({ creditsPerMinute: 0.15, budget: () => o.voiceBudget ?? 30 }),
    enabled: (ctx) => (db.get('SELECT voice_on FROM v2_settings WHERE tenant_id = ?', ctx.tenantId)?.voice_on ?? 1) === 1,
    extraPrompt: () => 'Eres la voz de Investal, una app para aprender a invertir con un simulador de 1,000,000 USD (dinero ficticio). Para la gráfica usa chart_control. Para preguntas de trading usa tutor_ask o market_analyze.',
    skipTools: ['agent_ask', 'market_candles'],
  });

  app = createSwarmApp({
    name: 'Investal', version: '2.0.0', title: 'Investal v2',
    description: 'Aprende a invertir: mercados, gráficas, noticias, simulador de 1,000,000 USD, backtests, coach y tutor',
    instructions: 'Investal: app para aprender a invertir con dinero ficticio. Datos reales de mercado (Yahoo, Binance, Polymarket), simulador de 1,000,000 USD, backtests, coach que revisa cada operación y tutor. Los precios vienen en la moneda de cada instrumento.',
    publicUrl: o.publicUrl,
    tools, skills, appSkill: 'app-investal',
    store, oauth: new OAuthServer({ appName: 'Investal', db: o.dbFile ? o.dbFile.replace(/(\.db)?$/, '.oauth.db') : ':memory:' }),
    auth: (req) => byToken(req) || who(req),
    currentUser: who, loginUrl: '/login',
    ui: { sections: SECTIONS, ops: ['chart'], transport: ['server', 'embed'] },
    voice: { hint: 'Di "abre el simulador", "muéstrame la gráfica de oro" o "¿qué es el RSI?".', language: 'es' },
    plugins: [voice, brainPlugin(brain), {
      name: 'investal',
      routes: (req, res, url) => routes(req, res, url),
    }],
    approvalWaitMs: o.approvalWaitMs,
    allowedHosts: o.allowedHosts,
  });

  async function routes(req, res, url) {
    const p = url.pathname;
    if (req.method === 'POST' && p === '/login') {
      if (!o.devLogin) return send(res, 403, { error: 'sign-in by e-mail code is not part of this example; start with devLogin', code: 'no_login' });
      const b = await readBody(req, 4e3);
      const s = signIn(b.email, b.name);
      res.setHeader('set-cookie', `inv2=${s.sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}`);
      return send(res, 200, { ok: true, userId: s.userId, tenantId: s.tenantId });
    }
    if (req.method === 'POST' && p === '/logout') {
      const sid = cookies(req).inv2;
      if (sid) db.run('DELETE FROM sessions WHERE id_hash = ?', sha(sid));
      res.setHeader('set-cookie', 'inv2=; Path=/; Max-Age=0');
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/me') || p.startsWith('/api/tokens') || p.startsWith('/api/settings')) {
      const me = who(req);
      if (!me) return send(res, 401, { error: 'inicia sesión', code: 'unauthenticated' });
      if (req.method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'cross-site', code: 'csrf' });
      if (p === '/api/me') return send(res, 200, me);
      if (p === '/api/tokens' && req.method === 'GET') return send(res, 200, db.all('SELECT id, name, approver, created_at, last_used FROM api_tokens WHERE user_id = ? AND tenant_id = ?', me.userId, me.tenantId).map((r) => ({ ...r, approver: !!r.approver })));
      if (p === '/api/tokens' && req.method === 'POST') {
        const b = await readBody(req, 4e3);
        const token = `inv_${crypto.randomBytes(24).toString('base64url')}`;
        const tid = id('tok_');
        db.run('INSERT INTO api_tokens (id, tenant_id, user_id, name, token_hash, created_at, approver) VALUES (?,?,?,?,?,?,?)', tid, me.tenantId, me.userId, String(b.name || 'agente').slice(0, 60), sha(token), now(), b.approver ? 1 : 0);
        await app.audit.log({ ...me, actor: 'user' }, { kind: 'auth', action: 'token_create', detail: { name: b.name, approver: !!b.approver } });
        return send(res, 200, { id: tid, token, approver: !!b.approver });
      }
      if (p.startsWith('/api/tokens/') && req.method === 'DELETE') {
        const r = db.run('DELETE FROM api_tokens WHERE id = ? AND user_id = ?', decodeURIComponent(p.slice(12)), me.userId);
        return send(res, 200, { ok: r.changes > 0 });
      }
      if (p === '/api/settings' && req.method === 'GET') {
        const row = db.get('SELECT * FROM v2_settings WHERE tenant_id = ?', me.tenantId) || {};
        return send(res, 200, { llm: row.llm ? JSON.parse(row.llm) : null, llmProviders: PROVIDERS.filter((x) => x.id !== 'mock'), llmActive: llmFor(me)?.id || null, voiceOn: (row.voice_on ?? 1) === 1 });
      }
      if (p === '/api/settings' && req.method === 'PUT') {
        const b = await readBody(req, 4e3);
        const cur = db.get('SELECT * FROM v2_settings WHERE tenant_id = ?', me.tenantId) || {};
        let llm = cur.llm;
        if (b.llm !== undefined) {
          if (b.llm && !PROVIDERS.some((x) => x.id === b.llm.provider)) return send(res, 400, { error: 'proveedor desconocido', code: 'bad_provider' });
          llm = b.llm ? JSON.stringify({ provider: b.llm.provider, ...(b.llm.model ? { model: String(b.llm.model) } : {}) }) : null;
        }
        const voiceOn = b.voiceOn === undefined ? (cur.voice_on ?? 1) : (b.voiceOn ? 1 : 0);
        db.run('INSERT INTO v2_settings (tenant_id, llm, voice_on) VALUES (?,?,?) ON CONFLICT (tenant_id) DO UPDATE SET llm = excluded.llm, voice_on = excluded.voice_on', me.tenantId, llm, voiceOn);
        await app.audit.log({ ...me, actor: 'user' }, { kind: 'system', action: 'settings', detail: { llm: llm ? JSON.parse(llm) : null, voiceOn: !!voiceOn } });
        return send(res, 200, { ok: true });
      }
    }
    // static files: the page and the framework's browser modules
    if (req.method === 'GET') return serveStatic(req, res, p);
    return false;
  }

  // resting orders are checked every minute, as in v1
  const timer = setInterval(async () => {
    for (const { tenant_id } of db.all("SELECT DISTINCT tenant_id FROM orders WHERE status = 'open'")) {
      try { const r = await sim.processPending({ tenantId: tenant_id }); if (r.filled) app.hub.emitTenant(tenant_id, { type: 'portfolio' }); } catch (e) { console.warn('[investal-v2] órdenes:', e.message); }
    }
  }, 60e3);
  timer.unref?.();
  const close = app.close;
  app.close = () => { clearInterval(timer); close(); db.close(); };
  Object.assign(app, { db, sim, coach, brain, signIn, TABS });
  return app;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };
const MODULES = {
  '/m/swarm-web.js': path.join(ROOT, 'packages/web/src/index.js'),
  '/m/swarm-voice.js': path.join(ROOT, 'packages/voice/src/browser.js'),
  '/m/ind-math.js': path.join(HERE, 'domain/ind-math.js'),
};
function serveStatic(req, res, p) {
  let file = MODULES[p] || (p === '/' || p === '/login' ? path.join(WEB, p === '/' ? 'index.html' : 'login.html') : path.join(WEB, p));
  if (!path.resolve(file).startsWith(WEB + path.sep) && !Object.values(MODULES).includes(file)) return false;
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
    'cache-control': 'no-cache',
    'content-security-policy': "default-src 'self'; script-src 'self' https://c.daily.co https://*.daily.co 'wasm-unsafe-eval'; connect-src 'self' https://api.openai.com wss: https:; media-src 'self' blob: https:; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

export function listen(app, { port = 7821, host = '127.0.0.1' } = {}) {
  const server = http.createServer((req, res) => app.handle(req, res));
  return new Promise((ok) => server.listen(port, host, () => ok(server)));
}
