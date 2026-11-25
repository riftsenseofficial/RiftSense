import { BookOpen, Clock3, Crosshair, Package, Pencil, Plus, Save, Swords, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { backend, desktop, errorMessage } from "../backend";
import { modeLabels } from "../clientView";
import { roles, type Role, type WorkspaceMode } from "../types";
import { RiftSenseBrand } from "../ui";
import { Asset, useAsset, useCatalog } from "./catalog";
import { AbilityPlan, AbilitySequence, RuneBoard } from "./RuneBoard";
import { Equipment, Item } from "./Equipment";
import { buildPreview, championFor, referenceTemplates, roleHint, runeIcon } from "./templates";
import type { BuildContext, BuildKit, BuildPreview, CatalogChampion, Preset, PresetInput, Template } from "./types";
import "./build.css";

type BuildView = "Suggestions" | "Builds";
const views: BuildView[] = ["Suggestions", "Builds"];
const filters = ["Best", "Win Rate", "Common"] as const;
type Filter = typeof filters[number];
const sampleWin = [52.4, 53.1, 50.6];
const samplePick = [42.8, 18.2, 29.7];

export function BuildWorkspace({ view, context, mode, board, onPreview, onViewChange }: {
  view: BuildView; context: BuildContext | null; mode: WorkspaceMode; board?: ReactNode;
  onPreview: (preview: BuildPreview) => void;
  onViewChange: (view: BuildView) => void;
}) {
  const { catalog } = useCatalog();
  const [draftBoardView, setDraftBoardView] = useState<BuildView | null>(null);
  const showingDraftBoard = Boolean(board) && draftBoardView === view;
  const [liveSync, setLiveSync] = useState(true);
  const [championId, setChampion] = useState(context?.championId ?? "Ahri");
  const [role, setRole] = useState<Role>(context?.role ?? "Mid");
  const [matchupId, setMatchup] = useState(context?.matchupId ?? "");
  const champion = championFor(catalog, championId) ?? catalog.champions[0];
  const matchup = championFor(catalog, matchupId);
  const splash = useAsset(`splash/${champion.id}_0.jpg`);
  const portrait = useAsset(champion.portrait);
  const artwork = splash ?? portrait;
  const contextChampion = context?.championId;
  const contextRole = context?.role;
  const contextMatchup = context?.matchupId;
  useEffect(() => {
    if (liveSync && contextChampion && contextRole) {
      setChampion(contextChampion);
      setRole(contextRole);
      setMatchup(contextMatchup ?? "");
    }
  }, [liveSync, contextChampion, contextRole, contextMatchup]);

  function switchChampion(id: string) {
    setChampion(id);
    const selected = championFor(catalog, id);
    if (selected) setRole(roleHint(selected));
    if (matchupId === id) setMatchup("");
  }

  return <div className="build-workspace" data-artwork={splash ? "splash" : "portrait"}
    style={artwork ? { "--champion-splash": `url("${artwork}")` } as React.CSSProperties : undefined}>
    <h1 className="sr-only">Suggestions &amp; Builds</h1>
    <header className="build-toolbar" aria-label="RiftSense build workspace">
      <div className="build-toolbar-leading">
        <RiftSenseBrand className="build-brand" />
        <nav className="build-tabs" aria-label="Build views">
          {views.map((tab) => <button type="button" key={tab} aria-pressed={!showingDraftBoard && view === tab} onClick={() => {
            setDraftBoardView(null);
            onViewChange(tab);
          }}>
            {tab === "Suggestions" ? <Swords size={15} aria-hidden="true" /> : <BookOpen size={15} aria-hidden="true" />}{tab}</button>)}
          {board && <button type="button" className="build-board-tab" aria-label="Draft board" title="Draft board" aria-pressed={showingDraftBoard}
            onClick={() => setDraftBoardView(view)}><Crosshair size={16} aria-hidden="true" /></button>}
        </nav>
      </div>
      <div className="build-controls" aria-label="Build context">
        <div className="build-sync">
          <button type="button" role="switch" aria-checked={liveSync} className="build-sync-switch"
            title="Follow the active client or Test Lab champion, role and revealed matchup" onClick={() => setLiveSync(!liveSync)}>
            Live sync <span className="build-switch-track" aria-hidden="true" />
          </button>
          <span className="build-mode" data-active={mode !== "standby"}>{modeLabels[mode]}</span>
        </div>
        {!showingDraftBoard && <>
          <select aria-label="Queue" defaultValue="Ranked Solo"><option>Ranked Solo</option></select>
          <label className="build-icon-select"><Asset image={champion.portrait} label={champion.name} />
            <select aria-label="Champion" value={champion.id} onChange={(event) => switchChampion(event.target.value)}>
              {catalog.champions.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select></label>
          <select aria-label="Build role" value={role} onChange={(event) => setRole(event.target.value as Role)}>
            {roles.map((position) => <option key={position}>{position}</option>)}</select>
          <label className="build-icon-select build-matchup-select"><span className="build-vs" aria-hidden="true">vs</span>
            {matchup && <Asset image={matchup.portrait} label={matchup.name} />}
            <select aria-label="vs Matchup" value={matchupId} onChange={(event) => setMatchup(event.target.value)}>
              <option value="">No matchup</option>{catalog.champions.filter((member) => member.id !== champion.id).map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
            </select></label>
        </>}
        <DataDragonPatch />
      </div>
    </header>
    {showingDraftBoard && board}
    <div className="build-plan" hidden={showingDraftBoard}>
      <BuildPlan key={`${champion.id}/${role}`} champion={champion} matchup={matchup} role={role}
        synthetic={mode === "testLab"} editing={view === "Builds"} onPreview={onPreview} />
    </div>
  </div>;
}

export function DataDragonPatch() {
  const { catalog, source } = useCatalog();
  return <span className="patch-pill" title={`Riot Data Dragon · ${source}`}><Package size={12} aria-hidden="true" />Patch {catalog.patch}</span>;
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
  const [editingKit, setEditingKit] = useState(false);
  const [forming, setForming] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<PresetInput["category"]>("Custom");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const activeFilter = synthetic ? filter : "Best";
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
  const saveLabel = selection.preset ? "Update preset" : "Save preset";
  function openPresetForm() {
    setName(selection.preset?.name ?? "");
    setCategory(selection.preset?.category ?? "Custom");
    setForming(!forming);
  }

  const ordered = templates.map((template, index) => ({ template, index })).sort((a, b) => {
    if (activeFilter === "Best") return a.index - b.index;
    const metric = activeFilter === "Win Rate" ? sampleWin : samplePick;
    return metric[b.index] - metric[a.index];
  });
  const renderStyle = ({ template, index }: typeof ordered[number]) => <TemplateCard key={template.id} template={template}
    active={selection.key === template.id} onClick={() => chosen(template)}
    rate={synthetic ? `${(activeFilter === "Common" ? samplePick : sampleWin)[index]}%` : undefined}
    metric={activeFilter === "Common" ? "Pick rate" : "Win rate"} />;
  const changeKit = (next: BuildKit) => setSelection({ ...selection, customKit: next });

  return <>
    {(message || error) && <p className={`notice ${error ? "notice-warning" : ""}`} role={error ? "alert" : "status"}>{error || message}</p>}
    <div className="build-grid">
      <div className="build-library">
        <div className="build-preset-controls">
          <div className="build-filters" aria-label="Sort build presets">
            {filters.map((name) => <button type="button" key={name} aria-pressed={name === activeFilter}
              disabled={!synthetic && name !== "Best"} onClick={() => setFilter(name)}>{name}</button>)}
          </div>
          <button className="build-filter-action" aria-label={saveLabel} title={saveLabel} aria-expanded={forming} disabled={!desktop || pending}
            onClick={openPresetForm}><Save size={15} aria-hidden="true" /></button>
        </div>
        <div className="build-library-panel">
          <section>
            <div className="build-library-heading"><h2>Top Builds</h2>
              {editing && <button type="button" className="build-edit" aria-pressed={editingKit} onClick={() => setEditingKit(!editingKit)}>
                <Pencil size={12} aria-hidden="true" /> Edit build
              </button>}
            </div>
            {renderStyle(ordered[0])}
            <details className="build-other-styles"><summary>More styles</summary>
              <div className="build-presets">{ordered.slice(1).map(renderStyle)}</div>
            </details>
            <p className="build-stat-note">{synthetic ? "Test Lab sample percentages" : "Ranked percentages unavailable"}</p>
          </section>
          <section>
            <div className="build-library-heading"><h2>OTP Builds</h2><span className="build-card-meta">Saved locally</span>
              {editing && selection.preset && <button className="build-filter-action" aria-label="Remove preset" title="Remove preset" disabled={pending}
                onClick={() => void remove()}><Trash2 size={13} aria-hidden="true" /></button>}
            </div>
            {saved.length > 0 ? <ul className="build-list" aria-label="Saved builds">{saved.map((preset) => <BuildListRow key={preset.id} champion={champion}
              name={preset.name} detail={preset.category} matchup={championFor(catalog, preset.matchupId)} kit={preset.kit}
              active={selection.preset?.id === preset.id} onClick={() => load(preset)} />)}</ul>
              : <p className="build-empty">No local builds for {champion.name} {role}.</p>}
            {forming && <form className="build-save-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
              <label>Preset name<input autoFocus required maxLength={56} value={name} onChange={(event) => setName(event.target.value)} placeholder={selectedName} /></label>
              <label>Preset type<select value={category} onChange={(event) => setCategory(event.target.value as PresetInput["category"])}>
                <option>Custom</option><option>OTP</option>
              </select></label>
              <button className="button button-primary" disabled={pending || !name.trim()}><Plus size={15} /> Save locally</button>
            </form>}
          </section>
          <section>
            <div className="build-library-heading"><h2>Pro Builds</h2><span className="build-card-meta">Reference templates</span></div>
            <ul className="build-list" aria-label="Reference builds">
              {["High-Elo style", "Pro style"].map((title, index) => <BuildListRow key={title} champion={champion} name={title}
                detail={templates[index + 1].name} matchup={matchup} kit={templates[index + 1].kit} reference
                active={selection.key === `reference-${index}`} onClick={() => chosen(templates[index + 1], `reference-${index}`, title)} />)}
            </ul>
          </section>
        </div>
      </div>
      <RuneBoard kit={kit} synthetic={synthetic} change={changeKit} />
      <Equipment kit={kit} role={role} editing={editing && editingKit} synthetic={synthetic} change={changeKit} />
      <AbilityPlan champion={champion} kit={kit} editing={editing && editingKit} change={changeKit} />
    </div>
  </>;
}

function TemplateCard({ template, active, onClick, rate, metric }: {
  template: Template; active: boolean; onClick: () => void; rate?: string; metric: string;
}) {
  const { catalog } = useCatalog();
  const rune = runeIcon(catalog, template.kit.primary[0]);
  return <button className="build-preset" aria-pressed={active} onClick={onClick} title={template.detail}>
    <span className="build-preset-name"><strong>{template.style}</strong><small>{template.name}</small></span>
    <Asset image={rune?.image} label={rune?.name ?? "Keystone"} className="build-keystone-icon" />
    <CoreItems items={template.kit.completed} />
    {rate && <span className="build-rate" title={`Test Lab sample · ${metric}`}>{rate}</span>}
  </button>;
}

function CoreItems({ items }: { items: string[] }) {
  return <span className="build-inline-assets">{items.slice(0, 3).map((id, index) => <Item key={`${id}-${index}`} id={id} />)}</span>;
}

function BuildListRow({ champion, name, detail, matchup, kit, active, onClick, reference = false }: {
  champion: CatalogChampion; name: string; detail: string; matchup?: CatalogChampion; kit: BuildKit;
  active: boolean; onClick: () => void; reference?: boolean;
}) {
  const { catalog } = useCatalog();
  const rune = runeIcon(catalog, kit.primary[0]);
  return <li><button type="button" className="build-list-row" aria-pressed={active} onClick={onClick} aria-label={`${name} · ${detail}`}>
    <Asset image={champion.portrait} label={champion.name} className="build-list-portrait" />
    <span className="build-list-name"><strong title={name}>{name}</strong>
      {reference
        ? <span className="build-reference-meta">
            <span title="Timestamp unavailable"><Clock3 size={10} aria-hidden="true" /> No match date</span>
          </span>
        : <small>{detail}</small>}
    </span>
    <Asset image={rune?.image} label={rune?.name ?? "Keystone"} className="build-keystone-icon" />
    <span className="build-list-matchup"><span className="build-vs">VS</span>
      <Asset image={matchup?.portrait} label={matchup?.name ?? "No matchup"} fallback="—" /></span>
    <CoreItems items={kit.completed} />
  </button></li>;
}

export function BuildCompact({ plan, mode }: { plan: BuildPreview; mode: WorkspaceMode }) {
  const { catalog } = useCatalog();
  const champion = championFor(catalog, plan.championId);
  return <span className="build-compact" aria-label="Compact build suggestions">
    <span className="build-compact-head"><Asset image={champion?.portrait} label={champion?.name ?? plan.championId} />
      <span className="build-compact-name"><strong>{champion?.name ?? plan.championId} · {plan.role}</strong><small>{plan.name}</small></span>
      <span className="build-compact-mode">{modeLabels[mode]}</span>
    </span>
    <span className="build-compact-groups">
      <span className="build-compact-group" role="group" aria-label="Runes"><span className="build-compact-label">Runes</span>
        <span className="build-inline-assets">{[plan.keystone, ...plan.secondary].map((id) => {
          const rune = runeIcon(catalog, id);
          return <Asset image={rune?.image} label={rune?.name ?? "Rune"} className="build-keystone-icon" key={id} />;
        })}</span>
      </span>
      <span className="build-compact-group" role="group" aria-label="Core items"><span className="build-compact-label">Core items</span><CoreItems items={plan.core} /></span>
      <span className="build-compact-group build-compact-ability" role="group" aria-label="Ability order"><span className="build-compact-label">Ability order</span>
        <AbilitySequence champion={champion} priority={plan.priority} />
      </span>
    </span>
  </span>;
}
