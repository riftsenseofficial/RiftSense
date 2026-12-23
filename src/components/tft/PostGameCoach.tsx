import { useState } from 'react';
import { fromMatch, history, review, type Finish } from '../../engine/tftReview';

const key = 'riftsense:tft:ranked-journal:v1';
const field = 'rounded-md border border-line bg-obsidian-bar px-3 py-2 text-sm text-ink';
const action = 'rounded-md bg-brand-primary px-4 py-2 text-sm font-semibold text-white';
function loadJournal() {
  try { return { rows: history(JSON.parse(localStorage.getItem(key) ?? '[]')), error: '' }; }
  catch { return { rows: [], error: 'Local history unavailable. Reset to start a new journal.' }; }
}

export default function PostGameCoach() {
  const [{ rows, error }, setJournal] = useState(loadJournal);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const report = review(rows);
  function save(next: Finish[]) {
    const clean = history(next);
    try {
      localStorage.setItem(key, JSON.stringify(clean));
      setJournal({ rows: clean, error: '' });
      setNotice('Saved on this device · ' + clean.length + ' games');
    } catch { setNotice('Storage unavailable. Changes were not saved.'); }
  }
  return <section className="space-y-5 text-ink">
    <header>
      <p className="text-xs font-semibold uppercase tracking-widest text-brand-accent">Ranked TFT / Post-game</p>
      <h2 className="mt-2 text-2xl font-bold">Your last {report?.recent.length ?? 0} games</h2>
      <p className="text-sm text-ink-muted">One local journal per device profile. Keep one player and set per journal. Last 100 saved, latest 20 reviewed.</p>
    </header>
    {report && <>
      <div className="grid grid-cols-3 gap-4 border-y border-line py-4">
        {Object.entries({'Avg. placement': report.average.toFixed(2), 'Top 4': Math.round(100*report.top/report.recent.length)+'%', Wins: report.wins}).map(([name,value]) =>
          <div key={name}><div className="text-xs text-ink-muted">{name}</div><strong className="text-3xl">{value}</strong></div>)}
      </div>
      <div className="border-l-2 border-brand-accent bg-obsidian-card p-4">
        <h3 className="font-semibold">Review focus · {report.flagged.length} bottom-four finishes with 20+ gold left</h3>
        <p className="mt-1 text-sm">{report.focus}</p>
        <p className="mt-2 text-xs text-ink-muted">Rule-based prompt. Final stats alone cannot establish a missed roll or level timing.</p>
      </div>
    </>}
    <fieldset disabled={busy || !!error} className="space-y-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        save([...rows, { id: 'manual-'+crypto.randomUUID(), time: Date.now(),
          place: Number(data.get('Place')), level: Number(data.get('Level')), gold: Number(data.get('Gold left')) }]);
        e.currentTarget.reset();
      }}>
        {(['Place','Level','Gold left'] as const).map((name,i) =>
          <label key={name} className="grid gap-1 text-xs text-ink-muted">{name}
            <input required name={name} type="number" min={i===2?0:1} max={[8,20,9999][i]} className={field+' w-28'} />
          </label>)}
        <button className={action}>Log finished game</button>
      </form>
      <details className="text-sm">
        <summary className="cursor-pointer text-brand-accent">Import Riot Match-V1 JSON</summary>
        <p className="my-2 text-ink-muted">Select one or more ranked match files or JSON arrays. Use the same player throughout. Manual entries are separate.</p>
        <form className="flex flex-wrap gap-3" onSubmit={async e => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          setBusy(true);
          try {
            const incoming: Finish[] = [];
            for (const file of data.getAll('match-files')) {
              if (!(file instanceof File) || file.size > 5000000) throw Error('Choose files under 5 MB.');
              const json = JSON.parse(await file.text());
              for (const m of Array.isArray(json) ? json : [json])
                incoming.push(fromMatch(m, String(data.get('player'))));
            }
            if (!incoming.length) throw Error('Empty import.');
            save([...rows,...incoming]);
            form.reset();
          } catch (err) { setNotice(err instanceof Error ? err.message : 'Import failed.'); }
          finally { setBusy(false); }
        }}>
          <input name="player" aria-label="Player PUUID" placeholder="Player PUUID" required className={field} />
          <input name="match-files" aria-label="Match JSON" type="file" multiple required accept=".json" className={field} />
          <button className={action}>Import</button>
        </form>
      </details>
    </fieldset>
    <p role="status" className="text-sm text-ink-muted">{notice || error || (!report && 'Log your first result to start the review.')}</p>
    {report && <table className="w-full text-left text-sm">
      <thead className="text-ink-muted"><tr><th>Date</th><th>Place</th><th>Level</th><th>Gold left</th><th>Review</th><th>Entry</th></tr></thead>
      <tbody>{report.recent.map(r => <tr key={r.id} className="border-t border-line">
        <td className="py-2">{new Date(r.time).toLocaleDateString()}</td><td>#{r.place}</td><td>{r.level}</td><td>{r.gold}</td>
        <td className="text-brand-accent">{report.flagged.includes(r) ? 'Check last shop' : '—'}</td>
        <td><button disabled={busy} onClick={() => save(rows.filter(x => x.id!==r.id))}>Remove</button></td>
      </tr>)}</tbody>
    </table>}
    {(rows.length>0 || error) && <details><summary className="cursor-pointer text-xs text-ink-muted">Reset journal</summary>
      <button disabled={busy} className={field} onClick={() => save([])}>Delete all local results</button>
    </details>}
  </section>;
}
