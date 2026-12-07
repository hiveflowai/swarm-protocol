// One interface for the model, whoever makes it. A provider takes a neutral conversation and
// returns { text, calls, stop, usage }. The agent loop runs tool calls through app.run(), so the
// model gets the same permissions, voice rules and audit log as anyone else.
//
//   const llm = createLLM({ provider: 'anthropic' });            // ANTHROPIC_API_KEY
//   const llm = createLLM({ provider: 'openai', model: 'gpt-6.2-sol' });
//   const out = await runAgent({ llm, app, ctx, prompt: 'open notes' });
import { spawn } from 'node:child_process';
import { SwarmError } from '@swarmprotocol/core';

export const DEFAULT_MODELS = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-6.2-sol',
  'claude-cli': 'default',
  hiveflow: 'default',
  mock: 'mock',
};
/** What the person picks in a settings screen. */
export const PROVIDERS = [
  { id: 'anthropic', label: 'Claude (Anthropic API)', env: 'ANTHROPIC_API_KEY', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], tools: true },
  { id: 'openai', label: 'GPT (OpenAI API)', env: 'OPENAI_API_KEY', models: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna'], tools: true },
  { id: 'claude-cli', label: 'Claude Code CLI (your subscription, local)', env: null, models: ['default'], tools: 'mcp' },
  { id: 'hiveflow', label: 'Hiveflow (one key, billed by Hiveflow)', env: 'HIVEFLOW_API_KEY', models: ['default'], tools: true },
  { id: 'mock', label: 'Mock (tests)', env: null, models: ['mock'], tools: true },
];

/**
 * Neutral conversation:
 *   { role: 'user', text }
 *   { role: 'assistant', text, calls: [{ id, name, args }], raw }   raw = provider's own blocks, sent back unchanged
 *   { role: 'tool', results: [{ id, name, output: string, isError }] }
 * Neutral tool: { name, description, input (JSON Schema) }
 */
export function createLLM(o = {}) {
  const provider = o.provider || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : process.env.HIVEFLOW_API_KEY ? 'hiveflow' : 'claude-cli');
  const model = o.model || DEFAULT_MODELS[provider];
  if (provider === 'anthropic') return anthropicProvider({ ...o, model });
  if (provider === 'openai') return openaiProvider({ ...o, model });
  if (provider === 'claude-cli') return claudeCliProvider({ ...o, model });
  if (provider === 'hiveflow') return hiveflowProvider({ ...o, model });
  if (provider === 'mock') return mockProvider(o);
  throw new TypeError(`unknown LLM provider "${provider}"; use ${PROVIDERS.map((p) => p.id).join(', ')}`);
}

// ------------------------------------------------------------------ Anthropic (Claude)
function anthropicProvider({ model, apiKey, client, maxTokens = 16000, effort, fallbacks = false }) {
  let sdk = client;
  const get = async () => {
    if (sdk) return sdk;
    const { default: Anthropic } = await import('@anthropic-ai/sdk').catch(() => { throw new SwarmError(500, 'missing_sdk', 'install @anthropic-ai/sdk to use Claude'); });
    sdk = new Anthropic(apiKey ? { apiKey } : {});
    return sdk;
  };
  return {
    id: 'anthropic', model,
    async turn({ system, messages, tools = [], signal }) {
      const c = await get();
      const params = {
        model,
        max_tokens: maxTokens,
        thinking: { type: 'adaptive' },
        ...(effort ? { output_config: { effort } } : {}),
        ...(system ? { system } : {}),
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input })),
        messages: toAnthropic(messages),
      };
      const res = fallbacks
        ? await c.beta.messages.create({ ...params, fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'] }, { signal })
        : await c.messages.create(params, { signal });
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = res.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input || {} }));
      return { text, calls, stop: mapStop(res.stop_reason), raw: res.content, usage: { input: res.usage?.input_tokens, output: res.usage?.output_tokens }, model: res.model };
    },
  };
}
const mapStop = (s) => ({ end_turn: 'end', tool_use: 'tools', max_tokens: 'max_tokens', refusal: 'refusal', pause_turn: 'pause', stop_sequence: 'end' }[s] || s);
function toAnthropic(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') out.push({ role: 'assistant', content: m.raw && m.provider === 'anthropic' ? m.raw : [...(m.text ? [{ type: 'text', text: m.text }] : []), ...m.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }))] });
    else if (m.role === 'tool') out.push({ role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.output, ...(r.isError ? { is_error: true } : {}) })) });
  }
  return out;
}

// ------------------------------------------------------------------ OpenAI (GPT, Responses API)
function openaiProvider({ model, apiKey, client, reasoning = 'medium', baseURL }) {
  let sdk = client;
  const get = async () => {
    if (sdk) return sdk;
    const { default: OpenAI } = await import('openai').catch(() => { throw new SwarmError(500, 'missing_sdk', 'install openai to use GPT'); });
    sdk = new OpenAI({ ...(apiKey ? { apiKey } : {}), ...(baseURL ? { baseURL } : {}) });
    return sdk;
  };
  return {
    id: 'openai', model,
    async turn({ system, messages, tools = [], signal }) {
      const c = await get();
      const res = await c.responses.create({
        model,
        ...(system ? { instructions: system } : {}),
        ...(reasoning ? { reasoning: { effort: reasoning } } : {}),
        tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input, strict: false })),
        input: toOpenAI(messages),
      }, { signal });
      const calls = (res.output || []).filter((o) => o.type === 'function_call').map((o) => {
        let args = {};
        try { args = o.arguments ? JSON.parse(o.arguments) : {}; } catch { args = { __invalid_json: o.arguments }; }
        return { id: o.call_id, name: o.name, args };
      });
      const refused = (res.output || []).some((o) => o.type === 'message' && o.content?.some((p) => p.type === 'refusal'));
      const stop = refused ? 'refusal' : calls.length ? 'tools' : res.status === 'incomplete' ? 'max_tokens' : 'end';
      return { text: res.output_text || '', calls, stop, raw: res.output, usage: { input: res.usage?.input_tokens, output: res.usage?.output_tokens }, model: res.model };
    },
  };
}
function toOpenAI(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      if (m.raw && m.provider === 'openai') out.push(...m.raw);
      else {
        if (m.text) out.push({ role: 'assistant', content: m.text });
        for (const c of m.calls) out.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) });
      }
    } else if (m.role === 'tool') for (const r of m.results) out.push({ type: 'function_call_output', call_id: r.id, output: r.output });
  }
  return out;
}

// ------------------------------------------------------------------ Hiveflow (one API key, billed by Hiveflow)
// Optional and replaceable like any other provider: Hiveflow picks the model, runs one step and
// returns the calls; the loop and the tools stay here. Key: an hf_ API key with compute:execute.
export const HIVEFLOW_DEFAULT_URL = 'https://api.hiveflow.ai';
function hiveflowProvider({ model, apiKey = process.env.HIVEFLOW_API_KEY, baseUrl = process.env.HIVEFLOW_URL || HIVEFLOW_DEFAULT_URL, fetch: doFetch = (...a) => fetch(...a) }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/swarm/llm/step`;
  return {
    id: 'hiveflow', model,
    async turn({ system, messages, tools = [], signal }) {
      if (!apiKey) throw new SwarmError(500, 'missing_key', 'set HIVEFLOW_API_KEY (or pass apiKey) to use the hiveflow provider');
      const body = {
        ...(system ? { system } : {}),
        ...(model && model !== 'default' ? { model } : {}),
        tools: tools.map((t) => ({ name: t.name, description: t.description, input: t.input })),
        messages: messages.map((m) => (m.role === 'assistant' ? { role: 'assistant', text: m.text || '', calls: m.calls || [] } : m.role === 'tool' ? { role: 'tool', results: m.results } : { role: 'user', text: m.text })),
      };
      let r;
      try {
        r = await doFetch(url, { method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        throw new SwarmError(502, 'provider_unreachable', `cannot reach Hiveflow: ${e?.message || e}`);
      }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const code = r.status === 402 ? 'no_credits' : r.status === 401 ? 'bad_key' : r.status === 403 ? 'missing_scope' : 'provider_error';
        throw new SwarmError(r.status === 400 ? 400 : 502, code, `Hiveflow: ${j.message || `HTTP ${r.status}`}`);
      }
      const d = j.data || {};
      const calls = (d.calls || []).map((c) => ({ id: c.id, name: c.name, args: c.args || {} }));
      return { text: d.text || '', calls, stop: calls.length ? 'tools' : 'end', raw: null, usage: { input: d.usage?.inputTokens, output: d.usage?.outputTokens }, model: d.model || model };
    },
  };
}

// ------------------------------------------------------------------ Claude Code CLI (local, no API key)
// The CLI runs its own tool loop. Point it at the app's MCP URL (with a token) and every tool call
// still goes through the app's permissions; without mcp it answers in plain text.
function claudeCliProvider({ model, bin = process.env.CLAUDE_BIN || 'claude', mcp, timeoutMs = 180_000, cwd }) {
  return {
    id: 'claude-cli', model, ownsToolLoop: true,
    async turn({ system, messages, signal }) {
      const transcript = messages.map((m) => m.role === 'user' ? `User: ${m.text}` : m.role === 'assistant' ? `Assistant: ${m.text}` : '').filter(Boolean).join('\n\n');
      const args = ['-p', '--output-format', 'json'];
      if (model && model !== 'default') args.push('--model', model);
      if (system) args.push('--append-system-prompt', system);
      if (mcp) {
        args.push('--mcp-config', JSON.stringify({ mcpServers: { app: { type: 'http', url: mcp.url, headers: mcp.headers || {} } } }), '--strict-mcp-config');
        args.push('--allowedTools', 'mcp__app');
      } else args.push('--tools', '');
      const out = await runProcess(bin, args, transcript, { timeoutMs, signal, cwd });
      let j;
      try { j = JSON.parse(out); } catch { throw new SwarmError(502, 'cli_bad_output', `claude CLI returned non-JSON output: ${out.slice(0, 200)}`); }
      if (j.is_error) throw new SwarmError(502, 'cli_error', String(j.result || j.subtype || 'claude CLI failed').slice(0, 300));
      return { text: String(j.result || ''), calls: [], stop: 'end', raw: null, usage: { input: j.usage?.input_tokens, output: j.usage?.output_tokens, costUsd: j.total_cost_usd }, model };
    },
  };
}
function runProcess(bin, args, stdin, { timeoutMs, signal, cwd }) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd, env: { ...process.env } });
    let out = '';
    let err = '';
    const t = setTimeout(() => { p.kill('SIGTERM'); reject(new SwarmError(504, 'cli_timeout', 'claude CLI took too long')); }, timeoutMs);
    signal?.addEventListener('abort', () => p.kill('SIGTERM'));
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); reject(new SwarmError(500, 'cli_missing', `cannot run ${bin}: ${e.message}`)); });
    p.on('close', (code) => { clearTimeout(t); if (code === 0 || out.trim().startsWith('{')) resolve(out.trim()); else reject(new SwarmError(502, 'cli_failed', `claude CLI exited ${code}: ${err.slice(0, 300)}`)); });
    p.stdin.end(stdin);
  });
}

// ------------------------------------------------------------------ Mock (tests, demos without keys)
/** script: array of turns, or (messages, tools) => turn. A turn: { text?, calls?: [{name,args}] }. */
export function mockProvider({ script = [] } = {}) {
  let i = 0;
  return {
    id: 'mock', model: 'mock', seen: [],
    async turn({ system, messages, tools }) {
      this.seen.push({ system, messages: structuredClone(messages), tools: tools.map((t) => t.name) });
      const t = typeof script === 'function' ? await script(messages, tools) : script[i++] || { text: '' };
      const calls = (t.calls || []).map((c, n) => ({ id: c.id || `call_${i}_${n}`, name: c.name, args: c.args || {} }));
      return { text: t.text || '', calls, stop: t.stop || (calls.length ? 'tools' : 'end'), raw: null, usage: { input: 0, output: 0 } };
    },
  };
}

// ------------------------------------------------------------------ the agent loop

/**
 * Runs a conversation with tools until the model answers without calling one.
 * Every call goes through app.run(ctx, …): validation, never-by-voice, permissions (it may wait for
 * the person's click), handler, audit. Errors go back to the model as tool errors it can read.
 *
 * @param {object} o
 * @param {object} o.llm from createLLM
 * @param {object} o.app a Swarm app (createSwarmApp) — or { tools: Map, run(ctx,name,args) }
 * @param {object} o.ctx the caller; actor defaults to 'agent'
 * @param {string} [o.prompt] the new user message
 * @param {object[]} [o.history] earlier neutral messages
 * @param {string} [o.system]
 * @param {string[]|((tool)=>boolean)} [o.tools] which tools the model may see (default all except approval/permission ones)
 * @param {number} [o.maxSteps=12]
 * @param {(ev)=>void} [o.onEvent] { type: 'text'|'call'|'result'|'error', … } for live progress
 */
export async function runAgent(o) {
  const { llm, app } = o;
  const ctx = { actor: 'agent', ...o.ctx };
  const all = [...(app.tools?.values?.() || [])];
  const allowed = typeof o.tools === 'function' ? o.tools : Array.isArray(o.tools) ? (t) => o.tools.includes(t.name) : (t) => !AGENT_HIDDEN.has(t.name);
  const tools = all.filter(allowed).map((t) => ({ name: t.name, description: t.description, input: t.input }));
  const names = new Set(tools.map((t) => t.name));
  const messages = [...(o.history || [])];
  if (o.prompt) messages.push({ role: 'user', text: String(o.prompt) });
  const system = o.system ?? (app.instructions ? app.instructions(ctx) : undefined);
  const steps = [];
  const usage = { input: 0, output: 0 };
  const emit = (ev) => { try { o.onEvent?.(ev); } catch { /* */ } };
  const maxSteps = o.maxSteps ?? 12;
  for (let step = 0; step < maxSteps; step++) {
    const r = await llm.turn({ system, messages, tools: llm.ownsToolLoop ? [] : tools, signal: o.signal });
    usage.input += r.usage?.input || 0;
    usage.output += r.usage?.output || 0;
    messages.push({ role: 'assistant', text: r.text, calls: r.calls, raw: r.raw, provider: llm.id });
    if (r.text) emit({ type: 'text', text: r.text });
    if (r.stop === 'refusal') return { text: r.text || 'The model declined this request.', stop: 'refusal', messages, steps, usage };
    if (r.stop === 'pause') continue;
    if (!r.calls.length) return { text: r.text, stop: r.stop, messages, steps, usage };
    const results = [];
    for (const call of r.calls) {
      emit({ type: 'call', name: call.name, args: call.args });
      let output;
      let isError = false;
      if (!names.has(call.name)) { output = `Error: tool ${call.name} is not available`; isError = true; }
      else {
        try {
          const v = await app.run(ctx, call.name, call.args);
          output = typeof v === 'string' ? v : JSON.stringify(v ?? { ok: true });
        } catch (e) {
          isError = true;
          output = `Error (${e.code || 'error'}): ${e.status && e.status < 500 ? e.message : 'the tool failed'}`;
        }
      }
      if (output.length > 40_000) output = `${output.slice(0, 40_000)}… [truncated]`;
      steps.push({ name: call.name, args: call.args, isError, output: output.slice(0, 2000) });
      emit({ type: isError ? 'error' : 'result', name: call.name, output: output.slice(0, 2000) });
      results.push({ id: call.id, name: call.name, output, isError });
    }
    messages.push({ role: 'tool', results });
  }
  return { text: 'I stopped after too many steps.', stop: 'max_steps', messages, steps, usage };
}
const AGENT_HIDDEN = new Set(['approval_decide', 'permission_set', 'approvals_pending']);
