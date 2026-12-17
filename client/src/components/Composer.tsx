import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAppSelector } from '../app/hooks';
import { useCreatePostMutation } from '../api/postsApi';
import { Avatar } from './Avatar';
import { ErrorText } from './ui';

const MAX_TEXT = 2000;
const MAX_IMAGES = 4;
const MAX_BYTES = 5 * 1024 * 1024;

/** "What's on your mind?" box: text plus up to 4 images, with previews. */
export function Composer() {
  const me = useAppSelector((s) => s.auth.user)!;
  const [text, setText] = useState('');
  const [images, setImages] = useState<File[]>([]);
  const [localError, setLocalError] = useState('');
  const [createPost, { isLoading, error }] = useCreatePostMutation();

  // Object URLs let the browser show a picked file before it's uploaded. Each one holds memory
  // until revoked, so the effect's cleanup revokes them when the selection changes or we unmount.
  const previews = useMemo(() => images.map((f) => URL.createObjectURL(f)), [images]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function onPick(files: FileList | null) {
    setLocalError('');
    const picked = [...(files ?? [])];
    // Checked here for instant feedback; the server checks again (the client can't be trusted).
    if (picked.some((f) => f.size > MAX_BYTES))
      return setLocalError('Each image must be 5 MB or smaller.');
    const next = [...images, ...picked].slice(0, MAX_IMAGES);
    if (images.length + picked.length > MAX_IMAGES)
      setLocalError(`At most ${MAX_IMAGES} images per post.`);
    setImages(next);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await createPost({ text: text.trim(), images }).unwrap();
      setText('');
      setImages([]);
    } catch {
      // error is rendered below from the mutation state
    }
  }

  const empty = text.trim() === '' && images.length === 0;
  return (
    <form onSubmit={onSubmit} className="card space-y-3" aria-label="Create a post">
      <div className="flex gap-3">
        <Avatar user={me} />
        <label htmlFor="composer-text" className="sr-only">
          Post text
        </label>
        <textarea
          id="composer-text"
          className="input min-h-20 resize-y"
          placeholder={`What's on your mind, ${me.name.split(' ')[0]}?`}
          maxLength={MAX_TEXT}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {previews.length > 0 && (
        <ul className="grid grid-cols-4 gap-2">
          {previews.map((url, i) => (
            <li key={url} className="relative">
              <img src={url} alt="" className="aspect-square w-full rounded-lg object-cover" />
              <button
                type="button"
                className="absolute top-1 right-1 rounded-full bg-black/60 px-2 text-xs text-white"
                aria-label={`Remove image ${i + 1}`}
                onClick={() => setImages(images.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <label className="btn-ghost cursor-pointer">
          🖼️ Photo
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            className="sr-only"
            disabled={images.length >= MAX_IMAGES}
            onChange={(e) => {
              onPick(e.target.files);
              e.target.value = ''; // allow picking the same file again
            }}
          />
        </label>
        <span className="muted ml-auto">
          {text.length}/{MAX_TEXT}
        </span>
        <button type="submit" className="btn-primary" disabled={empty || isLoading}>
          {isLoading ? 'Posting…' : 'Post'}
        </button>
      </div>
      <ErrorText error={localError || error} />
    </form>
  );
}
