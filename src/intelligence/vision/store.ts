import * as z from 'zod';
import { Doc, check, sift, type DocStorage } from '../data/store.ts';
import { Recording } from '../data/records.ts';
import { Window } from './clips.ts';

/** The user's recordings and what they wrote about them. The video and the full analysis stay in files next to the app. */
const id = z.string().min(1).max(200);
const share = z.number().min(0).max(1);
export const Shape = z.strictObject({ kind: z.enum(['arrow', 'circle', 'pen']), points: z.array(z.tuple([share, share])).min(2).max(300) });
export type Shape = z.infer<typeof Shape>;
export const Placed = z.strictObject({ key: z.number().int().min(1).max(40), row: z.number().int().min(1).max(4), col: z.number().int().min(1).max(7), stars: z.number().int().min(1).max(4).nullable(), items: z.array(z.string().max(80).nullable()).max(4) });
export type Placed = z.infer<typeof Placed>;
export const Note = z.strictObject({
  id, gameIndex: z.number().int().min(0).max(50), t: z.number().min(0), text: z.string().trim().max(1000), shapes: z.array(Shape).max(40),
  /** Another way to place the units: what was on the board and where the user would put it. */
  board: z.strictObject({ t: z.number().min(0), before: z.array(Placed).max(40), after: z.array(Placed).max(40) }).nullable(),
  createdAt: z.number().int().positive(),
}).refine((n) => n.text.length > 0 || n.shapes.length > 0 || n.board !== null, 'an empty note');
export type Note = z.infer<typeof Note>;
export const Link = z.strictObject({ matchId: id, playerId: id, by: z.enum(['data', 'user']) });
export type Link = z.infer<typeof Link>;
export const StoredRecording = z.strictObject({
  recording: Recording,
  games: z.array(z.strictObject({ index: z.number().int().min(0).max(50), from: z.number().min(0), to: z.number().min(0), link: Link.nullable() })).max(50),
  notes: z.array(Note).max(300),
});
export type StoredRecording = z.infer<typeof StoredRecording>;
const Windows = z.record(z.string().max(40), Window);
interface File { recordings: StoredRecording[]; windows: Record<string, Window>; broken: { reason: string; record: unknown }[] }

export const VISION_LIMITS = { recordings: 100 };

export class VisionStore {
  private readonly doc: Doc<File>;
  constructor(storage: DocStorage) {
    this.doc = new Doc(storage, 'vision', (raw) => {
      // Notes are the user's own words: a record this version cannot read is kept aside, not dropped.
      const broken = Array.isArray(raw?.broken) ? (raw.broken as File['broken']) : [], w = Windows.safeParse(raw?.windows ?? {});
      return { recordings: sift(StoredRecording, raw?.recordings, broken), windows: w.success ? w.data : {}, broken };
    });
  }
  async read(): Promise<{ recordings: StoredRecording[]; windows: Record<string, Window> }> { const d = await this.doc.read(); return { recordings: d.recordings, windows: d.windows }; }
  /** Adding the same file again keeps its notes. A full list refuses the new one. */
  async add(r: Recording): Promise<void> {
    const recording = check(Recording, r);
    return this.doc.update((d) => {
      const old = d.recordings.find((x) => x.recording.id === recording.id);
      if (!old && d.recordings.length >= VISION_LIMITS.recordings) throw new Error('full');
      d.recordings = [{ recording, games: old?.games ?? [], notes: old?.notes ?? [] }, ...d.recordings.filter((x) => x !== old)];
    });
  }
  remove(recordingId: string): Promise<void> { return this.doc.update((d) => void (d.recordings = d.recordings.filter((x) => x.recording.id !== recordingId))); }
  private change(recordingId: string, f: (x: StoredRecording) => StoredRecording): Promise<void> {
    return this.doc.update((d) => {
      if (!d.recordings.some((x) => x.recording.id === recordingId)) throw new Error('unknown recording');
      d.recordings = d.recordings.map((x) => (x.recording.id === recordingId ? check(StoredRecording, f(x)) : x));
    });
  }
  setGames(recordingId: string, durationSec: number | null, games: StoredRecording['games']) { return this.change(recordingId, (x) => ({ ...x, recording: { ...x.recording, durationSec: durationSec ?? x.recording.durationSec }, games })); }
  link(recordingId: string, index: number, link: Link | null) { return this.change(recordingId, (x) => ({ ...x, games: x.games.map((g) => (g.index === index ? { ...g, link } : g)) })); }
  saveNote(recordingId: string, n: Note) { return this.change(recordingId, (x) => ({ ...x, notes: [...x.notes.filter((y) => y.id !== n.id), n].sort((a, b) => a.t - b.t) })); }
  removeNote(recordingId: string, noteId: string) { return this.change(recordingId, (x) => ({ ...x, notes: x.notes.filter((y) => y.id !== noteId) })); }
  setWindow(kind: string, w: Window | null): Promise<void> {
    return this.doc.update((d) => { const { [kind]: _, ...rest } = d.windows; d.windows = w ? { ...rest, [kind]: check(Window, w) } : rest; });
  }
}
