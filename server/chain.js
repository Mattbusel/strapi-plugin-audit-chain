'use strict';

// Hash-chain primitives. Pure functions, no Strapi dependency, shared by the
// plugin and the offline verifier (bin/audit-chain-verify.js).
const crypto = require('crypto');

const GENESIS = '0'.repeat(64);

const HASHED_FIELDS = [
  'seq',
  'ts',
  'action',
  'actorType',
  'actorId',
  'actorEmail',
  'ip',
  'userAgent',
  'targetUid',
  'targetDocumentId',
  'locale',
  'changes',
  'meta',
];

function canonical(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

function parseJson(v) {
  if (typeof v === 'string') {
    try {
      return JSON.parse(v);
    } catch (_) {
      return v;
    }
  }
  return v === undefined ? null : v;
}

function pick(entry) {
  const out = {};
  for (const f of HASHED_FIELDS) {
    let v = entry[f];
    if (f === 'changes' || f === 'meta') v = parseJson(v);
    if (f === 'seq') v = v === null || v === undefined ? null : Number(v);
    out[f] = v === undefined ? null : v;
  }
  return out;
}

function hashEntry(prevHash, entry) {
  return crypto
    .createHash('sha256')
    .update(prevHash + '\n' + canonical(pick(entry)))
    .digest('hex');
}

/**
 * Verify an ordered list of entries.
 * @param {Array} entries sorted by seq ascending
 * @param {{prevHash?: string, prevSeq?: number}} anchor where the list starts
 */
function verifyEntries(entries, anchor = {}) {
  let prev = anchor.prevHash || GENESIS;
  let prevSeq = typeof anchor.prevSeq === 'number' ? anchor.prevSeq : 0;
  let checked = 0;
  for (const e of entries) {
    const seq = Number(e.seq);
    if (seq !== prevSeq + 1) {
      return { ok: false, checked, firstBreak: { seq, reason: `sequence gap: expected ${prevSeq + 1}` } };
    }
    if (e.prevHash !== prev) {
      return { ok: false, checked, firstBreak: { seq, reason: 'prevHash does not match previous entry hash' } };
    }
    const h = hashEntry(prev, e);
    if (h !== e.hash) {
      return { ok: false, checked, firstBreak: { seq, reason: 'entry content does not match its hash (modified)' } };
    }
    prev = h;
    prevSeq = seq;
    checked += 1;
  }
  return { ok: true, checked, head: { seq: prevSeq, hash: prev } };
}

module.exports = { GENESIS, HASHED_FIELDS, canonical, pick, hashEntry, verifyEntries };
