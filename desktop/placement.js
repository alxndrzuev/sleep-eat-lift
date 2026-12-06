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

/** При запуске записать автозапуск (saveLogin(true)) — только с устойчивого места: впервые (on не задан) — включить;
 *  включён (on === true) — записать заново нынешний путь (Windows: у новой версии другой exe; Mac: SEL переехала из
 *  «Загрузок» в «Программы»). Выключенный пользователем (false) не трогаем. */
const loginAtStart = ({on, stable: ok}) => !!ok && (on === undefined || on === true);

/** Версия в «Программах» строго новее нашей (нет установленной — нет). */
const newer = (installed, mine) => !!installed && cmp(installed, mine) > 0;

/** Из Contents/Info.plist приложения: {id: CFBundleIdentifier, version: CFBundleShortVersionString}; что не читается — null. */
function bundleInfo(appPath) {
  const get = key => {
    try {
      return execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')],
        {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim() || null;
    } catch { return null; }
  };
  return {id: get('CFBundleIdentifier'), version: get('CFBundleShortVersionString')};
}

/** Переезд в «Программы», а там уже есть SEL.app (installed — bundleInfo): null — заменить молча (наша же, той же
 *  или старшей версии), иначе вопрос «заменить?» — чужая программа с тем же именем, версия не читается, там новее. */
function conflictText(installed, mine) {
  if (!installed.id || installed.id !== mine.id) return 'В „Программах“ уже есть другая программа с именем SEL. Заменить её?';
  if (!installed.version) return 'В „Программах“ уже есть SEL, но её версию не прочитать. Заменить её этой (' + mine.version + ')?';
  if (newer(installed.version, mine.version))
    return `В „Программах“ SEL новее (${installed.version}). Заменить её этой (${mine.version})?`;
  return null;
}

module.exports = {transient, offerMove, stable, loginAtStart, newer, bundleInfo, conflictText};
