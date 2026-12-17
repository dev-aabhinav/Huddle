import type { AvatarUrls } from '../api/types';

const SIZES = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-24 w-24 text-2xl' } as const;

/**
 * A user's picture, or their initials on a colour picked from their name when there is no
 * picture. Small sizes load the 96 px image, large the 320 px one (server-side resizing, ADR 0013).
 */
export function Avatar({
  user,
  size = 'md',
}: {
  user: { name: string; avatar: AvatarUrls | null };
  size?: keyof typeof SIZES;
}) {
  const classes = `${SIZES[size]} shrink-0 rounded-full object-cover`;
  if (user.avatar) {
    return (
      <img
        src={size === 'lg' ? user.avatar.large : user.avatar.small}
        alt=""
        className={classes}
        loading="lazy"
      />
    );
  }
  const initials = user.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  // Same name → same colour every time: a tiny hash of the name picks one of six hues.
  const hues = [
    'bg-rose-500',
    'bg-amber-500',
    'bg-emerald-500',
    'bg-sky-500',
    'bg-violet-500',
    'bg-fuchsia-500',
  ];
  const hash = [...user.name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return (
    <span
      aria-hidden="true"
      className={`${classes} ${hues[hash % hues.length]} inline-flex items-center justify-center font-semibold text-white`}
    >
      {initials || '?'}
    </span>
  );
}
