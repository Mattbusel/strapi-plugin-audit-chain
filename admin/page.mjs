// Audit Chain viewer page. Plain React.createElement so the package ships without a build step.
import * as React from 'react';
import { useFetchClient, Layouts, Page } from '@strapi/strapi/admin';
import { Box, Button, Flex, TextInput, Typography, Table, Thead, Tbody, Tr, Th, Td, Badge } from '@strapi/design-system';

const h = React.createElement;
const BASE = '/audit-chain';

function short(s, n = 12) {
  return s ? String(s).slice(0, n) : '';
}

function ChangesCell({ changes }) {
  if (!changes) return h(Typography, { variant: 'pi', textColor: 'neutral500' }, '-');
  const keys = Object.keys(changes);
  return h(Typography, { variant: 'pi', title: JSON.stringify(changes, null, 2) }, keys.slice(0, 4).join(', ') + (keys.length > 4 ? ` +${keys.length - 4}` : ''));
}

function AuditChainPage() {
  const { get } = useFetchClient();
  const [filters, setFilters] = React.useState({ action: '', actor: '', documentId: '' });
  const [page, setPage] = React.useState(1);
  const [data, setData] = React.useState({ results: [], pagination: { page: 1, pageCount: 0, total: 0 } });
  const [verify, setVerify] = React.useState(null);
  const [caps, setCaps] = React.useState({ pro: false });
  const [loading, setLoading] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    const params = { page, pageSize: 25 };
    for (const [k, v] of Object.entries(filters)) if (v) params[k] = v;
    try {
      const res = await get(`${BASE}/entries`, { params });
      setData(res.data);
    } finally {
      setLoading(false);
    }
  }, [get, page, filters]);

  React.useEffect(() => {
    load();
  }, [load]);
  React.useEffect(() => {
    get(`${BASE}/capabilities`).then((r) => setCaps(r.data)).catch(() => {});
  }, [get]);

  const runVerify = async () => {
    setVerify({ running: true });
    const res = await get(`${BASE}/verify`);
    setVerify(res.data);
  };

  const EXT = { csv: 'csv', ndjson: 'ndjson', bundle: 'json' };
  const download = async (fmt) => {
    // CSV / NDJSON honour the viewer's filters; the signed bundle always covers the full chain.
    const params = { format: fmt };
    if (fmt !== 'bundle') for (const [k, v] of Object.entries(filters)) if (v) params[k] = v;
    const res = await get('/audit-chain-pro/export', { params, responseType: 'blob' });
    const blob = res.data instanceof Blob ? res.data : new Blob([typeof res.data === 'string' ? res.data : JSON.stringify(res.data)]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `audit-chain-${fmt === 'bundle' ? 'bundle' : 'export'}.${EXT[fmt]}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const field = (name, label) =>
    h(Box, { key: name, minWidth: '180px' },
      h(TextInput, {
        'aria-label': label,
        placeholder: label,
        value: filters[name],
        onChange: (e) => { setPage(1); setFilters({ ...filters, [name]: e.target.value }); },
      }));

  let verifyBadge = null;
  if (verify && verify.running) verifyBadge = h(Badge, null, 'verifying...');
  else if (verify && verify.ok) verifyBadge = h(Badge, { active: true }, `Chain intact: ${verify.checked} entries, head ${short(verify.head && verify.head.hash)}`);
  else if (verify) verifyBadge = h(Badge, { backgroundColor: 'danger100', textColor: 'danger700' }, `BROKEN at seq ${verify.firstBreak && verify.firstBreak.seq}: ${verify.firstBreak && verify.firstBreak.reason}`);

  const p = data.pagination || {};
  return h(Page.Main, null,
    h(Layouts.Header, {
      title: 'Audit Chain',
      subtitle: `${p.total || 0} entries, SHA-256 hash-chained`,
      primaryAction: h(Flex, { gap: 2 },
        caps.pro ? h(Button, { variant: 'secondary', onClick: () => download('csv') }, 'Export CSV') : null,
        caps.pro ? h(Button, { variant: 'secondary', onClick: () => download('ndjson') }, 'Export NDJSON') : null,
        caps.pro ? h(Button, { variant: 'secondary', onClick: () => download('bundle') }, 'Export signed bundle') : null,
        h(Button, { onClick: runVerify }, 'Verify chain')),
    }),
    h(Layouts.Content, null,
      h(Flex, { gap: 2, paddingBottom: 4, wrap: 'wrap' }, field('action', 'Action (e.g. entry.update)'), field('actor', 'Actor email or id'), field('documentId', 'Document id'), verifyBadge),
      h(Table, { colCount: 7, rowCount: (data.results || []).length + 1 },
        h(Thead, null, h(Tr, null, ...['#', 'Time', 'Action', 'Actor', 'Target', 'Changes', 'Hash'].map((t) => h(Th, { key: t }, h(Typography, { variant: 'sigma' }, t))))),
        h(Tbody, null, ...(data.results || []).map((e) =>
          h(Tr, { key: e.seq },
            h(Td, null, h(Typography, null, String(e.seq))),
            h(Td, null, h(Typography, { variant: 'pi' }, new Date(e.ts).toLocaleString())),
            h(Td, null, h(Typography, null, e.action)),
            h(Td, null, h(Typography, { variant: 'pi' }, `${e.actorEmail || e.actorId || e.actorType}${e.ip ? ' @ ' + e.ip : ''}`)),
            h(Td, null, h(Typography, { variant: 'pi' }, e.targetUid ? `${e.targetUid} ${short(e.targetDocumentId, 10)}` : '-')),
            h(Td, null, h(ChangesCell, { changes: e.changes })),
            h(Td, null, h(Typography, { variant: 'pi', title: e.hash }, short(e.hash))))))),
      h(Flex, { gap: 2, paddingTop: 4, justifyContent: 'flex-end' },
        h(Button, { variant: 'tertiary', disabled: page <= 1 || loading, onClick: () => setPage(page - 1) }, 'Previous'),
        h(Typography, null, `Page ${p.page || 1} of ${p.pageCount || 1}`),
        h(Button, { variant: 'tertiary', disabled: page >= (p.pageCount || 1) || loading, onClick: () => setPage(page + 1) }, 'Next')),
      caps.pro ? null : h(Box, { paddingTop: 6 }, h(Typography, { variant: 'pi', textColor: 'neutral600' },
        'Audit Chain Pro adds signed evidence exports (CSV/NDJSON + Ed25519 manifest for auditors) and live forwarding to Splunk, Datadog, Elastic or any webhook: https://mattitude8861.gumroad.com/l/strapi-audit-chain-pro'))));
}

export default AuditChainPage;
export { AuditChainPage as App };
