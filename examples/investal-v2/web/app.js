// Investal v2 page. Every action calls the same tools the AI uses (/api/tools/<name>); the framework
// (swarm-web) lets the voice and connected agents move this screen with the ui_* verbs.
import { startSwarmPage, api, toast } from '/m/swarm-web.js';
import { createVoice } from '/m/swarm-voice.js';
import { sma, ema, rsi } from '/m/ind-math.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 2) => (n == null || Number.isNaN(+n) ? '—' : (+n).toLocaleString('es-MX', { maximumFractionDigits: d, minimumFractionDigits: Math.min(d, 2) }));
const pct = (n) => (n == null ? '—' : `<span class="${n >= 0 ? 'up' : 'dn'}">${n >= 0 ? '+' : ''}${fmt(n)}%</span>`);
const tool = (name, args = {}) => api('POST', `/api/tools/${name}`, args);

const me = await fetch('/api/me', { headers: { 'x-swarm': '1' } }).then((r) => (r.ok ? r.json() : null));
if (!me) location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
$('#me').textContent = me?.email || '';

const state = { tab: 'inicio', chart: { symbol: 'GC=F', interval: '1d', type: 'candles', indicators: ['sma20'] } };
const SECTIONS = { inicio: 'Inicio', mercados: 'Mercados', grafica: 'Gráfica', noticias: 'Noticias', polymarket: 'Polymarket', simulador: 'Simulador', algoritmos: 'Algoritmos', coach: 'Coach', aprender: 'Aprender', cerebro: 'Cerebro', ajustes: 'Ajustes' };
$('#tabs').innerHTML = Object.entries(SECTIONS).map(([id, label]) => `<button role="tab" data-swarm="tab-${id}" data-tab="${id}">${label}</button>`).join('');
$('#tabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) open(b.dataset.tab); };

// ------------------------------------------------------------------ sections
const views = {
  async inicio() {
    const [pf, lessons] = await Promise.all([tool('sim_portfolio').catch(() => null), tool('coach_lessons').catch(() => [])]);
    return `<h1>Hola${me?.name ? `, ${esc(me.name)}` : ''}</h1>
      <div class="card"><h2>Tu cuenta del simulador</h2>${pf ? `<p>Valor <b>${fmt(pf.account?.value ?? pf.value)}</b> USD · Efectivo ${fmt(pf.account?.cash ?? pf.cash)} USD · ${(pf.positions || []).length} posiciones</p>` : '<p>—</p>'}</div>
      <div class="card"><h2>Lecciones del coach</h2>${(lessons || []).slice(0, 5).map((l) => `<p><b>${esc(l.title)}</b> ${esc(l.body)}</p>`).join('') || '<p>Todavía no hay lecciones: cierra una operación en el simulador.</p>'}</div>`;
  },
  async mercados() {
    const wl = await tool('watchlist_get').catch(() => []);
    return `<h1>Mercados</h1><div class="card"><div class="row"><input id="wl-sym" data-swarm="watchlist-symbol" placeholder="Símbolo (AAPL, GC=F, BTC-USD)"><button data-swarm="watchlist-add" id="wl-add">Agregar</button>
      <button data-swarm="watchlist-clear" data-swarm-level="sensitive" data-swarm-label="Vaciar la watchlist" id="wl-clear">Vaciar</button></div>
      <table><tr><th>Símbolo</th><th>Nombre</th><th>Precio</th><th>Día</th><th></th></tr>${wl.map((q) => `<tr><td><b>${esc(q.symbol)}</b></td><td>${esc(q.name || '')}</td><td>${fmt(q.price)} ${esc(q.currency || '')}</td><td>${pct(q.changePct)}</td><td><button data-chart="${esc(q.symbol)}">Gráfica</button></td></tr>`).join('') || '<tr><td colspan="5">Watchlist vacía</td></tr>'}</table></div>`;
  },
  async grafica() {
    const c = state.chart;
    return `<h1>Gráfica</h1><div class="card"><div class="row">
      <input id="ch-sym" data-swarm="chart-symbol" value="${esc(c.symbol)}" aria-label="Símbolo">
      <select id="ch-int" data-swarm="chart-interval" aria-label="Intervalo">${['5m', '15m', '1h', '1d', '1wk', '1mo'].map((i) => `<option ${i === c.interval ? 'selected' : ''}>${i}</option>`).join('')}</select>
      <button id="ch-go" data-swarm="chart-load">Ver</button><button id="ch-an" data-swarm="chart-analyze">Analizar</button><button id="ch-ex" data-swarm="chart-explain">Explícame esta gráfica</button></div>
      <div id="chart-box"></div><div id="chart-info"></div></div>`;
  },
  async noticias() {
    const n = await tool('news', { limit: 20 }).catch((e) => ({ error: e.message }));
    const items = Array.isArray(n) ? n : n.items || [];
    return `<h1>Noticias</h1><div class="card">${items.slice(0, 20).map((x) => `<p><b>${esc(x.title)}</b><br><small>${esc(x.source || '')} · sentimiento ${fmt(x.sentiment)}</small></p>`).join('') || `<p>${esc(n.error || 'Sin noticias')}</p>`}</div>`;
  },
  async polymarket() {
    const l = await tool('polymarket_list', { limit: 15 }).catch((e) => ({ error: e.message }));
    const items = Array.isArray(l) ? l : l.markets || [];
    return `<h1>Polymarket</h1><div class="card">${items.map((m) => `<p><b>${esc(m.question || m.title)}</b> <small>${esc(m.slug)}</small></p>`).join('') || esc(l.error || '—')}</div>`;
  },
  async simulador() {
    const pf = await tool('sim_portfolio');
    const orders = await tool('sim_orders', { status: 'open' }).catch(() => []);
    return `<h1>Simulador</h1><div class="card"><p>Valor <b>${fmt(pf.account?.value ?? pf.value)}</b> USD · Efectivo ${fmt(pf.account?.cash ?? pf.cash)} USD</p>
      <div class="row"><input id="o-sym" data-swarm="order-symbol" placeholder="Símbolo"><select id="o-side" data-swarm="order-side"><option value="buy">Comprar</option><option value="sell">Vender</option></select>
      <input id="o-qty" data-swarm="order-qty" type="number" min="0" step="any" placeholder="Cantidad"><input id="o-stop" data-swarm="order-stop" type="number" step="any" placeholder="Stop-loss">
      <button id="o-prev" data-swarm="order-preview">Revisar</button><button id="o-send" class="primary" data-swarm="order-send" data-swarm-level="sensitive" data-swarm-key="sim_order" data-swarm-label="Mandar orden al simulador">Mandar orden</button>
      <button id="o-reset" data-swarm="sim-reset" data-swarm-never>Reiniciar</button></div><pre id="o-out"></pre></div>
      <div class="card"><h2>Posiciones</h2><table><tr><th>Símbolo</th><th>Cantidad</th><th>Precio prom.</th><th>P&L</th></tr>${(pf.positions || []).map((p) => `<tr><td>${esc(p.symbol)}</td><td>${fmt(p.qty, 4)}</td><td>${fmt(p.avg_price ?? p.avgPrice)}</td><td class="${p.pnl >= 0 ? 'up' : 'dn'}">${fmt(p.pnl)}</td></tr>`).join('') || '<tr><td colspan="4">Sin posiciones</td></tr>'}</table></div>
      <div class="card"><h2>Órdenes abiertas</h2>${(orders || []).map((o) => `<p>${esc(o.side)} ${fmt(o.qty, 4)} ${esc(o.symbol)} ${esc(o.type)} <button data-cancel="${esc(o.id)}">Cancelar</button></p>`).join('') || '<p>—</p>'}</div>`;
  },
  async algoritmos() {
    const list = await tool('backtest_list');
    const strategies = Array.isArray(list) ? list : Object.entries(list).map(([key, s]) => ({ key, ...s }));
    return `<h1>Algoritmos</h1><div class="card"><div class="row"><input id="bt-sym" data-swarm="backtest-symbol" value="SPY"><select id="bt-st" data-swarm="backtest-strategy">${strategies.map((s) => `<option value="${esc(s.key || s.id)}">${esc(s.name || s.key)}</option>`).join('')}</select><button id="bt-run" class="primary" data-swarm="backtest-run">Correr backtest</button></div><pre id="bt-out"></pre></div>`;
  },
  async coach() {
    const [rules, lessons] = await Promise.all([tool('coach_rules'), tool('coach_lessons')]);
    return `<h1>Coach</h1><div class="card"><h2>Reglas</h2>${rules.map((r) => `<p><b>${esc(r.key)}</b> ${esc(JSON.stringify(r.value))} <small>${esc(r.reason || '')}</small></p>`).join('') || '<p>Sin reglas</p>'}
      <button id="coach-learn" data-swarm="coach-learn">Que el coach aprenda de mi historial</button></div>
      <div class="card"><h2>Lecciones</h2>${lessons.map((l) => `<p><b>${esc(l.title)}</b> ${esc(l.body)}</p>`).join('') || '<p>—</p>'}</div>`;
  },
  async aprender() {
    const p = await tool('learn_path');
    return `<h1>Aprender</h1><div class="card"><div class="row"><input id="tu-q" data-swarm="tutor-question" placeholder="Pregúntale al tutor (¿qué es el RSI?)" style="flex:1"><button id="tu-go" class="primary" data-swarm="tutor-ask">Preguntar</button></div><div id="tu-out"></div></div>
      <div class="card"><h2>Ruta (${esc(p.level)})</h2><ol>${(p.steps || []).map((s) => `<li><b>${esc(s.title || s.name)}</b> ${esc(s.practice || s.text || '')}</li>`).join('')}</ol></div>`;
  },
  async cerebro() {
    const notes = await tool('brain_list');
    return `<h1>Cerebro</h1><div class="card"><div class="row"><input id="br-q" data-swarm="brain-query" placeholder="Buscar"><button id="br-s" data-swarm="brain-search">Buscar</button></div>
      <ul id="br-list">${notes.map((n) => `<li><a href="#" data-note="${esc(n.slug)}">${esc(n.title)}</a> <small>${esc(n.visibility)}</small></li>`).join('')}</ul><pre id="br-note"></pre></div>`;
  },
  async ajustes() {
    const [s, perms, tokens, audit] = await Promise.all([api('GET', '/api/settings'), api('GET', '/swarm/permissions'), api('GET', '/api/tokens'), api('GET', '/swarm/audit?limit=25')]);
    return `<h1>Ajustes</h1>
      <div class="card"><h2>Modelo de IA</h2><div class="row"><select id="llm-p" data-swarm="llm-provider"><option value="">(el del servidor: ${esc(s.llmActive || 'ninguno')})</option>${s.llmProviders.map((p) => `<option value="${p.id}" ${s.llm?.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
        <input id="llm-m" data-swarm="llm-model" placeholder="modelo (opcional)" value="${esc(s.llm?.model || '')}"><button id="llm-save" data-swarm="llm-save">Guardar</button></div>
        <label><input type="checkbox" id="voice-on" data-swarm="voice-enabled" ${s.voiceOn ? 'checked' : ''}> Voz activada para la organización</label></div>
      <div class="card"><h2>Permisos de la IA</h2><table>${perms.map((p) => `<tr><td>${esc(p.label)}</td><td><small>${esc(p.level)}</small></td><td><select data-perm="${esc(p.key)}" data-swarm-never>${['ask', 'allow', 'deny'].map((v) => `<option ${p.value === v ? 'selected' : ''} ${v === 'allow' && p.level === 'critical' ? 'disabled' : ''}>${v}</option>`).join('')}</select></td><td>${p.voice === false ? '🚫🎙️' : ''}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Conexiones (tokens para agentes y hubs)</h2><div class="row" data-swarm-never><input id="tk-name" placeholder="nombre (Hiveflow, Claude…)"><label><input type="checkbox" id="tk-appr"> Puede aprobar permisos</label><button id="tk-new">Crear token</button></div><pre id="tk-out"></pre>
        ${tokens.map((t) => `<p>${esc(t.name)} ${t.approver ? '✋' : ''} <small>${t.last_used ? `usado ${new Date(t.last_used).toLocaleString()}` : 'sin uso'}</small></p>`).join('')}<p><small>MCP: <code>${location.origin}/mcp</code> (token o OAuth)</small></p></div>
      <div class="card"><h2>Bitácora</h2><table>${audit.map((e) => `<tr><td><small>${new Date(e.at).toLocaleTimeString()}</small></td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td>${esc(e.result)}</td></tr>`).join('')}</table></div>`;
  },
};

async function open(tab, params = {}) {
  if (!views[tab]) throw new Error(`sección desconocida: ${tab}`);
  state.tab = tab;
  if (params.symbol) state.chart.symbol = String(params.symbol).toUpperCase();
  document.querySelectorAll('#tabs [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('#main').innerHTML = '<p>Cargando…</p>';
  try { $('#main').innerHTML = await views[tab](); } catch (e) { $('#main').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  $('#main').dataset.swarmSection = tab;
  $('#main').classList.add('active');
  if (tab === 'grafica') await drawChart();
}

// ------------------------------------------------------------------ chart (custom UI verb "chart")
async function drawChart() {
  const c = state.chart;
  const box = $('#chart-box');
  if (!box) return;
  box.innerHTML = '<p>Cargando velas…</p>';
  const d = await tool('market_candles', { symbol: c.symbol, interval: c.interval }).catch((e) => ({ error: e.message }));
  if (d.error || !d.candles?.length) { box.innerHTML = `<p class="err">${esc(d.error || 'sin datos')}</p>`; return; }
  const cs = d.candles.slice(-150);
  const hi = Math.max(...cs.map((k) => k.high)); const lo = Math.min(...cs.map((k) => k.low));
  const W = 1000; const H = 360; const x = (i) => (i + 0.5) * (W / cs.length); const y = (v) => H - 10 - ((v - lo) / (hi - lo || 1)) * (H - 20);
  const w = Math.max(1, (W / cs.length) * 0.6);
  let s = '';
  if (c.type === 'line') s += `<polyline fill="none" stroke="#f0b429" stroke-width="1.5" points="${cs.map((k, i) => `${x(i)},${y(k.close)}`).join(' ')}"/>`;
  else for (const [i, k] of cs.entries()) { const col = k.close >= k.open ? '#3fb950' : '#f85149'; s += `<line x1="${x(i)}" x2="${x(i)}" y1="${y(k.high)}" y2="${y(k.low)}" stroke="${col}"/><rect x="${x(i) - w / 2}" width="${w}" y="${y(Math.max(k.open, k.close))}" height="${Math.max(1, Math.abs(y(k.open) - y(k.close)))}" fill="${col}"/>`; }
  const closes = cs.map((k) => k.close);
  const line = (vals, color) => `<polyline fill="none" stroke="${color}" stroke-width="1.2" points="${vals.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ')}"/>`;
  if (c.indicators.includes('sma20')) s += line(sma(closes, 20), '#58a6ff');
  if (c.indicators.includes('sma50')) s += line(sma(closes, 50), '#d2a8ff');
  if (c.indicators.includes('ema20')) s += line(ema(closes, 20), '#79c0ff');
  box.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Gráfica de ${esc(c.symbol)}">${s}</svg>
    <p><b>${esc(d.symbol)}</b> ${esc(c.interval)} · último ${fmt(closes.at(-1))} · RSI ${fmt(rsi(closes, 14).at(-1), 1)} · indicadores: ${esc(c.indicators.join(', ') || 'ninguno')}</p>`;
}
async function chartOp(args) {
  Object.assign(state.chart, Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)));
  if (args.symbol) state.chart.symbol = String(args.symbol).toUpperCase();
  if (state.tab !== 'grafica') await open('grafica'); else await drawChart();
  return { ok: true, chart: { ...state.chart } };
}

// ------------------------------------------------------------------ the page's own buttons
$('#main').addEventListener('click', async (e) => {
  const t = e.target;
  try {
    if (t.id === 'wl-add') { await tool('watchlist_add', { symbol: $('#wl-sym').value }); await open('mercados'); }
    if (t.id === 'wl-clear') { await tool('watchlist_clear', { confirm: true }); await open('mercados'); }
    if (t.dataset.chart) await chartOp({ symbol: t.dataset.chart });
    if (t.id === 'ch-go') await chartOp({ symbol: $('#ch-sym').value, interval: $('#ch-int').value });
    if (t.id === 'ch-an') { const a = await tool('market_analyze', { symbol: state.chart.symbol, interval: state.chart.interval }); $('#chart-info').innerHTML = `<pre>${esc(a.summary || a.text || JSON.stringify({ score: a.score, trend: a.trend, plan: a.plan }, null, 1))}</pre>`; }
    if (t.id === 'ch-ex') { $('#chart-info').textContent = 'El tutor está leyendo la gráfica…'; const a = await tool('market_explain', { symbol: state.chart.symbol, interval: state.chart.interval }); $('#chart-info').innerHTML = `<pre>${esc(a.text || '')}</pre>`; }
    const order = () => ({ symbol: $('#o-sym').value, side: $('#o-side').value, qty: +$('#o-qty').value, ...($('#o-stop').value ? { stopLoss: +$('#o-stop').value } : {}) });
    if (t.id === 'o-prev') $('#o-out').textContent = JSON.stringify(await tool('sim_preview', order()), null, 1);
    if (t.id === 'o-send') { $('#o-out').textContent = JSON.stringify(await tool('sim_order', order()), null, 1); toast('Orden enviada', 'success'); setTimeout(() => { if (state.tab === 'simulador') open('simulador'); }, 800); }
    if (t.id === 'o-reset') { if (confirmInline(t, '¿Reiniciar el simulador?')) { await tool('sim_reset', { confirm: true }); await open('simulador'); } }
    if (t.dataset.cancel) { await tool('sim_cancel', { id: t.dataset.cancel }); await open('simulador'); }
    if (t.id === 'bt-run') { $('#bt-out').textContent = 'Corriendo…'; const r = await tool('backtest_run', { symbol: $('#bt-sym').value, strategy: $('#bt-st').value }); $('#bt-out').textContent = JSON.stringify(r.metrics || r.summary || r, null, 1).slice(0, 3000); }
    if (t.id === 'coach-learn') { await tool('coach_learn'); await open('coach'); }
    if (t.id === 'tu-go') { $('#tu-out').textContent = 'Pensando…'; const r = await tool('tutor_ask', { question: $('#tu-q').value }); $('#tu-out').innerHTML = `<pre>${esc(r.text)}</pre><small>${esc(r.by)}</small>`; }
    if (t.id === 'br-s') { const r = await tool('brain_search', { q: $('#br-q').value }); $('#br-list').innerHTML = r.map((n) => `<li><a href="#" data-note="${esc(n.slug)}">${esc(n.title)}</a> <small>${esc(n.snippet)}</small></li>`).join('') || '<li>Nada</li>'; }
    if (t.dataset.note) { e.preventDefault(); const n = await tool('brain_read', { slug: t.dataset.note }); $('#br-note').textContent = n.body; }
    if (t.id === 'llm-save') { const p = $('#llm-p').value; await api('PUT', '/api/settings', { llm: p ? { provider: p, model: $('#llm-m').value || undefined } : null }); toast('Guardado', 'success'); }
    if (t.id === 'tk-new') { const r = await api('POST', '/api/tokens', { name: $('#tk-name').value, approver: $('#tk-appr').checked }); $('#tk-out').textContent = `Token (cópialo ahora, no se vuelve a mostrar):\n${r.token}`; }
  } catch (err) { toast(err.message, 'error'); }
});
$('#main').addEventListener('change', async (e) => {
  const t = e.target;
  try {
    if (t.dataset.perm) { await api('PUT', `/swarm/permissions/${encodeURIComponent(t.dataset.perm)}`, { value: t.value }); toast('Permiso guardado', 'success'); }
    if (t.id === 'voice-on') await api('PUT', '/api/settings', { voiceOn: t.checked });
  } catch (err) { toast(err.message, 'error'); }
});
const confirmInline = (btn, text) => { if (btn.dataset.armed) return true; btn.dataset.armed = '1'; btn.textContent = `${text} Pulsa otra vez`; setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Reiniciar'; }, 4000); return false; };

// ------------------------------------------------------------------ Swarm: screen control, permission cards, activity
const activity = (e) => { const li = document.createElement('li'); li.innerHTML = `<b>${esc(e.actor)}</b> ${esc(e.action)} <small>${esc(typeof e.detail === 'object' ? (e.detail.summary || e.detail.control || e.detail.section || '') : '')}</small>`; $('#activity-list').prepend(li); while ($('#activity-list').children.length > 60) $('#activity-list').lastChild.remove(); };
const swarm = startSwarmPage({
  label: 'Investal v2',
  sections: Object.fromEntries(Object.entries(SECTIONS).map(([id, label]) => [id, { label, open: (params = {}, itemId) => open(id, { ...params, ...(itemId ? { symbol: itemId } : {}) }) }])),
  currentSection: () => state.tab,
  root: () => $('#main'),
  ops: { chart: (args) => chartOp(args) },
  onActivity: activity,
  onEvent: (ev) => {
    if (ev.type === 'audit') activity(ev.entry);
    if (ev.type === 'watchlist' && state.tab === 'mercados') open('mercados');
    if (ev.type === 'portfolio' && state.tab === 'simulador') open('simulador');
    if (ev.type === 'lesson') toast(`Nueva lección: ${ev.title}`, 'info');
    voice.onServerEvent(ev);
  },
  embed: { allowedOrigins: ['http://127.0.0.1:7717', 'http://localhost:7717'] },
});
window.swarm = swarm;

// ------------------------------------------------------------------ voice
const sdk = {};
const voice = createVoice({
  ui: swarm.ui, sdk,
  onState: (s, t) => { $('#voice-state').textContent = { idle: '', connecting: 'conectando…', listening: 'te escucho', speaking: 'hablando', thinking: 'pensando…', error: `error: ${t || ''}` }[s] ?? s; $('#voice-btn').textContent = s === 'idle' || s === 'error' ? '🎙️ Voz' : '⏹ Colgar'; },
  onTranscript: (m) => activity({ actor: m.role === 'user' ? 'tú (voz)' : 'voz', action: m.text }),
  command: async (text, { run, speak }) => {
    const m = /^(abre|ve a|llévame a|muéstrame)\s+(?:la |el |los |las )?(.+)$/i.exec(text.trim());
    if (!m) return false;
    const want = m[2].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const hit = Object.entries(SECTIONS).find(([id, label]) => want.startsWith(id) || want.startsWith(label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')));
    if (!hit) return false;
    await run('ui_open', { section: hit[0] });
    await speak(`Listo, abrí ${hit[1]}.`);
    return true;
  },
});
window.voice = voice;
const cfg = await voice.config().catch(() => null);
$('#voice-provider').innerHTML = (cfg?.providers || []).map((p) => `<option value="${p.id}" ${p.id === cfg.default ? 'selected' : ''}>${esc(p.label)}</option>`).join('') || '<option>sin voz</option>';
$('#voice-btn').onclick = async () => {
  if (voice.active) return voice.stop();
  const p = $('#voice-provider').value;
  try {
    if (p === 'vapi' && !sdk.vapi) sdk.vapi = (await import('/vendor/vapi.js')).default;
    if (p === 'elevenlabs' && !sdk.elevenlabs) sdk.elevenlabs = (await import('/vendor/elevenlabs.js')).Conversation;
    await voice.start(p);
  } catch (e) { toast(`Voz: ${e.message}`, 'error'); }
};

await open(new URLSearchParams(location.search).get('tab') || 'inicio');
