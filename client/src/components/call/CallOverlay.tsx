import { useEffect, useRef, useState } from 'react';
import { useAppSelector } from '../../app/hooks';
import { useCallMedia, useCalls } from '../../calls/context';
import type { ActiveCall } from '../../features/call/callSlice';
import { formatDuration } from '../../lib/duration';
import { Avatar } from '../Avatar';

/** A <video> showing a MediaStream. `srcObject` can't be set as a JSX attribute, so an effect does it. */
function StreamVideo({
  stream,
  muted = false,
  className,
  label,
}: {
  stream: MediaStream | null;
  muted?: boolean;
  className: string;
  label: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  // playsInline: iPhones would otherwise open the video full screen.
  return (
    <video ref={ref} autoPlay playsInline muted={muted} className={className} aria-label={label} />
  );
}

/** Seconds since the call connected, ticking once a second. */
function useElapsed(connectedAt: string | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!connectedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [connectedAt]);
  return connectedAt ? (now - Date.parse(connectedAt)) / 1000 : 0;
}

function statusText(call: ActiveCall, elapsed: number): string {
  const kind = call.kind === 'video' ? 'video call' : 'voice call';
  switch (call.phase) {
    case 'ringing':
      return call.direction === 'outgoing' ? 'Calling…' : `Incoming ${kind}`;
    case 'connecting':
      return 'Connecting…';
    case 'connected':
      return `Connected · ${formatDuration(elapsed)}`;
    case 'ended':
      return call.endedMessage ?? 'Call ended';
  }
}

/**
 * Everything about the current call, on top of whatever page is open: the incoming-call card,
 * "Calling…", the in-call screen with both videos and controls, and the "Call ended" message.
 */
export function CallOverlay() {
  const call = useAppSelector((s) => s.call.current);
  const calls = useCalls();
  const { local, remote } = useCallMedia();
  const elapsed = useElapsed(call?.connectedAt);

  // The tab title flashes while a call rings, so a call is noticed in a background tab.
  useEffect(() => {
    if (call?.phase !== 'ringing' || call.direction !== 'incoming') return;
    const original = document.title;
    document.title = `📞 ${call.peer?.name ?? 'Someone'} is calling`;
    return () => {
      document.title = original;
    };
  }, [call?.phase, call?.direction, call?.peer?.name]);

  if (!call) return null;
  const name = call.peer?.name ?? 'Deleted user';
  const peerForAvatar = call.peer ?? { name, avatar: null };
  const status = statusText(call, elapsed);

  // Incoming and still ringing: a small card, not the full screen.
  if (call.phase === 'ringing' && call.direction === 'incoming') {
    return (
      <div
        role="alertdialog"
        aria-label={`Incoming call from ${name}`}
        className="card fixed inset-x-4 top-4 z-50 mx-auto flex max-w-sm items-center gap-3 shadow-lg"
      >
        <Avatar user={peerForAvatar} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{name}</p>
          <p className="muted text-sm">{status}</p>
        </div>
        <button type="button" className="btn-ghost text-red-600" onClick={() => calls.decline()}>
          Decline
        </button>
        <button type="button" className="btn-primary" onClick={() => void calls.accept()}>
          Accept
        </button>
      </div>
    );
  }

  const showVideo = call.kind === 'video';
  const live = call.phase !== 'ended';
  return (
    <div
      role="dialog"
      aria-label={`Call with ${name}`}
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950 text-white"
    >
      <div className="relative min-h-0 flex-1">
        {showVideo && remote && call.phase === 'connected' ? (
          <StreamVideo
            stream={remote}
            className="h-full w-full object-contain"
            label={`${name}'s video`}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <Avatar user={peerForAvatar} size="lg" />
            {/* An audio-only call still needs an element to play the other person's voice. */}
            {!showVideo && (
              <StreamVideo stream={remote} className="hidden" label={`${name}'s audio`} />
            )}
          </div>
        )}
        <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/60 p-4 text-center">
          <p className="text-lg font-semibold">{name}</p>
          <p className="text-sm text-zinc-300" role="status">
            {status}
          </p>
        </div>
        {showVideo && local && live && (
          // My own picture is muted (no echo) and mirrored, like a mirror.
          <StreamVideo
            stream={local}
            muted
            className={`absolute right-4 bottom-4 w-28 -scale-x-100 rounded-lg border border-white/30 sm:w-44 ${call.cameraOff ? 'opacity-30' : ''}`}
            label="Your video"
          />
        )}
      </div>
      <div className="flex items-center justify-center gap-3 p-4">
        {live ? (
          <>
            {call.phase !== 'ringing' && (
              <>
                <button
                  type="button"
                  className="rounded-full bg-zinc-800 px-4 py-3"
                  aria-pressed={call.muted}
                  onClick={() => calls.toggleMute()}
                >
                  {call.muted ? '🔇 Unmute' : '🎙️ Mute'}
                </button>
                {showVideo && (
                  <button
                    type="button"
                    className="rounded-full bg-zinc-800 px-4 py-3"
                    aria-pressed={call.cameraOff}
                    onClick={() => calls.toggleCamera()}
                  >
                    {call.cameraOff ? '📷 Camera on' : '📷 Camera off'}
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              className="rounded-full bg-red-600 px-5 py-3 font-semibold"
              onClick={() => calls.hangup()}
            >
              {call.phase === 'ringing' ? 'Cancel' : 'Hang up'}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="rounded-full bg-zinc-800 px-5 py-3"
            onClick={() => calls.dismiss()}
          >
            Close
          </button>
        )}
      </div>
    </div>
  );
}
