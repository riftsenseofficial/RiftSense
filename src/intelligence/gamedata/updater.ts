import { z } from 'zod';
import type { SetRules } from '../tft/types.ts';
import { install } from './registry.ts';
import { comparePatch, lineOf, Pack, PACK_FORMAT, Release, type Release as ReleaseT } from './schema.ts';

/**
 * Brings published game data into the app without a new version of the app. Data only: a pack is JSON
 * that is checked against the schema, and nothing in it is ever run. The app keeps working with what
 * it has when the server is away, when a file is damaged, or when a release needs a newer app.
 */
export interface UpdaterDeps {
  /** GET on the RiftSense server; throws when it does not answer with 2xx. */
  get: (path: string) => Promise<string>;
  read: (doc: string) => Promise<unknown>;
  write: (doc: string, value: unknown) => Promise<void>;
  sha256: (text: string) => Promise<string>;
  /** false while a match is on: nothing is downloaded then. */
  mayRun: () => boolean;
  /** Patches of the files in the app, by line. Their corrections are fetched at once. */
  bundled: Record<string, readonly string[]>;
  /** One line could not be updated. It stays as it was, and the others go on. */
  onProblem: (line: string, e: unknown) => void;
}
const INDEX = 'index';
const Index = z.object({ v: z.literal(1), releases: z.array(z.unknown()), rules: z.record(z.string(), z.unknown()), have: z.array(z.string().regex(/^[0-9a-f]{64}$/)) });
interface State { releases: ReleaseT[]; rules: Map<number, SetRules | null>; have: Set<string> }
export type SyncResult = 'updated' | 'unchanged' | 'skipped';

/** Releases this version of the app can read. One bad or newer entry never hides the others. */
const usable = (list: unknown[]): ReleaseT[] => list.flatMap((x) => { const r = Release.safeParse(x); return r.success && r.data.format === PACK_FORMAT ? [r.data] : []; });
const newestOf = (list: ReleaseT[]): Map<string, ReleaseT> => {
  const m = new Map<string, ReleaseT>();
  for (const r of list) { const o = m.get(r.line); if (!o || (comparePatch(r.patch, o.patch) || r.revision - o.revision) > 0) m.set(r.line, r); }
  return m;
};

export class Updater {
  private state: State = { releases: [], rules: new Map(), have: new Set() };
  private readonly d: UpdaterDeps;
  private running: Promise<SyncResult> | null = null;
  private last = '';
  constructor(d: UpdaterDeps) { this.d = d; }

  /** What was already on this computer, without the network. */
  async hydrate(): Promise<void> {
    const raw = await this.d.read(INDEX);
    if (raw === null || raw === undefined) return this.apply({ releases: [], rules: new Map(), have: new Set() });
    const i = Index.safeParse(raw);
    if (!i.success) throw new Error('The index of the game data on this computer is damaged');
    const have = new Set(i.data.have), releases = usable(i.data.releases);
    const rules = new Map<number, SetRules | null>();
    for (const [k, v] of Object.entries(i.data.rules)) { const r = Pack.options[1].shape.rules.safeParse(v); if (r.success) rules.set(Number(k), r.data); }
    this.apply({ releases, rules, have });
  }

  /** Asks the server for the published list and brings in what is current. */
  sync(): Promise<SyncResult> {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<SyncResult> {
    if (!this.d.mayRun()) return 'skipped';
    const manifest = z.object({ v: z.literal(1), releases: z.array(z.unknown()).max(400) }).parse(JSON.parse(await this.d.get('/api/v1/gamedata/manifest')));
    const releases = usable(manifest.releases), current = newestOf(releases);
    const have = new Set(this.state.have), rules = new Map<number, SetRules | null>(), failed = new Set<string>();
    for (const r of releases) {
      // Current data, and corrections of the files in the app, must work offline: they come before the list changes.
      const now = current.get(r.line) === r, needed = now || (this.d.bundled[r.line] ?? []).includes(r.patch);
      if (!needed || failed.has(r.line)) continue;
      if (!have.has(r.sha256) || (now && r.tftSet !== null)) {
        if (!this.d.mayRun()) return 'skipped';
        try {
          const pack = await this.pack(r, have);
          if (now && pack.kind === 'tft') rules.set(r.tftSet!, pack.rules);
        } catch (e) { failed.add(r.line); this.d.onProblem(r.line, e); }
      }
    }
    // A line that failed keeps what it had, except releases that were taken back.
    const kept = [...releases.filter((r) => !failed.has(r.line)), ...this.state.releases.filter((r) => failed.has(r.line) && releases.some((x) => x.sha256 === r.sha256))];
    for (const r of newestOf(kept).values()) if (failed.has(r.line) && r.tftSet !== null && this.state.rules.has(r.tftSet)) rules.set(r.tftSet, this.state.rules.get(r.tftSet)!);
    const next: State = { releases: kept, rules, have };
    // A release that was taken back is no longer used, and its file is emptied.
    const gone = [...have].filter((h) => !releases.some((r) => r.sha256 === h));
    for (const h of gone) have.delete(h);
    if (key(next) === this.last) return 'unchanged';
    await this.d.write(INDEX, { v: 1, releases: kept, rules: Object.fromEntries(rules), have: [...have] });
    this.apply(next);
    for (const h of gone) await this.d.write(h, null).catch(() => undefined);
    return 'updated';
  }

  /** The pack from the disk, or from the server. Its checksum and its schema are checked every time. */
  private async pack(r: ReleaseT, have: Set<string>): Promise<Pack> {
    if (have.has(r.sha256)) {
      const text = await this.d.read(r.sha256).catch(() => null);
      if (typeof text === 'string' && (await this.d.sha256(text)) === r.sha256) return check(text, r);
      have.delete(r.sha256);
    }
    const text = await this.d.get(`/api/v1/gamedata/packs/${r.sha256}`);
    if ((await this.d.sha256(text)) !== r.sha256) throw new Error(`Game data ${r.line} ${r.version} arrived damaged`);
    const pack = check(text, r);
    await this.d.write(r.sha256, text);
    have.add(r.sha256);
    return pack;
  }

  private apply(s: State): void {
    this.state = s;
    this.last = key(s);
    install(s.releases, async (r) => {
      const known = s.have.has(r.sha256), pack = await this.pack(r, s.have);
      // An older patch somebody opened is remembered, so the next time needs no network.
      if (!known && this.state === s) await this.d.write(INDEX, { v: 1, releases: s.releases, rules: Object.fromEntries(s.rules), have: [...s.have] }).catch(() => undefined);
      return pack;
    }, s.rules);
  }
}
const key = (s: State): string => JSON.stringify([s.releases, [...s.rules]]);
function check(text: string, r: ReleaseT): Pack {
  const p = Pack.parse(JSON.parse(text));
  if (lineOf(p) !== r.line || p.patch !== r.patch) throw new Error(`Game data ${r.line} ${r.version} holds something else`);
  return p;
}
