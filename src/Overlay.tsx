import { listen } from "@tauri-apps/api/event";
import { Activity, Clock3, Layers3 } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { backend } from "./backend";
import { BuildCompact } from "./build/BuildWorkspace";
import type { BuildPreview } from "./build/types";
import { clientTitle, idleActivity, modeLabels } from "./clientView";
import { alliedPicks, controlsFor, gamePhase, simulationSeconds } from "./simulation";
import type { ClientActivity, OverlayFrame, OverlaySession, Widget, WorkspaceMode } from "./types";
import { duration } from "./ui";

export const canvasWidth = 1280;
export const canvasHeight = 720;

export function widgetStyle(widget: Widget): CSSProperties {
  return {
    left: `${100 * widget.x / canvasWidth}%`,
    top: `${100 * widget.y / canvasHeight}%`,
    width: `${100 * widget.width / canvasWidth}%`,
    height: `${100 * widget.height / canvasHeight}%`,
    opacity: widget.opacity,
  };
}

export function useSimulationClock(session: OverlaySession | null) {
  const [now, setNow] = useState(Date.now);
  const active = !!session;
  useEffect(() => {
    if (!active) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [active]);
  return session ? simulationSeconds(session, now) : 0;
}

export function WidgetContent({ widget, session, activity, seconds, build, mode }: {
  widget: Widget;
  session: OverlaySession | null;
  activity: ClientActivity;
  seconds: number;
  build?: BuildPreview | null;
  mode?: WorkspaceMode;
}) {
  if (widget.id === "build-plan") return build
    ? <BuildCompact plan={build} mode={mode ?? "standby"} />
    : <><strong>Build Suggestions</strong><small>Choose a build to preview it here.</small></>;
  const Icon = widget.id === "session-clock" ? Clock3 : widget.id === "draft-notes" ? Layers3 : Activity;
  if (!session && activity.kind !== "idle") return <>
    <span className="overlay-card-title"><Icon size={14} aria-hidden="true" />{widget.label}<small>{modeLabels.liveClient}</small></span>
    <ClientWidget widget={widget} activity={activity} />
  </>;
  if (!session) return <>
    <span className="overlay-card-title"><Icon size={14} aria-hidden="true" />{widget.label}</span>
    <strong>Standby</strong>
    <small>Start a Test Lab simulation</small>
  </>;
  const controls = controlsFor(session);
  const phase = gamePhase(seconds, controls.phase);
  const champ = alliedPicks(controls).filter(Boolean);
  const opponents = controls.opponents.filter(Boolean);
  const gold = controls.goldDiff;
  const objectives = Object.entries(controls.objectives).map(([kind, objective]) =>
    objective.status === "Countdown" && objective.seconds > seconds
      ? `${kind} ${duration(objective.seconds - seconds)}`
      : `${kind} ${objective.status === "Cleared" ? "cleared" : "available"}`);
  return <>
    <span className="overlay-card-title"><Icon size={14} aria-hidden="true" />{widget.label}<small>{modeLabels.testLab}</small></span>
    {widget.id === "session-clock" ? <>
      <strong>{duration(seconds)}</strong><small>{phase} game</small>
    </> : widget.id === "draft-notes" ? <>
      <strong>{controls.role}{controls.champion ? ` · ${controls.champion}` : ""}</strong>
      <small>Allies · {champ.length ? champ.join(", ") : "Unrevealed"}</small>
      <small>Opponents · {opponents.length ? opponents.join(", ") : "Unrevealed"}</small>
    </> : <>
      <strong>{session.kind === "Draft" ? "Draft simulation" : `${phase} · ${duration(seconds)}`}{gold !== null ? ` · ${gold >= 0 ? "+" : ""}${gold.toLocaleString()}g` : ""}</strong>
      <small>{[...controls.threats, ...objectives].join(" · ") || session.data.focus}</small>
    </>}
  </>;
}

function ClientWidget({ widget, activity }: { widget: Widget; activity: Exclude<ClientActivity, { kind: "idle" }> }) {
  const lineups = widget.id === "draft-notes";
  if (activity.kind === "draft") {
    const allies = [...(activity.draft?.picks.filter(Boolean) ?? []), ...(activity.draft?.unassigned ?? [])];
    return <>
      <strong>{clientTitle(activity)}</strong>
      <small>{lineups && allies.length ? `Locked allies · ${allies.join(", ")}` : "Read-only draft feed"}</small>
    </>;
  }
  if (!activity.data) return <><strong>Waiting for match data</strong><small>League client reports an active match</small></>;
  const data = activity.data;
  const clock = duration(data.elapsedSeconds);
  if (lineups) return <>
    <strong>In-game lineups</strong>
    <small>Blue · {data.players.filter((player) => player.side === "Blue").map((player) => player.champion).join(", ") || "Awaiting data"}</small>
    <small>Red · {data.players.filter((player) => player.side === "Red").map((player) => player.champion).join(", ") || "Awaiting data"}</small>
  </>;
  if (widget.id === "session-clock") return <><strong>{clock}</strong><small>{gamePhase(data.elapsedSeconds)} game</small></>;
  const recent = data.objectives.reduce<(typeof data.objectives)[number] | undefined>((last, event) =>
    event.occurredAt <= data.elapsedSeconds && (!last || event.occurredAt >= last.occurredAt) ? event : last, undefined);
  return <>
    <strong>{gamePhase(data.elapsedSeconds)} · {clock}</strong>
    <small>{recent ? `${recent.kind} reported at ${duration(recent.occurredAt)}` : "Waiting for reported objective events"}</small>
  </>;
}

export function OverlayWindow() {
  const [frame, setFrame] = useState<OverlayFrame | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const session = frame?.mode === "testLab" ? frame.session : null;
  const activity = frame?.mode === "liveClient" ? frame.activity : idleActivity;
  const seconds = useSimulationClock(session);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const accept = (next: OverlayFrame) => {
      if (active) setFrame((old) => !old || old.revision <= next.revision ? next : old);
    };
    void (async () => {
      try {
        const remove = await listen<OverlayFrame>("riftsense-overlay", ({ payload }) => accept(payload));
        if (!active) { remove(); return; }
        unlisten = remove;
        accept(await backend.readOverlay());
      } catch {
        if (active) setUnavailable(true);
      }
    })();
    return () => { active = false; unlisten?.(); };
  }, []);

  return <main className="overlay-canvas-native" aria-label="RiftSense overlay">
    {unavailable && <span className="overlay-native-message" role="status">Overlay update connection unavailable</span>}
    {frame?.widgets.filter((widget) => widget.visible && (widget.id !== "build-plan" || frame.build)).map((widget) => <section key={widget.id}
      className="native-widget" data-widget={widget.id} style={widgetStyle(widget)}>
      <WidgetContent widget={widget} session={session} activity={activity} seconds={seconds} build={frame.build} mode={frame.mode} />
    </section>)}
  </main>;
}
