const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(2)}%`);

function KeyList({ title, keys, empty }) {
  return (
    <div className="adm-diff-list">
      <h4>{title} <span className="adm-count">{keys.length}</span></h4>
      {keys.length ? <p>{keys.join(', ')}</p> : <p className="adm-muted">{empty}</p>}
    </div>
  );
}

/** Import preview for a ratings period: what changes against the current published period. */
export default function DiffTable({ preview }) {
  const { changes, unmatchedDistricts, rowCount } = preview;
  const moved = [...changes.finalChanged].sort(
    (a, b) => Math.abs((b.to ?? 0) - (b.from ?? 0)) - Math.abs((a.to ?? 0) - (a.from ?? 0)),
  );

  return (
    <section className="adm-diff">
      <p>
        {rowCount} districts rated.{' '}
        {changes.comparedTo
          ? <>Compared with the current period, <strong>{changes.comparedTo.label}</strong>.</>
          : 'There is no published period yet, so everything is new.'}
      </p>
      {changes.comparedTo && (
        <>
          <div className="adm-diff-grid">
            <KeyList title="Added districts" keys={changes.added} empty="None" />
            <KeyList title="Removed districts" keys={changes.removed} empty="None" />
          </div>
          <h4>Changed final scores <span className="adm-count">{moved.length}</span></h4>
          {moved.length ? (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr><th>District</th><th>From</th><th>To</th><th>Change</th></tr>
                </thead>
                <tbody>
                  {moved.map((c) => {
                    const delta = c.from != null && c.to != null ? c.to - c.from : null;
                    return (
                      <tr key={c.distKey}>
                        <td>{c.distKey}</td>
                        <td>{pct(c.from)}</td>
                        <td>{pct(c.to)}</td>
                        <td className={delta == null ? '' : delta > 0 ? 'adm-up' : 'adm-down'}>
                          {delta == null ? '—' : `${delta > 0 ? '+' : ''}${(delta * 100).toFixed(2)} pts`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="adm-muted">No final score moved by more than 5 points.</p>
          )}
        </>
      )}
      <KeyList
        title="Districts without a current member"
        keys={unmatchedDistricts}
        empty="Every district matched a current House member."
      />
    </section>
  );
}
