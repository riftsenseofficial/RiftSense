import { ArrowDownNarrowWide, BookOpen, ChevronRight, Crosshair, Layers3, Plus, Save, Swords, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { backend, desktop, errorMessage } from "../backend";
import { modeLabels } from "../clientView";
import { roles, type Role, type WorkspaceMode } from "../types";
import { Asset, useAsset, useCatalog } from "./catalog";
import { AbilityPlan, RuneBoard } from "./RuneBoard";
import { Equipment, Item } from "./Equipment";
import { buildPreview, championFor, referenceTemplates, roleHint, runeIcon } from "./templates";
import type { BuildContext, BuildKit, BuildPreview, CatalogChampion, Preset, PresetInput, Template } from "./types";
import "./build.css";

type Panel = "Suggestions" | "Builds" | "Draft board";
const filters = ["Best", "Win Rate", "Common"] as const;
type Filter = typeof filters[number];
const sampleWin = [52.4, 53.1, 50.6];
const samplePick = [42.8, 18.2, 29.7];

export function BuildWorkspace({ initial, context, mode, board, onPreview }: {
  initial: Panel; context: BuildContext | null; mode: WorkspaceMode; board?: ReactNode;
  onPreview: (preview: BuildPreview) => void;
}) {
  const { catalog, source } = useCatalog();
  const [panel, setPanel] = useState(initial);
  const [championId, setChampion] = useState(context?.championId ?? "Ahri");
  const [role, setRole] = useState<Role>(context?.role ?? "Mid");
  const [matchupId, setMatchup] = useState(context?.matchupId ?? "");
  const champion = championFor(catalog, championId) ?? catalog.champions[0];
  const matchup = championFor(catalog, matchupId);
  const splash = useAsset(`splash/${champion.id}_0.jpg`);
  const contextChampion = context?.championId;
  const contextRole = context?.role;
  const contextMatchup = context?.matchupId;
  useEffect(() => {
    if (contextChampion && contextRole) {
      setChampion(contextChampion);
      setRole(contextRole);
      setMatchup(contextMatchup ?? "");
    }
  }, [contextChampion, contextRole, contextMatchup]);

  function switchChampion(id: string) {
    setChampion(id);
    const selected = championFor(catalog, id);
    if (selected) setRole(roleHint(selected));
    if (matchupId === id) setMatchup("");
  }

  return <div className="build-workspace">
    <header className="build-control" style={splash ? { "--champion-splash": `url("${splash}")` } as React.CSSProperties : undefined}>
      <div className="build-title-row">
        <div className="build-title"><span className="build-title-icon"><Layers3 size={22} /></span><div><h1>Suggestions &amp; Builds</h1>
          <p>{champion.name} <span> / </span> {role} {matchup ? <><span> / </span> vs {matchup.name}</> : null}</p></div></div>
        <div className="build-sync"><span className="build-mode"><i data-live={mode !== "standby"} />{modeLabels[mode]}</span>
          <span className="build-source" title={`Data Dragon ${catalog.patch}`}>{source === "online" ? "DATA DRAGON" : source === "cached" ? "CACHED DATA" : "OFFLINE DATA"}</span></div>
      </div>
      <div className="build-toolbar">
        <div className="build-tabs" aria-label="Build views">
          {(["Suggestions", "Builds"] as const).map((tab) => <button key={tab} aria-pressed={panel === tab} onClick={() => setPanel(tab)}>
            {tab === "Suggestions" ? <Swords size={15} /> : <BookOpen size={15} />} {tab}</button>)}
          {board && <button aria-pressed={panel === "Draft board"} onClick={() => setPanel("Draft board")}><Crosshair size={15} /> Draft board</button>}
        </div>
        {panel !== "Draft board" && <div className="build-selectors">
          <label><span>Queue</span><select aria-label="Queue" defaultValue="Ranked Solo"><option>Ranked Solo</option></select></label>
          <label><span>Champion</span><span className="build-icon-select"><Asset image={champion.portrait} label={champion.name} />
            <select aria-label="Champion" value={champion.id} onChange={(event) => switchChampion(event.target.value)}>
              {catalog.champions.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select></span></label>
          <label><span>Role</span><select aria-label="Build role" value={role} onChange={(event) => setRole(event.target.value as Role)}>
            {roles.map((position) => <option key={position}>{position}</option>)}</select></label>
          <label><span>vs Matchup</span><span className="build-icon-select">{matchup && <Asset image={matchup.portrait} label={matchup.name} />}
            <select aria-label="vs Matchup" value={matchupId} onChange={(event) => setMatchup(event.target.value)}>
              <option value="">Any matchup</option>{catalog.champions.filter((member) => member.id !== champion.id).map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
            </select></span></label>
        </div>}
      </div>
    </header>
    {panel === "Draft board" ? board : <BuildPlan key={`${champion.id}/${role}`} champion={champion} matchup={matchup} role={role}
      synthetic={mode === "testLab"} editing={panel === "Builds"} onPreview={onPreview} />}
  </div>;
}

function BuildPlan({ champion, matchup, role, synthetic, editing, onPreview }: {
  champion: CatalogChampion; matchup?: CatalogChampion; role: Role; synthetic: boolean; editing: boolean;
  onPreview: (preview: BuildPreview) => void;
}) {
  const { catalog } = useCatalog();
  const templates = useMemo(() => referenceTemplates(catalog, champion, role), [catalog, champion, role]);
  const [selection, setSelection] = useState<{ key: string; name: string; customKit?: BuildKit; preset?: Preset }>({
    key: "style-0", name: templates[0].name,
  });
  const [saved, setSaved] = useState<Preset[]>([]);
  const [filter, setFilter] = useState<Filter>("Best");
  const [forming, setForming] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<PresetInput["category"]>("Custom");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const template = templates.find((template) => selection.key === template.id) ?? templates[0];
  const kit = selection.customKit ?? template.kit;
  const selectedName = selection.preset || selection.key.startsWith("reference") ? selection.name : template.name;

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void backend.buildPresets(champion.id, role).then(
      (presets) => { if (active) setSaved(presets); },
      (reason) => { if (active) setError(errorMessage(reason)); },
    );
    return () => { active = false; };
  }, [champion.id, role]);
  useEffect(() => { onPreview(buildPreview(champion.id, role, selectedName, kit)); }, [champion.id, kit, onPreview, role, selectedName]);

  const chosen = (template: Template, key = template.id, name = template.name) => {
    setSelection({ key, name, customKit: key === template.id ? undefined : template.kit });
    setForming(false);
  };
  function load(preset: Preset) {
    setSelection({ key: `preset-${preset.id}`, name: preset.name, customKit: preset.kit, preset });
    setForming(false);
  }
  async function save() {
    setPending(true);
    setError("");
    setMessage("");
    const preset = { championId: champion.id, role, name: name.trim(), category, matchupId: matchup?.id ?? null, kit };
    try {
      const id = await backend.saveBuild(selection.preset?.id ?? null, preset);
      const stored = { ...preset, id };
      setSaved((previous) => [stored, ...previous.filter((candidate) => candidate.id !== id)]);
      load(stored);
      setMessage(`Saved ${stored.name}.`);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }
  async function remove() {
    if (!selection.preset) return;
    const { id } = selection.preset;
    setPending(true);
    setError("");
    try {
      await backend.removeBuild(id);
      setSaved((previous) => previous.filter((preset) => preset.id !== id));
      chosen(templates[0]);
      setMessage("Preset removed.");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }
  const ordered = templates.map((template, index) => ({ template, index })).sort((a, b) => {
    if (!synthetic || filter === "Best") return a.index - b.index;
    const metric = filter === "Win Rate" ? sampleWin : samplePick;
    return metric[b.index] - metric[a.index];
  });

  return <>
    {(message || error) && <p className={`notice ${error ? "notice-warning" : ""}`} role={error ? "alert" : "status"}>{error || message}</p>}
    <div className="build-grid">
      <div className="build-stack">
        <section className="build-card">
          <div className="build-card-heading"><ArrowDownNarrowWide size={16} /><h2>Build Presets</h2><span className="build-card-meta">{templates.length} styles</span></div>
          <div className="build-filters" aria-label="Sort build presets">
            {filters.map((name) => <button key={name} aria-pressed={name === filter} onClick={() => setFilter(name)}>{name}</button>)}
          </div>
          <p className="build-stat-note">{synthetic ? "Test Lab sample percentages" : "Ranked percentages unavailable"}</p>
          <div className="build-presets">{ordered.map(({ template, index }) => <TemplateCard key={template.id} template={template}
            active={selection.key === template.id} onClick={() => chosen(template)}
            rate={synthetic ? `${(filter === "Common" ? samplePick : sampleWin)[index]}%` : undefined}
            metric={filter === "Common" ? "Pick" : "Win"} />)}</div>
        </section>
        <section className="build-card">
          <div className="build-card-heading"><BookOpen size={16} /><h2>OTP / Custom</h2><span className="build-card-meta">{saved.length}</span></div>
          {saved.length > 0 ? <ul className="build-refs">{saved.map((preset) => <li key={preset.id}><button onClick={() => load(preset)} aria-pressed={selection.preset?.id === preset.id}>
            <div><strong>{preset.name}</strong><small>{preset.category} · {championFor(catalog, preset.matchupId)?.name ?? "Any matchup"}</small></div>
            <ChevronRight size={15} /></button></li>)}</ul> : <p className="build-empty">No local builds for {champion.name} {role}.</p>}
          <div className="build-save">
            <button className="button button-secondary" disabled={!desktop || pending} onClick={() => {
              setName(selection.preset?.name ?? "");
              setCategory(selection.preset?.category ?? "Custom");
              setForming(!forming);
            }}><Save size={15} />{selection.preset ? "Update preset" : "Save preset"}</button>
            {editing && selection.preset && <button className="button button-secondary" aria-label="Remove preset" disabled={pending}
              onClick={() => void remove()}><Trash2 size={15} /></button>}
          </div>
          {forming && <form className="build-save-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <label>Preset name<input required maxLength={56} value={name} onChange={(event) => setName(event.target.value)} placeholder={selectedName} /></label>
            <label>Preset type<select value={category} onChange={(event) => setCategory(event.target.value as PresetInput["category"])}>
              <option>Custom</option><option>OTP</option>
            </select></label>
            <button className="button button-primary" disabled={pending || !name.trim()}><Plus size={15} /> Save locally</button>
          </form>}
        </section>
        <section className="build-card">
          <div className="build-card-heading"><h2>Reference templates</h2></div>
          <ul className="build-refs">
            {["High-Elo style", "Pro style"].map((title, index) => <li key={title}><button aria-pressed={selection.key === `reference-${index}`}
              onClick={() => chosen(templates[index + 1], `reference-${index}`, title)}>
              <div><strong>{title}</strong><small>{templates[index + 1].name} · {matchup ? `vs ${matchup.name}` : "Any matchup"}</small></div><ChevronRight size={15} />
            </button></li>)}
          </ul>
        </section>
      </div>
      <div className="build-stack">
        <RuneBoard kit={kit} synthetic={synthetic} change={(next) => setSelection({ ...selection, customKit: next })} />
        <AbilityPlan champion={champion} kit={kit} editing={editing} change={(next) => setSelection({ ...selection, customKit: next })} />
      </div>
      <Equipment kit={kit} role={role} editing={editing} synthetic={synthetic} change={(next) => setSelection({ ...selection, customKit: next })} />
    </div>
  </>;
}

function TemplateCard({ template, active, onClick, rate, metric }: {
  template: Template; active: boolean; onClick: () => void; rate?: string; metric: string;
}) {
  const { catalog } = useCatalog();
  const rune = runeIcon(catalog, template.kit.primary[0]);
  return <button className="build-preset" aria-pressed={active} onClick={onClick} title={template.detail}>
    <span className="build-preset-heading"><Asset image={rune?.image} label={rune?.name ?? "Keystone"} />
      <span><strong>{template.name}</strong><small>{template.style}</small></span>
      <span className="build-preset-stat"><strong>{rate ?? "—"}</strong><small>{metric} rate</small></span>
    </span>
    <span className="build-inline-assets">{template.kit.completed.slice(0, 3).map((id) => <Item key={id} id={id} />)}</span>
  </button>;
}

export function BuildCompact({ plan, mode }: { plan: BuildPreview; mode: WorkspaceMode }) {
  const { catalog } = useCatalog();
  const champion = championFor(catalog, plan.championId);
  const keystone = runeIcon(catalog, plan.keystone);
  return <span className="build-compact" aria-label="Compact build suggestions">
    <span className="overlay-card-title">Build Suggestions<small>{modeLabels[mode]}</small></span>
    <span className="build-compact-head"><Asset image={champion?.portrait} label={champion?.name ?? plan.championId} />
      <span><strong>{champion?.name ?? plan.championId} · {plan.role}</strong><small>{plan.name} · {plan.priority.join(" > ")}</small></span>
    </span>
    <span className="build-inline-assets"><Asset image={keystone?.image} label={keystone?.name ?? "Keystone"} />{plan.core.map((id, index) => <Item id={id} key={`${id}-${index}`} />)}</span>
  </span>;
}
