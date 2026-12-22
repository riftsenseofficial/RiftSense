import { useState } from 'react';
import { useDDragon } from '../../hooks/useDDragon';
import type { LolCoach as CoachData, LolCoachState } from '../../hooks/useLolCoach';
import {
  ANALYZERS, QUESTIONS, answer, buildHabits, clock, coach, formatValue, goalState, labelOf, styleProfile, text,
  type LolMatchValues, type MetricResult, type Priority, type QuestionId, type StoryItem, type StyleDimension, type Text,
} from '../../intelligence/lol';
import { getAllItems } from '../../services/ddragon';
import { cx } from '../../lib/cx';
import DdIcon from '../DdIcon';
import { Mark } from './TimelineView';
import { Chips, Confidence, Empty, EvidenceList, LineChart, MetricGrid, Moment, Panel, useText } from './shared';

export type Ready = Extract<LolCoachState, { status: 'ready' }>;
export interface ViewProps {
  s: Ready;
  coach: CoachData;
  onJump: (tMs: number) => void;
}

const pick = (s: Ready, ids: string[]): MetricResult[] => ids.flatMap((id) => s.report.metrics.find((m) => m.id === id) ?? []);
/** All matches in the role of the open one, newest first, with the open one in its place. */
const sameRole = (s: Ready): LolMatchValues[] =>
  [s.report.values, ...s.history.filter((h) => h.matchId !== s.report.matchId)].filter((h) => h.role === s.report.role && h.playedAt !== null).sort((a, b) => b.playedAt! - a.playedAt!);
const day = (ms: number): string => { const d = new Date(ms); return `${d.getDate()}.${d.getMonth() + 1}.`; };

// ------------------------------------------------------------------ coach

const FEW = text('Nothing stands out by itself, and there are too few earlier matches to say what is usual for you.', 'Ništa se samo po sebi ne izdvaja, a ranijih mečeva je premalo da bi se reklo šta je za tebe uobičajeno.');

export function CoachView({ s, coach: data, onJump }: ViewProps) {
  const tx = useText();
  const c = coach(s.report, s.history);
  const card = (p: Priority, i: number, good: boolean) => (
    <li key={p.metric.id} className="flex gap-3 rounded-lg bg-obsidian-raised px-4 py-3">
      <span className={cx('num mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold', good ? 'bg-status-success/20 text-status-success-text' : 'bg-brand-primary text-white')}>{good ? '+' : i + 1}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start gap-2">
          <h3 className="flex-1 text-[14px] font-semibold text-ink">{tx(p.metric.label)}</h3>
          <Confidence level={p.metric.confidence.level} />
        </div>
        <p className="text-[13px] leading-snug text-ink-muted">{tx(p.reason)}</p>
        <p className="text-[13px] leading-snug text-ink-body">{tx(p.metric.explanation)}</p>
        {!good && p.metric.improvement && <p className="border-l-2 border-brand-accent pl-2.5 text-[13.5px] leading-snug text-ink">{tx(p.metric.improvement)}</p>}
        <EvidenceList items={p.metric.evidence} onJump={onJump} />
      </div>
    </li>
  );
  return (
    <>
      <Panel title={text('Match summary', 'Sažetak meča')}>
        <ul className="flex flex-col gap-1 text-[14px] leading-snug text-ink-body">{c.summary.map((l, i) => <li key={i}>{tx(l)}</li>)}</ul>
      </Panel>
      <Panel title={text('What to improve first', 'Šta prvo popraviti')} note={text('At most three, the biggest differences from your usual play first.', 'Najviše tri, prvo najveća odstupanja od tvoje uobičajene igre.')}>
        {c.priorities.length ? <ol className="flex flex-col gap-2.5">{c.priorities.map((p, i) => card(p, i, false))}</ol>
          : <Empty>{tx(c.compared ? text('Nothing was clearly worse than usual in this match.', 'Ništa u ovom meču nije bilo jasno lošije nego obično.') : FEW)}</Empty>}
      </Panel>
      <Panel title={text('What went well', 'Šta je bilo dobro')}>
        {c.positives.length ? <ul className="flex flex-col gap-2.5">{c.positives.map((p, i) => card(p, i, true))}</ul>
          : <Empty>{tx(c.compared ? text('Nothing was clearly better than usual in this match.', 'Ništa u ovom meču nije bilo jasno bolje nego obično.') : FEW)}</Empty>}
      </Panel>
      <Questions s={s} ids={c.questions} onJump={onJump} />
      <Panel title={text('All measurements', 'Sva mjerenja')} note={text('Compared with your own earlier matches in this role once there are five of them.', 'Poređeno s tvojim ranijim mečevima na ovoj poziciji čim ih bude pet.')}>
        <MetricGrid metrics={s.report.metrics} onJump={onJump} />
      </Panel>
      {!data.own && <NotOwn />}
    </>
  );
}
const NotOwn = () => {
  const tx = useText();
  return <p className="text-[12.5px] text-ink-muted">{tx(text('Your match history is not stored on this computer yet, so this match is not compared with earlier ones.', 'Tvoja istorija mečeva još nije sačuvana na ovom računaru, pa se ovaj meč ne poredi s ranijim.'))}</p>;
};

function Questions({ s, ids, onJump }: { s: Ready; ids: QuestionId[]; onJump: (tMs: number) => void }) {
  const tx = useText();
  const dd = useDDragon();
  const [q, setQ] = useState<QuestionId | null>(null);
  const a = q && ids.includes(q) ? answer(q, s.report, s.history, dd.championName) : null;
  return (
    <Panel title={text('Ask about your play', 'Pitaj o svojoj igri')} note={text('Answers come from rules and your own matches. When there is not enough data, the answer says so.', 'Odgovori dolaze iz pravila i tvojih mečeva. Kad nema dovoljno podataka, odgovor to kaže.')}>
      <div className="flex flex-wrap gap-2">
        {ids.map((id) => (
          <button key={id} type="button" aria-pressed={q === id} onClick={() => setQ(id === q ? null : id)}
            className={cx('rounded-lg border px-3 py-1.5 text-left text-[13px] font-semibold transition', q === id ? 'border-brand-accent bg-brand-primary/25 text-ink' : 'border-line bg-obsidian-raised text-ink-body hover:border-line-strong')}>
            {tx(QUESTIONS[id])}
          </button>
        ))}
      </div>
      {a && (
        <div className="mt-3 rounded-lg bg-obsidian-raised px-4 py-3" aria-live="polite">
          {a.status === 'not_enough_data' && <p className="mb-1 text-[12.5px] font-semibold text-status-warning-text">{tx(text('Not enough data', 'Nema dovoljno podataka'))}</p>}
          <div className="flex flex-col gap-1.5 text-[13.5px] leading-snug text-ink-body">{a.lines.map((l, i) => <p key={i}>{tx(l)}</p>)}</div>
          <EvidenceList key={q} items={a.evidence} onJump={onJump} />
          {a.status === 'ok' && a.matchIds.length > 1 && <p className="mt-2 text-[12px] text-ink-muted">{tx(text(`Based on ${a.matchIds.length} of your matches.`, `Na osnovu tvojih mečeva: ${a.matchIds.length}.`))}</p>}
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ trends and style

export function TrendsView({ s }: ViewProps) {
  const tx = useText();
  const [id, setId] = useState<string | null>(null);
  const matches = sameRole(s).slice(0, 30).reverse();
  const count = (m: string) => matches.filter((h) => h.values[m] !== undefined).length;
  const options = s.report.metrics.filter((m) => m.better && count(m.id) >= 3);
  const cur = options.find((m) => m.id === id) ?? options[0];
  const data = cur ? matches.filter((h) => h.values[cur.id] !== undefined) : [];
  const vs = cur ? data.map((h) => h.values[cur.id]!) : [];
  const avg = vs.reduce((a, b) => a + b, 0) / Math.max(1, vs.length);
  return (
    <>
      <Panel title={text('Performance trends', 'Trendovi')} note={text('Your matches in this role, oldest on the left, at most 30.', 'Tvoji mečevi na ovoj poziciji, najstariji lijevo, najviše 30.')}>
        {!cur ? <Empty>{tx(text(`Needs at least 3 analysed matches in this role. There are ${matches.length} so far. RiftSense adds your recent matches while the League client is open and you are not in a game.`, `Potrebna su najmanje 3 analizirana meča na ovoj poziciji. Za sada ih ima ${matches.length}. RiftSense dodaje tvoje nedavne mečeve dok je League klijent otvoren, a ti nisi u partiji.`))}</Empty> : (
          <div className="flex flex-col gap-3">
            <Chips label={tx(text('Measurement', 'Mjerenje'))} value={cur.id} onPick={setId} items={options.map((m) => ({ id: m.id, label: tx(m.label) }))} />
            <LineChart title={tx(cur.label)} dots x={data.map((_, i) => i)} xLabel={(i) => day(data[Math.round(i)]!.playedAt!)} format={(v) => formatValue(cur.unit, v)}
              series={[{ name: tx(text('Your match', 'Tvoj meč')), values: vs }, { name: tx(text('Average', 'Prosjek')), values: vs.map(() => avg), dashed: true }]} />
            <p className="text-[12.5px] text-ink-muted">{tx(cur.better === 'higher' ? text('Higher is better.', 'Više je bolje.') : text('Lower is better.', 'Manje je bolje.'))}</p>
          </div>
        )}
      </Panel>
      <Style dims={styleProfile(sameRole(s))} />
    </>
  );
}

const CHANGE: Record<NonNullable<StyleDimension['change']>, Text> = {
  up: text('higher in the last 10', 'više u posljednjih 10'), down: text('lower in the last 10', 'manje u posljednjih 10'), no_clear_change: text('no clear change', 'nema jasne promjene'),
};
function Style({ dims }: { dims: StyleDimension[] }) {
  const tx = useText();
  return (
    <Panel title={text('Your playstyle in this role', 'Tvoj stil igre na ovoj poziciji')} note={text('Averages of your own matches with the range that holds the true average with about 95 % probability. These are descriptions, not grades.', 'Prosjeci tvojih mečeva sa rasponom u kojem je pravi prosjek s vjerovatnoćom od oko 95 %. Ovo su opisi, a ne ocjene.')}>
      <ul className="flex flex-col">
        {dims.map((d) => (
          <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-t border-line py-2.5 first:border-t-0 first:pt-0">
            <span className="text-[13.5px] font-semibold text-ink">{tx(d.label)}</span>
            {d.status === 'ok' ? (
              <span className="num text-right text-[14px] font-bold text-ink">
                {formatValue(d.unit, d.value!)} <span className="text-[12px] font-normal text-ink-muted">({formatValue(d.unit, d.interval![0])} {tx(text('to', 'do'))} {formatValue(d.unit, d.interval![1])})</span>
              </span>
            ) : <span className="text-right text-[12.5px] text-ink-muted">{d.id === 'mechanics' ? tx(text('Not available', 'Nije dostupno')) : `${d.sampleSize} / ${d.minSample} ${tx(text('matches', 'mečeva'))}`}</span>}
            <span className="text-[12.5px] leading-snug text-ink-muted">{tx(d.formula)} {tx(d.source)}.</span>
            {d.status === 'ok' && <span className="text-right text-[12px] text-ink-muted">{d.sampleSize} {tx(text('matches', 'mečeva'))}{d.change ? `, ${tx(CHANGE[d.change])}` : ''}</span>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ------------------------------------------------------------------ decisions

const JUDGE = {
  good: text('Good', 'Dobro'), questionable: text('Questionable', 'Upitno'), unclear: text('Unclear', 'Nejasno'),
};
export function DecisionsView({ s, onJump }: ViewProps) {
  const tx = useText();
  const d = s.report.decisions;
  return (
    <Panel title={text('Decision review', 'Pregled odluka')} note={text('Only moments where the recorded events say something about a choice. Your reasons and what you saw are not in the data, so each one is a prompt to look again, not a verdict.', 'Samo trenuci u kojima zabilježeni događaji govore nešto o izboru. Tvoji razlozi i ono što si vidio nisu u podacima, pa je svaki od njih povod da pogledaš ponovo, a ne presuda.')}>
      {!d.length ? <Empty>{tx(s.report.status === 'limited' ? text('The timeline of this match is not available.', 'Timeline ovog meča nije dostupan.') : text('No such moment was found in this match.', 'U ovom meču nije nađen takav trenutak.'))}</Empty> : (
        <ul className="flex flex-col gap-2.5">
          {d.map((x) => (
            <li key={x.id} className="flex gap-3 rounded-lg bg-obsidian-raised px-4 py-3">
              <Mark good={x.verdict === 'good' ? true : x.verdict === 'questionable' ? false : null} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-baseline gap-2">
                  <h3 className="flex-1 text-[14px] font-semibold text-ink">{tx(x.title)}</h3>
                  <span className={cx('text-[12.5px] font-semibold', x.verdict === 'good' ? 'text-status-success-text' : 'text-status-warning-text')}>{tx(JUDGE[x.verdict])}</span>
                </div>
                <p className="text-[13px] leading-snug text-ink-body">{tx(x.reason)}</p>
                <EvidenceList items={x.evidence} onJump={onJump} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ objectives, fights

function StoryList({ items, onJump }: { items: StoryItem[]; onJump: (tMs: number) => void }) {
  const tx = useText();
  return (
    <ol className="flex flex-col gap-1.5">
      {items.map((x) => (
        <li key={x.id} className="flex items-start gap-2.5 rounded-lg bg-obsidian-raised px-3 py-2">
          <Mark good={x.good} />
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-semibold text-ink">{tx(x.title)}</p>
            <p className="text-[12.5px] leading-snug text-ink-muted">{x.evidence.slice(0, 2).map(tx).join(' ')}</p>
          </div>
          <Moment tMs={x.tMs} onJump={onJump} />
        </li>
      ))}
    </ol>
  );
}
const NO_TIMELINE = text('The timeline of this match is not available.', 'Timeline ovog meča nije dostupan.');

export function ObjectivesView({ s, onJump }: ViewProps) {
  const tx = useText();
  const items = s.report.story.filter((x) => x.kind === 'objective' || x.kind === 'building');
  return (
    <>
      <Panel title={text('Objective analysis', 'Analiza objektiva')}>
        <MetricGrid metrics={pick(s, ['objective_control', 'objective_participation', 'dragon_participation', 'baron_participation', 'deaths_before_objectives', 'wards_before_objectives', 'kill_conversion', 'smite_casts'])} onJump={onJump} />
      </Panel>
      <Panel title={text('Objectives and turrets in order', 'Objektivi i kule redom')}>
        {items.length ? <StoryList items={items} onJump={onJump} /> : <Empty>{tx(s.report.status === 'limited' ? NO_TIMELINE : text('None was taken in this match.', 'Nijedan nije uzet u ovom meču.'))}</Empty>}
      </Panel>
    </>
  );
}

export function FightsView({ s, onJump }: ViewProps) {
  const tx = useText();
  const items = s.report.story.filter((x) => x.kind === 'fight');
  return (
    <>
      <Panel title={text('Team fights', 'Teamfightovi')} note={text('At least 3 kills close together and 6 named players. A fight without kills leaves no trace in the data.', 'Najmanje 3 ubistva blizu jedno drugom i 6 imenovanih igrača. Borba bez ubistava ne ostavlja trag u podacima.')}>
        {items.length ? <StoryList items={items} onJump={onJump} /> : <Empty>{tx(s.report.status === 'limited' ? NO_TIMELINE : text('No such fight in this match.', 'Nema takve borbe u ovom meču.'))}</Empty>}
      </Panel>
      <Panel title={text('Your part in them', 'Tvoj udio u njima')}>
        <MetricGrid metrics={pick(s, ['teamfight_participation', 'teamfight_survival', 'kill_participation', 'damage_share', 'target_selection', 'positioning', 'engage', 'peel'])} onJump={onJump} />
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------ economy

const SERIES = { gold: text('Gold', 'Zlato'), xp: text('XP', 'XP'), cs: text('CS', 'CS'), level: text('Level', 'Nivo') };
export function EconomyView({ s, onJump }: ViewProps) {
  const tx = useText();
  const [key, setKey] = useState<keyof typeof SERIES>('gold');
  const pts = s.report.series[key];
  const against = pts.some((p) => p.opponent !== null);
  return (
    <>
      <Panel title={text('You and your direct opponent', 'Ti i direktni protivnik')} note={text('One sample per minute.', 'Jedan uzorak na minut.')}>
        {!pts.length ? <Empty>{tx(NO_TIMELINE)}</Empty> : (
          <div className="flex flex-col gap-3">
            <Chips label={tx(text('Value', 'Vrijednost'))} value={key} onPick={setKey} items={(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((id) => ({ id, label: tx(SERIES[id]) }))} />
            <LineChart title={tx(SERIES[key])} x={pts.map((p) => p.tMs / 60_000)} xLabel={(v) => clock(v * 60_000)} format={(v) => formatValue('count', v)} onPick={(i) => onJump(pts[i]!.tMs)}
              series={[{ name: tx(text('You', 'Ti')), values: pts.map((p) => p.mine) }, ...(against ? [{ name: tx(text('Opponent', 'Protivnik')), values: pts.map((p) => p.opponent), dashed: true }] : [])]} />
            {!against && <Empty>{tx(text('It is not clear who your direct opponent was.', 'Nije jasno ko ti je bio direktni protivnik.'))}</Empty>}
          </div>
        )}
      </Panel>
      {s.report.phases.length > 0 && (
        <Panel title={text('Early, mid and late game', 'Rani, srednji i kasni dio igre')} note={text('Cut at 14:00 and 25:00.', 'Granice su 14:00 i 25:00.')}>
          <div className="grid grid-cols-3 gap-3">
            {s.report.phases.map((p) => (
              <div key={p.phase} className="rounded-lg bg-obsidian-raised px-4 py-3 text-[12.5px] leading-relaxed text-ink-muted">
                <p className="font-semibold text-ink">{clock(p.fromMs)} – {clock(p.toMs)}</p>
                <p>{tx(text('Team gold', 'Zlato tima'))} <span className="num font-semibold text-ink-body">{p.goldChange === null ? '–' : formatValue('signed_gold', p.goldChange)}</span></p>
                <p>{tx(text('Kills with you', 'Ubistva sa tobom'))} <span className="num font-semibold text-ink-body">{p.kills}</span></p>
                <p>{tx(text('Your deaths', 'Tvoje smrti'))} <span className="num font-semibold text-ink-body">{p.deaths}</span></p>
                <p>{tx(text('Objectives', 'Objektivi'))} <span className="num font-semibold text-ink-body">{p.objectives.own} : {p.objectives.enemy}</span></p>
              </div>
            ))}
          </div>
        </Panel>
      )}
      <Panel title={text('Economy measurements', 'Mjerenja ekonomije')}>
        <MetricGrid metrics={pick(s, ['gold_diff_10', 'gold_diff_15', 'xp_diff_10', 'xp_diff_15', 'cs_diff_10', 'cs_diff_15', 'cs_per_min', 'jungle_cs_per_min', 'first_clear_cs', 'farming_minutes', 'quiet_minutes', 'enemy_jungle_cs', 'bot_gold_diff_10', 'damage_per_gold', 'lead_conversion'])} onJump={onJump} />
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------ build

export function BuildView({ s, onJump }: ViewProps) {
  const tx = useText();
  const dd = useDDragon();
  const me = s.record.participants.find((p) => p.id === s.record.me)!;
  const shops = s.report.story.filter((x) => x.kind === 'shop');
  const items = getAllItems();
  const habits = buildHabits(s.records, me.championId, items.length ? new Set(items.filter((i) => i.depth >= 3 && i.gold >= 2000).map((i) => i.id)) : null);
  const Item = ({ id }: { id: number }) => <DdIcon src={dd.item(id)?.iconUrl} alt={dd.item(id)?.name ?? `Item ${id}`} size={36} />;
  const unknown = <Empty>{tx(text('The source does not contain this.', 'Izvor ovo ne sadrži.'))}</Empty>;
  return (
    <>
      <Panel title={text('Final build', 'Završni build')}>
        <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
          <div><p className="mb-1.5 text-[12px] text-ink-muted">{tx(text('Items', 'Itemi'))}</p>{me.items ? me.items.length ? <div className="flex flex-wrap gap-1.5">{me.items.map((i, n) => <Item key={n} id={i} />)}</div> : <Empty>{tx(text('No items.', 'Bez itema.'))}</Empty> : unknown}</div>
          <div><p className="mb-1.5 text-[12px] text-ink-muted">{tx(text('Summoner spells', 'Summoner spellovi'))}</p>{me.spells ? <div className="flex gap-1.5">{me.spells.map((x) => <DdIcon key={x.id} src={dd.spell(x.id)?.iconUrl} alt={dd.spell(x.id)?.name ?? `Spell ${x.id}`} size={36} />)}</div> : unknown}</div>
          <div><p className="mb-1.5 text-[12px] text-ink-muted">{tx(text('Runes', 'Rune'))}</p>{me.runes ? <div className="flex flex-wrap gap-1.5">{me.runes.perks.map((x) => <DdIcon key={x} src={dd.perkIcon(x)} alt={dd.perkName(x)} size={32} rounded="full" />)}</div> : unknown}</div>
        </div>
      </Panel>
      <Panel title={text('Purchases', 'Kupovine')} note={text('Purchases less than 45 seconds apart count as one visit.', 'Kupovine u razmaku manjem od 45 sekundi računaju se kao jedna.')}>
        {shops.length ? (
          <ol className="flex flex-col gap-2">{shops.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2"><Moment tMs={x.tMs} onJump={onJump} />{x.items.map((i, n) => <Item key={n} id={i} />)}<span className="text-[12.5px] text-ink-muted">{tx(x.evidence[0]!)}</span></li>
          ))}</ol>
        ) : <Empty>{tx(text('There are no purchases in the data of this match.', 'U podacima ovog meča nema kupovina.'))}</Empty>}
      </Panel>
      <Panel title={text('Your usual items on this champion', 'Tvoji uobičajeni itemi na ovom šampionu')} note={text('From your newest fully stored matches, at least 3 on this champion.', 'Iz tvojih najnovijih potpuno sačuvanih mečeva, najmanje 3 na ovom šampionu.')}>
        {habits.length ? <ul className="flex flex-wrap gap-4">{habits.map((h) => <li key={h.item} className="flex items-center gap-2"><Item id={h.item} /><span className="num text-[13px] text-ink-body">{h.matches} / {h.of}</span></li>)}</ul>
          : <Empty>{tx(text('Not enough stored matches on this champion yet.', 'Još nema dovoljno sačuvanih mečeva na ovom šampionu.'))}</Empty>}
      </Panel>
      {pick(s, ['first_item_time', 'first_recall']).length > 0 && <Panel title={text('Timing', 'Vrijeme')}><MetricGrid metrics={pick(s, ['first_item_time', 'first_recall'])} onJump={onJump} /></Panel>}
    </>
  );
}

// ------------------------------------------------------------------ training

const STATE = { running: text('Running', 'U toku'), met: text('Reached', 'Dostignuto'), not_met: text('Not reached', 'Nije dostignuto') };
export function TrainingView({ s, coach: data, onJump }: ViewProps) {
  const tx = useText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const c = coach(s.report, s.history);
  const all = [s.report.values, ...s.history.filter((h) => h.matchId !== s.report.matchId)];
  const active = s.goals.find((g) => g.status === 'active');
  const role = (active?.topic?.replace('lol:', '') ?? null) as LolMatchValues['role'];
  const st = active?.target ? goalState(active.target, active.createdAt, all, role) : null;
  const unit = active?.target ? (ANALYZERS.get(active.target.metric)?.unit ?? 'count') : 'count';
  const act = (f: () => Promise<void>) => { setBusy(true); setError(false); void f().catch((e) => { console.warn('[lol coach]', e); setError(true); }).finally(() => setBusy(false)); };
  const btn = 'rounded-lg px-4 py-2 text-[13px] font-semibold transition disabled:opacity-60';
  const sameGoal = active?.target && c.goal && active.target.metric === c.goal.metric && active.target.value === c.goal.value;
  return (
    <>
      <Panel title={text('Current goal', 'Trenutni cilj')} note={text('One goal at a time, measured over your next five matches in the same role.', 'Jedan po jedan cilj, mjeren kroz tvojih narednih pet mečeva na istoj poziciji.')}>
        {!active?.target || !st ? <Empty>{tx(text('You have no goal running.', 'Nemaš aktivan cilj.'))}</Empty> : (
          <div className="flex flex-col gap-2">
            <p className="text-[14px] font-semibold text-ink">{tx(labelOf(active.target.metric))}: {tx(active.target.comparison === 'at_least' ? text('at least', 'najmanje') : text('at most', 'najviše'))} {formatValue(unit, active.target.value)}</p>
            <div className="flex items-center gap-1.5" role="img" aria-label={`${st.matches} / ${st.needed}`}>{Array.from({ length: st.needed }, (_, i) => <span key={i} className={cx('h-1.5 w-10 rounded-full', i < st.matches ? 'bg-brand-accent' : 'bg-obsidian-slate')} />)}<span className="num ml-2 text-[12.5px] text-ink-muted">{st.matches} / {st.needed}</span></div>
            <p className="text-[13px] text-ink-body">{tx(STATE[st.state])}{st.value !== null && <>. {tx(text('Average so far', 'Prosjek do sada'))}: <span className="num font-semibold">{formatValue(unit, st.value)}</span></>}</p>
            <div><button type="button" disabled={busy} onClick={() => act(() => data.endGoal(active.id, st.state === 'met' ? 'achieved' : 'dropped'))} className={cx(btn, 'border border-line bg-obsidian-raised text-ink-body hover:text-ink')}>{tx(st.state === 'running' ? text('Stop this goal', 'Prekini ovaj cilj') : text('Finish this goal', 'Završi ovaj cilj'))}</button></div>
          </div>
        )}
      </Panel>
      <Panel title={text('Suggested from this match', 'Prijedlog iz ovog meča')}>
        {!c.goal ? <Empty>{tx(text('No measurable goal follows from this match. A few more analysed matches will help.', 'Iz ovog meča ne slijedi mjerljiv cilj. Pomoći će još nekoliko analiziranih mečeva.'))}</Empty> : (
          <div className="flex flex-col gap-2">
            <p className="text-[14px] font-semibold text-ink">{tx(c.goal.title)}</p>
            <p className="text-[13px] leading-snug text-ink-muted">{tx(c.goal.reason)}</p>
            {ANALYZERS.get(c.goal.metric)?.improvement && <p className="border-l-2 border-brand-accent pl-2.5 text-[13.5px] leading-snug text-ink">{tx(ANALYZERS.get(c.goal.metric)!.improvement!)}</p>}
            {c.priorities[0] && <EvidenceList items={c.priorities[0].metric.evidence} onJump={onJump} />}
            {data.own && !sameGoal && <div><button type="button" disabled={busy} onClick={() => act(() => data.startGoal({ title: tx(c.goal!.title), metric: c.goal!.metric, comparison: c.goal!.comparison, value: c.goal!.value }))} className={cx(btn, 'bg-brand-primary text-white hover:bg-brand-primary-hover')}>{tx(active ? text('Replace the current goal', 'Zamijeni trenutni cilj') : text('Start this goal', 'Započni ovaj cilj'))}</button></div>}
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(text('The goal could not be saved. Try again.', 'Cilj nije sačuvan. Pokušaj ponovo.'))}</p>}
      </Panel>
      <Panel title={text('Repeated mistakes', 'Greške koje se ponavljaju')} note={text('In at least 3 matches and 30 % of your last 20 in this role. Needs 10 matches.', 'U najmanje 3 meča i 30 % tvojih posljednjih 20 na ovoj poziciji. Potrebno je 10 mečeva.')}>
        {c.repeated.length ? <ul className="flex flex-col gap-1.5 text-[13.5px] text-ink-body">{c.repeated.map((m) => <li key={m.metric}>{tx(m.label)}: <span className="num font-semibold text-ink">{m.matches} / {m.of}</span></li>)}</ul>
          : <Empty>{tx(text('None found so far.', 'Za sada nijedna nije nađena.'))}</Empty>}
      </Panel>
    </>
  );
}
