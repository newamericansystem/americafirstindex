import { Link } from 'react-router-dom';
import { useConfig } from '../../lib/config';
import { useSession } from '../../lib/session';
import logoSrc from '../../assets/logo.jpg';
import './SiteHeader.css';

/** The site header. Account links appear only while the `signup` flag is on. */
export default function SiteHeader() {
  const { isEnabled, loading: configLoading } = useConfig();
  const signup = !configLoading && isEnabled('signup');
  const { user, loading } = useSession({ enabled: signup });

  return (
    <header className="hdr">
      <a href="/" className="hdr-left">
        <img src={logoSrc} alt="America First Index" />
        <span>America First Index</span>
      </a>
      <nav className="hdr-right" aria-label="Site">
        {/* Hidden stand-ins hold the account links' space while the config and session load, so the header doesn't reflow. */}
        {(configLoading || (signup && loading)) && (
          <span className="hdr-pending" aria-hidden="true">
            <span>Sign in</span>
            <span>Join</span>
          </span>
        )}
        {signup && !loading && (user ? (
          <>
            <Link to="/account#location">{user.firstName || 'My District'}</Link>
            <Link to="/account">Account</Link>
          </>
        ) : (
          <>
            <Link to="/sign-in">Sign in</Link>
            <Link to="/join" className="hdr-join">Join</Link>
          </>
        ))}
        <a href="/" className="hdr-back">&larr; Home</a>
      </nav>
    </header>
  );
}
