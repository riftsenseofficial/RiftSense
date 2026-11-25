import { CircleDot, Clock3, FlaskConical, Radio, Swords, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { roles, type ChampionEntry, type Simulation } from "./types";
import { Empty, PageTitle, RouteButton, duration, elapsedSince } from "./ui";

export function Draft({ simulation, champions }: { simulation: Simulation | null; champions: ChampionEntry[] }) {
  const draft = simulation?.scenario.kind === "Draft" ? simulation.scenario : null;
  return (
    <>
      <PageTitle title="Draft Desk" description="Review your personal picks and bans by role." />
      <section className="panel">
        {draft ? (
          <>
            <div className="panel-heading"><h2>{draft.name}</h2><span className="tag tag-blue">Simulation</span></div>
            <p className="panel-copy"><strong>Focus</strong> · {draft.data.focus}</p>
          </>
        ) : (
          <Empty icon={Swords} title="No active draft" action={<RouteButton to="lab">Open Test Lab</RouteButton>}>
            Start a Draft scenario to rehearse with your saved pool.
          </Empty>
        )}
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Draft notes by role</h2>
          <a className="button button-secondary" href="#pool"><UsersRound size={15} aria-hidden="true" /> Champion Pool</a>
        </div>
        <div className="role-grid">
          {roles.map((role) => (
            <div className="role-card" key={role}>
              <h3>{role}</h3>
              {champions.filter((entry) => entry.role === role).map((entry) => (
                <p key={entry.id} title={entry.notes}>{entry.champion} <span className="tag">{entry.preference}</span></p>
              ))}
              {!champions.some((entry) => entry.role === role) && <p>No saved entries</p>}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export function Live({ simulation }: { simulation: Simulation | null }) {
  const live = simulation?.scenario.kind === "Live" ? simulation : null;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  return (
    <>
      <PageTitle title="Live View" description="Inspect the current session and its elapsed time." />
      {!live ? (
        <section className="panel">
          <Empty icon={Radio} title="No active match" action={<RouteButton to="lab">Open Test Lab</RouteButton>}>
            Start a Live scenario to preview the session clock and focus panel with synthetic data.
          </Empty>
        </section>
      ) : (
        <section className="panel">
          <div className="panel-heading"><h2>{live.scenario.name}</h2><span className="tag tag-blue">Simulation</span></div>
          <div className="live-details">
            <div><Clock3 size={22} aria-hidden="true" /><p>Session clock</p><strong>{duration(live.scenario.data.elapsedSeconds + elapsedSince(live.startedAt, now))}</strong></div>
            <div><CircleDot size={22} aria-hidden="true" /><p>Focus</p><strong>{live.scenario.data.focus}</strong></div>
            <div><FlaskConical size={22} aria-hidden="true" /><p>Source</p><strong>Test Lab</strong></div>
          </div>
        </section>
      )}
    </>
  );
}
