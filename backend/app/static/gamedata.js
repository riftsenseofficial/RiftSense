// The dashboard of the game data updates. Everything from the server is put in as text, never as HTML.
const KEY = 'riftsense-admin-key'; // of this tab only: gone when it is closed
const main = document.getElementById('main'), top_ = document.getElementById('top'), out = document.getElementById('out');

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k in n && typeof v !== 'string') n[k] = v; else if (v !== null && v !== undefined) n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
const p = (text, cls = '') => el('p', { class: cls }, text);
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
const lineName = (l) => (l === 'lol' ? 'League of Legends' : `Teamfight Tactics, set ${l.slice(4)}`);
const build = (b) => String(b ?? '').split('+')[0];

const STATUS = { ready: ['Ready for review', 'warn'], failed: ['Test failed', 'bad'], rejected: ['Rejected', 'muted'], replaced: ['Replaced by a newer build', 'muted'], published: ['Published', 'ok'], superseded: ['Older revision', 'muted'], withdrawn: ['Rolled back', 'muted'] };
const status = (s) => { const [t, c] = STATUS[s] ?? [s, 'muted']; return el('span', { class: `tag ${c}` }, t); };
const MARK = { pass: ['Passed', 'ok'], warn: ['Look at it', 'warn'], fail: ['Failed', 'bad'], compatible: ['Up to date', 'ok'], partial: ['Partly outdated', 'warn'], outdated: ['Outdated', 'bad'], done: ['Done', 'ok'], failed: ['Failed', 'bad'], waiting: ['Waiting for you', 'warn'], skipped: ['Not reached', 'muted'] };
const mark = (s) => { const [t, c] = MARK[s] ?? [s, 'muted']; return el('span', { class: `tag ${c}` }, t); };
const table = (label, head, rows) => el('div', { class: 'table', role: 'region', 'aria-label': label, tabindex: '0' }, el('table', {}, el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c)))))));

class Refused extends Error {}
async function call(path, body) {
  const r = await fetch(`/api/v1/admin/gamedata/${path}`, { method: body ? 'POST' : 'GET', headers: { 'X-Admin-Key': sessionStorage.getItem(KEY) ?? '', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), cache: 'no-store' });
  if (r.status === 403) throw new Refused();
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(ERRORS[data?.detail?.code] ?? data?.detail?.detail ?? `The server answered ${r.status}.`);
  return data;
}
const ERRORS = {
  not_acknowledged: 'The open points changed since this page was loaded. Load it again and look at them once more.', changed: 'This is not the release you reviewed. Load the page again.', not_ready: 'This release cannot be published: a test failed or it was replaced.',
  no_content: 'The content of this release was cleaned up, so it cannot be published any more.', damaged: 'The stored content does not match its checksum. Nothing was published.', not_a_target: 'Only a release that was out before can be put back.', not_open: 'This release is closed already.',
};
function show(...kids) { main.replaceChildren(...kids.filter(Boolean)); scrollTo(0, 0); }
/** Runs an action, keeps the button off meanwhile and says what went wrong next to it. */
async function act(button, f) {
  button.disabled = true;
  button.parentElement.querySelector('[role=alert]')?.remove();
  try { await f(); } catch (e) {
    if (e instanceof Refused) return login('The key was not accepted.');
    button.parentElement.append(el('p', { role: 'alert', class: 'bad' }, e.message)); button.disabled = false;
  }
}

function login(problem) {
  sessionStorage.removeItem(KEY); out.hidden = true; top_.textContent = '';
  const input = el('input', { type: 'password', autocomplete: 'off', required: true, spellcheck: 'false' });
  const go = el('button', { class: 'main', type: 'submit' }, 'Open');
  show(el('form', { class: 'login', onsubmit: (e) => { e.preventDefault(); sessionStorage.setItem(KEY, input.value.trim()); void act(go, overview); } },
    el('section', { class: 'login' }, el('h2', {}, 'Admin key'), p('The value of ADMIN_API_KEY on the server. It stays in this tab only.', 'muted'), el('label', {}, 'Key', input), problem && el('p', { role: 'alert', class: 'bad' }, problem), el('div', { class: 'row' }, go))));
  input.focus();
}
out.addEventListener('click', () => login());

// ------------------------------------------------------------------ overview

const EVENT = { handed_in: 'Handed in', published: 'Published', rolled_back: 'Rolled back', rejected: 'Rejected', mechanic_approve: 'Mechanic approved', mechanic_disable: 'Mechanic switched off', mechanic_clear: 'Mechanic decision removed' };
function eventText(e) {
  const d = e.detail;
  if (e.action === 'rolled_back') return `to ${d.to === 'app' ? 'the data in the app' : d.to}${d.taken_back?.length ? `, took back ${d.taken_back.join(', ')}` : ''}`;
  return [d.version && `${d.version}, revision ${d.revision}`, d.mechanic, d.status === 'failed' && 'a test failed', d.acknowledged ? `${d.acknowledged} open points accepted` : null, d.note].filter(Boolean).join(', ');
}
const currentText = (l) => (l.current ? `${l.current.patch}, revision ${l.current.revision}` : l.bundled ? `${l.bundled}, data in the app` : 'nothing');

async function overview() {
  const o = await call('overview'), c = o.last_check;
  out.hidden = false;
  top_.textContent = `Newest game version: ${o.newest ?? 'not reachable'}`;
  const lines = o.lines.map((l) => {
    const w = l.waiting.map((r) => el('div', { class: 'row' }, el('button', { class: 'link', type: 'button', onclick: (e) => act(e.currentTarget, () => release(r.id)) }, `${r.patch}, revision ${r.revision}`), status(r.status)));
    const checked = c?.lines?.[l.line];
    return [el('strong', {}, lineName(l.line)), el('div', {}, currentText(l), l.current && p(`${build(l.current.build)}, since ${when(l.current.published_at)}`, 'muted num')), w.length ? w : l.newer ? el('span', { class: 'warn' }, `${l.newer} is out, not built yet`) : el('span', { class: 'muted' }, 'None'), checked ?? 'Not checked yet',
      el('div', { class: 'row' }, l.current && el('button', { type: 'button', onclick: (e) => act(e.currentTarget, () => release(l.current.id)) }, 'What is in it'), (l.current || l.targets.length > 0) && el('button', { type: 'button', onclick: () => rollback(l) }, 'Roll back'))];
  });
  show(
    !o.worker_ready && el('p', { class: 'notice bad' }, 'GAMEDATA_WORKER_KEY is not set on the server, so the update job cannot hand in anything.'),
    el('section', {}, el('div', { class: 'row' }, el('h2', {}, 'Versions'), el('span', { class: 'muted' }, c ? `Last check ${when(c.at)}: ${c.note}` : 'The update job has not reported yet.'), c?.run_url && el('a', { href: c.run_url, rel: 'noreferrer', target: '_blank' }, 'Run on GitHub')),
      lines.length ? table('Versions', ['Game', 'Current version', 'Available updates', 'Update status', ''], lines) : p('Nothing has been handed in yet. Start the workflow "Game data" on GitHub or wait for its next run.', 'notice')),
    el('section', {}, el('h2', {}, 'Statistics from matches'), p('These learn from sampled matches, so they need some time after every patch.', 'muted'), table('Statistics', ['Model', 'State', 'Why'], o.statistics.map((m) => [m.name, mark(m.status), m.detail]))),
    el('section', {}, el('h2', {}, 'History'), o.events.length ? table('History', ['When', 'What', 'Game', 'Details'], o.events.map((e) => [el('span', { class: 'num' }, when(e.at)), EVENT[e.action] ?? e.action, e.line ? lineName(e.line) : '', eventText(e)])) : p('Nothing yet.', 'muted')),
  );
}
const back = () => el('div', {}, el('button', { class: 'quiet back', type: 'button', onclick: (e) => act(e.currentTarget, overview) }, 'Back to all versions'));

function rollback(l) {
  const note = el('input', { maxlength: '500', placeholder: 'Reason, for the history' });
  const options = [...l.targets.map((r) => ({ to: r.id, name: `${r.patch}, revision ${r.revision}`, r })), { to: null, name: `Data in the app${l.bundled ? ` (${l.bundled})` : ''}`, r: null }];
  let pick = null;
  const go = el('button', { class: 'danger', type: 'button', disabled: true, onclick: (e) => act(e.currentTarget, async () => { await call(`lines/${l.line}/rollback`, { to: options[pick].to, note: note.value.trim() || null }); await overview(); }) }, 'Roll back now');
  show(back(), el('section', {}, el('h2', {}, `Roll back: ${lineName(l.line)}`), p(`Out now: ${currentText(l)}. Everything newer than your choice is taken back. The app follows at its next check, nothing is deleted, and you can publish the newer release again later.`),
    el('ul', { class: 'plain' }, options.map((o, i) => el('li', {}, el('label', { class: 'check' }, el('input', { type: 'radio', name: 'to', onchange: () => { pick = i; go.disabled = false; } }), el('span', {}, o.name, ' ', o.r && status(o.r.status), o.r && p(`${build(o.r.build)}, was out from ${when(o.r.published_at)}`, 'muted num')))))),
    el('label', {}, 'Reason ', note), el('div', { class: 'row' }, go)));
}

// ------------------------------------------------------------------ one release

const NATURE = { numbers: 'Numbers', mechanic: 'Mechanic changed', text: 'Text', added: 'New', removed: 'Removed' };
const GROUPS = [
  ['Champions', ['champion', 'ability', 'passive']], ['Items', ['item', 'component', 'recipe']], ['Runes and spells', ['rune', 'rune tree', 'summoner spell']], ['Jungle and rules', ['jungle', 'objective', 'game rule']],
  ['Units', ['unit']], ['Traits', ['trait']], ['Augments', ['augment']], ['Shop and economy', ['shop odds', 'economy', 'set']], ['Icons', ['icon']],
];
const PAGE = 60;
function changes(list) {
  const box = el('div', { class: 'changes' });
  const more = (from) => {
    box.append(...list.slice(from, from + PAGE).map((e) => {
      const head = [el('strong', {}, e.name), ' ', el('span', { class: e.nature === 'mechanic' || e.nature === 'removed' ? 'warn' : 'muted' }, NATURE[e.nature] + (e.formula ? ', formula' : ''))];
      return e.changes.length ? el('details', {}, el('summary', {}, ...head), el('ul', {}, e.changes.map((c) => el('li', {}, el('span', { class: 'path' }, `${c.path}: `), el('del', {}, String(c.before)), ' → ', el('ins', {}, String(c.after)))), e.more > 0 && el('li', { class: 'muted' }, `${e.more} more in the report file`))) : el('details', { class: 'flat' }, el('summary', {}, ...head), p('No values to compare.', 'muted'));
    }));
    if (from + PAGE < list.length) { const b = el('button', { class: 'quiet', type: 'button', onclick: () => { b.remove(); more(from + PAGE); } }, `Show more (${list.length - from - PAGE})`); box.append(b); }
  };
  more(0);
  return box;
}

async function release(id) { draw(await call(`releases/${id}`)); }
function draw(r) {
  const rep = r.report, code = rep.codeTests, failed = rep.checks.filter((c) => c.status === 'fail'), groups = GROUPS.map(([name, kinds]) => [name, rep.entries.filter((e) => kinds.includes(e.kind))]).filter(([, l]) => l.length);
  const views = {
    'To look at': () => looks(r),
    ...Object.fromEntries(groups.map(([name, l]) => [`${name} (${l.length})`, () => changes(l)])),
    Tests: () => el('section', {}, code ? el('p', { class: code.failed ? 'bad' : '' }, `Code tests: ${code.passed} passed, ${code.failed} failed.`) : p('The code tests were not run.', 'bad'), code?.names.length > 0 && el('ul', {}, code.names.map((n) => el('li', { class: 'bad' }, n))), table('Data checks', ['Check', 'Result', 'Details'], [...rep.checks].sort((a, b) => 'fwp'.indexOf(a.status[0]) - 'fwp'.indexOf(b.status[0])).map((c) => [c.name, mark(c.status), c.detail]))),
    Models: () => table('Models', ['Model', 'State', 'Why'], rep.models.map((m) => [m.name, mark(m.status), m.detail])),
    Steps: () => table('Steps', ['', 'Step', 'State', 'Details'], rep.steps.map((s, i) => [String(i + 1), s.name, r.status === 'published' && (s.id === 'review' || s.id === 'publish') ? mark('done') : mark(s.status), s.detail])),
  };
  const body = el('div', {}), nav = el('div', { class: 'nav', role: 'group', 'aria-label': 'Part of the report' });
  const pick = (name) => { for (const b of nav.children) b.setAttribute('aria-pressed', String(b.dataset.name === name)); body.replaceChildren(views[name]()); };
  nav.append(...Object.keys(views).map((name) => { const b = el('button', { type: 'button', onclick: () => pick(name) }, name); b.dataset.name = name; return b; }));
  const base = rep.baseline;
  show(back(),
    el('section', {}, el('div', { class: 'row' }, el('h2', {}, `${lineName(r.line)} ${r.patch}, revision ${r.revision}`), status(r.status)),
      p(`Build ${build(r.build)}. Compared with ${base ? `${base.version}${base.sha256 ? `, revision ${base.revision}` : ' (data in the app)'}` : 'nothing'}. ${rep.entries.length} changes, ${Math.round(r.size / 1024)} KB, handed in ${when(r.created_at)}.`, 'num'),
      rep.first.length > 0 && p(`Recorded for the first time: ${rep.first.join(', ')}.`, 'muted'), rep.notes.url && el('p', {}, el('a', { href: rep.notes.url, rel: 'noreferrer', target: '_blank' }, 'Official patch notes'))),
    (failed.length > 0 || !code || code.failed > 0) && el('p', { class: 'notice bad' }, `Not ready: ${[...failed.map((c) => `${c.name}: ${c.detail}`), ...(code?.failed ? [`${code.failed} code tests failed`] : [])].join('; ')}`),
    nav, body, decide(r));
  pick('To look at');
}

function looks(r) {
  const known = r.report.pending.filter((x) => x.known), mechanics = r.report.mechanics;
  const set = (id, action) => (e) => act(e.currentTarget, async () => draw(await call(`releases/${r.id}/mechanics`, { id, action })));
  const open = r.status === 'ready' || r.status === 'published', free = el('input', { placeholder: 'champion:Nocturne:Q or item:3153', 'aria-label': 'Mechanic id' });
  return el('section', {},
    r.open.length ? el('ul', {}, r.open.map((x) => el('li', {}, x.reason))) : p('Nothing is open.', 'ok'),
    mechanics.length > 0 && el('h3', {}, 'Changed mechanics of the simulators'), mechanics.length > 0 && p('They are switched off. Approve one only after reading the new description and checking that the rule in the app still does the same thing. If it does something new, leave it off until the app is updated.', 'muted'),
    mechanics.length > 0 && table('Changed mechanics', ['Mechanic', 'New description', ''], mechanics.map((m) => [el('div', {}, el('strong', {}, m.name), p(m.id, 'muted')), m.text || 'See the changes of this champion.', open && m.fingerprint ? (r.approved[m.id] === m.fingerprint ? el('div', { class: 'row' }, el('span', { class: 'ok' }, 'Approved'), el('button', { type: 'button', onclick: set(m.id, 'clear') }, 'Undo')) : el('button', { type: 'button', onclick: set(m.id, 'approve') }, 'Approve')) : ''])),
    open && el('h3', {}, 'Switch off a mechanic'), open && p('For a rule that turns out to be wrong. The app stops using it at its next check, without a new version of the app.', 'muted'),
    r.disabled.length > 0 && el('ul', {}, r.disabled.map((id) => el('li', {}, `${id} `, open && el('button', { class: 'quiet', type: 'button', onclick: set(id, 'clear') }, 'Switch on again')))),
    open && el('div', { class: 'row' }, free, el('button', { type: 'button', onclick: (e) => free.value.trim() && set(free.value.trim(), 'disable')(e) }, 'Switch off')),
    known.length > 0 && el('h3', {}, 'Never in the public files'), known.length > 0 && el('ul', { class: 'muted' }, known.map((x) => el('li', {}, x.reason))));
}

function decide(r) {
  const note = el('input', { maxlength: '500', placeholder: 'Note for the history (optional)', 'aria-label': 'Note' });
  if (r.status === 'published') return el('p', { class: 'notice' }, `Out since ${when(r.published_at)}. To take it back, use "Roll back" on the first page.`);
  if (r.status === 'rejected' || r.status === 'replaced') return el('p', { class: 'notice' }, 'This release is closed.');
  const n = r.open.length, box = el('input', { type: 'checkbox', onchange: () => { go.disabled = !box.checked; } });
  const go = el('button', { class: 'main', type: 'button', disabled: n > 0, onclick: (e) => act(e.currentTarget, async () => { await call(`releases/${r.id}/publish`, { sha256: r.sha256, acknowledged: n, note: note.value.trim() || null }); await overview(); }) }, r.status === 'ready' ? 'Publish' : 'Publish again');
  const no = r.status === 'ready' || r.status === 'failed' ? el('button', { class: 'danger', type: 'button', onclick: (e) => act(e.currentTarget, async () => { await call(`releases/${r.id}/reject`, { note: note.value.trim() || null }); await overview(); }) }, 'Reject') : null;
  return el('div', { class: 'confirm' }, el('h3', {}, r.status === 'failed' ? 'This release cannot be published' : 'Decision'),
    r.status !== 'failed' && n > 0 && el('label', { class: 'check' }, box, el('span', {}, n === 1 ? 'I looked at the open point above.' : `I looked at the ${n} open points above.`)), note, el('div', { class: 'row' }, r.status !== 'failed' && go, no));
}

if (sessionStorage.getItem(KEY)) overview().catch((e) => (e instanceof Refused ? login('The key was not accepted.') : login(e.message))); else login();
