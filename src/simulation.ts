import { roles, type GamePhase, type OverlaySession, type Scenario, type ScenarioControls, type ScenarioKind, type Simulation } from "./types";
import { elapsedSince } from "./ui";

export function scenarioDefaults(kind: ScenarioKind): ScenarioControls {
  return {
    role: "Mid",
    champion: kind === "Live" ? "Ahri" : "",
    allies: kind === "Overlay" ? Array<null>(5).fill(null) : ["Ornn", "Vi", null, "Jinx", "Rell"],
    opponents: kind === "Overlay" ? Array<null>(5).fill(null) : ["Garen", "Lee Sin", "Syndra", "Caitlyn", "Nautilus"],
    phase: null,
    goldDiff: null,
    objectives: {},
    threats: [],
  };
}

export function controlsFor(scenario: Pick<Scenario, "kind" | "data">) {
  return scenario.data.controls ?? scenarioDefaults(scenario.kind);
}

export function alliedPicks(controls: ScenarioControls) {
  return controls.allies.map((pick, index) =>
    roles[index] === controls.role && controls.champion ? controls.champion : pick);
}

export function toOverlaySession(simulation: Simulation | null): OverlaySession | null {
  if (!simulation) return null;
  const { name, kind, data } = simulation.scenario;
  return { name, kind, data, clockStartedAt: simulation.clockStartedAt };
}

export function simulationSeconds(session: OverlaySession, now = Date.now()) {
  return session.data.elapsedSeconds + elapsedSince(session.clockStartedAt, now);
}

export function gamePhase(seconds: number, override: GamePhase | null = null): GamePhase {
  return override ?? (seconds < 14 * 60 ? "Early" : seconds < 25 * 60 ? "Mid" : "Late");
}
