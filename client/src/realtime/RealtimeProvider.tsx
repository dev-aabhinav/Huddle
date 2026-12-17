import { useEffect } from 'react';
import { useAppSelector } from '../app/hooks';
import { RealtimeContext } from './context';
import type { Realtime } from './realtime';

/**
 * Opens the socket while someone is logged in and closes it on logout. The realtime object is
 * created outside React (main.tsx) and passed in, so tests can hand in one with a fake socket.
 */
export function RealtimeProvider({
  realtime,
  children,
}: {
  realtime: Realtime;
  children: React.ReactNode;
}) {
  const status = useAppSelector((s) => s.auth.status);
  useEffect(() => {
    if (status === 'authenticated') realtime.start();
    if (status === 'anonymous') realtime.stop();
  }, [status, realtime]);
  return <RealtimeContext value={realtime}>{children}</RealtimeContext>;
}
