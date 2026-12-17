import { Navigate, Outlet, useLocation } from 'react-router';
import { useAppSelector } from '../app/hooks';
import { Spinner } from './ui';

/**
 * Protected pages. While the app is still checking the refresh cookie, show a spinner (deciding
 * too early would bounce a logged-in user to /login on every page reload). Anonymous users go to
 * /login, remembering where they wanted to go.
 */
export function RequireAuth() {
  const status = useAppSelector((s) => s.auth.status);
  const location = useLocation();
  if (status === 'checking') return <Spinner label="Checking your session" />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}

/** Login/sign-up pages: a logged-in user has no business there, send them to the feed. */
export function GuestOnly() {
  const status = useAppSelector((s) => s.auth.status);
  if (status === 'checking') return <Spinner label="Checking your session" />;
  if (status === 'authenticated') return <Navigate to="/" replace />;
  return <Outlet />;
}
