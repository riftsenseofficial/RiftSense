import { listen } from '@tauri-apps/api/event';
import { Crosshair, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { computeTeamBalance } from '../../engine/draftEngine';
import { useDDragon } from '../../hooks/useDDragon';
import { useLiveGame } from '../../hooks/useLiveGame';
import { cx } from '../../lib/cx';
import { isTauri } from '../../lib/tauri';
import type { PlayerScout, ScoutingReport } from '../../scouting/api';
import { ALLY_BADGE_CLS, BADGE_CLS, PREMADE_CLS, POS_LABEL, championLine, pct, playerName, rankLabel } from '../../scouting/format';
import { MOCK_SCOUTING } from '../../scouting/mock';
import { useScouting } from '../../scouting/store';
import { useOverlayInfo } from '../useOverlayFeed';

function Mini({ p, enemy }: { p: PlayerScout; enemy: boolean }) {
  const dd = useDDragon();
  const champ = p.champion_id ? dd.champion(p.champion_id) : undefined;
  const cls = enemy ? BADGE_CLS : ALLY_BADGE_CLS;
  return (
    <div className={cx('flex min-w-0 flex-col gap-0.5 rounded-lg border bg-obsidian/60 px-2 py-1.5', p.is_me ? 'border-brand-accent' : 'border-line')}>
      <div className="flex items-center gap-1.5">
        {champ?.iconUrl ? (
          <img src={champ.iconUrl} alt={champ.name} className="h-6 w-6 shrink-0 rounded-full border border-line-strong" />
        ) : (
          <span className="h-6 w-6 shrink-0 rounded-full border border-line bg-obsidian-raised" />
        )}
        <div className="min-w-0">
          <p className="truncate text-[11.5px] font-bold leading-tight text-ink">{playerName(p)}</p>
          <p className="truncate text-[10px] leading-tight text-ink-muted">{p.position ? `${POS_LABEL[p.position]} · ` : ''}{rankLabel(p)}</p>
        </div>
      </div>
      <p className="num truncate text-[10.5px] text-ink-body">WR {pct(p.winrate)} · {championLine(p)}</p>
      {p.badges.length > 0 && (
        <div className="flex flex-wrap gap-0.5">
          {p.badges.slice(0, 2).map((b) => (
            <span key={b.id} className={cx('truncate rounded-full border px-1.5 text-[9.5px] font-semibold', b.id === 'premade' ? PREMADE_CLS : cls[b.tone])}>{b.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ players, enemy }: { players: PlayerScout[]; enemy: boolean }) {
  return (
    <div className="grid grid-cols-5 gap-1.5">
      {players.slice(0, 5).map((p, i) => <Mini key={`${p.riot_id ?? p.champion_id ?? 'x'}-${i}`} p={p} enemy={enemy} />)}
    </div>
  );
}

/** AD / AP split of one team, from the champions' damage profiles (same numbers as Live Draft). */
function DamageSplit({ players, label, tone }: { players: PlayerScout[]; label: string; tone: string }) {
  const dd = useDDragon();
  const ids = players.map((p) => p.champion_id ?? 0).filter((id) => id > 0);
  const b = useMemo(() => (dd.ready && ids.length ? computeTeamBalance(ids, dd) : null), [dd, ids.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b || !b.picked) return null;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className={cx('shrink-0 text-[10.5px] font-semibold', tone)}>{label}</span>
      <div className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-obsidian-raised">
        <div className="h-full bg-[#F97316]" style={{ width: `${b.adPercent}%` }} />
        <div className="h-full bg-[#60A5FA]" style={{ width: `${b.apPercent}%` }} />
        <div className="h-full bg-white/70" style={{ width: `${b.truePercent}%` }} />
      </div>
      <span className="num shrink-0 text-[10.5px] text-ink-body">
        <span className="text-[#FDBA74]">AD {b.adPercent}%</span> · <span className="text-[#93C5FD]">AP {b.apPercent}%</span>
      </span>
    </div>
  );
}

function Hud({ r, sample }: { r: ScoutingReport; sample: boolean }) {
  // On the HUD: the jungle call first, then the lane / threat call.
  const order = ['jungle', 'lane', 'watch', 'weak_link', 'ally'];
  const lines = [...r.advice].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).slice(0, 2);
  return (
    <div className="glass-hud flex w-[900px] max-w-[calc(100vw-48px)] flex-col gap-2 rounded-xl px-3 py-2.5">
      <div className="flex items-center gap-2">
        <p className="font-display text-[13px] font-bold text-ink">Pre-Game Scouting</p>
        {sample && <span className="rounded-full border border-status-warning/40 bg-status-warning/10 px-2 text-[10px] font-semibold text-status-warning-text">Primjer</span>}
        {r.partial && <span className="text-[10.5px] text-ink-muted">· dio podataka nedostaje</span>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <DamageSplit players={r.enemy_team} label="Protivnici" tone="text-status-danger-text" />
        <DamageSplit players={r.my_team} label="Tvoj tim" tone="text-status-success-text" />
      </div>
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-status-danger-text">Protivnici</p>
      <Row players={r.enemy_team} enemy />
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-status-success-text">Tvoj tim</p>
      <Row players={r.my_team} enemy={false} />
      {lines.map((a, i) => (
        <div key={`${a.kind}-${i}`} className="flex items-start gap-2 rounded-lg bg-obsidian/60 px-2.5 py-1.5">
          {a.kind === 'jungle' ? <Crosshair size={14} className="mt-0.5 shrink-0 text-brand-accent" /> : <Sparkles size={14} className="mt-0.5 shrink-0 text-brand-accent" />}
          <p className="text-[11.5px] text-ink-body"><span className="font-bold text-ink">{a.title}: </span>{a.text}</p>
        </div>
      ))}
    </div>
  );
}

/** "Quick look" hotkey (scouting:peek): shows the panel for PEEK_MS in game, a 2nd press hides it. */
const PEEK_MS = 10_000;
function usePeek(): boolean {
  const [until, setUntil] = useState(0);
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | null = null;
    let alive = true;
    void listen<{ id: string }>('overlay:module-hotkey', (e) => {
      if (e.payload.id === 'scouting:peek') setUntil((u) => (u > Date.now() ? 0 : Date.now() + PEEK_MS));
    }).then((u) => {
      if (alive) un = u;
      else u();
    });
    return () => {
      alive = false;
      un?.();
    };
  }, []);
  useEffect(() => {
    if (!until) return;
    const id = window.setTimeout(() => setUntil(0), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(id);
  }, [until]);
  return until > Date.now();
}

/**
 * Overlay module "Pre-Game Scouting" (module id 'tactical-loading'). Reads the report the main window
 * saved (scouting/store). Visible ONLY on the loading screen (no Live Client data yet, or
 * gameTime 0): the moment the match starts (gameTime > 0) it hides by itself. In game it comes
 * back for a quick look with the "scouting:peek" hotkey, or while the overlay is interactive
 * (Alt+O). `preview` = sample lobby for the test button.
 */
export default function PreGameScoutingWidget({ preview = false }: { preview?: boolean }) {
  const s = useScouting();
  const live = useLiveGame();
  const info = useOverlayInfo();
  const peek = usePeek();
  if (preview) return <Hud r={s.report?.phase === 'loading' ? s.report : MOCK_SCOUTING} sample={s.report?.phase !== 'loading'} />;
  const r = s.report;
  if (!r || r.phase !== 'loading' || !r.enemy_team.length) return null;
  const started = (live.game?.gameTime ?? 0) > 0;
  if (started && info.clickThrough && !peek) return null;
  return <Hud r={r} sample={false} />;
}
