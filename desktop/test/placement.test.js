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

test('newer: версия в «Программах» строго новее нашей', () => {
  assert.strictEqual(placement.newer('2.6.0', '2.5.0'), true);
  assert.strictEqual(placement.newer('2.5.0', '2.5.0'), false);
  assert.strictEqual(placement.newer('2.4.1', '2.5.0'), false);
  assert.strictEqual(placement.newer(null, '2.5.0'), false);
});

test('bundleVersion: версия из Info.plist, нет файла — null', {skip: process.platform !== 'darwin'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-placement-'));
  try {
    const app = path.join(dir, 'X.app');
    fs.mkdirSync(path.join(app, 'Contents'), {recursive: true});
    fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'),
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
      '<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>2.6.0</string></dict></plist>\n');
    assert.strictEqual(placement.bundleVersion(app), '2.6.0');
    assert.strictEqual(placement.bundleVersion(path.join(dir, 'Нет.app')), null);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
