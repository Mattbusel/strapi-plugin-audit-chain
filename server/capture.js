'use strict';

const { diff, snapshot } = require('./diff');

const WRITE_ACTIONS = new Set(['create', 'update', 'delete', 'publish', 'unpublish', 'discardDraft', 'clone']);

function globMatch(patterns, uid) {
  return patterns.some((p) => {
    if (p === uid) return true;
    if (p.endsWith('*')) return uid.startsWith(p.slice(0, -1));
    return false;
  });
}

/** Who is acting, from the current request (admin JWT, users-permissions, API token) or system. */
function actorFrom(strapi) {
  const ctx = strapi.requestContext && strapi.requestContext.get();
  if (!ctx) return { actorType: 'system' };
  const state = ctx.state || {};
  const strategy = state.auth && state.auth.strategy && state.auth.strategy.name;
  const req = {
    ip: ctx.request ? ctx.request.ip : null,
    userAgent: ctx.request && ctx.request.header ? ctx.request.header['user-agent'] : null,
  };
  if (strategy === 'api-token') {
    const cred = state.auth.credentials || {};
    return { actorType: 'api-token', actorId: cred.id, actorEmail: cred.name ? `token:${cred.name}` : null, ...req };
  }
  if (state.user) {
    const type = strategy === 'admin' || state.isAuthenticatedAdmin ? 'admin' : 'api-user';
    return { actorType: type, actorId: state.user.id, actorEmail: state.user.email || state.user.username || null, ...req };
  }
  return { actorType: 'anonymous', ...req };
}

function registerDocumentMiddleware({ strapi, config, trail }) {
  const include = config.include || ['api::*'];
  const exclude = ['plugin::audit-chain.*', ...(config.exclude || [])];
  const redact = config.redact || [];

  strapi.documents.use(async (ctx, next) => {
    const uid = ctx.uid;
    if (!uid || !WRITE_ACTIONS.has(ctx.action) || !globMatch(include, uid) || globMatch(exclude, uid)) {
      return next();
    }
    const params = ctx.params || {};
    let before = null;
    if ((ctx.action === 'update' || ctx.action === 'delete') && params.documentId) {
      try {
        before = await strapi.documents(uid).findOne({ documentId: params.documentId, locale: params.locale, status: 'draft' });
      } catch (_) {
        before = null;
      }
    }

    const result = await next();

    try {
      const actor = actorFrom(strapi);
      const documentId = (result && result.documentId) || params.documentId || null;
      let changes = null;
      if (ctx.action === 'create') changes = snapshot(params.data, redact);
      else if (ctx.action === 'update') {
        changes = diff(before, result, redact);
        // the admin UI issues follow-up saves that change nothing; skip them unless asked
        if (before && !Object.keys(changes).length && !config.logNoopUpdates) return result;
      }
      else if (ctx.action === 'delete' && before) changes = { deleted: snapshot(before, redact) };
      await trail.append({
        action: `entry.${ctx.action}`,
        ...actor,
        targetUid: uid,
        documentId,
        locale: params.locale || (result && result.locale) || null,
        changes,
      });
    } catch (err) {
      strapi.log.error(`[audit-chain] capture failed for ${uid}.${ctx.action}: ${err.message}`);
    }
    return result;
  });
}

const DEFAULT_EVENTS = [
  'admin.auth.success',
  'admin.auth.error',
  'admin.logout',
  'role.create',
  'role.update',
  'role.delete',
  'permission.create',
  'permission.update',
  'permission.delete',
  'user.create',
  'user.update',
  'user.delete',
  'media.create',
  'media.update',
  'media.delete',
  'media-folder.create',
  'media-folder.update',
  'media-folder.delete',
];

function eventDetails(name, payload) {
  const p = payload || {};
  const u = p.user || {};
  const out = { actorType: 'system' };
  if (name.startsWith('admin.')) {
    out.actorType = 'admin';
    out.actorId = u.id;
    out.actorEmail = u.email || null;
  }
  const meta = {};
  if (p.provider) meta.provider = p.provider;
  if (p.reason) meta.reason = String(p.reason);
  if (p.error && p.error.message) meta.error = p.error.message;
  for (const key of ['role', 'permission', 'media', 'folder']) {
    const v = p[key];
    if (v && typeof v === 'object') meta[key] = { id: v.id, name: v.name || v.code || v.action || undefined };
    else if (Array.isArray(p.permissions)) meta.permissions = p.permissions.length;
  }
  if (!name.startsWith('admin.') && u && u.id) meta.user = { id: u.id, email: u.email };
  out.meta = Object.keys(meta).length ? meta : null;
  return out;
}

function registerEventSubscriber({ strapi, config, trail }) {
  const events = new Set(config.events || DEFAULT_EVENTS);
  strapi.eventHub.subscribe(async (name, payload) => {
    if (!events.has(name)) return;
    try {
      const fromEvent = eventDetails(name, payload);
      const fromRequest = actorFrom(strapi);
      const actor = fromEvent.actorId ? { ...fromRequest, ...fromEvent } : { ...fromEvent, ...fromRequest, meta: fromEvent.meta };
      trail.append({ action: name, ...actor }).catch(() => {});
    } catch (err) {
      strapi.log.error(`[audit-chain] event capture failed for ${name}: ${err.message}`);
    }
  });
}

module.exports = { registerDocumentMiddleware, registerEventSubscriber, actorFrom, globMatch, DEFAULT_EVENTS };
