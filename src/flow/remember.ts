/**
 * "Remember me" of the login screen. Supabase always keeps the session in localStorage; when the
 * player unticks the box, the next start of the client (a new window = empty sessionStorage) signs
 * out first, so the login screen shows again.
 */
const REMEMBER_KEY = 'riftsense:remember-me';
const ALIVE_KEY = 'riftsense:session-alive';

export function rememberMe(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setRememberMe(on: boolean) {
  try {
    localStorage.setItem(REMEMBER_KEY, on ? '1' : '0');
    sessionStorage.setItem(ALIVE_KEY, '1');
  } catch {
    /* ignore */
  }
}

/** true = this is a fresh start and the player asked not to be remembered: sign out now. */
export function shouldForgetSession(): boolean {
  try {
    const fresh = sessionStorage.getItem(ALIVE_KEY) !== '1';
    sessionStorage.setItem(ALIVE_KEY, '1');
    return fresh && localStorage.getItem(REMEMBER_KEY) === '0';
  } catch {
    return false;
  }
}
