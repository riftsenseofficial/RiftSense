import type { Role } from "../types";
import type { Ability, BasicAbility, BuildKit, BuildPreview, Catalog, CatalogChampion, Icon, Template } from "./types";

export const basicAbilities = ["Q", "W", "E"] as const;
export const abilities = [...basicAbilities, "R"] as const;
export const shardRows = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]] as const;

export function abilityLevels(priority: BasicAbility[]): Ability[] {
  const ranks: Record<Ability, number> = { Q: 0, W: 0, E: 0, R: 0 };
  return Array.from({ length: 18 }, (_, index) => {
    const level = index + 1;
    const ability = [6, 11, 16].includes(level) ? "R"
      : index < 3 ? priority[index]
      : priority.find((skill) => ranks[skill] < Math.min(5, Math.floor((level + 1) / 2))) ?? priority[2];
    ranks[ability]++;
    return ability;
  });
}

export function runeIcon(catalog: Catalog, id: number): Icon | undefined {
  return catalog.trees.flatMap((tree) => tree.rows.flat()).find((rune) => rune.id === id);
}

export function championFor(catalog: Catalog, id: string | null | undefined) {
  return catalog.champions.find((champion) => champion.id === id);
}

export function championByName(catalog: Catalog, name?: string | null) {
  return name ? catalog.champions.find((champion) => champion.name.toLowerCase() === name.toLowerCase() || champion.id.toLowerCase() === name.toLowerCase()) : undefined;
}

const roleHints: Record<string, Role> = {
  Ahri: "Mid", Garen: "Top", Vi: "Jungle", Jinx: "ADC", Rell: "Support", LeeSin: "Jungle",
  Ornn: "Top", Caitlyn: "ADC", Thresh: "Support", Nautilus: "Support", Janna: "Support",
};
export function roleHint(champion: CatalogChampion): Role {
  return roleHints[champion.id] ?? (champion.tags.includes("Marksman") ? "ADC"
    : champion.tags.includes("Support") ? "Support"
    : champion.tags.includes("Mage") || champion.tags.includes("Assassin") ? "Mid" : "Top");
}

interface Recipe {
  name: string;
  style: string;
  detail: string;
  trees: [number, number];
  runes: number[];
  secondary: number[];
  priority: BasicAbility[];
  items: string[];
  boots: string;
  situational: string[];
}
const ap: Recipe = {
  name: "AP Burst", style: "AP", detail: "Fast spell rotations and burst windows.",
  trees: [8100, 8200], runes: [8112, 8139, 8137, 8106], secondary: [8226, 8210], priority: ["Q", "W", "E"],
  items: ["6655", "4645", "3089"], boots: "3020", situational: ["3157", "3137", "3165"],
};
const control: Recipe = {
  ...ap, name: "Control Mage", detail: "Mana and cooldowns for wave control.",
  trees: [8200, 8300], runes: [8229, 8226, 8210, 8237], secondary: [8304, 8347],
  items: ["3118", "6653", "3089"], boots: "3158", situational: ["3157", "3137", "3116"],
};
const scaling: Recipe = {
  ...control, name: "Mana Scaling", detail: "A slower curve with defensive options.",
  runes: [8214, 8226, 8210, 8236], items: ["6657", "3003", "3089"],
};
const bruiser: Recipe = {
  name: "Bruiser Core", style: "Bruiser", detail: "Health and sustained damage for extended fights.",
  trees: [8000, 8400], runes: [8010, 9111, 9105, 8299], secondary: [8473, 8451], priority: ["Q", "E", "W"],
  items: ["3078", "6610", "3071"], boots: "3047", situational: ["3065", "3075", "3143"],
};
const fighter: Recipe = {
  ...bruiser, name: "Skirmisher", detail: "Early trading power and a lighter item curve.",
  items: ["6692", "3071", "6610"], boots: "3158",
};
const tank: Recipe = {
  ...bruiser, name: "Frontline", style: "Tank", detail: "Durability and reliable teamfight setup.",
  trees: [8400, 8000], runes: [8437, 8446, 8429, 8451], secondary: [9111, 9105],
  items: ["3084", "3075", "3065"], boots: "3111", situational: ["3110", "3083", "3143"],
};
const crit: Recipe = {
  name: "Crit Carry", style: "Crit", detail: "Three-item attack damage and crit scaling.",
  trees: [8000, 8200], runes: [8008, 8009, 9103, 8017], secondary: [8233, 8236], priority: ["Q", "W", "E"],
  items: ["6672", "3031", "3085"], boots: "3006", situational: ["3036", "3139", "3094"],
};
const lane: Recipe = {
  ...crit, name: "Lane Tempo", detail: "Early wave clear into two crit items.",
  runes: [8021, 8009, 9104, 8014], items: ["3087", "3031", "3094"],
};
const range: Recipe = {
  ...crit, name: "Range and Safety", detail: "Safer positioning and armor penetration.",
  items: ["3508", "3094", "3036"],
};
const engage: Recipe = {
  ...tank, name: "Engage Support", detail: "Team protection and reliable initiation.",
  runes: [8439, 8463, 8473, 8242], trees: [8400, 8300], secondary: [8345, 8347], priority: ["Q", "W", "E"],
  items: ["3190", "3109", "3050"], boots: "3009", situational: ["3110", "3075", "3869"],
};
const guard: Recipe = {
  ...engage, name: "Peel & Protect", detail: "Defensive setup for a scaling carry.",
  runes: [8465, 8463, 8429, 8453], items: ["3109", "3190", "3050"],
};
const enchanter: Recipe = {
  ...control, name: "Enchanter", style: "Utility", detail: "Shield and heal amplification.",
  items: ["6617", "2065", "3107"], boots: "3158", situational: ["3504", "4005", "3222"],
};
const assassin: Recipe = {
  ...fighter, name: "Assassin Tempo", style: "Assassin", detail: "Lethality for quick picks and roams.",
  trees: [8100, 8000], runes: [8112, 8143, 8140, 8106], secondary: [9111, 8014],
  items: ["6698", "3142", "6697"], situational: ["6692", "3156", "3814"],
};

function recipes(champion: CatalogChampion, role: Role): Recipe[] {
  if (role === "ADC") return [crit, lane, range];
  if (role === "Support") return champion.tags.includes("Tank") ? [engage, guard, tank] : [enchanter, control, guard];
  if (role === "Jungle") {
    if (champion.tags.includes("Mage")) return [control, ap, scaling];
    return champion.tags.includes("Assassin") && !champion.tags.includes("Tank")
      ? [assassin, fighter, bruiser] : [bruiser, fighter, tank];
  }
  if (champion.tags.includes("Mage") || ["Akali", "Katarina", "Fizz", "Ekko", "Diana", "Evelynn", "Sylas"].includes(champion.id)) return [ap, control, scaling];
  if (champion.tags.includes("Assassin")) return [assassin, fighter, bruiser];
  return champion.tags.includes("Tank") ? [tank, bruiser, fighter] : [bruiser, fighter, tank];
}

export function defaultSpells(role: Role): string[][] {
  if (role === "Jungle") return [["SummonerFlash", "SummonerSmite"], ["SummonerHaste", "SummonerSmite"]];
  if (role === "Support") return [["SummonerFlash", "SummonerDot"], ["SummonerFlash", "SummonerExhaust"]];
  if (role === "ADC") return [["SummonerFlash", "SummonerHeal"], ["SummonerFlash", "SummonerBarrier"], ["SummonerFlash", "SummonerBoost"]];
  return [["SummonerFlash", "SummonerTeleport"], ["SummonerFlash", "SummonerDot"], ["SummonerFlash", "SummonerBarrier"]];
}

export function referenceTemplates(catalog: Catalog, champion: CatalogChampion, role: Role): Template[] {
  return recipes(champion, role).map((recipe, index) => {
    const primary = catalog.trees.find((tree) => tree.id === recipe.trees[0]) ?? catalog.trees[0];
    const second = catalog.trees.find((tree) => tree.id === recipe.trees[1]) ?? catalog.trees.find((tree) => tree.id !== primary.id)!;
    const secondary = second.rows.slice(1).map((row) => row.find((rune) => recipe.secondary.includes(rune.id))?.id ?? null);
    if (secondary.filter(Boolean).length !== 2) {
      secondary[0] = second.rows[1][0].id;
      secondary[1] = second.rows[2][0].id;
      secondary[2] = null;
    }
    const priority = recipe.priority;
    const known = (items: string[]) => items.filter((id) => Boolean(catalog.items[id]));
    const starting = role === "Jungle" ? ["1102", "3340"] : role === "Support" ? ["3865", "2003", "3340"]
      : [recipe.style === "AP" ? "1056" : recipe.style === "Tank" ? "1054" : "1055", "2003", "3340"];
    return {
      id: `style-${index}`, name: recipe.name, style: recipe.style, detail: recipe.detail,
      kit: {
        primaryTree: primary.id,
        primary: primary.rows.map((row) => (row.find((rune) => recipe.runes.includes(rune.id)) ?? row[0]).id),
        secondaryTree: second.id, secondary,
        shards: [role === "ADC" || role === "Jungle" ? 5005 : 5008, 5008, 5001],
        priority, levels: abilityLevels(priority),
        spells: defaultSpells(role)[0],
        starting: known(starting), path: known([recipe.boots, ...recipe.items]),
        completed: known(recipe.items), situational: known(recipe.situational),
      },
    };
  });
}

export function buildPreview(championId: string, role: Role, name: string, kit: BuildKit): BuildPreview {
  return { championId, role, name, keystone: kit.primary[0], secondary: kit.secondary.filter((id): id is number => id !== null), core: kit.completed.slice(0, 3), priority: kit.priority };
}
