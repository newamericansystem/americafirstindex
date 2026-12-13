export default function StatusBadge({ status }) {
  return <span className={`adm-badge adm-badge-${status}`}>{status}</span>;
}
