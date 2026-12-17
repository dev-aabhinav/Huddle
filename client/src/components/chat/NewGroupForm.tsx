import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useCreateGroupMutation } from '../../api/chatsApi';
import { useGetMyFriendsInfiniteQuery } from '../../api/friendsApi';
import { Avatar } from '../Avatar';
import { ErrorText, LoadMore } from '../ui';

/** Name a group and tick friends to add. */
export function NewGroupForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const friends = useGetMyFriendsInfiniteQuery();
  const [createGroup, { isLoading, error }] = useCreateGroupMutation();
  const navigate = useNavigate();
  const list = friends.data?.pages.flatMap((p) => p.items) ?? [];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      const { chat } = await createGroup({ name: name.trim(), memberIds: picked }).unwrap();
      onDone();
      navigate(`/chats/${chat.id}`);
    } catch {
      // shown below
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-2 rounded-lg border border-zinc-200 p-2 dark:border-zinc-700"
      aria-label="New group"
    >
      <label htmlFor="group-name" className="label">
        Group name
      </label>
      <input
        id="group-name"
        className="input"
        required
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <fieldset className="max-h-48 space-y-1 overflow-y-auto">
        <legend className="label">Friends to add</legend>
        {list.length === 0 && <p className="muted">Add some friends first.</p>}
        {list.map((f) => (
          <label key={f.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={picked.includes(f.id)}
              onChange={(e) =>
                setPicked(e.target.checked ? [...picked, f.id] : picked.filter((id) => id !== f.id))
              }
            />
            <Avatar user={f} size="sm" />
            {f.name}
          </label>
        ))}
        <LoadMore
          hasMore={friends.hasNextPage}
          loading={friends.isFetchingNextPage}
          onLoad={() => friends.fetchNextPage()}
        />
      </fieldset>
      <ErrorText error={error} />
      <button
        type="submit"
        className="btn-primary w-full"
        disabled={isLoading || !name.trim() || picked.length === 0}
      >
        Create group
      </button>
    </form>
  );
}
