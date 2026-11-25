import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuildCompact, BuildWorkspace } from "./BuildWorkspace";
import { bundledCatalog } from "./catalog";
import { buildPreview, championFor, referenceTemplates } from "./templates";
import type { PresetInput } from "./types";

const mocks = vi.hoisted(() => ({ save: vi.fn(), list: vi.fn(), images: vi.fn() }));
vi.mock("../backend", () => ({
  desktop: true,
  backend: { buildPresets: mocks.list, saveBuild: mocks.save, dragonImages: mocks.images },
  errorMessage: (error: unknown) => String(error),
}));
mocks.list.mockResolvedValue([]);
mocks.images.mockResolvedValue({});
mocks.save.mockResolvedValue(5);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("build workspace", () => {
  it("renders official champion, rune and item art with all 18 ability levels and no invented ranked rates", () => {
    const { container } = render(<BuildWorkspace onViewChange={vi.fn()} view="Suggestions" mode="standby" context={null} onPreview={vi.fn()} />);
    expect(container.querySelector(".build-grid > .ability-card")).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByRole("img", { name: "Ahri" }).getAttribute("src")).toContain("/ddragon/champion/Ahri.png");
    const toolbar = within(screen.getByRole("banner"));
    const brand = toolbar.getByRole("link", { name: "RiftSense overview" });
    const logo = brand.querySelector("img");
    expect(logo?.getAttribute("src")).toContain("logo-app.png");
    expect(logo?.getAttribute("width")).toBe(logo?.getAttribute("height"));
    expect(brand.compareDocumentPosition(toolbar.getByRole("navigation", { name: "Build views" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolbar.getByRole("button", { name: "Suggestions" }).getAttribute("aria-pressed")).toBe("true");
    expect(toolbar.getByRole("combobox", { name: "Queue" }).textContent).toBe("Ranked Solo");
    expect(toolbar.getByRole("combobox", { name: "vs Matchup" }).firstElementChild?.textContent).toBe("No matchup");
    expect(toolbar.getByText(`Patch ${bundledCatalog.patch}`)).toBeTruthy();
    const runeBoard = screen.getByRole("region", { name: "Runes" });
    expect(within(runeBoard).getAllByRole("group", { name: /rune summary/ })).toHaveLength(2);
    expect(within(runeBoard).getAllByRole("group", { name: /rune row/ })).toHaveLength(6);
    expect(within(runeBoard).getAllByRole("group", { name: /stat shards/ })).toHaveLength(3);
    expect(within(runeBoard).getByRole("button", { name: "Electrocute" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "Doran's Ring" }).getAttribute("src")).toContain("/ddragon/item/1056.png");
    expect(screen.getAllByRole("img", { name: "Orb of Deception" })[0].getAttribute("src")).toContain("/ddragon/spell/AhriQ.png");
    const matrix = screen.getByRole("table", { name: "Ability level matrix" });
    expect(within(matrix).getByRole("img", { name: "Spirit Rush" }).getAttribute("src")).toContain("/ddragon/spell/AhriR.png");
    expect(within(matrix).getAllByRole("columnheader")).toHaveLength(19);
    expect(matrix.querySelectorAll("[data-assigned]")).toHaveLength(18);
    expect(matrix.closest(".build-ability-layout")?.firstElementChild?.getAttribute("aria-label")).toBe("Ability priority");
    expect(within(matrix).getByRole("cell", { name: "R at level 16" })).toBeTruthy();
    expect(screen.getByText("Ranked percentages unavailable")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Win Rate" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("52.4%")).toBeNull();
  });

  it("synchronizes champion, role and known matchup and scopes sample metrics to Test Lab", async () => {
    const onPreview = vi.fn();
    const task = render(<BuildWorkspace onViewChange={vi.fn()} view="Suggestions" mode="standby" context={null} onPreview={onPreview} />);
    task.rerender(<BuildWorkspace onViewChange={vi.fn()} view="Suggestions" mode="testLab" context={{ championId: "Jinx", role: "ADC", matchupId: "Caitlyn" }} onPreview={onPreview} />);
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Champion" }) as HTMLSelectElement).value).toBe("Jinx"));
    expect((screen.getByRole("combobox", { name: "Build role" }) as HTMLSelectElement).value).toBe("ADC");
    expect((screen.getByRole("combobox", { name: "vs Matchup" }) as HTMLSelectElement).value).toBe("Caitlyn");
    expect(screen.getByText("Test Lab sample percentages")).toBeTruthy();
    expect(screen.getByText("52.4%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Win Rate" }));
    const buttons = task.container.querySelectorAll(".build-preset");
    expect(buttons[0].textContent).toContain("53.1%");
    task.rerender(<BuildWorkspace onViewChange={vi.fn()} view="Suggestions" mode="liveClient" context={{ championId: "Jinx", role: "ADC", matchupId: "Caitlyn" }} onPreview={onPreview} />);
    expect(screen.queryByText("53.1%")).toBeNull();
    expect(screen.getByRole("button", { name: "Best", pressed: true })).toBeTruthy();
  });

  it("keeps the matchup and edited rune while switching between Suggestions and Builds", () => {
    const props = { mode: "standby" as const, context: null, onPreview: vi.fn(), onViewChange: vi.fn() };
    const task = render(<BuildWorkspace {...props} view="Suggestions" />);
    fireEvent.change(screen.getByRole("combobox", { name: "vs Matchup" }), { target: { value: "Syndra" } });
    fireEvent.click(screen.getByRole("button", { name: "Dark Harvest" }));
    fireEvent.click(screen.getByRole("button", { name: "Builds" }));
    expect(props.onViewChange).toHaveBeenCalledWith("Builds");

    task.rerender(<BuildWorkspace {...props} view="Builds" />);
    expect(screen.getByRole("button", { name: "Builds" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("combobox", { name: "vs Matchup" }) as HTMLSelectElement).value).toBe("Syndra");
    expect(screen.getByRole("button", { name: "Dark Harvest" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("combobox", { name: "Add item to Build Order" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit build" }));
    expect(screen.getByRole("combobox", { name: "Add item to Build Order" })).toBeTruthy();
  });

  it("lets the user pause sync and resume with the latest revealed matchup", () => {
    const props = { mode: "liveClient" as const, view: "Builds" as const, onPreview: vi.fn(), onViewChange: vi.fn() };
    const task = render(<BuildWorkspace {...props} context={{ championId: "Ahri", role: "Mid", matchupId: "Syndra" }} />);
    fireEvent.click(screen.getByRole("switch", { name: "Live sync", checked: true }));
    task.rerender(<BuildWorkspace {...props} context={{ championId: "Jinx", role: "ADC", matchupId: "Caitlyn" }} />);
    expect((screen.getByRole("combobox", { name: "Champion" }) as HTMLSelectElement).value).toBe("Ahri");
    fireEvent.click(screen.getByRole("switch", { name: "Live sync", checked: false }));
    expect((screen.getByRole("combobox", { name: "Champion" }) as HTMLSelectElement).value).toBe("Jinx");
    expect((screen.getByRole("combobox", { name: "vs Matchup" }) as HTMLSelectElement).value).toBe("Caitlyn");
    task.rerender(<BuildWorkspace {...props} context={{ championId: "Jinx", role: "ADC", matchupId: null }} />);
    expect((screen.getByRole("combobox", { name: "vs Matchup" }) as HTMLSelectElement).value).toBe("");
  });

  it("collapses a section and recovers the edited rune on expansion", () => {
    render(<BuildWorkspace onViewChange={vi.fn()} view="Builds" mode="standby" context={null} onPreview={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Dark Harvest" }));
    fireEvent.click(screen.getByRole("button", { name: "Runes", expanded: true }));
    expect(screen.queryByRole("button", { name: "Dark Harvest" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Runes", expanded: false }));
    expect(screen.getByRole("button", { name: "Dark Harvest", pressed: true })).toBeTruthy();
  });

  it("saves a locally edited preset and reopens the saved rune", async () => {
    render(<BuildWorkspace onViewChange={vi.fn()} view="Builds" mode="standby" context={null} onPreview={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Dark Harvest" }));
    fireEvent.click(screen.getByRole("button", { name: "Save preset" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Preset name" }), { target: { value: "My Ahri setup" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Preset type" }), { target: { value: "OTP" } });
    fireEvent.click(screen.getByRole("button", { name: "Save locally" }));
    await screen.findByText("Saved My Ahri setup.");
    const payload = mocks.save.mock.calls[0][1] as PresetInput;
    expect([payload.championId, payload.role, payload.category, payload.kit.primary[0]]).toEqual(["Ahri", "Mid", "OTP", 8128]);
    fireEvent.click(screen.getByRole("button", { name: /My Ahri setup.*OTP/ }));
    expect(screen.getByRole("button", { name: "Dark Harvest" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("renders reference rows with a known matchup and marks unavailable provenance", () => {
    render(<BuildWorkspace onViewChange={vi.fn()} view="Builds" mode="liveClient"
      context={{ championId: "Ahri", role: "Mid", matchupId: "Syndra" }} onPreview={vi.fn()} />);
    const references = within(screen.getByRole("list", { name: "Reference builds" }));
    const row = within(references.getByRole("button", { name: /Pro style/ }));
    expect(row.getByRole("img", { name: "Syndra" })).toBeTruthy();
    expect(row.getByText("VS")).toBeTruthy();
    expect(row.getByTitle("Timestamp unavailable").textContent).toContain("No match date");
    expect(row.getAllByRole("img")).toHaveLength(6);
  });

  it("renders separate rune, ability and item groups in the compact overlay", () => {
    const champion = championFor(bundledCatalog, "Ahri")!;
    const template = referenceTemplates(bundledCatalog, champion, "Mid")[0];
    render(<BuildCompact plan={buildPreview(champion.id, "Mid", template.name, template.kit)} mode="liveClient" />);
    expect(screen.getByText("LIVE CLIENT")).toBeTruthy();
    expect(screen.getByText("Ahri · Mid")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Runes" })).getAllByRole("img")).toHaveLength(3);
    const abilityOrder = within(screen.getByRole("group", { name: "Ability order" }));
    expect(abilityOrder.getByRole("img", { name: "Orb of Deception" })).toBeTruthy();
    expect(abilityOrder.getAllByRole("img")).toHaveLength(3);
    expect(within(screen.getByRole("group", { name: "Core items" })).getAllByRole("img")).toHaveLength(3);
  });
});
