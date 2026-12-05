import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, assertValid, defineTool, toMcpTool, normalizeActor, canonicalJson, sha256Hex, EventHub, SwarmError, describeCall } from '@swarmprotocol/core';

test('validate: types, required, enum, nested, additionalProperties', () => {
  const s = { type: 'object', required: ['a'], additionalProperties: false, properties: { a: { type: 'string', minLength: 2 }, b: { type: 'integer', minimum: 0 }, c: { type: 'array', items: { enum: ['x', 'y'] } } } };
  assert.deepEqual(validate(s, { a: 'ok', b: 3, c: ['x'] }), []);
  assert.ok(validate(s, {}).some((e) => e.includes('.a: required')));
  assert.ok(validate(s, { a: 'o' }).some((e) => e.includes('shorter')));
  assert.ok(validate(s, { a: 'ok', b: -1 }).some((e) => e.includes('below')));
  assert.ok(validate(s, { a: 'ok', b: 1.5 }).some((e) => e.includes('expected integer')));
  assert.ok(validate(s, { a: 'ok', c: ['z'] }).some((e) => e.includes('one of')));
  assert.ok(validate(s, { a: 'ok', zz: 1 }).some((e) => e.includes('unknown field')));
  assert.deepEqual(validate({ type: 'number' }, 3), []);
  assert.deepEqual(validate({ anyOf: [{ type: 'string' }, { type: 'null' }] }, null), []);
  assert.throws(() => assertValid(s, {}), (e) => e instanceof SwarmError && e.status === 400 && e.code === 'invalid_input');
});

test('defineTool: defaults, delete tag inference, annotations, validation of the definition', () => {
  const t = defineTool({ name: 'note_delete', description: 'Delete a note forever', level: 'sensitive', handler: () => 1 });
  assert.ok(t.tags.includes('delete'));
  assert.equal(t.annotations.destructiveHint, true);
  const r = defineTool({ name: 'quote', description: 'Get a market quote', readOnly: true, handler: () => 1 });
  assert.equal(r.level, 'free');
  assert.equal(r.annotations.readOnlyHint, true);
  const w = defineTool({ name: 'note_write', description: 'Write a note', handler: () => 1 });
  assert.equal(w.level, 'write');
  assert.throws(() => defineTool({ name: 'bad name', description: 'xxxxxxxxx', handler() {} }));
  assert.throws(() => defineTool({ name: 'x', description: 'short', handler() {} }));
  assert.throws(() => defineTool({ name: 'x', description: 'long enough', level: 'nope', handler() {} }));
  const m = toMcpTool(t);
  assert.equal(m.inputSchema.type, 'object');
  assert.equal(m._meta['swarm/level'], 'sensitive');
});

test('actors normalize; apps may add aliases for older clients', () => {
  assert.equal(normalizeActor('Human'), 'user');
  assert.equal(normalizeActor('voice'), 'voice');
  assert.equal(normalizeActor('???'), 'agent');
  assert.equal(normalizeActor('person', 'agent', { person: 'user' }), 'user');
});

test('canonical JSON is key-order independent; sha256 is stable', async () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('EventHub delivers per user and tenant, and counts screens', () => {
  const hub = new EventHub();
  const got = [];
  const off = hub.subscribe('u1', 't1', (e) => got.push(e));
  assert.equal(hub.emit('u1', 't1', { n: 1 }), 1);
  assert.equal(hub.emit('u1', 't2', { n: 2 }), 0);
  off();
  assert.equal(hub.emit('u1', 't1', { n: 3 }), 0);
  assert.deepEqual(got, [{ n: 1 }]);
});

test('describeCall uses summarize or the arguments', () => {
  const t = defineTool({ name: 'order', description: 'Place an order', label: 'Place order', handler() {}, summarize: (a) => `buy ${a.qty} ${a.symbol}` });
  assert.equal(describeCall(t, { qty: 2, symbol: 'AAPL' }), 'buy 2 AAPL');
  const u = defineTool({ name: 'order2', description: 'Place an order', label: 'Place order', handler() {} });
  assert.match(describeCall(u, { qty: 2 }), /qty: 2/);
});
