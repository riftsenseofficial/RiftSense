import {
  ArrowDownRight,
  ArrowRight,
  CalendarDays,
  FlaskConical,
  Layers3,
  Radar,
  Radio,
  Swords,
  UsersRound,
} from "lucide-react";
import { clientTitle } from "./clientView";
import type { AppData, ClientActivity, Simulation } from "./types";
import { Empty, PageTitle, duration } from "./ui";

const shortcuts = [
  { to: "draft", title: "Draft Desk", detail: "Review your picks and bans", icon: Swords },
  { to: "live", title: "Live View", detail: "Inspect the current session", icon: Radio },
  { to: "studio", title: "Overlay Studio", detail: "Configure your widget layout", icon: Layers3 },
];

export function Dashboard({ data, simulation, activity }: { data: AppData | null; simulation: Simulation | null; activity: ClientActivity }) {
  const live = activity.kind !== "idle";
  const metrics = [
    { label: "Champion pool", value: data?.champions.length, detail: "Saved role entries", icon: UsersRound, route: "pool" },
    { label: "Overlay widgets", value: data?.widgets.filter((widget) => widget.visible).length, detail: "Visible in Studio", icon: Layers3, route: "studio" },
    { label: "Test scenarios", value: data?.scenarios.length, detail: "Saved in Test Lab", icon: FlaskConical, route: "lab" },
  ];

  return (
    <>
      <PageTitle title="Overview" description="Your draft, live session, and overlay tools in one workspace." />
      <section className="session-hero" aria-labelledby="session-hero-title">
        <div className="hero-radar" aria-hidden="true">
          <span className="radar-ring radar-ring-large" />
          <span className="radar-ring radar-ring-middle" />
          <span className="radar-ring radar-ring-small" />
          <span className="radar-point radar-point-top" />
          <span className="radar-point radar-point-bottom" />
          <Radar size={88} strokeWidth={0.8} />
        </div>
        <div className="hero-content">
          <span className="hero-status"><span className={`status-dot ${simulation || live ? "status-dot-blue" : ""}`} />{simulation ? "Simulation running" : live ? "Riot feed active" : "Standing by"}</span>
          <h2 id="session-hero-title">{simulation ? simulation.scenario.name : live ? clientTitle(activity) : "No active match"}</h2>
          <p>{simulation ? simulation.scenario.data.focus : live ? activity.kind === "draft" ? "Review locked allied picks and plan your draft." : "Review the team comparison and objectives reported by the client." : "Review your champion pool or run a simulated session while you wait."}</p>
          <div className="flex flex-wrap gap-2.5">
            {live && !simulation ? <a href={activity.kind === "draft" ? "#draft" : "#live"} className="button button-primary"><Radio size={16} aria-hidden="true" />{activity.kind === "draft" ? "Open Draft Desk" : "Open Live View"}<ArrowRight size={15} aria-hidden="true" /></a>
              : <a href="#lab" className="button button-primary"><FlaskConical size={16} aria-hidden="true" />{simulation ? "Manage simulation" : "Open Test Lab"}<ArrowRight size={15} aria-hidden="true" /></a>}
            <a href="#draft" className="button button-secondary">Draft Desk</a>
          </div>
        </div>
      </section>
      <section className="overview-metrics" aria-label="Workspace summary">
        {metrics.map(({ label, value, detail, icon: Icon, route }) => (
          <a className="metric-card panel" key={route} href={`#${route}`}>
            <span className="icon-tile"><Icon size={19} aria-hidden="true" /></span>
            <ArrowDownRight className="metric-arrow" size={17} aria-hidden="true" />
            <strong>{value ?? "—"}</strong>
            <h2>{label}</h2>
            <p>{detail}</p>
          </a>
        ))}
      </section>
      <div className="overview-bottom">
        <section className="panel">
          <div className="panel-heading"><h2>Recent sessions</h2><CalendarDays size={17} aria-hidden="true" /></div>
          {data?.sessions.length ? (
            <ul className="row-list">
              {data.sessions.slice(0, 5).map((session) => (
                <li key={session.id} className="data-row session-row">
                  <span className="icon-tile small"><Radio size={16} aria-hidden="true" /></span>
                  <div className="row-main">
                    <strong>{session.label}</strong>
                    <span>{new Date(session.startedAt).toLocaleDateString(undefined, { dateStyle: "medium" })} · {session.kind === "Match" && session.durationSeconds === 0 ? "Duration unavailable" : duration(session.durationSeconds)}</span>
                  </div>
                  <span className="tag">{session.kind}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon={CalendarDays} title="No saved sessions">Completed matches and simulations appear here.</Empty>
          )}
        </section>
        <section className="panel">
          <div className="panel-heading"><h2>Quick access</h2></div>
          <ul className="row-list">
            {shortcuts.map(({ to, title, detail, icon: Icon }) => (
              <li key={to}>
                <a className="data-row shortcut" href={`#${to}`}>
                  <span className="icon-tile small"><Icon size={16} aria-hidden="true" /></span>
                  <span className="row-main"><strong>{title}</strong><span>{detail}</span></span>
                  <ArrowRight size={16} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
