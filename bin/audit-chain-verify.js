#!/usr/bin/env node
'use strict';

// Offline verifier for Audit Chain exports (NDJSON, one entry per line).
// Usage: audit-chain-verify <export.ndjson | bundle.json> [--manifest manifest.json]
// Exit code 0 = chain intact (and signature valid if a manifest is given), 1 = broken.
const fs = require('fs');
const crypto = require('crypto');
const { GENESIS, verifyEntries } = require('../server/chain');

async function main(argv) {
  const file = argv.find((a) => !a.startsWith('--'));
  const mIdx = argv.indexOf('--manifest');
  const manifestPath = mIdx >= 0 ? argv[mIdx + 1] : null;
  if (!file) {
    console.error('usage: audit-chain-verify <export.ndjson> [--manifest manifest.json]');
    return 2;
  }
  let text = fs.readFileSync(file, 'utf8');
  let manifest = manifestPath ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
  if (text.trimStart().startsWith('{"manifest"')) {
    // signed evidence bundle from Audit Chain Pro: { manifest, ndjson }
    const b = JSON.parse(text);
    manifest = b.manifest;
    text = b.ndjson;
  }
  const anchor = manifest && manifest.anchor ? manifest.anchor : null;
  const digest = crypto.createHash('sha256').update(text).digest('hex');
  const entries = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const start = anchor
    ? { prevHash: anchor.prevHash, prevSeq: anchor.prevSeq }
    : entries.length
      ? { prevHash: entries[0].prevHash, prevSeq: Number(entries[0].seq) - 1 }
      : { prevHash: GENESIS, prevSeq: 0 };
  const res = verifyEntries(entries, start);

  let sigOk = null;
  if (manifest) {
    const body = JSON.stringify({ ...manifest, signature: undefined });
    sigOk =
      digest === manifest.sha256 &&
      crypto.verify(null, Buffer.from(body), crypto.createPublicKey(manifest.publicKey), Buffer.from(manifest.signature, 'base64'));
    if (digest !== manifest.sha256) console.error(`file sha256 ${digest} != manifest ${manifest.sha256}`);
  }

  if (res.ok) console.log(`OK: ${res.checked} entries, head seq ${res.head.seq} hash ${res.head.hash}`);
  else console.log(`BROKEN at seq ${res.firstBreak.seq}: ${res.firstBreak.reason} (${res.checked} entries verified before it)`);
  if (sigOk !== null) console.log(sigOk ? 'Manifest signature: valid' : 'Manifest signature: INVALID');
  return res.ok && sigOk !== false ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message);
    process.exit(2);
  }
);
