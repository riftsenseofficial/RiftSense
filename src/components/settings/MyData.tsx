import { useState } from 'react';
import { CoachApiError, deleteAccount, exportMyData } from '../../coach/api';
import { emitAccessChanged } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { signOutClient } from '../../flow/flowState';
import { text, type Text } from '../../intelligence/lol';
import { useText } from '../lolcoach/shared';

const CONFIRM = 'DELETE';
const WHY: Record<string, Text> = {
  active_subscription: text('A subscription is still running. Cancel it first in the e-mail or receipt from Paddle, then delete the account.', 'Pretplata još traje. Prvo je otkaži preko e-maila ili računa od Paddlea, pa obriši nalog.'),
  backend_unreachable: text('The RiftSense server did not answer. Nothing was changed. Try again in a minute.', 'RiftSense server nije odgovorio. Ništa nije promijenjeno. Pokušaj ponovo za minut.'),
  too_many_requests: text('You already took several copies. Try again in an hour.', 'Već si preuzeo nekoliko kopija. Pokušaj ponovo za sat vremena.'),
};
const failed = (e: unknown): Text => (e instanceof CoachApiError && WHY[e.detail]) || text('It did not work. Try again.', 'Nije uspjelo. Pokušaj ponovo.');

/** A copy of what the server stores, and deleting the account. */
export default function MyData({ primary, secondary }: { primary: string; secondary: string }) {
  const tx = useText(), account = useAccount();
  const [busy, setBusy] = useState(false), [asking, setAsking] = useState(false), [word, setWord] = useState(''), [say, setSay] = useState<{ t: Text; bad?: boolean } | null>(null);
  const run = async (f: () => Promise<Text>) => {
    setBusy(true); setSay(null);
    try { setSay({ t: await f() }); } catch (e) { setSay({ t: failed(e), bad: true }); } finally { setBusy(false); }
  };
  const copy = () => run(async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await exportMyData(), null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'riftsense-my-data.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return text('The copy is in your Downloads folder.', 'Kopija je u folderu Downloads.');
  });
  const erase = () => run(async () => {
    const r = await deleteAccount();
    setAsking(false); setWord('');
    if (!r.complete) return text('Most of your data is deleted, but one part could not be reached. Delete once more in a few minutes to finish.', 'Većina podataka je obrisana, ali jedan dio nije bio dostupan. Pokreni brisanje još jednom za nekoliko minuta da se završi.');
    await signOutClient(); emitAccessChanged();
    return text('Your account is deleted.', 'Tvoj nalog je obrisan.');
  });
  return (
    <div className="flex flex-col gap-3" data-no-i18n>
      <p className="text-[14px] text-ink-body">{tx(text('Match analyses, recordings, notes and the memory of the coach are on this computer. The server has your account, package, match summaries and remembered mistakes.', 'Analize mečeva, snimci, bilješke i pamćenje trenera su na ovom računaru. Server ima tvoj nalog, paket, sažetke mečeva i zapamćene greške.'))}</p>
      {account.status === 'ready' || say ? (
        <>
          {account.status === 'ready' && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondary} disabled={busy} onClick={() => void copy()}>{tx(text('Download my data', 'Preuzmi moje podatke'))}</button>
              {!asking && <button type="button" className={secondary} disabled={busy} onClick={() => { setAsking(true); setSay(null); }}>{tx(text('Delete my account', 'Obriši moj nalog'))}</button>}
            </div>
          )}
          {asking && account.status === 'ready' && (
            <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (word === CONFIRM) void erase(); }}>
              <label className="flex flex-col gap-1.5 text-[13.5px] text-ink-body">{tx(text(`This deletes your account and everything the server has about you. It cannot be undone. Type ${CONFIRM} to confirm.`, `Ovo briše tvoj nalog i sve što server ima o tebi. Ne može se vratiti. Upiši ${CONFIRM} za potvrdu.`))}
                <input className="w-[220px] rounded-lg border border-line bg-obsidian-raised px-3 py-2 text-[13.5px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent" value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" spellCheck={false} autoFocus />
              </label>
              <div className="flex gap-2">
                <button type="submit" className={primary} disabled={busy || word !== CONFIRM} style={word === CONFIRM ? undefined : { opacity: 0.5 }}>{tx(text('Delete for good', 'Obriši trajno'))}</button>
                <button type="button" className={secondary} disabled={busy} onClick={() => { setAsking(false); setWord(''); }}>{tx(text('Cancel', 'Odustani'))}</button>
              </div>
            </form>
          )}
          {say && <p role={say.bad ? 'alert' : 'status'} className={`text-[13.5px] ${say.bad ? 'text-status-danger-text' : 'text-ink-body'}`}>{tx(say.t)}</p>}
        </>
      ) : <p className="text-[13.5px] text-ink-muted">{tx(text('Sign in to download or delete what is on the server.', 'Prijavi se da preuzmeš ili obrišeš ono što je na serveru.'))}</p>}
    </div>
  );
}
