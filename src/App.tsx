import {
  AlertCircle, ChevronRight, Database, FlaskConical, Layers3, LayoutGrid, Monitor, Package,
  Radio, Settings2, Swords, UsersRound, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backend, desktop, errorMessage } from "./backend";
import { clientTitle, draftFromClient, idleActivity, modeLabels } from "./clientView";
import logo from "./assets/logo-app.png";
import { Dashboard } from "./Dashboard";
import { BuildWorkspace, DataDragonPatch } from "./build/BuildWorkspace";
import { useCatalog } from "./build/catalog";
import { buildPreview, championByName, championFor, referenceTemplates, roleHint } from "./build/templates";
import type { BuildContext, BuildPreview } from "./build/types";
import { Draft, newDraft } from "./Draft";
import { Lab } from "./Lab";
import { Pool } from "./Pool";
import { Live } from "./Live";
import { Settings } from "./Settings";
import { Studio } from "./Studio";
import { alliedPicks, controlsFor, toOverlaySession } from "./simulation";
import { roles } from "./types";
import type { AppData, ChampionEntry, ClientStatus, DraftBoard, Mutate, ScenarioEntry, Simulation, Telemetry, WorkspaceMode } from "./types";
import { elapsedSince, TelemetryPulse } from "./ui";

const navigation = [
  { heading: "Workspace", items: [
    { route: "dashboard", label: "Overview", icon: LayoutGrid },
    { route: "draft", label: "Draft Desk", icon: Swords },
    { route: "build", label: "Builds", icon: Package },
    { route: "live", label: "Live View", icon: Radio },
    { route: "pool", label: "Champion Pool", icon: UsersRound },
  ] },
  { heading: "Tools", items: [
    { route: "studio", label: "Overlay Studio", icon: Layers3 },
    { route: "lab", label: "Test Lab", icon: FlaskConical },
    { route: "settings", label: "Settings", icon: Settings2 },
  ] },
] as const;

const pages = navigation.flatMap((section) => [...section.items]);
const pageFromHash = () => pages.find((page) => `#${page.route}` === window.location.hash) ?? pages[0];
const noChampions: ChampionEntry[] = [];
const initialClient: ClientStatus = {
  activity: idleActivity, lcuConnected: false, feedError: false, historyChanged: false, historyPending: false,
};

export default function App() {
  const [page, setPage] = useState(pageFromHash);
  const hasBuildToolbar = page.route === "draft" || page.route === "build";
  const { catalog } = useCatalog();
  const [selectedBuild, setSelectedBuild] = useState<BuildPreview | null>(null);
  const [data, setData] = useState<AppData | null>(null);
  const [loading, setLoading] = useState(desktop);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [personalDraft, setPersonalDraft] = useState<DraftBoard>(newDraft);
  const [practiceDraft, setPracticeDraft] = useState<DraftBoard>(newDraft);
  const [client, setClient] = useState<ClientStatus>(initialClient);
  const [clientBoard, setClientBoard] = useState<DraftBoard>(newDraft);
  const lastClientStage = useRef(client.activity.kind);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [overlayBusy, setOverlayBusy] = useState(false);
  const [overlayError, setOverlayError] = useState("");
  const overlayRevision = useRef(0);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [telemetryError, setTelemetryError] = useState(false);
  const monitorEnabled = data?.settings.telemetryEnabled === true;
  const activity = simulation ? idleActivity : client.activity;
  const mode: WorkspaceMode = simulation ? "testLab" : activity.kind === "idle" ? "standby" : "liveClient";

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setData(await backend.read());
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const navigate = () => {
      const next = pageFromHash();
      if (window.location.hash !== `#${next.route}`) window.history.replaceState(null, "", `#${next.route}`);
      setPage(next);
      setWriteError(null);
      document.querySelector("main")?.scrollTo(0, 0);
    };
    navigate();
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  useEffect(() => {
    if (desktop) void reload();
  }, [reload]);

  useEffect(() => {
    if (!monitorEnabled) {
      setTelemetry(null);
      setTelemetryError(false);
      return;
    }
    let active = true;
    let timer: number | undefined;
    const sample = async () => {
      try {
        const reading = await backend.telemetry();
        if (active) {
          setTelemetry(reading);
          setTelemetryError(false);
        }
      } catch {
        if (active) setTelemetryError(true);
      } finally {
        if (active) timer = window.setTimeout(sample, 2000);
      }
    };
    void sample();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [monitorEnabled]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await backend.pollClient();
        if (!active) return;
        if (result.activity.kind === "draft" && lastClientStage.current !== "draft") {
          setClientBoard({ ...newDraft(), role: result.activity.draft?.role ?? "Mid" });
        }
        lastClientStage.current = result.activity.kind;
        setClient((previous) => JSON.stringify(previous.activity) === JSON.stringify(result.activity)
          ? { ...result, activity: previous.activity }
          : result);
        if (result.historyChanged) await reload();
      } catch {
        if (active) setClient((previous) => ({ ...previous, activity: idleActivity, feedError: true }));
      } finally {
        if (active) timer = window.setTimeout(poll, 4000);
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [reload]);



  const mutate: Mutate = async (action) => {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setWriteError(null);
    try {
      await action();
      await reload();
      return true;
    } catch (error) {
      setWriteError(errorMessage(error));
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const start = (scenario: ScenarioEntry) => {
    if (simulation) return;
    if (scenario.kind !== "Overlay") setPracticeDraft({ ...newDraft(), role: controlsFor(scenario).role });
    const startedAt = new Date().toISOString();
    setSimulation({ scenario, startedAt, clockStartedAt: startedAt });
  };

  const stop = async () => {
    if (simulation && await mutate(() => backend.recordSimulation(simulation, elapsedSince(simulation.startedAt)))) {
      setSimulation(null);
    }
  };

  const updateSimulation = (scenario: ScenarioEntry) => {
    if (!simulation) return;
    const role = controlsFor(scenario).role;
    if (scenario.kind !== "Overlay" && role !== controlsFor(simulation.scenario).role) {
      setPracticeDraft((board) => ({ ...board, role }));
    }
    const clockStartedAt = scenario.data.elapsedSeconds === simulation.scenario.data.elapsedSeconds
      ? simulation.clockStartedAt : new Date().toISOString();
    setSimulation({ ...simulation, scenario, clockStartedAt });
  };

  const toggleOverlay = async () => {
    if (overlayBusy) return;
    setOverlayBusy(true);
    setOverlayError("");
    try {
      setOverlayVisible(await backend.toggleOverlay());
    } catch (error) {
      setOverlayError(errorMessage(error));
    } finally {
      setOverlayBusy(false);
    }
  };

  const overlayAction = <button className="button button-secondary" disabled={!data || overlayBusy}
    onClick={() => void toggleOverlay()}><Monitor size={16} aria-hidden="true" /> {overlayVisible ? "Hide overlay" : "Open overlay"}</button>;
  const draftBoard = useMemo(() => {
    if (!simulation) return activity.kind === "idle" ? personalDraft : draftFromClient(activity, clientBoard);
    if (simulation.scenario.kind === "Overlay") return personalDraft;
    const controls = controlsFor(simulation.scenario);
    const bluePicks = alliedPicks(controls);
    const redPicks = controls.opponents;
    const revealed = new Set([...bluePicks, ...redPicks]);
    return {
      ...practiceDraft, bluePicks, redPicks,
      blueBans: practiceDraft.blueBans.map((ban) => revealed.has(ban) ? null : ban),
      redBans: practiceDraft.redBans.map((ban) => revealed.has(ban) ? null : ban),
    };
  }, [activity, clientBoard, personalDraft, practiceDraft, simulation]);

  const buildContext = useMemo<BuildContext | null>(() => {
    if (simulation && simulation.scenario.kind !== "Overlay") {
      const controls = controlsFor(simulation.scenario);
      const slot = roles.indexOf(controls.role);
      const champion = championByName(catalog, controls.champion || alliedPicks(controls)[slot]);
      const matchup = championByName(catalog, controls.opponents[slot]);
      return champion ? { championId: champion.id, role: controls.role, matchupId: matchup?.id ?? null } : null;
    }
    if (activity.kind === "draft" && activity.draft) {
      const champion = championByName(catalog, activity.draft.champion);
      if (!champion) return null;
      const role = activity.draft.role ?? roleHint(champion);
      const matchup = championByName(catalog, draftBoard.redPicks[roles.indexOf(role)]);
      return { championId: champion.id, role, matchupId: matchup?.id ?? null };
    }
    return null;
  }, [activity, catalog, draftBoard.redPicks, simulation]);
  const overlayBuild = useMemo(() => {
    if (!buildContext) return selectedBuild;
    if (selectedBuild?.championId === buildContext.championId && selectedBuild.role === buildContext.role) return selectedBuild;
    const champion = championFor(catalog, buildContext.championId);
    if (!champion) return null;
    const template = referenceTemplates(catalog, champion, buildContext.role)[0];
    return buildPreview(champion.id, buildContext.role, template.name, template.kit);
  }, [buildContext, catalog, selectedBuild]);

  useEffect(() => {
    if (!data || !desktop) return;
    let active = true;
    const revision = Math.max(Date.now(), overlayRevision.current + 1);
    overlayRevision.current = revision;
    void backend.publishOverlay(revision, toOverlaySession(simulation), overlayBuild).catch((error: unknown) => {
      if (active) setOverlayError(errorMessage(error));
    });
    return () => { active = false; };
  }, [client.activity, data, overlayBuild, simulation]);

  const updateDraftBoard = (board: DraftBoard) => {
    if (simulation && simulation.scenario.kind !== "Overlay") setPracticeDraft(board);
    else if (activity.kind !== "idle") {
      // Only manual slots and review preferences are persisted in the local board.
      // The client-provided lineup is merged again on each render.
      if (activity.kind === "draft") {
        const known = activity.draft?.picks ?? [];
        setClientBoard({ ...board, bluePicks: board.bluePicks.map((pick, index) => known[index] ? null : pick) });
      } else setClientBoard((previous) => ({ ...previous, side: board.side, role: board.role }));
    } else setPersonalDraft(board);
  };

  const renderPage = () => {
    switch (page.route) {
      case "draft": return <BuildWorkspace key="draft" initial="Suggestions" context={buildContext} mode={mode} onPreview={setSelectedBuild}
        board={<Draft simulation={simulation} activity={activity} mode={mode} champions={data?.champions ?? noChampions}
          ready={!!data} board={draftBoard} update={updateDraftBoard} />} />;
      case "build": return <BuildWorkspace key="build" initial="Builds" context={buildContext} mode={mode} onPreview={setSelectedBuild} />;
      case "live": return <Live simulation={simulation} activity={activity} mode={mode} feedError={client.feedError} />;
      case "pool": return <Pool entries={data?.champions ?? noChampions} ready={!!data} busy={busy} mutate={mutate} />;
      case "studio": return <Studio widgets={data?.widgets ?? []} preview={data?.settings.overlayPreviewEnabled ?? false} busy={busy} mutate={mutate} simulation={simulation} activity={activity} mode={mode} build={overlayBuild} overlayAction={overlayAction} clickThrough={data?.settings.overlayClickThrough ?? true} />;
      case "lab": return <Lab entries={data?.scenarios ?? []} simulation={simulation} ready={!!data} busy={busy} mutate={mutate} start={start} stop={() => void stop()} update={updateSimulation} overlayAction={overlayAction} />;
      case "settings": return <Settings settings={data?.settings} busy={busy} mutate={mutate} />;
      case "dashboard": return <Dashboard data={data} simulation={simulation} activity={activity} />;
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#dashboard" aria-label="RiftSense overview">
          <span className="brand-mark"><img src={logo} alt="" width={34} height={34} /></span>
          <span>Rift<span>Sense</span></span>
        </a>
        <nav aria-label="Main navigation">
          {navigation.map(({ heading, items }) => (
            <div className="nav-group" key={heading}>
              <p>{heading}</p>
              {items.map(({ route, label, icon: Icon }) => (
                <a key={route} href={`#${route}`} aria-current={page.route === route ? "page" : undefined}>
                  <Icon size={17} aria-hidden="true" /><span className="nav-label">{label}</span>
                  {route === "pool" && data && <span className="nav-badge" aria-label={`${data.champions.length} entries`}>{data.champions.length}</span>}
                  {((route === "live" && activity.kind === "match") || (route === "draft" && activity.kind === "draft")) &&
                    <span className="status-dot status-dot-blue nav-status" aria-label="Live Client active" />}
                  {route === "lab" && simulation && <span className="status-dot status-dot-blue nav-status" aria-label="Simulation active" />}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-data"><Database size={15} aria-hidden="true" /> <span>{data ? "SQLite ready" : "Local data unavailable"}</span></div>
      </aside>
      <header className="topbar">
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} aria-hidden="true" /><strong>{page.label}</strong></div>
        <div className="topbar-status">
          {!hasBuildToolbar && (simulation ? <a className="status-pill status-pill-blue simulation-pill" href="#lab"><FlaskConical size={15} aria-hidden="true" /> {modeLabels[mode]}</a>
            : <span className={`status-pill ${mode === "liveClient" ? "status-pill-blue" : ""}`}
              title={activity.kind !== "idle" ? clientTitle(activity) : client.feedError ? "Riot feed unavailable" : client.lcuConnected ? "League client connected" : "Waiting for League client"}>
              <span className={`status-dot ${mode === "liveClient" ? "status-dot-blue" : ""}`} />{modeLabels[mode]}</span>)}
          <TelemetryPulse enabled={monitorEnabled} reading={telemetry} failure={telemetryError} />
          <nav className="quick-nav" aria-label="Quick shortcuts">
            <a href="#draft" aria-label="Open Draft Desk" title="Draft Desk"><Swords size={16} aria-hidden="true" /></a>
            <a href="#live" aria-label="Open Live View" title="Live View"><Radio size={16} aria-hidden="true" /></a>
            <a href="#lab" aria-label="Open Test Lab" title="Test Lab"><FlaskConical size={16} aria-hidden="true" /></a>
          </nav>
          {!hasBuildToolbar && <DataDragonPatch />}
        </div>
      </header>
      <main className="workspace" id="main-content">
        <div className="workspace-inner">
          {!desktop && <div className="notice" role="status"><AlertCircle size={17} aria-hidden="true" /> Open the RiftSense desktop app to access local data.</div>}
          {loading && !data && <div className="notice" role="status"><Database size={17} aria-hidden="true" /> Loading local workspace…</div>}
          {loadError && <div className="notice notice-warning" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>Could not read local data. {loadError}</span><button className="button button-secondary" onClick={() => void reload()}>Retry</button></div>}
          {writeError && <div className="notice notice-warning" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>Could not save changes. {writeError}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setWriteError(null)}><X size={16} aria-hidden="true" /></button></div>}
          {overlayError && <div className="notice notice-warning" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{overlayError}</span><button className="icon-button" aria-label="Dismiss overlay error" onClick={() => setOverlayError("")}><X size={16} aria-hidden="true" /></button></div>}
          {client.historyPending && <div className="notice notice-warning" role="status">A completed match is waiting to be saved. RiftSense will retry.</div>}
          {renderPage()}
        </div>
      </main>
    </div>
  );
}
