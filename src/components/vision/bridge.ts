import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { appStorage } from '../../intelligence/app/storage';
import { text, type Text } from '../../intelligence/lol';
import { Calibration, Region, VideoInfo, VisionReport, VisionStore } from '../../intelligence/vision';
import * as z from 'zod';

/** Calls to the local vision module (src-tauri/src/vision.rs). The window only knows ids of recordings, never paths it could make up. */
export const vision = new VisionStore(appStorage);
export type GameKind = 'lol' | 'tft';
export interface Status { installed: boolean; removable: boolean; outdated: boolean; busy: boolean; gameRunning: boolean }
export interface Picked { id: string; fileName: string; sizeBytes: number }

const run = <T,>(schema: z.ZodType<T>, command: string, id: string | null, options: object = {}): Promise<T> => invoke<unknown>('vision_run', { command, id, options }).then((x) => schema.parse(x));
const Preview = z.object({ calibration: Calibration, t: z.number(), video: VideoInfo, preview: z.string().nullable(), regions: z.record(z.string(), Region.extend({ group: z.string(), anchor: z.boolean() })) });
export type Preview = z.infer<typeof Preview>;
const Info = z.object({ version: z.string(), icons: z.array(z.string()), hardware: z.looseObject({ device: z.string(), threads: z.number(), ffmpeg: z.boolean() }) });
export type Info = z.infer<typeof Info>;
const Manifest = z.object({
  sources: z.record(z.string(), z.object({ id: z.string(), file_name: z.string(), game: z.string(), rights: z.string() })),
  frames: z.record(z.string(), z.object({ id: z.string(), source: z.string(), t: z.number() })),
  labels: z.record(z.string(), z.object({ id: z.string(), frame: z.string(), field: z.string(), value: z.string(), box: Region.nullable() })),
  versions: z.record(z.string(), z.object({ name: z.string(), counts: z.record(z.string(), z.number()) })),
});
export type Manifest = z.infer<typeof Manifest>;
const Diagnosis = z.object({
  t: z.number(), video: VideoInfo, saved_regions: z.boolean(), calibration: z.object({ status: z.string(), confidence: z.number() }), original: z.string(), annotated: z.string(),
  fields: z.array(z.object({ field: z.string(), raw: z.string().nullable(), value: z.string().nullable(), confidence: z.number(), status: z.string(), method: z.string(), region: Region.nullable(), checkable: z.boolean() })),
  objects: z.array(z.object({ kind: z.string(), name: z.string().nullable(), note: z.string().nullable(), confidence: z.number(), region: Region.nullable() })),
  usage: z.object({ steps_ms: z.record(z.string(), z.number()), total_ms: z.number(), cpu_percent: z.number().nullable(), memory_peak_bytes: z.number().nullable(), gpu: z.object({ name: z.string(), percent: z.number(), memory_mb: z.number(), total_mb: z.number() }).nullable() }),
});
export type Diagnosis = z.infer<typeof Diagnosis>;
const Count = z.object({ right: z.number(), wrong: z.number(), missed: z.number(), invented: z.number(), confirmed: z.number(), share_right: z.number().nullable() });
const Tally = Count.extend({ recordings: z.number(), pictures: z.number(), fields: z.record(z.string(), Count) });
export type Tally = z.infer<typeof Tally>;
const Evaluation = z.looseObject({ version: z.string(), real: Tally, drawn: Tally });
export type Evaluation = z.infer<typeof Evaluation>;
const Score = z.object({ pictures: z.number(), answered: z.number(), precision: z.number().nullable() });

const dataset = <T,>(schema: z.ZodType<T>, action: string, args: object = {}) => run(schema, 'dataset', null, { action, args });
const value = <T,>(schema: z.ZodType<T>) => z.object({ value: schema }).transform((x) => x.value);

export const api = {
  status: () => invoke<Status>('vision_status'),
  install: () => invoke<void>('vision_install'),
  uninstall: () => invoke<void>('vision_uninstall'),
  pick: () => invoke<Picked | null>('vision_pick'),
  open: (id: string) => invoke<{ path: string | null; exists: boolean }>('vision_open', { id }),
  report: async (id: string, gameIndex: number) => { const r = await invoke<unknown>('vision_report', { id, gameIndex }); return r === null ? null : VisionReport.parse(r); },
  forget: (id: string) => invoke<void>('vision_forget', { id }),
  cancel: () => invoke<void>('vision_cancel'),
  showClips: () => invoke<void>('vision_show_clips'),
  info: () => run(Info, 'info', null),
  probe: (id: string) => run(VideoInfo, 'probe', id),
  calibrate: (id: string, o: { game: GameKind; t?: number; hud_scale?: number; manual?: object }) => run(Preview, 'calibrate', id, o),
  analyze: (id: string, o: { game: GameKind; start?: number; end?: number; interval?: number }) => run(z.object({ reports: z.array(z.object({ game_index: z.number(), range: z.tuple([z.number(), z.number()]) })) }), 'analyze', id, o),
  frame: (id: string, t: number, slot: number) => run(z.object({ image: z.string() }), 'frame', id, { t, slot, width: 1600 }),
  diagnose: (id: string, o: { game: GameKind; t: number }) => run(Diagnosis, 'diagnose', id, o),
  evaluate: () => run(Evaluation, 'evaluate', null),
  clip: (id: string, start: number, end: number) => run(z.looseObject({}), 'clip', id, { start, end }),
  playable: (id: string) => run(z.unknown(), 'playable', id),
  assets: (version: string) => run(z.object({ pictures: z.number(), wanted: z.number() }), 'assets', null, { version }),
  data: {
    show: () => dataset(z.object({ manifest: Manifest, splits: z.record(z.string(), z.string()) }), 'show'),
    source: (id: string, game: GameKind, rights: 'own_recording' | 'unknown', synthetic = false) => dataset(value(z.string()), 'add_source', { recording: id, game, rights, synthetic }),
    frame: (id: string, source: string, t: number) => dataset(value(z.array(z.string())), 'add_frames', { recording: id, source, times: [t] }),
    label: (frame: string, field: string, v: string, box: Region) => dataset(value(z.string()), 'add_label', { frame, field, value: v, box }),
    /** What a person says the picture shows, next to what the module had read. One answer per field and picture. */
    confirm: (frame: string, field: string, v: string, box: Region | null, detected: string) => dataset(value(z.string()), 'add_label', { frame, field, value: v, box, detected, single: true }),
    remove: (kind: 'label' | 'frame', ident: string) => dataset(z.unknown(), 'remove', { kind, ident }),
    publish: (name: string) => dataset(value(z.object({ counts: z.record(z.string(), z.number()) })), 'publish', { name }),
    train: (version: string) => dataset(z.object({ val: Score, test: Score, used_in_analysis: z.boolean() }), 'train_units', { version }),
  },
};
export interface Progress { id: string | null; command: string; stage: string; value: number }
export const onProgress = (f: (p: Progress) => void): (() => void) => { const off = listen<Progress>('vision-progress', (e) => f(e.payload)); return () => void off.then((x) => x()); };
/** `fresh` makes the window load a file again that was written under the same name. */
export const fileUrl = (path: string, fresh?: number): string => convertFileSrc(path) + (fresh === undefined ? '' : `?v=${fresh}`);

const ERRORS: Record<string, Text> = {
  GAME_RUNNING: text('Stopped, because a match is running. It goes on from the same place after the match.', 'Zaustavljeno jer je meč u toku. Poslije meča nastavlja od istog mjesta.'),
  BUSY: text('The video module is already working on something. Wait until it is done or stop it.', 'Video modul već nešto radi. Sačekaj da završi ili ga zaustavi.'),
  NOT_INSTALLED: text('The video module is not installed.', 'Video modul nije instaliran.'),
  NOT_PUBLISHED: text('The video module is not published yet. Try again later.', 'Video modul još nije objavljen. Pokušaj ponovo kasnije.'),
  NOT_VERIFIED: text('The downloaded file is not the one RiftSense published, so it was not installed. Try again.', 'Preuzeti fajl nije onaj koji je RiftSense objavio, pa nije instaliran. Pokušaj ponovo.'),
  DOWNLOAD_FAILED: text('The download was interrupted. Check the connection and start again; it goes on from the same place.', 'Preuzimanje je prekinuto. Provjeri internet i pokreni ponovo; nastavlja se od istog mjesta.'),
  DISK_FULL: text('There is not enough space on the disk. The module needs about 1 GB while it is being installed.', 'Nema dovoljno mjesta na disku. Modulu treba oko 1 GB dok se instalira.'),
  cancelled: text('Stopped. Start again to go on from the same place.', 'Zaustavljeno. Pokreni ponovo da nastaviš od istog mjesta.'),
  not_found: text('The recording is not where it was. Add it again.', 'Snimak više nije na istom mjestu. Dodaj ga ponovo.'),
  still_recording: text('This file is still being written. Stop the recording first.', 'Ovaj fajl se još snima. Prvo zaustavi snimanje.'),
  unsupported: text('This format is not supported. MP4, MKV, MOV and AVI are.', 'Ovaj format nije podržan. Podržani su MP4, MKV, MOV i AVI.'),
  unreadable: text('The video could not be read. The file may be damaged.', 'Video se ne može pročitati. Fajl je možda oštećen.'),
  empty: text('The file is empty.', 'Fajl je prazan.'),
  no_interface: text('The game interface was not found. Check that this is the right game, or set the regions by hand below.', 'Interfejs igre nije nađen. Provjeri da li je ovo prava igra ili postavi regije ručno ispod.'),
  needs_ffmpeg: text('This format needs FFmpeg, which is not on this computer.', 'Za ovaj format treba FFmpeg, a nema ga na ovom računaru.'),
  not_playable: text('A playable copy of this video could not be made. You can still step through the pictures.', 'Kopija za puštanje nije uspjela. I dalje možeš gledati sliku po sliku.'),
  full: text('The list of recordings is full. Remove one first.', 'Lista snimaka je puna. Prvo ukloni neki.'),
};
export function errorText(e: unknown): Text {
  const s = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const known = ERRORS[s] ?? ERRORS[s.split(':')[0]!];
  if (!known) console.warn('[vision]', e);
  return known ?? text('Something went wrong. Details are in module.log in the app data folder.', 'Nešto nije uspjelo. Detalji su u fajlu module.log u folderu podataka aplikacije.');
}
export const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const plainId = (id: string): string => id.replace(/^(TFT\d*|DA)_?(Item_)?(Artifact_)?/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
