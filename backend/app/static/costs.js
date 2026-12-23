// Costs of one month, the price table and the calculator. Everything from the server is put in as text, never as HTML.
const KEY = 'riftsense-admin-key'; // of this tab only, shared with the game data page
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
const num = (v, digits = 2) => Number(v).toLocaleString([], { maximumFractionDigits: digits });
const day = (iso) => (iso ? new Date(iso).toLocaleDateString([], { dateStyle: 'medium' }) : null);
const right = (text) => ({ text, n: true });
const cell = (tag, c) => (c !== null && typeof c === 'object' && 'n' in c ? el(tag, { class: 'n' }, c.text) : el(tag, tag === 'th' ? { scope: 'col' } : {}, c ?? ''));
const table = (label, head, rows, cls = '') => el('div', { class: `table ${cls}`, role: 'region', 'aria-label': label, tabindex: '0' }, el('table', {}, el('thead', {}, el('tr', {}, head.map((h) => cell('th', h)))), el('tbody', {}, rows.map((r) => el('tr', { class: r.sum ? 'sum' : '' }, (r.sum ?? r).map((c) => cell('td', c)))))));

class Refused extends Error {}
const ERRORS = { usd_rate_needed: 'Enter what one US dollar is worth in your currency.', no_price: 'There is no price for this use yet. Enter it in the price table first.' };
async function call(path, body) {
  const r = await fetch(`/api/v1/admin/${path}`, { method: body ? 'POST' : 'GET', headers: { 'X-Admin-Key': sessionStorage.getItem(KEY) ?? '', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), cache: 'no-store' });
  if (r.status === 401 || r.status === 403) throw new Refused();
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const d = data?.detail, code = typeof d === 'string' ? d : d?.detail;
    throw new Error(ERRORS[code] ?? (Array.isArray(d) ? d.map((x) => `${x.loc.slice(1).join(' ')}: ${x.msg}`).join('. ') : `The server answered ${r.status}.`));
  }
  return data;
}
async function act(button, f) {
  button.disabled = true;
  button.parentElement.querySelector('[role=alert]')?.remove();
  try { await f(); } catch (e) {
    if (e instanceof Refused) return login('The key was not accepted.');
    button.parentElement.append(el('p', { role: 'alert', class: 'bad' }, e.message));
  }
  button.disabled = false;
}

function login(problem) {
  sessionStorage.removeItem(KEY); out.hidden = true; top_.textContent = '';
  const input = el('input', { type: 'password', autocomplete: 'off', required: true, spellcheck: 'false' });
  const go = el('button', { class: 'main', type: 'submit' }, 'Open');
  main.replaceChildren(el('form', { class: 'login', onsubmit: (e) => { e.preventDefault(); sessionStorage.setItem(KEY, input.value.trim()); void act(go, () => open('costs')); } },
    el('h2', {}, 'Admin key'), p('The value of ADMIN_API_KEY on the server. It stays in this tab only.', 'muted'), el('label', {}, 'Key', input), problem && el('p', { role: 'alert', class: 'bad' }, problem), el('div', { class: 'row' }, go)));
  input.focus();
}
out.addEventListener('click', () => login());

const PAGES = { costs: ['Cost of a month', costs], prices: ['Price table', prices], calculator: ['Profitability', calculator] };
async function open(name) {
  const body = await PAGES[name][1]();
  out.hidden = false;
  const nav = el('nav', { class: 'nav', 'aria-label': 'Pages' }, Object.entries(PAGES).map(([k, [title]]) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(k === name), onclick: () => act(b, () => open(k)) }, title);
    return b;
  }));
  main.replaceChildren(nav, ...body);
}

// ------------------------------------------------------------------ costs

const PURPOSE = { in_tokens: 'heard by a language model' };
let month = new Date().toISOString().slice(0, 7);
async function costs() {
  const d = await call(`costs?month=${month}`);
  const pick = el('input', { type: 'month', value: month, max: new Date().toISOString().slice(0, 7), required: true });
  const go = el('button', { type: 'submit' }, 'Show');
  const price = (x) => (x.price ? [`$${x.price.usd} per ${num(x.price.per)}`, el('div', { class: 'hint' }, `${x.price.source}${x.price.updated_at ? `, entered ${day(x.price.updated_at)}` : ', no date'}`)] : [x.cost_usd === null && el('div', { class: 'warn' }, 'No price'), x.note && el('div', { class: 'hint' }, x.note)].filter(Boolean));
  return [
    el('form', { onsubmit: (e) => { e.preventDefault(); month = pick.value; void act(go, () => open('costs')); } }, el('div', { class: 'row' }, el('label', {}, 'Month (UTC)', pick), go)),
    el('section', {}, el('h2', {}, `${d.complete ? 'Total' : 'Known part'}: $${num(d.total_usd, 4)}`),
      !d.complete && p(`This is not the whole cost.${d.unpriced.length ? ` Without a price: ${d.unpriced.join(', ')}.` : ''}${d.calls_without_token_count ? ` ${num(d.calls_without_token_count)} model calls came without a token count.` : ''}`, 'warn'),
      p(`Accounts now: ${num(d.accounts_now.paid)} paid, ${num(d.accounts_now.free)} free. Fixed costs such as the server plan are not in this table; enter them in the calculator.`, 'muted'),
      table('Cost per line', ['What', 'Item', 'Used for', right('Amount'), 'Unit', right('USD'), 'Price'], d.lines.map((x) => [x.name, x.item ?? '', PURPOSE[x.purpose] ?? x.purpose.replaceAll('_', ' '), right(num(x.quantity)), x.unit, right(x.cost_usd === null ? '?' : num(x.cost_usd, 4)), price(x)]))),
  ];
}

// ------------------------------------------------------------------ prices

async function prices() {
  const d = await call('prices'), f = {};
  const field = (key, label, input, hint) => { f[key] = input; return el('label', {}, label, input, hint && el('span', { class: 'hint' }, hint)); };
  const go = el('button', { class: 'main', type: 'submit' }, 'Add price');
  const unit = Object.fromEntries(d.meters.map((m) => [m.id, m]));
  const form = el('form', { onsubmit: (e) => { e.preventDefault(); void act(go, async () => { await call('prices', { meter: f.meter.value, item: f.item.value.trim() || '*', usd: f.usd.value, per: Number(f.per.value), source: f.source.value, effective_from: f.from.value }); await open('prices'); }); } },
    el('div', { class: 'fields' },
      field('meter', 'What', el('select', {}, d.meters.map((m) => el('option', { value: m.id }, `${m.name} (${m.unit}${m.kind === 'level' ? ', per month' : ''})`)))),
      field('item', 'Item', el('input', { placeholder: 'gemini:model-name', maxlength: '120' }), 'As it is written on the cost page. Empty = every item.'),
      field('usd', 'Price in USD', el('input', { inputmode: 'decimal', required: true, pattern: '\\d+(\\.\\d{1,8})?' })),
      field('per', 'For how many units', el('input', { type: 'number', min: '1', step: '1', required: true }), 'For example 1000000 tokens, or 60000 milliseconds for a minute.'),
      field('source', 'Where you read it', el('input', { required: true, minlength: '8', maxlength: '300', placeholder: 'https://…' })),
      field('from', 'Valid from', el('input', { type: 'date', required: true, value: new Date().toISOString().slice(0, 10) }))),
    el('div', { class: 'row' }, go));
  return [
    el('section', {}, el('h2', {}, 'Prices'), p('Rows are only added, so an old month keeps the price it had. The newest row that is valid on a day counts.', 'muted'),
      d.prices.length ? table('Prices', ['What', 'Item', right('USD'), right('For'), 'Source', 'Valid from', 'Entered'], d.prices.map((x) => [unit[x.meter]?.name ?? x.meter, x.item, right(x.usd), right(`${num(x.per)} ${unit[x.meter]?.unit ?? ''}`), x.source, day(x.effective_from) ?? '', day(x.updated_at) ?? 'server setting'])) : p('No prices yet. Until there are, every use is shown without a cost.')),
    el('section', {}, el('h2', {}, 'Add a price'), form),
  ];
}

// ------------------------------------------------------------------ calculator

const INPUTS = [
  ['free_users', 'Free players', ''], ['paid_users', 'Paying players', 'Leave empty if you enter a conversion rate.'], ['conversion_rate', 'Conversion rate %', 'Paying out of all players.', 100],
  ['average_price', 'Average price per month', ''], ['sales_tax_rate', 'VAT %', 'Average over the countries of the buyers.', 100], ['fee_rate', 'Payment fee %', 'Of what the customer pays.', 100], ['fee_fixed', 'Payment fee, fixed part', 'In your currency.'],
  ['paid_player.ai', 'AI cost per paying player', ''], ['free_player.ai', 'AI cost per free player', ''], ['paid_player.gpu', 'GPU cost per paying player', ''], ['free_player.gpu', 'GPU cost per free player', ''],
  ['paid_player.storage', 'Storage per paying player', ''], ['free_player.storage', 'Storage per free player', ''], ['infrastructure', 'Infrastructure per month', 'Server, database and tools together.'], ['income_tax_rate', 'Income tax %', 'On a positive result.', 100],
];
const NEEDED = new Set(['free_users', 'average_price', 'sales_tax_rate', 'fee_rate', 'fee_fixed', 'infrastructure', 'income_tax_rate']);
const kept = {}; // what was typed, while the page is open
/** "12.5" divided by 100 without rounding errors of the computer. */
const part = (text, by) => (by ? String(Number((Number(text) / by).toFixed(8))) : text);

async function calculator() {
  const f = {}, result = el('section', { 'aria-live': 'polite' });
  const go = el('button', { class: 'main', type: 'submit' }, 'Calculate');
  const currency = el('input', { required: true, pattern: '[A-Z]{3}', maxlength: '3', value: kept.currency ?? 'EUR' });
  const vat = el('select', {}, el('option', { value: 'true' }, 'VAT is in the price'), el('option', { value: 'false' }, 'VAT is added on top'));
  vat.value = kept.vat ?? 'true';
  const form = el('form', { onsubmit: (e) => { e.preventDefault(); void act(go, async () => {
    const inputs = { currency: currency.value, price_includes_sales_tax: vat.value === 'true' };
    Object.assign(kept, { currency: currency.value, vat: vat.value });
    for (const [key, , , by] of INPUTS) {
      const v = f[key].value.trim().replace(',', '.'); kept[key] = v;
      if (!v) continue;
      const [a, b] = key.split('.');
      if (b) (inputs[a] ??= {})[b] = v; else inputs[a] = part(v, by);
    }
    show(result, await call('profitability', { inputs }));
  }); } },
    el('div', { class: 'fields' }, el('label', {}, 'Currency', currency), INPUTS.flatMap(([key, label, hint]) => {
      f[key] = el('input', { inputmode: 'decimal', pattern: '\\d+([.,]\\d+)?', required: NEEDED.has(key), value: kept[key] ?? '' });
      const l = el('label', {}, label, f[key], hint && el('span', { class: 'hint' }, hint));
      return key === 'average_price' ? [l, el('label', {}, 'VAT and the price', vat)] : [l];
    })),
    el('div', { class: 'row' }, go));
  return [el('section', {}, el('h2', {}, 'Profitability of one month'), p('Nothing is filled in for you and nothing is saved: prices, fees and taxes are your own numbers. All amounts are in one currency.', 'muted'), form), result];
}
function show(at, d) {
  const c = d.currency, percent = (v) => (v === null ? 'not defined' : `${num(Number(v) * 100)} %`);
  const row = (label, v, sign = '') => [label, right(`${sign}${num(v)} ${c}`)];
  at.replaceChildren(el('h2', {}, `Result: ${num(d.result)} ${c} a month`), table('Result', ['', right('Per month')], [
    ['Paying players', right(num(d.paid_users))], ['Conversion', right(percent(d.conversion_rate))], row('Customers pay', d.customers_pay), row('VAT', d.sales_tax, '− '), { sum: row('Revenue', d.revenue) },
    row('Payment fees', d.payment_fees, '− '), row('AI', d.ai, '− '), row('GPU', d.gpu, '− '), row('Storage', d.storage, '− '), row('Infrastructure', d.infrastructure, '− '), { sum: row('Result before income tax', d.result_before_tax) },
    row('Income tax', d.income_tax, '− '), { sum: row('Result', d.result) }, ['Margin', right(percent(d.margin))], row('Left from one paying player before fixed costs', d.contribution_per_paid_user),
    ['Paying players needed to cover the costs', right(d.break_even_paid_users === null ? 'no number is enough' : num(d.break_even_paid_users))],
  ], 'result'));
}

if (sessionStorage.getItem(KEY)) open('costs').catch((e) => (e instanceof Refused ? login('The key was not accepted.') : main.replaceChildren(p(e.message, 'bad')))); else login();
