// Трей: подписи меню (время обновления, весы), порядок пунктов, автозапуск и «запущены при входе», «пора обновить».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const tray = require('../tray');

const at = (d, h, m) => new Date(2026, 11, d, h, m);
const st = (last, extra = {}) => Object.assign({updating: false, services: {fatsecret: {connected: true, lastUpdate: last && last.toISOString()},
  whoop: {connected: false, lastUpdate: at(5, 11, 0).toISOString()}}}, extra);

test('updatedText: сегодня, вчера, дата; обновляю; ошибка; не обновлялось; отключённые не считаются', () => {
  assert.strictEqual(tray.updatedText(st(at(5, 8, 15)), at(5, 12, 0)), 'Обновлено сегодня в 08:15');
  assert.strictEqual(tray.updatedText(st(at(5, 8, 15)), at(6, 0, 30)), 'Обновлено вчера в 08:15');
  assert.strictEqual(tray.updatedText(st(at(3, 8, 15)), at(5, 12, 0)), 'Обновлено 3 дек в 08:15');
  assert.strictEqual(tray.updatedText(st(at(5, 8, 15), {updating: true}), at(5, 12, 0)), 'Обновляю данные…');
  const err = st(at(5, 8, 15)); err.services.fatsecret.lastError = 'нет сети';
  assert.strictEqual(tray.updatedText(err, at(5, 12, 0)), 'Ошибка обновления — откройте SEL');
  assert.strictEqual(tray.updatedText(st(null), at(5, 12, 0)), 'Данные ещё не обновлялись');
  assert.strictEqual(tray.updatedText({updating: false, services: {}}, at(5, 12, 0)), 'Данные ещё не обновлялись');
  assert.strictEqual(tray.lastUpdate(st(at(5, 8, 15))), at(5, 8, 15).toISOString());
});

test('needsUpdate: нет обновлений или старше часа', () => {
  const now = at(5, 12, 0);
  assert.strictEqual(tray.needsUpdate(null, now), true);
  assert.strictEqual(tray.needsUpdate(new Date(now - 59 * 60000).toISOString(), now), false);
  assert.strictEqual(tray.needsUpdate(new Date(now - 61 * 60000).toISOString(), now), true);
});

test('scaleTask: нет весов или выключены — строки нет; состояние и последний вес', () => {
  const now = at(5, 12, 0);
  assert.strictEqual(tray.scaleTask({available: false}, now), null);
  assert.strictEqual(tray.scaleTask({available: true, enabled: false}, now), null);
  assert.deepStrictEqual(tray.scaleTask({available: true, enabled: true, state: 'on', last: {date: '2026-12-05', kg: 78.4}}, now),
    {label: 'Весы: слушают · 78,4 кг, сегодня'});
  assert.deepStrictEqual(tray.scaleTask({available: true, enabled: true, state: 'on', last: {date: '2026-12-04', kg: 78}}, now),
    {label: 'Весы: слушают · 78,0 кг, вчера'});
  assert.deepStrictEqual(tray.scaleTask({available: true, enabled: true, state: 'on', last: {date: '2026-11-30', kg: 78.44}}, now),
    {label: 'Весы: слушают · 78,4 кг, 30 нояб'});
  assert.deepStrictEqual(tray.scaleTask({available: true, enabled: true, state: 'off', last: null}, now), {label: 'Весы: Bluetooth выключен'});
  assert.deepStrictEqual(tray.scaleTask({available: true, enabled: true, state: null}, now), {label: 'Весы: запускаются'});
  assert.deepStrictEqual(tray.scaleTask({available: true, enabled: true, state: 'unauthorized'}, now), {label: 'Весы: нет разрешения на Bluetooth'});
});

const SEP = '—';
const lab = t => t.map(i => i.type === 'separator' ? SEP : i.label);

test('menu: порядок пунктов, задачи, автозапуск, «Обновить» во время обновления, клики', () => {
  const calls = [];
  const acts = {open: () => calls.push('open'), update: () => calls.push('update'), toggleLogin: () => calls.push('login'), quit: () => calls.push('quit')};
  const t = tray.menu({updated: 'Обновлено сегодня в 08:15', updating: false, tasks: [{label: 'Весы: слушают'}], login: {available: true, on: true}}, acts);
  assert.deepStrictEqual(lab(t), ['Открыть SEL', SEP, 'Обновлено сегодня в 08:15', 'Обновить данные', SEP, 'Весы: слушают', SEP,
    'Запускать при входе в систему', 'Выйти из SEL']);
  assert.strictEqual(t[2].enabled, false);
  assert.strictEqual(t[5].enabled, false);
  assert.strictEqual(t[3].enabled, true);
  assert.strictEqual(t[7].type, 'checkbox');
  assert.strictEqual(t[7].checked, true);
  for (const l of ['Открыть SEL', 'Обновить данные', 'Запускать при входе в систему', 'Выйти из SEL']) t.find(i => i.label === l).click();
  assert.deepStrictEqual(calls, ['open', 'update', 'login', 'quit']);

  const t2 = tray.menu({updated: 'Обновляю данные…', updating: true, tasks: [], login: {available: false, on: false}}, acts);
  assert.deepStrictEqual(lab(t2), ['Открыть SEL', SEP, 'Обновляю данные…', 'Обновить данные', SEP, 'Выйти из SEL']);
  assert.strictEqual(t2[3].enabled, false);
});

test('loginOptions и startedAtLogin: Mac — по системе, Windows — путь exe и --hidden', () => {
  assert.deepStrictEqual(tray.loginOptions({platform: 'darwin', on: true, exe: '/x'}), {openAtLogin: true});
  assert.deepStrictEqual(tray.loginOptions({platform: 'win32', on: false, exe: 'C:\\SEL.exe'}),
    {openAtLogin: false, path: 'C:\\SEL.exe', args: ['--hidden']});
  assert.strictEqual(tray.startedAtLogin({platform: 'darwin', argv: ['--hidden'], wasOpenedAtLogin: false}), false);
  assert.strictEqual(tray.startedAtLogin({platform: 'darwin', argv: [], wasOpenedAtLogin: true}), true);
  assert.strictEqual(tray.startedAtLogin({platform: 'win32', argv: ['SEL.exe', '--hidden']}), true);
  assert.strictEqual(tray.startedAtLogin({platform: 'win32', argv: ['SEL.exe']}), false);
});

test('значки трея есть, это PNG нужного размера, и они упакованы', () => {
  const dir = path.join(__dirname, '..', 'tray');
  for (const [f, w] of [['trayTemplate.png', 16], ['trayTemplate@2x.png', 32], ['tray.png', 16], ['tray@2x.png', 32]]) {
    const b = fs.readFileSync(path.join(dir, f));
    assert.strictEqual(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', f);
    assert.strictEqual(b.readUInt32BE(16), w, f + ' ширина');
    assert.strictEqual(b.readUInt32BE(20), w, f + ' высота');
  }
  assert.ok(require('../package.json').build.files.includes('tray/*.png'), 'tray/*.png нет в build.files');
});

test('relaunchArgs: перезапуск («Сменить папку…») — без --hidden, иначе окно пропадёт в трей', () => {
  assert.deepStrictEqual(tray.relaunchArgs(['C:\\SEL.exe', '--hidden', '--x']), ['--x']);
  assert.deepStrictEqual(tray.relaunchArgs(['/Applications/SEL.app/Contents/MacOS/SEL']), []);
});

test('updateOnShow: обновлять при открытии — только если окно было спрятано и данные старше часа', () => {
  const now = at(5, 12, 0), old = at(5, 10, 0).toISOString(), fresh = at(5, 11, 30).toISOString();
  const base = {wasHidden: true, data: true, firstRun: null, busy: false, removing: false, last: () => old, now};
  assert.strictEqual(tray.updateOnShow(base), true);
  assert.strictEqual(tray.updateOnShow({...base, wasHidden: false}), false, 'окно уже видно (клик в Dock) — не перезагружать страницу');
  assert.strictEqual(tray.updateOnShow({...base, last: () => fresh}), false);
  assert.strictEqual(tray.updateOnShow({...base, data: false}), false);
  assert.strictEqual(tray.updateOnShow({...base, firstRun: 'new'}), false);
  assert.strictEqual(tray.updateOnShow({...base, busy: true}), false);
  assert.strictEqual(tray.updateOnShow({...base, removing: true}), false);
  // статус (файлы профиля и ключей) не читаем, пока обновлять всё равно нельзя — например, идёт обновление
  const boom = () => { throw new Error('status() не должен читаться'); };
  for (const x of [{wasHidden: false}, {data: false}, {firstRun: 'new'}, {busy: true}, {removing: true}])
    assert.strictEqual(tray.updateOnShow({...base, ...x, last: boom}), false, JSON.stringify(x));
});
