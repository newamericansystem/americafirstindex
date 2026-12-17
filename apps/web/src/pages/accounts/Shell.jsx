import SiteHeader from '../../components/SiteHeader/SiteHeader';
import { useConfig } from '../../lib/config';
import NotFound from '../NotFound/NotFound';
import './accounts.css';

/** Page frame for the account pages; renders Not Found while the `signup` flag is off. */
export default function Shell({ title, children, flag = 'signup' }) {
  const { isEnabled, loading } = useConfig();
  if (loading) return null;
  if (flag && !isEnabled(flag)) return <NotFound />;
  return (
    <div className="acct-page">
      <div className="acct-inner">
        <SiteHeader />
        <main className="acct-main">
          {title && <h1>{title}</h1>}
          {children}
        </main>
      </div>
    </div>
  );
}

/** Zod issues → `{ field: message }` (first issue per top-level field). */
export function fieldErrors(error) {
  const out = {};
  for (const issue of error?.issues ?? []) {
    const key = issue.path[0] ?? '_';
    out[key] ??= issue.message;
  }
  return out;
}
