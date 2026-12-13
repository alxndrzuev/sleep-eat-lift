// Ответы на «похоже на алкоголь?» в приложении: статус по утру, событие «алкоголь» на вечер (как telegram.set_alcohol).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../store');
const alcohol = require('../alcohol');

function tmp() {
  const dir = store.dataDir(fs.mkdtempSync(path.join(os.tmpdir(), 'health-alc-')));
  store.init(dir);
  store.upsert(dir, 'alcohol_check.csv', {'2026-11-16': {hrv_dev_pct: -32, status: '?', kind: 'алкоголь?'}});
  return dir;
}

test('yes: status да and alcohol event on the evening before', () => {
  const dir = tmp();
  store.write(dir, 'events.csv', [{start: '2026-11-15', end: '2026-11-15', type: 'поездка', description: 'Питер'}]);
  assert.deepStrictEqual(alcohol.answer(dir, '2026-11-16', true), {ok: true});
  assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, 'да');
  const ev = store.read(dir, 'events.csv');
  assert.deepStrictEqual(ev.map(e => [e.start, e.type]), [['2026-11-15', 'поездка'], ['2026-11-15', 'алкоголь']]);   // поездку не затёрли
  alcohol.answer(dir, '2026-11-16', true);                                                                         // второй раз — без дублей
  assert.strictEqual(store.read(dir, 'events.csv').length, 2);
});

test('no after yes: status нет and the app-made event removed', () => {
  const dir = tmp();
  alcohol.answer(dir, '2026-11-16', true);
  alcohol.answer(dir, '2026-11-16', false);
  assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, 'нет');
  assert.deepStrictEqual(store.read(dir, 'events.csv'), []);
});

test('unknown morning or bad date rejected', () => {
  const dir = tmp();
  assert.deepStrictEqual(alcohol.answer(dir, '2026-11-01', true), {ok: false, error: 'Нет такой ночи в разметке'});
  assert.deepStrictEqual(alcohol.answer(dir, '../x', true), {ok: false, error: 'Нет такой ночи в разметке'});
});

test('если таблицу утр не удалось заменить, ответ, добавление и удаление возвращают прежние события', t => {
  const dir = tmp(), day = '2026-11-15', morning = '2026-11-16';
  const old = [{start: day, end: day, type: 'алкоголь', description: 'Ужин', level: 'мало'}];
  store.write(dir, 'events.csv', old);
  const write = store.write;
  t.mock.method(store, 'write', (d, name, rows) => {
    if (name === 'alcohol_check.csv') throw Error('занято');
    return write(d, name, rows);
  });
  for (const run of [() => alcohol.answer(dir, morning, 'много'), () => alcohol.add(dir, day, 'много', 'Тест', morning),
                     () => alcohol.removeEvening(dir, day)]) {
    assert.throws(run, /занято/);
    assert.deepStrictEqual(store.read(dir, 'events.csv'), old);
    assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, '?');
  }
});

test('при сбое записи утра откат не затирает добавленное другой программой событие', t => {
  const dir = tmp(), write = store.write;
  const other = {start: '2026-10-01', end: '2026-10-02', type: 'поездка', description: 'Тур', level: ''};
  t.mock.method(store, 'write', (d, name, rows) => {
    if (name === 'alcohol_check.csv') {
      write(d, 'events.csv', [...store.read(d, 'events.csv'), other]);
      throw Error('занято');
    }
    return write(d, name, rows);
  });
  assert.throws(() => alcohol.answer(dir, '2026-11-16', 'мало'), /откат отменён/);
  assert.deepStrictEqual(store.read(dir, 'events.csv')[0], other);
});

test('при восстановлении файла чужая запись между проверкой и возвратом файла остаётся на месте', t => {
  const dir = tmp(), write = store.write, link = fs.linkSync;
  const other = {start: '2026-10-01', end: '2026-10-02', type: 'поездка', description: 'Тур', level: ''};
  t.mock.method(store, 'write', (d, name, rows) => {
    if (name === 'alcohol_check.csv') throw Error('занято');
    return write(d, name, rows);
  });
  t.mock.method(fs, 'linkSync', (src, dest) => {
    if (dest === path.join(dir, 'events.csv')) write(dir, 'events.csv', [other]);
    return link(src, dest);
  });
  assert.throws(() => alcohol.answer(dir, '2026-11-16', 'мало'), /откат отменён/);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), [other]);
  const copy = path.join(dir, fs.readdirSync(dir).find(f => f.startsWith('sel-restore-')));
  assert.deepStrictEqual(store.read(copy, 'events.csv'), []);
  assert.strictEqual(store.read(path.join(copy, 'current'), 'events.csv')[0].level, 'мало');
});

test('даже без события вечер защищён от изменений утренней отметки после открытия страницы', () => {
  const dir = tmp(), day = '2026-11-15', morning = '2026-11-16';
  store.upsert(dir, 'alcohol_check.csv', {[morning]: {status: 'да'}});
  const [previous] = store.load(dir, 'alcohol_check.csv');
  assert.strictEqual(alcohol.removeEvening(dir, day, [], null).ok, false);
  store.upsert(dir, 'alcohol_check.csv', {[morning]: {status: 'нет', note: 'Новый ответ'}});
  const after = store.read(dir, 'alcohol_check.csv');
  assert.strictEqual(alcohol.removeEvening(dir, day, [], previous).ok, false);
  assert.strictEqual(alcohol.add(dir, day, 'мало', 'А', day, [], previous).ok, false);
  assert.strictEqual(alcohol.answer(dir, morning, 'много', [], previous).ok, false);
  assert.strictEqual(alcohol.editEvening(dir, day, {note: 'Б', expected: [], expectedMorning: previous}).ok, false);
  assert.deepStrictEqual(store.read(dir, 'alcohol_check.csv'), after);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), []);
  const [current] = store.load(dir, 'alcohol_check.csv');
  assert.ok(alcohol.add(dir, day, 'мало', 'А', day, [], current).ok);
});

test('при повторной правке дублей с пробелами порядок совпадает со страницей, изменение времени замечено', () => {
  const dir = tmp(), day = '2026-11-15';
  const event = {start: day, end: day, type: 'алкоголь', level: 'мало'};
  store.write(dir, 'events.csv', [{...event, description: 'А'}, {...event, start: ' ' + day, description: 'Б'}]);
  const shown = () => store.load(dir, 'events.csv').map(e => [e.description, e.level, e.end, e.start]);
  const first = alcohol.editEvening(dir, day, {note: 'В', expected: shown()});
  assert.ok(first.ok);
  assert.deepStrictEqual(first.expected, shown());
  const second = alcohol.editEvening(dir, day, {note: 'Г', expected: first.expected});
  assert.ok(second.ok);
  assert.deepStrictEqual(shown().map(e => e[0]), ['А', 'Г']);
  const rows = store.read(dir, 'events.csv');
  rows[1].start = day + 'T19:00';
  store.write(dir, 'events.csv', rows);
  assert.strictEqual(alcohol.removeEvening(dir, day, second.expected).ok, false);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), rows);
});

test('снимок защищает добавление, ответ и удаление, дата и вид события сравниваются без пробелов', () => {
  const dir = tmp(), day = '2026-11-15';
  const event = {start: ' ' + day + ' ', end: day, type: ' алкоголь ', level: 'мало'};
  const old = [{...event, description: 'А'}, {...event, description: 'Б'}];
  store.write(dir, 'events.csv', old);
  assert.strictEqual(alcohol.add(dir, day, 'много', 'В', day, []).ok, false);
  assert.strictEqual(alcohol.answer(dir, '2026-11-16', 'много', []).ok, false);
  assert.strictEqual(alcohol.removeEvening(dir, day, []).ok, false);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), old);
  assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, '?');
  const expected = old.map(e => [e.description, e.level, e.end, e.start.trim()]);
  assert.ok(alcohol.add(dir, day, 'много', 'В', day, expected).ok);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), [old[0], {...event, description: 'В', level: 'много'}]);
  assert.strictEqual(alcohol.removeEvening(dir, day, expected).ok, false);
});

test('сохранение проверяет показанные записи вечера, включая правки после первого сохранения и дубли', () => {
  const dir = tmp(), day = '2026-11-15';
  alcohol.add(dir, day, 'мало', 'А', day);
  const first = alcohol.editEvening(dir, day, {note: 'Б', expected: [['А', 'мало', day, day]]});
  assert.deepStrictEqual(first, {ok: true, expected: [['Б', 'мало', day, day]]});
  const second = alcohol.editEvening(dir, day, {level: 'много', expected: first.expected});
  assert.ok(second.ok);
  const ev = store.read(dir, 'events.csv');
  assert.strictEqual(alcohol.editEvening(dir, day, {note: 'В', expected: first.expected}).ok, false);
  const after = ev.concat([{...ev[0], description: 'Г'}]);
  store.write(dir, 'events.csv', after);
  assert.strictEqual(alcohol.editEvening(dir, day, {note: 'Д', expected: second.expected}).ok, false);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), after);
});

test('повторное «Не было» не стирает комментарий и не меняет утро на «нет»', () => {
  for (const note of ['Встреча', 'подтверждено в приложении', 'добавлено вручную']) {
    const dir = tmp();
    alcohol.answer(dir, '2026-11-16', 'мало');
    alcohol.editEvening(dir, '2026-11-15', {note});
    const before = store.read(dir, 'events.csv');
    const r = alcohol.answer(dir, '2026-11-16', 'нет');
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /удалить/);
    assert.deepStrictEqual(store.read(dir, 'events.csv'), before);
    assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, 'да');
  }
});

test('fromDate: last 30 days', () => {
  assert.strictEqual(alcohol.fromDate('2026-11-21'), '2026-10-22');
});

test('answer with level: event gets level; changing level updates the same event', () => {
  const dir = tmp();
  assert.deepStrictEqual(alcohol.answer(dir, '2026-11-16', 'умеренно'), {ok: true});
  assert.deepStrictEqual(store.read(dir, 'events.csv').map(e => [e.start, e.type, e.level]), [['2026-11-15', 'алкоголь', 'умеренно']]);
  alcohol.answer(dir, '2026-11-16', 'много');
  assert.deepStrictEqual(store.read(dir, 'events.csv').map(e => e.level), ['много']);
  assert.deepStrictEqual(alcohol.answer(dir, '2026-11-16', 'литр'), {ok: false, error: 'Неизвестный ответ'});
});

test('add manually: event with level, pending morning closed; existing event updated, not duplicated', () => {
  const dir = tmp();                                                     // утро 16-го под вопросом → вечер 15-го
  assert.deepStrictEqual(alcohol.add(dir, '2026-11-15', 'мало', 'день рождения', '2026-11-21'), {ok: true});
  assert.deepStrictEqual(store.read(dir, 'events.csv').map(e => [e.start, e.level, e.description]), [['2026-11-15', 'мало', 'день рождения']]);
  assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, 'да');
  alcohol.add(dir, '2026-11-15', 'много', '', '2026-11-21');
  assert.deepStrictEqual(store.read(dir, 'events.csv').map(e => [e.level, e.description]), [['много', 'день рождения']]);
  assert.deepStrictEqual(alcohol.add(dir, '2026-11-25', 'мало', '', '2026-11-21'), {ok: false, error: 'Дата — не позже сегодня'});
  assert.deepStrictEqual(alcohol.add(dir, '2026-11-10', 'бочка', '', '2026-11-21'), {ok: false, error: 'Выберите: мало, умеренно или много'});
});

test('remove evening: event gone; morning with signal back to «?», morning from events only removed', () => {
  const dir = tmp();
  alcohol.add(dir, '2026-11-15', 'мало', '', '2026-11-21');               // утро 16-го — с сигналом Whoop
  alcohol.add(dir, '2026-11-01', 'умеренно', '', '2026-11-21');           // без сигнала
  alcohol.mark(dir, {from: '2026-10-01'});                                // строка 2026-11-02 «из событий»
  assert.deepStrictEqual(alcohol.removeEvening(dir, '2026-11-15'), {ok: true});
  assert.deepStrictEqual(alcohol.removeEvening(dir, '2026-11-01'), {ok: true});
  assert.deepStrictEqual(store.read(dir, 'events.csv'), []);
  assert.deepStrictEqual(store.read(dir, 'alcohol_check.csv').map(r => [r.date, r.status]), [['2026-11-16', '?']]);
});

test('set level: changes level of the marked evening, keeps note; old «да» without event gets one; unmarked rejected', () => {
  const dir = tmp();
  alcohol.add(dir, '2026-11-15', 'мало', 'день рождения', '2026-11-21');
  assert.deepStrictEqual(alcohol.editEvening(dir, '2026-11-15', {level: 'много'}), {ok: true});
  assert.deepStrictEqual(store.read(dir, 'events.csv').map(e => [e.start, e.level, e.description]), [['2026-11-15', 'много', 'день рождения']]);
  store.upsert(dir, 'alcohol_check.csv', {'2026-11-11': {status: 'да', kind: 'алкоголь?'}});   // старая отметка без события
  assert.deepStrictEqual(alcohol.editEvening(dir, '2026-11-10', {level: 'умеренно'}), {ok: true});
  assert.deepStrictEqual(store.read(dir, 'events.csv').map(e => [e.start, e.level]), [['2026-11-10', 'умеренно'], ['2026-11-15', 'много']]);
  assert.deepStrictEqual(alcohol.editEvening(dir, '2026-11-01', {level: 'мало'}), {ok: false, error: 'Этот вечер не отмечен'});
  assert.deepStrictEqual(alcohol.editEvening(dir, '2026-11-15', {level: 'бочка'}), {ok: false, error: 'Выберите: мало, умеренно или много'});
  assert.deepStrictEqual(alcohol.editEvening(dir, '../x', {level: 'мало'}), {ok: false, error: 'Неверная дата'});
  assert.strictEqual(store.read(dir, 'alcohol_check.csv').length, 2);                    // разметку утр не трогает
});

test('комментарий к вечеру можно добавить, изменить вместе с оценкой и стереть, сохранив отметку', () => {
  const dir = tmp(), day = '2026-11-15';
  const trip = {start: day, end: day, type: 'поездка', description: 'Тур', level: ''};
  store.write(dir, 'events.csv', [trip]);
  alcohol.answer(dir, '2026-11-16', 'мало');
  const mornings = store.read(dir, 'alcohol_check.csv');
  const edit = (changes, level, description) => {
    assert.deepStrictEqual(alcohol.editEvening(dir, day, changes), {ok: true});
    assert.deepStrictEqual(store.read(dir, 'events.csv'), [trip, {start: day, end: day, type: 'алкоголь', level, description}]);
    assert.deepStrictEqual(store.read(dir, 'alcohol_check.csv'), mornings);
  };
  edit({note: '  Кафе «Маяк», "вечер"  '}, 'мало', 'Кафе «Маяк», "вечер"');
  edit({level: 'умеренно', note: 'Концерт'}, 'умеренно', 'Концерт');
  edit({note: '   '}, 'умеренно', '');
});

test('комментарий без оценки — только к отмеченному вечеру, в том числе к старому «да» без события', () => {
  const dir = tmp(), day = '2026-11-15';
  assert.strictEqual(alcohol.editEvening(dir, day, {note: 'Тест'}).ok, false);  // «?» — ещё не отмечен
  assert.deepStrictEqual(store.read(dir, 'events.csv'), []);
  store.upsert(dir, 'alcohol_check.csv', {'2026-11-16': {status: 'да'}});
  assert.deepStrictEqual(alcohol.editEvening(dir, day, {note: 'Тест'}), {ok: true});
  assert.strictEqual(alcohol.editEvening(dir, day, {note: 'я'.repeat(81), level: 'мало'}).ok, false);
  assert.strictEqual(alcohol.editEvening(dir, day, {note: 'Новый', level: 'ошибка'}).ok, false);
  assert.deepStrictEqual(store.read(dir, 'events.csv'), [{start: day, end: day, type: 'алкоголь', description: 'Тест', level: ''}]);
});

test('две записи за вечер — правится видимый комментарий, прежняя оценка сохраняется', () => {
  const dir = tmp(), day = '2026-11-15';
  const event = {start: day, end: day, type: 'алкоголь', level: 'средний'};
  store.write(dir, 'events.csv', [{...event, description: 'Первая'}, {...event, description: 'Вторая'}]);
  assert.deepStrictEqual(alcohol.editEvening(dir, day, {note: 'Правка'}), {ok: true});
  assert.deepStrictEqual(store.read(dir, 'events.csv'), [{...event, description: 'Первая'}, {...event, description: 'Правка'}]);
});

test('add by hand after «Не было» — the morning becomes «да»', () => {
  const dir = tmp();
  store.write(dir, 'alcohol_check.csv', [{date: '2026-11-16', status: 'нет'}]);
  assert.deepStrictEqual(alcohol.add(dir, '2026-11-15', 'мало', '', '2026-11-20'), {ok: true});
  assert.strictEqual(store.read(dir, 'alcohol_check.csv')[0].status, 'да');
});
