'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { GENESIS, canonical, hashEntry, verifyEntries } = require('../server/chain');
const { diff, snapshot } = require('../server/diff');
const { globMatch } = require('../server/capture');

function build(n) {
  const out = [];
  let prev = GENESIS;
  for (let i = 1; i <= n; i++) {
    const e = { seq: i, ts: new Date(1e12 + i).toISOString(), action: 'entry.update', actorType: 'admin', actorId: '1', actorEmail: 'a@x', ip: null, userAgent: null, targetUid: 'api::post.post', targetDocumentId: 'd' + i, locale: null, changes: { title: { from: 'a', to: 'b' + i } }, meta: null, prevHash: prev };
    e.hash = hashEntry(prev, e);
    prev = e.hash;
    out.push(e);
  }
  return out;
}

test('canonical JSON is key-order independent', () => {
  assert.strictEqual(canonical({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }), canonical({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
});

test('intact chain verifies', () => {
  const r = verifyEntries(build(50));
  assert.ok(r.ok);
  assert.strictEqual(r.checked, 50);
  assert.strictEqual(r.head.seq, 50);
});

test('json fields stored as strings still verify (sqlite round trip)', () => {
  const es = build(3).map((e) => ({ ...e, changes: JSON.stringify(e.changes), seq: String(e.seq) }));
  assert.ok(verifyEntries(es).ok);
});

test('modified content is detected at the right seq', () => {
  const es = build(10);
  es[6].changes = { title: { from: 'a', to: 'forged' } };
  const r = verifyEntries(es);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.firstBreak.seq, 7);
  assert.match(r.firstBreak.reason, /modified/);
});

test('deleted entry is detected as a sequence gap', () => {
  const es = build(10);
  es.splice(4, 1);
  const r = verifyEntries(es);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.firstBreak.seq, 6);
  assert.match(r.firstBreak.reason, /gap/);
});

test('rehashed forged entry breaks the next link', () => {
  const es = build(10);
  es[3].actorEmail = 'someone-else@x';
  es[3].hash = hashEntry(es[3].prevHash, es[3]);
  const r = verifyEntries(es);
  assert.strictEqual(r.firstBreak.seq, 5);
});

test('anchor allows verifying after retention pruning', () => {
  const es = build(10);
  const r = verifyEntries(es.slice(5), { prevHash: es[4].hash, prevSeq: 5 });
  assert.ok(r.ok);
  assert.strictEqual(r.checked, 5);
});

test('diff reports only changed fields and redacts secrets', () => {
  const d = diff({ title: 'a', body: 'x', password: 'p1', updatedAt: 1 }, { title: 'b', body: 'x', password: 'p2', updatedAt: 2 }, ['password']);
  assert.deepStrictEqual(d, { title: { from: 'a', to: 'b' }, password: { from: '[redacted]', to: '[redacted]' } });
  assert.deepStrictEqual(snapshot({ title: 't', apiToken: 'zz' }, ['token']), { title: 't', apiToken: '[redacted]' });
});

test('include/exclude globbing', () => {
  assert.ok(globMatch(['api::*'], 'api::post.post'));
  assert.ok(!globMatch(['api::*'], 'plugin::upload.file'));
  assert.ok(globMatch(['plugin::upload.file'], 'plugin::upload.file'));
});
