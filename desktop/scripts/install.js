// Свежую сборку — в /Applications и открыть для проверки: npm run app:mac (= dist:mac + этот скрипт).
// Запущенное SEL (любая копия, по bundle id — и прежнее «Здоровье») закрывается, старое приложение заменяется сборкой из dist/<версия>/ (или dist/dev/)
// под этот Mac; прежнее «Здоровье.app» (так приложение называлось до SEL) удаляется.
// HEALTH_INSTALL_DIR / HEALTH_DIST_DIR — другие папки, HEALTH_NO_LAUNCH=1 — не закрывать и не открывать (тесты).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const NAME = 'SEL', OLD = 'Здоровье', ID = 'local.health.app';
const DEST = process.env.HEALTH_INSTALL_DIR || '/Applications';
const DIST = process.env.HEALTH_DIST_DIR || path.join(__dirname, '..', '..', 'dist');
const LAUNCH = process.env.HEALTH_NO_LAUNCH !== '1';
const VERSION = require('../package.json').version;
const FOLDER = require('./dist').target(fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8'), VERSION).folder;
const ZIP = path.join(DIST, FOLDER, `${NAME}-${VERSION}-mac-${os.arch() === 'arm64' ? 'arm64' : 'x64'}.zip`);
const APP = path.join(DEST, NAME + '.app');
const fail = msg => { console.error(msg); process.exit(1); };
const osa = s => spawnSync('osascript', ['-e', s], {encoding: 'utf8'}).stdout.trim();
const running = () => osa(`application id "${ID}" is running`) === 'true';
/** Bundle id приложения по его Info.plist, нет или не читается — null. */
const bundleId = app => {
  const r = spawnSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')], {encoding: 'utf8'});
  return r.status === 0 ? r.stdout.trim() : null;
};

if (!fs.existsSync(ZIP)) fail(`Нет сборки ${ZIP} — сначала npm run dist:mac`);
if (fs.existsSync(APP)) {                                   // заменяем только SEL: чужое или нечитаемое — не трогаем
  const other = bundleId(APP);
  if (other !== ID) fail(`${APP} — ${other ? `другое приложение (${other})` : 'не читается (нет Info.plist)'}, не SEL: уберите или переименуйте его сами`);
}

if (LAUNCH && running()) {                                   // закрыть старое: вежливо, через 10 с — принудительно
  osa(`tell application id "${ID}" to quit`);
  for (let i = 0; i < 40 && running(); i++) spawnSync('sleep', ['0.25']);
  if (running()) for (const n of [NAME, OLD]) spawnSync('pkill', ['-f', `${n}.app/Contents/MacOS/`]);
  console.log('Старое окно закрыто');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'health-install-'));
try {
  execFileSync('ditto', ['-x', '-k', ZIP, tmp]);
  if (!fs.existsSync(path.join(tmp, NAME + '.app'))) fail(`В ${path.basename(ZIP)} нет ${NAME}.app`);
  // новое — сначала копией рядом; рабочее приложение убирается, только когда копия готова (кончилось место — старое на месте)
  const next = `${APP}.new-${process.pid}`, prev = `${APP}.old-${process.pid}`;
  try {
    execFileSync('ditto', [path.join(tmp, NAME + '.app'), next]);
    if (fs.existsSync(APP)) fs.renameSync(APP, prev);
    try { fs.renameSync(next, APP); } catch (e) { if (fs.existsSync(prev)) fs.renameSync(prev, APP); throw e; }
    fs.rmSync(prev, {recursive: true, force: true});
  } finally { fs.rmSync(next, {recursive: true, force: true}); }
} finally { fs.rmSync(tmp, {recursive: true, force: true}); }
console.log(`Установлено: ${APP} (${VERSION})`);
const oldApp = path.join(DEST, OLD + '.app');
if (fs.existsSync(oldApp)) {
  if (bundleId(oldApp) === ID) { fs.rmSync(oldApp, {recursive: true, force: true}); console.log(`Удалено прежнее ${OLD}.app`); }
  else console.log(`${OLD}.app — не прежняя версия SEL (другой bundle id), не трогаю`);
}

if (LAUNCH) { execFileSync('open', [APP]); console.log('Открыто — проверяйте'); }
