// The coach: reviews every closed trade against the conditions at entry, writes a lesson in the
// second brain, and from the whole history finds the conditions where this trader loses money
// and turns them into rules (warn or block) that the simulator checks on the next order.
// This is the "self-correcting" loop: trade → review → lesson → rule → next trade is checked.
import { id, now, json, parse } from './db.js';
import { money } from './sim.js';
import * as ai from './ai.js';
import { currencyOf } from './currency.js';

const MIN_SAMPLE = 3;

export class Coach {
  constructor(db, brain) { this.db = db; this.brain = brain; }

  async review(ctx, t) {
    const e = t.entry_context || {}, x = t.exit_context || {};
    const dir = t.direction === 'long' ? 1 : -1;
    const good = [], bad = [];
    const withTrend = e.aboveSma50 == null ? null : (e.aboveSma50 ? 1 : -1) === dir;
    if (withTrend === true) good.push('Operaste a favor de la tendencia (precio del lado correcto de su media de 50).');
    if (withTrend === false) bad.push(`Operaste contra la tendencia: ${dir > 0 ? 'compraste con el precio debajo' : 'vendiste con el precio arriba'} de su media de 50.`);
    if (e.rsi != null) {
      if (dir > 0 && e.rsi > 70) bad.push(`Compraste con el RSI en ${e.rsi} (sobrecompra): entraste tarde, cuando el movimiento ya estaba estirado.`);
      if (dir < 0 && e.rsi < 30) bad.push(`Vendiste con el RSI en ${e.rsi} (sobreventa): ahí suelen venir rebotes.`);
      if (dir > 0 && e.rsi < 40 && withTrend) good.push('Compraste en un retroceso dentro de la tendencia, que es la entrada con mejor riesgo/beneficio.');
    }
    if (!e.stopLoss && !['option', 'polymarket'].includes(t.kind)) bad.push('Entraste sin stop-loss: el riesgo no tenía límite.');
    let r = null;
    if (e.stopLoss) {
      const risk = Math.abs(t.entry_price - e.stopLoss);
      r = risk ? ((t.exit_price - t.entry_price) * dir) / risk : null;
      if (r != null) (r >= 0 ? good : bad).push(`Resultado: ${r.toFixed(2)}R (R = lo que arriesgabas hasta el stop).`);
    }
    if (e.newsMood != null && Math.abs(e.newsMood) >= 0.3 && Math.sign(e.newsMood) !== dir) bad.push(`Las noticias iban en contra (${e.newsMood > 0 ? 'positivas' : 'negativas'}) cuando entraste.`);
    const heldH = (t.exit_at - t.entry_at) / 3600e3;
    if (t.pnl < 0 && x.reason === 'stop-loss') good.push('El stop hizo su trabajo: perdiste lo planeado y no más.');
    if (t.pnl > 0 && x.reason === 'take-profit') good.push('Tomaste la ganancia en tu objetivo: seguiste el plan.');
    if (t.pnl < 0 && !e.stopLoss && heldH > 72) bad.push('Dejaste correr una pérdida varios días esperando que regresara.');

    const grade = Math.max(0, Math.min(10, 6 + good.length * 1.2 - bad.length * 1.5 + (t.pnl > 0 ? 0.5 : 0)));
    let lesson = bad[0] ? `Siguiente vez: ${fix(bad[0])}` : t.pnl > 0 ? 'Repite el proceso: entrada con tendencia, stop definido y objetivo claro.' : 'La operación estuvo bien planteada; perder así es parte del juego. Lo importante es el promedio de muchas operaciones.';
    const written = await ai.ask({
      effort: 'low', maxTokens: 1500,
      prompt: `Revisa esta operación cerrada del simulador y escribe UNA lección de máximo 3 frases para el trader, empezando por lo más importante.\nOperación: ${JSON.stringify({ simbolo: t.symbol, tipo: t.kind, direccion: t.direction, cantidad: t.qty, moneda_de_precios: currencyOf(t.symbol), entrada: t.entry_price, salida: t.exit_price, pnl: t.pnl, horas: +heldH.toFixed(1), contexto_entrada: e, contexto_salida: x })}\nLo que ya detecté: bien: ${good.join(' ') || '—'} | mal: ${bad.join(' ') || '—'}\nPerfil y memorias del trader:\n${this.brain.profile(ctx)}`,
    });
    if (written) lesson = written;
    const review = { grade: +grade.toFixed(1), r: r != null ? +r.toFixed(2) : null, withTrend, good, bad, lesson, heldHours: +heldH.toFixed(1) };
    this.db.run('UPDATE trades SET review = ? WHERE id = ? AND tenant_id = ?', json(review), t.id, ctx.tenantId);
    const lid = id('l_');
    const title = `${t.pnl >= 0 ? 'Ganancia' : 'Pérdida'} en ${t.symbol}: ${money(t.pnl)}`;
    this.db.run('INSERT INTO lessons (id, tenant_id, trade_id, title, body, tag, created_at) VALUES (?,?,?,?,?,?,?)', lid, ctx.tenantId, t.id, title, lesson, bad.length ? 'error' : 'acierto', now());
    const date = new Date().toISOString().slice(0, 10);
    this.brain.append(ctx, 'Lecciones.md', `## ${date} · ${title}\nCalificación ${review.grade}/10${review.r != null ? ` · ${review.r}R` : ''} · ${t.direction === 'long' ? 'compra' : 'venta en corto'} ${t.qty} @ ${t.entry_price} → ${t.exit_price} ${currencyOf(t.symbol)}\n\n${lesson}\n${good.map((g) => `- ✅ ${g}`).join('\n')}\n${bad.map((b) => `- ⚠️ ${b}`).join('\n')}\n\n#leccion #${t.kind}`);
    if (bad.length) this.brain.remember(ctx, { kind: 'leccion', text: `${t.symbol}: ${lesson}`.slice(0, 400), source: 'coach' });
    const adjust = this.learn(ctx);
    return { review, lesson: { id: lid, title, body: lesson }, rules: adjust.changed };
  }

  /** Looks at all closed trades and adjusts the rules where the numbers are clearly bad. */
  learn(ctx) {
    const trades = this.db.all('SELECT * FROM trades WHERE tenant_id = ?', ctx.tenantId).map((t) => ({ ...t, e: parse(t.entry_context, {}), rv: parse(t.review, {}) }));
    const insights = [], changed = [];
    const bucket = (name, pick) => {
      const g = new Map();
      for (const t of trades) { const k = pick(t); if (k == null) continue; if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
      return [...g].map(([k, ts]) => ({ dim: name, key: k, n: ts.length, winRate: ts.filter((t) => t.pnl > 0).length / ts.length, net: ts.reduce((s, t) => s + t.pnl, 0) }));
    };
    const groups = [
      ...bucket('tendencia', (t) => (t.rv.withTrend == null ? null : t.rv.withTrend ? 'a favor' : 'en contra')),
      ...bucket('stop', (t) => (['option', 'polymarket'].includes(t.kind) ? null : t.e.stopLoss ? 'con stop' : 'sin stop')),
      ...bucket('tipo', (t) => t.kind),
      ...bucket('hora', (t) => (t.e.hourUtc == null ? null : t.e.hourUtc)),
      ...bucket('rsi', (t) => (t.e.rsi == null ? null : t.e.rsi > 70 ? 'sobrecompra' : t.e.rsi < 30 ? 'sobreventa' : 'medio')),
    ];
    for (const g of groups) {
      if (g.n < MIN_SAMPLE) continue;
      const line = `${g.dim} = ${g.key}: ${g.n} operaciones, ${(g.winRate * 100).toFixed(0)}% ganadoras, neto ${money(g.net)}`;
      insights.push({ ...g, text: line, bad: g.net < 0 && g.winRate < 0.4 });
      if (!(g.net < 0 && g.winRate < 0.4)) continue;
      const why = `Aprendido de tus datos: ${line}.`;
      if (g.dim === 'stop' && g.key === 'sin stop') changed.push(this.setRule(ctx, 'requireStop', { on: true, mode: 'warn', why }, why));
      if (g.dim === 'tendencia' && g.key === 'en contra') changed.push(this.setRule(ctx, 'trendFilter', { on: true, mode: 'warn', why }, why));
      if (g.dim === 'hora') { const cur = this.rule(ctx, 'blockedHours') || { hours: [] }; if (!cur.hours.includes(g.key)) changed.push(this.setRule(ctx, 'blockedHours', { hours: [...cur.hours, g.key].sort((a, b) => a - b), mode: 'warn', why }, why)); }
      if (g.dim === 'tipo') { const cur = this.rule(ctx, 'blockedKinds') || { kinds: [] }; if (!cur.kinds.includes(g.key)) changed.push(this.setRule(ctx, 'blockedKinds', { kinds: [...cur.kinds, g.key], mode: 'warn', why }, why)); }
      if (g.dim === 'rsi' && g.key === 'sobrecompra') changed.push(this.setRule(ctx, 'avoidOverbought', { on: true, mode: 'warn', why }, why));
    }
    // risk per trade shrinks after a losing streak and recovers after wins
    const recent = trades.sort((a, b) => b.exit_at - a.exit_at).slice(0, 5);
    if (recent.length >= 4 && recent.every((t) => t.pnl < 0)) changed.push(this.setRule(ctx, 'maxRiskPct', { value: 0.5, mode: 'warn', why: 'Racha de pérdidas: bajamos el riesgo a 0.5% por operación hasta que vuelvas a ganar.' }, 'Racha de 4+ pérdidas seguidas.'));
    else if (!this.rule(ctx, 'maxRiskPct')) this.setRule(ctx, 'maxRiskPct', { value: 1, mode: 'warn', why: 'Regla de base: no arriesgar más de 1% por operación.' }, 'Regla inicial.');
    const real = changed.filter(Boolean);
    if (real.length) this.brain.append(ctx, 'Mis reglas.md', `## Ajuste automático ${new Date().toISOString().slice(0, 10)}\n${real.map((c) => `- **${c.key}**: ${c.reason}`).join('\n')}`);
    return { insights, changed: real, sample: trades.length };
  }

  rule(ctx, key) { return parse(this.db.get('SELECT value FROM rules WHERE tenant_id = ? AND key = ?', ctx.tenantId, key)?.value); }
  rules(ctx) { return this.db.all('SELECT key, value, reason, updated_at FROM rules WHERE tenant_id = ? ORDER BY key', ctx.tenantId).map((r) => ({ ...r, value: parse(r.value) })); }
  setRule(ctx, key, value, reason) {
    const prev = this.db.get('SELECT value FROM rules WHERE tenant_id = ? AND key = ?', ctx.tenantId, key)?.value;
    if (prev === json(value)) return null;
    this.db.run('INSERT INTO rules (tenant_id, key, value, reason, updated_at) VALUES (?,?,?,?,?) ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value, reason = excluded.reason, updated_at = excluded.updated_at', ctx.tenantId, key, json(value), reason, now());
    return { key, value, reason };
  }
  removeRule(ctx, key) { this.db.run('DELETE FROM rules WHERE tenant_id = ? AND key = ?', ctx.tenantId, key); return { ok: true }; }
  lessons(ctx, limit = 50) { return this.db.all('SELECT * FROM lessons WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?', ctx.tenantId, limit); }
}

const fix = (bad) => bad
  .replace(/^Operaste contra la tendencia.*/, 'espera a que el precio esté del lado de su media de 50 que va con tu operación.')
  .replace(/^Compraste con el RSI.*/, 'espera un retroceso (RSI cerca de 40–50) antes de comprar algo que ya subió mucho.')
  .replace(/^Vendiste con el RSI.*/, 'no vendas en corto después de una caída fuerte; espera el rebote.')
  .replace(/^Entraste sin stop-loss.*/, 'pon el stop antes de entrar (2 ATR es un buen punto de partida).')
  .replace(/^Las noticias iban en contra.*/, 'revisa las noticias del símbolo antes de entrar.')
  .replace(/^Dejaste correr una pérdida.*/, 'decide tu salida antes de entrar y respétala.')
  .replace(/^Resultado: .*/, 'revisa si tu stop estaba demasiado cerca del precio.');
