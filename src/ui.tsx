import { ArrowRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Telemetry } from "./types";

export function PageTitle({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

export function Empty({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="icon-tile"><Icon size={22} aria-hidden="true" /></span>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function RouteButton({ to, children }: { to: string; children: ReactNode }) {
  return <a className="button button-primary" href={`#${to}`}>{children}<ArrowRight size={15} aria-hidden="true" /></a>;
}

export function elapsedSince(startedAt: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
}

export function duration(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function TelemetryPanel({
  enabled,
  reading,
  failure,
}: {
  enabled: boolean;
  reading: Telemetry | null;
  failure: boolean;
}) {
  const ramPercent = reading?.memoryTotalBytes
    ? Math.round(100 * reading.memoryUsedBytes / reading.memoryTotalBytes)
    : null;
  const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
  return (
    <div className="system-monitor">
      <div className="monitor-title"><span className={`status-dot ${enabled && reading ? "status-dot-blue" : ""}`} /> System monitor</div>
      {!enabled || failure ? (
        <p>{failure ? "Readings unavailable" : "Readings paused"}</p>
      ) : (
        <>
          <Meter label="CPU" value={reading?.cpuPercent ?? null} />
          <Meter
            label="RAM"
            value={ramPercent}
            title={reading?.memoryTotalBytes ? `${gib(reading.memoryUsedBytes)} / ${gib(reading.memoryTotalBytes)} GiB` : undefined}
          />
        </>
      )}
    </div>
  );
}

function Meter({ label, value, title }: { label: string; value: number | null; title?: string }) {
  return (
    <div className="meter" title={title}>
      <div><span>{label}</span><span>{value === null ? "—" : `${Math.round(value)}%`}</span></div>
      <progress aria-label={`${label} usage`} value={value ?? 0} max={100} />
    </div>
  );
}
