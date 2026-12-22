/** Small deterministic id helpers. Not cryptographic: ids only have to be stable and readable. */

/** cyrb53: 53-bit string hash, base36. */
export function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Same input parts, same id: running an analysis twice replaces its result instead of adding one. */
export const stableId = (prefix: string, ...parts: (string | number | null)[]): string => `${prefix}_${hash(JSON.stringify(parts))}`;

export const randomId = (prefix: string): string => `${prefix}_${globalThis.crypto.randomUUID()}`;
