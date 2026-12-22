import {
  buildCost, buildProblems, evaluate, nocturneScenario, NOCTURNE_PREFERRED, rankProblem, runeProblems, text,
  type Evaluation, type PatchData, type Problem, type RunePage, type Scenario,
} from '../../intelligence/theory';

export interface Build { items: number[]; runes: RunePage | null }
export interface LabState { patch: string | null; scenario: Scenario; builds: Build[]; budget: number | null }
/** The attacker's own items and runes come from the build that is being simulated. */
export const withBuild = (s: Scenario, b: Build): Scenario => ({ ...s, attacker: { ...s.attacker, items: b.items, runes: b.runes } });

export function nocturneState(patch: string | null): LabState {
  const scenario = nocturneScenario();
  return { patch, scenario, builds: [{ items: [...NOCTURNE_PREFERRED], runes: scenario.attacker.runes }, { items: [], runes: scenario.attacker.runes }], budget: null };
}

export function enemyProblems(p: PatchData, s: Scenario): Problem[] {
  const e = s.enemy;
  const out = [...buildProblems(p, e.items, e.champion), ...(e.runes ? runeProblems(p, e.runes) : [])];
  if (!p.champions[e.champion]) out.push({ message: text(`This champion is not in the data of patch ${p.patch}.`, `Ovaj šampion nije u podacima patcha ${p.patch}.`) });
  if (rankProblem(e.level, e.ranks)) out.push({ message: text('These ability ranks are not possible at this level.', 'Ovi rankovi sposobnosti nisu mogući na ovom levelu.') });
  return out;
}
export function problemsOf(p: PatchData, s: Scenario, b: Build, budget: number | null): Problem[] {
  const a = s.attacker;
  const out = [...buildProblems(p, b.items, a.champion), ...(b.runes ? runeProblems(p, b.runes) : [])];
  const cost = buildCost(p, b.items);
  if (budget !== null && cost > budget) out.push({ items: b.items, message: text(`This build costs ${cost} gold, ${cost - budget} over the budget.`, `Ovaj build košta ${cost} golda, ${cost - budget} preko budžeta.`) });
  if (!p.champions[a.champion]) out.push({ message: text(`This champion is not in the data of patch ${p.patch}.`, `Ovaj šampion nije u podacima patcha ${p.patch}.`) });
  if (rankProblem(a.level, a.ranks)) out.push({ message: text('These ability ranks are not possible at this level.', 'Ovi rankovi sposobnosti nisu mogući na ovom levelu.') });
  return out;
}
export interface Row { index: number; build: Build; problems: Problem[]; e: Evaluation | null }
/** One row per build with items (the first build always). Nothing is worked out for an illegal build. */
export function runLab(p: PatchData, st: LabState): { enemy: Problem[]; rows: Row[] } {
  const enemy = enemyProblems(p, st.scenario);
  const rows = st.builds.map((build, index): Row => {
    const problems = problemsOf(p, st.scenario, build, st.budget);
    const skip = problems.length || enemy.length || (index > 0 && !build.items.length);
    return { index, build, problems, e: skip ? null : evaluate(p, withBuild(st.scenario, build)) };
  });
  return { enemy, rows };
}
