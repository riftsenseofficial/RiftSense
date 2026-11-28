import { Crosshair, Sparkles } from 'lucide-react';
import { useDDragon } from '../../hooks/useDDragon';
import { useLiveGame } from '../../hooks/useLiveGame';
import { cx } from '../../lib/cx';
import type { PlayerScout, ScoutingReport } from '../../scouting/api';
import { ALLY_BADGE_CLS, BADGE_CLS, POS_LABEL, championLine, pct, playerName, rankLabel } from '../../scouting/format';
import { MOCK_SCOUTING } from '../../scouting/mock';
import { useScouting } from '../../scouting/store';
import { useOverlayInfo } from '../useOverlayFeed';

/** The HUD shows scouting on the loading screen and the first part of the game, then gets out of the way. */
const SHOW_UNTIL_GAME_TIME = 90;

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
            <span key={b.id} className={cx('truncate rounded-full border px-1.5 text-[9.5px] font-semibold', cls[b.tone])}>{b.label}</span>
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

/**
 * Overlay module "Pre-Game Scouting" (module id 'tactical-loading'). Reads the report the main window
 * saved (scouting/store). Visible on the loading screen and the first 90 s of the game, and again
 * whenever the overlay is made interactive (Alt+O). `preview` = sample lobby for the test button.
 */
export default function PreGameScoutingWidget({ preview = false }: { preview?: boolean }) {
  const s = useScouting();
  const live = useLiveGame();
  const info = useOverlayInfo();
  if (preview) return <Hud r={s.report?.phase === 'loading' ? s.report : MOCK_SCOUTING} sample={s.report?.phase !== 'loading'} />;
  const r = s.report;
  if (!r || r.phase !== 'loading' || !r.enemy_team.length) return null;
  const gameTime = live.game?.gameTime ?? 0;
  if (gameTime > SHOW_UNTIL_GAME_TIME && info.clickThrough) return null;
  return <Hud r={r} sample={false} />;
}
