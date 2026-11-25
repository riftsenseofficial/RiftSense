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
    const { container } = render(<BuildWorkspace initial="Suggestions" mode="standby" context={null} onPreview={vi.fn()} />);
    expect(container.querySelector(".build-grid")?.children).toHaveLength(3);
    expect(screen.getByRole("img", { name: "Ahri" }).getAttribute("src")).toContain("/ddragon/champion/Ahri.png");
    const runeBoard = screen.getByRole("region", { name: "Rune setup" });
    expect(within(runeBoard).getAllByRole("group", { name: /rune row/ })).toHaveLength(6);
    expect(within(runeBoard).getAllByRole("group", { name: /stat shards/ })).toHaveLength(3);
    expect(within(runeBoard).getByRole("button", { name: "Electrocute" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "Doran's Ring" }).getAttribute("src")).toContain("/ddragon/item/1056.png");
    expect(screen.getAllByRole("img", { name: "Orb of Deception" })[0].getAttribute("src")).toContain("/ddragon/spell/AhriQ.png");
    const matrix = screen.getByRole("table", { name: "Ability level matrix" });
    expect(within(matrix).getByRole("img", { name: "Spirit Rush" }).getAttribute("src")).toContain("/ddragon/spell/AhriR.png");
    expect(within(matrix).getAllByRole("columnheader")).toHaveLength(19);
    expect(matrix.querySelectorAll("[data-assigned]")).toHaveLength(18);
    expect(within(matrix).getByRole("cell", { name: "R at level 16" })).toBeTruthy();
    expect(screen.getByText("Ranked percentages unavailable")).toBeTruthy();
    expect(screen.queryByText("52.4%")).toBeNull();
  });

  it("synchronizes champion, role and known matchup and scopes sample metrics to Test Lab", async () => {
    const onPreview = vi.fn();
    const task = render(<BuildWorkspace initial="Suggestions" mode="standby" context={null} onPreview={onPreview} />);
    task.rerender(<BuildWorkspace initial="Suggestions" mode="testLab" context={{ championId: "Jinx", role: "ADC", matchupId: "Caitlyn" }} onPreview={onPreview} />);
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Champion" }) as HTMLSelectElement).value).toBe("Jinx"));
    expect((screen.getByRole("combobox", { name: "Build role" }) as HTMLSelectElement).value).toBe("ADC");
    expect((screen.getByRole("combobox", { name: "vs Matchup" }) as HTMLSelectElement).value).toBe("Caitlyn");
    expect(screen.getByText("Test Lab sample percentages")).toBeTruthy();
    expect(screen.getByText("52.4%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Win Rate" }));
    const buttons = task.container.querySelectorAll(".build-preset");
    expect(buttons[0].textContent).toContain("53.1%");
    task.rerender(<BuildWorkspace initial="Suggestions" mode="liveClient" context={{ championId: "Jinx", role: "ADC", matchupId: "Caitlyn" }} onPreview={onPreview} />);
    expect(screen.queryByText("53.1%")).toBeNull();
  });

  it("saves a locally edited preset and reopens the saved rune", async () => {
    render(<BuildWorkspace initial="Builds" mode="standby" context={null} onPreview={vi.fn()} />);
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

  it("renders the compact overlay plan with portrait, keystone and three core items", () => {
    const champion = championFor(bundledCatalog, "Ahri")!;
    const template = referenceTemplates(bundledCatalog, champion, "Mid")[0];
    render(<BuildCompact plan={buildPreview(champion.id, "Mid", template.name, template.kit)} mode="liveClient" />);
    expect(screen.getByText("LIVE CLIENT")).toBeTruthy();
    expect(screen.getByText("Ahri · Mid")).toBeTruthy();
    expect(screen.getAllByRole("img")).toHaveLength(5);
  });
});
