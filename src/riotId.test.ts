import { describe, expect, it } from "vitest";
import { formatRiotId, normalizeRiotId, splitRiotId, validateRiotId } from "./riotId";

describe("Riot ID", () => {
  it("accepts valid IDs, including Unicode names and a leading #", () => {
    expect(validateRiotId({ gameName: "Faker", tagLine: "KR1" })).toEqual({});
    expect(validateRiotId({ gameName: "Dušan Ć", tagLine: "#ŠĐ1" })).toEqual({});
  });

  it("rejects names and taglines outside Riot's format", () => {
    expect(validateRiotId({ gameName: "ab", tagLine: "EUW" }).gameName).toBeDefined();
    expect(validateRiotId({ gameName: "a".repeat(17), tagLine: "EUW" }).gameName).toBeDefined();
    expect(validateRiotId({ gameName: "Na#me", tagLine: "EUW" }).gameName).toBeDefined();
    expect(validateRiotId({ gameName: "Name", tagLine: "EU" }).tagLine).toBeDefined();
    expect(validateRiotId({ gameName: "Name", tagLine: "EU W" }).tagLine).toBeDefined();
  });

  it("normalizes spacing and splits a pasted Riot ID", () => {
    expect(normalizeRiotId({ gameName: "  Hide  on bush ", tagLine: " #KR1" })).toEqual({ gameName: "Hide on bush", tagLine: "KR1" });
    expect(splitRiotId("Hide on bush#KR1")).toEqual({ gameName: "Hide on bush", tagLine: "KR1" });
    expect(splitRiotId("NoTag")).toBeNull();
    expect(splitRiotId("Name#")).toBeNull();
    expect(formatRiotId({ gameName: "Faker", tagLine: "KR1" })).toBe("Faker#KR1");
  });
});
