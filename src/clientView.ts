import { roles, type ClientActivity, type DraftBoard, type DraftSlots, type Side, type WorkspaceMode } from "./types";

export const idleActivity: ClientActivity = { kind: "idle" };

export const modeLabels: Record<WorkspaceMode, string> = {
  standby: "STANDBY",
  testLab: "TEST LAB",
  liveClient: "LIVE CLIENT",
};

export function clientTitle(activity: ClientActivity): string {
  if (activity.kind === "draft") return "Champion select";
  if (activity.kind === "match") return activity.data ? "Match in progress" : "Waiting for match data";
  return "Standby";
}

const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function draftFromClient(activity: ClientActivity, board: DraftBoard): DraftBoard {
  if (activity.kind === "idle") return board;
  if (activity.kind === "match") {
    const picks = (side: Side): DraftSlots => roles.map((role) =>
      activity.data?.players.find((player) => player.side === side && player.role === role)?.champion ?? null);
    return { ...board, bluePicks: picks("Blue"), redPicks: picks("Red"),
      blueBans: roles.map(() => null), redBans: roles.map(() => null), acceptMirrors: true };
  }

  const official = activity.draft?.picks ?? roles.map(() => null);
  const known = new Set(official.flatMap((name) => name ? [nameKey(name)] : []));
  const removeTaken = (name: string | null) => name !== null && !known.has(nameKey(name)) ? name : null;
  const bluePicks = official.map((pick, index) => pick ?? removeTaken(board.bluePicks[index]));
  const redPicks = board.redPicks.map(removeTaken);
  const revealed = new Set([...bluePicks, ...redPicks].flatMap((name) => name ? [nameKey(name)] : []));
  const removeBannedPick = (name: string | null) => name !== null && !revealed.has(nameKey(name)) ? name : null;
  return {
    ...board, side: "Blue", bluePicks, redPicks, acceptMirrors: true,
    blueBans: board.blueBans.map(removeBannedPick), redBans: board.redBans.map(removeBannedPick),
  };
}
