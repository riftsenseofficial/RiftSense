import { ArrowRight, Ban, Crosshair, RotateCcw, Shield, Swords, Target } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { backend, errorMessage } from "./backend";
import { championNames } from "./championNames";
import { clientTitle, modeLabels } from "./clientView";
import { roles, type ChampionEntry, type ClientActivity, type Composition, type DraftBoard, type DraftReview, type Recommendation, type Side, type Simulation, type WorkspaceMode } from "./types";
import { PageTitle } from "./ui";

const emptySlots = () => Array<null>(5).fill(null);

export function newDraft(): DraftBoard {
  return { bluePicks: emptySlots(), redPicks: emptySlots(), blueBans: emptySlots(), redBans: emptySlots(), side: "Blue", role: "Mid" };
}

type SlotGroup = "bluePicks" | "redPicks" | "blueBans" | "redBans";

const sides = ["Blue", "Red"] as const;

export function Draft({ simulation, activity, mode, champions, ready, board, update }: {
  simulation: Simulation | null;
  activity: ClientActivity;
  mode: WorkspaceMode;
  champions: ChampionEntry[];
  ready: boolean;
  board: DraftBoard;
  update: (board: DraftBoard) => void;
}) {
  const draft = simulation && simulation.scenario.kind !== "Overlay" ? simulation.scenario : null;
  const clientDraft = activity.kind === "draft" ? activity.draft : null;
  const sideLabel = (side: Side) => activity.kind === "draft"
    ? side === "Blue" ? "Allied team" : "Opposing team"
    : `${side} team`;
  const [review, setReview] = useState<DraftReview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(ready);
  const options = useMemo(() => [...new Set([...championNames, ...champions.map(({ champion }) => champion)])]
    .sort((left, right) => left.localeCompare(right)), [champions]);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    setLoading(true);
    setError("");
    void backend.reviewDraft(board).then(
      (result) => { if (active) setReview(result); },
      (reason: unknown) => { if (active) { setReview(null); setError(errorMessage(reason)); } },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [board, champions, ready]);

  const setSlot = (group: SlotGroup, index: number, value: string | null) => {
    update({ ...board, [group]: board[group].map((slot, slotIndex) => slotIndex === index ? value : slot) });
  };
  const picks = [...board.bluePicks, ...board.redPicks];
  const bans = [...board.blueBans, ...board.redBans];
  const slot = (group: SlotGroup, side: Side, index: number, type: "pick" | "ban", role?: string) => {
    const value = board[group][index];
    const unavailable = type === "pick" ? [...picks, ...bans] : [...picks, ...board[group]];
    const available = options.filter((name) => name === value || !unavailable.includes(name));
    const label = role ? `${side} ${role} pick` : `${side} ban ${index + 1}`;
    const locked = activity.kind === "match" || (!!draft && type === "pick") || (group === "bluePicks" && !!clientDraft?.picks[index]);
    return <select key={label} className={`draft-select ${value ? "draft-select-filled" : ""}`} aria-label={label}
      value={value ?? ""} disabled={locked} onChange={(event) => setSlot(group, index, event.target.value || null)}>
      <option value="">{type === "pick" ? "Unrevealed" : "Open ban"}</option>
      {value && !available.includes(value) && <option>{value}</option>}
      {available.map((name) => <option key={name}>{name}</option>)}
    </select>;
  };

  return (
    <>
      <PageTitle title="Draft Command Center" description="Enter revealed champions and review choices from your personal pool."
        action={draft ? <a className="button button-secondary" href="#lab">Edit test lineup</a>
          : activity.kind !== "match" && <button className="button button-secondary" onClick={() => update(newDraft())}><RotateCcw size={15} aria-hidden="true" /> Reset board</button>} />
      <section className="panel draft-board">
        <div className="panel-heading">
          <div><h2>{draft ? draft.name : activity.kind !== "idle" ? clientTitle(activity) : "Draft board"}</h2><p>{draft ? draft.data.focus
            : activity.kind === "draft" ? "LCU fills locked allied picks. Enter opponents only after the client reveals them."
            : activity.kind === "match" ? "Teams from the active match feed." : "Manual draft review · No active draft"}</p></div>
          <span className={`tag ${mode !== "standby" ? "tag-blue" : ""}`}>{modeLabels[mode]}</span>
        </div>
        <div className="match-table">
          <div className="match-team blue-team"><span className="status-dot status-dot-blue" /> {sideLabel("Blue")}</div>
          <div className="match-table-label">Role</div>
          <div className="match-team red-team"><span className="status-dot" /> {sideLabel("Red")}</div>
          {roles.map((role, index) => (
            <div className="match-row" key={role}>
              {slot("bluePicks", "Blue", index, "pick", role)}
              <span className="match-role">{role}</span>
              {slot("redPicks", "Red", index, "pick", role)}
            </div>
          ))}
        </div>
        {!!clientDraft?.unassigned.length && <p className="panel-copy">Locked allies without an assigned role · {clientDraft.unassigned.join(", ")}</p>}
        {activity.kind !== "match" && <div className="ban-board">
          {sides.map((side) => <div key={side} className={side === "Blue" ? "blue-team" : "red-team"}>
            <h3><Ban size={14} aria-hidden="true" /> {activity.kind === "draft" ? side === "Blue" ? "Allied" : "Opposing" : side} bans</h3>
            <div className="ban-slots">{Array.from({ length: 5 }, (_, index) => slot(side === "Blue" ? "blueBans" : "redBans", side, index, "ban"))}</div>
          </div>)}
        </div>}
      </section>
      {error && <div className="notice notice-warning" role="alert">{error}</div>}
      {loading && !review && <div className="notice" role="status">Reviewing draft…</div>}
      <div className="analytics-grid">
        <CompositionPanel side={sideLabel("Blue")} composition={review?.blue} />
        <CompositionPanel side={sideLabel("Red")} composition={review?.red} />
      </div>
      {activity.kind !== "match" && <section className="panel">
        <div className="panel-heading">
          <div><h2>Pool recommendations</h2><p>Ranked by saved priority, role, and the revealed board.</p></div>
          <a className="inline-link" href="#pool">Open pool <ArrowRight size={15} aria-hidden="true" /></a>
        </div>
        <div className="recommendation-filters">
          {activity.kind !== "draft" && <label>Your side<select value={board.side} onChange={(event) => update({ ...board, side: event.target.value as Side })}>{sides.map((side) => <option key={side}>{side}</option>)}</select></label>}
          <label>Role<select value={board.role} onChange={(event) => update({ ...board, role: event.target.value as DraftBoard["role"] })}>{roles.map((role) => <option key={role}>{role}</option>)}</select></label>
        </div>
        <div className="analytics-grid recommendation-grid" aria-busy={loading}>
          <Recommendations title="Available picks" list={review?.picks} empty="No eligible pool picks for this role and board." />
          <Recommendations title="Priority bans" list={review?.bans} empty="No eligible priority bans for open opposing roles." />
        </div>
      </section>}
      <section className="panel win-panel">
        <div className="panel-heading"><h2>Win conditions</h2><Target size={17} aria-hidden="true" /></div>
        {review ? <ul>{review.winConditions.map((condition) => <li key={condition}>{condition}</li>)}</ul>
          : <p className="panel-copy">Reveal picks in the desktop app to review a composition.</p>}
      </section>
    </>
  );
}

function CompositionPanel({ side, composition }: { side: string; composition?: Composition }) {
  const damage = composition?.damage;
  const level = (score: number) => score >= 8 ? "High" : score >= 4 ? "Moderate" : "Low";
  return (
    <section className="panel composition-panel">
      <div className="panel-heading"><h2>{side} composition</h2>{composition && <span className="tag">{composition.profiled}/{composition.revealed} profiled</span>}</div>
      {composition && damage ? (
        <div className="composition-body">
          <div className="damage-track" aria-label="Estimated damage profile">{damage.map((share, index) => <span key={index} style={{ width: `${share}%` }} />)}</div>
          <div className="damage-key">{["AD", "AP", "True"].map((label, index) => <span key={label}><i /> {label} <strong>{damage[index]}%</strong></span>)}</div>
          <div className="composition-traits">
            <span><Crosshair size={15} aria-hidden="true" /> CC <strong>{level(composition.cc)}</strong></span>
            <span><Swords size={15} aria-hidden="true" /> Engage <strong>{level(composition.engage)}</strong></span>
            <span><Shield size={15} aria-hidden="true" /> Peel <strong>{level(composition.peel)}</strong></span>
          </div>
          <p>Estimated from known champion kits. Unprofiled picks are omitted.</p>
        </div>
      ) : <p className="panel-copy">{composition?.revealed ? "No profiles available for these revealed picks." : "Awaiting revealed picks."}</p>}
    </section>
  );
}

function Recommendations({ title, list, empty }: { title: string; list?: Recommendation[]; empty: string }) {
  return <section className="recommendations">
    <h3>{title}</h3>
    {list?.length ? <ul>{list.map((item) => <li className="data-row" key={item.id}>
      <span className={`tier-mark tier-${item.tier.toLowerCase()}`}>{item.tier}</span>
      <div className="row-main">
        <div className="pool-entry-name"><strong>{item.champion}</strong><span className="tag">{title === "Priority bans" ? item.role : item.style}</span></div>
        <span>{item.reason}</span>{item.matchupNotes && <span className="matchup-note">{item.matchupNotes}</span>}
      </div>
    </li>)}</ul> : <p>{list ? empty : "Draft review is waiting for local data."}</p>}
  </section>;
}
