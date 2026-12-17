import type { ProfileResponse } from '../api/types';
import {
  useAcceptFriendRequestMutation,
  useCancelFriendRequestMutation,
  useRejectFriendRequestMutation,
  useSendFriendRequestMutation,
  useUnfriendMutation,
} from '../api/friendsApi';
import { ErrorText } from './ui';

/** The right button(s) for the relationship the server reported (GET /api/users/:username). */
export function FriendButton({ profile }: { profile: ProfileResponse }) {
  const { user, relationship, requestId } = profile;
  const [send, sendState] = useSendFriendRequestMutation();
  const [accept, acceptState] = useAcceptFriendRequestMutation();
  const [reject, rejectState] = useRejectFriendRequestMutation();
  const [cancel, cancelState] = useCancelFriendRequestMutation();
  const [unfriend, unfriendState] = useUnfriendMutation();
  const busy = [sendState, acceptState, rejectState, cancelState, unfriendState].some(
    (s) => s.isLoading,
  );
  const error = [sendState, acceptState, rejectState, cancelState, unfriendState].find(
    (s) => s.error,
  )?.error;

  let buttons: React.ReactNode = null;
  switch (relationship) {
    case 'self':
      return null;
    case 'none':
      buttons = (
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => send(user.username)}
        >
          Add friend
        </button>
      );
      break;
    case 'request_sent':
      buttons = (
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => cancel(requestId!)}
        >
          Cancel request
        </button>
      );
      break;
    case 'request_received':
      buttons = (
        <>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => accept(requestId!)}
          >
            Accept
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => reject(requestId!)}
          >
            Decline
          </button>
        </>
      );
      break;
    case 'friends':
      buttons = (
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Remove ${user.name} from your friends?`)) unfriend(user.id);
          }}
        >
          Friends ✓ · Unfriend
        </button>
      );
      break;
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex gap-2">{buttons}</div>
      <ErrorText error={error} />
    </div>
  );
}
