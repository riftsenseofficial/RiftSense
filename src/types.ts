export const roles = ["Top", "Jungle", "Mid", "Bot", "Support"] as const;
export const tiers = ["S", "A", "B", "C"] as const;
export const preferences = ["Pick", "Ban", "Flex"] as const;
export const scenarioKinds = ["Draft", "Live", "Overlay"] as const;

export type Role = (typeof roles)[number];
export type Tier = (typeof tiers)[number];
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
  notes: string;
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
