// Трей (значок в строке меню Mac / у часов Windows): шаблон меню и его подписи, автозапуск при входе в систему,
// «запущены при входе — без окна», «пора обновить данные при открытии окна». Только чистые функции — Electron связывает
// main.js (тест — test/tray.test.js).

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Локальная дата ГГГГ-ММ-ДД → «сегодня» / «вчера» / «3 дек». */
function dayText(dateStr, now) {
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (dateStr === ymd(now)) return 'сегодня';
  if (dateStr === ymd(y)) return 'вчера';
  const [Y, M, D] = dateStr.split('-').map(Number);
  return new Date(Y, M - 1, D).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'}).replace('.', '');
}

/** Последнее время обновления (ISO) среди подключённых сервисов или null. */
function lastUpdate(status) {
  return Object.values(status.services || {}).filter(v => v.connected).map(v => v.lastUpdate).filter(Boolean).sort().pop() || null;
}

/** Строка о данных: обновляю / ошибка / когда обновлено / не обновлялось. */
function updatedText(status, now) {
  if (status.updating) return 'Обновляю данные…';
  if (Object.values(status.services || {}).some(v => v.connected && v.lastError)) return 'Ошибка обновления — откройте SEL';
  const last = lastUpdate(status);
  if (!last) return 'Данные ещё не обновлялись';
  const d = new Date(last);
  return `Обновлено ${dayText(ymd(d), now)} в ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Данные не обновлялись или обновлены больше maxMs назад. */
function needsUpdate(lastIso, now, maxMs = 3600000) {
  return !lastIso || now - new Date(lastIso) > maxMs;
}

const SCALE_STATE = {on: 'слушают', off: 'Bluetooth выключен', unauthorized: 'нет разрешения на Bluetooth',
                     unsupported: 'Bluetooth недоступен', stopped: 'перезапускаются', missing: 'нет слушателя'};

/** Строка фоновой задачи «Весы» из scaleInfo() main.js; весов нет или выключены — null. */
function scaleTask(info, now) {
  if (!info || !info.available || !info.enabled) return null;
  let label = 'Весы: ' + (SCALE_STATE[info.state] || 'запускаются');
  if (info.last) label += ` · ${Number(info.last.kg).toLocaleString('ru-RU', {minimumFractionDigits: 1, maximumFractionDigits: 1})} кг, ` +
    dayText(info.last.date, now);
  return {label};
}

/** Открываем окно: обновить данные, если окно было спрятано (не перезагружать открытую страницу) и данные старше часа.
 *  last — функция: время последнего обновления читается с диска, только когда остальное уже позволяет обновить. */
function updateOnShow({wasHidden, data, firstRun, busy, removing, last, now}) {
  return !!(wasHidden && data && !firstRun && !busy && !removing && needsUpdate(last(), now));
}

/** Аргументы app.relaunch: те же, что у этого запуска, но без --hidden (иначе после перезапуска окна не будет). */
function relaunchArgs(argv) {
  return argv.slice(1).filter(a => a !== '--hidden');
}

/** Шаблон меню трея для Menu.buildFromTemplate. */
function menu({updated, updating, tasks, login}, {open, update, toggleLogin, quit}) {
  const sep = {type: 'separator'};
  return [
    {label: 'Открыть SEL', click: open}, sep,
    {label: updated, enabled: false},
    {label: 'Обновить данные', enabled: !updating, click: update},
    ...(tasks.length ? [sep, ...tasks.map(t => ({label: t.label, enabled: false}))] : []), sep,
    ...(login.available ? [{label: 'Запускать при входе в систему', type: 'checkbox', checked: !!login.on, click: toggleLogin}] : []),
    {label: 'Выйти из SEL', click: quit},
  ];
}

/** Аргумент app.setLoginItemSettings. Windows: portable-exe — путь самого exe (не временной папки), --hidden — без окна. */
function loginOptions({platform, on, exe}) {
  return platform === 'win32' ? {openAtLogin: !!on, path: exe, args: ['--hidden']} : {openAtLogin: !!on};
}

/** Запущены автоматически при входе в систему — стартовать без окна. */
function startedAtLogin({platform, argv, wasOpenedAtLogin}) {
  return platform === 'win32' ? (argv || []).includes('--hidden') : !!wasOpenedAtLogin;
}

module.exports = {updatedText, lastUpdate, needsUpdate, updateOnShow, relaunchArgs, scaleTask, menu, loginOptions, startedAtLogin};
