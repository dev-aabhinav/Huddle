import { Link } from 'react-router';
import type { UserSummary } from '../api/types';
import { Avatar } from './Avatar';

/** A user in a list: avatar, name, @username, and optional extra text and actions on the right. */
export function UserRow({
  user,
  extra,
  actions,
}: {
  user: UserSummary;
  extra?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-2">
      <Link to={`/u/${user.username}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar user={user} />
        <span className="min-w-0">
          <span className="block truncate font-medium">{user.name}</span>
          <span className="muted block truncate">
            @{user.username}
            {extra ? <> · {extra}</> : null}
          </span>
        </span>
      </Link>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </li>
  );
}
