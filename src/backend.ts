import type { BuildPreview, CatalogStatus, Preset, PresetInput } from "./build/types";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AppData,
  Champion,
  DraftBoard,
  DraftReview,
  ClientStatus,
  OverlayFrame,
  OverlaySession,
  RiotId,
  Scenario,
  Settings,
  Simulation,
  Telemetry,
  Widget,
} from "./types";

export const desktop = isTauri();

export const backend = {
  dragonCatalog: (refresh: boolean) => invoke<CatalogStatus>("dragon_catalog", { refresh }),
  dragonImages: (patch: string, keys: string[]) => invoke<Record<string, string>>("dragon_images", { patch, keys }),
  buildPresets: (championId: string, role: string) => invoke<Preset[]>("list_build_presets", { championId, role }),
  saveBuild: (id: number | null, preset: PresetInput) => invoke<number>("store_build_preset", { id, preset }),
  removeBuild: (id: number) => invoke<void>("remove_build_preset", { id }),
  read: () => invoke<AppData>("read_app_data"),
  reviewDraft: (board: DraftBoard) => invoke<DraftReview>("review_draft", { board }),
  pollClient: () => invoke<ClientStatus>("poll_client"),
  readOverlay: () => invoke<OverlayFrame>("read_overlay"),
  publishOverlay: (revision: number, session: OverlaySession | null, build: BuildPreview | null = null) => invoke<void>("publish_overlay", { revision, session, build }),
  toggleOverlay: () => invoke<boolean>("toggle_overlay"),
  setClickThrough: (enabled: boolean) => invoke<void>("save_click_through", { enabled }),
  telemetry: () => invoke<Telemetry>("read_telemetry"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  saveRiotId: (riotId: RiotId | null) => invoke<RiotId | null>("save_riot_id", { riotId }),
  saveWidget: (widget: Widget) => invoke<void>("save_widget", { widget }),
  saveChampion: (id: number | null, entry: Champion) =>
    invoke<number>("save_champion", { id, entry }),
  deleteChampion: (id: number) => invoke<void>("delete_champion", { id }),
  saveScenario: (id: number | null, scenario: Scenario) =>
    invoke<number>("save_scenario", { id, scenario }),
  deleteScenario: (id: number) => invoke<void>("delete_scenario", { id }),
  recordSimulation: (simulation: Simulation, durationSeconds: number) =>
    invoke<void>("record_simulation", {
      startedAt: simulation.startedAt,
      label: simulation.scenario.name,
      durationSeconds,
    }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "An unexpected error occurred.";
}
