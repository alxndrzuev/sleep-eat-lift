// Где живёт SEL: переезд в «Программы», устойчивость пути для автозапуска, сравнение версий.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const placement = require('../placement');

test('transient: образ диска и AppTranslocation — временные пути', () => {
  assert.strictEqual(placement.transient('/Volumes/SEL 2.5.0/SEL.app/Contents/MacOS/SEL'), true);
  assert.strictEqual(placement.transient('/private/var/folders/x/AppTranslocation/ABC/d/SEL.app/Contents/MacOS/SEL'), true);
  assert.strictEqual(placement.transient('/Applications/SEL.app/Contents/MacOS/SEL'), false);
  assert.strictEqual(placement.transient('/Users/a/Downloads/SEL.app/Contents/MacOS/SEL'), false);
});

test('offerMove: только Mac, собранное, не в «Программах», не при входе, без проверки и «не спрашивать»', () => {
  const base = {platform: 'darwin', packaged: true, inApps: false, atLogin: false, check: false, dontAsk: false};
  assert.strictEqual(placement.offerMove(base), true);
  for (const against of [{platform: 'win32'}, {packaged: false}, {inApps: true}, {atLogin: true}, {check: true}, {dontAsk: true}])
    assert.strictEqual(placement.offerMove({...base, ...against}), false, JSON.stringify(against));
});

test('stable: автозапуск — только из устойчивого места', () => {
  const dl = '/Users/a/Downloads/SEL.app/Contents/MacOS/SEL';
  assert.strictEqual(placement.stable({platform: 'win32', inApps: false, dontAsk: false, execPath: dl}), true);
  assert.strictEqual(placement.stable({platform: 'darwin', inApps: true, dontAsk: false, execPath: '/Applications/SEL.app/Contents/MacOS/SEL'}), true);
  assert.strictEqual(placement.stable({platform: 'darwin', inApps: false, dontAsk: true, execPath: '/Volumes/SEL/SEL.app/Contents/MacOS/SEL'}), false);
  assert.strictEqual(placement.stable({platform: 'darwin', inApps: false, dontAsk: true, execPath: dl}), true);
  assert.strictEqual(placement.stable({platform: 'darwin', inApps: false, dontAsk: false, execPath: dl}), false);
});

test('loginAtStart: впервые — включить, включённый — записать заново (Mac после переезда, новый exe Windows); выключенный и временное место — нет', () => {
  assert.strictEqual(placement.loginAtStart({on: undefined, stable: true}), true);
  assert.strictEqual(placement.loginAtStart({on: true, stable: true}), true);   // Mac: был в «Загрузках», теперь в «Программах»
  assert.strictEqual(placement.loginAtStart({on: false, stable: true}), false);
  assert.strictEqual(placement.loginAtStart({on: true, stable: false}), false);  // Mac: всё ещё из образа диска / «Загрузок»
  assert.strictEqual(placement.loginAtStart({on: undefined, stable: false}), false);
  // Windows место всегда устойчиво: включённый переводится на новый exe, как раньше
  const win = placement.stable({platform: 'win32', inApps: false, dontAsk: false, execPath: 'C:\\Users\\a\\Downloads\\SEL.exe'});
  assert.strictEqual(placement.loginAtStart({on: true, stable: win}), true);
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8')
    .includes('if (LOGIN_OK && placement.loginAtStart({on: loginCfg, stable: stablePlace})) saveLogin(true);'));
});

test('newer: версия в «Программах» строго новее нашей', () => {
  assert.strictEqual(placement.newer('2.6.0', '2.5.0'), true);
  assert.strictEqual(placement.newer('2.5.0', '2.5.0'), false);
  assert.strictEqual(placement.newer('2.4.1', '2.5.0'), false);
  assert.strictEqual(placement.newer(null, '2.5.0'), false);
});

test('bundleInfo: id и версия из Info.plist, нет файла — null', {skip: process.platform !== 'darwin'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-placement-'));
  try {
    const app = path.join(dir, 'X.app');
    fs.mkdirSync(path.join(app, 'Contents'), {recursive: true});
    fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'),
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
      '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>local.health.app</string>' +
      '<key>CFBundleShortVersionString</key><string>2.6.0</string></dict></plist>\n');
    assert.deepStrictEqual(placement.bundleInfo(app), {id: 'local.health.app', version: '2.6.0'});
    assert.deepStrictEqual(placement.bundleInfo(path.join(dir, 'Нет.app')), {id: null, version: null});
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('conflictText: молча заменяем только свою SEL той же или старшей версии', () => {
  const mine = {id: 'local.health.app', version: '2.5.0'};
  assert.strictEqual(placement.conflictText({id: 'local.health.app', version: '2.5.0'}, mine), null);
  assert.strictEqual(placement.conflictText({id: 'local.health.app', version: '2.4.1'}, mine), null);
  assert.match(placement.conflictText({id: 'local.health.app', version: '2.6.0'}, mine), /новее \(2\.6\.0\)/);
  assert.match(placement.conflictText({id: 'com.other.sel', version: '1.0.0'}, mine), /другая программа/);
  assert.match(placement.conflictText({id: null, version: null}, mine), /другая программа/, 'Info.plist не читается — не наша наверняка');
  assert.match(placement.conflictText({id: 'local.health.app', version: null}, mine), /версию не прочитать/);
});
