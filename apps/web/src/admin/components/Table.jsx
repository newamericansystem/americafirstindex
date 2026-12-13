import { Fragment, useMemo, useState } from 'react';

/**
 * columns: [{ key, label, render?(row), sortValue?(row), sortable? (default true), className? }]
 * Sorting is client-side over the rows given. `expand(row)` renders a detail row when a row is clicked
 * (unless `onRowClick` is set).
 */
export default function Table({ columns, rows, rowKey, onRowClick, expand, empty = 'Nothing here yet.', initialSort = null }) {
  const [sort, setSort] = useState(initialSort); // { key, dir: 1 | -1 }
  const [expanded, setExpanded] = useState(null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const value = col?.sortValue ?? ((r) => r[sort.key]);
    return [...rows].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))) * sort.dir;
    });
  }, [rows, columns, sort]);

  function toggleSort(col) {
    if (col.sortable === false) return;
    setSort((s) => (s?.key === col.key ? { key: col.key, dir: -s.dir } : { key: col.key, dir: 1 }));
  }

  function clickRow(row) {
    if (onRowClick) onRowClick(row);
    else if (expand) setExpanded((k) => (k === rowKey(row) ? null : rowKey(row)));
  }

  const clickable = Boolean(onRowClick || expand);

  return (
    <div className="adm-table-wrap">
      <table className="adm-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={c.className}
                aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
              >
                {c.sortable === false ? (
                  c.label
                ) : (
                  <button type="button" className="adm-sort" onClick={() => toggleSort(c)}>
                    {c.label}
                    <span aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
                  </button>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="adm-empty">{empty}</td>
            </tr>
          ) : (
            sorted.map((row) => (
              <Fragment key={rowKey(row)}>
                <tr
                  className={clickable ? 'adm-row-link' : undefined}
                  onClick={clickable ? () => clickRow(row) : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  onKeyDown={clickable ? (e) => e.key === 'Enter' && clickRow(row) : undefined}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={c.className}>{c.render ? c.render(row) : row[c.key] ?? '—'}</td>
                  ))}
                </tr>
                {expand && expanded === rowKey(row) && (
                  <tr className="adm-row-detail">
                    <td colSpan={columns.length}>{expand(row)}</td>
                  </tr>
                )}
              </Fragment>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
