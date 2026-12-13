'use strict';

const trail = require('./services/trail');
const { registerDocumentMiddleware, registerEventSubscriber } = require('./capture');

const entrySchema = {
  kind: 'collectionType',
  collectionName: 'audit_chain_entries',
  info: { singularName: 'entry', pluralName: 'entries', displayName: 'Audit chain entry' },
  options: { draftAndPublish: false },
  pluginOptions: { 'content-manager': { visible: false }, 'content-type-builder': { visible: false } },
  attributes: {
    seq: { type: 'integer', required: true, unique: true },
    ts: { type: 'string', required: true },
    action: { type: 'string', required: true },
    actorType: { type: 'string' },
    actorId: { type: 'string' },
    actorEmail: { type: 'string' },
    ip: { type: 'string' },
    userAgent: { type: 'string' },
    targetUid: { type: 'string' },
    targetDocumentId: { type: 'string' },
    locale: { type: 'string' },
    changes: { type: 'json' },
    meta: { type: 'json' },
    prevHash: { type: 'string', required: true },
    hash: { type: 'string', required: true },
  },
};

const ACTIONS = [
  { section: 'plugins', displayName: 'Read audit trail', uid: 'read', pluginName: 'audit-chain' },
  { section: 'plugins', displayName: 'Verify audit trail', uid: 'verify', pluginName: 'audit-chain' },
];

const perm = (action) => ({ name: 'admin::hasPermissions', config: { actions: [`plugin::audit-chain.${action}`] } });

const routes = {
  admin: {
    type: 'admin',
    routes: [
      { method: 'GET', path: '/entries', handler: 'entries.find', config: { policies: ['admin::isAuthenticatedAdmin', perm('read')] } },
      { method: 'GET', path: '/entries/:seq', handler: 'entries.findOne', config: { policies: ['admin::isAuthenticatedAdmin', perm('read')] } },
      { method: 'GET', path: '/verify', handler: 'entries.verify', config: { policies: ['admin::isAuthenticatedAdmin', perm('verify')] } },
      { method: 'GET', path: '/capabilities', handler: 'entries.capabilities', config: { policies: ['admin::isAuthenticatedAdmin', perm('read')] } },
    ],
  },
};

const controllers = {
  entries: ({ strapi }) => {
    const svc = () => strapi.plugin('audit-chain').service('trail');
    return {
      async find(ctx) {
        ctx.body = await svc().list(ctx.query || {});
      },
      async findOne(ctx) {
        const seq = parseInt(ctx.params.seq, 10);
        const row = await strapi.db.query('plugin::audit-chain.entry').findOne({ where: { seq } });
        if (!row) return ctx.notFound('entry not found');
        ctx.body = { data: row };
      },
      async verify(ctx) {
        ctx.body = await svc().verify();
      },
      async capabilities(ctx) {
        ctx.body = { pro: Boolean(strapi.plugin('audit-chain-pro')) };
      },
    };
  },
};

const config = {
  default: {
    include: ['api::*', 'plugin::users-permissions.user', 'plugin::upload.file'],
    exclude: [],
    redact: ['password', 'token', 'secret', 'apikey', 'api_key'],
    events: undefined, // undefined = built-in list
    retentionDays: 0, // 0 = keep forever
    logNoopUpdates: false,
  },
  validator(cfg) {
    if (cfg.include && !Array.isArray(cfg.include)) throw new Error('audit-chain: include must be an array');
    if (cfg.exclude && !Array.isArray(cfg.exclude)) throw new Error('audit-chain: exclude must be an array');
    if (cfg.retentionDays != null && (typeof cfg.retentionDays !== 'number' || cfg.retentionDays < 0)) {
      throw new Error('audit-chain: retentionDays must be a number >= 0');
    }
  },
};

module.exports = {
  config,
  contentTypes: { entry: { schema: entrySchema } },
  services: { trail },
  controllers,
  routes,
  register({ strapi }) {
    const cfg = strapi.config.get('plugin::audit-chain') || config.default;
    const svc = strapi.plugin('audit-chain').service('trail');
    registerDocumentMiddleware({ strapi, config: cfg, trail: svc });
  },
  async bootstrap({ strapi }) {
    const cfg = strapi.config.get('plugin::audit-chain') || config.default;
    const svc = strapi.plugin('audit-chain').service('trail');
    await strapi.service('admin::permission').actionProvider.registerMany(ACTIONS);
    registerEventSubscriber({ strapi, config: cfg, trail: svc });
    if (cfg.retentionDays > 0 && strapi.cron) {
      strapi.cron.add({
        auditChainPrune: { task: () => svc.prune(cfg.retentionDays), options: { rule: '30 3 * * *' } },
      });
    }
  },
  async destroy({ strapi }) {
    await strapi.plugin('audit-chain').service('trail').flush();
  },
};
