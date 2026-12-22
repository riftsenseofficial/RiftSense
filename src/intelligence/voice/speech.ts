export const MAX_PIECE = 280;
/** Text as it is spoken: no marks of the page. */
export const spoken = (s: string): string => s.replace(/\s*\[f?\d+(?:,\s*f?\d+)*\]/g, '').replace(/[*_`#>]+/g, '').replace(/\s*[–—]\s*/g, ', ').replace(/\s+/g, ' ').trim();
/** Whole sentences, joined up to a length that starts playing quickly. The first piece is kept short. */
export function pieces(s: string, max = MAX_PIECE): string[] {
  const out: string[] = [];
  let now = '';
  const put = () => { if (now) out.push(now); now = ''; };
  // A dot ends a sentence only before a space and a new start, so "2.5" and "16.24" stay whole.
  for (const raw of spoken(s).split(/(?<=[.!?])\s+(?=[\p{Lu}\d"„])/u)) {
    let x = raw;
    while (x.length > max) {
      put();
      const cut = Math.max(x.lastIndexOf(', ', max), x.lastIndexOf(' ', max));
      out.push(x.slice(0, cut > 40 ? cut + 1 : max).trim());
      x = x.slice(cut > 40 ? cut + 1 : max).trim();
    }
    if (now && (now.length + x.length + 1 > max || !out.length)) put();
    now = now ? `${now} ${x}` : x;
  }
  put();
  return out.filter((x) => /[\p{L}\p{N}]/u.test(x));
}
