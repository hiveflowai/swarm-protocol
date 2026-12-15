// Voice on the server: which providers this app offers, short-lived credentials for the browser,
// the voice prompt, the tools in each provider's format, and minutes metered against a budget.
//
//   createSwarmApp({ …, plugins: [voicePlugin({ providers: { vapi: { publicKey }, openai: { apiKey } } })] })
import { SwarmError, VOICE_BLACKLIST, randomId } from '@swarmprotocol/core';
import { send, readBody } from '@swarmprotocol/server/http';

export const VOICE_PROVIDERS = {
  vapi: { label: 'Vapi', needs: ['publicKey'], toolResults: 'context', notes: 'client tools cannot return a value; results go back as a system message' },
  elevenlabs: { label: 'ElevenLabs Agents', needs: ['apiKey', 'agentId'], toolResults: 'return', notes: 'client tools must also exist on the agent (same names, "wait for response" ticked)' },
  openai: { label: 'OpenAI Realtime', needs: ['apiKey'], toolResults: 'return', notes: 'WebRTC with an ephemeral client secret; real call/result loop' },
  hiveflow: { label: 'Hiveflow (one key, billed by Hiveflow)', needs: ['apiKey'], toolResults: 'context', notes: 'Hiveflow creates the Vapi call and bills the minutes; the browser only gets the room and joins it (no Vapi key reaches the page)' },
  browser: { label: 'Browser (free)', needs: [], toolResults: 'speak', notes: 'Web Speech API: recognition + speechSynthesis; commands only, no LLM unless agentUrl is set' },
};

/** Tools in each provider's format. `tools` are swarm tools (defineTool). */
export function toolsFor(provider, tools) {
  const list = tools.map((t) => ({ name: t.name, description: String(t.description).slice(0, 900), parameters: t.input }));
  if (provider === 'vapi') return list.map((t) => ({ type: 'function', async: true, function: t }));
  if (provider === 'openai') return list.map((t) => ({ type: 'function', ...t }));
  if (provider === 'elevenlabs') return list.map((t) => ({ type: 'client', name: t.name, description: t.description, parameters: t.parameters, expects_response: true }));
  return list;
}

/** "es-MX" → "Mexican Spanish" (falls back to the code). */
function languageName(code) {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; }
}

/**
 * The voice prompt: who it is, the app, the rules (never-by-voice, permission card, message protocol).
 * The prompt is in English; `language` (e.g. "es-MX") tells the voice which language to speak.
 */
export function voicePrompt({ appName, manifest = {}, user = {}, language = 'en', extra = '', blacklist = VOICE_BLACKLIST } = {}) {
  const sections = (manifest.ui?.sections || []).map((s) => `${s.id} (${s.label})`).join(', ');
  const lang = String(language || 'en');
  const speak = lang.toLowerCase().startsWith('en') ? '' : `\nAlways speak to the user in ${languageName(lang)} (${lang}).`;
  return `You are the voice of ${appName}. Speak briefly and naturally, one or two sentences.${user.name ? ` The user is ${user.name}.` : ''}
You move the user's screen with ui_* tools (ui_open, ui_state, ui_set, ui_click, ui_highlight) and change data with the app's tools.${sections ? ` Sections: ${sections}.` : ''}
Never by voice: ${blacklist.join(', ')}. If asked, say it must be done on screen. Delicate actions show a permission card: say "I'm asking for permission on your screen" and wait.
Messages may arrive while you speak: RESULT (a tool finished), PROGRESS (an agent is working), ANSWER (an agent replied), PERMISSION (a card is waiting). Finish your sentence, then tell them in order.${speak}${extra ? `\n${extra}` : ''}`;
}

/** Minutes and credits per tenant. Swap `store` for a database in production. */
export class VoiceMeter {
  /**
   * @param {object} [o]
   * @param {number} [o.creditsPerMinute]
   * @param {(ctx)=>number} [o.budget] credits per tenant for the period
   * @param {Map|{get,set}} [o.store] usage per tenant (sync Map or async store)
   * @param {import('@swarmprotocol/core').SharedRuntime} [o.shared] several instances: sessions and usage
   *   live in the shared space (voicePlugin attaches the app's own when not given)
   */
  constructor({ creditsPerMinute = 0.15, budget = () => Infinity, store = new Map(), shared = null } = {}) {
    this.rate = creditsPerMinute; this.budget = budget; this.store = store; this.sessions = new Map(); this.shared = shared;
  }
  #sk(id) { return this.shared.k('voice', id); }
  async #getSession(id) { return this.shared ? this.shared.s.get(this.#sk(id)) : this.sessions.get(id); }
  async #putSession(s) { if (this.shared) await this.shared.s.set(this.#sk(s.id), s, SESSION_TTL_MS); else this.sessions.set(s.id, s); }
  async #dropSession(id) { if (this.shared) await this.shared.s.take(this.#sk(id)); else this.sessions.delete(id); }
  async used(tenantId) {
    const k = tenantId ?? '-';
    const u = this.shared ? await this.shared.s.get(this.shared.k('voiceuse', k)) : await this.store.get(k);
    return u || { seconds: 0, credits: 0 };
  }
  async #setUsed(tenantId, u) {
    const k = tenantId ?? '-';
    if (this.shared) await this.shared.s.set(this.shared.k('voiceuse', k), u);
    else await this.store.set(k, u);
  }
  async remaining(ctx) { return Math.max(0, this.budget(ctx) - (await this.used(ctx.tenantId)).credits); }
  async start(ctx, provider) {
    const left = await this.remaining(ctx);
    if (left < this.rate) throw new SwarmError(402, 'voice_budget', 'no voice minutes left this period');
    const id = randomId('vs_');
    await this.#putSession({ id, ctx: { userId: ctx.userId, tenantId: ctx.tenantId ?? null }, provider, startedAt: Date.now(), seconds: 0 });
    return { id, maxSeconds: Math.floor((left / this.rate) * 60) };
  }
  /** The browser reports elapsed seconds (heartbeat or end). Only grows; billed in whole seconds. */
  async tick(ctx, id, seconds, { end = false } = {}) {
    const s = await this.#getSession(id);
    if (!s || s.ctx.userId !== ctx.userId || (s.ctx.tenantId ?? null) !== (ctx.tenantId ?? null)) throw new SwarmError(404, 'no_session', 'no such voice session');
    const cap = Math.ceil((Date.now() - s.startedAt) / 1000) + 5; // cannot report more than wall-clock time
    const next = Math.min(Math.max(s.seconds, Math.floor(Number(seconds) || 0)), cap);
    const delta = next - s.seconds;
    s.seconds = next;
    // one browser reports one session in order, so read-then-write per session is enough here
    const u = await this.used(ctx.tenantId);
    const credits = Math.round((delta / 60) * this.rate * 1e6) / 1e6;
    await this.#setUsed(ctx.tenantId, { seconds: u.seconds + delta, credits: Math.round((u.credits + credits) * 1e6) / 1e6 });
    if (end) await this.#dropSession(id);
    else await this.#putSession(s);
    const left = await this.remaining(ctx);
    return { seconds: s.seconds, credits, remaining: left, stop: left <= 0 };
  }
}

const SESSION_TTL_MS = 6 * 3600_000;

/**
 * The plugin. Providers are configured on the server; the browser only gets what it needs to start.
 * @param {object} o
 * @param {{vapi?:{publicKey, assistant?}, elevenlabs?:{apiKey, agentId, connection?}, openai?:{apiKey, model?, voice?}, browser?:{}|false}} o.providers
 * @param {string} [o.default] provider id
 * @param {(ctx)=>boolean} [o.enabled] admin switch per tenant (console toggle)
 * @param {VoiceMeter} [o.meter]
 * @param {(ctx, app)=>string} [o.extraPrompt] added at the end of the voice prompt
 * @param {(ctx, app, defaultPrompt:string)=>string} [o.prompt] replaces the whole voice prompt
 * @param {string} [o.language='en'] language the voice speaks and listens in (e.g. "es-MX")
 * @param {string} [o.firstMessage] what the voice says first (Vapi), default "How can I help?"
 * @param {string[]} [o.skipTools] tools the voice never sees
 * @param {typeof fetch} [o.fetch]
 */
export function voicePlugin(o = {}) {
  const providers = { browser: {}, ...o.providers };
  if (o.providers?.browser === false) delete providers.browser;
  const meter = o.meter || new VoiceMeter();
  const doFetch = o.fetch || ((...a) => fetch(...a));
  const skip = new Set(['approval_decide', 'permission_set', 'approvals_pending', 'audit_log', ...(o.skipTools || [])]);
  const configured = () => Object.keys(providers).filter((id) => VOICE_PROVIDERS[id] && VOICE_PROVIDERS[id].needs.every((k) => providers[id][k]));
  const voiceTools = (app) => [...app.tools.values()].filter((t) => !skip.has(t.name) && !t.tags.some((x) => app.permissions.voiceBlacklist.has(x)));

  async function mint(id, ctx, app, session, origin) {
    const p = providers[id];
    const lang = o.language || 'en';
    const base = voicePrompt({ appName: app.info.name, manifest: app.manifest(app.publicUrl || ''), user: ctx, language: lang, extra: o.extraPrompt?.(ctx, app) || '' });
    const system = o.prompt ? o.prompt(ctx, app, base) : base;
    const tools = voiceTools(app);
    if (id === 'browser') return { provider: 'browser', language: lang };
    if (id === 'vapi') {
      return {
        provider: 'vapi', publicKey: p.publicKey,
        assistant: {
          model: { provider: 'openai', model: 'gpt-4.1-mini', ...(p.assistant?.model || {}), messages: [{ role: 'system', content: system }], tools: toolsFor('vapi', tools) },
          voice: p.assistant?.voice || { provider: 'vapi', voiceId: 'Elliot' },
          transcriber: p.assistant?.transcriber || { provider: 'deepgram', model: 'nova-3', language: lang.slice(0, 2), endpointing: 200 },
          firstMessage: p.assistant?.firstMessage ?? o.firstMessage ?? 'How can I help?',
          clientMessages: ['transcript', 'tool-calls', 'speech-update', 'status-update'],
          maxDurationSeconds: Math.min(1800, session.maxSeconds),
          metadata: { swarmSession: session.id },
        },
      };
    }
    if (id === 'elevenlabs') {
      const conn = p.connection || 'webrtc';
      const url = conn === 'webrtc'
        ? `https://api.elevenlabs.io/v1/convai/conversation/token?agent_id=${encodeURIComponent(p.agentId)}`
        : `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(p.agentId)}`;
      const r = await doFetch(url, { headers: { 'xi-api-key': p.apiKey } });
      if (!r.ok) throw new SwarmError(502, 'voice_provider', `ElevenLabs refused the session (HTTP ${r.status})`);
      const j = await r.json();
      return {
        provider: 'elevenlabs', connectionType: conn,
        ...(conn === 'webrtc' ? { conversationToken: j.token } : { signedUrl: j.signed_url }),
        overrides: p.overrides === false ? undefined : { agent: { prompt: { prompt: system }, language: lang.slice(0, 2) } },
        toolNames: tools.map((t) => t.name),
        maxSeconds: session.maxSeconds,
      };
    }
    if (id === 'openai') {
      const model = p.model || 'gpt-realtime-2.1';
      const r = await doFetch('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: { authorization: `Bearer ${p.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          expires_after: { anchor: 'created_at', seconds: 600 },
          session: { type: 'realtime', model, instructions: system, audio: { output: { voice: p.voice || 'marin' }, input: { transcription: { model: 'gpt-transcribe' } } }, tools: toolsFor('openai', tools), tool_choice: 'auto' },
        }),
      });
      if (!r.ok) throw new SwarmError(502, 'voice_provider', `OpenAI refused the session (HTTP ${r.status})`);
      const j = await r.json();
      return { provider: 'openai', clientSecret: j.value, expiresAt: j.expires_at, model, callsUrl: 'https://api.openai.com/v1/realtime/calls', maxSeconds: session.maxSeconds };
    }
    if (id === 'hiveflow') {
      const base = String(p.baseUrl || process.env.HIVEFLOW_URL || 'https://api.hiveflow.ai').replace(/\/+$/, '');
      const r = await doFetch(`${base}/api/swarm/voice/session`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          origin: p.origin || origin,
          site: { name: app.info.name },
          system,
          language: lang,
          firstMessage: p.firstMessage ?? o.firstMessage,
          tools: toolsFor('hiveflow', tools),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 402) throw new SwarmError(402, 'voice_budget', 'no Hiveflow credits left');
      if (!r.ok || !j.data?.webCall?.webCallUrl) throw new SwarmError(502, 'voice_provider', `Hiveflow refused the session (HTTP ${r.status})`);
      const d = j.data;
      // Hiveflow already created the call (assistant, tools as client tools, billing webhook): the browser
      // joins the room with the Vapi SDK (vapi.reconnect). Hiveflow ends it at its own maxSeconds.
      return { provider: 'vapi', via: 'hiveflow', webCall: { id: d.webCall.id, webCallUrl: d.webCall.webCallUrl }, hiveflowSession: d.sessionId, maxSeconds: Math.min(d.maxSeconds || session.maxSeconds, session.maxSeconds) };
    }
    throw new SwarmError(400, 'unknown_provider', `unknown voice provider ${id}`);
  }

  return {
    name: 'voice',
    meter,
    manifest: (m) => ({ ...m, voice: { ...(m.voice || {}), providers: configured(), default: o.default && configured().includes(o.default) ? o.default : configured()[0] } }),
    routes: async (req, res, url, app) => {
      if (!url.pathname.startsWith('/swarm/voice')) return false;
      if (!meter.shared && app.shared) meter.shared = app.shared; // several instances: share sessions and usage
      const ctx = await app.authenticate(req);
      if (!ctx) return send(res, 401, { error: 'sign in first', code: 'unauthenticated' });
      if (ctx.via !== 'session') return send(res, 403, { error: 'voice starts from the app screen', code: 'session_only' });
      if (o.enabled && !o.enabled(ctx)) return send(res, 403, { error: 'voice is turned off for this organization', code: 'voice_disabled' });
      const p = url.pathname;
      if (req.method === 'GET' && p === '/swarm/voice/config') {
        const list = configured();
        return send(res, 200, {
          providers: list.map((id) => ({ id, label: VOICE_PROVIDERS[id].label, toolResults: VOICE_PROVIDERS[id].toolResults })),
          default: o.default && list.includes(o.default) ? o.default : list[0] || null,
          language: o.language || 'en',
          remainingCredits: await meter.remaining(ctx), creditsPerMinute: meter.rate,
          tools: voiceTools(app).map((t) => ({ name: t.name, instant: t.instant, level: t.level })),
        });
      }
      if (req.method === 'POST' && p === '/swarm/voice/session') {
        const b = await readBody(req, 4e3);
        const id = String(b.provider || o.default || configured()[0] || '');
        if (!configured().includes(id)) return send(res, 400, { error: `voice provider "${id}" is not configured here`, code: 'unknown_provider' });
        const session = await meter.start(ctx, id);
        try {
          const origin = app.publicUrl || (typeof req.headers.origin === 'string' && /^https?:\/\//.test(req.headers.origin) ? req.headers.origin : `http://${req.headers.host}`);
          const cfg = await mint(id, ctx, app, session, origin);
          await app.audit.log({ ...ctx, actor: 'user' }, { kind: 'voice', action: 'voice_start', detail: { provider: id, session: session.id } });
          return send(res, 200, { session: session.id, maxSeconds: session.maxSeconds, ...cfg });
        } catch (e) { await meter.tick(ctx, session.id, 0, { end: true }).catch(() => {}); throw e; }
      }
      if (req.method === 'POST' && p === '/swarm/voice/usage') {
        const b = await readBody(req, 4e3);
        const r = await meter.tick(ctx, String(b.session || ''), b.seconds, { end: !!b.end });
        if (b.end) await app.audit.log({ ...ctx, actor: 'user' }, { kind: 'voice', action: 'voice_end', detail: { session: b.session, seconds: r.seconds } });
        return send(res, 200, r);
      }
      return send(res, 404, { error: 'not found', code: 'not_found' });
    },
  };
}
