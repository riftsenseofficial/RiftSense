import type { Build } from '../types/build';

const KEY = 'companion:currentBuild';

/** The Live Draft screen saves the build you locked in; the overlay window reads it (same origin). */
export function saveCurrentBuild(build: Build | null): void {
  try {
    if (build) localStorage.setItem(KEY, JSON.stringify(build));
  } catch {
    /* storage unavailable */
  }
}

export function loadCurrentBuild(): Build | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Build) : null;
  } catch {
    return null;
  }
}
