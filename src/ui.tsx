import { Activity, ArrowRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import logo from "./assets/logo-app.png";
import type { Telemetry } from "./types";

export function RiftSenseBrand({ className = "" }: { className?: string }) {
  return <a className={`brand ${className}`} href="#dashboard" aria-label="RiftSense overview">
    <span className="brand-mark"><img src={logo} alt="" width={34} height={34} /></span>
    <span>Rift<span>Sense</span></span>
  </a>;
}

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

export function TelemetryPulse({ enabled, reading, failure }: {
  enabled: boolean;
  reading: Telemetry | null;
  failure: boolean;
}) {
  const memory = reading?.memoryTotalBytes
    ? Math.round(100 * reading.memoryUsedBytes / reading.memoryTotalBytes)
    : null;
  const cpu = reading?.cpuPercent;
  const readings = `CPU ${cpu == null ? "—" : `${Math.round(cpu)}%`} · RAM ${memory == null ? "—" : `${memory}%`}`;
  const label = failure ? "Unavailable" : !enabled ? "Paused" : readings;
  return <div className="telemetry-pulse" title={`System monitor · ${label}`}>
    <Activity size={16} aria-hidden="true" />
    <span>{label}</span>
  </div>;
}
