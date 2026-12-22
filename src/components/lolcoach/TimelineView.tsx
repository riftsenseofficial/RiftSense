import { useEffect, useMemo, useRef, useState } from 'react';
import { useDDragon } from '../../hooks/useDDragon';
import { clock, frameAt, formatValue, text, type LolRecord, type MatchReport, type StoryItem, type StoryKind, type Text } from '../../intelligence/lol';
import { DDRAGON_CDN } from '../../services/ddragon';
import { cx } from '../../lib/cx';
import DdIcon from '../DdIcon';
import { Chips, Empty, LineChart, Panel, useText } from './shared';

const PHASE: Record<'early' | 'mid' | 'late', Text> = { early: text('Early game', 'Rani dio'), mid: text('Mid game', 'Srednji dio'), late: text('Late game', 'Kasni dio') };
const KNOW: Record<StoryItem['knowledge'], Text> = {
  involved: text('You were part of it.', 'Učestvovao si u ovome.'),
  announced: text('Announced to all players when it happened.', 'Objavljeno svim igračima kad se desilo.'),
  not_known: text('Known only after the game. You could not see this number while playing.', 'Poznato tek poslije partije. Ovaj broj nisi mogao vidjeti dok igraš.'),
};
type Filter = 'all' | 'mine' | 'objectives' | 'fights' | 'shop';
const FILTERS: Record<Filter, { label: Text; kinds: StoryKind[] | null }> = {
  all: { label: text('Everything', 'Sve'), kinds: null },
  mine: { label: text('Kills and deaths', 'Ubistva i smrti'), kinds: ['kill', 'death'] },
  objectives: { label: text('Objectives and turrets', 'Objektivi i kule'), kinds: ['objective', 'building'] },
  fights: { label: text('Team fights and swings', 'Teamfightovi i preokreti'), kinds: ['fight', 'swing'] },
  shop: { label: text('Purchases and levels', 'Kupovine i nivoi'), kinds: ['shop', 'level'] },
};

/** Every event of the match in order; one selected event with everything the data says about it. */
export default function TimelineView({ report, record, focusMs }: { report: MatchReport; record: LolRecord; focusMs: number | null }) {
  const tx = useText();
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const nearest = (tMs: number, items: StoryItem[]) => items.reduce<StoryItem | null>((a, b) => (!a || Math.abs(b.tMs - tMs) < Math.abs(a.tMs - tMs) ? b : a), null);

  useEffect(() => {
    if (focusMs === null) return;
    setFilter('all');
    // A swing or a shop visit may share the second with the event that is meant.
    const s = nearest(focusMs, report.story.filter((x) => x.kind !== 'swing' && x.kind !== 'shop')) ?? nearest(focusMs, report.story);
    setPicked(s?.id ?? null);
  }, [focusMs, report]);

  const kinds = FILTERS[filter].kinds;
  const shown = useMemo(() => report.story.filter((s) => !kinds || kinds.includes(s.kind)), [report, kinds]);
  const sel = shown.find((s) => s.id === picked) ?? shown[0] ?? null;

  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (el && list.current) list.current.scrollTop = el.offsetTop - list.current.offsetTop - 80;
  }, [picked, filter]);

  if (!report.story.length) return <Panel title={text('Timeline', 'Timeline')}><Empty>{tx(text('The timeline of this match is not available.', 'Timeline ovog meča nije dostupan.'))}</Empty></Panel>;
  return (
    <>
      <Panel title={text('Team gold difference', 'Razlika u zlatu timova')} note={text('Click the curve to open the nearest event.', 'Klikni na krivu da otvoriš najbliži događaj.')}>
        <LineChart title={tx(text('Team gold difference', 'Razlika u zlatu timova'))} signed x={report.teamGold.map((g) => g.tMs / 60_000)} xLabel={(v) => clock(v * 60_000)} format={(v) => formatValue('signed_gold', v)}
          series={[{ name: tx(text('Above zero: your team is ahead', 'Iznad nule: tvoj tim vodi')), values: report.teamGold.map((g) => g.diff) }]}
          onPick={(i) => setPicked(nearest(report.teamGold[i]!.tMs, shown)?.id ?? null)} />
      </Panel>
      <Chips label={tx(text('Event type', 'Vrsta događaja'))} value={filter} onPick={setFilter} items={(Object.keys(FILTERS) as Filter[]).map((id) => ({ id, label: tx(FILTERS[id].label) }))} />
      {!sel ? <Empty>{tx(text('No event of this kind in the match.', 'Nema događaja ove vrste u meču.'))}</Empty> : (
        <div className="grid grid-cols-1 items-start gap-4 min-[900px]:grid-cols-[1fr_1fr]">
          <ol ref={list} className="panel max-h-[520px] overflow-y-auto px-3 py-3">
            {shown.map((s, i) => (
              <li key={s.id}>
                {s.phase !== shown[i - 1]?.phase && <p className="px-2 pb-1 pt-2 text-[12px] font-semibold text-ink-muted">{tx(PHASE[s.phase])}</p>}
                <button type="button" aria-current={s.id === sel.id} onClick={() => setPicked(s.id)}
                  className={cx('flex w-full items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent', s.id === sel.id ? 'border-brand-active bg-obsidian-raised' : 'border-transparent hover:bg-obsidian-raised')}>
                  <span className="num w-11 shrink-0 text-right text-[12.5px] text-ink-muted">{clock(s.tMs)}</span>
                  <Mark good={s.good} />
                  <span className={cx('min-w-0 flex-1 truncate text-[13.5px]', s.mine ? 'font-semibold text-ink' : 'text-ink-body')}>{tx(s.title)}</span>
                </button>
              </li>
            ))}
          </ol>
          <Detail item={sel} record={record} />
        </div>
      )}
    </>
  );
}

/** Never colour alone: the sign says the same. */
export function Mark({ good }: { good: boolean | null }) {
  const tx = useText();
  const [sign, cls, label] = good === null ? ['·', 'bg-obsidian-slate text-ink-muted', text('neutral', 'neutralno')] : good ? ['+', 'bg-status-success/20 text-status-success-text', text('good for your team', 'dobro za tvoj tim')] : ['−', 'bg-status-danger/20 text-status-danger-text', text('bad for your team', 'loše za tvoj tim')];
  return <span role="img" aria-label={tx(label)} className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[13px] font-bold', cls)}>{sign}</span>;
}

function Detail({ item: s, record }: { item: StoryItem; record: LolRecord }) {
  const tx = useText();
  const dd = useDDragon();
  const champ = (id: number) => record.participants.find((p) => p.id === id)?.championId ?? null;
  const frame = record.timeline ? frameAt(record.timeline, s.tMs) : null;
  const me = frame?.players.find((p) => p.id === record.me) ?? null;
  const Icons = ({ ids, label }: { ids: number[]; label: Text }) => ids.length === 0 ? null : (
    <div>
      <p className="mb-1 text-[12px] text-ink-muted">{tx(label)}</p>
      <div className="flex flex-wrap gap-1.5">{ids.map((i) => <DdIcon key={i} src={dd.champion(champ(i))?.iconUrl} alt={dd.championName(champ(i))} size={30} className={i === record.me ? 'ring-2 ring-brand-accent' : undefined} />)}</div>
    </div>
  );
  return (
    <section className="panel flex flex-col gap-3 px-5 py-4" aria-live="polite">
      <div className="flex items-center gap-2.5">
        <Mark good={s.good} />
        <h3 className="flex-1 font-display text-[16px] font-bold text-ink">{tx(s.title)}</h3>
        <span className="num text-[14px] font-semibold text-ink-body">{clock(s.tMs)}</span>
      </div>
      <ul className="flex list-disc flex-col gap-1 pl-4 text-[13.5px] leading-snug text-ink-body">{s.evidence.map((e, i) => <li key={i}>{tx(e)}</li>)}</ul>
      <p className="rounded-lg bg-obsidian-raised px-3 py-2 text-[12.5px] leading-snug text-ink-muted">{tx(KNOW[s.knowledge])}</p>
      <div className="flex flex-wrap gap-5">
        <Icons ids={s.players.own} label={text('Your team', 'Tvoj tim')} />
        <Icons ids={s.players.enemy} label={text('Enemy team', 'Protivnici')} />
      </div>
      {s.items.length > 0 && <div className="flex flex-wrap gap-1.5">{s.items.map((i, n) => <DdIcon key={n} src={dd.item(i)?.iconUrl} alt={dd.item(i)?.name ?? `Item ${i}`} size={34} />)}</div>}
      {(s.pos || me?.pos) && (
        <div className="flex items-start gap-3">
          <MiniMap event={s.pos} sample={s.mine && s.pos ? null : (me?.pos ?? null)} src={dd.version ? `${DDRAGON_CDN}/cdn/${dd.version}/img/map/map11.png` : null} />
          <div className="flex flex-col gap-1.5 text-[12.5px] leading-snug text-ink-muted">
            {s.pos && <p className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-full bg-brand-accent" />{tx(text('Position of the event', 'Pozicija događaja'))}</p>}
            {!(s.mine && s.pos) && me?.pos && frame && (
              <p className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-full border-2 border-ink" />{tx(text(`You at the sample ${clock(frame.tMs)}. Where you were in between is not recorded.`, `Ti na uzorku ${clock(frame.tMs)}. Gdje si bio između uzoraka, to se ne bilježi.`))}</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function MiniMap({ event, sample, src }: { event: [number, number] | null; sample: [number, number] | null; src: string | null }) {
  const at = ([x, y]: [number, number]) => ({ cx: (x / 14_800) * 150, cy: 150 - (y / 14_800) * 150 });
  return (
    <svg viewBox="0 0 150 150" width={150} height={150} className="shrink-0 rounded-lg border border-line bg-obsidian" aria-hidden="true">
      {src && <image href={src} width={150} height={150} opacity={0.75} />}
      {sample && <circle {...at(sample)} r="5" fill="none" stroke="#F8FAFC" strokeWidth="2" />}
      {event && <circle {...at(event)} r="5.5" fill="#A28CFF" stroke="#0E0D19" strokeWidth="2" />}
    </svg>
  );
}
