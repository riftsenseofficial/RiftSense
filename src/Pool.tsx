import { Ban, ClipboardList, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import { useState } from "react";
import { backend } from "./backend";
import { playstyles, preferences, roles, tiers, type Champion, type ChampionEntry, type Mutate, type Role } from "./types";
import { Empty, PageTitle } from "./ui";

const newChampion: Champion = {
  role: "Mid", champion: "", tier: "A", preference: "Pick", style: "Comfort", notes: "", matchupNotes: "",
};

const priority = (entry: ChampionEntry) => "SABC".indexOf(entry.tier);

export function Pool({ entries, ready, busy, mutate }: {
  entries: ChampionEntry[];
  ready: boolean;
  busy: boolean;
  mutate: Mutate;
}) {
  const [role, setRole] = useState<Role | "All">("All");
  const [editor, setEditor] = useState<ChampionEntry | "new" | null>(null);
  const sorted = [...entries].sort((left, right) =>
    priority(left) - priority(right) || left.champion.localeCompare(right.champion));
  const picks = sorted.filter((entry) => entry.preference !== "Ban");
  const bans = sorted.filter((entry) => entry.preference === "Ban");
  const groups = role === "All" ? roles : [role];
  const edit = (entry: ChampionEntry) => {
    setEditor(entry);
    document.querySelector("main")?.scrollTo(0, 0);
  };

  return (
    <>
      <PageTitle title="Champion Pool" description="Manage role priorities, pick styles, and matchup notes for Draft Desk."
        action={<button className="button button-primary" disabled={!ready || busy} onClick={() => setEditor("new")}><Plus size={16} aria-hidden="true" /> Add champion</button>} />
      {editor && <ChampionEditor key={editor === "new" ? editor : editor.id}
        initial={editor === "new" ? { ...newChampion, role: role === "All" ? newChampion.role : role } : editor}
        id={editor === "new" ? null : editor.id} busy={busy} mutate={mutate} close={() => setEditor(null)} />}
      <div className="command-columns">
        <section className="panel">
          <div className="panel-heading"><h2>Role priorities</h2><span className="tag">{picks.length} picks</span></div>
          <div className="section-controls pool-filters" aria-label="Filter by role">
            {(["All", ...roles] as const).map((option) => (
              <button key={option} className="filter-chip" aria-pressed={role === option} onClick={() => setRole(option)}>{option}</button>
            ))}
          </div>
          {picks.some((entry) => groups.includes(entry.role)) ? (
            <div className="pool-groups">
              {groups.map((group) => {
                const matching = picks.filter((entry) => entry.role === group);
                return matching.length > 0 && <section className="pool-group" key={group}>
                  <h3>{group}</h3>
                  <ul>{matching.map((entry) => <PoolRow key={entry.id} entry={entry} busy={busy} edit={() => edit(entry)} />)}</ul>
                </section>;
              })}
            </div>
          ) : (
            <Empty icon={UsersRound} title="No picks for this view">Choose another role or add a champion to your pool.</Empty>
          )}
        </section>
        <section className="panel">
          <div className="panel-heading"><h2>Priority bans</h2><Ban size={17} aria-hidden="true" /></div>
          {bans.length ? <ul className="row-list">
            {bans.map((entry) => <PoolRow key={entry.id} entry={entry} busy={busy} edit={() => edit(entry)} ban />)}
          </ul> : <Empty icon={Ban} title="No priority bans">Save a champion with Ban as its preference.</Empty>}
          <div className="panel-foot"><a className="inline-link" href="#draft"><ClipboardList size={15} aria-hidden="true" /> Open Draft Desk</a></div>
        </section>
      </div>
    </>
  );
}

function PoolRow({ entry, busy, edit, ban = false }: {
  entry: ChampionEntry; busy: boolean; edit: () => void; ban?: boolean;
}) {
  return (
    <li className="data-row pool-entry">
      <span className={`tier-mark tier-${entry.tier.toLowerCase()}`} title={entry.tier === "C" ? "Legacy C tier" : `Tier ${entry.tier}`}>{entry.tier}</span>
      <div className="row-main">
        <div className="pool-entry-name"><strong>{entry.champion}</strong><span className="tag">{ban ? entry.role : entry.style}</span>{entry.preference === "Flex" && <span className="tag">Flex</span>}</div>
        {entry.matchupNotes && <span>{entry.matchupNotes}</span>}
        {entry.notes && <span>{entry.notes}</span>}
      </div>
      <button className="icon-button" aria-label={`Edit ${entry.champion}, ${entry.role}`} disabled={busy} onClick={edit}><Pencil size={15} aria-hidden="true" /></button>
    </li>
  );
}

function ChampionEditor({ initial, id, busy, mutate, close }: {
  initial: Champion; id: number | null; busy: boolean; mutate: Mutate; close: () => void;
}) {
  const [entry, setEntry] = useState(initial);
  return (
    <form className="panel" onSubmit={async (event) => {
      event.preventDefault();
      if (await mutate(() => backend.saveChampion(id, entry))) close();
    }}>
      <div className="panel-heading"><h2>{id === null ? "Add champion" : `Edit ${initial.champion}`}</h2></div>
      <div className="form-grid pool-form">
        <label>Champion<input autoFocus required maxLength={48} value={entry.champion} onChange={(event) => setEntry({ ...entry, champion: event.target.value })} /></label>
        <label>Role<select value={entry.role} onChange={(event) => setEntry({ ...entry, role: event.target.value as Champion["role"] })}>{roles.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label>Tier<select value={entry.tier} onChange={(event) => setEntry({ ...entry, tier: event.target.value as Champion["tier"] })}>{tiers.map((option) => <option key={option}>{option}</option>)}{initial.tier === "C" && <option value="C">C (legacy)</option>}</select></label>
        <label>Preference<select value={entry.preference} onChange={(event) => setEntry({ ...entry, preference: event.target.value as Champion["preference"] })}>{preferences.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label>Pick style<select value={entry.style} onChange={(event) => setEntry({ ...entry, style: event.target.value as Champion["style"] })}>{playstyles.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label className="form-wide">Matchup notes<textarea rows={2} maxLength={240} value={entry.matchupNotes} onChange={(event) => setEntry({ ...entry, matchupNotes: event.target.value })} /></label>
        <label className="form-wide">General notes<textarea rows={2} maxLength={240} value={entry.notes} onChange={(event) => setEntry({ ...entry, notes: event.target.value })} /></label>
      </div>
      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={busy}>Save champion</button>
        <button type="button" className="button button-secondary" onClick={close} disabled={busy}>Cancel</button>
        {id !== null && <button type="button" className="button button-danger form-end" disabled={busy} onClick={async () => {
          if (await mutate(() => backend.deleteChampion(id))) close();
        }}><Trash2 size={15} aria-hidden="true" /> Remove champion</button>}
      </div>
    </form>
  );
}
