/**
 * v2.9.0 survival signal: how hard YOU are being hit, from real Live Client data only.
 *  - HP: activePlayer.championStats.currentHealth / maxHealth, sampled every second by the overlay.
 *    The API has no "damage taken" field, so the loss is the drop of current HP between samples
 *    (regeneration and heals hide part of it, so this never over-counts).
 *  - Deaths: ChampionKill events (killer + assisters) where you are the victim.
 * No guessing: with no samples and no deaths the pressure is 0.
 */

export interface HpSample {
  t: number;
  hp: number;
  max: number;
}

export interface SurvivalTracker {
  samples: HpSample[];
  lastT: number;
}

export const newSurvivalTracker = (): SurvivalTracker => ({ samples: [], lastT: -1 });

/** Seconds of HP history kept. */
export const HISTORY_S = 60;
/** Window of one "burst": the biggest HP drop inside any 10 s. */
export const BURST_WINDOW_S = 10;
/** Deaths that still count. */
export const DEATH_WINDOW_S = 300;

/** Feed one sample (idempotent for the same game second; a clock that goes back = new game). */
export function observeHp(tr: SurvivalTracker, t: number, hp: number | undefined, max: number | undefined, dead: boolean): void {
  if (t < tr.lastT - 5) {
    tr.samples = [];
    tr.lastT = -1;
  }
  if (t <= tr.lastT) return;
  tr.lastT = t;
  if (dead || hp === undefined || !max || max <= 0) {
    // Dead / no stats: break the series so a respawn (full HP) is not read as a heal-then-drop.
    tr.samples = [];
    return;
  }
  tr.samples.push({ t, hp: Math.max(0, hp), max });
  while (tr.samples.length && tr.samples[0].t < t - HISTORY_S) tr.samples.shift();
}

/** Biggest share of max HP lost inside any BURST_WINDOW_S window of the kept history (0..1). */
export function burstLoss(samples: HpSample[]): number {
  let best = 0;
  for (let i = 0; i < samples.length; i++) {
    const start = samples[i];
    for (let j = i + 1; j < samples.length && samples[j].t - start.t <= BURST_WINDOW_S; j++) {
      const loss = (start.hp - samples[j].hp) / start.max;
      if (loss > best) best = loss;
    }
  }
  return Math.min(1, Math.max(0, best));
}

/** HP lost in the last BURST_WINDOW_S seconds (0..1). */
export function recentLoss(samples: HpSample[]): number {
  if (!samples.length) return 0;
  const last = samples[samples.length - 1];
  const inWindow = samples.filter((s) => s.t >= last.t - BURST_WINDOW_S);
  const peak = Math.max(...inWindow.map((s) => s.hp));
  return Math.min(1, Math.max(0, (peak - last.hp) / last.max));
}

export interface MyDeath {
  time: number;
  /** Enemy champions credited (killer first, then assisters). */
  by: { champion: string; ap: number; burst: boolean }[];
}

export interface Survival {
  /** 0..1, how much survival should weigh on the next item. */
  pressure: number;
  /** Share of the pressure that is magic damage (0..1). */
  apFrac: number;
  /** Killed by burst / assassin champions. */
  burst: boolean;
  deaths: number;
  /** Enemy champions behind the recent deaths, most credited first. */
  killers: string[];
  /** Biggest HP loss inside 10 s in the last minute (0..1). */
  burstLoss: number;
  hpPct: number | null;
}

const DEATH_PART = [0, 0.45, 0.75, 1];

/**
 * Pressure = the strongest of three real signals:
 *  - deaths in the last 5 minutes: 1 -> 0.45, 2 -> 0.75, 3+ -> 1;
 *  - burst: losing 25% of max HP in 10 s is normal trading (0), 70% or more is full (1);
 *  - right now: under 35% HP after losing 20%+ in the last 10 s -> 0.6.
 * Damage type: from the champions that killed you (their profile's magic share), else the
 * `fallbackApFrac` (enemy team's power-weighted magic share).
 */
export function survivalOf(tr: SurvivalTracker, t: number, deaths: MyDeath[], fallbackApFrac: number): Survival {
  const recent = deaths.filter((d) => d.time <= t && d.time >= t - DEATH_WINDOW_S);
  const dPart = DEATH_PART[Math.min(3, recent.length)];
  const loss = burstLoss(tr.samples);
  const bPart = Math.min(1, Math.max(0, (loss - 0.25) / 0.45));
  const last = tr.samples[tr.samples.length - 1];
  const hpPct = last ? last.hp / last.max : null;
  const nowPart = hpPct !== null && hpPct < 0.35 && recentLoss(tr.samples) >= 0.2 ? 0.6 : 0;
  const pressure = Math.round(Math.max(dPart, bPart, nowPart) * 1000) / 1000;

  const credit = new Map<string, { n: number; ap: number; burst: boolean }>();
  for (const d of recent)
    d.by.forEach((b, i) => {
      const c = credit.get(b.champion) ?? { n: 0, ap: b.ap, burst: b.burst };
      c.n += i === 0 ? 1 : 0.5; // the killer counts fully, an assister half
      credit.set(b.champion, c);
    });
  const total = [...credit.values()].reduce((s, c) => s + c.n, 0);
  const apFrac = total > 0 ? [...credit.values()].reduce((s, c) => s + c.ap * c.n, 0) / total : fallbackApFrac;
  const burst = total > 0 && [...credit.values()].reduce((s, c) => s + (c.burst ? c.n : 0), 0) / total >= 0.5;
  const killers = [...credit.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).map(([k]) => k);
  return { pressure, apFrac: Math.round(apFrac * 1000) / 1000, burst, deaths: recent.length, killers, burstLoss: Math.round(loss * 1000) / 1000, hpPct };
}
