import test from 'node:test';
import assert from 'node:assert/strict';
import { createLLM, runAgent, mockProvider, PROVIDERS } from '@swarmprotocol/llm';
import { startFixture, fakeScreen } from './helpers/fixture.js';

let f;
test.before(async () => { f = await startFixture({ approvalWaitMs: 1500 }); });
test.after(async () => { await f.close(); });
const alice = { userId: 'alice', tenantId: 'acme', via: 'token', tokenId: 'k1', actor: 'agent' };

test('providers are listed for a settings screen', () => {
  assert.deepEqual(PROVIDERS.map((p) => p.id), ['anthropic', 'openai', 'claude-cli', 'hiveflow', 'mock']);
  assert.throws(() => createLLM({ provider: 'nope' }), /unknown LLM provider/);
});

test('agent loop: reads, writes, and feeds tool errors back to the model', async () => {
  const llm = mockProvider({ script: [
    { calls: [{ name: 'notes_list' }, { name: 'note_write', args: { id: 'BAD', text: 'x' } }] },
    { calls: [{ name: 'note_write', args: { id: 'from-ai', text: 'hello' } }] },
    { text: 'Done, I saved the note.' },
  ] });
  const out = await runAgent({ llm, app: f.app, ctx: alice, prompt: 'save a note' });
  assert.equal(out.text, 'Done, I saved the note.');
  assert.equal(out.steps.length, 3);
  assert.equal(out.steps[1].isError, true);
  assert.match(out.steps[1].output, /invalid_input/);
  assert.equal(f.notes.get('from-ai').text, 'hello');
  const toolMsg = llm.seen[1].messages.at(-1);
  assert.equal(toolMsg.role, 'tool');
  assert.equal(toolMsg.results.length, 2);
  assert.ok(!llm.seen[0].tools.includes('approval_decide'), 'the model never sees the approval tools');
  assert.match(llm.seen[0].system, /app_manifest/);
});

test('agent loop: sensitive action waits for the person; denied comes back as an error; voice blacklist holds', async () => {
  const s = fakeScreen(f.base, { onApproval: () => 'deny' });
  await s.ready;
  const llm = mockProvider({ script: [{ calls: [{ name: 'send_email', args: { to: 'x@y.z' } }] }, { text: 'No me dejaron.' }] });
  const out = await runAgent({ llm, app: f.app, ctx: alice, prompt: 'manda correo' });
  assert.match(out.steps[0].output, /permission_denied/);
  const v = await runAgent({ llm: mockProvider({ script: [{ calls: [{ name: 'note_delete', args: { id: 'n1' } }] }, { text: 'ok' }] }), app: f.app, ctx: { ...alice, via: 'session', actor: 'voice' }, prompt: 'borra' });
  assert.match(v.steps[0].output, /not_by_voice/);
  s.close();
});

test('agent loop: unknown tools, max steps, refusal', async () => {
  let out = await runAgent({ llm: mockProvider({ script: [{ calls: [{ name: 'rm_rf' }] }, { text: 'ok' }] }), app: f.app, ctx: alice, prompt: 'x' });
  assert.match(out.steps[0].output, /not available/);
  out = await runAgent({ llm: mockProvider({ script: () => ({ calls: [{ name: 'notes_list' }] }) }), app: f.app, ctx: alice, prompt: 'x', maxSteps: 3 });
  assert.equal(out.stop, 'max_steps');
  out = await runAgent({ llm: mockProvider({ script: [{ stop: 'refusal', text: '' }] }), app: f.app, ctx: alice, prompt: 'x' });
  assert.equal(out.stop, 'refusal');
});

test('Anthropic adapter: request shape, adaptive thinking, raw content passed back unchanged', async () => {
  const calls = [];
  const client = { messages: { create: async (p) => {
    calls.push(structuredClone(p));
    if (calls.length === 1) return { content: [{ type: 'thinking', thinking: 'hmm', signature: 'sig' }, { type: 'tool_use', id: 'tu_1', name: 'notes_list', input: {} }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 }, model: 'claude-opus-5-5' };
    return { content: [{ type: 'text', text: 'There is 1 note.' }], stop_reason: 'end_turn', usage: { input_tokens: 20, output_tokens: 4 }, model: 'claude-opus-5-5' };
  } } };
  const llm = createLLM({ provider: 'anthropic', client });
  const out = await runAgent({ llm, app: f.app, ctx: alice, prompt: 'how many notes?' });
  assert.equal(out.text, 'There is 1 note.');
  assert.equal(calls[0].model, 'claude-opus-5-5');
  assert.deepEqual(calls[0].thinking, { type: 'adaptive' });
  assert.ok(calls[0].tools.find((t) => t.name === 'note_write').input_schema.required.includes('text'));
  const second = calls[1].messages;
  assert.equal(second[1].role, 'assistant');
  assert.equal(second[1].content[0].type, 'thinking', 'thinking block sent back unchanged');
  assert.equal(second[2].content[0].type, 'tool_result');
  assert.equal(second[2].content[0].tool_use_id, 'tu_1');
  assert.deepEqual(out.usage, { input: 30, output: 9 });
  const r = await createLLM({ provider: 'anthropic', client: { messages: { create: async () => ({ content: [], stop_reason: 'refusal', usage: {} }) } } }).turn({ messages: [{ role: 'user', text: 'x' }] });
  assert.equal(r.stop, 'refusal');
});

test('OpenAI adapter: Responses API shape, function_call_output, output items replayed', async () => {
  const calls = [];
  const client = { responses: { create: async (p) => {
    calls.push(structuredClone(p));
    if (calls.length === 1) return { output: [{ type: 'reasoning', id: 'rs_1', summary: [] }, { type: 'function_call', call_id: 'c1', name: 'note_write', arguments: '{"id":"gpt","text":"from gpt"}' }], output_text: '', status: 'completed', usage: { input_tokens: 5, output_tokens: 3 } };
    return { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hecho.' }] }], output_text: 'Hecho.', status: 'completed', usage: { input_tokens: 9, output_tokens: 2 } };
  } } };
  const llm = createLLM({ provider: 'openai', client });
  const out = await runAgent({ llm, app: f.app, ctx: alice, prompt: 'note' });
  assert.equal(out.text, 'Hecho.');
  assert.equal(calls[0].model, 'gpt-6.2-sol');
  assert.equal(calls[0].tools[0].type, 'function');
  assert.ok(calls[0].tools[0].parameters);
  assert.equal(typeof calls[0].instructions, 'string');
  const input = calls[1].input;
  assert.equal(input[1].type, 'reasoning');
  assert.equal(input[2].type, 'function_call');
  assert.deepEqual(input[3], { type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ ok: true, note: { id: 'gpt', text: 'from gpt' } }) });
  assert.equal(f.notes.get('gpt').text, 'from gpt');
});

test('switching provider mid-conversation keeps the history (Claude → GPT)', async () => {
  const a = await runAgent({ llm: mockProvider({ script: [{ calls: [{ name: 'notes_list' }] }, { text: 'uno' }] }), app: f.app, ctx: alice, prompt: 'x' });
  let seen;
  const client = { responses: { create: async (p) => { seen = p; return { output: [], output_text: 'dos', status: 'completed', usage: {} }; } } };
  const b = await runAgent({ llm: createLLM({ provider: 'openai', client }), app: f.app, ctx: alice, history: a.messages, prompt: 'y' });
  assert.equal(b.text, 'dos');
  assert.ok(seen.input.some((i) => i.type === 'function_call' && i.name === 'notes_list'));
  assert.ok(seen.input.some((i) => i.type === 'function_call_output'));
});
