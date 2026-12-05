// FatSecret в приложении: OAuth 1.0 (подпись HMAC-SHA1, три шага) и выгрузка питания и веса (прежде — scripts/fatsecret_api.py; эталоны — test/fixtures).
// Ключ приложения (consumer) — внутри приложения; ключ доступа пользователя — data/secrets/fatsecret.json.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const {pyRound} = require('./pyround');

const API = 'https://platform.fatsecret.com/rest/server.api';
const AUTH = 'https://authentication.fatsecret.com/oauth';
const CALLBACK = 'https://health.local/fatsecret';
const TIMEOUT = 30000;              // мс на запрос вместе с ответом: зависшая сеть — ошибка «нет связи», а не вечное «обновляю…»
const TEXTS = {network: 'Нет связи с FatSecret — попробуйте позже',
               token: 'Доступ к FatSecret пропал — подключите заново',
               code: 'Код не подошёл или ссылка устарела — проверьте код или сделайте новую ссылку',
               codeWindow: 'Код не подошёл — проверьте его или нажмите «Подключить» ещё раз'};

class FatSecretError extends Error {
  constructor(kind, detail) { super(TEXTS[kind] || `FatSecret ответил ошибкой: ${detail}`); this.kind = kind; }
}

/** Кодирование RFC 3986, как urllib.parse.quote(safe="-._~"). */
const enc = s => encodeURIComponent(String(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** URL с подписью OAuth 1.0 — байт в байт как прежний Python (test/fixtures/fatsecret_signed.json). */
function signedUrl(http, url, params, consumerSecret, tokenSecret = '', nonce, timestamp) {
  const p = Object.assign({}, params, {oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(timestamp),
                                       oauth_nonce: nonce, oauth_version: '1.0'});
  const pairs = Object.entries(p).map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const norm = pairs.map(([k, v]) => `${k}=${v}`).join('&');
  const base = [http, enc(url), enc(norm)].join('&');
  const key = `${enc(consumerSecret)}&${enc(tokenSecret)}`;
  p.oauth_signature = crypto.createHmac('sha1', key).update(base).digest('base64');
  return url + '?' + Object.entries(p).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
}

async function call(http, url, params, cs, ts, deps = {}) {
  const fetch = deps.fetch || globalThis.fetch;
  const u = signedUrl(http, url, params, cs, ts, crypto.randomBytes(12).toString('hex'), Math.floor(Date.now() / 1000));
  const signal = AbortSignal.timeout(deps.timeout || TIMEOUT);
  let r, text;
  try {
    if (http === 'POST') {          // FatSecret проверяет подпись POST только по параметрам в теле
      const [base, q] = u.split(/\?(.*)/s);
      r = await fetch(base, {method: 'POST', body: q, headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal});
    } else r = await fetch(u, {method: http, signal});
    text = await r.text();
  } catch (e) { throw new FatSecretError('network'); }
  if (!r.ok) throw new FatSecretError('api', `HTTP ${r.status}: ${text.slice(0, 200)}`);
  return text;
}

const qs = text => Object.fromEntries(new URLSearchParams(text));

async function requestToken(app, callback = CALLBACK, deps) {
  const t = qs(await call('POST', AUTH + '/request_token', {oauth_consumer_key: app.consumer_key, oauth_callback: callback}, app.consumer_secret, '', deps));
  if (!t.oauth_token) throw new FatSecretError('api', 'нет oauth_token');
  return {token: t.oauth_token, secret: t.oauth_token_secret};
}

const authorizeUrl = token => `${AUTH}/authorize?oauth_token=${enc(token)}`;

async function accessToken(app, token, secret, verifier, deps) {
  const a = qs(await call('GET', AUTH + '/access_token',
    {oauth_consumer_key: app.consumer_key, oauth_token: token, oauth_verifier: String(verifier).trim()}, app.consumer_secret, secret, deps));
  if (!a.oauth_token) throw new FatSecretError('api', 'нет access_token');
  return {access_token: a.oauth_token, access_secret: a.oauth_token_secret};
}

/** Код, введённый руками, → ключи. sources — куда он может относиться, по порядку: [{via: 'window'|'link', t: {token, secret}}]
 *  (вход «по коду» в окне SEL, потом ссылка профиля). FatSecret отверг — пробуем следующий: окно могли закрыть, не дождавшись
 *  кода, а код прислали к ссылке. Отверг все — понятный текст по последнему; нет связи — как есть, дальше не пробуем.
 *  → {via, user}. */
async function exchangeCode(app, sources, verifier, deps) {
  let last;
  for (const s of sources) {
    try { return {via: s.via, user: await accessToken(app, s.t.token, s.t.secret, verifier, deps)}; }
    catch (e) { if (!(e instanceof FatSecretError) || e.kind !== 'api') throw e; last = s; }
  }
  throw new FatSecretError(last && last.via === 'window' ? 'codeWindow' : 'code');
}

// ---------- ссылка для другого человека ----------
// Вход «по коду» (oob), начатый ссылкой: человек входит в свой FatSecret у себя и присылает код, а он может прийти через
// часы — поэтому незаконченный вход лежит в папке профиля (secrets/fatsecret_link.json), а не в памяти.
const linkFile = dir => path.join(dir, 'secrets', 'fatsecret_link.json');
const link = {
  save(dir, {token, secret, url}, now = new Date()) {
    const f = linkFile(dir);
    fs.mkdirSync(path.dirname(f), {recursive: true, mode: 0o700});
    fs.writeFileSync(f + '.tmp', JSON.stringify({token, secret, url, created: now.toISOString()}, null, 2), {mode: 0o600});
    fs.renameSync(f + '.tmp', f);
    fs.chmodSync(f, 0o600);
  },
  /** {token, secret, url, created} или null (нет, битый). */
  read(dir) {
    if (!dir) return null;
    try {
      const j = JSON.parse(fs.readFileSync(linkFile(dir), 'utf8'));
      return j && typeof j.token === 'string' && typeof j.secret === 'string' && j.token && j.secret ? j : null;
    } catch (e) { return null; }
  },
  clear(dir) { fs.rmSync(linkFile(dir), {force: true}); },
};

// ---------- выгрузка ----------
const EPOCH = Date.UTC(1970, 0, 1);
const round1 = x => pyRound(x, 1);
const round2 = x => pyRound(x, 2);

async function monthDays(app, user, method, ym, deps) {
  const day = Math.round((Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 15) - EPOCH) / 864e5);
  const text = await call('GET', API, {method, format: 'json', date: String(day),
    oauth_consumer_key: app.consumer_key, oauth_token: user.access_token}, app.consumer_secret, user.access_secret, deps);
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new FatSecretError('api', text.slice(0, 200)); }
  if (j.error) throw new FatSecretError([9, 13].includes(Number(j.error.code)) ? 'token' : 'api', j.error.message);
  let days = (j.month || {}).day || [];
  if (!Array.isArray(days)) days = [days];
  return days.map(x => [new Date(EPOCH + Number(x.date_int) * 864e5).toISOString().slice(0, 10), x]);
}

/** Число из ответа FatSecret; нет или не число — null (в CSV — пусто, а не «NaN», из-за которого не читалась бы вся таблица). */
const fin = (x, round) => { const v = Number(x); return x == null || x === '' || !Number.isFinite(v) ? null : round(v); };

/** Питание за месяц: {дата: {kcal, protein, fat, carbs}} (до 0,1). */
async function month(app, user, ym, deps) {
  const out = {};
  for (const [d, x] of await monthDays(app, user, 'food_entries.get_month.v2', ym, deps))
    out[d] = {kcal: fin(x.calories, round1), protein: fin(x.protein, round1), fat: fin(x.fat, round1), carbs: fin(x.carbohydrate, round1)};
  return out;
}

/** Вес за месяц: {дата: кг}. */
async function weights(app, user, ym, deps) {
  const out = {};
  for (const [d, x] of await monthDays(app, user, 'weights.get_month.v2', ym, deps)) { const kg = fin(x.weight_kg, round2); if (kg) out[d] = kg; }
  return out;
}

// ---------- продукты из дневника (food_entries.get.v2: один запрос — один день) ----------
const MEALS = ['breakfast', 'lunch', 'dinner', 'other'];
const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const num = v => (v == null || v === '' || isNaN(+v) ? null : round1(+v));

/** Порция для показа из food_entry_description: без названия, без служебного «:custom:» и мусора FatSecret. */
function amount(description, name) {
  let s = String(description || '');
  if (name && s.endsWith(name)) s = s.slice(0, -name.length);
  s = s.trim();
  if (s.includes(':custom:')) s = s.split(':custom:')[1];
  s = s.replace(/ininini/g, '').replace(/(\d)s\b/g, '$1').replace(/\s+/g, ' ').trim();
  return s.replace(/^(\S+) (medium|large|small)$/, '$1 шт').replace(/^(\d[\d./]*)$/, '$1 шт')
          .replace(/\b(coffee cup|cup)\b/, 'чашка').replace(/\bserving\b/, 'порция').replace(/\bg\b/, 'г');
}

/** Записи дневника за день ds (ГГГГ-ММ-ДД) → строки food_entries.csv. */
async function entries(app, user, ds, deps) {
  const day = Math.round((Date.parse(ds + 'T00:00:00Z') - EPOCH) / 864e5);
  const text = await call('GET', API, {method: 'food_entries.get.v2', format: 'json', date: String(day),
    oauth_consumer_key: app.consumer_key, oauth_token: user.access_token}, app.consumer_secret, user.access_secret, deps);
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new FatSecretError('api', text.slice(0, 200)); }
  if (j.error) throw new FatSecretError([9, 13].includes(Number(j.error.code)) ? 'token' : 'api', j.error.message);
  let list = (j.food_entries || {}).food_entry || [];
  if (!Array.isArray(list)) list = [list];
  return list.map(x => {
    const meal = String(x.meal || '').toLowerCase();
    return {id: String(x.food_entry_id), date: new Date(EPOCH + Number(x.date_int) * 864e5).toISOString().slice(0, 10),
      meal: MEALS.includes(meal) ? meal : 'other', name: x.food_entry_name || '', amount: amount(x.food_entry_description, x.food_entry_name),
      kcal: num(x.calories), protein: num(x.protein), fat: num(x.fat), carbs: num(x.carbohydrate), fiber: num(x.fiber), sugar: num(x.sugar),
      food_id: x.food_id == null ? null : String(x.food_id), serving_id: x.serving_id == null ? null : String(x.serving_id), units: num(x.number_of_units)};
  });
}

/** Какие дни скачать: последние 7 (дневник дописывают задним числом); после перерыва в обновлениях — от дня перед
 *  последним обновлением, чтобы между ними не осталось дней без продуктов; пока за прошлую неделю продуктов нет — 14.
 *  Не больше 14 дней (обе недели окна). */
function entryDays(dir, today) {
  const wk0 = addDays(today, -((today.getDay() + 6) % 7)), from = isoLocal(addDays(wk0, -7)), to = isoLocal(addDays(wk0, -1));
  const have = store.read(dir, 'food_entries.csv').some(r => r.date >= from && r.date <= to);
  const last = (store.readSync(dir).fatsecret || '').slice(0, 10);
  const gap = last ? Math.round((Date.parse(isoLocal(today) + 'T00:00:00Z') - Date.parse(last + 'T00:00:00Z')) / 864e5) + 2 : 7;
  const n = have ? Math.min(14, Math.max(7, gap)) : 14;
  return Array.from({length: n}, (_, i) => isoLocal(addDays(today, i - n + 1)));
}

function months(a, b) {
  const out = []; let [y, m] = [+a.slice(0, 4), +a.slice(5, 7)];
  while (y * 12 + m <= +b.slice(0, 4) * 12 + +b.slice(5, 7)) { out.push(`${y}-${String(m).padStart(2, '0')}`); [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1]; }
  return out;
}

/** Выгрузить месяцы [a, b] → nutrition_daily.csv и body.csv; файлы пишутся только после всех запросов. */
async function update({dir, app, user, months: [a, b], fetch, timeout, today = new Date()}) {
  const deps = {fetch, timeout}, food = {}, wt = {}, days = entryDays(dir, today), got = [];
  try {
    for (const ym of months(a, b)) {
      Object.assign(food, await month(app, user, ym, deps));
      Object.assign(wt, await weights(app, user, ym, deps));
    }
    for (const ds of days) got.push(...await entries(app, user, ds, deps));
  } catch (e) {
    if (e instanceof FatSecretError) return {ok: false, error: e.message, kind: e.kind};
    throw e;
  }
  store.upsert(dir, 'nutrition_daily.csv', food);
  // день, где раньше были продукты из FatSecret, а теперь дневник пуст (всё удалили) и месяц не прислал итога, — убрать и
  // старый итог: иначе день так и считался бы полным. Только при таком доказательстве: прочие строки (и ручные) не трогаем
  const inDays = new Set(days), gotDays = new Set(got.map(r => r.date)), asked = new Set(months(a, b));
  const emptied = new Set(store.read(dir, 'food_entries.csv').map(r => r.date)
    .filter(d => inDays.has(d) && !gotDays.has(d) && !(d in food) && asked.has(d.slice(0, 7))));
  if (emptied.size) store.write(dir, 'nutrition_daily.csv', store.read(dir, 'nutrition_daily.csv').filter(r => !emptied.has(r.date)));
  // день с весом с весов (scale.js, пометка «Весы») FatSecret не перезаписывает
  const have = new Map(store.read(dir, 'body.csv').map(r => [r.date, r.note]));
  store.upsert(dir, 'body.csv', Object.fromEntries(Object.entries(wt).filter(([d]) => have.get(d) !== 'Весы')
    .map(([d, kg]) => [d, have.has(d) ? {weight_kg: kg} : {weight_kg: kg, note: 'FatSecret'}])));
  // продукты скачанных дней заменяются целиком: удалённые в дневнике записи убираются, у изменённых не остаётся старых
  // клетчатки, сахара и порции (upsert пустое не затирает — поэтому строки этих дней пишутся заново)
  const keep = store.read(dir, 'food_entries.csv').filter(r => !inDays.has(r.date));
  store.write(dir, 'food_entries.csv', keep.concat(got.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? '' : typeof v === 'number' ? store.fmtNum(v) : String(v)])))));
  return {ok: true, days: Object.keys(food).length, weights: Object.keys(wt).length, entries: got.length, ...(emptied.size ? {emptied: [...emptied]} : {})};
}

module.exports = {FatSecretError, signedUrl, enc, call, requestToken, authorizeUrl, accessToken, exchangeCode, link, month, weights, months, update, amount, entries, entryDays, CALLBACK, TEXTS};
