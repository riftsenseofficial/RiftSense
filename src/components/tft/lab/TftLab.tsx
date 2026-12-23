import { lazy, Suspense, useState } from 'react';
import { useLcu } from '../../../context/LcuContext';
import { useGameData } from '../../../intelligence/app/useGameData';
import { COMBAT_SET, currentSet, sets, text } from '../../../intelligence/tft';
import { useDeepView } from '../../../state/deepView';
import { Chips, Empty, Panel, useText } from '../../lolcoach/shared';
import { input } from '../../theory/parts';
import { useLab } from './ui';

const Economy = lazy(() => import('./Economy'));
const Shop = lazy(() => import('./Shop'));
const Items = lazy(() => import('./Items'));
const Comps = lazy(() => import('./Comps'));
const Boards = lazy(() => import('./Boards'));

/** Riot's phases of a match that is being played or is about to be. */
export const PLAYING = new Set(['GameStart', 'InProgress', 'Reconnect']);
type View = 'comps' | 'boards' | 'shop' | 'economy' | 'items';
const VIEWS = [
  { id: 'comps', t: text('Compositions', 'Kompozicije') }, { id: 'boards', t: text('Boards and fights', 'Table i borbe') }, { id: 'shop', t: text('Shop odds', 'Šanse u shopu') },
  { id: 'economy', t: text('Economy', 'Ekonomija') }, { id: 'items', t: text('Items', 'Itemi') },
] as const;
/** `set` null = the one that is played now. */
let kept: { view: View; set: number | null } = { view: 'comps', set: null };

/** Learning tools for between matches. Everything is typed by the user, and all of it is closed while a match runs. */
export default function TftLab() {
  const tx = useText(), lcu = useLcu();
  if (PLAYING.has(lcu.gameflow)) return <div data-no-i18n><Panel title={text('Training lab', 'Trening laboratorija')}><Empty>{tx(text('The lab is closed during a match. It opens again when the match is over.', 'Laboratorija je zatvorena tokom meča. Otvara se ponovo kad se meč završi.'))}</Empty></Panel></div>;
  return <Open />;
}
function Open() {
  const tx = useText();
  const [st, setSt] = useState(kept);
  const go = (p: Partial<typeof kept>) => setSt((o) => (kept = { ...o, ...p }));
  useDeepView('tftLab', (v) => go({ view: v.view }));
  useGameData();
  const list = sets(), current = currentSet(), set = st.set !== null && list.includes(st.set) ? st.set : current;
  const { lab, failed } = useLab(set);
  return (
    <div data-no-i18n className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1"><Chips label={tx(text('Lab section', 'Dio laboratorije'))} items={VIEWS.map((v) => ({ id: v.id, label: tx(v.t) }))} value={st.view} onPick={(view) => go({ view })} /></div>
        <select aria-label="Set" className={input} value={set} onChange={(e) => go({ set: Number(e.target.value) })}>{list.map((s) => <option key={s} value={s}>Set {s}{s === current ? ` (${tx(text('current', 'trenutni'))})` : s === COMBAT_SET ? ` (${tx(text('with fights', 'sa borbama'))})` : ''}</option>)}</select>
      </div>
      {failed && <Empty>{tx(text('This set could not be loaded.', 'Ovaj set se ne može učitati.'))}</Empty>}
      {lab && (
        <Suspense fallback={<Empty>{tx(text('Loading…', 'Učitavam…'))}</Empty>}>
          {st.view === 'comps' && <Comps key={set} lab={lab} onBoards={() => go({ view: 'boards' })} />}
          {st.view === 'boards' && <Boards key={set} lab={lab} onSet={(n) => go({ set: n })} />}
          {st.view === 'shop' && <Shop key={set} lab={lab} />}
          {st.view === 'economy' && <Economy key={set} lab={lab} />}
          {st.view === 'items' && <Items key={set} lab={lab} />}
        </Suspense>
      )}
    </div>
  );
}
