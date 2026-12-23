import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { useGameData } from '../../intelligence/app/useGameData';
import { latestPatch, loadPatch, patches, shortPatch, text, type PatchData, type SavedSimulation } from '../../intelligence/theory';
import { useDeepView } from '../../state/deepView';
import { Chips, Empty, Panel, useText } from '../lolcoach/shared';
import { nocturneState, runLab, type LabState } from './lab';
import { button, input } from './parts';
import { Results, Spikes } from './Results';
import { Builds, Fighters } from './Setup';
import { CoverageView, Optimizer, Saved, Styles } from './Tools';

const ACTIVE = new Set(['GameStart', 'InProgress', 'Reconnect']);
type View = 'results' | 'find' | 'styles' | 'spikes' | 'saved' | 'coverage';
const VIEWS = [
  { id: 'results', t: text('Results', 'Rezultati') }, { id: 'find', t: text('Find a build', 'Pronađi build') }, { id: 'styles', t: text('Other styles', 'Drugi stilovi') },
  { id: 'spikes', t: text('Power spikes', 'Power spikeovi') }, { id: 'saved', t: text('Saved', 'Sačuvano') }, { id: 'coverage', t: text('What is simulated', 'Šta se simulira') },
] as const;
/** Setup kept while the app is open, so leaving the tab loses nothing. */
let kept: LabState | null = null;

/** The build laboratory. A learning tool for between matches: it is closed while a match runs. */
export default function BuildLab() {
  const tx = useText();
  const lcu = useLcu();
  if (ACTIVE.has(lcu.gameflow)) {
    return <div data-no-i18n><Panel title={text('Build Lab', 'Build laboratorija')}><Empty>{tx(text('The Build Lab is closed during a match. It opens again when the match is over.', 'Build laboratorija je zatvorena tokom meča. Otvara se ponovo kad se meč završi.'))}</Empty></Panel></div>;
  }
  return <Lab />;
}

function Lab() {
  const tx = useText();
  const dd = useDDragon();
  const [st, setSt] = useState<LabState>(() => kept ?? nocturneState(latestPatch()));
  const known = useGameData(), list = patches();
  const [data, setData] = useState<PatchData | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>('results');
  useEffect(() => { kept = st; }, [st]);
  // A patch that was taken back while the lab was open: the newest one that is left.
  const wanted = st.patch && list.includes(st.patch) ? st.patch : latestPatch();
  useEffect(() => { if (st.patch !== wanted) setSt((o) => ({ ...o, patch: wanted })); }, [st.patch, wanted]);
  useEffect(() => {
    let live = true;
    setFailed(false);
    loadPatch(wanted).then((d) => { if (live) setData(d); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [wanted, known]);
  const patch = data?.patch === wanted ? data : null;
  // Typing stays smooth: results follow one step behind the inputs.
  const slow = useDeferredValue(st);
  const lab = useMemo(() => (patch && slow.patch === st.patch ? runLab(patch, slow) : null), [patch, slow, st.patch]);
  const livePatch = shortPatch(dd.version);
  const use = (i: number, items: number[]) => setSt((o) => ({ ...o, builds: i < o.builds.length ? o.builds.map((b, k) => (k === i ? { ...b, items } : b)) : [...o.builds, { items, runes: o.builds[0]!.runes }] }));
  const open = (x: SavedSimulation) => {
    setSt({ patch: list.includes(x.patch) ? x.patch : latestPatch(), scenario: structuredClone(x.scenario), builds: [{ items: [...x.scenario.attacker.items], runes: x.scenario.attacker.runes }], budget: null });
    setView('results');
  };
  useDeepView('buildLab', (v) => {
    setView(v.view);
    if (!v.compare) return;
    // Both builds stand in the fight of the first one, so the numbers can be compared.
    const [a, b] = v.compare;
    setSt({ patch: list.includes(a.patch) ? a.patch : latestPatch(), scenario: structuredClone(a.scenario), builds: [a, b].map((x) => ({ items: [...x.scenario.attacker.items], runes: x.scenario.attacker.runes })), budget: null });
  });
  return (
    <div data-no-i18n className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-[280px] flex-1 text-[13.5px] leading-snug text-ink-body">{tx(text('Every number is simulated by fixed rules from the game files. It describes the model, not a promise for a real match.', 'Svaki broj je simuliran po fiksnim pravilima iz fajlova igre. Opisuje model, a ne obećanje za pravi meč.'))}</p>
        <select aria-label="Patch" className={input} value={wanted} onChange={(e) => setSt((o) => ({ ...o, patch: e.target.value }))}>{list.map((p) => <option key={p} value={p}>Patch {p}</option>)}</select>
        <button type="button" className={button} onClick={() => setSt(nocturneState(wanted))}>{tx(text('Nocturne scenario', 'Nocturne scenario'))}</button>
      </div>
      {livePatch && livePatch !== wanted && <p className="rounded-lg border border-line bg-obsidian-card px-4 py-2.5 text-[13px] text-status-warning-text">{tx(list.includes(livePatch) ? text(`The game is on patch ${livePatch}, and you are simulating ${wanted}.`, `Igra je na patchu ${livePatch}, a ti simuliraš ${wanted}.`) : text(`The game is on patch ${livePatch}, whose data has not been checked and published yet. Results are for patch ${wanted}.`, `Igra je na patchu ${livePatch}, čiji podaci još nisu provjereni i objavljeni. Rezultati su za patch ${wanted}.`))}</p>}
      {failed && <Panel title={text('Patch data', 'Podaci patcha')}><p role="alert" className="text-[13.5px] text-status-danger-text">{tx(text('The data of this patch could not be loaded. Pick another patch or restart the app.', 'Podaci ovog patcha nisu mogli da se učitaju. Izaberi drugi patch ili restartuj aplikaciju.'))}</p></Panel>}
      {!failed && (!patch || !lab) && <Panel title={text('Patch data', 'Podaci patcha')}><Empty>{tx(text('Loading…', 'Učitavanje…'))}</Empty></Panel>}
      {patch && lab && (
        <>
          <Fighters patch={patch} st={st} set={setSt} enemyIssues={lab.enemy} />
          <Builds patch={patch} st={st} set={setSt} rows={lab.rows} />
          <Chips label={tx(text('View', 'Prikaz'))} value={view} onPick={setView} items={VIEWS.map((v) => ({ id: v.id as View, label: tx(v.t) }))} />
          {view === 'results' && <Results patch={patch} st={slow} rows={lab.rows} />}
          {view === 'find' && <Optimizer patch={patch} st={st} rows={lab.rows} onUse={use} />}
          {view === 'styles' && <Styles patch={patch} st={st} rows={lab.rows} onUse={use} />}
          {view === 'spikes' && <Spikes patch={patch} st={slow} rows={lab.rows} />}
          {view === 'saved' && <Saved patch={patch} st={slow} rows={lab.rows} onUse={use} onLoad={open} />}
          {view === 'coverage' && <CoverageView patch={patch} />}
        </>
      )}
    </div>
  );
}
