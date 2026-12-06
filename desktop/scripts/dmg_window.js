// После electron-builder (только Mac, из npm run dist:mac): размер окна dmg — package.json → build.dmg.window (660×420).
// electron-builder при картинке фона ставит окно по её размеру, а dmg.window не применяет. Фон у нас с запасом (760×520):
// macOS 26 рисует окно образа больше заданного — без запаса справа и снизу белые полосы (build/dmg/background.html).
// Как: dmg → копия для записи → в .DS_Store строка WindowBounds «{{x, y}, {w, h}}» меняется на ту же длину (смещения
// в .DS_Store не сдвигаются) → обратно в сжатый dmg на место прежнего. HEALTH_BUILD_DIR — другая папка сборки (тесты).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const BOUNDS = /\{\{(-?\d+), (-?\d+)\}, \{(\d+), (\d+)\}\}/g;

/** .DS_Store (Buffer) с окном width×height на прежнем месте; строка той же длины, иначе ошибка. */
function patchBounds(buf, {width, height}) {
  const s = buf.toString('latin1');
  const all = [...s.matchAll(BOUNDS)];
  if (all.length !== 1) throw new Error(`в .DS_Store ${all.length} строк WindowBounds, нужна одна`);
  const [old, x, y] = all[0];
  const next = `{{${x}, ${y}}, {${width}, ${height}}}`;
  if (next.length !== old.length) throw new Error(`WindowBounds ${old} → ${next}: другая длина, .DS_Store сломается`);
  return Buffer.from(s.slice(0, all[0].index) + next + s.slice(all[0].index + old.length), 'latin1');
}

function hdiutil(...args) { return execFileSync('hdiutil', args, {encoding: 'utf8'}); }

/** Поставить окно dmg (путь file) размером win {width, height}. */
function fix(file, win) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-dmgwin-'));
  let mounted = false;
  try {
    const rw = path.join(tmp, 'rw.dmg'), mnt = path.join(tmp, 'm'), out = path.join(tmp, 'out.dmg');
    hdiutil('convert', file, '-quiet', '-format', 'UDRW', '-o', rw);
    fs.mkdirSync(mnt);
    hdiutil('attach', rw, '-quiet', '-nobrowse', '-noautoopen', '-noverify', '-mountpoint', mnt);
    mounted = true;
    try {
      const ds = path.join(mnt, '.DS_Store');
      fs.writeFileSync(ds, patchBounds(fs.readFileSync(ds), win));
    } finally {
      try { hdiutil('detach', mnt, '-quiet'); } catch (e) { hdiutil('detach', mnt, '-quiet', '-force'); }
      mounted = false;
    }
    hdiutil('convert', rw, '-quiet', '-format', 'UDZO', '-imagekey', 'zlib-level=9', '-o', out);
    fs.copyFileSync(out, file);
  } finally {                                  // образ не отключился — папку не удаляем (внутри подключённый том)
    if (mounted) console.error(`образ остался подключён: ${path.join(tmp, 'm')} — отключите и удалите ${tmp} вручную`);
    else fs.rmSync(tmp, {recursive: true, force: true});
  }
}

module.exports = {patchBounds, fix};

if (require.main === module) {
  const pkg = require('../package.json');
  const dir = process.env.HEALTH_BUILD_DIR || path.join(os.homedir(), 'Library', 'Caches', 'sleep-eat-lift-build');
  const file = path.join(dir, `SEL-${pkg.version}-mac.dmg`);
  fix(file, pkg.build.dmg.window);
  console.log(`окно dmg → ${pkg.build.dmg.window.width}×${pkg.build.dmg.window.height}: ${path.basename(file)}`);
}
