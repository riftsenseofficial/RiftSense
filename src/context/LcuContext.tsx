import { createContext, useContext, type ReactNode } from 'react';
import { useLcuData } from '../hooks/useLcuData';
import type { LcuData } from '../types/lcu';

const LcuContext = createContext<LcuData | null>(null);

/** Mount once near the root: one set of event listeners for the whole app. */
export function LcuProvider({ children }: { children: ReactNode }) {
  const data = useLcuData();
  return <LcuContext.Provider value={data}>{children}</LcuContext.Provider>;
}

export function useLcu(): LcuData {
  const ctx = useContext(LcuContext);
  if (!ctx) throw new Error('useLcu() must be used inside <LcuProvider>');
  return ctx;
}
