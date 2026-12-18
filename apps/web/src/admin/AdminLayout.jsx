import { NavLink, Outlet } from 'react-router-dom';
import { signOut } from './auth';
import { hasRole, useAdmin } from './hooks';

const NAV = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/endorsements', label: 'Endorsements', roles: ['Editor'] },
  { to: '/admin/ratings', label: 'Ratings', roles: ['Editor'] },
  { to: '/admin/local-officials', label: 'Local officials', roles: ['Editor'] },
  { to: '/admin/tracked-bills', label: 'Tracked bills', roles: ['Editor'] },
  { to: '/admin/lobbying', label: 'Lobbying matches', roles: ['Editor'] },
  { to: '/admin/elections', label: 'Elections', roles: ['Editor'] },
  { to: '/admin/email', label: 'Email log', roles: ['Mailer'] },
  { to: '/admin/subscribers', label: 'Subscribers', roles: ['Admin'] },
  { to: '/admin/event-qr', label: 'Event QR code' },
  { to: '/admin/audit', label: 'Audit log', roles: ['Admin'] },
];

export default function AdminLayout() {
  const admin = useAdmin();

  return (
    <div className="adm-shell">
      <aside className="adm-sidebar">
        <a className="adm-brand" href="/">America First Index</a>
        <p className="adm-eyebrow">Admin</p>
        <nav>
          {NAV.filter((item) => !item.roles || hasRole(admin, ...item.roles)).map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'active' : undefined)}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="adm-user">
          <p title={admin.email ?? undefined}>{admin.name ?? admin.email}</p>
          <p className="adm-muted">{admin.roles.join(', ')}</p>
          <button type="button" className="adm-link" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="adm-main">
        <Outlet />
      </main>
    </div>
  );
}
