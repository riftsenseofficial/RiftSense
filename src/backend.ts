import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AppData,
  Champion,
  DraftBoard,
  DraftReview,
  LiveMatch,
  OverlayFrame,
  OverlaySession,
  Scenario,
  Settings,
  Simulation,
  Telemetry,
  Widget,
} from "./types";

export const desktop = isTauri();

export const backend = {
  read: () => invoke<AppData>("read_app_data"),
  reviewDraft: (board: DraftBoard) => invoke<DraftReview>("review_draft", { board }),
  liveMatch: () => invoke<LiveMatch | null>("read_live_match"),
  readOverlay: () => invoke<OverlayFrame>("read_overlay"),
  publishOverlay: (revision: number, session: OverlaySession | null) => invoke<void>("publish_overlay", { revision, session }),
  toggleOverlay: () => invoke<boolean>("toggle_overlay"),
  setClickThrough: (enabled: boolean) => invoke<void>("save_click_through", { enabled }),
  telemetry: () => invoke<Telemetry>("read_telemetry"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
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
