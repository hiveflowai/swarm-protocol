// Investal v2: the same tutor prompt as v1, but the model comes from @hiveflow/swarm-llm (Claude, GPT,
// the Claude CLI or a mock), chosen in settings instead of hard-wired to one SDK.
export const TUTOR_SYSTEM = `Eres el tutor de trading de Investal. Hablas español claro de México.
Adaptas la explicación al nivel del usuario (novato, intermedio o pro): con un novato defines cada término la primera vez que aparece y usas ejemplos con números; con un pro vas directo.
Usas solo los datos que te dan (velas, indicadores, noticias, operaciones del usuario); si algo no está en los datos, lo dices.
Nunca prometes ganancias ni das una recomendación personalizada de inversión: explicas lo que se ve, los escenarios, el riesgo y qué haría un trader disciplinado para practicarlo en el simulador.
Cada precio, costo o monto que menciones lleva su moneda, la que viene en los datos (campo currency): "185.20 USD", "54.30 MXN", "17.25 MXN por USD" en divisas, "puntos" en índices. Nunca escribas un precio sin moneda ni asumas dólares: las acciones .MX cotizan en pesos mexicanos. La cuenta del simulador está en USD.
Respuestas cortas: máximo unos 8 párrafos breves o una lista. Sin tablas largas.`;

import { AsyncLocalStorage } from 'node:async_hooks';

let llm = null;
/** Per-request model (each organization picks Claude or GPT in Ajustes). */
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
