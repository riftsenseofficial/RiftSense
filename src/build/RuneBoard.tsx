import { ChevronRight } from "lucide-react";
import { BuildSection } from "./BuildSection";
import { Asset, useCatalog } from "./catalog";
import { abilities, abilityLevels, basicAbilities, runeIcon, shardRows } from "./templates";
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

  return <BuildSection title="Runes" className="rune-card">
    <div className="build-rune-columns">
      <TreeSummary kind="Primary" tree={primary} sampleRune={runeIcon(catalog, kit.primary[0])} rate={synthetic ? "61.2%" : undefined} />
      <TreeSummary kind="Secondary" tree={secondary} rate={synthetic ? "43.7%" : undefined} />
      <div className="build-rune-tree" data-tree="primary">
        <TreePicker kind="Primary" tree={primary} trees={catalog.trees} change={(tree) => changeTree("primary", tree)} />
        {primary.rows.map((row, index) => <div className={`build-rune-row ${index === 0 ? "build-keystone-row" : ""}`} role="group" aria-label={index === 0 ? "Keystones" : `Primary rune row ${index}`} key={index}>
          {row.map((rune) => <RuneButton key={rune.id} rune={rune} selected={kit.primary[index] === rune.id}
            onClick={() => change({ ...kit, primary: kit.primary.map((id, slot) => slot === index ? rune.id : id) })} />)}
        </div>)}
      </div>
      <div className="build-rune-tree" data-tree="secondary">
        <TreePicker kind="Secondary" tree={secondary} trees={catalog.trees.filter((tree) => tree.id !== primary.id)}
          change={(tree) => changeTree("secondary", tree)} />
        {secondary.rows.slice(1).map((row, index) => <div className="build-rune-row" role="group" aria-label={`Secondary rune row ${index + 1}`} key={index}>
          {row.map((rune) => <RuneButton key={rune.id} rune={rune} selected={kit.secondary[index] === rune.id}
            onClick={() => changeSecondary(index, rune.id)} />)}
        </div>)}
        <div className="build-shards">
          <h3>Stat shards</h3>
          <div className="build-shard-rows">
            {shardRows.map((row, index) => <div role="group" aria-label={`${["Offense", "Flex", "Defense"][index]} stat shards`} key={index}>
              {row.map((id) => <RuneButton key={id} rune={{ ...catalog.shards[id], id }} selected={kit.shards[index] === id}
                onClick={() => change({ ...kit, shards: kit.shards.map((saved, slot) => slot === index ? id : saved) })} />)}
            </div>)}
          </div>
        </div>
      </div>
    </div>
  </BuildSection>;
}

function TreeSummary({ kind, tree, sampleRune, rate }: {
  kind: string; tree: RuneTree; sampleRune?: Icon; rate?: string;
}) {
  return <div className="build-tree-summary" role="group" aria-label={`${kind} rune summary`}>
    <Asset image={tree.image} label={tree.name} />
    {sampleRune && <Asset image={sampleRune.image} label={sampleRune.name} className="build-tree-keystone" />}
    <span className="build-tree-name"><strong>{tree.name}</strong><small>{kind}</small></span>
    {rate && <span className="build-rate" title="Test Lab sample rate">{rate}</span>}
  </div>;
}

function TreePicker({ kind, tree, trees, change }: { kind: string; tree: RuneTree; trees: RuneTree[]; change: (tree: RuneTree) => void }) {
  return <div className="build-tree-picker" role="group" aria-label={`${kind} rune tree`}>
    {trees.map((candidate) => <RuneButton key={candidate.id} rune={candidate} selected={candidate.id === tree.id}
      onClick={() => { if (candidate.id !== tree.id) change(candidate); }} />)}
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
    <div className="build-ability-layout">
      <div className="build-ability-priority" aria-label="Ability priority">
        <h2>Ability Max Order</h2>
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
          <tbody>{abilities.map((ability) => <tr key={ability} data-ability={ability}><th scope="row" title={icon(ability)?.name}>
            <span className="build-matrix-label"><Asset image={icon(ability)?.image} label={icon(ability)?.name ?? ability} className="build-matrix-icon" fallback={ability} />{ability}</span></th>
            {kit.levels.map((assigned, index) => <td key={index} data-assigned={assigned === ability || undefined}
              aria-label={assigned === ability ? `${ability} at level ${index + 1}` : undefined}>{assigned === ability ? <span aria-hidden="true">{ability}</span> : null}</td>)}</tr>)}</tbody>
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
