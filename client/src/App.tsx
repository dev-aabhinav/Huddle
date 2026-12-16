import { useEffect, useState } from 'react';

type ApiStatus = 'checking' | 'up' | 'down';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

/**
 * Placeholder home page for M0. Its only job is to prove the whole chain works:
 * browser -> Vite dev server (or Vercel) -> /api proxy -> Express -> response.
 * The real app (routing, Redux store, pages) arrives in M4.
 */
export function App() {
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');

  useEffect(() => {
    // AbortController lets us cancel the request if the component unmounts before it
    // finishes, so we never call setState on an unmounted component.
    const controller = new AbortController();
    fetch(`${API_BASE}/health`, { signal: controller.signal })
      .then((res) => setApiStatus(res.ok ? 'up' : 'down'))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setApiStatus('down');
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <h1 className="text-4xl font-bold tracking-tight">Huddle</h1>
      <p className="text-center text-slate-600 dark:text-slate-400">
        Chat, share and video call with your friends.
      </p>
      <p role="status" className="text-sm">
        API: <span data-status={apiStatus}>{apiStatus}</span>
      </p>
    </main>
  );
}
