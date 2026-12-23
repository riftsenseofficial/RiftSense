/**
 * The official patch notes, only as a cross-check: which known names have a heading of their own. The text
 * is never turned into numbers or mechanics; a name without a change in the data goes to a person.
 */
import { download } from './files.mjs';

/** 16.24 is called 26.24 in the notes. */
export const notesUrl = (patch) => { const [a, b] = patch.split('.').map(Number); return `https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-${a + 10}-${b}-notes/`; };
const ENTITIES = { amp: '&', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", rsquo: '’' };
export const plainName = (s) => s.replace(/<[^>]+>/g, '').replace(/&([#\w]+);/g, (m, e) => ENTITIES[e] ?? m).replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
export function headings(html, names) {
  const titles = new Set([...html.matchAll(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi)].map((m) => plainName(m[1]).toLowerCase()));
  return [...new Set(names)].filter((n) => titles.has(plainName(n).toLowerCase())).sort();
}
export async function readNotes(url, names) {
  try { return { url, read: true, mentioned: headings((await download(url, { tries: 2, maxBytes: 8 << 20 })).toString('utf8'), names) }; } catch (e) { console.log(`Patch notes not read: ${e.message}`); return { url, read: false, mentioned: [] }; }
}
