// Voice in the browser. One contract for every provider:
//
//   const voice = createVoice({ ui: swarm.ui, sdk: { vapi: Vapi, elevenlabs: Conversation } });
//   await voice.start('vapi' | 'elevenlabs' | 'openai' | 'browser');
//   voice.tell('RESULTADO de backtest: …');   // queued while the assistant speaks
//   voice.stop();
//
// Tools run here: ui_* verbs go straight to the page (instant), every other tool goes to
// POST /api/tools/<name> with swarm-actor: voice, so the server applies permissions and the
// never-by-voice list. Slow tools answer at once ("working on it") and report a RESULTADO later.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(base, path, body, actor) {
  const r = await fetch(base + path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-swarm': '1', ...(actor ? { 'swarm-actor': actor } : {}) }, body: JSON.stringify(body ?? {}) });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!r.ok) { const e = new Error(data?.error || `HTTP ${r.status}`); e.status = r.status; e.code = data?.code; throw e; }
  return data;
}
async function get(base, path) {
  const r = await fetch(base + path, { credentials: 'same-origin', headers: { 'x-swarm': '1' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data?.error || `HTTP ${r.status}`); e.status = r.status; e.code = data?.code; throw e; }
  return data;
}

/** A short spoken summary of a tool result (the model gets the JSON too, cut to size). */
export function summarizeResult(name, r) {
  if (r == null) return 'listo';
  if (typeof r === 'string') return r.slice(0, 1200);
  if (r.error) return `error: ${r.error}`;
  const s = JSON.stringify(r);
  return s.length > 1500 ? `${s.slice(0, 1500)}…` : s;
}

/**
 * @param {object} o
 * @param {object} o.ui from @hiveflow/swarm-web createUi (perform)
 * @param {string} [o.base]
 * @param {{vapi?:any, elevenlabs?:any}} [o.sdk] the SDK classes (new Vapi(key) / Conversation)
 * @param {(state:string, text?:string)=>void} [o.onState] idle|connecting|listening|speaking|thinking|error
 * @param {(entry:{role:string,text:string})=>void} [o.onTranscript]
 * @param {number} [o.slowAfterMs=6000] tools slower than this answer "working on it" first
 * @param {(raw:string)=>Promise<boolean>|boolean} [o.command] browser provider: handle a phrase locally
 * @param {string} [o.agentUrl] browser provider: POST {text} here to let an LLM agent answer
 */
export function createVoice(o) {
  const base = o.base || '';
  const V = { provider: null, session: null, handle: null, speaking: false, speakingAt: 0, queue: [], startedAt: 0, beat: null, config: null, tools: new Map() };
  const state = (s, t) => { try { o.onState?.(s, t); } catch { /* */ } };
  const transcript = (role, text) => { if (text) try { o.onTranscript?.({ role, text }); } catch { /* */ } };
  const busy = () => V.speaking && Date.now() - V.speakingAt < 25_000;
  const talking = (on) => { V.speaking = on; V.speakingAt = Date.now(); if (!on) setTimeout(flush, 350); };

  /** Run one tool for the voice. */
  async function run(name, args = {}) {
    if (name.startsWith('ui_') && o.ui) {
      const { device, ...rest } = args || {};
      const op = name.slice(3);
      const r = await o.ui.perform(op, rest, 'voice');
      if (r?.error) throw Object.assign(new Error(r.error), { code: r.code });
      return r;
    }
    return post(base, `/api/tools/${encodeURIComponent(name)}`, args, 'voice');
  }
  /** Runs a tool; if it takes long, answers "working on it" and reports the result later. */
  async function runForVoice(name, args) {
    const slowAfter = o.slowAfterMs ?? 6000;
    const p = run(name, args).then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));
    const first = await Promise.race([p, sleep(slowAfter).then(() => null)]);
    const fmt = (x) => (x.ok ? summarizeResult(name, x.r) : `error (${x.e.code || 'error'}): ${x.e.message}`);
    if (first) return { now: fmt(first), isError: !first.ok };
    p.then((x) => tell(`${x.ok ? 'RESULTADO' : 'ERROR'} de ${name}: ${fmt(x)}. Díselo al usuario en una o dos frases.`));
    return { now: 'Trabajando en eso; el resultado llega en un momento. Dile al usuario que ya empezaste.', isError: false };
  }

  // ---------------------------------------------------------------- queued messages to the model
  function tell(text, urgent = false) {
    V.queue[urgent ? 'unshift' : 'push'](text);
    flush();
  }
  function flush() {
    if (!V.handle || busy() || !V.queue.length) return;
    const text = V.queue.splice(0).join('\n\n');
    V.handle.inject(text);
  }

  // ---------------------------------------------------------------- providers
  const adapters = {
    async vapi(cfg) {
      const Vapi = o.sdk?.vapi;
      if (!Vapi) throw new Error('load @vapi-ai/web and pass it as sdk.vapi');
      const vapi = new Vapi(cfg.publicKey);
      const handled = new Set();
      vapi.on('call-start', () => state('listening'));
      vapi.on('speech-start', () => { talking(true); state('speaking'); });
      vapi.on('speech-end', () => { talking(false); state('listening'); });
      vapi.on('call-end', () => stop());
      vapi.on('error', (e) => { state('error', e?.message || 'voice call failed'); stop(); });
      vapi.on('message', async (m) => {
        if (m?.type === 'transcript' && m.transcriptType === 'final') transcript(m.role === 'assistant' ? 'assistant' : 'user', m.transcript);
        if (m?.type !== 'tool-calls') return;
        for (const tc of m.toolCallList || []) {
          if (handled.has(tc.id)) continue;
          handled.add(tc.id);
          const name = tc.function?.name;
          let args = tc.function?.arguments || {};
          if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
          state('thinking');
          const r = await runForVoice(name, args);
          // Vapi client tools cannot return a value: the result goes back as context
          tell(`RESULTADO de ${name}: ${r.now}`);
        }
      });
      await vapi.start(cfg.assistant);
      return {
        inject: (text) => vapi.send({ type: 'add-message', message: { role: 'system', content: text }, triggerResponseEnabled: true }),
        stop: () => vapi.stop(),
        mute: (on) => vapi.setMuted(on),
      };
    },

    async elevenlabs(cfg) {
      const Conversation = o.sdk?.elevenlabs;
      if (!Conversation) throw new Error('load @elevenlabs/client and pass Conversation as sdk.elevenlabs');
      const clientTools = {};
      for (const name of cfg.toolNames || []) {
        clientTools[name] = async (params) => {
          state('thinking');
          const r = await runForVoice(name, params || {});
          if (r.isError) throw new Error(r.now);
          return r.now;
        };
      }
      const conv = await Conversation.startSession({
        ...(cfg.conversationToken ? { conversationToken: cfg.conversationToken, connectionType: 'webrtc' } : { signedUrl: cfg.signedUrl, connectionType: 'websocket' }),
        ...(cfg.overrides ? { overrides: cfg.overrides } : {}),
        clientTools,
        onConnect: () => state('listening'),
        onDisconnect: () => stop(),
        onError: (msg) => state('error', String(msg)),
        onModeChange: ({ mode }) => { talking(mode === 'speaking'); state(mode === 'speaking' ? 'speaking' : 'listening'); },
        onMessage: ({ message, role }) => transcript(role === 'agent' ? 'assistant' : 'user', message),
      });
      return {
        inject: (text) => conv.sendUserMessage(text),
        context: (text) => conv.sendContextualUpdate(text),
        stop: () => conv.endSession(),
        mute: (on) => conv.setMicMuted(on),
      };
    },

    async openai(cfg) {
      const pc = new RTCPeerConnection();
      const audio = new Audio();
      audio.autoplay = true;
      pc.ontrack = (e) => { audio.srcObject = e.streams[0]; };
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      pc.addTrack(mic.getTracks()[0]);
      const dc = pc.createDataChannel('oai-events');
      const sendEv = (ev) => { if (dc.readyState === 'open') dc.send(JSON.stringify(ev)); };
      const done = new Set();
      dc.onmessage = async (msg) => {
        let ev; try { ev = JSON.parse(msg.data); } catch { return; }
        if (ev.type === 'output_audio_buffer.started' || ev.type === 'response.output_audio.delta') { if (!V.speaking) { talking(true); state('speaking'); } }
        if (ev.type === 'output_audio_buffer.stopped' || ev.type === 'response.done') { if (V.speaking) { talking(false); state('listening'); } }
        if (ev.type === 'conversation.item.input_audio_transcription.completed') transcript('user', ev.transcript);
        if (ev.type === 'response.output_audio_transcript.done') transcript('assistant', ev.transcript);
        if (ev.type === 'error') state('error', ev.error?.message || 'realtime error');
        if (ev.type === 'response.function_call_arguments.done' && !done.has(ev.call_id)) {
          done.add(ev.call_id);
          let args = {}; try { args = ev.arguments ? JSON.parse(ev.arguments) : {}; } catch { /* */ }
          state('thinking');
          const r = await runForVoice(ev.name, args);
          sendEv({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: ev.call_id, output: r.now } });
          sendEv({ type: 'response.create' });
        }
      };
      dc.onopen = () => state('listening');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const r = await fetch(cfg.callsUrl, { method: 'POST', body: offer.sdp, headers: { authorization: `Bearer ${cfg.clientSecret}`, 'content-type': 'application/sdp' } });
      if (!r.ok) throw new Error(`OpenAI Realtime refused the call (HTTP ${r.status})`);
      await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
      return {
        inject: (text) => { sendEv({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } }); sendEv({ type: 'response.create' }); },
        stop: () => { try { dc.close(); } catch { /* */ } pc.close(); mic.getTracks().forEach((t) => t.stop()); },
        mute: (on) => mic.getTracks().forEach((t) => { t.enabled = !on; }),
      };
    },

    async browser(cfg) {
      const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
      const speak = (text) => new Promise((res) => {
        if (!globalThis.speechSynthesis) return res();
        const u = new SpeechSynthesisUtterance(String(text).slice(0, 600));
        u.lang = cfg.language || 'es-MX';
        let done = false;
        const finish = () => { if (done) return; done = true; talking(false); state('listening'); res(); };
        u.onstart = () => { talking(true); state('speaking'); };
        u.onend = u.onerror = finish;
        // some browsers (and headless ones) never fire onend: do not hang the conversation on it
        setTimeout(finish, 2000 + String(text).length * 90);
        speechSynthesis.speak(u);
      });
      let rec = null;
      let alive = true;
      const heard = async (text) => {
        transcript('user', text);
        state('thinking');
        try {
          if (o.command && (await o.command(text, { run, speak }))) return;
          if (o.agentUrl) { const r = await post(base, o.agentUrl, { text }, 'voice'); transcript('assistant', r.text); await speak(r.text); return; }
          await speak('No entendí. Prueba con "abre" y el nombre de una sección.');
        } catch (e) { await speak(`Hubo un error: ${e.message}`); }
      };
      if (SR) {
        rec = new SR();
        rec.lang = cfg.language || 'es-MX';
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = (e) => { const r = e.results[e.results.length - 1]; if (r.isFinal) heard(r[0].transcript.trim()); };
        rec.onend = () => { if (alive) try { rec.start(); } catch { /* */ } };
        rec.start();
      }
      state('listening');
      return {
        inject: (text) => { transcript('assistant', text); speak(text.replace(/^(RESULTADO|AVANCE|RESPUESTA|PERMISO|ERROR) de [^:]+:\s*/, '').replace(/\. Díselo.*$/, '')); },
        stop: () => { alive = false; try { rec?.stop(); } catch { /* */ } speechSynthesis?.cancel(); },
        mute: () => {},
        heard, // for tests and typed input
      };
    },
  };

  // ---------------------------------------------------------------- lifecycle
  async function config() { V.config = await get(base, '/swarm/voice/config'); return V.config; }

  async function start(provider) {
    if (V.handle) await stop();
    state('connecting');
    try {
      const cfg = await post(base, '/swarm/voice/session', { provider });
      V.provider = cfg.provider;
      V.session = cfg.session;
      V.startedAt = Date.now();
      V.queue = [];
      V.handle = await adapters[cfg.provider](cfg);
      V.beat = setInterval(async () => {
        try {
          const u = await post(base, '/swarm/voice/usage', { session: V.session, seconds: Math.floor((Date.now() - V.startedAt) / 1000) });
          if (u.stop) { tell('Se acabaron los minutos de voz. Despídete en una frase.', true); setTimeout(stop, 6000); }
        } catch { /* keep talking; the end report will settle it */ }
      }, 15_000);
      if (cfg.maxSeconds) setTimeout(() => { if (V.session === cfg.session) stop(); }, cfg.maxSeconds * 1000);
      return { provider: cfg.provider, session: cfg.session };
    } catch (e) {
      state('error', e.message);
      V.handle = null;
      throw e;
    }
  }
  async function stop() {
    const h = V.handle;
    const session = V.session;
    V.handle = null;
    V.session = null;
    clearInterval(V.beat);
    V.queue = [];
    V.speaking = false;
    if (h) try { await h.stop(); } catch { /* */ }
    if (session) await post(base, '/swarm/voice/usage', { session, seconds: Math.floor((Date.now() - V.startedAt) / 1000), end: true }).catch(() => {});
    state('idle');
  }

  /** Server events the voice should hear about (approval cards, agent progress). */
  function onServerEvent(ev) {
    if (!V.handle) return;
    if (ev.type === 'approval') tell(`PERMISO: ${ev.label}${ev.summary ? ` (${ev.summary})` : ''} espera en la pantalla. Dile al usuario que lo apruebe o lo niegue ahí.`, true);
    if (ev.type === 'agent-progress') tell(`AVANCE de ${ev.agent || 'un agente'}: ${ev.text}. Cuéntalo en una frase.`);
    if (ev.type === 'agent-answer') tell(`RESPUESTA de ${ev.agent || 'un agente'}: ${String(ev.text).slice(0, 1500)}. Resúmela en dos frases.`);
  }

  return {
    config, start, stop, tell, run, onServerEvent,
    get active() { return !!V.handle; },
    get provider() { return V.provider; },
    get handle() { return V.handle; },
    _adapters: adapters,
  };
}
