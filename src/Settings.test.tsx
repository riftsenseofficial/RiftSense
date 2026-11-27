import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RiotIdForm } from "./Settings";

const mocks = vi.hoisted(() => ({ saveRiotId: vi.fn() }));
vi.mock("./backend", () => ({ backend: { saveRiotId: mocks.saveRiotId } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mutate = async (action: () => Promise<unknown>) => {
  await action();
  return true;
};

describe("Riot ID form", () => {
  it("fills both fields from a pasted Riot ID and saves the normalized value", () => {
    render(<RiotIdForm saved={null} busy={false} mutate={mutate} />);
    fireEvent.change(screen.getByLabelText("Game Name"), { target: { value: " Hide  on bush#KR1" } });
    expect((screen.getByLabelText("Tagline") as HTMLInputElement).value).toBe("KR1");
    fireEvent.click(screen.getByRole("button", { name: "Save Riot ID" }));
    expect(mocks.saveRiotId).toHaveBeenCalledWith({ gameName: "Hide on bush", tagLine: "KR1" });
  });

  it("shows field errors and does not save an invalid Riot ID", () => {
    render(<RiotIdForm saved={null} busy={false} mutate={mutate} />);
    fireEvent.change(screen.getByLabelText("Game Name"), { target: { value: "ab" } });
    fireEvent.change(screen.getByLabelText("Tagline"), { target: { value: "E" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Riot ID" }));
    expect(screen.getByText("Use 3–16 characters without #.")).toBeTruthy();
    expect(screen.getByText("Use 3–5 letters or digits.")).toBeTruthy();
    expect(mocks.saveRiotId).not.toHaveBeenCalled();
  });

  it("clears a saved Riot ID", () => {
    render(<RiotIdForm saved={{ gameName: "Faker", tagLine: "KR1" }} busy={false} mutate={mutate} />);
    expect(screen.getByText("Saved: Faker#KR1")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save Riot ID" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(mocks.saveRiotId).toHaveBeenCalledWith(null);
  });
});
