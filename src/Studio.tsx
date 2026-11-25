import { Eye, EyeOff, Layers3, LockKeyhole, Monitor, UnlockKeyhole } from "lucide-react";
import { useState } from "react";
import { backend } from "./backend";
import type { Mutate, Simulation, Widget } from "./types";
import { Empty, PageTitle, RouteButton } from "./ui";

const canvasWidth = 1280;
const canvasHeight = 720;

export function Studio({ widgets, preview, busy, mutate, simulation }: {
  widgets: Widget[];
  preview: boolean;
  busy: boolean;
  mutate: Mutate;
  simulation: Simulation | null;
}) {
  const [selectedId, selectWidget] = useState<string>();
  const selected = widgets.find((widget) => widget.id === selectedId) ?? widgets[0];
  const overlay = simulation?.scenario.kind === "Overlay" ? simulation.scenario : null;
  return (
    <>
      <PageTitle title="Overlay Studio" description="Configure widget position, size, visibility, and opacity in the local preview." />
      {overlay && (
        <section className="panel">
          <div className="panel-heading"><h2>{overlay.name}</h2><span className="tag tag-blue">Simulation</span></div>
          <p className="panel-copy">{overlay.data.focus}</p>
        </section>
      )}
      {selected ? (
        <WidgetEditor key={selected.id} selected={selected} widgets={widgets} preview={preview} busy={busy} mutate={mutate} select={selectWidget} />
      ) : (
        <section className="panel"><Empty icon={Layers3} title="No widgets available">Saved widgets appear here once local data is available.</Empty></section>
      )}
    </>
  );
}

function WidgetEditor({ selected, widgets, preview, busy, mutate, select }: {
  selected: Widget;
  widgets: Widget[];
  preview: boolean;
  busy: boolean;
  mutate: Mutate;
  select: (id: string) => void;
}) {
  const [draft, setDraft] = useState(selected);
  const update = (change: Partial<Widget>) => setDraft({ ...draft, ...change });
  const geometry = [
    { label: "X position", key: "x", min: 0, max: canvasWidth - draft.width },
    { label: "Y position", key: "y", min: 0, max: canvasHeight - draft.height },
    { label: "Width", key: "width", min: 80, max: canvasWidth - draft.x },
    { label: "Height", key: "height", min: 36, max: canvasHeight - draft.y },
  ] as const;
  return (
    <div className="studio-grid">
      <section className="panel">
        <div className="panel-heading"><h2>Overlay preview</h2><span className="tag">1280 × 720</span></div>
        {preview ? (
          <div className="overlay-canvas" aria-label="Local overlay canvas">
            {widgets.map((saved) => {
              const widget = saved.id === selected.id ? draft : saved;
              if (!widget.visible) return null;
              return <button type="button" key={widget.id} className="canvas-widget" aria-pressed={widget.id === selected.id} onClick={() => select(widget.id)}
                style={{
                  left: `${100 * widget.x / canvasWidth}%`,
                  top: `${100 * widget.y / canvasHeight}%`,
                  width: `${100 * widget.width / canvasWidth}%`,
                  height: `${100 * widget.height / canvasHeight}%`,
                  opacity: widget.opacity,
                }}>{widget.label}</button>;
            })}
          </div>
        ) : (
          <Empty icon={Monitor} title="Preview is disabled" action={<RouteButton to="settings">Open Settings</RouteButton>}>Enable the overlay preview to see your layout.</Empty>
        )}
        <ul className="widget-list">
          {widgets.map((widget) => (
            <li key={widget.id}>
              <button className="widget-select" aria-pressed={widget.id === selected.id} onClick={() => select(widget.id)}>
                {(widget.id === selected.id ? draft.visible : widget.visible) ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                <span>{widget.label}</span>
                {widget.locked && <LockKeyhole size={14} aria-label="Locked" />}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <form className="panel widget-editor" onSubmit={(event) => {
        event.preventDefault();
        void mutate(() => backend.saveWidget(draft));
      }}>
        <div className="panel-heading"><h2>{selected.label}</h2>{selected.locked ? <LockKeyhole size={16} aria-hidden="true" /> : <UnlockKeyhole size={16} aria-hidden="true" />}</div>
        <div className="form-grid form-grid-2">
          {geometry.map(({ label, key, min, max }) => (
            <label key={key}>{label}<input type="number" required value={draft[key]} min={min} max={max} disabled={selected.locked} onChange={(event) => update({ [key]: Number(event.target.value) })} /></label>
          ))}
          <label className="form-wide">Opacity ({Math.round(draft.opacity * 100)}%)<input type="range" min={0} max={100} value={Math.round(draft.opacity * 100)} onChange={(event) => update({ opacity: Number(event.target.value) / 100 })} /></label>
          <label className="check-row form-wide"><input type="checkbox" checked={draft.visible} onChange={(event) => update({ visible: event.target.checked })} /> Visible in preview</label>
          <label className="check-row form-wide"><input type="checkbox" checked={draft.locked} onChange={(event) => update({ locked: event.target.checked })} /> Lock position and size</label>
          {selected.locked && <p className="form-help form-wide">Save after unlocking to edit position and size.</p>}
        </div>
        <div className="form-actions"><button type="submit" className="button button-primary" disabled={busy}>Save widget</button></div>
      </form>
    </div>
  );
}
