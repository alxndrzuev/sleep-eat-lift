// После сборки: универсальный dmg (Mac) и portable .exe (Windows) из папки сборки (вне «Документов» — там macOS вешает на файлы атрибуты,
// и codesign падает) → dist/<версия>/ вместе с release-notes.md; проверочная сборка (есть «Не выпущено») → dist/dev/ (scripts/dist.js).
// Платформа — аргумент (mac | win): берутся только её файлы. Чтобы рядом с новыми заметками не осталась сборка другой
// платформы от прежнего кода, в папке — build.json {платформа: код, из которого собрана} (коммит; с незакоммиченными
// правками — уникальная метка): сборка другой платформы от другого кода убирается.
// HEALTH_BUILD_DIR / HEALTH_DIST_DIR — другие папки, HEALTH_BUILD_CODE — метка кода (тесты).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const dist = require('./dist');

const HERE = path.join(__dirname, '..');
const OUT = process.env.HEALTH_BUILD_DIR || path.join(os.homedir(), 'Library', 'Caches', 'sleep-eat-lift-build');
const DIST = process.env.HEALTH_DIST_DIR || path.join(HERE, '..', 'dist');
const VERSION = require('../package.json').version;
const PLATFORM = process.argv[2];
const OF = {mac: f => /-mac\.dmg$/.test(f), win: f => /-win-[^.]+\.exe$/.test(f)};
// подсказка «Если SEL не открывается» для Windows — рядом с exe, отправлять вместе (у Mac она внутри dmg); рисует scripts/dmg_art.js
const HELP = {win: 'Если SEL не открывается (Windows).png'};
if (!OF[PLATFORM]) { console.error('Использование: node scripts/collect.js mac|win'); process.exit(1); }
const t = dist.target(fs.readFileSync(path.join(HERE, 'CHANGELOG.md'), 'utf8'), VERSION);
const dir = path.join(DIST, t.folder);

/** Из какого кода собрано: коммит; есть незакоммиченные правки — метка, которая ни с чем не совпадёт. */
function code() {
  if (process.env.HEALTH_BUILD_CODE) return process.env.HEALTH_BUILD_CODE;
  const g = (...a) => execFileSync('git', a, {cwd: path.join(HERE, '..'), encoding: 'utf8'}).trim();
  try { const h = g('rev-parse', 'HEAD'); return g('status', '--porcelain', '--', 'desktop', 'portal') ? `${h}+${Date.now()}` : h; }
  catch (e) { return `?${Date.now()}`; }
}

fs.mkdirSync(dir, {recursive: true});
const mine = f => /\.(dmg|exe)$/.test(f) && f.includes(`-${VERSION}-`);
if (t.folder === 'dev') {                                    // в dev — только сборки текущей версии
  for (const f of fs.readdirSync(dir)) if (/\.(dmg|exe)$/.test(f) && !mine(f)) fs.rmSync(path.join(dir, f));
} else fs.rmSync(path.join(DIST, 'dev'), {recursive: true, force: true});   // выпустили — проверочная сборка больше не нужна
if (PLATFORM === 'mac')                                      // zip под каждый Mac — прежний формат (до dmg), рядом с dmg не нужен
  for (const f of fs.readdirSync(dir)) if (/-mac-[^.]+\.zip$/.test(f) && f.includes(`-${VERSION}-`)) fs.rmSync(path.join(dir, f));
const stampFile = path.join(dir, 'build.json'), now = code();
let stamp = {};
try { stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8')); } catch (e) { /* первая сборка */ }
for (const [p, of] of Object.entries(OF)) {
  if (p === PLATFORM || stamp[p] === now) continue;
  for (const f of fs.readdirSync(dir).filter(f => mine(f) && of(f))) {
    fs.rmSync(path.join(dir, f));
    console.log(`× dist/${t.folder}/${f} — собрана из прежнего кода; нужна — соберите заново`);
  }
  if (HELP[p]) fs.rmSync(path.join(dir, HELP[p]), {force: true});
  delete stamp[p];
}
fs.writeFileSync(path.join(dir, dist.NOTES), dist.notes(t));
for (const f of fs.readdirSync(OUT).filter(f => mine(f) && OF[PLATFORM](f))) {
  fs.copyFileSync(path.join(OUT, f), path.join(dir, f));
  console.log(`→ dist/${t.folder}/${f} (${Math.round(fs.statSync(path.join(dir, f)).size / 1048576)} МБ)`);
}
if (HELP[PLATFORM]) {
  fs.copyFileSync(path.join(HERE, 'build', HELP[PLATFORM]), path.join(dir, HELP[PLATFORM]));
  console.log(`→ dist/${t.folder}/${HELP[PLATFORM]}`);
}
stamp[PLATFORM] = now;
fs.writeFileSync(stampFile, JSON.stringify(stamp, null, 1) + '\n');
console.log(`→ dist/${t.folder}/${dist.NOTES}`);
