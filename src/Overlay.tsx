import { listen } from "@tauri-apps/api/event";
import { Activity, Clock3, Layers3 } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { backend } from "./backend";
import { alliedPicks, controlsFor, gamePhase, simulationSeconds } from "./simulation";
import type { OverlayFrame, OverlaySession, Widget } from "./types";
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

export function WidgetContent({ widget, session, seconds }: {
  widget: Widget;
  session: OverlaySession | null;
  seconds: number;
}) {
  const Icon = widget.id === "session-clock" ? Clock3 : widget.id === "draft-notes" ? Layers3 : Activity;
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
    <span className="overlay-card-title"><Icon size={14} aria-hidden="true" />{widget.label}<small>TEST LAB</small></span>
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

export function OverlayWindow() {
  const [frame, setFrame] = useState<OverlayFrame | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const session = frame?.session ?? null;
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
    {frame?.widgets.filter((widget) => widget.visible).map((widget) => <section key={widget.id}
      className="native-widget" data-widget={widget.id} style={widgetStyle(widget)}>
      <WidgetContent widget={widget} session={session} seconds={seconds} />
    </section>)}
  </main>;
}
