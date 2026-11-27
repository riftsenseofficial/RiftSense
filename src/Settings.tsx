import { Database, Settings2, UserRound } from "lucide-react";
import { useState } from "react";
import { backend } from "./backend";
import { formatRiotId, normalizeRiotId, splitRiotId, validateRiotId, type RiotIdErrors } from "./riotId";
import type { Mutate, RiotId, Settings as SettingsData } from "./types";
import { Empty, PageTitle } from "./ui";

export function Settings({ settings, riotId, ready, busy, mutate }: {
  settings?: SettingsData; riotId: RiotId | null; ready: boolean; busy: boolean; mutate: Mutate;
}) {
  return (
    <>
      <PageTitle title="Settings" description="Manage your Riot ID and local display and system monitor preferences." />
      {ready && <RiotIdForm key={riotId ? formatRiotId(riotId) : "none"} saved={riotId} busy={busy} mutate={mutate} />}
      {settings ? (
        <SettingsEditor key={JSON.stringify(settings)} settings={settings} busy={busy} mutate={mutate} />
      ) : (
        <section className="panel"><Empty icon={Settings2} title="Settings unavailable">Open the desktop app to load your preferences.</Empty></section>
      )}
      <section className="panel">
        <div className="panel-heading"><h2>Data sources</h2><Database size={17} aria-hidden="true" /></div>
        <p className="panel-copy">RiftSense stores your preferences, layouts, and scenarios in a local SQLite database. Test Lab uses synthetic session data. RiftSense reads League client phase and locked allied picks over the local LCU connection. Live View uses the local Live Client Data API during supported matches.</p>
        <p className="panel-copy riot-notice">RiftSense is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>
      </section>
    </>
  );
}

function SettingsEditor({ settings, busy, mutate }: { settings: SettingsData; busy: boolean; mutate: Mutate }) {
  const [draft, setDraft] = useState(settings);
  return (
    <form className="panel" onSubmit={(event) => {
      event.preventDefault();
      void mutate(() => backend.saveSettings(draft));
    }}>
      <div className="panel-heading"><h2>Preferences</h2></div>
      <div className="settings-items">
        <label className="setting-item"><span><strong>System monitor</strong><span>Sample CPU and RAM usage on this device.</span></span><input type="checkbox" checked={draft.telemetryEnabled} onChange={(event) => setDraft({ ...draft, telemetryEnabled: event.target.checked })} /></label>
        <label className="setting-item"><span><strong>Overlay preview</strong><span>Show the widget layout canvas in Overlay Studio.</span></span><input type="checkbox" checked={draft.overlayPreviewEnabled} onChange={(event) => setDraft({ ...draft, overlayPreviewEnabled: event.target.checked })} /></label>
      </div>
      <div className="form-actions"><button className="button button-primary" disabled={busy || (draft.telemetryEnabled === settings.telemetryEnabled && draft.overlayPreviewEnabled === settings.overlayPreviewEnabled)}>Save preferences</button></div>
    </form>
  );
}

const emptyRiotId: RiotId = { gameName: "", tagLine: "" };

export function RiotIdForm({ saved, busy, mutate }: { saved: RiotId | null; busy: boolean; mutate: Mutate }) {
  const [draft, setDraft] = useState<RiotId>(saved ?? emptyRiotId);
  const [errors, setErrors] = useState<RiotIdErrors>({});
  const normalized = normalizeRiotId(draft);
  const unchanged = saved !== null && formatRiotId(saved) === formatRiotId(normalized);
  const update = (field: keyof RiotId, value: string) => {
    const next = (field === "gameName" && splitRiotId(value)) || { ...draft, [field]: value };
    setDraft(next);
    if (errors.gameName || errors.tagLine) setErrors(validateRiotId(next));
  };
  return (
    <form className="panel" noValidate onSubmit={(event) => {
      event.preventDefault();
      const found = validateRiotId(draft);
      setErrors(found);
      if (!found.gameName && !found.tagLine) void mutate(() => backend.saveRiotId(normalized));
    }}>
      <div className="panel-heading"><h2>Riot ID</h2><UserRound size={17} aria-hidden="true" /></div>
      <p className="panel-copy">Enter the Riot ID shown in your League client. Live View uses it only on this device to mark your champion.</p>
      <div className="form-grid form-grid-2">
        <label>Game Name
          <input value={draft.gameName} maxLength={40} autoComplete="off" placeholder="Hide on bush" aria-invalid={!!errors.gameName}
            aria-describedby={errors.gameName ? "riot-game-name-error" : undefined} onChange={(event) => update("gameName", event.target.value)} />
          {errors.gameName && <span className="field-error" id="riot-game-name-error">{errors.gameName}</span>}
        </label>
        <label>Tagline
          <input value={draft.tagLine} maxLength={6} autoComplete="off" placeholder="EUNE" aria-invalid={!!errors.tagLine}
            aria-describedby={errors.tagLine ? "riot-tag-line-error" : undefined} onChange={(event) => update("tagLine", event.target.value)} />
          {errors.tagLine && <span className="field-error" id="riot-tag-line-error">{errors.tagLine}</span>}
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={busy || unchanged}>Save Riot ID</button>
        {saved && <button type="button" className="button button-secondary" disabled={busy}
          onClick={() => void mutate(() => backend.saveRiotId(null))}>Clear</button>}
        {saved && <span className="tag form-end">Saved: {formatRiotId(saved)}</span>}
      </div>
    </form>
  );
}
