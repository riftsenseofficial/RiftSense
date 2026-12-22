/** The saved record of the personal coach changed: other open views of it read it again. */
const listeners = new Set<() => void>();
export const announce = (): void => listeners.forEach((l) => l());
export function onCoachChange(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
