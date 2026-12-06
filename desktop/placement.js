// Где живёт SEL: предложить ли переехать в «Программы», годится ли путь для автозапуска, какая версия установлена.
// Чистые решения — main.js собирает флаги и вызывает их.
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {cmp} = require('./changelog');

/** Путь временный: образ диска (/Volumes/…) или «карантинная» копия macOS (AppTranslocation) — после перезагрузки исчезнет. */
const transient = execPath => /^\/Volumes\//.test(execPath) || execPath.includes('/AppTranslocation/');

/** Предложить переезд в «Программы»: только Mac, собранное приложение, не там, не при входе в систему, не проверка, не «больше не спрашивать». */
const offerMove = ({platform, packaged, inApps, atLogin, check, dontAsk}) =>
  platform === 'darwin' && !!packaged && !inApps && !atLogin && !check && !dontAsk;

/** Путь устойчив — можно включать автозапуск: не Mac — всегда; Mac — в «Программах» или осознанно оставлено не во временном месте. */
const stable = ({platform, inApps, dontAsk, execPath}) =>
  platform !== 'darwin' || !!inApps || (!!dontAsk && !transient(execPath));

/** Версия в «Программах» строго новее нашей (нет установленной — нет). */
const newer = (installed, mine) => !!installed && cmp(installed, mine) > 0;

/** CFBundleShortVersionString из Contents/Info.plist приложения; нет файла или не читается — null. */
function bundleVersion(appPath) {
  try {
    const v = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-',
      path.join(appPath, 'Contents', 'Info.plist')], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
    return v || null;
  } catch { return null; }
}

module.exports = {transient, offerMove, stable, newer, bundleVersion};
