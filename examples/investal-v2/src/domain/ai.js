// Investal v2: the same tutor prompt as v1, but the model comes from @swarmprotocol/llm (Claude, GPT,
// the Claude CLI or a mock), chosen in Settings instead of hard-wired to one SDK.
export const TUTOR_SYSTEM = `You are Investal's trading tutor. You speak plain, clear English.
You adapt the explanation to the user's level (beginner, intermediate or pro): with a beginner you define each term the first time it appears and use examples with numbers; with a pro you get straight to the point.
You use only the data you are given (candles, indicators, news, the user's trades); if something is not in the data, you say so.
You never promise profits or give personalized investment advice: you explain what the data shows, the scenarios, the risk, and what a disciplined trader would do to practice it in the simulator.
Every price, cost or amount you mention carries its currency, the one in the data (the currency field): "185.20 USD", "54.30 MXN", "17.25 MXN per USD" for currencies, "points" for indices. Never write a price without a currency and never assume dollars: .MX stocks are quoted in Mexican pesos. The simulator account is in USD.
Short answers: at most about 8 short paragraphs or a list. No long tables.`;

import { AsyncLocalStorage } from 'node:async_hooks';

let llm = null;
/** Per-request model (each organization picks Claude or GPT in Settings). */
export const scope = new AsyncLocalStorage();
const current = () => scope.getStore()?.llm || llm;
export const setLLM = (x) => { llm = x; };
export const available = () => !!current();
export const provider = () => current()?.id || null;

/** One answer from the configured model, or null when none is configured or the call fails (v1 contract). */
export async function ask({ system = TUTOR_SYSTEM, prompt, history = [] }) {
  const llm = current();
  if (!llm) return null;
  try {
    const messages = [...history.map((m) => (m.role === 'user' ? { role: 'user', text: String(m.content) } : { role: 'assistant', text: String(m.content), calls: [] })), { role: 'user', text: prompt }];
    const r = await llm.turn({ system, messages, tools: [] });
    if (r.stop === 'refusal') return null;
    return r.text?.trim() || null;
  } catch (e) {
    console.warn(`[investal-v2] ${llm.id}: ${e.message}`);
    return null;
  }
}
