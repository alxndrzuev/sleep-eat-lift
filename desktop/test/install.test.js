// Установка сборки (scripts/install.js) во временные папки: старое приложение заменяется целиком сборкой из dmg в dist/<версия>/ (dist/dev/),
// прежнее «Здоровье.app» удаляется; нет сборки — ошибка, установленное не трогается. Закрытие и запуск окна здесь выключены.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'install.js');
const VERSION = require('../package.json').version;
const FOLDER = require('../scripts/dist').target(fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8'), VERSION).folder;

const plist = id => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n` +
  `<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>\n`;

function dirs(ids = {SEL: 'local.health.app', 'Здоровье': 'local.health.app'}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-inst-'));
  const dist = path.join(root, 'dist'), apps = path.join(root, 'Applications');
  fs.mkdirSync(dist);
  for (const n of ['SEL', 'Здоровье']) {                             // установленное SEL и прежнее «Здоровье»
    fs.mkdirSync(path.join(apps, n + '.app', 'Contents'), {recursive: true});
    fs.writeFileSync(path.join(apps, n + '.app', 'Contents', 'old.txt'), 'old');
    fs.writeFileSync(path.join(apps, n + '.app', 'Contents', 'Info.plist'), plist(ids[n]));
  }
  const run = () => spawnSync(process.execPath, [SCRIPT], {encoding: 'utf8',
    env: Object.assign({}, process.env, {HEALTH_INSTALL_DIR: apps, HEALTH_DIST_DIR: dist, HEALTH_NO_LAUNCH: '1', TMPDIR: root})});
  return {root, dist, apps, run};
}

function dmgApp(dist, file) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'health-src-'));
  fs.mkdirSync(path.join(src, 'SEL.app', 'Contents'), {recursive: true});
  fs.writeFileSync(path.join(src, 'SEL.app', 'Contents', file), file);
  fs.mkdirSync(path.join(dist, FOLDER), {recursive: true});
  execFileSync('hdiutil', ['create', '-quiet', '-srcfolder', src, '-volname', 'SEL', '-format', 'UDZO',
    path.join(dist, FOLDER, `SEL-${VERSION}-mac.dmg`)]);
  fs.rmSync(src, {recursive: true, force: true});
}

test('replaces installed app from the dmg', {skip: process.platform !== 'darwin'}, () => {
  const {dist, apps, run} = dirs();
  dmgApp(dist, 'new.txt');
  const r = run();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(fs.readdirSync(path.join(apps, 'SEL.app', 'Contents')), ['new.txt']);
  assert.ok(!fs.existsSync(path.join(apps, 'Здоровье.app')), 'прежнее «Здоровье.app» удалено');
});

test('dmg is detached after install', {skip: process.platform !== 'darwin'}, () => {
  const {root, dist, run} = dirs();
  dmgApp(dist, 'new.txt');
  const r = run();
  assert.strictEqual(r.status, 0, r.stderr);
  const info = execFileSync('hdiutil', ['info'], {encoding: 'utf8'});
  // TMPDIR = папка теста: и dmg, и точка монтирования — в ней; после установки том отмонтирован
  for (const p of [root, fs.realpathSync(root)]) assert.ok(!info.includes(p), `том из ${p} отмонтирован`);
});

test('no build — error, installed app untouched', {skip: process.platform !== 'darwin'}, () => {
  const {apps, run} = dirs();
  const r = run();
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /npm run dist:mac/);
  assert.ok(fs.existsSync(path.join(apps, 'SEL.app', 'Contents', 'old.txt')));
  assert.ok(fs.existsSync(path.join(apps, 'Здоровье.app', 'Contents', 'old.txt')));
});

test('someone else\'s apps by the same names are not removed', {skip: process.platform !== 'darwin'}, () => {
  let {dist, apps, run} = dirs({SEL: 'local.health.app', 'Здоровье': 'org.example.zdorovie'});
  dmgApp(dist, 'new.txt');
  let r = run();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(apps, 'Здоровье.app', 'Contents', 'old.txt')), 'чужое «Здоровье.app» на месте');
  ({dist, apps, run} = dirs({SEL: 'org.example.sel', 'Здоровье': 'local.health.app'}));
  dmgApp(dist, 'new.txt');
  r = run();
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /другое приложение/);
  assert.ok(fs.existsSync(path.join(apps, 'SEL.app', 'Contents', 'old.txt')), 'чужое SEL.app не заменено');
  assert.deepStrictEqual(fs.readdirSync(apps).sort(), ['SEL.app', 'Здоровье.app'], 'без временных копий');
});

test('SEL.app whose Info.plist cannot be read is not replaced', {skip: process.platform !== 'darwin'}, () => {
  const {dist, apps, run} = dirs();
  fs.rmSync(path.join(apps, 'SEL.app', 'Contents', 'Info.plist'));
  dmgApp(dist, 'new.txt');
  const r = run();
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /не читается/);
  assert.ok(fs.existsSync(path.join(apps, 'SEL.app', 'Contents', 'old.txt')));
});
