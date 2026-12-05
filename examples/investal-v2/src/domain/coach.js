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
    if (withTrend === true) good.push('You traded with the trend (price on the right side of its 50-day average).');
    if (withTrend === false) bad.push(`You traded against the trend: you ${dir > 0 ? 'bought with the price below' : 'sold with the price above'} its 50-day average.`);
    if (e.rsi != null) {
      if (dir > 0 && e.rsi > 70) bad.push(`You bought with RSI at ${e.rsi} (overbought): you entered late, when the move was already stretched.`);
      if (dir < 0 && e.rsi < 30) bad.push(`You sold with RSI at ${e.rsi} (oversold): bounces tend to come from there.`);
      if (dir > 0 && e.rsi < 40 && withTrend) good.push('You bought a pullback within the trend, the entry with the best risk/reward.');
    }
    if (!e.stopLoss && !['option', 'polymarket'].includes(t.kind)) bad.push('You entered without a stop-loss: the risk had no limit.');
    let r = null;
    if (e.stopLoss) {
      const risk = Math.abs(t.entry_price - e.stopLoss);
      r = risk ? ((t.exit_price - t.entry_price) * dir) / risk : null;
      if (r != null) (r >= 0 ? good : bad).push(`Result: ${r.toFixed(2)}R (R = what you risked down to the stop).`);
    }
    if (e.newsMood != null && Math.abs(e.newsMood) >= 0.3 && Math.sign(e.newsMood) !== dir) bad.push(`The news was against you (${e.newsMood > 0 ? 'positive' : 'negative'}) when you entered.`);
    const heldH = (t.exit_at - t.entry_at) / 3600e3;
    if (t.pnl < 0 && x.reason === 'stop-loss') good.push('The stop did its job: you lost what you planned and no more.');
    if (t.pnl > 0 && x.reason === 'take-profit') good.push('You took the profit at your target: you followed the plan.');
    if (t.pnl < 0 && !e.stopLoss && heldH > 72) bad.push('You let a loss run for several days hoping it would come back.');

    const grade = Math.max(0, Math.min(10, 6 + good.length * 1.2 - bad.length * 1.5 + (t.pnl > 0 ? 0.5 : 0)));
    let lesson = bad[0] ? `Next time: ${fix(bad[0])}` : t.pnl > 0 ? 'Repeat the process: entry with the trend, a defined stop and a clear target.' : 'The trade was well set up; losing like this is part of the game. What matters is the average over many trades.';
    const written = await ai.ask({
      effort: 'low', maxTokens: 1500,
      prompt: `Review this closed simulator trade and write ONE lesson of at most 3 sentences for the trader, starting with the most important point.\nTrade: ${JSON.stringify({ symbol: t.symbol, kind: t.kind, direction: t.direction, qty: t.qty, price_currency: currencyOf(t.symbol), entry: t.entry_price, exit: t.exit_price, pnl: t.pnl, hours: +heldH.toFixed(1), entry_context: e, exit_context: x })}\nWhat I already found: good: ${good.join(' ') || '—'} | bad: ${bad.join(' ') || '—'}\nTrader profile and memories:\n${this.brain.profile(ctx)}`,
    });
    if (written) lesson = written;
    const review = { grade: +grade.toFixed(1), r: r != null ? +r.toFixed(2) : null, withTrend, good, bad, lesson, heldHours: +heldH.toFixed(1) };
    this.db.run('UPDATE trades SET review = ? WHERE id = ? AND tenant_id = ?', json(review), t.id, ctx.tenantId);
    const lid = id('l_');
    const title = `${t.pnl >= 0 ? 'Gain' : 'Loss'} on ${t.symbol}: ${money(t.pnl)}`;
    this.db.run('INSERT INTO lessons (id, tenant_id, trade_id, title, body, tag, created_at) VALUES (?,?,?,?,?,?,?)', lid, ctx.tenantId, t.id, title, lesson, bad.length ? 'mistake' : 'win', now());
    const date = new Date().toISOString().slice(0, 10);
    this.brain.append(ctx, 'Lessons.md', `## ${date} · ${title}\nGrade ${review.grade}/10${review.r != null ? ` · ${review.r}R` : ''} · ${t.direction === 'long' ? 'buy' : 'short sale'} ${t.qty} @ ${t.entry_price} → ${t.exit_price} ${currencyOf(t.symbol)}\n\n${lesson}\n${good.map((g) => `- ✅ ${g}`).join('\n')}\n${bad.map((b) => `- ⚠️ ${b}`).join('\n')}\n\n#lesson #${t.kind}`);
    if (bad.length) this.brain.remember(ctx, { kind: 'lesson', text: `${t.symbol}: ${lesson}`.slice(0, 400), source: 'coach' });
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
      ...bucket('trend', (t) => (t.rv.withTrend == null ? null : t.rv.withTrend ? 'with' : 'against')),
      ...bucket('stop', (t) => (['option', 'polymarket'].includes(t.kind) ? null : t.e.stopLoss ? 'with stop' : 'no stop')),
      ...bucket('kind', (t) => t.kind),
      ...bucket('hour', (t) => (t.e.hourUtc == null ? null : t.e.hourUtc)),
      ...bucket('rsi', (t) => (t.e.rsi == null ? null : t.e.rsi > 70 ? 'overbought' : t.e.rsi < 30 ? 'oversold' : 'middle')),
    ];
    for (const g of groups) {
      if (g.n < MIN_SAMPLE) continue;
      const line = `${g.dim} = ${g.key}: ${g.n} trades, ${(g.winRate * 100).toFixed(0)}% winners, net ${money(g.net)}`;
      insights.push({ ...g, text: line, bad: g.net < 0 && g.winRate < 0.4 });
      if (!(g.net < 0 && g.winRate < 0.4)) continue;
      const why = `Learned from your data: ${line}.`;
      if (g.dim === 'stop' && g.key === 'no stop') changed.push(this.setRule(ctx, 'requireStop', { on: true, mode: 'warn', why }, why));
      if (g.dim === 'trend' && g.key === 'against') changed.push(this.setRule(ctx, 'trendFilter', { on: true, mode: 'warn', why }, why));
      if (g.dim === 'hour') { const cur = this.rule(ctx, 'blockedHours') || { hours: [] }; if (!cur.hours.includes(g.key)) changed.push(this.setRule(ctx, 'blockedHours', { hours: [...cur.hours, g.key].sort((a, b) => a - b), mode: 'warn', why }, why)); }
      if (g.dim === 'kind') { const cur = this.rule(ctx, 'blockedKinds') || { kinds: [] }; if (!cur.kinds.includes(g.key)) changed.push(this.setRule(ctx, 'blockedKinds', { kinds: [...cur.kinds, g.key], mode: 'warn', why }, why)); }
      if (g.dim === 'rsi' && g.key === 'overbought') changed.push(this.setRule(ctx, 'avoidOverbought', { on: true, mode: 'warn', why }, why));
    }
    // risk per trade shrinks after a losing streak and recovers after wins
    const recent = trades.sort((a, b) => b.exit_at - a.exit_at).slice(0, 5);
    if (recent.length >= 4 && recent.every((t) => t.pnl < 0)) changed.push(this.setRule(ctx, 'maxRiskPct', { value: 0.5, mode: 'warn', why: 'Losing streak: risk lowered to 0.5% per trade until you win again.' }, 'Streak of 4+ losses in a row.'));
    else if (!this.rule(ctx, 'maxRiskPct')) this.setRule(ctx, 'maxRiskPct', { value: 1, mode: 'warn', why: 'Base rule: do not risk more than 1% per trade.' }, 'Starting rule.');
    const real = changed.filter(Boolean);
    if (real.length) this.brain.append(ctx, 'My rules.md', `## Automatic adjustment ${new Date().toISOString().slice(0, 10)}\n${real.map((c) => `- **${c.key}**: ${c.reason}`).join('\n')}`);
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
  .replace(/^You traded against the trend.*/, 'wait until the price is on the side of its 50-day average that matches your trade.')
  .replace(/^You bought with RSI.*/, 'wait for a pullback (RSI near 40–50) before buying something that has already risen a lot.')
  .replace(/^You sold with RSI.*/, 'do not sell short after a sharp drop; wait for the bounce.')
  .replace(/^You entered without a stop-loss.*/, 'set the stop before entering (2 ATR is a good starting point).')
  .replace(/^The news was against you.*/, 'check the symbol\'s news before entering.')
  .replace(/^You let a loss run.*/, 'decide your exit before entering and stick to it.')
  .replace(/^Result: .*/, 'check whether your stop was too close to the price.');
