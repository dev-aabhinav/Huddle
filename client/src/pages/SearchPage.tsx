import { useSearchParams } from 'react-router';
import { useSearchUsersInfiniteQuery } from '../api/usersApi';
import { UserRow } from '../components/UserRow';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../components/ui';

export function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  // skip: don't call the API until there is something to search for.
  const { data, isFetching, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useSearchUsersInfiniteQuery(q, { skip: q.length === 0 });
  const results = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section className="card mx-auto max-w-xl">
      <h1 className="mb-2 text-lg font-semibold">
        {q ? `People matching “${q}”` : 'Search people'}
      </h1>
      {!q && <EmptyState>Type a name or username in the search box.</EmptyState>}
      {isLoading && <Spinner />}
      <ErrorText error={error} />
      {q && !isFetching && !error && results.length === 0 && <EmptyState>No one found.</EmptyState>}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {results.map((u) => (
          <UserRow key={u.id} user={u} />
        ))}
      </ul>
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </section>
  );
}
