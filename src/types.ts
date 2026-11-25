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
  data: { focus: string; elapsedSeconds: number };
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
}

export type Mutate = (action: () => Promise<unknown>) => Promise<boolean>;

export type Side = "Blue" | "Red";
export type DraftSlots = (string | null)[];
export interface DraftBoard {
  bluePicks: DraftSlots;
  redPicks: DraftSlots;
  blueBans: DraftSlots;
  redBans: DraftSlots;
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
}

export interface LiveMatch {
  elapsedSeconds: number;
  players: LivePlayer[];
  objectives: { kind: ObjectiveKind; occurredAt: number }[];
}
