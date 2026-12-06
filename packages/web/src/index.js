// Swarm Protocol in the browser. The AI's hands on the screen: it lists what the person sees,
// sets values and presses buttons for the voice or an agent, asks permission for delicate controls,
// shows the permission card, and confirms (ack) every verb to the server.
//
//   import { startSwarmPage } from '@swarmprotocol/web';
//   const swarm = startSwarmPage({ sections: { home: { label: 'Home', open: () => go('home') } } });
//
// UI texts are English by default; pass `strings` (merged over DEFAULT_STRINGS) to localize them.
//
// Mark controls in your HTML: data-swarm="order-send" (stable id), data-swarm-level="sensitive"
// (asks before the AI presses it), data-swarm-never (the AI never touches it).

const DEFAULT_NEVER = ['input[type="password"]', 'input[type="file"]', '[data-swarm-never]', '[data-swarm-never] *', '.swarm-consent', '.swarm-consent *'];
const CONTROL_SEL = 'button, input, select, textarea, a[href], [role="button"], [role="tab"], [role="switch"], [data-swarm]';

/** Texts shown on the page. Override any of them with the `strings` option. */
export const DEFAULT_STRINGS = {
  actorBadge: { agent: 'agent', voice: 'voice', user: 'you' },
  actorName: { voice: 'The voice', agent: 'An agent', user: 'You' },
  actorUnknown: 'The AI',
  permissionsRegion: 'Permissions',
  permissionTitle: '✋ Permission',
  wants: 'wants to',
  criticalWarning: 'Critical action: it always asks, and you can only approve it with a click.',
  allowOnce: 'Allow once',
  allowAlways: 'Allow always',
  deny: 'Deny',
};
/** Merges app texts over the English defaults (one level deep for the actor maps). */
export function mergeStrings(strings = {}) {
  const out = { ...DEFAULT_STRINGS, ...strings };
  for (const k of ['actorBadge', 'actorName']) out[k] = { ...DEFAULT_STRINGS[k], ...(strings[k] || {}) };
  return out;
}

export { exposeWebMcp, webMcpContext, WEBMCP_HIDDEN, webMcpAnnotations } from './webmcp.js';
import { exposeWebMcp } from './webmcp.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch with the same-origin marker the server's CSRF check expects. */
export async function api(method, path, body, { actor, base = '', headers = {}, signal } = {}) {
  const r = await fetch(base + path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-swarm': '1', ...(actor ? { 'swarm-actor': actor } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!r.ok) { const e = new Error(data?.error || `HTTP ${r.status}`); e.status = r.status; e.code = data?.code; throw e; }
  return data;
}

// ------------------------------------------------------------------ the screen connection

/**
 * Opens the event stream (fetch + ReadableStream, so it works with cookies or an Authorization header),
 * reconnects with backoff, and tells the server when this screen is the active one.
 */
export function connect({ base = '', headers = {}, device = 'web', label = document.title, onEvent = () => {}, onStatus = () => {} } = {}) {
  let closed = false;
  let screenId = null;
  let ctrl = null;
  let tries = 0;
  const run = async () => {
    while (!closed) {
      ctrl = new AbortController();
      try {
        onStatus('connecting');
        const r = await fetch(`${base}/swarm/events?device=${encodeURIComponent(device)}&label=${encodeURIComponent(label || '')}`, { headers: { 'x-swarm': '1', ...headers }, credentials: 'same-origin', signal: ctrl.signal });
        if (r.status === 401) { onStatus('unauthenticated'); await sleep(5000); continue; }
        if (!r.ok || !r.body) throw new Error(`events: HTTP ${r.status}`);
        tries = 0;
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const data = chunk.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
            if (!data) continue;
            let ev; try { ev = JSON.parse(data); } catch { continue; }
            if (ev.type === 'ready') { screenId = ev.screenId; onStatus('connected'); markActive(); }
            // never await here: a UI verb may wait for a permission card that arrives on this same stream
            Promise.resolve().then(() => onEvent(ev)).catch((e) => console.warn('[swarm] event handler', e));
          }
        }
      } catch (e) {
        if (closed) return;
        if (e?.name !== 'AbortError') console.warn('[swarm] events', e?.message || e);
      }
      onStatus('disconnected');
      tries += 1;
      await sleep(Math.min(30_000, 500 * 2 ** Math.min(tries, 6)));
    }
  };
  let lastActive = 0;
  const markActive = () => {
    if (!screenId || Date.now() - lastActive < 3000) return;
    lastActive = Date.now();
    fetch(`${base}/swarm/screen/active`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-swarm': '1', ...headers }, body: JSON.stringify({ screenId }) }).catch(() => {});
  };
  const onFocus = () => markActive();
  addEventListener('focus', onFocus);
  addEventListener('pointerdown', onFocus, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) markActive(); });
  run();
  return {
    get screenId() { return screenId; },
    markActive,
    close() { closed = true; ctrl?.abort(); removeEventListener('focus', onFocus); removeEventListener('pointerdown', onFocus, true); },
  };
}

// ------------------------------------------------------------------ the inventory and the verbs

/**
 * @param {object} o
 * @param {Record<string,{label:string, description?:string, open:(params:object, id?:string)=>any}>} [o.sections]
 * @param {() => string} [o.currentSection]
 * @param {Record<string,(args:object, actor:string)=>any>} [o.ops] custom verbs (e.g. chart, draw)
 * @param {Array<[string,string,string?,string?]>} [o.sensitive] [selector, permission key, level, label]
 * @param {string[]} [o.never] selectors the AI never touches
 * @param {() => Element} [o.root] where the current section lives
 * @param {string} [o.base] server base URL
 * @param {(entry:object)=>void} [o.onActivity]
 * @param {object} [o.strings] texts merged over DEFAULT_STRINGS
 */
export function createUi(o = {}) {
  const sections = o.sections || {};
  const ops = o.ops || {};
  const sensitive = o.sensitive || [];
  const txt = mergeStrings(o.strings);
  const never = [...DEFAULT_NEVER, ...(o.never || [])];
  const root = o.root || (() => document.querySelector('[data-swarm-section].active, main') || document.body);
  let auto = 0;

  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden], [aria-hidden="true"]');
  const forbidden = (el) => never.some((sel) => { try { return el.matches(sel); } catch { return false; } });
  function idOf(el) {
    if (el.dataset.swarm) return el.dataset.swarm;
    if (el.id) return `#${el.id}`;
    if (!el.dataset.swarmAuto) el.dataset.swarmAuto = `c${++auto}`;
    return `@${el.dataset.swarmAuto}`;
  }
  function find(id) {
    const s = String(id || '');
    try {
      if (s.startsWith('@')) return document.querySelector(`[data-swarm-auto="${CSS.escape(s.slice(1))}"]`);
      if (s.startsWith('#')) return document.querySelector(s);
      return document.querySelector(`[data-swarm="${CSS.escape(s)}"]`);
    } catch { return null; }
  }
  function labelOf(el) {
    const lab = el.labels?.[0]?.textContent || el.closest('label')?.textContent;
    const own = ['BUTTON', 'A'].includes(el.tagName) || el.getAttribute('role') ? el.textContent : '';
    return (el.getAttribute('aria-label') || el.dataset.swarmLabel || own?.trim() || lab || el.placeholder || el.title || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  }
  function permissionOf(el) {
    if (el.dataset.swarmLevel && el.dataset.swarmLevel !== 'free') return { key: el.dataset.swarmKey || `ui:${idOf(el).replace(/^[#@]/, '')}`, level: el.dataset.swarmLevel, label: el.dataset.swarmLabel || labelOf(el) };
    const hit = sensitive.find(([sel]) => { try { return el.matches(sel); } catch { return false; } });
    return hit ? { key: hit[1], level: hit[2] || 'sensitive', label: hit[3] || labelOf(el) } : null;
  }
  function kindOf(el) {
    if (el.tagName === 'SELECT') return 'select';
    if (el.tagName === 'TEXTAREA') return 'text';
    if (el.tagName === 'INPUT') return { range: 'slider', checkbox: 'checkbox', radio: 'radio', number: 'number' }[el.type] || 'field';
    if (el.tagName === 'A') return 'link';
    return 'button';
  }
  function controls({ all = false } = {}) {
    const roots = [root(), ...(all ? [...document.querySelectorAll('nav, header, [data-swarm-global]')] : [])].filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const r of roots) for (const el of r.querySelectorAll(CONTROL_SEL)) {
      if (seen.has(el) || !visible(el) || out.length >= 300) continue;
      seen.add(el);
      const c = { id: idOf(el), kind: kindOf(el), label: labelOf(el) };
      if (forbidden(el)) { out.push({ ...c, blocked: 'only the user' }); continue; }
      if (el.tagName === 'SELECT') { c.value = el.value; c.options = [...el.options].slice(0, 40).map((x) => x.value); }
      else if (el.type === 'checkbox' || el.type === 'radio') c.value = el.checked;
      else if ('value' in el && el.tagName !== 'BUTTON') c.value = String(el.value).slice(0, 200);
      if (el.type === 'range') Object.assign(c, { min: +el.min, max: +el.max, step: +el.step || 1 });
      if (el.disabled) c.disabled = true;
      if (el.getAttribute('aria-pressed') === 'true' || el.classList.contains('active')) c.on = true;
      const pm = permissionOf(el);
      if (pm) c.permission = pm.level;
      out.push(c);
    }
    return out;
  }
  function flash(el, text, actor) {
    const r = el.getBoundingClientRect();
    const box = document.createElement('div');
    box.className = 'swarm-touch';
    box.style.cssText = `left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px`;
    box.innerHTML = `<span>${esc(txt.actorBadge[actor] || txt.actorBadge.user)}${text ? ` · ${esc(text)}` : ''}</span>`;
    document.body.append(box);
    setTimeout(() => box.remove(), text ? 4000 : 1400);
  }
  async function ask(pm, summary, actor) {
    await api('POST', '/swarm/approvals/request', { key: pm.key, level: pm.level, label: pm.label, summary }, { actor, base: o.base });
  }
  const log = (entry) => { try { o.onActivity?.(entry); } catch { /* */ } };

  /** Runs one verb. Returns a plain object; errors come back as { error, code } so the AI can read them. */
  async function perform(op, args = {}, actor = 'agent') {
    try {
      if (ops[op]) return (await ops[op](args, actor)) ?? { ok: true };
      if (op === 'state') {
        const cur = o.currentSection?.() ?? null;
        const heads = [...(root()?.querySelectorAll('h1, h2, h3') || [])].map((h) => h.textContent.trim()).filter(Boolean).slice(0, 20);
        return { ok: true, section: cur, sections: Object.entries(sections).map(([id, s]) => ({ id, label: s.label })), panels: heads, controls: controls(args) };
      }
      if (op === 'open') {
        const s = sections[args.section];
        if (!s) return { error: `unknown section "${args.section}"; sections: ${Object.keys(sections).join(', ')}`, code: 'unknown_section' };
        await s.open(args.params || {}, args.id);
        await sleep(50);
        log({ actor, action: 'open', detail: { section: args.section, id: args.id } });
        return { ok: true, section: args.section };
      }
      if (op === 'notify') { toast(args.text, args.level); return { ok: true }; }
      if (op === 'scroll') {
        const scroller = root() || document.scrollingElement;
        if (args.to === 'top') scroller.scrollTo?.({ top: 0, behavior: 'smooth' });
        else if (args.to === 'bottom') scroller.scrollTo?.({ top: scroller.scrollHeight, behavior: 'smooth' });
        else { const t = find(args.to); if (!t) return { error: 'no such control', code: 'no_control' }; t.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return { ok: true };
      }
      const el = find(args.control);
      if (!el || !visible(el)) return { error: `control ${args.control} is not on the screen; call ui_state again`, code: 'no_control' };
      if (forbidden(el)) return { error: 'only the user touches that control (keys, passwords, permissions)', code: 'forbidden_control', status: 403 };
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (op === 'highlight') { flash(el, args.text || '', actor); return { ok: true }; }
      if (el.disabled) return { error: 'that control is disabled', code: 'disabled' };
      const pm = permissionOf(el);
      const label = labelOf(el);
      if (op === 'set') {
        if (pm && actor !== 'user') await ask(pm, `${label}: ${args.value}`, actor);
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = args.value === true || args.value === 'true';
        else if (el.tagName === 'SELECT') {
          if (![...el.options].some((x) => x.value === String(args.value))) return { error: `valid options: ${[...el.options].map((x) => x.value).join(', ')}`, code: 'bad_option' };
          el.value = String(args.value);
        } else el.value = String(args.value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        flash(el, '', actor);
        log({ actor, action: 'set', detail: { control: label || args.control, value: el.type === 'password' ? '•••' : args.value } });
        return { ok: true, control: args.control, value: el.type === 'checkbox' ? el.checked : el.value };
      }
      if (op === 'click') {
        if (pm && actor !== 'user') await ask(pm, label, actor);
        flash(el, '', actor);
        el.click();
        log({ actor, action: 'click', detail: { control: label || args.control } });
        await sleep(300);
        return { ok: true, clicked: label, section: o.currentSection?.() ?? null };
      }
      return { error: `unknown verb ${op}`, code: 'unknown_verb' };
    } catch (e) {
      return { error: e.message || String(e), code: e.code || 'ui_error', status: e.status };
    }
  }
  return { perform, controls, find, labelOf };
}

// ------------------------------------------------------------------ the permission card

export function createConsent({ base = '', container, strings } = {}) {
  const txt = mergeStrings(strings);
  let box = container;
  const ensure = () => {
    if (!box) { box = document.createElement('div'); box.className = 'swarm-consent'; box.setAttribute('role', 'region'); box.setAttribute('aria-label', txt.permissionsRegion); document.body.append(box); }
    return box;
  };
  function show(ev) {
    if (ensure().querySelector(`[data-id="${CSS.escape(ev.id)}"]`)) return;
    const card = document.createElement('div');
    card.className = `swarm-card ${ev.level}`;
    card.dataset.id = ev.id;
    card.setAttribute('role', 'alertdialog');
    card.innerHTML = `<div class="swarm-card-h">${esc(txt.permissionTitle)}</div>
      <div><b>${esc(txt.actorName[ev.actor] || txt.actorUnknown)}${ev.agentId ? ` (${esc(ev.agentId)})` : ''}</b> ${esc(txt.wants)}: <b>${esc(ev.label)}</b></div>
      ${ev.summary ? `<div class="swarm-card-sum">${esc(ev.summary)}</div>` : ''}
      ${ev.level === 'critical' ? `<div class="swarm-card-warn">${esc(txt.criticalWarning)}</div>` : ''}
      <div class="swarm-card-row"><button data-d="once" class="primary">${esc(txt.allowOnce)}</button>${ev.canAllowAlways ? `<button data-d="always">${esc(txt.allowAlways)}</button>` : ''}<button data-d="deny" class="deny">${esc(txt.deny)}</button></div>`;
    card.querySelectorAll('[data-d]').forEach((b) => { b.onclick = async () => {
      card.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try { await api('POST', `/swarm/approvals/${encodeURIComponent(ev.id)}`, { decision: b.dataset.d, via: 'click' }, { base, actor: 'user' }); }
      catch (e) { toast(e.message, 'error'); }
      card.remove();
    }; });
    box.append(card);
    try { navigator.vibrate?.(80); } catch { /* */ }
    card.querySelector('button')?.focus();
  }
  function done(ev) { box?.querySelector(`[data-id="${CSS.escape(ev.id)}"]`)?.remove(); }
  return { show, done };
}

// ------------------------------------------------------------------ toasts

export function toast(text, level = 'info') {
  let host = document.querySelector('.swarm-toasts');
  if (!host) { host = document.createElement('div'); host.className = 'swarm-toasts'; host.setAttribute('aria-live', 'polite'); document.body.append(host); }
  const t = document.createElement('div');
  t.className = `swarm-toast ${level}`;
  t.textContent = String(text || '').slice(0, 300);
  host.append(t);
  setTimeout(() => t.remove(), 4500);
}

// ------------------------------------------------------------------ embed transport (postMessage)

/** Inside an iframe: accept UI verbs from an allowed parent (the hub) and answer each one. */
export function listenEmbed(ui, { allowedOrigins = [] } = {}) {
  const ok = new Set(allowedOrigins);
  const onMsg = async (e) => {
    if (!ok.has(e.origin) || e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.swarm !== 'ui' || typeof m.id !== 'string') return;
    const result = await ui.perform(String(m.op), m.args || {}, m.actor === 'voice' ? 'voice' : 'agent');
    window.parent.postMessage({ swarm: 'ui-result', id: m.id, result }, e.origin);
  };
  addEventListener('message', onMsg);
  window.parent?.postMessage({ swarm: 'ready' }, '*');
  return () => removeEventListener('message', onMsg);
}
/** In the hub: send a verb to an embedded app and wait for its answer. */
export function embedClient(iframe, origin, { timeoutMs = 15_000 } = {}) {
  const waiting = new Map();
  addEventListener('message', (e) => {
    if (e.origin !== origin || e.source !== iframe.contentWindow) return;
    const m = e.data;
    if (m?.swarm === 'ui-result' && waiting.has(m.id)) { waiting.get(m.id)(m.result); waiting.delete(m.id); }
  });
  return {
    request(op, args = {}, actor = 'voice') {
      const id = Math.random().toString(36).slice(2);
      return new Promise((resolve) => {
        const t = setTimeout(() => { waiting.delete(id); resolve({ error: 'the embedded app did not answer', code: 'screen_timeout' }); }, timeoutMs);
        waiting.set(id, (r) => { clearTimeout(t); resolve(r); });
        iframe.contentWindow.postMessage({ swarm: 'ui', id, op, args, actor }, origin);
      });
    },
  };
}

// ------------------------------------------------------------------ all together

/**
 * Wires a page: connects the screen, runs UI verbs from the server and acks them, shows permission
 * cards and toasts. Pass `strings` to localize the card texts. `webmcp`: 'auto' (default) | 'on' | 'off' |
 * { mode, include, exclude, exposedTo } — see exposeWebMcp(). Returns { ui, consent, connection } — the voice uses ui.perform for instant verbs.
 */
export function startSwarmPage(o = {}) {
  injectStyle();
  const ui = createUi(o);
  const consent = createConsent({ base: o.base, strings: o.strings });
  const connection = connect({
    base: o.base, headers: o.headers, device: o.device || 'web', label: o.label,
    onStatus: o.onStatus,
    onEvent: async (ev) => {
      if (ev.type === 'ui') {
        const result = await ui.perform(ev.op, ev.args || {}, ev.actor || 'agent');
        await api('POST', `/swarm/ui/${encodeURIComponent(ev.id)}`, result, { base: o.base }).catch(() => {});
      } else if (ev.type === 'approval') consent.show(ev);
      else if (ev.type === 'approval-done') consent.done(ev);
      else if (ev.type === 'ready') for (const p of ev.pending || []) consent.show(p);
      o.onEvent?.(ev);
    },
  });
  if (o.embed) listenEmbed(ui, o.embed);
  // WebMCP is optional: 'auto' (default) registers the tools when the browser supports it, 'off' never does.
  const webmcp = exposeWebMcp({ base: o.base, ui, ...(typeof o.webmcp === 'object' ? o.webmcp : { mode: o.webmcp ?? 'auto' }) })
    .catch((e) => { console.warn('[swarm] WebMCP', e); return { registered: [], reason: 'error', error: e }; });
  return { ui, consent, connection, webmcp, api: (m, p, b, opt) => api(m, p, b, { base: o.base, ...opt }), toast };
}

let styled = false;
export function injectStyle() {
  if (styled || document.querySelector('style[data-swarm]')) return;
  styled = true;
  const s = document.createElement('style');
  s.dataset.swarm = '1';
  s.textContent = `
.swarm-consent{position:fixed;right:16px;bottom:16px;display:flex;flex-direction:column;gap:10px;z-index:2147483000;max-width:min(380px,calc(100vw - 32px))}
.swarm-card{background:var(--swarm-bg,#111821);color:var(--swarm-fg,#e6edf3);border:1px solid var(--swarm-line,#2b3a4e);border-radius:14px;padding:14px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px #0006}
.swarm-card.critical{border-color:#e5534b}
.swarm-card-h{font-weight:700;margin-bottom:6px}
.swarm-card-sum{margin:6px 0;padding:6px 8px;border-radius:8px;background:#0003;font-size:13px}
.swarm-card-warn{color:#ff7b72;font-size:12.5px;margin:6px 0}
.swarm-card-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.swarm-card button{flex:1;min-width:96px;padding:9px 10px;border-radius:10px;border:1px solid var(--swarm-line,#2b3a4e);background:transparent;color:inherit;cursor:pointer;font:inherit}
.swarm-card button.primary{background:var(--swarm-accent,#2f81f7);border-color:var(--swarm-accent,#2f81f7);color:#fff}
.swarm-card button.deny{color:#ff7b72}
.swarm-toasts{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:flex;flex-direction:column;gap:6px;z-index:2147483001}
.swarm-toast{background:#111821;color:#e6edf3;border:1px solid #2b3a4e;border-radius:10px;padding:8px 12px;font:13px system-ui,sans-serif}
.swarm-toast.error{border-color:#e5534b}.swarm-toast.success{border-color:#3fb950}.swarm-toast.warning{border-color:#d29922}
.swarm-touch{position:fixed;border:2px solid var(--swarm-accent,#2f81f7);border-radius:8px;pointer-events:none;z-index:2147482999;animation:swarm-pulse 1.2s ease-out}
.swarm-touch span{position:absolute;top:-22px;left:0;background:var(--swarm-accent,#2f81f7);color:#fff;font:11px system-ui,sans-serif;padding:2px 6px;border-radius:6px;white-space:nowrap}
@keyframes swarm-pulse{from{box-shadow:0 0 0 6px #2f81f755}to{box-shadow:0 0 0 0 #2f81f700}}
@media (prefers-reduced-motion:reduce){.swarm-touch{animation:none}}`;
  document.head.append(s);
}
