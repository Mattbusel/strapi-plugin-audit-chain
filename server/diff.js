'use strict';

const SKIP = new Set(['id', 'documentId', 'createdAt', 'updatedAt', 'publishedAt', 'createdBy', 'updatedBy', 'localizations']);

function redactor(patterns) {
  const res = patterns.map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i')));
  return (key) => res.some((r) => r.test(key));
}

function same(a, b) {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
}

/**
 * Field-level diff between two flat document snapshots.
 * Returns { field: { from, to } } with redacted values for sensitive keys.
 */
function diff(before, after, redactPatterns = []) {
  const isSecret = redactor(redactPatterns);
  const out = {};
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    if (SKIP.has(k)) continue;
    const a = before ? before[k] : undefined;
    const b = after ? after[k] : undefined;
    if (same(a, b)) continue;
    if (isSecret(k)) out[k] = { from: '[redacted]', to: '[redacted]' };
    else out[k] = { from: a === undefined ? null : a, to: b === undefined ? null : b };
  }
  return out;
}

/** Keep a snapshot of fields that were provided (create), redacted. */
function snapshot(data, redactPatterns = []) {
  const isSecret = redactor(redactPatterns);
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (SKIP.has(k)) continue;
    out[k] = isSecret(k) ? '[redacted]' : v;
  }
  return out;
}

module.exports = { diff, snapshot };
