import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useAppSelector } from '../app/hooks';
import { Spinner } from './ui';

/** After this long without an answer, the API is probably starting up (see SessionCheck). */
export const WAKING_UP_AFTER_MS = 3_000;

/**
 * The spinner shown while the refresh cookie is checked. Production runs on a free host that
 * puts the API to sleep after 15 minutes without visitors, and waking it takes about a minute
 * (ADR 0019). A bare spinner for a minute looks broken, so after a few seconds this says why.
 */
export function SessionCheck() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), WAKING_UP_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div>
      <Spinner label="Checking your session" />
      {slow && (
        <p className="px-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
          Waking up the server… Huddle runs on a free host that sleeps after 15 minutes without
          visitors. This can take up to a minute.
        </p>
      )}
    </div>
  );
}

/**
 * Protected pages. While the app is still checking the refresh cookie, show a spinner (deciding
 * too early would bounce a logged-in user to /login on every page reload). Anonymous users go to
 * /login, remembering where they wanted to go.
 */
export function RequireAuth() {
  const status = useAppSelector((s) => s.auth.status);
  const location = useLocation();
  if (status === 'checking') return <SessionCheck />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}

/** Login/sign-up pages: a logged-in user has no business there, send them to the feed. */
export function GuestOnly() {
  const status = useAppSelector((s) => s.auth.status);
  if (status === 'checking') return <SessionCheck />;
  if (status === 'authenticated') return <Navigate to="/" replace />;
  return <Outlet />;
}
