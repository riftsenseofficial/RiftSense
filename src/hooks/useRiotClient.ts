import { useLcu } from '../context/LcuContext';
import type { ClientStatus } from '../types';

/**
 * Riot Client connection state. Kept from Step 1 so existing callers keep working;
 * it now reads the shared LCU context (fed by the Rust `lcu:status` event).
 * Must be used inside <LcuProvider>.
 */
export function useRiotClient(): ClientStatus {
  return useLcu().status;
}
