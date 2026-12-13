'use strict';

const { GENESIS, hashEntry, verifyEntries } = require('../chain');

const UID = 'plugin::audit-chain.entry';
const STORE_KEY = 'anchor';

/**
 * Append-only, hash-chained audit trail.
 * Writes are serialized in-process through a promise queue so seq/prevHash are
 * consistent. Run one Strapi writer process per database (see docs: multi-node).
 */
module.exports = ({ strapi }) => {
  let queue = Promise.resolve();
  let head = null; // { seq, hash }
  const listeners = new Set();

  const db = () => strapi.db.query(UID);
  const store = () => strapi.store({ type: 'plugin', name: 'audit-chain' });

  async function loadHead() {
    const last = await db().findOne({ orderBy: { seq: 'desc' }, select: ['seq', 'hash'] });
    if (last) return { seq: Number(last.seq), hash: last.hash };
    const anchor = await store().get({ key: STORE_KEY });
    if (anchor) return { seq: anchor.prevSeq, hash: anchor.prevHash };
    return { seq: 0, hash: GENESIS };
  }

  function normalize(input) {
    const clean = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
    return {
      ts: new Date().toISOString(),
      action: String(input.action),
      actorType: input.actorType || 'system',
      actorId: input.actorId == null ? null : String(input.actorId),
      actorEmail: input.actorEmail || null,
      ip: input.ip || null,
      userAgent: input.userAgent ? String(input.userAgent).slice(0, 255) : null,
      targetUid: input.targetUid || null,
      targetDocumentId: input.documentId == null ? null : String(input.documentId),
      locale: input.locale || null,
      changes: clean(input.changes),
      meta: clean(input.meta),
    };
  }

  function append(input) {
    const record = normalize(input);
    const job = queue.then(async () => {
      if (!head) head = await loadHead();
      const entry = { ...record, seq: head.seq + 1, prevHash: head.hash };
      entry.hash = hashEntry(head.hash, entry);
      await db().create({ data: entry });
      head = { seq: entry.seq, hash: entry.hash };
      for (const fn of listeners) {
        try {
          fn(entry);
        } catch (err) {
          strapi.log.warn(`[audit-chain] listener failed: ${err.message}`);
        }
      }
      return entry;
    });
    // keep the queue alive even if one write fails
    queue = job.catch((err) => {
      head = null;
      strapi.log.error(`[audit-chain] failed to append entry: ${err.message}`);
    });
    return job;
  }

  function buildWhere(filters = {}) {
    const where = {};
    if (filters.action) where.action = { $startsWith: String(filters.action) };
    if (filters.actor) where.$or = [{ actorEmail: { $containsi: String(filters.actor) } }, { actorId: String(filters.actor) }];
    if (filters.targetUid) where.targetUid = String(filters.targetUid);
    if (filters.documentId) where.targetDocumentId = String(filters.documentId);
    if (filters.from || filters.to) {
      where.ts = {};
      if (filters.from) where.ts.$gte = new Date(filters.from).toISOString();
      if (filters.to) where.ts.$lte = new Date(filters.to).toISOString();
    }
    return where;
  }

  async function list(filters = {}) {
    const page = Math.max(1, parseInt(filters.page, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(filters.pageSize, 10) || 25));
    const where = buildWhere(filters);
    const [results, total] = await Promise.all([
      db().findMany({ where, orderBy: { seq: 'desc' }, offset: (page - 1) * pageSize, limit: pageSize }),
      db().count({ where }),
    ]);
    return { results, pagination: { page, pageSize, total, pageCount: Math.ceil(total / pageSize) } };
  }

  /** Stream all entries in seq order, in batches (used by verify and exports). */
  async function* iterate(batch = 500, filters = null) {
    let after = 0;
    for (;;) {
      const where = { ...(filters ? buildWhere(filters) : {}), seq: { $gt: after } };
      const rows = await db().findMany({ where, orderBy: { seq: 'asc' }, limit: batch });
      if (!rows.length) return;
      for (const r of rows) yield r;
      after = Number(rows[rows.length - 1].seq);
    }
  }

  async function verify() {
    await queue; // let pending writes land
    const anchor = (await store().get({ key: STORE_KEY })) || {};
    let prev = { prevHash: anchor.prevHash || GENESIS, prevSeq: anchor.prevSeq || 0 };
    let checked = 0;
    let buf = [];
    const flush = () => {
      const r = verifyEntries(buf, prev);
      checked += r.checked;
      buf = [];
      if (!r.ok) return { ok: false, checked, firstBreak: r.firstBreak, anchor };
      prev = { prevHash: r.head.hash, prevSeq: r.head.seq };
      return null;
    };
    for await (const e of iterate()) {
      buf.push(e);
      if (buf.length >= 500) {
        const bad = flush();
        if (bad) return bad;
      }
    }
    const bad = flush();
    if (bad) return bad;
    return { ok: true, checked, head: { seq: prev.prevSeq, hash: prev.prevHash }, anchor };
  }

  /**
   * Retention: delete entries older than `days`, keeping the chain verifiable by
   * storing the hash of the last deleted entry as the new anchor.
   */
  async function prune(days) {
    if (!days || days <= 0) return { deleted: 0 };
    await queue;
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const lastOld = await db().findOne({ where: { ts: { $lt: cutoff } }, orderBy: { seq: 'desc' } });
    if (!lastOld) return { deleted: 0 };
    const anchor = { prevSeq: Number(lastOld.seq), prevHash: lastOld.hash, prunedAt: new Date().toISOString() };
    await store().set({ key: STORE_KEY, value: anchor });
    const res = await db().deleteMany({ where: { seq: { $lte: anchor.prevSeq } } });
    const deleted = (res && res.count) || 0;
    await append({ action: 'audit-chain.prune', actorType: 'system', meta: { deleted, upToSeq: anchor.prevSeq, cutoff } });
    return { deleted, anchor };
  }

  function onAppend(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { append, list, iterate, verify, prune, onAppend, flush: () => queue, buildWhere };
};
