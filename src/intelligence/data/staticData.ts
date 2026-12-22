import type { GameId } from '../core/index.ts';

export type StaticResult<T> =
  | { status: 'ok'; version: string; data: T }
  | { status: 'unavailable'; wanted: string; available: string[] };

/**
 * Game data (items, units, traits) by exact version. Asking for a version we do not have is answered
 * with "unavailable", never quietly with another patch.
 */
export class StaticDataRegistry {
  private readonly byKind = new Map<string, Map<string, unknown>>();

  register(game: GameId, kind: string, version: string, data: unknown): void {
    if (!version.trim()) throw new Error('static data needs a version');
    const key = `${game}:${kind}`;
    const versions = this.byKind.get(key) ?? new Map<string, unknown>();
    versions.set(version, data);
    this.byKind.set(key, versions);
  }

  get<T>(game: GameId, kind: string, version: string): StaticResult<T> {
    const versions = this.byKind.get(`${game}:${kind}`);
    if (versions?.has(version)) return { status: 'ok', version, data: versions.get(version) as T };
    return { status: 'unavailable', wanted: version, available: [...(versions?.keys() ?? [])] };
  }
}
