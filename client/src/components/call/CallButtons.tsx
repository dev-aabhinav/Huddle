import type { UserSummary } from '../../api/types';
import { useAppSelector } from '../../app/hooks';
import { useCalls } from '../../calls/context';

/** "Voice call" and "Video call" buttons for a friend. Disabled while another call is on. */
export function CallButtons({ peer }: { peer: UserSummary }) {
  const calls = useCalls();
  const busy = useAppSelector((s) => {
    const call = s.call.current;
    return call !== null && call.phase !== 'ended';
  });
  return (
    <div className="flex gap-1">
      <button
        type="button"
        className="btn-ghost px-2"
        aria-label={`Voice call ${peer.name}`}
        title="Voice call"
        disabled={busy}
        onClick={() => void calls.start(peer, 'audio')}
      >
        📞
      </button>
      <button
        type="button"
        className="btn-ghost px-2"
        aria-label={`Video call ${peer.name}`}
        title="Video call"
        disabled={busy}
        onClick={() => void calls.start(peer, 'video')}
      >
        🎥
      </button>
    </div>
  );
}
