import { PROFILES, deriveProfile } from './profiles';
import { poolReason, type PoolEntry } from './championPool';
import type {
  BanSuggestion,
  DraftAnalysis,
  DraftDD,
  DraftSession,
  EnemyTraits,
  LaneOpponent,
  MatchupContext,
  Rating,
  Recommendation,
  Role,
  TacticalProfile,
  TeamBalance,
  TraitScore,
} from './types';
import { ROLE_LABEL, ROLES } from './types';

/** Thresholds on the 1-5 team average. */
const LOW_BELOW = 2.4;
const HIGH_FROM = 3.4;

export function rate(value: number): Rating {
  return value < LOW_BELOW ? 'Low' : value >= HIGH_FROM ? 'High' : 'Good';
}

/** Curated profile if we have one, otherwise one derived from Data Dragon tags. */
export function profileOf(dd: DraftDD, championId: number): TacticalProfile | undefined {
  const champ = dd.champion(championId);
  if (!champ) return undefined;
  return PROFILES[champ.id] ?? deriveProfile(champ.tags, champ.id);
}

const trait = (values: number[]): TraitScore => {
  const value = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  return { value: Math.round(value * 10) / 10, rating: values.length ? rate(value) : 'Low' };
};

/** Damage split and trait ratings for any set of picked champions (ids of 0 are ignored). */
export function computeTeamBalance(championIds: number[], dd: DraftDD): TeamBalance {
  const profiles = championIds
    .filter((id) => id > 0)
    .map((id) => profileOf(dd, id))
    .filter((p): p is TacticalProfile => Boolean(p));

  const n = profiles.length;
  const avg = (i: 0 | 1 | 2) => (n ? profiles.reduce((s, p) => s + p.dmg[i], 0) / n : 0);
  const ap = Math.round(avg(1));
  const tru = Math.round(avg(2));
  return {
    picked: n,
    adPercent: n ? Math.max(0, 100 - ap - tru) : 0,
    apPercent: ap,
    truePercent: tru,
    engage: trait(profiles.map((p) => p.engage)),
    frontline: trait(profiles.map((p) => p.frontline)),
    waveclear: trait(profiles.map((p) => p.waveclear)),
    scaling: trait(profiles.map((p) => p.scaling)),
  };
}

// ---------------------------------------------------------------- session helpers

const shownId = (p: { championId: number; hoveredChampionId: number }) => p.championId || p.hoveredChampionId;

function enemyTraits(profiles: TacticalProfile[], balance: TeamBalance): EnemyTraits {
  const count = (f: TacticalProfile['flags'][number]) => profiles.filter((p) => p.flags.includes(f)).length;
  return {
    dive: balance.picked >= 2 && (balance.engage.value >= 3.2 || count('dive') >= 2),
    poke: count('poke') >= 2,
    apHeavy: balance.picked >= 2 && balance.apPercent >= 55,
    adHeavy: balance.picked >= 2 && balance.adPercent >= 65,
    healCount: count('heal'),
    tankCount: count('tank'),
    burstCount: count('burst'),
    ccCount: count('cc'),
  };
}

function findLaneOpponent(
  enemies: { id: number; position: string }[],
  dd: DraftDD,
  role: Role,
): LaneOpponent | null {
  const candidates = enemies
    .map((e) => ({ e, champ: dd.champion(e.id), profile: profileOf(dd, e.id) }))
    .filter((x): x is { e: { id: number; position: string }; champ: NonNullable<typeof x.champ>; profile: TacticalProfile } =>
      Boolean(x.champ && x.profile),
    );
  // Exact position when the client tells us (custom games / simulator). Otherwise ranked hides
  // enemy positions, and "first enemy who CAN play my role" picked e.g. a mid Yasuo as the top
  // laner over a pure-top Malphite. Instead give every enemy a different role so the whole team
  // fits best (exact position > main role > secondary role), then take whoever landed in mine.
  const exact = candidates.find((c) => c.e.position === role);
  const hit = exact ?? assignRoles(candidates).get(role);
  return hit
    ? { championId: hit.e.id, slug: hit.champ.id, name: hit.champ.name, profile: hit.profile }
    : null;
}

/** How well a champion fits a role: exact client position, then its curated role order. 0 = doesn't play it. */
function roleFit(c: { e: { position: string }; profile: TacticalProfile }, r: Role): number {
  if (c.e.position === r) return 100;
  // No curated entry (roles unknown): only the archetypes that clearly belong to one lane count.
  if (c.profile.roles.length === 0) {
    const a = c.profile.arch;
    return (a === 'marksman' && r === 'BOTTOM') || ((a === 'enchanter' || a === 'engageSupport') && r === 'UTILITY') ? 1 : 0;
  }
  const i = c.profile.roles.indexOf(r);
  return i < 0 ? 0 : i === 0 ? 6 : i === 1 ? 4 : 2;
}

/** Best one-champion-per-role assignment (at most 5 enemies, so trying every order is cheap). */
function assignRoles<T extends { e: { position: string }; profile: TacticalProfile }>(cands: T[]): Map<Role, T> {
  const list = cands.slice(0, 5);
  let best = new Map<Role, T>();
  let bestScore = -1;
  const used = new Set<Role>();
  const current = new Map<Role, T>();
  const walk = (i: number, score: number) => {
    if (i === list.length) {
      if (score > bestScore) {
        bestScore = score;
        best = new Map(current);
      }
      return;
    }
    const c = list[i]!;
    for (const r of ROLES) {
      if (used.has(r)) continue;
      const fit = roleFit(c, r);
      used.add(r);
      if (fit > 0) current.set(r, c);
      walk(i + 1, score + fit);
      if (fit > 0) current.delete(r);
      used.delete(r);
    }
  };
  walk(0, 0);
  return best;
}

// ---------------------------------------------------------------- recommendations

interface Needs {
  ad: boolean;
  ap: boolean;
  frontline: boolean;
  engage: boolean;
  waveclear: boolean;
  scaling: boolean;
}

function computeNeeds(b: TeamBalance): Needs {
  const some = b.picked >= 1;
  return {
    ad: some && b.adPercent < 25,
    ap: some && b.apPercent < 25,
    frontline: b.picked >= 2 && b.frontline.value < LOW_BELOW,
    engage: b.picked >= 2 && b.engage.value < LOW_BELOW,
    waveclear: b.picked >= 2 && b.waveclear.value < LOW_BELOW,
    scaling: b.picked >= 2 && b.scaling.value < LOW_BELOW,
  };
}

const needLabels = (n: Needs): string[] =>
  [
    n.ap && 'AP damage',
    n.ad && 'AD damage',
    n.frontline && 'frontline',
    n.engage && 'engage',
    n.waveclear && 'waveclear',
    n.scaling && 'scaling',
  ].filter((x): x is string => Boolean(x));

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const joinAnd = (parts: string[]) => (parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

interface Ctx {
  dd: DraftDD;
  role: Role;
  needs: Needs;
  allies: { slug: string; name: string }[];
  enemies: { slug: string; name: string; profile: TacticalProfile }[];
  laneSlug: string | null;
  traits: EnemyTraits;
}

function scoreCandidate(slug: string, name: string, p: TacticalProfile, c: Ctx) {
  let score = 40 + p.power * 3;
  const needHits: string[] = [];
  let counterClause = '';
  let compClause = '';
  let synergyClause = '';

  // 1) What the ally team is missing
  if (c.needs.ap && p.dmg[1] >= 50) { score += 24 * (p.dmg[1] / 100); needHits.push('AP damage'); }
  if (c.needs.ad && p.dmg[0] >= 50) { score += 24 * (p.dmg[0] / 100); needHits.push('AD damage'); }
  if (c.needs.frontline && p.frontline >= 3) { score += 14 * ((p.frontline - 2) / 3); needHits.push('frontline'); }
  if (c.needs.engage && p.engage >= 3) { score += 12 * ((p.engage - 2) / 3); needHits.push('engage'); }
  if (c.needs.waveclear && p.waveclear >= 3) { score += 6 * ((p.waveclear - 2) / 3); needHits.push('waveclear'); }
  if (c.needs.scaling && p.scaling >= 3) { score += 6 * ((p.scaling - 2) / 3); needHits.push('scaling'); }

  // 2) Matchups against enemy picks that are already visible
  const countered: string[] = [];
  for (const e of c.enemies) {
    const isLane = e.slug === c.laneSlug;
    if (p.counters.includes(e.slug)) { score += isLane ? 22 : 14; countered.push(e.name); }
    if (e.profile.counters.includes(slug)) score -= isLane ? 20 : 12;
  }
  if (countered.length) counterClause = `${name} counters ${joinAnd(countered.slice(0, 2))}`;

  // 3) Comp-level fit
  if (c.traits.dive && (p.frontline >= 4 || p.flags.includes('peel') || p.flags.includes('cc'))) {
    score += 8; compClause = `${name} holds up against their heavy dive comp`;
  } else if (c.traits.poke && (p.flags.includes('heal') || p.engage >= 4 || p.frontline >= 4)) {
    score += 8; compClause = `${name} can close the gap on their poke comp`;
  } else if (c.traits.apHeavy && p.flags.includes('tank')) {
    score += 6; compClause = `${name} stands up to their AP-heavy lineup`;
  } else if (c.traits.adHeavy && p.flags.includes('tank')) {
    score += 6; compClause = `${name} stands up to their AD-heavy lineup`;
  }

  // 4) Synergy with allies
  const syn = c.allies.filter((a) => p.synergies.includes(a.slug));
  if (syn.length) { score += Math.min(10, syn.length * 6); synergyClause = `${name} pairs well with ${syn[0]?.name ?? 'your team'}`; }

  // Compress so strong matches separate instead of all piling up at the cap.
  const fit = Math.round(clamp(42 + (score - 42) * 0.8, 40, 97));
  const clauses: string[] = [];
  if (needHits.length) clauses.push(`your team lacks ${joinAnd(needHits.slice(0, 2))}`);
  const second = counterClause || compClause || synergyClause;
  if (second) clauses.push(second);

  const explanation = clauses.length
    ? `Pick ${name} — ${clauses.join(', and ')}.`
    : `Pick ${name} — a solid, flexible ${ROLE_LABEL[c.role].toLowerCase()} option for this draft.`;

  return { fit, explanation };
}

/** Fit points per percentage point of your own (Bayes) win rate above 50 %. */
const POOL_WR_WEIGHT = 2;

/**
 * v2.11.0: with `pool` (your eligible champions for this role, from your own games) only those can
 * be suggested, ranked by draft fit plus your own win rate on them. `null` = your history is not
 * known (no client / still loading): no pick suggestions at all, never meta picks you don't play.
 * `undefined` keeps the old meta behaviour (tests and tools only).
 */
function recommend(c: Ctx, excluded: Set<number>, pool?: PoolEntry[] | null): Recommendation[] {
  if (pool === null) return [];
  if (pool) {
    const out: Recommendation[] = [];
    for (const e of pool) {
      const champ = c.dd.champion(e.championId);
      const p = champ ? PROFILES[champ.id] ?? deriveProfile(champ.tags, champ.id) : undefined;
      if (!champ || !p || excluded.has(champ.key)) continue;
      const { fit, explanation } = scoreCandidate(champ.id, champ.name, p, c);
      const personalFit = Math.round(clamp(fit + (e.shrunkWr - 50) * POOL_WR_WEIGHT, 30, 99));
      const why = explanation.replace(/^Pick (.+?) — /, '').replace(/\.$/, '');
      out.push({
        championId: champ.key,
        slug: champ.id,
        name: champ.name,
        fitScore: personalFit,
        estimatedWinrate: e.shrunkWr,
        explanation: `Pick ${champ.name} — ${poolReason(e)}; ${why}.`,
        personal: { games: e.games, wins: e.wins, wr: e.wr, shrunkWr: e.shrunkWr },
      });
    }
    return out.sort((a, b) => b.fitScore - a.fitScore || a.name.localeCompare(b.name)).slice(0, 3);
  }
  const out: Recommendation[] = [];
  for (const champ of c.dd.allChampions()) {
    const p = PROFILES[champ.id];
    if (!p || !p.roles.includes(c.role) || excluded.has(champ.key)) continue;
    const { fit, explanation } = scoreCandidate(champ.id, champ.name, p, c);
    out.push({
      championId: champ.key,
      slug: champ.id,
      name: champ.name,
      fitScore: fit,
      estimatedWinrate: Math.round(clamp(50 + (fit - 60) * 0.1, 47.5, 56) * 10) / 10,
      explanation,
    });
  }
  return out.sort((a, b) => b.fitScore - a.fitScore || a.name.localeCompare(b.name)).slice(0, 3);
}

// ---------------------------------------------------------------- bans

function suggestBans(
  c: Ctx,
  excluded: Set<number>,
  topPicks: Recommendation[],
  userPick: { slug: string; name: string } | null,
): BanSuggestion[] {
  const out: BanSuggestion[] = [];
  const ours = new Set(topPicks.map((r) => r.championId)); // never suggest banning our own candidates
  for (const champ of c.dd.allChampions()) {
    const p = PROFILES[champ.id];
    if (!p || !p.roles.includes(c.role) || excluded.has(champ.key) || ours.has(champ.key)) continue;

    const hitsUser = userPick !== null && p.counters.includes(userPick.slug);
    const hitPicks = topPicks.filter((r) => p.counters.includes(r.slug));
    let threat = 35 + p.power * 7 + hitPicks.length * 12 + (hitsUser ? 14 : 0);
    threat = Math.round(clamp(threat, 40, 96));

    let reason: string;
    if (hitsUser && userPick) reason = `Counters your ${userPick.name}`;
    else if (hitPicks.length) reason = `Counters your top picks (${joinAnd(hitPicks.map((r) => r.name))})`;
    else if (p.flags.includes('burst')) reason = `High-burst ${ROLE_LABEL[c.role].toLowerCase()} threat`;
    else if (p.flags.includes('cc')) reason = `Hard crowd control in ${ROLE_LABEL[c.role].toLowerCase()}`;
    else reason = `High-impact ${ROLE_LABEL[c.role].toLowerCase()} pick`;

    out.push({ championId: champ.key, slug: champ.id, name: champ.name, threat, reason });
  }
  return out.sort((a, b) => b.threat - a.threat || a.name.localeCompare(b.name)).slice(0, 3);
}

// ---------------------------------------------------------------- public API

/**
 * Real-time draft analysis for the user's role.
 *
 * The user's own slot is deliberately left OUT of the "what does the team need" maths, so the
 * recommendations don't shift while they hover different champions.
 */
export function analyzeDraft(session: DraftSession, dd: DraftDD, userRole: Role, pool?: PoolEntry[] | null): DraftAnalysis {
  const me = session.myTeam.find((p) => p.isLocal);
  const allyIds = session.myTeam.filter((p) => !p.isLocal).map(shownId).filter((id) => id > 0);
  const enemyRaw = session.theirTeam
    .map((p) => ({ id: shownId(p), position: p.assignedPosition }))
    .filter((e) => e.id > 0);

  const teamWithoutUser = computeTeamBalance(allyIds, dd);
  const enemyBalance = computeTeamBalance(enemyRaw.map((e) => e.id), dd);

  const enemyPicks: LaneOpponent[] = enemyRaw
    .map((e) => ({ id: e.id, champ: dd.champion(e.id), profile: profileOf(dd, e.id) }))
    .filter((x): x is { id: number; champ: NonNullable<typeof x.champ>; profile: TacticalProfile } => Boolean(x.champ && x.profile))
    .map((x) => ({ championId: x.id, slug: x.champ.id, name: x.champ.name, profile: x.profile }));
  const enemies = enemyPicks.map((x) => ({ slug: x.slug, name: x.name, profile: x.profile }));

  const traits = enemyTraits(enemies.map((e) => e.profile), enemyBalance);
  const lane = findLaneOpponent(enemyRaw, dd, userRole);
  const needs = computeNeeds(teamWithoutUser);

  const allies = allyIds
    .map((id) => dd.champion(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .map((c) => ({ slug: c.id, name: c.name }));

  const ctx: Ctx = { dd, role: userRole, needs, allies, enemies, laneSlug: lane?.slug ?? null, traits };

  // Everything already picked or banned is off the table.
  const excluded = new Set<number>([
    ...allyIds,
    ...enemyRaw.map((e) => e.id),
    ...session.bans.myTeam,
    ...session.bans.theirTeam,
  ]);
  const myShown = me ? shownId(me) : 0;
  // The user's own hover stays recommendable, but it can't be a ban target.
  const recommendations = recommend(ctx, excluded, pool);
  if (myShown) excluded.add(myShown);

  const myChamp = myShown ? dd.champion(myShown) : undefined;
  const bans = suggestBans(ctx, excluded, recommendations, myChamp ? { slug: myChamp.id, name: myChamp.name } : null);

  const matchup: MatchupContext = { laneOpponent: lane, enemies: enemyPicks, enemy: traits, enemyBalance };
  return { userRole, teamWithoutUser, needs: needLabels(needs), matchup, recommendations, bans };
}
