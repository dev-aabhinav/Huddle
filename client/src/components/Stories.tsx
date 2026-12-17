import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useAppSelector } from '../app/hooks';
import type { StoryGroup } from '../api/types';
import {
  useCreateStoryMutation,
  useDeleteStoryMutation,
  useGetStoryTrayQuery,
  useGetStoryViewersQuery,
  useMarkStorySeenMutation,
} from '../api/storiesApi';
import { timeAgo } from '../lib/time';
import { Avatar } from './Avatar';
import { ErrorText } from './ui';

const STORY_DURATION_MS = 5000;

/** The row of story circles at the top of the feed, plus "Add story". */
export function StoryTray() {
  const me = useAppSelector((s) => s.auth.user)!;
  const { data } = useGetStoryTrayQuery();
  const [createStory, createState] = useCreateStoryMutation();
  const [open, setOpen] = useState<number | null>(null);
  const groups = data?.items ?? [];

  return (
    <section className="card" aria-label="Stories">
      <ul className="flex gap-4 overflow-x-auto pb-1">
        <li>
          <label className="flex w-16 cursor-pointer flex-col items-center gap-1 text-xs">
            <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-zinc-400 text-2xl">
              +
            </span>
            {createState.isLoading ? 'Uploading…' : 'Add story'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label="Add story"
              disabled={createState.isLoading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) createStory({ image: file, caption: '' });
                e.target.value = '';
              }}
            />
          </label>
        </li>
        {groups.map((group, i) => (
          <li key={group.user.id}>
            <button
              type="button"
              className="flex w-16 flex-col items-center gap-1 text-xs"
              onClick={() => setOpen(i)}
              aria-label={`Open stories by ${group.user.name}${group.allSeen ? '' : ', unseen'}`}
            >
              {/* Coloured ring = something unseen; grey ring = all seen. */}
              <span
                className={`rounded-full p-0.5 ${group.allSeen ? 'bg-zinc-300 dark:bg-zinc-700' : 'bg-gradient-to-tr from-amber-400 to-fuchsia-600'}`}
              >
                <span className="block rounded-full bg-white p-0.5 dark:bg-zinc-900">
                  <Avatar user={group.user} />
                </span>
              </span>
              <span className="w-full truncate">
                {group.user.id === me.id ? 'You' : group.user.name.split(' ')[0]}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <ErrorText error={createState.error} />
      {open !== null && groups[open] && (
        <StoryViewer groups={groups} startGroup={open} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

/**
 * Full-screen viewer. Plays one group's stories in order, 5 s each, then moves to the next group.
 * Tap the right half for next, the left half for previous; Escape closes.
 */
function StoryViewer({
  groups,
  startGroup,
  onClose,
}: {
  groups: StoryGroup[];
  startGroup: number;
  onClose: () => void;
}) {
  const me = useAppSelector((s) => s.auth.user)!;
  const [groupIndex, setGroupIndex] = useState(startGroup);
  // Start at the first unseen story of the group, like other story apps.
  const [storyIndex, setStoryIndex] = useState(() =>
    Math.max(
      0,
      groups[startGroup]!.stories.findIndex((s) => !s.seen),
    ),
  );
  const [markSeen] = useMarkStorySeenMutation();
  const [deleteStory] = useDeleteStoryMutation();
  const closeRef = useRef<HTMLButtonElement>(null);

  const group = groups[groupIndex];
  const story = group?.stories[storyIndex];
  const mine = group?.user.id === me.id;
  const { data: viewers } = useGetStoryViewersQuery(story?.id ?? '', { skip: !mine || !story });

  function next() {
    if (!group) return onClose();
    if (storyIndex + 1 < group.stories.length) setStoryIndex(storyIndex + 1);
    else if (groupIndex + 1 < groups.length) {
      setGroupIndex(groupIndex + 1);
      setStoryIndex(0);
    } else onClose();
  }
  function previous() {
    if (storyIndex > 0) setStoryIndex(storyIndex - 1);
    else if (groupIndex > 0) {
      setGroupIndex(groupIndex - 1);
      setStoryIndex(0);
    }
  }

  // Mark as seen when shown (the server ignores views of your own story).
  useEffect(() => {
    if (story && !story.seen && !mine) markSeen(story.id);
  }, [story, mine, markSeen]);

  // useEffectEvent: a function an effect can call that always sees the latest state, without
  // the effect re-running whenever that state changes.
  const onTimer = useEffectEvent(() => next());
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    if (e.key === 'ArrowRight') next();
    if (e.key === 'ArrowLeft') previous();
  });

  // Auto-advance: restart the 5 s timer whenever the story changes. The cleanup cancels the old
  // timer, otherwise it could fire later and skip a story.
  useEffect(() => {
    const timer = setTimeout(onTimer, STORY_DURATION_MS);
    return () => clearTimeout(timer);
  }, [groupIndex, storyIndex]);

  // Keyboard: Escape closes, arrows navigate. Focus the close button so keyboard users start inside.
  useEffect(() => {
    closeRef.current?.focus();
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (!group || !story) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Stories by ${group.user.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
    >
      <div className="relative h-full max-h-[90vh] w-full max-w-sm">
        <div className="absolute top-2 right-2 left-2 z-10 flex gap-1">
          {group.stories.map((s, i) => (
            <span
              key={s.id}
              className={`h-1 flex-1 rounded ${i <= storyIndex ? 'bg-white' : 'bg-white/30'}`}
            />
          ))}
        </div>
        <div className="absolute top-5 right-2 left-2 z-10 flex items-center gap-2 text-white">
          <Avatar user={group.user} size="sm" />
          <span className="text-sm font-medium">{group.user.name}</span>
          <span className="text-xs opacity-70">{timeAgo(story.createdAt)}</span>
          <button
            ref={closeRef}
            type="button"
            className="ml-auto px-2 text-xl"
            onClick={onClose}
            aria-label="Close stories"
          >
            ✕
          </button>
        </div>
        {story.image ? (
          <img
            src={story.image}
            alt={story.caption || `Story by ${group.user.name}`}
            className="h-full w-full rounded-lg object-contain"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-white">
            Image unavailable
          </div>
        )}
        {/* Invisible tap zones for previous / next. */}
        <button
          type="button"
          className="absolute inset-y-0 left-0 w-1/3"
          onClick={previous}
          aria-label="Previous story"
        />
        <button
          type="button"
          className="absolute inset-y-0 right-0 w-2/3"
          onClick={next}
          aria-label="Next story"
        />
        {story.caption && (
          <p className="absolute right-0 bottom-14 left-0 px-4 text-center text-white">
            {story.caption}
          </p>
        )}
        {mine && (
          <div className="absolute right-2 bottom-2 left-2 z-10 flex items-center justify-between text-sm text-white">
            <span title={viewers?.items.map((v) => v.name).join(', ')}>
              👁 Seen by {story.viewCount ?? 0}
            </span>
            <button
              type="button"
              className="rounded bg-white/20 px-2 py-1"
              onClick={() => {
                deleteStory(story.id);
                onClose();
              }}
            >
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
