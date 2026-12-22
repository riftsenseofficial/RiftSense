import { goTo } from './actions';
import { hostOf } from './controller';

/** The voice settings, where the player can allow the microphone. */
export const openConsent = (): void => { void goTo('voice_settings', { ...hostOf(), coach: null }); };
