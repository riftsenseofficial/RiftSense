import { Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import { useState } from "react";
import { backend } from "./backend";
import { preferences, roles, tiers, type Champion, type ChampionEntry, type Mutate, type Role } from "./types";
import { Empty, PageTitle } from "./ui";

const newChampion: Champion = { role: "Mid", champion: "", tier: "A", preference: "Pick", notes: "" };

export function Pool({
  entries,
  ready,
  busy,
  mutate,
}: {
  entries: ChampionEntry[];
  ready: boolean;
  busy: boolean;
  mutate: Mutate;
}) {
  const [role, setRole] = useState<Role | "All">("All");
  const [editor, setEditor] = useState<ChampionEntry | "new" | null>(null);
  const filtered = role === "All" ? entries : entries.filter((entry) => entry.role === role);

  return (
    <>
      <PageTitle title="Champion Pool" description="Organize your picks, bans, and notes by role."
        action={<button className="button button-primary" disabled={!ready || busy} onClick={() => setEditor("new")}><Plus size={16} aria-hidden="true" /> Add champion</button>} />
      {editor && (
        <ChampionEditor
          key={editor === "new" ? editor : editor.id}
          initial={editor === "new" ? { ...newChampion, role: role === "All" ? newChampion.role : role } : editor}
          id={editor === "new" ? null : editor.id}
          busy={busy}
          mutate={mutate}
          close={() => setEditor(null)}
        />
      )}
      <section className="panel">
        <div className="panel-heading pool-filters" aria-label="Filter by role">
          {(["All", ...roles] as const).map((option) => (
            <button key={option} className="filter-chip" aria-pressed={role === option} onClick={() => setRole(option)}>{option}</button>
          ))}
        </div>
        {filtered.length ? (
          <div className="table-scroller">
            <table className="pool-table">
              <thead><tr><th>Champion</th><th>Role</th><th>Tier</th><th>Preference</th><th>Notes</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {filtered.map((entry) => (
                  <tr key={entry.id}>
                    <th scope="row">{entry.champion}</th><td>{entry.role}</td>
                    <td><span className={`tag ${entry.tier === "S" ? "tag-blue" : ""}`}>{entry.tier}</span></td>
                    <td>{entry.preference}</td><td>{entry.notes || "—"}</td>
                    <td><button className="icon-button" aria-label={`Edit ${entry.champion}`} disabled={busy} onClick={() => setEditor(entry)}><Pencil size={15} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={UsersRound} title="No saved champions">Choose another role or add a champion to your pool.</Empty>
        )}
      </section>
    </>
  );
}

function ChampionEditor({ initial, id, busy, mutate, close }: {
  initial: Champion;
  id: number | null;
  busy: boolean;
  mutate: Mutate;
  close: () => void;
}) {
  const [entry, setEntry] = useState(initial);
  return (
    <form className="panel" onSubmit={async (event) => {
      event.preventDefault();
      if (await mutate(() => backend.saveChampion(id, entry))) close();
    }}>
      <div className="panel-heading"><h2>{id === null ? "Add champion" : `Edit ${initial.champion}`}</h2></div>
      <div className="form-grid">
        <label>Champion<input autoFocus required maxLength={48} value={entry.champion} onChange={(event) => setEntry({ ...entry, champion: event.target.value })} /></label>
        <label>Role<select value={entry.role} onChange={(event) => setEntry({ ...entry, role: event.target.value as Champion["role"] })}>{roles.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label>Tier<select value={entry.tier} onChange={(event) => setEntry({ ...entry, tier: event.target.value as Champion["tier"] })}>{tiers.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label>Preference<select value={entry.preference} onChange={(event) => setEntry({ ...entry, preference: event.target.value as Champion["preference"] })}>{preferences.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label className="form-wide">Notes<textarea rows={2} maxLength={240} value={entry.notes} onChange={(event) => setEntry({ ...entry, notes: event.target.value })} /></label>
      </div>
      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={busy}>Save champion</button>
        <button type="button" className="button button-secondary" onClick={close} disabled={busy}>Cancel</button>
        {id !== null && (
          <button type="button" className="button button-danger form-end" disabled={busy} onClick={async () => {
            if (await mutate(() => backend.deleteChampion(id))) close();
          }}><Trash2 size={15} aria-hidden="true" /> Remove champion</button>
        )}
      </div>
    </form>
  );
}
