import { ArrowRight, FlaskConical, Layers3, Pencil, Play, Plus, Radio, Square, Swords, Trash2 } from "lucide-react";
import { useState } from "react";
import { backend } from "./backend";
import { ScenarioControlsEditor } from "./ScenarioControls";
import { controlsFor } from "./simulation";
import { scenarioKinds, type Mutate, type Scenario, type ScenarioEntry, type Simulation } from "./types";
import { Empty, PageTitle, duration } from "./ui";

const initialScenario: Scenario = { name: "", kind: "Draft", description: "", data: { focus: "", elapsedSeconds: 0 } };
const scenarioTypes = {
  Draft: { route: "draft", icon: Swords, view: "Draft Desk" },
  Live: { route: "live", icon: Radio, view: "Live View" },
  Overlay: { route: "studio", icon: Layers3, view: "Overlay Studio" },
};

export function Lab({ entries, simulation, ready, busy, mutate, start, stop, update, overlayAction }: {
  entries: ScenarioEntry[];
  simulation: Simulation | null;
  ready: boolean;
  busy: boolean;
  mutate: Mutate;
  start: (scenario: ScenarioEntry) => void;
  stop: () => void;
  update: (scenario: ScenarioEntry) => void;
  overlayAction: React.ReactNode;
}) {
  const [editor, setEditor] = useState<ScenarioEntry | "new" | null>(null);
  const activeType = simulation ? scenarioTypes[simulation.scenario.kind] : null;
  return (
    <>
      <PageTitle title="Test Lab" description="Run saved scenarios with synthetic session data."
        action={<div className="flex flex-wrap gap-2">{overlayAction}<button className="button button-primary" disabled={!ready || busy} onClick={() => setEditor("new")}><Plus size={16} aria-hidden="true" /> Add scenario</button></div>} />
      <section className="panel">
        {simulation && activeType ? (
          <>
            <div className="panel-heading"><h2>{simulation.scenario.name}</h2><span className="tag tag-blue">Simulation running</span></div>
            <p className="panel-copy">{simulation.scenario.data.focus}</p>
            <div className="form-actions">
              <a className="button button-primary" href={`#${activeType.route}`}>Open {activeType.view}<ArrowRight size={15} aria-hidden="true" /></a>
              <button className="button button-secondary" disabled={busy} onClick={stop}><Square size={15} aria-hidden="true" /> End simulation</button>
            </div>
          </>
        ) : (
          <Empty icon={FlaskConical} title="No simulation running">Start a saved scenario to preview its tools.</Empty>
        )}
      </section>
      {simulation && <section className="panel">
        <div className="panel-heading"><div><h2>Simulation controls</h2><p>Changes are sent to the command centers and overlay as you edit.</p></div><span className="tag tag-blue">Synthetic</span></div>
        <ScenarioControlsEditor scenario={simulation.scenario} active onChange={(data) => update({ ...simulation.scenario, data })} />
        <div className="form-actions"><button className="button button-primary" disabled={busy} onClick={() => void mutate(
          () => backend.saveScenario(simulation.scenario.id, simulation.scenario),
        )}>Save controls to scenario</button></div>
      </section>}
      {editor && (
        <ScenarioEditor
          key={editor === "new" ? editor : editor.id}
          initial={editor === "new" ? initialScenario : editor}
          id={editor === "new" ? null : editor.id}
          busy={busy}
          mutate={mutate}
          close={() => setEditor(null)}
        />
      )}
      <section className="panel">
        <div className="panel-heading"><h2>Saved scenarios</h2></div>
        {entries.length ? (
          <ul className="row-list">
            {entries.map((entry) => {
              const { icon: Icon } = scenarioTypes[entry.kind];
              const active = simulation?.scenario.id === entry.id;
              return (
                <li className="data-row scenario-row" key={entry.id}>
                  <span className="icon-tile"><Icon size={18} aria-hidden="true" /></span>
                  <div className="row-main"><strong>{entry.name}</strong><span>{entry.description || entry.data.focus}</span></div>
                  <span className="tag">{entry.kind}</span>
                  {entry.kind === "Live" && <span className="scenario-time">{duration(entry.data.elapsedSeconds)}</span>}
                  <button className="icon-button" aria-label={`Edit ${entry.name}`} disabled={busy || active} onClick={() => setEditor(entry)}><Pencil size={15} aria-hidden="true" /></button>
                  <button className="button button-secondary" aria-label={`Start ${entry.name}`} disabled={busy || !!simulation} onClick={() => { setEditor(null); start(entry); }}><Play size={14} aria-hidden="true" /> Start</button>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty icon={FlaskConical} title="No saved scenarios">Add a scenario to practice Draft, Live, or Overlay workflows.</Empty>
        )}
      </section>
    </>
  );
}

function ScenarioEditor({ initial, id, busy, mutate, close }: {
  initial: Scenario;
  id: number | null;
  busy: boolean;
  mutate: Mutate;
  close: () => void;
}) {
  const [scenario, setScenario] = useState(initial);
  const setData = (data: Partial<Scenario["data"]>) => setScenario({ ...scenario, data: { ...scenario.data, ...data } });
  return (
    <form className="panel" onSubmit={async (event) => {
      event.preventDefault();
      if (await mutate(() => backend.saveScenario(id, { ...scenario, data: { ...scenario.data, controls: controlsFor(scenario) } }))) close();
    }}>
      <div className="panel-heading"><h2>{id === null ? "Add scenario" : `Edit ${initial.name}`}</h2></div>
      <div className="form-grid form-grid-3">
        <label>Name<input autoFocus required maxLength={60} value={scenario.name} onChange={(event) => setScenario({ ...scenario, name: event.target.value })} /></label>
        <label>Type<select value={scenario.kind} onChange={(event) => setScenario({ ...scenario, kind: event.target.value as Scenario["kind"] })}>{scenarioKinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
        <label className="form-wide">Focus<input required maxLength={100} value={scenario.data.focus} onChange={(event) => setData({ focus: event.target.value })} /></label>
        <label className="form-wide">Description<textarea rows={2} maxLength={240} value={scenario.description} onChange={(event) => setScenario({ ...scenario, description: event.target.value })} /></label>
      </div>
      <ScenarioControlsEditor scenario={scenario} onChange={(data) => setScenario({ ...scenario, data })} />
      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={busy}>Save scenario</button>
        <button type="button" className="button button-secondary" disabled={busy} onClick={close}>Cancel</button>
        {id !== null && (
          <button type="button" className="button button-danger form-end" disabled={busy} onClick={async () => {
            if (await mutate(() => backend.deleteScenario(id))) close();
          }}><Trash2 size={15} aria-hidden="true" /> Remove scenario</button>
        )}
      </div>
    </form>
  );
}
