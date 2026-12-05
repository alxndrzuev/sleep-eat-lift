// Хранилище CSV приложения (и scripts/csv.js): порядок колонок по схеме, сортировка, LF, числа без лишних нулей.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../store');

const tmp = () => { const {dir} = tmpDocs(); store.init(dir); return dir; };

function tmpDocs() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'health-store-'));
  const docs = path.join(base, 'Документы тест');
  fs.mkdirSync(docs);
  return {base, dir: store.dataDir(docs)};
}

test('dataDir — Документы/SEL/data', () => {
  assert.strictEqual(store.dataDir('/x/Documents'), path.join('/x/Documents', 'SEL', 'data'));
});

test('init creates folders and CSV headers once', () => {
  const {dir} = tmpDocs();
  const created = store.init(dir);
  assert.ok(created.includes('body.csv'));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'body.csv'), 'utf8'), 'date,weight_kg,note,fat_pct,impedance\n');
  assert.ok(created.includes('plans.csv'));
  for (const gone of ['checkins.csv', 'labs.csv', 'photo_notes.csv', 'workout_labels.csv']) assert.ok(!fs.existsSync(path.join(dir, gone)), gone);
  for (const sub of ['secrets', 'photos']) assert.ok(fs.statSync(path.join(dir, sub)).isDirectory());
  assert.ok(!fs.existsSync(path.join(dir, 'logs')), 'logs/ не создаём — логов приложение не пишет');
  assert.deepStrictEqual(store.init(dir), []);
});

test('upsert: null does not overwrite, numbers trimmed, sorted, LF', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  store.upsert(dir, 'body.csv', {'2026-01-02': {weight_kg: 71.0}, '2026-01-01': {weight_kg: 70, note: 'x'}});
  const r = store.upsert(dir, 'body.csv', {'2026-01-01': {weight_kg: 70.5, note: null}, '2026-01-03': {weight_kg: 72.25}});
  assert.deepStrictEqual(r, {added: 1, updated: 1, total: 3});
  const raw = fs.readFileSync(path.join(dir, 'body.csv'), 'utf8');
  assert.ok(!raw.includes('\r'));
  assert.deepStrictEqual(raw.trim().split('\n'), [
    'date,weight_kg,note,fat_pct,impedance', '2026-01-01,70.5,x,,', '2026-01-02,71,,,', '2026-01-03,72.25,,,']);
});

test('csv quoting of commas and quotes', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  store.upsert(dir, 'plans.csv', {'2026-01-01': {text: 'а, "б"\nв'}});
  assert.deepStrictEqual(store.read(dir, 'plans.csv')[0].text, 'а, "б"\nв');
});

test('data.js is RAW with numbers, built on request and never written to disk', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  store.upsert(dir, 'body.csv', {'2026-01-01': {weight_kg: 70.5}});
  const js = store.dataJs(dir, '2026-11-21', ['photos']);
  assert.ok(!fs.existsSync(path.join(dir, 'data.js')));
  const raw = JSON.parse(js.slice(js.indexOf('const RAW = ') + 12).trim().replace(/;$/, ''));
  assert.deepStrictEqual(Object.keys(raw).sort(), ['errors', 'modules', 'sync', 'tables', 'updated']);
  assert.strictEqual(raw.tables['body.csv'][0].weight_kg, 70.5);
  assert.strictEqual(raw.tables['body.csv'][0].note, null);
  assert.deepStrictEqual(raw.modules, ['photos']);
});

test('modules from secrets', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  assert.deepStrictEqual(store.modules(dir), ['photos']);
  fs.writeFileSync(path.join(dir, 'secrets', 'fatsecret.json'), '{"access_token": "t"}');
  fs.writeFileSync(path.join(dir, 'secrets', 'whoop.json'), '{"refresh_token": "r"}');
  assert.deepStrictEqual(store.modules(dir), ['fatsecret', 'photos', 'whoop']);
});

test('fmtNum: rounding half to even, as before in Python', () => {
  assert.strictEqual(store.fmtNum(72.125), '72.12');
  assert.strictEqual(store.fmtNum(0.125), '0.12');
  assert.strictEqual(store.fmtNum(70.0), '70');
  assert.strictEqual(store.fmtNum(72.5), '72.5');
});

test('old events.csv without level column is read and upgraded on write', () => {
  const dir = store.dataDir(fs.mkdtempSync(path.join(os.tmpdir(), 'health-evo-')));
  store.init(dir);
  fs.writeFileSync(path.join(dir, 'events.csv'), 'start,end,type,description\n2026-11-10,2026-11-10,алкоголь,вино\n');
  const rows = store.read(dir, 'events.csv');
  assert.deepStrictEqual(rows, [{start: '2026-11-10', end: '2026-11-10', type: 'алкоголь', description: 'вино', level: ''}]);
  store.write(dir, 'events.csv', rows);
  assert.ok(fs.readFileSync(path.join(dir, 'events.csv'), 'utf8').startsWith('start,end,type,description,level\n'));
  fs.writeFileSync(path.join(dir, 'events.csv'), 'start,type\n2026-11-10,x\n');
  assert.throws(() => store.read(dir, 'events.csv'), /заголовок/);
});

test('upsert: unchanged value is not counted as updated', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  store.upsert(dir, 'nutrition_daily.csv', {'2026-01-01': {kcal: 2000}});
  assert.deepStrictEqual(store.upsert(dir, 'nutrition_daily.csv', {'2026-01-01': {kcal: 2000.0}}), {added: 0, updated: 0, total: 1});
});

test('workouts keyed by id, sorted by start', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  store.upsert(dir, 'whoop_workouts.csv', {b: {start: '2026-01-02 20:00'}, a: {start: '2026-01-03 20:00'}});
  assert.deepStrictEqual(store.read(dir, 'whoop_workouts.csv').map(r => r.id), ['b', 'a']);
});

test('read: wrong header is an error', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  fs.writeFileSync(path.join(dir, 'body.csv'), 'date,weight\n2026-01-01,70\n');
  assert.throws(() => store.read(dir, 'body.csv'), /заголовок/);
});

test('init removes meta.json of older versions only when it holds nothing but alcohol_from', () => {
  const {dir} = tmpDocs();
  fs.mkdirSync(dir, {recursive: true});
  const f = path.join(dir, 'meta.json');
  for (const body of ['{"alcohol_from": "2026-11-14"}', '{}']) {
    fs.writeFileSync(f, body);
    store.init(dir);
    assert.ok(!fs.existsSync(f), body);
  }
  for (const body of ['{"alcohol_from": "2026-11-14", "plan": "старый план"}', 'не JSON']) {   // чужие записи — не трогаем
    fs.writeFileSync(f, body);
    store.init(dir);
    assert.strictEqual(fs.readFileSync(f, 'utf8'), body);
  }
  assert.ok(!('meta' in store.raw(dir, '2026-11-21', [])));
});

test('old body.csv with waist columns is read; write drops them', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  fs.writeFileSync(path.join(dir, 'body.csv'), 'date,weight_kg,waist_cm,bodyfat_pct,note\n2026-01-01,70,80,,x\n');
  assert.deepStrictEqual(store.read(dir, 'body.csv'), [{date: '2026-01-01', weight_kg: '70', note: 'x', fat_pct: '', impedance: ''}]);
  store.upsert(dir, 'body.csv', {'2026-01-02': {weight_kg: 71}});
  assert.strictEqual(fs.readFileSync(path.join(dir, 'body.csv'), 'utf8'), 'date,weight_kg,note,fat_pct,impedance\n2026-01-01,70,x,,\n2026-01-02,71,,,\n');
});

test('plans.csv keeps multiline text with quotes and commas', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  const text = 'a, "b"\nстрока 2\n<b>x</b>\n';
  store.upsert(dir, 'plans.csv', {'2026-11-16': {text}});
  assert.strictEqual(store.read(dir, 'plans.csv')[0].text, text);
  assert.strictEqual(store.load(dir, 'plans.csv')[0].text, text.trim());
});

test('upsert into supplements.csv is refused', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  assert.throws(() => store.upsert(dir, 'supplements.csv', {'2026-11-19': {name: 'A'}}), /supplements\.csv/);
});

test('init removes data.js of older versions', () => {
  const {dir} = tmpDocs();
  fs.mkdirSync(dir, {recursive: true});
  for (const f of ['data.js', 'data.js.tmp']) fs.writeFileSync(path.join(dir, f), 'const RAW = {};\n');
  store.init(dir);
  for (const f of ['data.js', 'data.js.tmp']) assert.ok(!fs.existsSync(path.join(dir, f)), f);
});

test('init puts README.md (data folder description for LLM) from the template', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  const want = fs.readFileSync(path.join(__dirname, '..', 'data_readme.md'), 'utf8');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), want);
  for (const name of Object.keys(store.SCHEMA.schema)) assert.ok(want.includes('`' + name + '`'), name);   // описан каждый CSV
  fs.writeFileSync(path.join(dir, 'README.md'), '# Папка данных SEL (прошлая версия)\n');   // свой прежний — обновляется
  store.init(dir);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), want);
  fs.writeFileSync(path.join(dir, 'README.md'), '# Мои заметки\n');                           // чужой — не трогаем
  store.init(dir);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), '# Мои заметки\n');
});

test('remove by key from supplements.csv is refused (one date — several supplements)', () => {
  const {dir} = tmpDocs();
  store.init(dir);
  assert.throws(() => store.remove(dir, 'supplements.csv', ['2026-11-19']), /supplements\.csv/);
});

test('broken CSV: the app still opens — table empty, error with file and line in data.js, file untouched', () => {
  const dir = tmp();
  store.upsert(dir, 'whoop_daily.csv', {'2026-11-20': {steps: 1000}});
  const f = path.join(dir, 'nutrition_daily.csv');
  fs.writeFileSync(f, 'date,kcal,protein,fat,carbs,fiber\n2026-11-01,2000,,,,\n2026-11-02,abc,,,,\n');
  fs.writeFileSync(path.join(dir, 'body.csv'), 'дата,вес\n');
  const before = fs.readFileSync(f, 'utf8');
  const r = store.raw(dir, '2026-11-22', []);
  assert.deepStrictEqual(r.tables['nutrition_daily.csv'], []);
  assert.deepStrictEqual(r.tables['body.csv'], []);
  assert.strictEqual(r.tables['whoop_daily.csv'].length, 1);
  assert.deepStrictEqual(r.errors.slice().sort(), ['body.csv: заголовок «дата,вес», ожидался «date,weight_kg,note,fat_pct,impedance»',
                                                  'nutrition_daily.csv, строка 3: «kcal» = «abc» — не число']);
  assert.doesNotThrow(() => store.dataJs(dir, '2026-11-22'));
  assert.strictEqual(fs.readFileSync(f, 'utf8'), before);
  assert.deepStrictEqual(store.raw(tmp(), '2026-11-22', []).errors, []);
});

test('empty (zero-byte) CSV reads as no rows; upsert writes the header back', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'body.csv'), '');
  assert.deepStrictEqual(store.read(dir, 'body.csv'), []);
  store.upsert(dir, 'body.csv', {'2026-11-20': {weight_kg: 80}});
  assert.strictEqual(fs.readFileSync(path.join(dir, 'body.csv'), 'utf8'), 'date,weight_kg,note,fat_pct,impedance\n2026-11-20,80,,,\n');
});

test('header error does not carry a data row into the message (it goes to the log)', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'body.csv'), '2026-11-01,80.5,утро\n');
  assert.throws(() => store.read(dir, 'body.csv'), e => !e.message.includes('80.5') && /не названия колонок/.test(e.message));
});

test('broken CSV is not read as success (the next write would lose history): unclosed quote, extra cells', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'plans.csv'), 'start,text\n2026-11-01,"обрезано\n2026-11-02,ещё\n');
  assert.throws(() => store.read(dir, 'plans.csv'), /plans\.csv: кавычка не закрыта/);
  assert.throws(() => store.upsert(dir, 'plans.csv', {'2026-11-03': {text: 'x'}}), /кавычка/);
  assert.ok(fs.readFileSync(path.join(dir, 'plans.csv'), 'utf8').includes('обрезано'));
  fs.writeFileSync(path.join(dir, 'body.csv'), 'date,weight_kg,note,fat_pct,impedance\n2026-11-01,80,утро, без кавычек,20,510\n');
  assert.throws(() => store.read(dir, 'body.csv'), e => /строка 2: ячеек больше/.test(e.message) && !e.message.includes('утро'));
  fs.writeFileSync(path.join(dir, 'body.csv'), 'date,weight_kg,note,fat_pct,impedance\n2026-11-01,80,утро,,,,\n');   // лишние пустые — не беда
  assert.strictEqual(store.read(dir, 'body.csv')[0].weight_kg, '80');
});

test('events.csv: not by key from the command line (two events of one evening)', () => {
  const dir = tmp();
  assert.throws(() => store.upsert(dir, 'events.csv', {'2026-11-01': {type: 'x'}}), /только через приложение/);
  assert.throws(() => store.remove(dir, 'events.csv', ['2026-11-01']), /только через приложение/);
});
