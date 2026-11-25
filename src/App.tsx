import {
  AlertCircle, ChevronRight, Database, FlaskConical, Layers3, LayoutGrid, Monitor,
  Radio, Settings2, Swords, UsersRound, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backend, desktop, errorMessage } from "./backend";
import logo from "./assets/logo-app.png";
import { Dashboard } from "./Dashboard";
import { Draft, newDraft } from "./Draft";
import { Lab } from "./Lab";
import { Pool } from "./Pool";
import { Live } from "./Live";
import { Settings } from "./Settings";
import { Studio } from "./Studio";
import { alliedPicks, controlsFor, toOverlaySession } from "./simulation";
import type { AppData, ChampionEntry, DraftBoard, LiveMatch, Mutate, ScenarioEntry, Simulation, Telemetry } from "./types";
import { elapsedSince, TelemetryPulse } from "./ui";

const navigation = [
  { heading: "Workspace", items: [
    { route: "dashboard", label: "Overview", icon: LayoutGrid },
    { route: "draft", label: "Draft Desk", icon: Swords },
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

export default function App() {
  const [page, setPage] = useState(pageFromHash);
  const [data, setData] = useState<AppData | null>(null);
  const [loading, setLoading] = useState(desktop);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [personalDraft, setPersonalDraft] = useState<DraftBoard>(newDraft);
  const [practiceDraft, setPracticeDraft] = useState<DraftBoard>(newDraft);
  const [liveMatch, setLiveMatch] = useState<LiveMatch | null>(null);
  const [feedError, setFeedError] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [overlayBusy, setOverlayBusy] = useState(false);
  const [overlayError, setOverlayError] = useState("");
  const overlayRevision = useRef(0);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [telemetryError, setTelemetryError] = useState(false);
  const monitorEnabled = data?.settings.telemetryEnabled === true;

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
        const match = await backend.liveMatch();
        if (active) {
          setLiveMatch(match);
          setFeedError(false);
        }
      } catch {
        if (active) {
          setLiveMatch(null);
          setFeedError(true);
        }
      } finally {
        if (active) timer = window.setTimeout(poll, 4000);
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!data || !desktop) return;
    let active = true;
    const revision = Math.max(Date.now(), overlayRevision.current + 1);
    overlayRevision.current = revision;
    void backend.publishOverlay(revision, toOverlaySession(simulation)).catch((error: unknown) => {
      if (active) setOverlayError(errorMessage(error));
    });
    return () => { active = false; };
  }, [data, simulation]);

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
    if (!simulation || simulation.scenario.kind === "Overlay") return personalDraft;
    const controls = controlsFor(simulation.scenario);
    const bluePicks = alliedPicks(controls);
    const redPicks = controls.opponents;
    const revealed = new Set([...bluePicks, ...redPicks]);
    return {
      ...practiceDraft, bluePicks, redPicks,
      blueBans: practiceDraft.blueBans.map((ban) => revealed.has(ban) ? null : ban),
      redBans: practiceDraft.redBans.map((ban) => revealed.has(ban) ? null : ban),
    };
  }, [personalDraft, practiceDraft, simulation]);

  const renderPage = () => {
    switch (page.route) {
      case "draft": return <Draft simulation={simulation} champions={data?.champions ?? noChampions}
        ready={!!data} board={draftBoard} update={simulation && simulation.scenario.kind !== "Overlay" ? setPracticeDraft : setPersonalDraft} />;
      case "live": return <Live simulation={simulation} match={liveMatch} feedError={feedError} />;
      case "pool": return <Pool entries={data?.champions ?? noChampions} ready={!!data} busy={busy} mutate={mutate} />;
      case "studio": return <Studio widgets={data?.widgets ?? []} preview={data?.settings.overlayPreviewEnabled ?? false} busy={busy} mutate={mutate} simulation={simulation} overlayAction={overlayAction} clickThrough={data?.settings.overlayClickThrough ?? true} />;
      case "lab": return <Lab entries={data?.scenarios ?? []} simulation={simulation} ready={!!data} busy={busy} mutate={mutate} start={start} stop={() => void stop()} update={updateSimulation} overlayAction={overlayAction} />;
      case "settings": return <Settings settings={data?.settings} busy={busy} mutate={mutate} />;
      case "dashboard": return <Dashboard data={data} simulation={simulation} live={!!liveMatch} />;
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
                  {route === "live" && liveMatch && <span className="status-dot status-dot-blue nav-status" aria-label="Match active" />}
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
          {simulation && <a className="status-pill status-pill-blue simulation-pill" href="#lab"><FlaskConical size={15} aria-hidden="true" /> Test Lab active</a>}
          <span className={`status-pill ${liveMatch ? "status-pill-blue" : ""}`}><span className={`status-dot ${liveMatch ? "status-dot-blue" : ""}`} />{liveMatch ? "Riot match live" : feedError ? "Riot feed unavailable" : "No match feed"}</span>
          <TelemetryPulse enabled={monitorEnabled} reading={telemetry} failure={telemetryError} />
          <nav className="quick-nav" aria-label="Quick shortcuts">
            <a href="#draft" aria-label="Open Draft Desk" title="Draft Desk"><Swords size={16} aria-hidden="true" /></a>
            <a href="#live" aria-label="Open Live View" title="Live View"><Radio size={16} aria-hidden="true" /></a>
            <a href="#lab" aria-label="Open Test Lab" title="Test Lab"><FlaskConical size={16} aria-hidden="true" /></a>
          </nav>
        </div>
      </header>
      <main className="workspace" id="main-content">
        <div className="workspace-inner">
          {!desktop && <div className="notice" role="status"><AlertCircle size={17} aria-hidden="true" /> Open the RiftSense desktop app to access local data.</div>}
          {loading && !data && <div className="notice" role="status"><Database size={17} aria-hidden="true" /> Loading local workspace…</div>}
          {loadError && <div className="notice notice-warning" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>Could not read local data. {loadError}</span><button className="button button-secondary" onClick={() => void reload()}>Retry</button></div>}
          {writeError && <div className="notice notice-warning" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>Could not save changes. {writeError}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setWriteError(null)}><X size={16} aria-hidden="true" /></button></div>}
          {overlayError && <div className="notice notice-warning" role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{overlayError}</span><button className="icon-button" aria-label="Dismiss overlay error" onClick={() => setOverlayError("")}><X size={16} aria-hidden="true" /></button></div>}
          {renderPage()}
        </div>
      </main>
    </div>
  );
}
