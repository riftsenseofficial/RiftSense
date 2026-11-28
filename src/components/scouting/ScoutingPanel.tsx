import type { ReactNode } from 'react';
import { AlertTriangle, Crosshair, Loader2, Lock, Shield, Sparkles, Swords, Users } from 'lucide-react';
import { openPaywall } from '../../coach/paywall';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import type { AdviceLine, PlayerScout } from '../../scouting/api';
import { ADVICE_LABEL, ALLY_BADGE_CLS, BADGE_CLS, PREMADE_CLS, POS_LABEL, championLine, pct, playerName, rankLabel } from '../../scouting/format';
import { useScouting } from '../../scouting/store';
import DdIcon from '../DdIcon';
import { DT, SectionHead } from '../livedraft/ui';

const ADVICE_ICON = { lane: Swords, jungle: Crosshair, watch: AlertTriangle, weak_link: Shield, ally: Users } as const;

function PlayerRow({ p, enemy }: { p: PlayerScout; enemy: boolean }) {
  const dd = useDDragon();
  const champ = p.champion_id ? dd.champion(p.champion_id) : undefined;
  const cls = enemy ? BADGE_CLS : ALLY_BADGE_CLS;
  return (
    <div className={cx('flex items-center gap-3 rounded-lg px-2.5 py-2', DT.raised, p.is_me && 'ring-1 ring-[#10B981]/60')}>
      <span className="w-9 shrink-0 text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted">{p.position ? POS_LABEL[p.position] : '–'}</span>
      <DdIcon src={champ?.iconUrl} alt={champ?.name ?? 'Champion'} size={32} rounded="full" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-semibold text-ink">{playerName(p)}</span>
          <span className="num shrink-0 text-[11.5px] text-ink-muted">{rankLabel(p)}</span>
        </div>
        <div className="num flex flex-wrap gap-x-3 text-[11.5px] text-ink-muted">
          <span>WR {pct(p.winrate)}</span>
          <span title="Winrate · KDA · partije na šampionu u zadnjim rangiranim">{champ?.name ?? p.champion ?? ''} {championLine(p)}</span>
        </div>
        {p.badges.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {p.badges.map((b) => (
              <span key={b.id} className={cx('rounded-full border px-1.5 py-px text-[10px] font-semibold', b.id === 'premade' ? PREMADE_CLS : cls[b.tone])}>{b.label}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Team({ title, players, enemy }: { title: string; players: PlayerScout[]; enemy: boolean }) {
  return (
    <div className={cx('flex flex-col gap-1.5 rounded-xl p-3', DT.card, DT.border)}>
      <p className={cx('text-[12px] font-semibold', enemy ? 'text-status-danger-text' : 'text-[#10B981]')}>{title}</p>
      {players.length ? players.map((p, i) => <PlayerRow key={`${p.riot_id ?? p.champion_id ?? 'x'}-${i}`} p={p} enemy={enemy} />) : (
        <p className="px-1 py-2 text-[12px] text-ink-muted">Imena protivnika su skrivena do loading ekrana.</p>
      )}
    </div>
  );
}

function Advice({ lines, source }: { lines: AdviceLine[]; source: string }) {
  if (!lines.length) return null;
  return (
    <div className={cx('flex flex-col gap-2 rounded-xl p-3', DT.card, DT.border)}>
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-muted">
        <Sparkles size={13} className="text-[#10B981]" /> Savjet {source === 'gemini' ? '· Gemini' : ''}
      </p>
      <div className="grid gap-2 min-[1150px]:grid-cols-2">
        {lines.map((a, i) => {
          const Icon = ADVICE_ICON[a.kind] ?? Sparkles;
          return (
            <div key={`${a.kind}-${i}`} className={cx('flex items-start gap-2.5 rounded-lg px-3 py-2', DT.raised)}>
              <Icon size={15} className="mt-0.5 shrink-0 text-[#10B981]" />
              <div>
                <p className="text-[12.5px] font-semibold text-ink">
                  <span className="text-ink-muted">{ADVICE_LABEL[a.kind] ?? a.kind} · </span>{a.title}
                </p>
                <p className="text-[12px] text-ink-body">{a.text}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Pre-Game Scouting inside the app (Live Draft): all 10 players with rank, winrate, champion stats and badges,
 * plus AI lane / jungle advice. Data comes from the scouting store (see scouting/useScoutingWatcher).
 * Renders nothing outside champion select / loading, or when the coach isn't configured.
 */
export default function ScoutingPanel() {
  const s = useScouting();
  if (s.status === 'idle') return null;

  const head = (right?: ReactNode) => (
    <SectionHead title="Pre-Game Scouting" right={right} />
  );

  if (s.status === 'locked' || s.status === 'signed-out') {
    return (
      <div className={cx('flex flex-col gap-2 rounded-xl p-4', DT.card, DT.border)}>
        {head()}
        <div className="flex flex-wrap items-center gap-3">
          <Lock size={15} className="text-ink-muted" />
          <p className="text-[12.5px] text-ink-muted">
            {s.status === 'signed-out' ? 'Prijavi se na RiftSense Coach da vidiš statistike svih 10 igrača.' : 'Scouting svih 10 igrača je dio Standard paketa.'}
          </p>
          <button type="button" onClick={() => void openPaywall('scouting')} className="ml-auto rounded-lg bg-[#10B981] px-3 py-1.5 text-[12px] font-bold text-[#04130D] transition hover:brightness-110">
            {s.status === 'signed-out' ? 'Prijava' : 'Otključaj'}
          </button>
        </div>
      </div>
    );
  }

  const r = s.report;
  if (!r) {
    const msg = s.status === 'offline' ? 'League klijent trenutno ne odgovara.' : s.status === 'error' ? 'League klijent još ne daje podatke o igračima.' : s.status === 'waiting' ? 'Čekam da League klijent prijavi sve igrače…' : 'Učitavam statistike igrača…';
    return (
      <div className={cx('flex flex-col gap-2 rounded-xl p-4', DT.card, DT.border)}>
        {head()}
        <p className="flex items-center gap-2 text-[12.5px] text-ink-muted">
          {s.status === 'loading' || s.status === 'waiting' ? <Loader2 size={14} className="animate-spin" /> : <AlertTriangle size={14} />} {msg}
        </p>
      </div>
    );
  }

  return (
    <div className={cx('flex flex-col gap-3 rounded-xl p-4', DT.card, DT.border)}>
      {head(
        <span className="text-[11.5px] text-ink-muted">
          {r.phase === 'champ_select' ? 'Champion select' : 'Loading ekran'}
          {r.partial && ' · dio podataka nedostaje'}
          {(s.status === 'loading' || s.status === 'waiting') && <Loader2 size={12} className="ml-1.5 inline animate-spin" />}
        </span>,
      )}
      <div className="grid grid-cols-1 gap-3 min-[1150px]:grid-cols-2">
        <Team title="Tvoj tim" players={r.my_team} enemy={false} />
        <Team title="Protivnici" players={r.enemy_team} enemy />
      </div>
      <Advice lines={r.advice} source={r.advice_source} />
    </div>
  );
}
