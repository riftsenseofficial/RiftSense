import { Clock3, Crosshair, UsersRound } from "lucide-react";
import { championNames } from "./championNames";
import { alliedPicks, controlsFor } from "./simulation";
import {
  gamePhases, objectiveKinds, roles, threatKinds,
  type ObjectiveControl, type ObjectiveKind, type Scenario, type ScenarioControls, type ScenarioData,
} from "./types";

export function ScenarioControlsEditor({ scenario, onChange, active = false }: {
  scenario: Scenario;
  onChange: (data: ScenarioData) => void;
  active?: boolean;
}) {
  const data = scenario.data;
  const controls = controlsFor(scenario);
  const setControls = (change: Partial<ScenarioControls>) =>
    onChange({ ...data, controls: { ...controls, ...change } });
  const blue = alliedPicks(controls);
  const names = [...new Set([...championNames, ...blue, ...controls.opponents].filter((name): name is string => !!name))];
  const setPick = (side: "allies" | "opponents", index: number, champion: string) => {
    const picks = controls[side].map((old, slot) => slot === index ? champion || null : old);
    setControls({ [side]: picks });
  };
  const setObjective = (kind: ObjectiveKind, change?: ObjectiveControl) => {
    const objectives = { ...controls.objectives };
    if (change) objectives[kind] = change;
    else delete objectives[kind];
    setControls({ objectives });
  };
  const championField = (name: string, value: string, onSelect: (value: string) => void, blocked: (string | null)[]) => (
    <select aria-label={name} value={value} onChange={(event) => onSelect(event.target.value)}>
      <option value="">Unrevealed</option>
      {names.map((champion) => <option key={champion} disabled={champion !== value && blocked.includes(champion)}>{champion}</option>)}
    </select>
  );
  return (
    <div className="scenario-controls">
      <div className="form-grid form-grid-3">
        <label>Your role<select value={controls.role} onChange={(event) => setControls({ role: event.target.value as ScenarioControls["role"], allies: blue, champion: blue[roles.indexOf(event.target.value as ScenarioControls["role"])] ?? "" })}>
          {roles.map((role) => <option key={role}>{role}</option>)}
        </select></label>
        <label>Your champion{championField("Your champion", controls.champion, (champion) => {
          setControls({
            champion,
            allies: controls.allies.map((pick, index) => roles[index] === controls.role ? champion || null : pick),
          });
        }, [...blue.filter((_, index) => roles[index] !== controls.role), ...controls.opponents])}</label>
        <label>Phase<select value={controls.phase ?? ""} onChange={(event) => setControls({ phase: (event.target.value || null) as ScenarioControls["phase"] })}>
          <option value="">From match clock</option>{gamePhases.map((phase) => <option key={phase}>{phase}</option>)}
        </select></label>
        <label>Match clock (seconds)<input type="number" min={0} max={7200} required value={data.elapsedSeconds}
          onChange={(event) => onChange({ ...data, elapsedSeconds: Math.min(7200, Math.max(0, Math.trunc(Number(event.target.value)))) })} /></label>
        <label>Gold diff (Blue − Red)<input type="number" min={-100000} max={100000} placeholder="Automatic"
          value={controls.goldDiff ?? ""} onChange={(event) => {
            const value = event.target.value === "" ? null : Math.min(100000, Math.max(-100000, Math.trunc(Number(event.target.value))));
            setControls({ goldDiff: value });
          }} /></label>
      </div>
      <details className="scenario-section" open={active ? undefined : true}>
        <summary><UsersRound size={16} aria-hidden="true" /> Revealed lineups</summary>
        <div className="scenario-lineups">
          <span>Role</span><span className="blue-team">Allies</span><span className="red-team">Revealed opponents</span>
          {roles.map((role, index) => <div className="scenario-lineup-row" key={role}>
            <span>{role}</span>
            {championField(`Ally ${role}`, blue[index] ?? "", (champion) => {
              if (role === controls.role) setControls({ champion, allies: controls.allies.map((pick, slot) => slot === index ? champion || null : pick) });
              else setPick("allies", index, champion);
            }, [...blue.filter((_, slot) => slot !== index), ...controls.opponents])}
            {championField(`Revealed opponent ${role}`, controls.opponents[index] ?? "", (champion) => setPick("opponents", index, champion),
              [...blue, ...controls.opponents.filter((_, slot) => index !== slot)])}
          </div>)}
        </div>
      </details>
      <details className="scenario-section">
        <summary><Clock3 size={16} aria-hidden="true" /> Objective overrides</summary>
        <div className="scenario-objectives">
          {objectiveKinds.map((kind) => {
            const current = controls.objectives[kind];
            return <div key={kind}>
              <label>{kind}<select value={current?.status ?? ""} onChange={(event) => {
                const status = event.target.value as ObjectiveControl["status"] | "";
                setObjective(kind, status ? { status, seconds: current?.seconds ?? data.elapsedSeconds } : undefined);
              }}>
                <option value="">Scenario timeline</option>
                <option>Available</option><option value="Countdown">Countdown to match time</option><option>Cleared</option>
              </select></label>
              {current?.status === "Countdown" && <label>At match time (seconds)<input type="number" min={0} max={7200} value={current.seconds}
                onChange={(event) => setObjective(kind, { ...current, seconds: Math.min(7200, Math.max(0, Math.trunc(Number(event.target.value)))) })} /></label>}
            </div>;
          })}
        </div>
      </details>
      <details className="scenario-section">
        <summary><Crosshair size={16} aria-hidden="true" /> Threats</summary>
        <div className="form-grid scenario-threats">{threatKinds.map((threat) => <label key={threat} className="check-row"><input type="checkbox"
          checked={controls.threats.includes(threat)} onChange={(event) => setControls({
            threats: event.target.checked ? [...controls.threats, threat] : controls.threats.filter((item) => item !== threat),
          })} /> {threat}</label>)}</div>
      </details>
    </div>
  );
}
