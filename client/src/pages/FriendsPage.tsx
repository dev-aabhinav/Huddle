import {
  useAcceptFriendRequestMutation,
  useCancelFriendRequestMutation,
  useGetIncomingRequestsQuery,
  useGetMyFriendsInfiniteQuery,
  useGetOutgoingRequestsQuery,
  useGetSuggestionsQuery,
  useRejectFriendRequestMutation,
  useSendFriendRequestMutation,
} from '../api/friendsApi';
import { UserRow } from '../components/UserRow';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../components/ui';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function FriendsPage() {
  const incoming = useGetIncomingRequestsQuery();
  const outgoing = useGetOutgoingRequestsQuery();
  const suggestions = useGetSuggestionsQuery();
  const friends = useGetMyFriendsInfiniteQuery();
  const [accept, acceptState] = useAcceptFriendRequestMutation();
  const [reject] = useRejectFriendRequestMutation();
  const [cancel] = useCancelFriendRequestMutation();
  const [send, sendState] = useSendFriendRequestMutation();

  const friendList = friends.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-4">
        <Section title="Friend requests">
          {incoming.isLoading && <Spinner />}
          {incoming.data?.items.length === 0 && <EmptyState>No pending requests.</EmptyState>}
          <ul>
            {incoming.data?.items.map((r) => (
              <UserRow
                key={r.id}
                user={r.user}
                actions={
                  <>
                    <button type="button" className="btn-primary" onClick={() => accept(r.id)}>
                      Accept
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => reject(r.id)}>
                      Decline
                    </button>
                  </>
                }
              />
            ))}
          </ul>
          <ErrorText error={acceptState.error} />
        </Section>

        <Section title="People you may know">
          {suggestions.isLoading && <Spinner />}
          {suggestions.data?.items.length === 0 && (
            <EmptyState>No suggestions right now.</EmptyState>
          )}
          <ul>
            {suggestions.data?.items.map((s) => (
              <UserRow
                key={s.user.id}
                user={s.user}
                extra={s.mutualCount > 0 ? `${s.mutualCount} mutual` : undefined}
                actions={
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => send(s.user.username)}
                  >
                    Add
                  </button>
                }
              />
            ))}
          </ul>
          <ErrorText error={sendState.error} />
        </Section>

        {outgoing.data && outgoing.data.items.length > 0 && (
          <Section title="Sent requests">
            <ul>
              {outgoing.data.items.map((r) => (
                <UserRow
                  key={r.id}
                  user={r.user}
                  actions={
                    <button type="button" className="btn-secondary" onClick={() => cancel(r.id)}>
                      Cancel
                    </button>
                  }
                />
              ))}
            </ul>
          </Section>
        )}
      </div>

      <Section title="Your friends">
        {friends.isLoading && <Spinner />}
        <ErrorText error={friends.error} />
        {!friends.isLoading && friendList.length === 0 && (
          <EmptyState>No friends yet. Try the suggestions.</EmptyState>
        )}
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {friendList.map((f) => (
            <UserRow key={f.id} user={f} />
          ))}
        </ul>
        <LoadMore
          hasMore={friends.hasNextPage}
          loading={friends.isFetchingNextPage}
          onLoad={() => friends.fetchNextPage()}
        />
      </Section>
    </div>
  );
}
