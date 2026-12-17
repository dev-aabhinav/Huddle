import { useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAppSelector } from '../app/hooks';
import { useLogoutMutation } from '../api/authApi';
import { useGetIncomingRequestsQuery } from '../api/friendsApi';
import { Avatar } from './Avatar';
import { ThemeToggle } from './ThemeToggle';

function navClass({ isActive }: { isActive: boolean }) {
  return `btn-ghost px-2 sm:px-3 ${isActive ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-white' : ''}`;
}

/** The frame around every logged-in page: top bar with search and navigation. */
export function Layout() {
  const user = useAppSelector((s) => s.auth.user)!;
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [logout] = useLogoutMutation();
  // Polling every 60 s keeps the badge roughly current until real-time notifications (M5).
  const { data: incoming } = useGetIncomingRequestsQuery(undefined, { pollingInterval: 60_000 });
  const pending = incoming?.items.length ?? 0;

  function onSearch(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  }

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90">
        {/* flex-wrap: on phones the search box drops to its own full-width second row. */}
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 py-2">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            <span className="hidden sm:inline">Huddle</span>
          </Link>
          <form
            onSubmit={onSearch}
            role="search"
            className="order-last w-full sm:order-none sm:ml-2 sm:w-auto sm:flex-1"
          >
            <label htmlFor="global-search" className="sr-only">
              Search people
            </label>
            <input
              id="global-search"
              className="input sm:max-w-xs"
              placeholder="Search people"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </form>
          <nav aria-label="Main" className="ml-auto flex items-center gap-1">
            <NavLink to="/" end className={navClass}>
              Feed
            </NavLink>
            <NavLink to="/friends" className={navClass}>
              Friends
              {pending > 0 && (
                <span
                  className="rounded-full bg-red-600 px-1.5 text-xs text-white"
                  aria-label={`${pending} pending requests`}
                >
                  {pending}
                </span>
              )}
            </NavLink>
            <ThemeToggle />
            <NavLink to={`/u/${user.username}`} className="rounded-full" aria-label="My profile">
              <Avatar user={user} size="sm" />
            </NavLink>
            <NavLink to="/settings" className={navClass} aria-label="Settings" title="Settings">
              <span aria-hidden="true">⚙️</span>
            </NavLink>
            <button type="button" className="btn-ghost px-2 sm:px-3" onClick={() => logout()}>
              Log out
            </button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}

/** Centered card for the login/sign-up pages. */
export function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-4 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <Link to="/login" className="mb-6 flex items-center gap-2 text-2xl font-bold">
        <img src="/favicon.svg" alt="" className="h-9 w-9" />
        Huddle
      </Link>
      <div className="card w-full max-w-sm">
        <Outlet />
      </div>
    </div>
  );
}
