import { useMemo, useState, type JSX } from 'react';
import { useLolCoach } from '../../hooks/useLolCoach';
import { text, type MatchRef, type Participant, type Text } from '../../intelligence/lol';
import TimelineView from './TimelineView';
import { Empty, useText } from './shared';
import { BuildView, CoachView, DecisionsView, EconomyView, FightsView, ObjectivesView, TrainingView, TrendsView, type ViewProps } from './views';
import type { CoachTab } from './tabs';

const VIEWS: Record<Exclude<CoachTab, 'overview' | 'timeline'>, (p: ViewProps) => JSX.Element> = {
  coach: CoachView, trends: TrendsView, decisions: DecisionsView, objectives: ObjectivesView, economy: EconomyView, fights: FightsView, build: BuildView, training: TrainingView,
};
const ERROR = {
  offline: text('The match could not be loaded: neither the RiftSense server nor the League client answered. Check your connection or start League.', 'Meč nije učitan: ni RiftSense server ni League klijent nisu odgovorili. Provjeri internet vezu ili pokreni League.'),
  not_found: text('Riot no longer has this match.', 'Riot više nema ovaj meč.'),
  rate_limited: text('Too many requests to Riot right now. Try again in a minute.', 'Trenutno je previše zahtjeva prema Riotu. Pokušaj ponovo za minut.'),
  invalid: text('The data of this match is incomplete, so it is not analysed.', 'Podaci ovog meča su nepotpuni, pa se ne analizira.'),
};
const ROLES: Record<NonNullable<Participant['role']>, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };

/** Post-game coach of one match: everything below the tab row. Loaded only when a coach tab is opened. */
export default function LolCoach({ match, tab, onTab }: { match: MatchRef; tab: Exclude<CoachTab, 'overview'>; onTab: (t: CoachTab) => void }) {
  const tx = useText();
  // The same object while the match is the same, whatever the parent passes on each render.
  const ref = useMemo(() => match, [match.gameId, match.participantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useLolCoach(ref, true);
  const [focus, setFocus] = useState<{ gameId: string; tMs: number } | null>(null);
  const s = data.state;
  const note = (t: Text) => <div className="panel px-5 py-5"><Empty>{tx(t)}</Empty></div>;

  if (s.status === 'loading') return <div data-no-i18n role="status">{note(text('Loading the match…', 'Učitavam meč…'))}</div>;
  if (s.status === 'error') {
    return (
      <div data-no-i18n role="alert" className="panel flex flex-wrap items-center gap-3 px-5 py-5">
        <p className="min-w-[240px] flex-1 text-[13.5px] leading-snug text-ink-body">{tx(ERROR[s.code])}</p>
        {s.code !== 'invalid' && <button type="button" onClick={data.retry} className="rounded-lg border border-line bg-obsidian-raised px-4 py-2 text-[13px] font-semibold text-ink-body transition hover:text-ink">{tx(text('Try again', 'Pokušaj ponovo'))}</button>}
      </div>
    );
  }
  const { report } = s;
  if (report.status === 'remake') return <div data-no-i18n>{note(text('This match was a remake. It is not analysed and does not count in your statistics.', 'Ovaj meč je remake. Ne analizira se i ne računa se u tvoju statistiku.'))}</div>;
  if (report.status === 'unsupported_queue') return <div data-no-i18n>{note(text("The coach covers Summoner's Rift matches with normal rules. This mode has other rules, so its numbers would mislead you.", 'Coach pokriva mečeve na Summoner\'s Riftu sa standardnim pravilima. Ovaj mod ima druga pravila, pa bi te brojevi zavarali.'))}</div>;

  const jump = (tMs: number) => { setFocus({ gameId: ref.gameId, tMs }); onTab('timeline'); };
  const View = tab === 'timeline' ? null : VIEWS[tab];
  return (
    <div data-no-i18n className="flex flex-col gap-4">
      {report.status === 'limited' && <p role="status" className="rounded-lg border border-status-warning/40 bg-obsidian-card px-4 py-2.5 text-[13px] leading-snug text-ink-body">{tx(text('This match has no timeline. Only final statistics are analysed, and everything that needs events is marked as not available.', 'Ovaj meč nema timeline. Analizira se samo završna statistika, a sve za šta su potrebni događaji označeno je kao nedostupno.'))}</p>}
      {report.roleUnclear && (
        <div className="panel flex flex-wrap items-center gap-2 px-4 py-3">
          <p className="min-w-[220px] flex-1 text-[13px] leading-snug text-ink-body">{tx(text('Your role in this match is not clear from the data. Choose it to see the measurements of the role.', 'Tvoja pozicija u ovom meču nije jasna iz podataka. Izaberi je da vidiš mjerenja za tu poziciju.'))}</p>
          {(Object.keys(ROLES) as (keyof typeof ROLES)[]).map((r) => <button key={r} type="button" onClick={() => data.setRole(r)} className="rounded-full border border-line bg-obsidian-raised px-3 py-1 text-[12.5px] font-semibold text-ink-body transition hover:text-ink">{ROLES[r]}</button>)}
        </div>
      )}
      {View ? <View s={s} coach={data} onJump={jump} /> : <TimelineView key={ref.gameId} report={report} record={s.record} focusMs={focus?.gameId === ref.gameId ? focus.tMs : null} />}
    </div>
  );
}
