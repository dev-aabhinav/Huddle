import { createContext, useContext } from 'react';
import type { Realtime } from './realtime';

// Kept apart from RealtimeProvider.tsx: Vite's fast refresh needs component files to export
// only components, and this file exports a context and a hook.
export const RealtimeContext = createContext<Realtime | null>(null);

export function useRealtime(): Realtime {
  const realtime = useContext(RealtimeContext);
  if (!realtime) throw new Error('useRealtime must be used inside <RealtimeProvider>');
  return realtime;
}
