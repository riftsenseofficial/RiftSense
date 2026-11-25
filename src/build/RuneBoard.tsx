import { ChevronRight, Sparkles } from "lucide-react";
import { Asset, useCatalog } from "./catalog";
import { abilities, abilityLevels, basicAbilities, shardRows } from "./templates";
import type { BasicAbility, BuildKit, CatalogChampion, Icon, Rune, RuneTree } from "./types";

export function RuneBoard({ kit, change, synthetic }: {
  kit: BuildKit; change: (kit: BuildKit) => void; synthetic: boolean;
}) {
  const { catalog } = useCatalog();
  const primary = catalog.trees.find((tree) => tree.id === kit.primaryTree) ?? catalog.trees[0];
  const secondary = catalog.trees.find((tree) => tree.id === kit.secondaryTree) ?? catalog.trees.find((tree) => tree.id !== primary.id)!;
  const secondaryDefaults = (tree: RuneTree) => [tree.rows[1][0].id, tree.rows[2][0].id, null];
  const changeTree = (kind: "primary" | "secondary", tree: RuneTree) => {
    if (kind === "primary") {
      change({ ...kit, primaryTree: tree.id, primary: tree.rows.map((row) => row[0].id),
        ...(tree.id === secondary.id ? { secondaryTree: primary.id, secondary: secondaryDefaults(primary) } : {}) });
    } else if (tree.id !== primary.id) change({ ...kit, secondaryTree: tree.id, secondary: secondaryDefaults(tree) });
  };
  const changeSecondary = (index: number, id: number) => {
    const picked = [...kit.secondary];
    if (picked[index] === id) return;
    if (!picked[index] && picked.filter(Boolean).length >= 2) {
      picked[picked.findIndex(Boolean)] = null;
    }
    picked[index] = id;
    change({ ...kit, secondary: picked });
  };

  return <section className="build-card rune-card" aria-label="Rune setup">
    <div className="build-card-heading"><Sparkles size={16} /><h2>Rune Setup</h2><span className="build-card-meta">Ranked Solo</span></div>
    <div className="build-rune-columns">
      <div className="build-rune-tree" data-tree="primary">
        <TreeSelect kind="Primary" tree={primary} trees={catalog.trees} change={(tree) => changeTree("primary", tree)} rate={synthetic ? "61.2%" : undefined} />
        {primary.rows.map((row, index) => <div className={`build-rune-row ${index === 0 ? "build-keystone-row" : ""}`} role="group" aria-label={index === 0 ? "Keystones" : `Primary rune row ${index}`} key={index}>
          {row.map((rune) => <RuneButton key={rune.id} rune={rune} selected={kit.primary[index] === rune.id}
            onClick={() => change({ ...kit, primary: kit.primary.map((id, slot) => slot === index ? rune.id : id) })} />)}
        </div>)}
      </div>
      <div className="build-rune-tree" data-tree="secondary">
        <TreeSelect kind="Secondary" tree={secondary} trees={catalog.trees.filter((tree) => tree.id !== primary.id)}
          change={(tree) => changeTree("secondary", tree)} rate={synthetic ? "43.7%" : undefined} />
        {secondary.rows.slice(1).map((row, index) => <div className="build-rune-row" role="group" aria-label={`Secondary rune row ${index + 1}`} key={index}>
          {row.map((rune) => <RuneButton key={rune.id} rune={rune} selected={kit.secondary[index] === rune.id}
            onClick={() => changeSecondary(index, rune.id)} />)}
        </div>)}
        <p className="build-rune-hint">Two runes from different rows</p>
      </div>
    </div>
    <div className="build-shards">
      <h3>Stat shards</h3>
      <div className="build-shard-rows">
        {shardRows.map((row, index) => <div role="group" aria-label={`${["Offense", "Flex", "Defense"][index]} stat shards`} key={index}>
          {row.map((id) => <RuneButton key={id} rune={{ ...catalog.shards[id], id }} selected={kit.shards[index] === id}
            onClick={() => change({ ...kit, shards: kit.shards.map((saved, slot) => slot === index ? id : saved) })} />)}
        </div>)}
      </div>
    </div>
  </section>;
}

function TreeSelect({ kind, tree, trees, change, rate }: {
  kind: string; tree: RuneTree; trees: RuneTree[]; change: (tree: RuneTree) => void; rate?: string;
}) {
  return <div className="build-tree-choice">
    <div className="build-tree-label"><span>{kind}</span><span title={rate ? "Test Lab sample rate" : "Ranked data unavailable"}>{rate ?? "—"}</span></div>
    <div>
      <Asset image={tree.image} label={tree.name} />
      <select aria-label={`${kind} rune tree`} value={tree.id} onChange={(event) => {
        const next = trees.find((candidate) => candidate.id === Number(event.target.value));
        if (next) change(next);
      }}>{trees.map((tree) => <option value={tree.id} key={tree.id}>{tree.name}</option>)}</select>
    </div>
  </div>;
}

function RuneButton({ rune, selected, onClick }: { rune: Rune; selected: boolean; onClick: () => void }) {
  return <button type="button" className="build-rune" aria-label={rune.name} aria-pressed={selected} title={rune.name} onClick={onClick}>
    <Asset image={rune.image} label={rune.name} />
  </button>;
}

export function AbilityPlan({ champion, kit, change, editing }: {
  champion: CatalogChampion; kit: BuildKit; change: (kit: BuildKit) => void; editing: boolean;
}) {
  const icon = (ability: typeof abilities[number]): Icon | undefined => champion.abilities[abilities.indexOf(ability)];
  const irregular = ["Elise", "Jayce", "Karma", "Nidalee", "Udyr", "Aphelios", "Hwei"].includes(champion.id);
  function setPriority(index: number, ability: BasicAbility) {
    const updated = [...kit.priority];
    const swap = updated.indexOf(ability);
    [updated[index], updated[swap]] = [updated[swap], updated[index]];
    change({ ...kit, priority: updated, levels: abilityLevels(updated) });
  }
  return <section className="build-card ability-card" aria-label="Ability Max Order">
    <div className="build-card-heading"><h2>Ability Max Order</h2><span className="build-card-meta">Levels 1–18</span></div>
    <div className="build-ability-layout">
      <div className="build-ability-priority" aria-label="Ability priority">
        <AbilitySequence champion={champion} priority={kit.priority} />
        {editing && <div className="build-priority-editor">
          {kit.priority.map((code, index) => <select key={index} aria-label={`Ability priority ${index + 1}`} value={code}
            onChange={(event) => setPriority(index, event.target.value as BasicAbility)}>
            {basicAbilities.map((ability) => <option key={ability}>{ability}</option>)}
          </select>)}
        </div>}
      </div>
      <div className="build-level-wrap">
        <table className="build-level-matrix" aria-label="Ability level matrix">
          <thead><tr><th scope="col">Lv</th>{kit.levels.map((_, index) => <th scope="col" key={index}>{index + 1}</th>)}</tr></thead>
          <tbody>{abilities.map((ability) => <tr key={ability}><th scope="row" title={icon(ability)?.name}>
            <span className="build-matrix-label"><Asset image={icon(ability)?.image} label={icon(ability)?.name ?? ability} className="build-matrix-icon" fallback={ability} />{ability}</span></th>
            {kit.levels.map((assigned, index) => <td key={index} data-assigned={assigned === ability || undefined}
              aria-label={assigned === ability ? `${ability} at level ${index + 1}` : undefined}>{assigned === ability ? <span aria-hidden="true" /> : null}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
    {irregular && <p className="build-rune-hint">Standard reference matrix. This champion has different rank rules.</p>}
  </section>;
}


export function AbilitySequence({ champion, priority }: { champion?: CatalogChampion; priority: BasicAbility[] }) {
  return <span className="build-ability-sequence">
    {priority.map((ability, index) => {
      const icon = champion?.abilities[abilities.indexOf(ability)];
      return <span className="build-ability-step" key={ability}>
        {index > 0 && <ChevronRight size={11} aria-hidden="true" />}
        <span className="build-ability-tile"><Asset image={icon?.image} label={icon?.name ?? ability} fallback={ability} /><b>{ability}</b></span>
      </span>;
    })}
  </span>;
}
