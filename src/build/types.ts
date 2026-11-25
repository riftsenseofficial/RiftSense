import type { Role } from "../types";

export interface Icon { name: string; image: string }
export interface CatalogChampion {
  id: string;
  name: string;
  portrait: string;
  tags: string[];
  abilities: Icon[];
}
export interface Rune extends Icon { id: number }
export interface RuneTree extends Rune { rows: Rune[][] }
export interface Catalog {
  patch: string;
  champions: CatalogChampion[];
  items: Record<string, Icon>;
  spells: Record<string, Icon>;
  trees: RuneTree[];
  shards: Record<string, Icon>;
}
export interface CatalogStatus { catalog: Catalog; source: "online" | "cached" | "bundled" }
export type Ability = "Q" | "W" | "E" | "R";
export type BasicAbility = Exclude<Ability, "R">;
export type ItemGroup = "starting" | "path" | "completed" | "situational";

export interface BuildKit {
  primaryTree: number;
  primary: number[];
  secondaryTree: number;
  secondary: (number | null)[];
  shards: number[];
  priority: BasicAbility[];
  levels: Ability[];
  spells: string[];
  starting: string[];
  path: string[];
  completed: string[];
  situational: string[];
}

export interface PresetInput {
  championId: string;
  role: Role;
  name: string;
  category: "OTP" | "Custom";
  matchupId: string | null;
  kit: BuildKit;
}

export interface Preset extends PresetInput { id: number }

export interface BuildPreview {
  championId: string;
  role: Role;
  name: string;
  keystone: number;
  secondary: number[];
  core: string[];
  priority: BasicAbility[];
}

export interface BuildContext {
  championId: string;
  role: Role;
  matchupId: string | null;
}

export interface Template {
  id: string;
  name: string;
  style: string;
  detail: string;
  kit: BuildKit;
}
