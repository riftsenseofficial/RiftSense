import { invoke } from '@tauri-apps/api/core';
import type { KnowledgeSource } from '../intelligence/voice';

/** Loads game data only when a question needs it. The imports keep it out of the start of the app. */
export const source: KnowledgeSource = {
  patch: async () => { const t = await import('../intelligence/theory'); return t.loadPatch(); },
  abilities: async (champion) => {
    const { getChampionDetail, getDDragonState } = await import('../services/ddragon'), d = await getChampionDetail(champion), v = getDDragonState().data?.version;
    const { shortPatch } = await import('../intelligence/theory');
    return d && v ? { patch: shortPatch(v) ?? v, list: d.abilities.map((a) => ({ slot: a.slot, name: a.name, cooldown: a.cooldown ?? [] })) } : null;
  },
  saved: async () => { const [t, s] = await Promise.all([import('../intelligence/theory'), import('../intelligence/app/storage')]); return new t.SimulationStore(s.appStorage).list(); },
  tft: async () => {
    const t = await import('../intelligence/tft'), rules = t.rulesOf(t.CURRENT_SET);
    if (!rules) return null;
    const set = await t.loadSet(t.CURRENT_SET);
    return { set, rules, comps: t.library(set, rules) };
  },
  recording: async () => {
    const { api, vision } = await import('../components/vision/bridge'), newest = (await vision.read()).recordings[0]; // the newest stands first
    if (!newest) return 'none';
    const game = newest.games[newest.games.length - 1];
    const report = game ? await api.report(newest.recording.id, game.index) : null;
    return report ? { name: newest.recording.fileName, report } : 'not_analysed';
  },
};
/** A speech program on this computer (Rust checks the address again). */
export const localTranscribe = (wav: ArrayBuffer, url: string, model: string, lang: string): Promise<string> => invoke<string>('voice_local_transcribe', new Uint8Array(wav), { headers: { 'x-url': new URL(url).href, 'x-model': model.replace(/[^ -~]/g, ''), 'x-lang': lang } });
export const localSpeak = (text: string, url: string, model: string, voice: string): Promise<ArrayBuffer> => invoke<ArrayBuffer>('voice_local_speak', { url, model, voice, text });
