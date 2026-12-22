import type { Coach } from '../components/personalcoach/useCoach';
import { openTftTab } from '../flow/gameNav';
import { clock, text, type Text } from '../intelligence/lol';
import type { Destination } from '../intelligence/voice';
import { openDeep } from '../state/deepView';
import { openMatchInsight } from '../state/profileFocus';
import type { View } from '../types';
import { source } from './sources';

export interface Where { game: 'lol' | 'tft'; navigate: (v: View) => void; coach: Coach | null }
const OPEN = (en: string, sr: string): Text => text(`Opening ${en}.`, `Otvaram ${sr}.`);
/** How far back the match list of the app reaches when it opens. */
const LISTED = 20;

/** The whole list of what a voice command can do: show a page. Returns what is said. */
export async function goTo(to: Destination, w: Where): Promise<Text[]> {
  const lab = () => { openDeep('champions', { tab: 'lab' }); w.navigate('champions'); };
  const tftLab = (view: 'comps' | 'boards' | 'shop' | 'economy') => { openDeep('tftLab', { view }); openTftTab('lab'); w.navigate('tft'); };
  const coach = (v: Parameters<typeof openDeep<'coach'>>[1]) => { openDeep('coach', v); if (w.game === 'tft') openTftTab('coach'); w.navigate(w.game === 'tft' ? 'tft' : 'coach'); };
  const f = w.coach?.facts ?? null, lol = f?.game === 'lol' ? f : null;
  switch (to) {
    case 'previous_match':
      if (w.game === 'tft') { openTftTab('review'); w.navigate('tft'); } else { openMatchInsight(null); w.navigate('history'); }
      return [OPEN('your previous match', 'tvoj prethodni meč')];
    case 'jungle_analysis': {
      const m = lol?.all.slice(0, LISTED).find((v) => v.role === 'JUNGLE'), id = Number(m?.matchId.split('_').pop());
      if (!m || !Number.isFinite(id)) return [text('There is no analysed jungle match among your last matches.', 'Među tvojim posljednjim mečevima nema analiziranog meča u džungli.')];
      openMatchInsight(id, 'coach'); w.navigate('history');
      return [OPEN('the analysis of your last jungle match', 'analizu tvog posljednjeg meča u džungli')];
    }
    case 'last_death': {
      for (const x of lol?.full ?? []) {
        const d = x.report.story.filter((s) => s.kind === 'death' && s.mine), last = d[d.length - 1];
        if (!last) continue;
        openDeep('coach', { section: 'chat', spot: { matchId: x.record.identity.matchId, tMs: last.tMs, round: null } }); w.navigate('coach');
        return [OPEN('your last death', 'tvoju posljednju smrt'), text(`It was at ${clock(last.tMs)}.`, `Bilo je u ${clock(last.tMs)}.`)];
      }
      return [text('No saved match has a timeline with your death.', 'Nijedan sačuvan meč nema timeline sa tvojom smrću.')];
    }
    case 'compare_saved': {
      const list = await source.saved().catch(() => null), a = list?.[0], b = list?.find((x) => x !== a && x.scenario.attacker.champion === a?.scenario.attacker.champion);
      if (!a || !list || list.length < 2) return [text('Two saved simulations are needed. Save them in the Build Lab first.', 'Potrebne su dvije sačuvane simulacije. Prvo ih sačuvaj u Build laboratoriji.')];
      if (!b) { openDeep('buildLab', { view: 'saved' }); lab(); return [text('Your saved simulations are for different champions, so I am opening the list.', 'Sačuvane simulacije su za različite šampione, pa otvaram listu.')]; }
      openDeep('buildLab', { view: 'results', compare: [a, b] }); lab();
      return [OPEN(`${a.name} next to ${b.name}, both in the fight of the first one`, `${a.name} pored ${b.name}, oba u borbi iz prve simulacije`)];
    }
    case 'saved_builds': openDeep('buildLab', { view: 'saved' }); lab(); return [OPEN('your saved simulations', 'tvoje sačuvane simulacije')];
    case 'build_lab': lab(); return [OPEN('the Build Lab', 'Build laboratoriju')];
    case 'tft_positioning': tftLab('boards'); return [OPEN('boards and positioning', 'table i pozicioniranje')];
    case 'tft_economy': tftLab('economy'); return [OPEN('TFT economy', 'TFT ekonomiju')];
    case 'tft_comps': tftLab('comps'); return [OPEN('TFT compositions', 'TFT kompozicije')];
    case 'tft_shop': tftLab('shop'); return [OPEN('shop odds', 'šanse u shopu')];
    case 'tft_lab': openTftTab('lab'); w.navigate('tft'); return [OPEN('the Training Lab', 'Trening laboratoriju')];
    case 'tft_review': openTftTab('review'); w.navigate('tft'); return [OPEN('your TFT matches', 'tvoje TFT mečeve')];
    case 'weekly_progress': coach({ section: 'progress', days: 7 }); return [OPEN('your progress in the last 7 days', 'tvoj napredak u posljednjih 7 dana')];
    case 'training': coach({ section: 'goals' }); return [OPEN('your training goals', 'tvoje ciljeve za trening')];
    case 'exercises': coach({ section: 'exercises' }); return [OPEN('exercises', 'vježbe')];
    case 'memory': coach({ section: 'memory' }); return [OPEN('what the coach remembers', 'šta trener pamti')];
    case 'voice_settings': coach({ section: 'voice' }); return [OPEN('the voice settings', 'podešavanja glasa')];
    case 'coach': coach({ section: 'chat' }); return [OPEN('your personal coach', 'ličnog trenera')];
    case 'video_review':
      if (w.game === 'tft') { openTftTab('video'); w.navigate('tft'); } else { openMatchInsight(null, 'video'); w.navigate('history'); }
      return [OPEN('Video Review', 'Pregled snimka')];
    case 'champions': openDeep('champions', { tab: 'tiers' }); w.navigate('champions'); return [OPEN('champions', 'šampione')];
    case 'match_history': w.navigate('history'); return [OPEN('your matches', 'tvoje mečeve')];
    case 'dashboard': w.navigate('home'); return [OPEN('the main page', 'glavnu stranicu')];
  }
}
