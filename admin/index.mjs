// Audit Chain admin entry (plain ESM, no JSX build step needed).
import { Clock } from '@strapi/icons';

const PLUGIN_ID = 'audit-chain';

export default {
  register(app) {
    app.addMenuLink({
      to: `plugins/${PLUGIN_ID}`,
      icon: Clock,
      intlLabel: { id: `${PLUGIN_ID}.plugin.name`, defaultMessage: 'Audit Chain' },
      Component: () => import('./page.mjs'),
      permissions: [{ action: `plugin::${PLUGIN_ID}.read`, subject: null }],
    });
    app.registerPlugin({ id: PLUGIN_ID, name: 'Audit Chain' });
  },
  bootstrap() {},
  async registerTrads() {
    return [];
  },
};
