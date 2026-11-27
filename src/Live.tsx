import { Clock3, Coins, Crosshair, Flag, Flame, Radio, Shield, Target, Castle, type LucideIcon } from "lucide-react";
import { modeLabels } from "./clientView";
import { useSimulationClock } from "./Overlay";
import { alliedPicks, controlsFor, gamePhase, toOverlaySession } from "./simulation";
import { objectiveKinds, roles, type ClientActivity, type ObjectiveControl, type Role, type ScenarioControls, type LiveMatch, type LivePlayer, type ObjectiveKind, type Side, type Simulation, type WorkspaceMode } from "./types";
import { Empty, PageTitle, RouteButton, duration } from "./ui";

const guide = {
  Early: {
    window: "0–14 min",
    priority: ["Voidgrubs", "Dragons"],
    tasks: ["Use lane priority before rotating.", "Coordinate recalls around the first neutral objective.", "Set up vision with nearby teammates before contesting."],
  },
  Mid: {
    window: "14–25 min",
    priority: ["Rift Herald", "Dragons", "Turrets"],
    tasks: ["Move together after pushing the nearest wave.", "Use side-lane pressure to create time for an objective.", "Exchange a contested objective for safe map pressure when needed."],
  },
  Late: {
    window: "25+ min",
    priority: ["Baron", "Dragons", "Turrets"],
    tasks: ["Establish vision and a safe retreat before committing.", "Play around backline protection and group for key fights.", "Convert a won fight into structures or a neutral objective."],
  },
} as const;

const objectiveIcons: Record<ObjectiveKind, LucideIcon> = {
  Voidgrubs: Crosshair, Dragons: Flame, "Rift Herald": Shield, Baron: Target, Turrets: Castle,
};

const demoTimeline: Record<Exclude<ObjectiveKind, "Turrets">, { name: string; available: number; cleared: number }[]> = {
  Voidgrubs: [{ name: "First spawn", available: 360, cleared: 414 }],
  Dragons: [
    { name: "First dragon", available: 300, cleared: 410 },
    { name: "Second dragon", available: 710, cleared: 805 },
    { name: "Third dragon", available: 1105, cleared: 1170 },
    { name: "Fourth dragon", available: 1470, cleared: 1560 },
    { name: "Next dragon", available: 1860, cleared: 1945 },
  ],
  "Rift Herald": [{ name: "Shelly", available: 960, cleared: 1040 }],
  Baron: [
    { name: "First Baron", available: 1500, cleared: 1600 },
    { name: "Second Baron", available: 1960, cleared: 2080 },
  ],
};

export function Live({ simulation, activity, mode, feedError }: {
  simulation: Simulation | null; activity: ClientActivity; mode: WorkspaceMode; feedError: boolean;
}) {
  const match = activity.kind === "match" ? activity.data : null;
  const simulated = simulation && simulation.scenario.kind !== "Overlay" ? simulation : null;
  const simulatedClock = useSimulationClock(toOverlaySession(simulated));
  const controls = simulated ? controlsFor(simulated.scenario) : null;
  const seconds = simulated ? simulatedClock : match?.elapsedSeconds;
  const phase = gamePhase(seconds ?? 0, controls?.phase);
  const players = controls && seconds !== undefined ? simulatedPlayers(seconds, controls) : match?.players ?? [];
  const phaseGuide = guide[phase];
  return (
    <>
      <PageTitle title="Live Match Command Center" description="Compare roles, read objective status, and review phase goals."
        action={<a href="#lab" className="button button-secondary">Open Test Lab</a>} />
      {seconds === undefined ? (
        <section className="panel">
          <div className="panel-heading"><h2>Match feed</h2><span className={`tag ${mode !== "standby" ? "tag-blue" : ""}`}>{modeLabels[mode]}</span></div>
          <Empty icon={Radio}
            title={activity.kind === "draft" ? "Champion select is active" : activity.kind === "match" ? "Waiting for match data" : "No active match"}
            action={activity.kind === "draft" ? <RouteButton to="draft">Open Draft Desk</RouteButton> : <RouteButton to="lab">Open Test Lab</RouteButton>}>
            {activity.kind === "match" ? "The League client reports an active game. Team and objective data appear when the local feed for a Summoner’s Rift match or the Practice Tool is ready."
              : activity.kind === "draft" ? "Champion select data is available in Draft Desk."
              : feedError ? "The local Riot feed is unavailable. Test Lab can preview the match workspace."
              : "The team comparison appears during a Summoner’s Rift match, the Practice Tool, or a Test Lab simulation."}
          </Empty>
        </section>
      ) : (
        <>
          <section className="panel live-banner">
            <div>
              <span className="tag tag-blue">{modeLabels[mode]}</span>
              <h2>{simulated ? simulated.scenario.name : match?.practiceTool ? "Practice Tool" : "Summoner’s Rift"}</h2>
              {simulated && <p>{simulated.scenario.data.focus}</p>}
            </div>
            <div className="clock-block"><span><Clock3 size={15} aria-hidden="true" /> Match clock</span><strong>{duration(seconds)}</strong><span>{phase} game</span></div>
          </section>
          <GoldLead seconds={simulated ? seconds : undefined} override={controls?.goldDiff} />
          <div className="command-columns live-columns">
            <TeamComparison players={players} selectedRole={controls?.role} />
            <section className="panel">
              <div className="panel-heading"><h2>Objectives</h2><span className="tag">{simulated ? "Simulation timers" : "Reported events"}</span></div>
              <ul className="row-list">
                {objectiveKinds.map((kind) => {
                  const Icon = objectiveIcons[kind];
                  const [detail, status] = simulated ? simulatedObjective(kind, seconds, controls?.objectives[kind]) : observedObjective(kind, seconds, match?.objectives ?? []);
                  const priority = (phaseGuide.priority as readonly ObjectiveKind[]).includes(kind);
                  return <li className="data-row objective-row" key={kind}>
                    <span className="icon-tile small"><Icon size={16} aria-hidden="true" /></span>
                    <div className="row-main"><strong>{kind}</strong><span>{detail}</span></div>
                    <div className="objective-status"><span>{status}</span>{priority && <span className="tag tag-blue">Priority</span>}</div>
                  </li>;
                })}
              </ul>
            </section>
          </div>
          {!!controls?.threats.length && <section className="panel">
            <div className="panel-heading"><h2>Simulated threats</h2><Crosshair size={17} aria-hidden="true" /></div>
            <div className="section-controls threat-tags">{controls.threats.map((threat) => <span className="tag tag-blue" key={threat}>{threat}</span>)}</div>
          </section>}
        </>
      )}
      <section className="panel">
        <div className="panel-heading"><h2>Phase guide</h2><Flag size={17} aria-hidden="true" /></div>
        <div className="phase-grid">
          {Object.entries(guide).map(([name, item]) => (
            <section key={name} className={`phase-card ${seconds !== undefined && name === phase ? "phase-current" : ""}`}>
              <div><h3>{name}</h3><span className="tag">{item.window}</span></div>
              <ul>{item.tasks.map((task) => <li key={task}>{task}</li>)}</ul>
            </section>
          ))}
        </div>
      </section>
    </>
  );
}

function TeamComparison({ players, selectedRole }: { players: LivePlayer[]; selectedRole?: Role }) {
  const unknown = players.some((player) => player.role === null);
  return <section className="panel">
    <div className="panel-heading"><h2>Team comparison</h2><span className="tag">{players.length} champions</span></div>
    <div className="match-table live-team-table">
      <div className="match-team blue-team">Blue team</div><div className="match-table-label">Role</div><div className="match-team red-team">Red team</div>
      {[...roles, ...(unknown ? [null] : [])].map((role) => <div className="match-row" key={role ?? "Unknown"}>
        <RolePlayers players={players.filter((player) => player.role === role && player.side === "Blue")} side="Blue" />
        <span className={`match-role ${role === selectedRole ? "selected-role" : ""}`}>{role ?? "Unknown"}</span>
        <RolePlayers players={players.filter((player) => player.role === role && player.side === "Red")} side="Red" />
      </div>)}
    </div>
  </section>;
}

function RolePlayers({ players, side }: { players: LivePlayer[]; side: Side }) {
  const className = `live-role-players ${side === "Blue" ? "blue-team" : "red-team"}`;
  return <div className={className}>{players.length ? players.map((player, index) => (
    <span key={`${player.champion}-${index}`}><strong>{player.champion}</strong><small>Lv {player.level}</small>{player.you && <span className="tag tag-blue">You</span>}</span>
  )) : <span className="no-role-data">—</span>}</div>;
}

function GoldLead({ seconds, override }: { seconds?: number; override?: number | null }) {
  const gold = seconds === undefined ? null : simulatedGold(seconds, override);
  const diff = gold ? gold.blue - gold.red : 0;
  const percent = gold && gold.blue + gold.red > 0 ? gold.blue / (gold.blue + gold.red) * 100 : 50;
  const lead = diff === 0 ? "Even gold" : `${diff > 0 ? "Blue" : "Red"} +${Math.abs(diff).toLocaleString()}`;
  return <section className="panel gold-panel">
    <div className="panel-heading"><h2><Coins size={17} aria-hidden="true" /> Team gold</h2><span className="tag">{gold ? lead : "Unavailable from Riot feed"}</span></div>
    {gold ? <div className="gold-body">
      <div><span className="blue-team">Blue <strong>{gold.blue.toLocaleString()}</strong></span><span className="red-team">Red <strong>{gold.red.toLocaleString()}</strong></span></div>
      <div className="gold-track" role="img" aria-label={`Simulated gold split. ${lead}.`}><span style={{ width: `${percent}%` }} /></div>
    </div> : <p className="panel-copy">The Live Client Data API does not expose team totals. Run a Live scenario to preview gold difference.</p>}
  </section>;
}

function simulatedGold(seconds: number, override?: number | null) {
  if (override != null) {
    const base = 2500 + seconds * 31;
    return { blue: base + Math.max(override, 0), red: base + Math.max(-override, 0) };
  }
  return {
    blue: 2500 + seconds * 31 + Math.floor(seconds / 92) * 170,
    red: 2500 + seconds * 31 + Math.floor(seconds / 106) * 190 + Math.round(760 * Math.sin(seconds / 240)),
  };
}

function simulatedPlayers(seconds: number, controls: ScenarioControls): LivePlayer[] {
  const lineups: Record<Side, (string | null)[]> = { Blue: alliedPicks(controls), Red: controls.opponents };
  return (Object.keys(lineups) as Side[]).flatMap((side) => lineups[side].flatMap((champion, index) => champion ? [{
    side, champion, role: roles[index], you: false, level: Math.min(18, 1 + Math.floor(seconds / (index === 4 ? 115 : 88))),
  }] : []));
}

function simulatedObjective(kind: ObjectiveKind, seconds: number, override?: ObjectiveControl): [string, string] {
  if (override) {
    const status = override.status === "Countdown"
      ? seconds >= override.seconds ? "Available" : `In ${duration(override.seconds - seconds)}`
      : override.status;
    return ["Test Lab override", status];
  }
  if (kind === "Turrets") {
    const taken = (timeline: number[]) => timeline.filter((event) => seconds >= event).length;
    return ["Structures destroyed", `${taken([680, 975, 1310, 1570, 2020])} – ${taken([745, 1100, 1500])}`];
  }
  const current = demoTimeline[kind].find(({ cleared }) => seconds < cleared);
  if (!current) return ["Scenario timeline complete", "Cleared"];
  return [current.name, seconds >= current.available ? "Available" : `In ${duration(current.available - seconds)}`];
}

function observedObjective(kind: ObjectiveKind, seconds: number, events: LiveMatch["objectives"]): [string, string] {
  const latest = events.reduce<number | null>((time, event) => {
    if (event.kind !== kind || event.occurredAt > seconds) return time;
    return Math.max(time ?? 0, event.occurredAt);
  }, null);
  return latest === null ? ["No event reported", "—"] : [`Latest event at ${duration(latest)}`, `${duration(seconds - latest)} ago`];
}
