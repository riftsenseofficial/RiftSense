import { Database, Settings2 } from "lucide-react";
import { useState } from "react";
import { backend } from "./backend";
import type { Mutate, Settings as SettingsData } from "./types";
import { Empty, PageTitle } from "./ui";

export function Settings({ settings, busy, mutate }: { settings?: SettingsData; busy: boolean; mutate: Mutate }) {
  return (
    <>
      <PageTitle title="Settings" description="Manage local display and system monitor preferences." />
      {settings ? (
        <SettingsEditor key={JSON.stringify(settings)} settings={settings} busy={busy} mutate={mutate} />
      ) : (
        <section className="panel"><Empty icon={Settings2} title="Settings unavailable">Open the desktop app to load your preferences.</Empty></section>
      )}
      <section className="panel">
        <div className="panel-heading"><h2>Data sources</h2><Database size={17} aria-hidden="true" /></div>
        <p className="panel-copy">RiftSense stores your preferences, layouts, and scenarios in a local SQLite database. Test Lab uses synthetic session data. The current release has no Riot client connection.</p>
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
