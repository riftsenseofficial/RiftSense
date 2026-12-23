import { allMechanicIds, fingerprint } from '../../theory/coverage.ts';
import { KITS } from '../../theory/champions.ts';
import REVIEWED from '../../theory/reviewed.ts';
import { ENGINE_VERSION } from '../../theory/saved.ts';
import { fingerprintOf, mechanicIdOf, simulatedMechanics, TRAITS, UNITS } from '../../tft/coverage.ts';
import TFT_REVIEWED from '../../tft/reviewed.ts';
import { COMBAT_SET, TftSet } from '../../tft/sets.ts';
import type { LolPack, Pack, Pending, TftPack } from '../schema.ts';
import type { Diff } from './diff.ts';

/** Whether each calculation the app makes still fits the new data. */
export interface Model { id: string; name: string; status: 'compatible' | 'partial' | 'outdated'; detail: string }
/** A mechanic with a rule whose description is no longer the one the rule was written for. */
export interface Unreviewed { id: string; name: string; reason: string; fingerprint: string | null; text: string }

const nameOf = (p: LolPack, id: string): [string, string] => {
  const [kind, a, b] = id.split(':') as [string, string, string?];
  if (kind === 'item') return [p.theory.items[a]?.name ?? a, p.theory.items[a]?.text ?? ''];
  if (kind === 'rune') return [p.theory.runes[a]?.name ?? a, p.theory.runes[a]?.text ?? ''];
  return [`${p.theory.champions[a]?.name ?? a} ${b === 'P' ? 'passive' : b}`, ''];
};
export function lolUnreviewed(p: LolPack, approved: Record<string, string> = {}): Unreviewed[] {
  return allMechanicIds().flatMap((id) => {
    const now = fingerprint(p.theory, id);
    if (now !== null && (now === REVIEWED[id] || now === approved[id])) return [];
    const [name, text] = nameOf(p, id);
    return [{ id, name, fingerprint: now, text, reason: now ? 'Its description, its values or its formula changed. It is not simulated until a person has read it.' : 'It is no longer in the game files, so it is not simulated.' }];
  });
}
export function tftUnreviewed(p: TftPack, approved: Record<string, string> = {}): Unreviewed[] {
  if (p.set.set !== COMBAT_SET) return [];
  const set = new TftSet(p.set), here = simulatedMechanics(set), ids = new Set(here.map(mechanicIdOf));
  return [
    ...here.filter((m) => { const id = mechanicIdOf(m), now = fingerprintOf(m); return TFT_REVIEWED[id] !== now && approved[id] !== now; })
      .map((m) => ({ id: mechanicIdOf(m), name: m.name, fingerprint: fingerprintOf(m), text: 'ability' in m ? (m.ability?.text ?? '') : m.text, reason: 'Its description or its values changed. It is not simulated until a person has read it.' })),
    ...[...Object.keys(UNITS).map((u) => `unit:${u}`), ...Object.keys(TRAITS).map((t) => `trait:${t}`)].filter((id) => !ids.has(id)).map((id) => ({ id, name: id.split(':')[1]!, fingerprint: null, text: '', reason: 'It is no longer in the game files, so it is not simulated.' })),
  ];
}

const share = (off: number, all: number): Model['status'] => (off === 0 ? 'compatible' : off * 2 > all ? 'outdated' : 'partial');
/** `knownItems`: ids the item scoring of the server has tags for. Statistical models are added by the server, which has the matches. */
export function models(before: Pack | null, after: Pack, open: Unreviewed[], knownItems: number[] | null): Model[] {
  if (after.kind === 'lol') {
    const all = allMechanicIds().length, saved = before?.kind === 'lol' && before.patch === after.patch;
    const finished = Object.entries(after.theory.items).filter(([, i]) => !i.into.some((x) => after.theory.items[x]) && i.total >= 2000), unknown = knownItems ? finished.filter(([id]) => !knownItems.includes(Number(id))).map(([, i]) => i.name) : [];
    const fresh = before?.kind === 'lol' ? finished.filter(([id]) => !before.theory.items[id]).map(([, i]) => i.name) : [];
    return [
      { id: 'theory', name: `Build simulator (engine ${ENGINE_VERSION}, ${Object.keys(KITS).length} champions)`, status: share(open.length, all), detail: open.length ? `${open.length} of ${all} mechanics are switched off until they are reviewed: ${open.slice(0, 6).map((o) => o.name).join(', ')}${open.length > 6 ? ' and more' : ''}` : `All ${all} mechanics are described as before` },
      ...(knownItems ? [{ id: 'item_scoring', name: 'Item recommendations', status: (fresh.length ? 'partial' : 'compatible') as Model['status'], detail: fresh.length ? `New finished items without checked tags: ${fresh.join(', ')}` : `${finished.length - unknown.length} of ${finished.length} finished items have checked tags, the rest use the shop's own tags` }] : []),
      { id: 'saved', name: 'Saved simulations', status: 'compatible', detail: saved ? 'Results saved with the earlier data of this patch are marked, never rewritten' : 'They stay on the patch they were made with' },
    ];
  }
  const full = after.set.set === COMBAT_SET, all = full ? simulatedMechanics(new TftSet(after.set)).length : 0;
  return [
    full ? { id: 'tft_combat', name: `TFT fights (set ${COMBAT_SET})`, status: share(open.length, all), detail: open.length ? `${open.length} mechanics are switched off until they are reviewed: ${open.slice(0, 6).map((o) => o.name).join(', ')}` : `All ${all} simulated mechanics are described as before` }
      : { id: 'tft_combat', name: 'TFT fights', status: after.live ? 'outdated' : 'compatible', detail: `Fights are calculated only for set ${COMBAT_SET}. ${after.set.detail === 'full' ? 'The stats of this set are public now, so its champions can be written.' : 'The stats of this set are not public.'}` },
    { id: 'tft_economy', name: 'TFT shop and economy', status: after.rules ? 'compatible' : 'outdated', detail: after.rules ? `Rules of set ${after.rules.set}${after.odds ? ', shop odds from the game file' : ''}` : 'No rules for this set yet' },
  ];
}

/** Everything a person has to look at before publishing, beyond the gaps that are always there. */
export function pendingOf(after: Pack, diff: Diff | null, open: Unreviewed[], warnings: { id: string; name: string; detail: string }[]): Pending[] {
  const simulatedTags = new Set(Object.keys(KITS).map((c) => `lol:champion:${c}`));
  const other = (diff?.entries ?? []).filter((e) => e.nature === 'mechanic' && !simulatedTags.has(e.tag) && !open.some((o) => o.name === e.name));
  return [
    ...open.map((o) => ({ id: o.id, reason: `${o.name}: ${o.reason}` })), ...warnings.map((w) => ({ id: `check:${w.id}`, reason: `${w.name}: ${w.detail}` })),
    ...other.map((e) => ({ id: `${e.kind}:${e.id}`, reason: `${e.name}: the description or the formula changed. The app shows the new data but does not simulate this mechanic.` })), ...after.pending,
  ];
}
