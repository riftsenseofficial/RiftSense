import { ArrowRight, Shield, Swords } from "lucide-react";
import { Asset, useCatalog } from "./catalog";
import { defaultSpells } from "./templates";
import type { Role } from "../types";
import type { BuildKit, ItemGroup } from "./types";

const groups: { key: ItemGroup; label: string }[] = [
  { key: "starting", label: "Starting Items" },
  { key: "path", label: "Build Order" },
  { key: "completed", label: "Completed Items" },
  { key: "situational", label: "Situational Items" },
];

const pairsEqual = (left: string[], right: string[]) => left.length === right.length && left.every((value, index) => value === right[index]);

export function Equipment({ kit, role, change, synthetic, editing }: {
  kit: BuildKit; role: Role; change: (kit: BuildKit) => void; synthetic: boolean; editing: boolean;
}) {
  const { catalog } = useCatalog();
  const defaults = defaultSpells(role);
  const pairs = defaults.some((pair) => pairsEqual(kit.spells, pair)) ? defaults : [kit.spells, ...defaults];
  return <div className="build-stack">
    <section className="build-card spell-card" aria-label="Summoner Spells">
      <div className="build-card-heading"><Shield size={16} /><h2>Summoner Spells</h2></div>
      <div className="build-spell-pairs">
        {pairs.map((pair, index) => {
          const names = pair.map((spell) => catalog.spells[spell]?.name ?? spell);
          return <button className="build-spell-pair" aria-pressed={pairsEqual(kit.spells, pair)} key={pair.join("-")} onClick={() => change({ ...kit, spells: pair })}>
            <span className="build-inline-assets">{pair.map((spell) => <Asset key={spell} image={catalog.spells[spell]?.image} label={catalog.spells[spell]?.name ?? spell} />)}</span>
            <span className="build-spell-names">{names.join(" + ")}</span>
            <span className="build-rate">{synthetic && index < defaults.length ? ["62.4%", "25.1%", "12.5%"][index] : "—"}</span>
          </button>;
        })}
      </div>
      {editing && <div className="build-spell-editor">
        {kit.spells.map((id, index) => <select value={id} aria-label={`Summoner spell ${index + 1}`} key={index}
          onChange={(event) => change({ ...kit, spells: kit.spells.map((current, slot) => slot === index ? event.target.value : current) })}>
          {!catalog.spells[id] && <option value={id}>{id}</option>}
          {Object.entries(catalog.spells).map(([key, spell]) => <option key={key} value={key} disabled={key === kit.spells[1 - index]}>{spell.name}</option>)}
        </select>)}
      </div>}
    </section>
    <section className="build-card item-card" aria-label="Items">
      <div className="build-card-heading"><Swords size={16} /><h2>Items</h2></div>
      {groups.map(({ key, label }) => <div className="build-item-group" key={key}>
        <h3>{label}</h3>
        <div className="build-item-row" aria-label={label}>
          {kit[key].length === 0 && <span className="build-card-meta">No items selected</span>}
          {kit[key].map((id, index) => <div className="build-item-slot" key={`${id}-${index}`}>
            {key === "path" && index > 0 && <ArrowRight size={12} className="build-item-arrow" aria-hidden="true" />}
            {editing ? <button type="button" aria-label={`Remove ${catalog.items[id]?.name ?? id} from ${label}`} onClick={() => change({ ...kit, [key]: kit[key].filter((_, slot) => index !== slot) })}>
              <Item id={id} />
            </button> : <Item id={id} />}
          </div>)}
        </div>
        {editing && kit[key].length < 8 && <select value="" aria-label={`Add item to ${label}`} onChange={(event) => {
          if (event.target.value) change({ ...kit, [key]: [...kit[key], event.target.value] });
        }}>
          <option value="">Add item…</option>
          {Object.entries(catalog.items).map(([id, item]) => <option value={id} key={id}>{item.name}</option>)}
        </select>}
      </div>)}
    </section>
  </div>;
}

export function Item({ id }: { id: string }) {
  const { catalog } = useCatalog();
  const item = catalog.items[id];
  return <Asset image={item?.image} label={item?.name ?? `Item ${id}`} fallback="?" className="build-item-icon" />;
}
