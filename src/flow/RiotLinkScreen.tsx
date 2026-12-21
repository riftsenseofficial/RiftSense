import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useLcu } from '../context/LcuContext';
import { GAME_META, GameBadge, RsIcon } from '../components/brand/RsIcons';
import type { GameId } from '../types';
import FlowChrome from './FlowChrome';
import { REGIONS, RIOT_ID_RE, linkRiotAccount, normRiotId, type Region } from './clientFlow';

/**
 * Step 3: link the Riot account for the chosen game. League of Legends and TFT can take the
 * account straight from the running League client; any game can take a typed Riot ID (Name#TAG)
 * and region. The link is per game, so each game asks for it once.
 */

type RiotGame = 'lol' | 'valorant' | 'tft';

const COPY: Record<RiotGame, { intro: string; perks: string[]; region: Region }> = {
  lol: {
    intro: 'Link the Riot account you play League of Legends with. You get your rank, match history and recommendations made for your champion pool.',
    perks: ['Rank, LP and match history', 'Live draft with picks for your champions', 'Builds and runes that fit your style', 'Post-match review with concrete tips'],
    region: 'EUNE',
  },
  valorant: {
    intro: 'Link the Riot account you play VALORANT with. You get your rank, statistics per agent and map, and a comparison with players of your region.',
    perks: ['Rank, RR and match history', 'Statistics per agent and per map', 'Accuracy: headshot %, ADR and K/D', 'Your place on your region’s leaderboard'],
    region: 'EU',
  },
  tft: {
    intro: 'Link the Riot account you play TFT with. You get your rank, placements and the comps that work best for you.',
    perks: ['Rank, LP and placement per match', 'Your best comps', 'Augments and items that get you top 4', 'Meta changes per patch'],
    region: 'EUNE',
  },
};

/** League client platform -> region of the picker. */
const PLATFORM_REGION: Record<string, Region> = { EUN1: 'EUNE', EUW1: 'EUW', NA1: 'NA', TR1: 'TR', KR: 'KR' };

export default function RiotLinkScreen({ game, userId, user, onBack, onLinked }: {
  game: RiotGame;
  userId: string | null;
  user: string | null;
  onBack: () => void;
  onLinked: () => void;
}) {
  const g = GAME_META[game];
  const copy = COPY[game];
  const { status, summoner } = useLcu();
  const fromClient = game !== 'valorant' && status === 'connected' && summoner?.gameName && summoner.tagLine
    ? `${summoner.gameName}#${summoner.tagLine}`
    : null;
  const [riotId, setRiotId] = useState('');
  const [region, setRegion] = useState<Region>(copy.region);
  const [busy, setBusy] = useState<'client' | 'manual' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const linkFromClient = async () => {
    if (!fromClient || busy) return;
    setBusy('client');
    const platform = (summoner as { platformId?: string } | null)?.platformId?.toUpperCase();
    await linkRiotAccount(userId, game, fromClient, (platform && PLATFORM_REGION[platform]) || region, 'client');
    setBusy(null);
    onLinked();
  };

  const linkManual = async () => {
    if (busy) return;
    const id = normRiotId(riotId);
    if (!RIOT_ID_RE.test(id)) {
      setError('Enter your Riot ID as Name#TAG, for example Faker#KR1.');
      return;
    }
    setError(null);
    setBusy('manual');
    await linkRiotAccount(userId, game, id, region, 'manual');
    setBusy(null);
    onLinked();
  };

  const primary = game === 'valorant'
    ? null
    : (
      <button
        type="button"
        onClick={() => void linkFromClient()}
        disabled={!fromClient || busy !== null}
        className="flex h-14 items-center justify-center gap-3 rounded-xl text-[15px] font-bold transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55"
        style={{ background: g.accent, color: g.onAccent, boxShadow: `0 12px 30px -10px ${g.accent}` }}
      >
        {busy === 'client' ? <Loader2 size={20} className="animate-spin" /> : <RsIcon.link size={20} />}
        {fromClient ? (
          <span>
            Link <span data-no-i18n>{fromClient}</span> from the League client
          </span>
        ) : (
          'Start the League client to link automatically'
        )}
      </button>
    );

  return (
    <FlowChrome step={3} user={user}>
      <main className="flex min-h-full gap-10 px-[clamp(24px,5vw,80px)] pb-10 pt-14">
        <section className="flex w-full max-w-[620px] flex-col gap-6">
          <button type="button" onClick={onBack} className="flex items-center gap-2 self-start text-[13px] font-semibold text-ink-muted transition hover:text-ink">
            <RsIcon.arrowLeft size={16} />
            Change game
          </button>
          <div className="flex items-center gap-3 self-start rounded-xl border border-line bg-obsidian-card py-2 pl-2 pr-3.5">
            <GameBadge game={game} size={36} />
            <span className="flex flex-col">
              <span className="text-[11px] font-semibold tracking-[0.08em] text-ink-muted">SELECTED GAME</span>
              <span data-no-i18n className="text-[14px] font-bold">{g.name}</span>
            </span>
          </div>
          <div className="flex flex-col gap-3">
            <span className="text-[12px] font-bold tracking-[0.14em] text-[#B6A6FF]">STEP 3 OF 3</span>
            <h1 className="m-0 text-[40px] font-extrabold tracking-[0.02em]">LINK YOUR RIOT ACCOUNT</h1>
            <p className="m-0 max-w-[560px] text-[15px] leading-[1.55] text-ink-muted">{copy.intro}</p>
          </div>

          {primary}
          {primary && (
            <div className="flex items-center gap-4 text-[13px] text-ink-muted">
              <i className="h-px flex-1 bg-line" />
              or enter your Riot ID
              <i className="h-px flex-1 bg-line" />
            </div>
          )}

          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void linkManual();
            }}
          >
            <div className="flex min-w-[220px] flex-1 flex-col gap-2">
              <label htmlFor="rs-riot-id" className="text-[13px] font-medium text-ink-muted">Riot ID</label>
              <input id="rs-riot-id" value={riotId} onChange={(e) => setRiotId(e.target.value)} placeholder="Name#Tag" autoComplete="off" spellCheck={false}
                className="h-[50px] rounded-[10px] border border-line bg-obsidian-raised px-4 text-[14px] font-medium text-ink outline-none transition placeholder:text-[#7E7B9C] focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/40" />
            </div>
            <div className="flex w-[130px] flex-col gap-2">
              <label htmlFor="rs-region" className="text-[13px] font-medium text-ink-muted">Region</label>
              <select id="rs-region" value={region} onChange={(e) => setRegion(e.target.value as Region)}
                className="h-[50px] rounded-[10px] border border-line bg-obsidian-raised px-3 text-[14px] font-semibold text-ink outline-none focus:border-brand-primary">
                {REGIONS[game].map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <button type="submit" disabled={busy !== null}
              className="flex h-[50px] items-center gap-2 rounded-[10px] px-[22px] text-[14px] font-bold transition disabled:opacity-60"
              style={game === 'valorant'
                ? { background: g.accent, color: g.onAccent }
                : { background: '#1E1C36', border: '1px solid #3A3758', color: '#FFFFFF' }}
            >
              {busy === 'manual' && <Loader2 size={16} className="animate-spin" />}
              Link
            </button>
          </form>
          {error && <p role="alert" className="m-0 text-[13px] text-status-danger-text">{error}</p>}

          <p className="m-0 flex items-start gap-2.5 text-[13px] leading-normal text-ink-muted">
            <RsIcon.shield className="mt-px shrink-0 text-status-success" />
            RiftSense never asks for your Riot password. You can change the linked account any time from the dashboard.
          </p>
        </section>

        <aside
          className="relative hidden min-h-[620px] flex-1 overflow-hidden rounded-3xl border border-line min-[1100px]:block"
          style={{ background: `linear-gradient(160deg, ${g.accent} 0%, ${g.accent}40 38%, #16152A 78%)` }}
        >
          <span aria-hidden data-no-i18n className="absolute -right-5 -top-10 text-[220px] font-black tracking-[-0.03em] text-white/[0.09]">{g.short}</span>
          <div aria-hidden className="absolute left-[40%] top-[60px] h-[340px] w-[340px] rounded-full border border-white/[0.16]" />
          <div aria-hidden className="absolute left-[52%] top-[140px] h-[180px] w-[180px] rounded-full border border-white/[0.12]" />
          <div className="absolute inset-x-10 bottom-10 flex flex-col gap-[18px]">
            <span className="text-[12px] font-bold tracking-[0.14em] text-white/75">WHAT YOU GET</span>
            <span className="text-[26px] font-extrabold leading-[1.2]">
              Your <span data-no-i18n>{g.name}</span> space in the RiftSense client
            </span>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {copy.perks.map((p) => (
                <li key={p} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[rgba(14,13,25,0.55)] px-4 py-3.5 text-[14px] font-medium">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-status-success/15 text-status-success">
                    <RsIcon.check size={13} strokeWidth={3} />
                  </span>
                  {p}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </main>
    </FlowChrome>
  );
}
