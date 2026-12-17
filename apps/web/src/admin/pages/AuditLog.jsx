import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import Table from '../components/Table';

const columns = [
  { key: 'createdAt', label: 'When', render: (a) => formatDateTime(a.createdAt) },
  { key: 'actor', label: 'Who', render: (a) => a.actorEmail ?? a.actorId ?? a.actorType, sortValue: (a) => a.actorEmail ?? a.actorId },
  { key: 'action', label: 'Action', render: (a) => <code>{a.action}</code> },
  { key: 'entity', label: 'Entity' },
  { key: 'entityId', label: 'ID', render: (a) => <code className="adm-id">{a.entityId ?? '—'}</code> },
];

const FILTERS = ['entity', 'entityId', 'actor'];

export default function AuditLog() {
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState(() => Object.fromEntries(FILTERS.map((f) => [f, params.get(f) ?? ''])));
  const [more, setMore] = useState({ items: [], nextCursor: undefined, loading: false });

  const query = new URLSearchParams(Object.fromEntries(FILTERS.filter((f) => params.get(f)).map((f) => [f, params.get(f)])));
  const { data, error, loading } = useAsync(() => {
    setMore({ items: [], nextCursor: undefined, loading: false });
    return adminApi(`/audit?${query}`);
  }, [query.toString()]);

  const items = [...(data?.items ?? []), ...more.items];
  const nextCursor = more.nextCursor !== undefined ? more.nextCursor : data?.nextCursor;

  async function loadMore() {
    setMore((m) => ({ ...m, loading: true }));
    const page = await adminApi(`/audit?${query}${query.size ? '&' : ''}cursor=${nextCursor}`);
    setMore((m) => ({ items: [...m.items, ...page.items], nextCursor: page.nextCursor, loading: false }));
  }

  function apply(e) {
    e.preventDefault();
    setParams(Object.fromEntries(FILTERS.filter((f) => draft[f].trim()).map((f) => [f, draft[f].trim()])));
  }

  return (
    <>
      <header className="adm-page-head">
        <h1>Audit log</h1>
      </header>
      <form className="adm-filters" onSubmit={apply}>
        <label>
          Entity
          <select value={draft.entity} onChange={(e) => setDraft({ ...draft, entity: e.target.value })}>
            <option value="">Any</option>
            <option value="endorsement">Endorsement</option>
            <option value="rating_period">Rating period</option>
            <option value="user">Subscriber</option>
            <option value="maintenance">Maintenance</option>
          </select>
        </label>
        <label>
          Entity ID
          <input value={draft.entityId} onChange={(e) => setDraft({ ...draft, entityId: e.target.value })} />
        </label>
        <label>
          Actor
          <input placeholder="email or ID" value={draft.actor} onChange={(e) => setDraft({ ...draft, actor: e.target.value })} />
        </label>
        <button type="submit" className="adm-btn">Filter</button>
      </form>

      {error && <p className="adm-error">{error.message}</p>}
      {loading ? (
        <p className="adm-muted">Loading…</p>
      ) : (
        <>
          <Table
            columns={columns}
            rows={items}
            rowKey={(a) => a.id}
            expand={(a) => <pre className="adm-json">{JSON.stringify(a.diff, null, 2)}</pre>}
            empty="No audit entries match these filters."
          />
          {nextCursor && (
            <button type="button" className="adm-btn adm-more" onClick={loadMore} disabled={more.loading}>
              {more.loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </>
  );
}
