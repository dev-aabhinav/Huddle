import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';
import { errorMessage } from '../lib/errors';

/** An error line that screen readers announce as soon as it appears (role="alert"). */
export function ErrorText({
  error,
}: {
  error: FetchBaseQueryError | SerializedError | string | undefined;
}) {
  if (!error) return null;
  const text = typeof error === 'string' ? error : errorMessage(error);
  return (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {text}
    </p>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex justify-center p-6">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-300 border-t-indigo-600" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** "Load more" button for cursor-paginated lists. */
export function LoadMore({
  hasMore,
  loading,
  onLoad,
}: {
  hasMore: boolean;
  loading: boolean;
  onLoad: () => void;
}) {
  if (!hasMore) return null;
  return (
    <div className="flex justify-center py-2">
      <button type="button" className="btn-secondary" onClick={onLoad} disabled={loading}>
        {loading ? 'Loading…' : 'Load more'}
      </button>
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="muted py-6 text-center">{children}</p>;
}
