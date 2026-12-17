import { Link } from 'react-router';
import { useGetCallsInfiniteQuery } from '../api/callsApi';
import type { CallRecord } from '../api/types';
import { Avatar } from '../components/Avatar';
import { CallButtons } from '../components/call/CallButtons';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../components/ui';
import { formatDuration } from '../lib/duration';
import { timeAgo } from '../lib/time';

function describe(call: CallRecord): { text: string; missed: boolean } {
  const kind = call.kind === 'video' ? 'Video' : 'Voice';
  const out = call.direction === 'outgoing';
  switch (call.status) {
    case 'ended': {
      const seconds =
        call.answeredAt && call.endedAt
          ? (Date.parse(call.endedAt) - Date.parse(call.answeredAt)) / 1000
          : 0;
      return {
        text: `${out ? '↗' : '↙'} ${kind} call · ${formatDuration(seconds)}`,
        missed: false,
      };
    }
    case 'missed':
    case 'busy':
      return out
        ? { text: `↗ ${kind} call · no answer`, missed: false }
        : { text: `↙ Missed ${kind.toLowerCase()} call`, missed: true };
    case 'declined':
      return { text: `${out ? '↗' : '↙'} ${kind} call · declined`, missed: false };
    default:
      return { text: `${kind} call in progress`, missed: false };
  }
}

/** /calls: call history, newest first, with call-back buttons. */
export function CallsPage() {
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetCallsInfiniteQuery();
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section className="card mx-auto max-w-xl" aria-label="Calls">
      <h1 className="mb-2 text-lg font-semibold">Calls</h1>
      {isLoading && <Spinner />}
      <ErrorText error={error} />
      {!isLoading && items.length === 0 && (
        <EmptyState>No calls yet. Open a chat with a friend and press 📞 or 🎥.</EmptyState>
      )}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {items.map((call) => {
          const { text, missed } = describe(call);
          const name = call.peer?.name ?? 'Deleted user';
          return (
            <li key={call.id} className="flex items-center gap-3 py-2">
              <Avatar user={call.peer ?? { name, avatar: null }} size="sm" />
              <div className="min-w-0 flex-1">
                {call.peer ? (
                  <Link to={`/u/${call.peer.username}`} className="font-medium hover:underline">
                    {name}
                  </Link>
                ) : (
                  <span className="font-medium">{name}</span>
                )}
                <p className={`text-sm ${missed ? 'text-red-600 dark:text-red-400' : 'muted'}`}>
                  {text} · <time dateTime={call.createdAt}>{timeAgo(call.createdAt)}</time>
                </p>
              </div>
              {call.peer && <CallButtons peer={call.peer} />}
            </li>
          );
        })}
      </ul>
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </section>
  );
}
