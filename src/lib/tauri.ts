/** True when running inside the Tauri webview (false in a plain browser, e.g. `npm run dev`). */
export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
