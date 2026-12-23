import { useMemo, useState } from 'react';
import { buildCost, hasKit, itemPool, kitForms, ranksAt, SKILL_ORDER, statSheet, text, type Loadout, type PatchData, type Problem, type Scenario, type Slot } from '../../intelligence/theory';
import { atLevel } from '../../intelligence/theory/formula';
import { cx } from '../../lib/cx';
import { Chips, Panel, useText } from '../lolcoach/shared';
import { NAMES, COLORS, button, ChampionPicker, Field, fmt, input, ItemSlots, NumberInput, RuneEditor, Toggle } from './parts';
import type { LabState, Row } from './lab';

type SetState = (fn: (s: LabState) => LabState) => void;
const SLOTS: Slot[] = ['Q', 'W', 'E', 'R'];

export function Problems({ list }: { list: Problem[] }) {
  const tx = useText();
  if (!list.length) return null;
  return <ul role="alert" className="flex flex-col gap-1 text-[13px] leading-snug text-status-danger-text">{list.map((p, i) => <li key={i}>{tx(p.message)}</li>)}</ul>;
}

function Fighter({ patch, who, lo, onChange }: { patch: PatchData; who: 'attacker' | 'enemy'; lo: Loadout; onChange: (l: Loadout) => void }) {
  const tx = useText();
  const forms = kitForms(lo.champion);
  const kit = hasKit(lo.champion) ? patch.kits[lo.champion] : undefined;
  const setChampion = (champion: string) => onChange({ ...lo, champion, ranks: ranksAt(lo.level, SKILL_ORDER[champion]), form: undefined });
  return (
    <div className="flex flex-col gap-3">
      <ChampionPicker patch={patch} value={lo.champion} onPick={setChampion} label={who === 'attacker' ? text('Your champion', 'Tvoj šampion') : text('Enemy', 'Protivnik')} />
      <div className="flex flex-wrap items-end gap-3">
        <Field label={text('Level', 'Level')} className="w-[72px]"><NumberInput value={lo.level} min={1} max={18} onChange={(v) => v !== null && onChange({ ...lo, level: Math.round(v), ranks: ranksAt(Math.round(v), SKILL_ORDER[lo.champion]) })} /></Field>
        {kit && SLOTS.map((s) => (
          <label key={s} className="flex flex-col gap-1 text-[12.5px] text-ink-muted" title={kit.slots[s].name}>{s}
            <select className={input} value={lo.ranks[s]} onChange={(e) => onChange({ ...lo, ranks: { ...lo.ranks, [s]: Number(e.target.value) } })}>
              {Array.from({ length: kit.slots[s].maxRank + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}
            </select>
          </label>
        ))}
        {forms.length > 0 && <Field label={text('Form', 'Forma')}><select className={input} value={lo.form ?? forms[0]!.id} onChange={(e) => onChange({ ...lo, form: e.target.value })}>{forms.map((f) => <option key={f.id} value={f.id}>{f.id === 'base' ? tx(text('No form yet', 'Bez forme')) : f.name}</option>)}</select></Field>}
      </div>
    </div>
  );
}

export function Fighters({ patch, st, set, enemyIssues }: { patch: PatchData; st: LabState; set: SetState; enemyIssues: Problem[] }) {
  const tx = useText();
  const s = st.scenario;
  const change = (x: Partial<Scenario>) => set((o) => ({ ...o, scenario: { ...o.scenario, ...x } }));
  const enemyPool = useMemo(() => itemPool(patch, s.enemy.champion, { allowPartial: true }), [patch, s.enemy.champion]);
  const own = useMemo(() => (enemyIssues.length ? null : statSheet(patch, s.enemy)), [patch, s.enemy, enemyIssues]);
  const base = patch.champions[s.enemy.champion];
  const pr = s.attacker.progress;
  const progress = (x: Partial<typeof pr>) => change({ attacker: { ...s.attacker, progress: { ...pr, ...x } } });
  const target = (k: 'hp' | 'bonusHp' | 'armor' | 'mr', v: number | null) => { const t = { ...s.target }; if (v === null) delete t[k]; else t[k] = v; change({ target: t }); };
  const bonusHp = own && base ? own.hp - atLevel(base.hp, base.hpG, s.enemy.level) : 0;
  const custom = ![1, 3, 5, 10, 15].includes(s.seconds);
  const [own10, setOwn] = useState(custom);
  return (
    <div className="grid grid-cols-1 items-start gap-4 min-[1000px]:grid-cols-3">
      <Panel title={text('Your champion', 'Tvoj šampion')}>
        <Fighter patch={patch} who="attacker" lo={s.attacker} onChange={(attacker) => change({ attacker })} />
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink-muted hover:text-ink">{tx(text('What has grown during the match', 'Šta je naraslo tokom meča'))}</summary>
          <div className="mt-2.5 grid grid-cols-2 gap-3">
            <Field label={text('Minute of the match', 'Minut meča')}><NumberInput value={pr.minute} min={0} max={90} onChange={(v) => v !== null && progress({ minute: v })} /></Field>
            <Field label={text('Legend stacks, %', 'Legend stackovi, %')}><NumberInput value={Math.round(pr.legend * 100)} min={0} max={100} onChange={(v) => v !== null && progress({ legend: v / 100 })} /></Field>
            <Field label={text('Dark Harvest souls', 'Dark Harvest duše')}><NumberInput value={pr.darkHarvestSouls} min={0} max={200} onChange={(v) => v !== null && progress({ darkHarvestSouls: v })} /></Field>
            <Field label={text('Yun Tal stacks, %', 'Yun Tal stackovi, %')}><NumberInput value={Math.round(pr.yunTal * 100)} min={0} max={100} onChange={(v) => v !== null && progress({ yunTal: v / 100 })} /></Field>
          </div>
        </details>
      </Panel>
      <Panel title={text('Enemy', 'Protivnik')}>
        <Fighter patch={patch} who="enemy" lo={s.enemy} onChange={(enemy) => change({ enemy })} />
        <div className="mt-3 flex flex-col gap-3">
          <ItemSlots patch={patch} items={s.enemy.items} pool={enemyPool} size={34} name={tx(text('Enemy', 'Protivnik'))} onChange={(items) => change({ enemy: { ...s.enemy, items } })} />
          <Problems list={enemyIssues} />
          <div className="grid grid-cols-2 gap-2 min-[1240px]:grid-cols-4">
            {([['hp', 'Health', 'Health', own?.hp, 1], ['bonusHp', 'Bonus HP', 'Bonus HP', bonusHp, 0], ['armor', 'Armor', 'Armor', own?.armor, 0], ['mr', 'MR', 'MR', own?.mr, 0]] as const).map(([k, en, sr, v, min]) => (
              <Field key={k} label={text(en, sr)}><NumberInput value={s.target[k] ?? null} min={min} max={k === 'hp' || k === 'bonusHp' ? 30000 : 2000} placeholder={v === undefined ? '' : String(Math.max(0, Math.round(v)))} onChange={(x) => target(k, x)} /></Field>
            ))}
          </div>
          <p className="text-[12.5px] leading-snug text-ink-muted">{tx(text('An empty field uses the champion with its items.', 'Prazno polje koristi šampiona sa njegovim itemima.'))}</p>
        </div>
      </Panel>
      <Panel title={text('Fight', 'Borba')}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Chips label={tx(text('Length of the fight', 'Trajanje borbe'))} value={own10 || custom ? 'own' : String(s.seconds)} onPick={(v) => { if (v === 'own') setOwn(true); else { setOwn(false); change({ seconds: Number(v) }); } }}
              items={[...[1, 3, 5, 10, 15].map((n) => ({ id: String(n), label: `${n} s` })), { id: 'own', label: tx(text('Custom', 'Po želji')) }]} />
            {(own10 || custom) && <NumberInput value={s.seconds} min={0.5} max={60} step={0.5} className="!w-[76px]" label={tx(text('Seconds', 'Sekundi'))} onChange={(v) => v !== null && change({ seconds: v })} />}
          </div>
          <Toggle on={s.enemyFights} onChange={(enemyFights) => change({ enemyFights })} label={text('The enemy fights back', 'Protivnik uzvraća')} />
          <Toggle on={s.crowdControl} onChange={(crowdControl) => change({ crowdControl })} label={text('Stuns and fears stop the other side', 'Stunovi i fearovi zaustavljaju drugu stranu')} />
          <Toggle on={s.useUltimate} onChange={(useUltimate) => change({ useUltimate })} label={text('Ultimate is ready', 'Ultimate je spreman')} />
          <div className="grid grid-cols-2 items-end gap-3">
            <Field label={text('Time in attack range, %', 'Vrijeme u dometu napada, %')}><NumberInput value={Math.round(s.uptime * 100)} min={0} max={100} onChange={(v) => v !== null && change({ uptime: v / 100 })} /></Field>
            <Field label={text('Gold budget', 'Gold budžet')}><NumberInput value={st.budget} min={0} max={40000} step={100} placeholder={tx(text('No limit', 'Bez limita'))} onChange={(budget) => set((o) => ({ ...o, budget }))} /></Field>
          </div>
        </div>
      </Panel>
    </div>
  );
}

export function Builds({ patch, st, set, rows }: { patch: PatchData; st: LabState; set: SetState; rows: Row[] }) {
  const tx = useText();
  const [runesOf, setRunesOf] = useState<number | null>(null);
  const champion = st.scenario.attacker.champion;
  const pool = useMemo(() => itemPool(patch, champion, { allowPartial: true }), [patch, champion]);
  const change = (i: number, x: Partial<LabState['builds'][number]>) => set((o) => ({ ...o, builds: o.builds.map((b, k) => (k === i ? { ...b, ...x } : b)) }));
  const open = runesOf !== null && st.builds[runesOf] ? runesOf : null;
  return (
    <Panel title={text('Builds', 'Buildovi')}>
      <div className="grid grid-cols-1 gap-3 min-[1000px]:grid-cols-3">
        {st.builds.map((b, i) => (
          <div key={i} className="flex flex-col gap-2.5 rounded-lg bg-obsidian-raised px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-sm" style={{ background: COLORS[i] }} />
              <h3 className="font-display text-[15px] font-bold text-ink">Build {NAMES[i]}</h3>
              <span className="num ml-auto text-[13px] text-ink-muted">{fmt(buildCost(patch, b.items))} gold</span>
            </div>
            <ItemSlots patch={patch} items={b.items} pool={pool} name={`Build ${NAMES[i]}`} onChange={(items) => change(i, { items })} />
            <Problems list={rows[i]?.problems ?? []} />
            <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
              <button type="button" aria-expanded={open === i} onClick={() => setRunesOf(open === i ? null : i)} className={cx('font-semibold hover:text-ink', open === i ? 'text-ink' : 'text-brand-soft')}>
                {b.runes ? patch.runes[b.runes.keystone]?.name ?? tx(text('Runes', 'Rune')) : tx(text('Add runes', 'Dodaj rune'))}
              </button>
              {b.items.length > 0 && <button type="button" onClick={() => change(i, { items: [] })} className="text-ink-muted hover:text-ink">{tx(text('Clear', 'Isprazni'))}</button>}
              {st.builds.length > 1 && i > 0 && <button type="button" onClick={() => set((o) => ({ ...o, builds: o.builds.filter((_, k) => k !== i) }))} className="text-ink-muted hover:text-ink">{tx(text('Remove', 'Ukloni'))}</button>}
            </div>
          </div>
        ))}
        {st.builds.length < 3 && (
          <button type="button" onClick={() => set((o) => ({ ...o, builds: [...o.builds, { items: [], runes: o.builds[0]!.runes }] }))} className="min-h-[104px] rounded-lg border border-dashed border-line-strong text-[13.5px] font-semibold text-ink-muted transition hover:border-brand-accent hover:text-ink">
            {tx(text(`Add build ${NAMES[st.builds.length]}`, `Dodaj build ${NAMES[st.builds.length]}`))}
          </button>
        )}
      </div>
      {open !== null && (
        <div className="mt-4 border-t border-line pt-4">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h3 className="text-[13.5px] font-semibold text-ink">{tx(text(`Runes of build ${NAMES[open]}`, `Rune builda ${NAMES[open]}`))}</h3>
            {st.builds.length > 1 && <button type="button" className={button} onClick={() => set((o) => ({ ...o, builds: o.builds.map((b) => ({ ...b, runes: o.builds[open]!.runes })) }))}>{tx(text('Use for every build', 'Koristi za sve buildove'))}</button>}
          </div>
          <RuneEditor patch={patch} value={st.builds[open]!.runes} onChange={(runes) => change(open, { runes })} />
        </div>
      )}
    </Panel>
  );
}
