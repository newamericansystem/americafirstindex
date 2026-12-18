import { Link } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { formatDateTime, hasRole, useAdmin, useAsync } from '../hooks';

function Stat({ label, value, to }) {
  const body = (
    <>
      <span className="adm-stat-value">{value}</span>
      <span className="adm-stat-label">{label}</span>
    </>
  );
  return to ? <Link className="adm-stat" to={to}>{body}</Link> : <div className="adm-stat">{body}</div>;
}

export default function Dashboard() {
  const admin = useAdmin();
  const { data, error, loading } = useAsync(() => adminApi('/dashboard'), []);
  const editor = hasRole(admin, 'Editor');

  return (
    <>
      <header className="adm-page-head">
        <h1>Dashboard</h1>
      </header>
      {error && <p className="adm-error">{error.message}</p>}
      {loading && <p className="adm-muted">Loading…</p>}
      {data && (
        <>
          <section className="adm-stats">
            <Stat label="Published endorsements" value={data.endorsements.published ?? 0} to={editor ? '/admin/endorsements?status=published' : null} />
            <Stat label="Draft endorsements" value={data.endorsements.draft ?? 0} to={editor ? '/admin/endorsements?status=draft' : null} />
            <Stat
              label="Current ratings period"
              value={data.ratings.current?.label ?? 'None'}
              to={editor && data.ratings.current ? `/admin/ratings/${data.ratings.current.id}` : null}
            />
            <Stat label="Draft rating periods" value={data.ratings.drafts} to={editor ? '/admin/ratings' : null} />
            {data.ldaSuggested != null && (
              <Stat label="Lobbying matches to review" value={data.ldaSuggested} to={editor ? '/admin/lobbying' : null} />
            )}
          </section>

          {data.recentActivity && (
            <section className="adm-card">
              <div className="adm-card-head">
                <h2>Recent activity</h2>
                <Link to="/admin/audit">Full audit log &rarr;</Link>
              </div>
              {data.recentActivity.length === 0 ? (
                <p className="adm-muted">No admin changes yet.</p>
              ) : (
                <ul className="adm-activity">
                  {data.recentActivity.map((a) => (
                    <li key={a.id}>
                      <span className="adm-muted">{formatDateTime(a.createdAt)}</span>{' '}
                      <strong>{a.actorEmail ?? a.actorId ?? a.actorType}</strong> <code>{a.action}</code>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}
