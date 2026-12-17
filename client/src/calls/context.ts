import { createContext, useContext, useSyncExternalStore } from 'react';
import type { CallManager, CallMedia } from './callManager';

// Separate from any component file so Vite's fast refresh keeps working (see realtime/context.ts).
export const CallContext = createContext<CallManager | null>(null);

export function useCalls(): CallManager {
  const calls = useContext(CallContext);
  if (!calls) throw new Error('useCalls must be used inside <CallContext>');
  return calls;
}

/**
 * The call's MediaStreams. They can't live in Redux (not serialisable), so components subscribe
 * to the call manager directly; useSyncExternalStore re-renders them when a stream changes.
 */
export function useCallMedia(): CallMedia {
  const calls = useCalls();
  return useSyncExternalStore(calls.subscribe, calls.getMedia);
}
