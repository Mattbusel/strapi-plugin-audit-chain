'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { GENESIS, hashEntry } = require('../server/chain');

const BIN = path.join(__dirname, '..', 'bin', 'audit-chain-verify.js');
function run(args) {
  try { return { code: 0, out: execFileSync(process.execPath, [BIN, ...args], { encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; }
}

test('CLI verifies a good NDJSON export and rejects a tampered one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acv-'));
  let prev = GENESIS;
  const lines = [];
  for (let i = 1; i <= 5; i++) {
    const e = { seq: i, ts: new Date(1e12 + i).toISOString(), action: 'entry.create', actorType: 'system', actorId: null, actorEmail: null, ip: null, userAgent: null, targetUid: 'api::a.a', targetDocumentId: 'x', locale: null, changes: { n: i }, meta: null, prevHash: prev };
    e.hash = hashEntry(prev, e); prev = e.hash; lines.push(JSON.stringify(e));
  }
  const good = path.join(dir, 'good.ndjson');
  fs.writeFileSync(good, lines.join('\n') + '\n');
  const r1 = run([good]);
  assert.strictEqual(r1.code, 0, r1.out);
  assert.match(r1.out, /OK: 5 entries/);
  const bad = path.join(dir, 'bad.ndjson');
  fs.writeFileSync(bad, lines.join('\n').replace('"n":3', '"n":33') + '\n');
  const r2 = run([bad]);
  assert.strictEqual(r2.code, 1);
  assert.match(r2.out, /BROKEN at seq 3/);
});
