/**
 * Matches a Live Client player to a Data Dragon champion. The Live Client sends `championName`
 * in the client's language ("Вуконг", "悟空"), so the language-independent Data Dragon id taken
 * from rawChampionName (`championId`, "MonkeyKing") is tried first, then the English name.
 */
export function findLiveChampion<C extends { id: string; name: string }>(all: C[], p: { championName: string; championId?: string }): C | undefined {
  if (p.championId) {
    const id = p.championId.toLowerCase();
    const byId = all.find((c) => c.id.toLowerCase() === id);
    if (byId) return byId;
  }
  const name = p.championName.toLowerCase();
  return all.find((c) => c.name.toLowerCase() === name);
}
