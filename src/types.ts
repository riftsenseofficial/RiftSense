import type { BuildPreview } from "./build/types";

export const roles = ["Top", "Jungle", "Mid", "ADC", "Support"] as const;
export const tiers = ["S", "A", "B"] as const;
export const playstyles = ["Blind Pick", "Counter Pick", "Comfort"] as const;
export const preferences = ["Pick", "Ban", "Flex"] as const;
export const scenarioKinds = ["Draft", "Live", "Overlay"] as const;

export type Role = (typeof roles)[number];
export type Tier = (typeof tiers)[number] | "C";
export type Playstyle = (typeof playstyles)[number];
export type Preference = (typeof preferences)[number];
export type ScenarioKind = (typeof scenarioKinds)[number];

export interface Settings {
  telemetryEnabled: boolean;
  overlayPreviewEnabled: boolean;
  overlayClickThrough: boolean;
}

export interface RiotId {
  gameName: string;
  tagLine: string;
}

export interface Widget {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  opacity: number;
  locked: boolean;
}

export interface Champion {
  role: Role;
  champion: string;
  tier: Tier;
  preference: Preference;
  style: Playstyle;
  notes: string;
  matchupNotes: string;
}

export interface Scenario {
  name: string;
  kind: ScenarioKind;
  description: string;
  data: ScenarioData;
}

export type ChampionEntry = Champion & { id: number };
export type ScenarioEntry = Scenario & { id: number };

export interface Session {
  id: string;
  kind: "Demo" | "Simulation" | "Match";
  label: string;
  startedAt: string;
  durationSeconds: number;
  summary: string;
}

export interface AppData {
  settings: Settings;
  riotId: RiotId | null;
  widgets: Widget[];
  champions: ChampionEntry[];
  scenarios: ScenarioEntry[];
  sessions: Session[];
}

export interface Telemetry {
  cpuPercent: number | null;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
}

export interface Simulation {
  scenario: ScenarioEntry;
  startedAt: string;
  clockStartedAt: string;
}

export type Mutate = (action: () => Promise<unknown>) => Promise<boolean>;

export type Side = "Blue" | "Red";
export type DraftSlots = (string | null)[];
export interface DraftBoard {
  bluePicks: DraftSlots;
  redPicks: DraftSlots;
  blueBans: DraftSlots;
  redBans: DraftSlots;
  acceptMirrors?: boolean;
  side: Side;
  role: Role;
}

export interface Composition {
  revealed: number;
  profiled: number;
  damage: [number, number, number] | null;
  cc: number;
  engage: number;
  peel: number;
}

export interface Recommendation {
  id: number;
  champion: string;
  role: Role;
  tier: Tier;
  style: Playstyle;
  reason: string;
  matchupNotes: string;
}

export interface DraftReview {
  blue: Composition;
  red: Composition;
  picks: Recommendation[];
  bans: Recommendation[];
  winConditions: string[];
}

export const objectiveKinds = ["Voidgrubs", "Dragons", "Rift Herald", "Baron", "Turrets"] as const;
export type ObjectiveKind = (typeof objectiveKinds)[number];
export interface LivePlayer {
  champion: string;
  side: Side;
  role: Role | null;
  level: number;
  /** True for the champion of the saved Riot ID. */
  you: boolean;
}

export interface LiveMatch {
  elapsedSeconds: number;
  practiceTool: boolean;
  players: LivePlayer[];
  objectives: { kind: ObjectiveKind; occurredAt: number }[];
}

export const gamePhases = ["Early", "Mid", "Late"] as const;
export const threatKinds = ["Heavy engage", "Backline dive", "Split push", "Objective contest"] as const;
export type GamePhase = (typeof gamePhases)[number];
export type Threat = (typeof threatKinds)[number];
export type ObjectiveControl = { status: "Available" | "Countdown" | "Cleared"; seconds: number };

export interface ScenarioControls {
  role: Role;
  champion: string;
  allies: DraftSlots;
  opponents: DraftSlots;
  phase: GamePhase | null;
  goldDiff: number | null;
  objectives: Partial<Record<ObjectiveKind, ObjectiveControl>>;
  threats: Threat[];
}

export interface ScenarioData {
  focus: string;
  elapsedSeconds: number;
  controls?: ScenarioControls;
}

export interface OverlaySession {
  name: string;
  kind: ScenarioKind;
  data: ScenarioData;
  clockStartedAt: string;
}

export interface OverlayFrame {
  revision: number;
  widgets: Widget[];
  session: OverlaySession | null;
  activity: ClientActivity;
  mode: WorkspaceMode;
  build: BuildPreview | null;
  clickThrough: boolean;
}

export type WorkspaceMode = "standby" | "testLab" | "liveClient";

export interface AlliedDraft {
  picks: DraftSlots;
  unassigned: string[];
  role: Role | null;
  champion: string | null;
}

export type ClientActivity =
  | { kind: "idle" }
  | { kind: "draft"; draft: AlliedDraft | null }
  | { kind: "match"; data: LiveMatch | null };

export interface ClientStatus {
  activity: ClientActivity;
  lcuConnected: boolean;
  feedError: boolean;
  historyChanged: boolean;
  historyPending: boolean;
}
