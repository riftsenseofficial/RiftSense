import type { PlayerScout, ScoutingReport } from './api';

/** Sample lobby for the overlay test / preview button and `npm run dev`. Clearly sample data. */
const base = (p: Partial<PlayerScout>): PlayerScout => ({
  riot_id: null, team: 'enemy', is_me: false, champion: null, champion_id: null, position: null, position_source: 'history',
  tier: null, division: null, lp: null, rank: null, wins: null, losses: null, winrate: null, hot_streak: false,
  mastery_points: null, mastery_level: null, champion_games: 0, champion_wins: 0, champion_winrate: null, champion_kda: null,
  recent_games: 10, recent_wins: 5, recent_kda: 2.8, streak: 1, main_role: null, role_share: 0.8, badges: [], threat: 50,
  gank_profile: null, ...p,
});

export const MOCK_SCOUTING: ScoutingReport = {
  phase: 'loading',
  game_id: null,
  champion: 'Ahri',
  partial: false,
  tips: [],
  advice_source: 'rules',
  my_team: [
    base({ team: 'ally', riot_id: 'Dukz#EUW', champion: 'Darius', champion_id: 122, position: 'TOP', tier: 'EMERALD', division: 'II', lp: 64, wins: 112, losses: 91, winrate: 0.552, champion_games: 4, champion_wins: 3, champion_winrate: 0.75, champion_kda: 3.1, threat: 58 }),
    base({ team: 'ally', riot_id: 'Leafy#EUW', champion: 'LeeSin', champion_id: 64, position: 'JUNGLE', position_source: 'smite', tier: 'EMERALD', division: 'IV', lp: 12, wins: 60, losses: 66, winrate: 0.476, champion_games: 0, role_share: 0.1, streak: -3, threat: 30,
      badges: [{ id: 'autofill', label: 'Autofill jungle', tone: 'weak' }, { id: 'tilt', label: 'Tilt · 3 poraza zaredom', tone: 'weak' }] }),
    base({ team: 'ally', is_me: true, riot_id: 'Ti#EUW', champion: 'Ahri', champion_id: 103, position: 'MIDDLE', tier: 'EMERALD', division: 'I', lp: 41, wins: 140, losses: 118, winrate: 0.543, champion_games: 7, champion_wins: 5, champion_winrate: 0.714, champion_kda: 4.2, threat: 66,
      badges: [{ id: 'otp', label: 'OTP Ahri', tone: 'threat' }, { id: 'carry', label: 'Carry · KDA 4.2', tone: 'threat' }] }),
    base({ team: 'ally', riot_id: 'Shots#EUW', champion: 'Jinx', champion_id: 222, position: 'BOTTOM', tier: 'DIAMOND', division: 'IV', lp: 0, wins: 88, losses: 80, winrate: 0.524, champion_games: 3, champion_wins: 2, champion_winrate: 0.667, champion_kda: 3.6, threat: 55 }),
    base({ team: 'ally', riot_id: 'Hook#EUW', champion: 'Thresh', champion_id: 412, position: 'UTILITY', tier: 'EMERALD', division: 'III', lp: 77, wins: 70, losses: 61, winrate: 0.534, champion_games: 5, champion_wins: 3, champion_winrate: 0.6, champion_kda: 3.0, threat: 52 }),
  ],
  enemy_team: [
    base({ riot_id: 'Spin2Win#EUW', champion: 'Garen', champion_id: 86, position: 'TOP', tier: 'EMERALD', division: 'III', lp: 35, wins: 54, losses: 61, winrate: 0.47, champion_games: 0, mastery_points: 4200, streak: -4, threat: 22,
      badges: [{ id: 'tilt', label: 'Tilt · 4 poraza zaredom', tone: 'weak' }, { id: 'first_time', label: 'Prvi put na Garen', tone: 'weak' }] }),
    base({ riot_id: 'Wind#EUW', champion: 'Yasuo', champion_id: 157, position: 'JUNGLE', position_source: 'smite', tier: 'EMERALD', division: 'II', lp: 50, wins: 90, losses: 84, winrate: 0.517, champion_games: 6, champion_wins: 3, champion_winrate: 0.5, champion_kda: 2.9, threat: 52,
      gank_profile: { games: 4, top: 2, mid: 1, bot: 7, favorite: 'bot', favorite_pct: 70, first_gank_seconds: 200, early_per_game: 2.5 } }),
    base({ riot_id: 'Shadow#EUW', champion: 'Zed', champion_id: 238, position: 'MIDDLE', tier: 'DIAMOND', division: 'II', lp: 54, wins: 80, losses: 50, winrate: 0.615, champion_games: 10, champion_wins: 7, champion_winrate: 0.7, champion_kda: 6.0, mastery_points: 512_000, streak: 4, threat: 92,
      badges: [{ id: 'otp', label: 'OTP Zed', tone: 'threat' }, { id: 'win_streak', label: '4 pobjede zaredom', tone: 'threat' }, { id: 'carry', label: 'Carry · KDA 6.0', tone: 'threat' }] }),
    base({ riot_id: 'Blue#EUW', champion: 'Ezreal', champion_id: 81, position: 'BOTTOM', tier: 'EMERALD', division: 'I', lp: 88, wins: 101, losses: 92, winrate: 0.523, champion_games: 2, champion_wins: 1, champion_winrate: 0.5, champion_kda: 2.4, threat: 49,
      badges: [{ id: 'premade', label: 'Premade Duo', tone: 'info' }] }),
    base({ riot_id: 'Light#EUW', champion: 'Lux', champion_id: 99, position: 'UTILITY', tier: 'PLATINUM', division: 'I', lp: 70, wins: 45, losses: 40, winrate: 0.529, champion_games: 3, champion_wins: 2, champion_winrate: 0.667, champion_kda: 3.3, threat: 50,
      badges: [{ id: 'premade', label: 'Premade Duo', tone: 'info' }] }),
  ],
  advice: [
    { kind: 'lane', title: 'Tvoj lane: Zed', text: 'Shadow (Zed) je OTP (10/10 zadnjih partija). Ne forsiraj rane trejdove, igraj na farmu i čekaj pomoć junglera.', target: 'Shadow' },
    { kind: 'jungle', title: 'Jungler ide na bot', text: 'Wind (Yasuo) najčešće gankuje bot (70% ranih akcija u zadnjih 4 partija, prvi gank oko 3:20). Stavi ward na bot stranu reke prije tog vremena.', target: 'Wind' },
    { kind: 'weak_link', title: 'Slaba karika: Spin2Win', text: 'Spin2Win (Garen) – Tilt · 4 poraza zaredom, Prvi put na Garen. Tu je najlakši prolaz: igraj sa junglerom na top stranu.', target: 'Spin2Win' },
    { kind: 'ally', title: 'Saigrač: Leafy', text: 'Leafy (LeeSin) – Autofill jungle, Tilt · 3 poraza zaredom. Ne oslanjaj se rano na tu stranu mape.', target: 'Leafy' },
  ],
};
