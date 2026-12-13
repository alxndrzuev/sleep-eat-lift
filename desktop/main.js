// Приложение SEL (sleep · eat · lift; раньше — «Здоровье»): одно окно с порталом. Страницы — из приложения (portal/), данные пользователя —
// «Документы/SEL/data» (CSV, ключи доступа, фото). Протокол app://h/ отдаёт только разрешённое (protocol.js);
// data.js для страниц собирается из CSV при каждом открытии страницы (store.dataJs), на диск не пишется.
// HEALTH_DOCUMENTS — другая папка «Документы» (проверки); HEALTH_SMOKE=1 — загрузить страницу, вывести меню и выйти;
// HEALTH_CONNECT=fatsecret|whoop — сразу открыть вход сервиса (проверка до появления «Настроек»);
// HEALTH_WHATSNEW=<версия> — показать окно «Что нового», как будто последней была эта версия (настройки не трогаются).
// Журнал работы (log.js) — в папке logs рядом с папкой данных: запуск, профили, входы, обновления, ошибки окна и программы.
const {app, BrowserWindow, protocol, net, shell, ipcMain, dialog, Menu, Tray, nativeImage, ShareMenu, session} = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const store = require('./store');
const {resolve, inside, isDataJs, isPhotosIndex, CSP} = require('./protocol');
const oauthwin = require('./oauthwin');
const fatsecret = require('./fatsecret');
const whoop = require('./whoop');
const {appKey} = require('./keys');
const updaterLib = require('./updater');
const settings = require('./settings');
const photosfs = require('./photosfs');
const datadir = require('./datadir');
const placement = require('./placement');
const profiles = require('./profiles');
const alcohol = require('./alcohol');
const secretsFile = require('./secrets');
const whatsnew = require('./whatsnew');
const menu = require('./menu');
const logLib = require('./log');
const scale = require('./scale');
const scalectl = require('./scalectl');
const trayLib = require('./tray');
const share = require('./share');

const log = logLib.create();                     // до выбора папки данных строки ждут в памяти (log.setDir)
process.on('uncaughtExceptionMonitor', e => log.crash('необработанная ошибка', e));
process.on('unhandledRejection', e => { console.error(e); log.crash('необработанная ошибка (promise)', e); });

protocol.registerSchemesAsPrivileged([{scheme: 'app', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);

// одна SEL: второй запуск (Windows — второй exe; на Mac так бывает при запуске из терминала) показывает окно первой.
// Проверочные запуски (HEALTH_DOCUMENTS, HEALTH_SMOKE) работают рядом с установленной SEL
if (!process.env.HEALTH_DOCUMENTS && !process.env.HEALTH_SMOKE && !app.requestSingleInstanceLock()) app.exit(0);

const PORTAL = app.isPackaged ? path.join(process.resourcesPath, 'portal') : path.join(__dirname, '..', 'portal');
// раньше приложение называлось «Здоровье» — перенести его настройки (проверочный запуск настройки не трогает)
if (!process.env.HEALTH_DOCUMENTS) datadir.migrate(path.join(app.getPath('appData'), datadir.OLD_NAME), app.getPath('userData'));
// папка данных (корень с profiles/): HEALTH_DOCUMENTS (проверки) или выбор пользователя, запомненный в userData/config.json;
// DATA — папка текущего профиля (profiles/<id>/): весь прежний код работает с ней, как раньше с корнем
const TEST = !!process.env.HEALTH_DOCUMENTS;                    // проверочный запуск — настройки приложения не трогаем
let ROOT = TEST ? store.dataDir(process.env.HEALTH_DOCUMENTS) : null;
let DATA = null, PROFILE = null;
let profileEpoch = 0;    // меняется и при возврате к прежнему профилю
let firstRun = null;                             // экран имени профиля: 'migrate' (данные 1.x), 'new', 'adopt' (старое в корне)
let signingIn = 0;                               // идёт вход в FatSecret или Whoop (окно и обмен кодом) — профиль не переключаем
let removing = false;                            // профиль уезжает в Корзину — не обновлять и не переключать
const firstOpen = profiles.firstOpen();          // данные профиля обновляем при первом открытии за запуск, не при каждом переключении
const secretsDir = () => path.join(DATA, 'secrets');
const START = 'app://h/portal/' + (process.env.HEALTH_PAGE || 'dashboard.html');
let win = null;
let news = null;                                 // «Что нового» на этот запуск (whatsnew.js)
// фон: закрытое окно прячется в трей (tray.js), SEL работает дальше; выход — «Выйти из SEL», ⌘Q, установщик, выход из системы
let tray = null, quitting = false, HIDDEN = false, readyAt = 0;   // HIDDEN — запущены при входе в систему: стартуем без окна
const MAC = process.platform === 'darwin';
// автозапуск — только у собранного приложения (иначе при входе запустится голый Electron) и не в проверках
const LOGIN_OK = app.isPackaged && !TEST && !process.env.HEALTH_SMOKE && ['darwin', 'win32'].includes(process.platform);

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- ключи доступа пользователя ----------
const userKey = name => store.readJson(path.join(secretsDir(), `${name}.json`));
/** Токены сервисов (остальные поля файла не трогаем — см. secrets.js). Сохранение берётся в начале входа или обновления
 *  (keys.saver): после «Отключить» (keys.clear) запоздавший ответ сервиса токены не вернёт. */
const keys = secretsFile.keeper(name => path.join(secretsDir(), `${name}.json`));

// ---------- сервисы ----------
const services = {
  fatsecret: {
    connected: () => !!userKey('fatsecret').access_token,
    update: (dir, first) => fatsecret.update({dir, app: appKey('fatsecret', {packaged: app.isPackaged}), user: userKey('fatsecret'),
      months: updaterLib.fatsecretRange(first ? null : updaterLib.since(dir, 'fatsecret'), new Date()), today: new Date()}),   // пропуски догружаются; продукты — последние 7 дней
  },
  whoop: {
    connected: () => !!userKey('whoop').refresh_token,
    update: async (dir, first) => {
      const r = await whoop.update({dir, app: appKey('whoop', {packaged: app.isPackaged}), user: userKey('whoop'),
        days: updaterLib.whoopDays(first ? null : updaterLib.since(dir, 'whoop'), new Date()), saveUser: keys.saver('whoop')});
      if (r.ok) alcohol.mark(dir, {from: alcohol.fromDate(today())});   // ночи «похоже на алкоголь» за последние 30 дней
      return r;
    },
  },
};
let updater = updaterLib.create(services, undefined, log);

const login = opts => oauthwin.open(opts);
const signingTo = new Set();                     // сервисы, вход в которые идёт: второй вход в тот же — отказ (общие pending и окно)
/** Пока идёт вход (окно, обмен кодом, первая загрузка), профиль не переключается: токены и данные легли бы в другой. */
async function signIn(fn) {
  signingIn++;
  try { return await fn(); } finally { signingIn--; }
}

/** Подключить сервис: окно входа → ключ доступа → загрузка за год. → {ok} | {ok: false, cancelled} | {ok: false, error}. */
const pending = {};
async function connect(name) {
  try {
    if (name === 'fatsecret') {
      const key = appKey('fatsecret', {packaged: app.isPackaged});
      if (!key) return {ok: false, error: 'В приложении нет ключа FatSecret'};
      let cb = fatsecret.CALLBACK, t;
      try { t = await fatsecret.requestToken(key, cb); }
      catch (e) { if (e.kind !== 'api') throw e; cb = 'oob'; t = await fatsecret.requestToken(key, 'oob'); }
      pending.fatsecret = Object.assign(t, {oob: cb === 'oob'});
      pushStatus();                                                   // «Настройки» сразу покажут поле кода (oob)
      const back = await login({url: fatsecret.authorizeUrl(t.token), callbackPrefix: fatsecret.CALLBACK,
                                partition: 'fatsecret-login', parent: win, title: 'Вход в FatSecret'});
      if (cb === 'oob') return {ok: false, oob: true};                 // код вводится на «Настройках»
      if (!back) { delete pending.fatsecret; return {ok: false, cancelled: true}; }
      return await finishFatSecret(back.searchParams.get('oauth_verifier'), back.searchParams.get('oauth_token'));
    }
    if (name === 'whoop') {
      const key = appKey('whoop', {packaged: app.isPackaged});
      if (!key) return {ok: false, error: 'В этой сборке нет ключа Whoop'};
      const state = whoop.newState(), save = keys.saver('whoop');
      const back = await login({url: whoop.authUrl(key, state), callbackPrefix: key.redirect_uri || whoop.CALLBACK,
                                partition: 'whoop-login', parent: win, title: 'Вход в Whoop'});
      if (!back) return {ok: false, cancelled: true};
      const user = await whoop.exchange(key, whoop.codeFrom(back, state), {fetch: globalThis.fetch});
      if (!save(user)) return {ok: false, cancelled: true};             // пока шёл вход, нажали «Отключить»
      const r = await updateAll('whoop');
      return {ok: true, update: r.whoop};
    }
    return {ok: false, error: `Неизвестный сервис: ${name}`};
  } catch (e) { return {ok: false, error: e.message}; }
}

/** Ключи по коду. token — вход в окне SEL вернулся на адрес возврата (код от FatSecret); без token — код ввели руками:
 *  к входу «по коду» в окне SEL, потом к ссылке профиля для другого человека (fatsecret.exchangeCode). Подключено —
 *  ссылка профиля больше не нужна (и её секрет). */
async function finishFatSecret(verifier, token) {
  const dir = DATA, save = keys.saver('fatsecret'), key = appKey('fatsecret', {packaged: app.isPackaged}), p = pending.fatsecret;
  if (!key) return {ok: false, error: 'В приложении нет ключа FatSecret'};
  const stale = {ok: false, error: 'Вход устарел — нажмите «Подключить» ещё раз'};
  let via = 'window', user;
  if (token) {
    if (!p || token !== p.token) return stale;
    user = await fatsecret.accessToken(key, p.token, p.secret, verifier);
  } else {
    const l = fatsecret.link.read(dir);
    const sources = [p && p.oob && {via: 'window', t: p}, l && {via: 'link', t: l}].filter(Boolean);
    if (!sources.length) return stale;
    ({via, user} = await fatsecret.exchangeCode(key, sources, verifier));
  }
  if (via === 'window') delete pending.fatsecret;
  fatsecret.link.clear(dir);
  if (!save(user)) return {ok: false, cancelled: true};               // пока шёл вход, нажали «Отключить»
  const r = await updateAll('fatsecret');
  return {ok: true, update: r.fatsecret};
}

/** Ссылка для входа другого человека в свой FatSecret: он пришлёт код, код вводится в этом профиле (новая заменяет прежнюю). */
async function makeFatSecretLink() {
  const key = appKey('fatsecret', {packaged: app.isPackaged}), dir = need();
  if (!key) return {ok: false, error: 'В приложении нет ключа FatSecret'};
  const t = await fatsecret.requestToken(key, 'oob');
  delete pending.fatsecret;                                           // код теперь — к ссылке
  fatsecret.link.save(dir, Object.assign(t, {url: fatsecret.authorizeUrl(t.token)}));
  return {ok: true};
}

function reload() { if (win && !win.isDestroyed()) win.webContents.reload(); }
/** Перезагрузка после фонового обновления: на странице несохранённый ввод (nav.js → selEditing) — не трогаем, новые данные
 *  будут после сохранения или «Обновить» под заголовком. */
function reloadIfIdle() {
  if (!win || win.isDestroyed()) return;
  win.webContents.executeJavaScript('window.selReloadPending = !!window.selEditing', true)
    .then(editing => { if (editing) log.info('на странице несохранённый ввод — после обновления не перезагружаю'); else reload(); })
    .catch(() => reload());
}

/** Итог входа в сервис — в журнал (без ключей: только ok / отмена / код / текст ошибки). */
function logSignIn(what, r) {
  if (!r || r.ok || r.cancelled || r.oob) log.info(what + (!r || r.ok ? ': готово' : r.oob ? ': ждём код' : ': отменён'), {profile: PROFILE});
  else log.warn(what + ': ошибка', {profile: PROFILE, error: r.error});
  return r;
}

// ---------- весы (только Mac; scale.js, scalectl.js, native/selscale) ----------
// Настройки весов — про этот Mac, в настройках приложения (config.json → scale): включены, тип, профиль, куда писать (тот,
// где включили), сдвиг часов весов. Рост, год рождения и пол для жира — в профиле (profiles.person, «Настройки» → «Общие»).
// Слушатель работает, пока весы включены или идёт проверка.
const SCALE_BIN = app.isPackaged ? path.join(process.resourcesPath, 'selscale') : path.join(__dirname, 'native', 'build', 'selscale');
const SCALE_DEF = {enabled: false, type: 'xiaomi-mibfs2', profile: null, offset: null, device: null, offsets: {}};
let scaleMem = {};                               // проверочный запуск — настройки приложения не трогаем
let scaleState = null, scaleTesting = false;
const scaleCfg = () => Object.assign({}, SCALE_DEF, TEST ? scaleMem : datadir.readCfg(app.getPath('userData')).scale || {});
function saveScaleCfg(patch) {
  const c = Object.assign(scaleCfg(), patch);
  if (TEST) scaleMem = c; else datadir.saveCfg(app.getPath('userData'), {scale: c});
  return c;
}
/** Профиль, куда пишут весы, если весы включены и профиль есть — в той же папке данных, где их включили: после
 *  «Сменить папку» профиль с тем же id — другой человек. Настройки без root (до 2.4.2) — про текущую папку. */
function scaleProfile(c = scaleCfg()) {
  return c.enabled && c.profile && ROOT && (!c.root || c.root === ROOT) && profiles.readMeta(ROOT, c.profile) ? c.profile : null;
}

// Весы одной модели рядом (у соседей) шлют пакеты той же службы: различаем их по устройству (p от selscale). У каждых —
// свой приём и свой сдвиг часов; пишут только «свои» весы — c.device, привязка к первым, с которых пришёл замер после
// включения (выключить и включить — привязаться заново).
const scaleRxs = new Map();
function scaleRx(dev) {
  if (!scaleRxs.has(dev)) {
    const c = scaleCfg(), own = !c.device || c.device === dev;
    scaleRxs.set(dev, scale.createReceiver({offset: (c.offsets || {})[dev] ?? (own ? c.offset : null),
      onOffset: o => saveScaleCfg({offsets: Object.assign({}, scaleCfg().offsets, {[dev]: o})}),
      save: m => scaleSave(m, dev)}));
  }
  return scaleRxs.get(dev);
}
function scaleSave(m, dev) {
  if (scaleTesting) return;                       // «Проверить весы» ничего не записывает (и после проверки повтор не запишет)
  const c = scaleCfg(), id = scaleProfile(c);
  if (!id) return;
  const own = scale.ownDevice(c.device, dev);
  if (!own.write) { log.info('замер с других весов рядом — не записан', {profile: id}); return; }
  if (own.bind) { saveScaleCfg({device: dev}); log.info('весы привязаны к устройству', {profile: id}); }
  let r;
  try { r = scale.record(profiles.dir(ROOT, id), m, profiles.person(ROOT, id)); }
  catch (e) { log.warn('вес с весов не записан: ошибка', {profile: id, error: e.message}); pushScale(); throw e; }   // повтор пакета — ещё попытка
  if (r.written) log.info('вес с весов записан', {profile: id});               // без даты и веса: в журнал — не данные
  else if (r.why === 'far') log.info('вес с весов не записан: далеко от прежнего (кто-то другой?)', {profile: id});
  pushScale();
}

const scaleCtl = scalectl.create({bin: SCALE_BIN, log,
  onState: v => { if (v !== scaleState) { scaleState = v; log.info('весы: ' + v); pushScale(); } },
  onPacket: p => {
    const c = scaleCfg(), t = scale.TYPES[c.type];
    if (!t || p.u !== t.uuid) return;
    let x;
    try { x = scaleRx(p.p || '?').packet(p.d, p.at); }
    catch (e) { return; }                          // запись не удалась — уже в журнале; повтор пакета — ещё попытка
    if (!x || !scaleTesting || !win || win.isDestroyed()) return;
    const who = scaleProfile(c) || PROFILE, pp = who ? profiles.person(ROOT, who) : {};   // проверка — по профилю весов или открытому
    const age = pp.birthYear ? p.at.getFullYear() - pp.birthYear : null;
    win.webContents.send('health:scalePacket', {at: p.at.toISOString(), kg: x.kg, stable: x.stable, removed: x.removed,
      impedance: x.impedance, fat: scale.fatPct({kg: x.kg, impedance: x.impedance, height: pp.height, age, sex: pp.sex}), rssi: p.r});
  }});

function syncScale() {
  if (process.platform !== 'darwin' || process.env.HEALTH_SMOKE) return;
  if (scaleProfile() || scaleTesting) scaleCtl.start(); else scaleCtl.stop();
}

/** Для «Настроек»: всё о весах и последнее взвешивание с весов в их профиле. */
function scaleInfo() {
  const c = scaleCfg(), id = scaleProfile(c);
  let last = null;
  if (id && id === PROFILE) {                    // последнее взвешивание — только своему профилю, не «Настройкам» другого человека
    const r = store.read(profiles.dir(ROOT, id), 'body.csv').filter(x => x.note === scale.NOTE).pop();
    if (r) last = {date: r.date, kg: Number(r.weight_kg), fat: r.fat_pct === '' ? null : Number(r.fat_pct)};
  }
  return {available: process.platform === 'darwin', state: scaleState, testing: scaleTesting, enabled: !!id, type: c.type,
          types: Object.entries(scale.TYPES).map(([k, v]) => ({id: k, name: v.name})), profile: id,
          profileName: id ? (profiles.readMeta(ROOT, id) || {}).name || id : null, current: PROFILE,
          personReady: (pp => !!(pp.height && pp.birthYear && pp.sex))(profiles.person(ROOT, id || PROFILE)), last};
}
function pushScale() { if (win && !win.isDestroyed() && DATA) win.webContents.send('health:scale', scaleInfo()); refreshTray(); }

/** Сохранить из «Настроек»: включить (весы — в открытый профиль) / выключить, «перенести сюда», тип. */
function saveScale(v = {}) {
  const patch = {};
  if ('enabled' in v) { patch.enabled = !!v.enabled; if (v.enabled) Object.assign(patch, {profile: need() && PROFILE, root: ROOT, device: null}); }
  if (v.here) { need(); Object.assign(patch, {profile: PROFILE, root: ROOT, enabled: true}); }
  if ('type' in v) { if (!scale.TYPES[v.type]) throw new Error('Неизвестный тип весов'); patch.type = v.type; }
  saveScaleCfg(patch);
  log.info('настройки весов сохранены', {profile: PROFILE, enabled: patch.enabled});
  syncScale(); pushScale();
  return scaleInfo();
}

// ---------- где лежат данные ----------
/** Спросить, где хранить данные (первый запуск, папка пропала или «Сменить папку»). → путь папки data или null. */
async function askDataDir({missing = null, change = false} = {}) {
  const def = datadir.defaultDir(app.getPath('documents'));
  const defHas = datadir.hasData(def);              // данные 1.x (CSV) или 2.0 (профили)
  for (;;) {
    const {response} = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'question', title: 'SEL',
      message: missing ? 'Папка с данными SEL не найдена' : change ? 'Где брать данные SEL?' : 'Где хранить данные SEL?',
      detail: (missing ? `Раньше данные лежали здесь:\n${missing}\nЕё переместили или удалили. ` : '') +
        'В папке данных — питание, вес, сон, тренировки, фото и ключи доступа к FatSecret и Whoop. ' +
        'Они остаются только на этом компьютере. Если данные уже есть (например, после переустановки) — выберите их папку.',
      buttons: [defHas ? 'Документы/SEL (там уже есть данные)' : 'Новая папка: Документы/SEL', 'Выбрать папку…', change ? 'Отмена' : 'Выйти'],
      defaultId: 0, cancelId: 2});
    if (response === 2) return null;
    if (response === 0) return def;
    const r = await dialog.showOpenDialog({title: 'Папка с данными SEL', buttonLabel: 'Выбрать',
      message: 'Папка, где уже лежат данные SEL, или где создать новую', properties: ['openDirectory', 'createDirectory'],
      defaultPath: app.getPath('documents')});
    if (r.canceled || !r.filePaths.length) continue;
    const p = datadir.fromPicked(r.filePaths[0]);
    if (p.existing) return p.dir;
    const {response: ok} = await dialog.showMessageBox({type: 'question', title: 'SEL', message: 'Данных SEL в этой папке нет',
      detail: `Создать новые здесь?\n${p.dir}`, buttons: ['Создать', 'Выбрать другую'], defaultId: 0, cancelId: 1});
    if (ok === 0) return p.dir;
  }
}

/** Папка данных при запуске: сохранённая → она; новичок (настроек нет) → по умолчанию, без вопроса; пропала → спросить.
 *  null — пользователь выбрал «Выйти». */
async function resolveDataDir() {
  if (ROOT) return ROOT;
  const cur = datadir.current(app.getPath('userData'));
  if (cur.dir) return cur.dir;
  const first = datadir.firstDir(cur, app.getPath('documents'));   // самый первый запуск — без вопроса
  if (first) {                                 // создать сразу: ушёл со знакомства — в следующий раз не «папка не найдена»
    let ok = false;
    try { fs.mkdirSync(first, {recursive: true}); ok = fs.statSync(first).isDirectory(); }
    catch (e) { log.warn('папка данных по умолчанию не создана — спросим', e); }   // нет доступа к «Документам», там файл
    if (ok) { datadir.save(app.getPath('userData'), first); log.info('папка данных по умолчанию', {dir: first}); return first; }
  }
  showWin();                                   // запущены при входе в систему — без окна вопрос не увидеть
  const d = await askDataDir({missing: cur.missing});
  if (d) datadir.save(app.getPath('userData'), d);
  return d;
}

// ---------- статус и IPC для страниц ----------
function status() {
  if (!DATA) return {version: app.getVersion(), dataDir: ROOT, profile: null, modules: [], updating: false, services: {}, oob: false, fatsecretLink: null};
  const svc = {};
  for (const name of Object.keys(services))
    svc[name] = Object.assign({connected: services[name].connected(), hasKey: !!appKey(name, {packaged: app.isPackaged})},
                              updater.status[name], {lastUpdate: updater.status[name].lastUpdate || store.readSync(DATA)[name] || null});
  return {version: app.getVersion(), dataDir: DATA, profile: {id: PROFILE, name: (profiles.readMeta(ROOT, PROFILE) || {}).name || PROFILE}, modules: store.modules(DATA), updating: updater.busy, services: svc,
          oob: !!(pending.fatsecret && pending.fatsecret.oob), fatsecretLink: fsLinkStatus()};
}
function fsLinkStatus() { const l = fatsecret.link.read(DATA); return l ? {url: l.url, created: l.created} : null; }
function pushStatus() { if (win && !win.isDestroyed()) win.webContents.send('health:status', status()); refreshTray(); }

// ---------- фон: трей, окно спрятано / показано, автозапуск ----------
function hideWin() {
  if (!win || win.isDestroyed()) return;
  win.hide();
  if (MAC) app.dock.hide();
  if (scaleTesting) { scaleTesting = false; syncScale(); pushScale(); }   // проверка весов — только при открытых «Настройках» (pagehide при hide нет)
}
/** Показать окно поверх других программ (и значок в Dock); было спрятано, а данные старше часа — обновить, как при запуске. */
function showWin() {
  if (!win || win.isDestroyed()) return;
  const wasHidden = !win.isVisible();
  if (MAC) { app.dock.show(); app.focus({steal: true}); }   // клик в меню трея не делает SEL активной — окно ушло бы назад
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  if (trayLib.updateOnShow({wasHidden, data: !!DATA, firstRun, busy: updater.busy, removing,
                            last: () => trayLib.lastUpdate(status()), now: new Date()})) updateAll();
}

function loginInfo() {
  const on = !!datadir.readCfg(app.getPath('userData')).openAtLogin;
  return {available: LOGIN_OK, on, mac: MAC, needsApproval: LOGIN_OK && MAC && on && app.getLoginItemSettings().status === 'requires-approval'};
}
/** Включить / выключить запуск при входе в систему: config.json → openAtLogin и сама система. */
function saveLogin(on) {
  if (!LOGIN_OK) return loginInfo();
  datadir.saveCfg(app.getPath('userData'), {openAtLogin: !!on});
  app.setLoginItemSettings(trayLib.loginOptions({platform: process.platform, on: !!on, exe: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath}));
  const x = loginInfo();
  log.info('автозапуск: ' + (on ? 'вкл' : 'выкл'), {status: MAC ? app.getLoginItemSettings().status : undefined});
  refreshTray();
  if (win && !win.isDestroyed()) win.webContents.send('health:login', x);
  return x;
}

function refreshTray() {
  if (!tray) return;
  let tasks = [];
  try { if (ROOT) tasks = [trayLib.scaleTask(scaleInfo(), new Date())].filter(Boolean); }
  catch (e) { log.warn('трей: состояние весов не читается', e); }
  tray.setContextMenu(Menu.buildFromTemplate(trayLib.menu(
    {updated: trayLib.updatedText(status(), new Date()), updating: updater.busy, tasks, login: loginInfo()},
    {open: showWin, update: () => updateAll(), toggleLogin: () => saveLogin(!loginInfo().on), quit: () => app.quit()})));
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'tray', MAC ? 'trayTemplate.png' : 'tray.png'));   // @2x — сам
  if (MAC) img.setTemplateImage(true);              // macOS красит значок под светлую / тёмную строку меню
  tray = new Tray(img);
  tray.setToolTip('SEL');
  if (!MAC) tray.on('click', showWin);              // Windows: левый клик — окно, правый — меню
  refreshTray();
  setInterval(refreshTray, 600000);                // «сегодня в …» → «вчера в …» после полуночи
}

async function updateAll(first) {
  if (!DATA || removing) return {};
  // загрузка за год после подключения не пропускается из-за обычного обновления, начатого раньше: дождаться его
  if (first) for (let i = 0; updater.busy && i < 600; i++) await new Promise(r => setTimeout(r, 500));
  if (!updater.busy) log.info('обновление данных', {profile: PROFILE, first});
  let r;
  try {
    const p = updater.runAll(DATA, first);
    pushStatus();
    r = await p;
  } finally { pushStatus(); }                     // кнопки не останутся в «обновляю», даже если обход упал
  if (!r.busy && Object.keys(r).length) reloadIfIdle();
  return r;
}

function ipc(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    // только страницы самого приложения (portal/), не файлы из папки данных
    if (!e.senderFrame || !e.senderFrame.url.startsWith('app://h/portal/')) { log.warn('запрос не со страницы SEL', {channel}); throw new Error('недоступно'); }
    try {
      const r = fn(...args);
      return r && typeof r.then === 'function' ? r.catch(err => { log.warn(`ошибка ${channel}`, err); throw err; }) : r;
    } catch (err) { log.warn(`ошибка ${channel}`, err); throw err; }
  });
}

/** Папка текущего профиля; на экране имени профиля (профиль ещё не выбран) — ошибка. */
function need() { if (!DATA) throw new Error('Профиль не выбран'); return DATA; }
/** Выполнить и ответить странице {ok: true, …} или {ok: false, error}. */
async function answer(fn) {
  try { return Object.assign({ok: true}, await fn()); } catch (e) { log.warn('действие не выполнено', e); return {ok: false, error: e.message}; }
}

// ---------- профили ----------
/** Почему сейчас нельзя переключить профиль (или null). */
function lockReason() {
  if (updater.busy) return 'Идёт обновление данных — подождите, пока закончится';
  if (signingIn) return 'Идёт вход в FatSecret или Whoop — закончите или закройте его';
  if (removing) return 'Профиль удаляется — секунду';
  return null;
}

/** Сделать профиль id текущим: DATA, свой updater, без чужого незаконченного входа; запомнить. */
function openProfile(id) {
  // сначала всё подготовить; что-то не вышло — ошибка, а прежний профиль остаётся текущим целиком (записи не уйдут другому)
  const dir = profiles.dir(ROOT, id);
  store.init(dir);
  profiles.writeRootReadme(ROOT);
  datadir.writeFormat(ROOT, app.getVersion());     // какой формат у папки и какая версия открывала её последней
  if (!TEST) datadir.saveCfg(app.getPath('userData'), {profile: id});
  DATA = dir; PROFILE = id; profileEpoch++;
  updater = updaterLib.create(services, undefined, log);
  delete pending.fatsecret;
  log.info('профиль открыт', {profile: id});
}

/** Переключиться на профиль: окно — на ту же страницу (с экрана имени и знакомства — на сводку), обновить его данные. */
function useProfile(id) {
  const why = lockReason();
  if (why) throw new Error(why);
  if (!profiles.readMeta(ROOT, id)) throw new Error('Нет такого профиля');
  const wasFirst = !DATA || firstRun;
  firstRun = null;
  openProfile(id);
  const url = win.webContents.getURL();
  if (wasFirst || url.includes('/profile.html') || url.includes('/welcome.html')) {
    win.webContents.once('did-finish-load', () => win.webContents.navigationHistory.clear());   // «Назад» — не на экран имени или знакомство
    win.loadURL(START);
  } else reload();
  if (firstOpen(id)) updateAll();
  return {id};
}

/** «Готово» на знакомстве: профиль уже открыт (шаг 2), здесь — только сводка. Не через useProfile: пока идёт вход или
 *  загрузка за год после подключения, переключать профиль нельзя, а уйти на сводку — можно; сводка перезагрузится сама,
 *  когда загрузка закончится (updateAll → reloadIfIdle). */
function welcomeDone() {
  need();
  firstOpen(PROFILE);                            // открыт за этот запуск: подключённое уже грузится — повторно при переключении не обновлять
  if (win.webContents.getURL().includes('/welcome.html')) {
    win.webContents.once('did-finish-load', () => win.webContents.navigationHistory.clear());   // «Назад» — не на знакомство
    win.loadURL(START);
  }
  return {id: PROFILE};
}

/** «Создать»: на экране имени — перенос данных 1.x или старых из корня; иначе новый пустой профиль.
 *  Знакомство (opts.stay, новичок): профиль создать и открыть, окно остаётся на знакомстве — сводка и загрузка по «Готово». */
function createProfile(name, opts = {}) {
  if (!firstRun && lockReason()) throw new Error(lockReason());
  const t = today();
  if (opts && opts.stay === true && firstRun === 'new') {
    const {id} = profiles.create(ROOT, name, t);
    log.info('профиль создан (знакомство)', {profile: id});
    openProfile(id);
    firstRun = null;
    pushStatus();
    return {id};
  }
  const r = firstRun === 'migrate' ? profiles.migrate(ROOT, name, t)
          : firstRun === 'adopt' ? profiles.adoptOld(ROOT, name, t) : profiles.create(ROOT, name, t);
  log.info(firstRun === 'migrate' ? 'профиль создан из данных 1.x' : firstRun === 'adopt' ? 'профиль создан из старых данных' : 'профиль создан', {profile: r.id});
  return useProfile(r.id);
}

async function removeProfile(id) {
  const why = lockReason();
  if (why) throw new Error(why);
  removing = true;
  try { await profiles.remove(ROOT, id, p => shell.trashItem(p)); }
  finally { removing = false; }
  log.info('профиль удалён (в Корзину)', {profile: id});
  if (scaleCfg().profile === id) { saveScaleCfg({enabled: false, profile: null}); syncScale(); }   // весы писали в него
  if (id === PROFILE) useProfile(profiles.pick(ROOT, null));
  else pushStatus();
}

/** Старые данные в корне при профилях: «Оставить как есть» — не спрашивать, пока эти файлы не изменятся. */
function skipOld() {
  const old = profiles.oldRootData(ROOT);
  if (old && !TEST) datadir.saveCfg(app.getPath('userData'), {oldRootSig: old.sig});
}

/** Открыть профиль из настроек (или HEALTH_PROFILE, или первый) и сводку. */
function openStart() {
  firstRun = null;
  openProfile(profiles.pick(ROOT, process.env.HEALTH_PROFILE || datadir.readCfg(app.getPath('userData')).profile));
  win.loadURL(START);
  return {id: PROFILE};
}

/** Перезапустить SEL (сменилась папка данных). */
function relaunch() {
  // Windows portable: process.execPath — распакованная во временную папку копия, её убирают при выходе; запускаем сам exe
  app.relaunch(Object.assign({args: trayLib.relaunchArgs(process.argv)},
                             process.env.PORTABLE_EXECUTABLE_FILE ? {execPath: process.env.PORTABLE_EXECUTABLE_FILE} : {}));
  app.exit(0);
}

function setupIpc() {
  ipc('health:status', status);
  // «Поделиться» PDF недели питания: печать в скрытом окне → меню «Поделиться» (Mac) / «Сохранить» (Windows)
  ipc('health:sharePdf', (html, name) => answer(() => share.pdf({html, name, win, electron: {BrowserWindow, ShareMenu, dialog, session},
    docs: app.getPath('documents')})));
  ipc('health:update', () => updateAll());
  ipc('health:connect', async s => {
    s = String(s);
    if (signingTo.has(s)) return {ok: false, error: 'Вход уже идёт — закончите его в открытом окне'};
    log.info(`вход ${s}`, {profile: PROFILE});
    signingTo.add(s);
    try { const r = logSignIn(`вход ${s}`, await signIn(() => connect(s))); pushStatus(); return r; }
    finally { signingTo.delete(s); }
  });
  ipc('health:code', async v => {
    try { const r = await signIn(() => finishFatSecret(String(v || ''))); pushStatus(); return logSignIn('вход fatsecret по коду', r); }
    catch (e) { return logSignIn('вход fatsecret по коду', {ok: false, error: e.message}); }
  });
  ipc('health:fsLink', async () => {
    try { const r = await signIn(makeFatSecretLink); pushStatus(); return logSignIn('ссылка fatsecret для входа', r); }
    catch (e) { return logSignIn('ссылка fatsecret для входа', {ok: false, error: e.message}); }
  });
  ipc('health:fsLinkCancel', () => { fatsecret.link.clear(need()); log.info('ссылка fatsecret отменена', {profile: PROFILE}); pushStatus(); return {ok: true}; });
  ipc('health:disconnect', s => { if (s in services) { keys.clear(s); log.info(`${s} отключён`, {profile: PROFILE}); } pushStatus(); reload(); return {ok: true}; });
  ipc('health:targets', v => settings.saveTargets(need(), v || {}, today()));
  ipc('health:removeTarget', (kind, date) => settings.removeTarget(need(), String(kind), String(date)));
  // план, БАДы, алкоголь: пишем CSV — страница при следующей загрузке получит их из CSV (store.dataJs)
  ipc('health:plan', v => settings.savePlan(need(), v || {}, today()));
  ipc('health:removePlan', date => settings.removePlan(need(), String(date)));
  ipc('health:supplementAdd', v => settings.addSupplement(need(), v || {}, today()));
  ipc('health:supplementStop', v => settings.stopSupplement(need(), v || {}, today()));
  ipc('health:supplementRemove', v => settings.removeSupplement(need(), v || {}));
  // При переключении профиля прежняя страница может ещё отправить запрос до перезагрузки.
  const forEvening = (page, write) => answer(() => {
    if (page?.profileEpoch !== profileEpoch || !Array.isArray(page.expected) || page.expectedMorning === undefined)
      return {ok: false, error: 'Профиль изменился. Откройте нужный профиль и повторите попытку.'};
    return write(need(), page.expected, page.expectedMorning);
  });
  ipc('health:alcohol', (morning, value, page) => forEvening(page, (dir, expected, expectedMorning) =>
    alcohol.answer(dir, String(morning), typeof value === 'boolean' ? value : String(value), expected, expectedMorning)));
  ipc('health:alcoholAdd', (evening, lvl, note, page) => forEvening(page, (dir, expected, expectedMorning) =>
    alcohol.add(dir, String(evening), String(lvl), String(note || '').slice(0, 80), today(), expected, expectedMorning)));
  ipc('health:alcoholEdit', (evening, changes) => forEvening(changes, dir => alcohol.editEvening(dir, String(evening), changes)));
  ipc('health:alcoholRemove', (evening, page) => forEvening(page, (dir, expected, expectedMorning) =>
    alcohol.removeEvening(dir, String(evening), expected, expectedMorning)));
  ipc('health:folder', () => shell.openPath(need()));
  ipc('health:changeFolder', async () => {
    if (lockReason()) return {ok: false, error: lockReason()};
    const d = await askDataDir({change: true});
    if (!d || d === ROOT) return {ok: false};
    if (lockReason()) return {ok: false, error: lockReason()};   // пока шёл выбор, началось обновление или вход
    datadir.save(app.getPath('userData'), d);
    log.info('папка данных сменена — перезапуск', {dir: d});
    relaunch();
    return {ok: true};
  });
  ipc('health:photos', (op, rel, bytes) => {
    if (!['list', 'read', 'write', 'mkdir', 'remove', 'exists'].includes(op)) throw new Error('недопустимая операция');
    try { return photosfs[op](path.join(need(), 'photos'), String(rel ?? ''), bytes); }
    catch (e) { throw new Error((e.code === 'NotFoundError' ? 'NotFoundError: ' : '') + e.message); }
  });
  // профили: список и текущий, переключить, создать (на экране имени — перенос данных), переименовать, удалить
  ipc('health:profiles', () => ({list: profiles.list(ROOT).map(p => ({id: p.id, name: p.name})), current: PROFILE, locked: lockReason()}));
  ipc('health:profileSwitch', id => answer(() => useProfile(String(id))));
  ipc('health:profileCreate', (name, opts) => answer(() => createProfile(String(name ?? ''), {stay: !!(opts && opts.stay === true)})));
  // знакомство: где лежат данные (папка по умолчанию — по-человечески), уже есть данные SEL (переустановка), «Готово»
  ipc('health:welcomeInfo', () => {
    const def = datadir.defaultDir(process.env.HEALTH_DOCUMENTS || app.getPath('documents'));
    // без «на этом Mac»: «Документы» бывают в iCloud или OneDrive — папка всё равно ваша, но не обязательно только здесь
    return {where: ROOT === def ? (MAC ? 'в папке Документы/SEL' : 'в папке Документы\\SEL') : ROOT};
  });
  ipc('health:pickFolder', async () => {
    if (lockReason()) return {ok: false, error: lockReason()};
    const r = await dialog.showOpenDialog(win, {title: 'Данные SEL', buttonLabel: 'Выбрать', properties: ['openDirectory'],
      defaultPath: app.getPath('documents')});
    if (r.canceled || !r.filePaths.length) return {ok: false};
    const p = datadir.fromPicked(r.filePaths[0]);
    if (!p.existing) return {ok: false, error: 'В этой папке нет данных SEL'};
    if (lockReason()) return {ok: false, error: lockReason()};   // пока шёл выбор, началось обновление или вход
    if (TEST) { log.info('знакомство: выбраны прежние данные (проверка — без перезапуска)', {dir: p.dir}); return {ok: true}; }
    try { datadir.save(app.getPath('userData'), p.dir); }      // не записалось (диск полон) — сказать, не перезапускать
    catch (e) { log.warn('знакомство: папка не сохранена', e); return {ok: false, error: 'Не получилось запомнить папку: ' + e.message}; }
    log.info('знакомство: выбраны прежние данные — перезапуск', {dir: p.dir});
    relaunch();
    return {ok: true};
  });
  ipc('health:welcomeDone', () => answer(welcomeDone));
  ipc('health:profileRename', (id, name) => answer(() => { profiles.rename(ROOT, String(id), String(name ?? '')); pushStatus(); }));
  ipc('health:profileRemove', id => answer(() => removeProfile(String(id))));
  ipc('health:profileInfo', id => { const d = profiles.dir(ROOT, String(id)), m = profiles.readMeta(ROOT, String(id));
    if (!m) throw new Error('Нет такого профиля'); return {name: m.name, photos: profiles.photoCount(d)}; });
  ipc('health:profileSkipAdopt', () => answer(() => { skipOld(); return openStart(); }));
  ipc('health:weight', (date, kg) => answer(() => settings.saveWeight(need(), String(date), kg, today())));
  ipc('health:whatsNew', () => news.show());
  ipc('health:whatsNewSeen', () => news.seen());
  ipc('health:changelog', () => news.history());
  ipc('health:person', () => profiles.person(ROOT, PROFILE || ''));
  ipc('health:personSave', v => answer(() => { const p = profiles.savePerson(ROOT, PROFILE || '', v || {});
    log.info('рост, год рождения и пол сохранены', {profile: PROFILE}); pushScale(); return p; }));
  ipc('health:login', loginInfo);
  ipc('health:loginSave', on => saveLogin(!!on));
  ipc('health:scale', () => scaleInfo());
  ipc('health:scaleSave', v => answer(() => saveScale(v || {})));
  ipc('health:scaleTest', on => { scaleTesting = !!on && process.platform === 'darwin'; syncScale(); pushScale(); return scaleInfo(); });
  ipc('health:external', u => (settings.externalAllowed(String(u)) ? shell.openExternal(String(u)).then(() => true) : false));
}

// ---------- окно ----------
function serve(req) {
  if (isDataJs(req.url)) {                             // данные страниц — из CSV прямо сейчас (store.dataJs)
    let js;
    try { js = DATA ? store.dataJs(DATA, today(), undefined, profileEpoch) : 'const RAW = null;\n'; }
    catch (e) { log.error('данные для страницы не читаются', e, {profile: PROFILE});
                return new Response('Данные не читаются: ' + e.message, {status: 500, headers: {'Content-Type': 'text/plain; charset=utf-8'}}); }
    return new Response(js, {headers: {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
                                       'Content-Security-Policy': CSP}});
  }
  if (isPhotosIndex(req.url)) {                        // индекс фото — данными, а не скриптом из папки данных
    if (!DATA) return new Response('Not found', {status: 404});
    let r;
    try { r = photosfs.indexScript(path.join(DATA, 'photos')); } catch (e) { r = {js: 'window.PHOTOS_INDEX = undefined;\n', error: e.message}; }
    if (r.error) log.warn('индекс фото не читается', {profile: PROFILE, error: r.error});
    return new Response(r.js, {headers: {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
                                         'Content-Security-Policy': CSP}});
  }
  const p = resolve(req.url, PORTAL, DATA || ROOT);       // без профиля фото не отдаём: ниже разрешён только PORTAL
  if (!p || !fs.existsSync(p)) return new Response('Not found', {status: 404});
  const real = fs.realpathSync(p);                       // симлинк наружу разрешённой папки — не отдаём
  // папка фото — внутри настоящей папки профиля: если photos сама ссылка наружу, её цель разрешённой не считается
  const bases = [fs.realpathSync(PORTAL), ...(DATA && fs.existsSync(DATA) ? [path.join(fs.realpathSync(DATA), 'photos')] : [])];
  if (!bases.some(b => inside(b, real))) return new Response('Not found', {status: 404});
  return net.fetch(pathToFileURL(real).toString()).then(r => new Response(r.body, {
    status: r.status, headers: {'Content-Type': r.headers.get('Content-Type') || '', 'Cache-Control': 'no-store',
             'Content-Security-Policy': CSP}}));
}

/** «Что нового»: последняя показанная версия — в настройках приложения; новичку (не было папки данных) окна нет. */
function startNews(hadDataDir) {
  const userData = app.getPath('userData'), force = process.env.HEALTH_WHATSNEW;
  const test = !!process.env.HEALTH_DOCUMENTS;                  // проверочный запуск — настройки не трогаем
  let md = '';
  try { md = fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8'); } catch (e) {}
  news = whatsnew.create({md, version: app.getVersion(), dev: !app.isPackaged,
    lastSeen: force || datadir.readCfg(userData).lastSeenVersion || null,
    isNew: force ? false : test || !hadDataDir,
    save: test || force ? null : v => datadir.saveCfg(userData, {lastSeenVersion: v})});
}

/** «Назад» / «Вперёд» по истории окна (goBack / goForward), если есть куда. */
function go(dir) {
  const h = win && !win.isDestroyed() && win.webContents.navigationHistory;
  if (h && (dir === 'goBack' ? h.canGoBack() : h.canGoForward())) h[dir]();
}

/** Меню по-русски (menu.js): Mac и Windows. */
function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu.template({platform: process.platform, packaged: app.isPackaged, go,
    whatsNew: () => { if (win && !win.isDestroyed() && DATA && !win.webContents.getURL().endsWith('/whatsnew.html'))
      win.loadURL('app://h/portal/whatsnew.html'); },
    logs: () => { if (log.dir()) shell.openPath(log.dir()); }})));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 900, title: 'SEL', show: !process.env.HEALTH_SMOKE && !HIDDEN,
    webPreferences: {contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js')},
  });
  // закрыть окно = спрятать в трей (SEL работает дальше); выход (⌘Q, «Выйти из SEL», установщик) — закрывает по-настоящему
  win.on('close', e => { if (tray && !quitting) { e.preventDefault(); hideWin(); } });
  win.on('session-end', () => { quitting = true; });   // Windows: выход из системы / выключение — не держать окно
  // выход отменила страница (идёт запись фото, beforeunload) — SEL работает дальше, и закрытие окна снова прячет его в трей
  win.webContents.on('will-prevent-unload', () => { quitting = false; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://h/portal/')) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({url}) => {
    if (settings.externalAllowed(url)) shell.openExternal(url);
    return {action: 'deny'};
  });
  watchWindow(win.webContents);
}

/** Сбои окна — в журнал: ошибки скриптов страниц, страница не загрузилась, процесс страницы упал или завис. */
function watchWindow(wc) {
  const page = u => String(u || '').replace(/^app:\/\/h\//, '').split('?')[0];
  wc.on('console-message', (e, ...old) => {                 // Electron 35+: поля в e; раньше — (level, message, line, source)
    const level = e.level ?? old[0];
    if (level === 'error' || level === 3)
      log.warn('страница: ошибка', {page: page(wc.getURL()), message: e.message ?? old[1], at: `${page(e.sourceId ?? old[3])}:${e.lineNumber ?? old[2]}`});
  });
  wc.on('did-fail-load', (e, code, desc, url, main) => { if (main && code !== -3) log.warn('страница не загрузилась', {page: page(url), code, error: desc}); });
  wc.on('render-process-gone', (e, d) => log.error('процесс страницы завершился', {page: page(wc.getURL()), reason: d.reason, exitCode: d.exitCode}));
  wc.on('unresponsive', () => log.warn('окно не отвечает', {page: page(wc.getURL())}));
  wc.on('responsive', () => log.info('окно снова отвечает'));
}

// «О программе» (меню приложения): значок, имя, версия и весь текст — в нижней строке, её macOS ставит по центру (поле
// credits — слева и другим шрифтом, его нет); version: '' — без «(1.1.0)» после версии
const ABOUT = {applicationName: 'SEL', version: '', copyright: 'sleep · eat · lift\n' +
  'Питание, сон и тренировки из FatSecret и Whoop\ngithub.com/alxndrzuev/sleep-eat-lift\n© 2026 alxndrzuev · лицензия MIT'};

/** Проверка без клика (HEALTH_SMOKE): после первой загрузки страницы — текст, меню, статус в консоль; выход. */
function smoke() {
  win.webContents.once('did-finish-load', async () => {
    const r = await win.webContents.executeJavaScript(
      `new Promise(r => setTimeout(() => r({title: document.title, nav: [...document.querySelectorAll('#nav a')].map(a => a.textContent),
         empty: document.body.innerText.includes('Подключите FatSecret или Whoop'), modules: typeof DATA !== 'undefined' && DATA ? DATA.modules : null,
         text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 700),
         foot: (document.querySelector('.foot') || {}).innerText || '', upd: (document.getElementById('upd') || {}).innerText || ''}), ${+(process.env.HEALTH_SMOKE_WAIT || 500)}))`);
    if (process.env.HEALTH_SMOKE_JS) r.js = await win.webContents.executeJavaScript(process.env.HEALTH_SMOKE_JS).catch(e => 'ERR ' + e.message);
    if (process.env.HEALTH_SMOKE_SHOT) fs.writeFileSync(process.env.HEALTH_SMOKE_SHOT, (await win.webContents.capturePage()).toPNG());
    const menu = (Menu.getApplicationMenu() || {items: []}).items.map(i => [i.label, (i.submenu ? i.submenu.items : []).map(x => x.label)]);
    console.log('SMOKE ' + JSON.stringify(Object.assign(r, {status: status(), menu})));
    app.quit();
  });
}

log.info('запуск', {version: app.getVersion(), electron: process.versions.electron, os: `${process.platform} ${os.release()} ${process.arch}`,
                    packaged: app.isPackaged, test: TEST || undefined});
app.on('child-process-gone', (e, d) => log.warn('служебный процесс завершился', {type: d.type, reason: d.reason, exitCode: d.exitCode}));
/** Временные PDF «Поделиться» — убрать (запуск и выход); не вышло — не мешает работе. */
function cleanShared() { try { share.clean(); } catch (e) { log.warn('временные PDF не удалены', e); } }
app.on('before-quit', () => { quitting = true; log.info('выход'); cleanShared(); });

/** Mac: SEL открыта не из «Программ» (образ диска, «Загрузки») — предложить переехать; при успехе Electron сам перезапустит SEL. */
async function offerMoveToApplications() {
  const userData = app.getPath('userData');
  if (!placement.offerMove({platform: process.platform, packaged: app.isPackaged, inApps: MAC && app.isInApplicationsFolder(),
    atLogin: HIDDEN, check: TEST || !!process.env.HEALTH_SMOKE, dontAsk: !!datadir.readCfg(userData).noMovePrompt})) return;
  const {response, checkboxChecked} = await dialog.showMessageBox({type: 'question', title: 'SEL',
    message: 'Переместить SEL в папку „Программы“?',
    detail: 'Так SEL будет на месте после перезагрузки Mac и сможет запускаться сама при входе в систему.',
    buttons: ['Переместить', 'Не сейчас'], defaultId: 0, cancelId: 1, checkboxLabel: 'Больше не спрашивать'});
  if (checkboxChecked) datadir.saveCfg(userData, {noMovePrompt: true});
  if (response !== 0) { log.info('переезд в Программы', {result: 'отказ'}); return; }
  const conflictHandler = type => {
    if (type === 'existsAndRunning') return true;
    // заменяем молча только свою же SEL той же или старшей версии; чужая, новее или непонятная — спросить
    const mine = placement.bundleInfo(path.resolve(process.execPath, '..', '..', '..'));
    const message = placement.conflictText(placement.bundleInfo('/Applications/SEL.app'), {id: mine.id, version: app.getVersion()});
    if (!message) return true;
    const r = dialog.showMessageBoxSync({type: 'question', title: 'SEL', message,
      buttons: ['Не заменять', 'Заменить'], defaultId: 0, cancelId: 0});
    return r === 1;
  };
  try {
    const moved = app.moveToApplicationsFolder({conflictHandler});   // true — перемещено, SEL перезапустится оттуда
    log.info('переезд в Программы', {moved: !!moved});
  } catch (e) {
    log.warn('не перемещено в Программы', e);
    await dialog.showMessageBox({type: 'warning', title: 'SEL', message: 'Не получилось переместить SEL',
      detail: e.message + '\nSEL продолжит работать отсюда.'});
  }
}

app.whenReady().then(async () => {
  app.setAboutPanelOptions(Object.assign({applicationVersion: app.getVersion()}, ABOUT));
  cleanShared();
  setMenu();
  readyAt = Date.now();
  HIDDEN = LOGIN_OK && trayLib.startedAtLogin({platform: process.platform, argv: process.argv,
                                              wasOpenedAtLogin: MAC && app.getLoginItemSettings().wasOpenedAtLogin});
  if (HIDDEN) { log.info('запуск при входе в систему — без окна'); if (MAC) app.dock.hide(); }
  await offerMoveToApplications();             // до окна: вопрос без родителя; при успехе SEL перезапустится из «Программ»
  createWindow();                              // окно сразу — вопрос о папке данных показывается поверх него
  if (!process.env.HEALTH_SMOKE && !HIDDEN) app.focus({steal: true});
  const hadDataDir = !!datadir.readCfg(app.getPath('userData')).dataDir;   // до выбора папки: новичок или обновился
  ROOT = await resolveDataDir();
  if (!ROOT) { log.info('папка данных не выбрана — выход'); app.quit(); return; }
  log.setDir(logLib.dir(ROOT));
  log.info('папка данных', {dir: ROOT});
  // данные обновлены более новой версией SEL (формат новее) — не читаем и не пишем: эта версия может их испортить
  for (let fmt = datadir.checkFormat(ROOT); !fmt.ok; fmt = datadir.checkFormat(ROOT)) {
    log.warn('папка данных от более новой SEL', {dir: ROOT, format: fmt.format, app: fmt.app});
    if (process.env.HEALTH_SMOKE) { console.log('SMOKE-NEWER ' + JSON.stringify(fmt)); app.quit(); return; }
    showWin();
    const {response} = await dialog.showMessageBox(win, {type: 'warning', title: 'SEL',
      message: 'Эти данные обновлены более новой версией SEL',
      detail: `Папка: ${ROOT}\nЕё открывала SEL ${fmt.app || 'новее этой'}, а у вас SEL ${app.getVersion()} — она не знает, как теперь ` +
        'устроены данные, и может их испортить. Установите новую версию SEL или выберите другую папку.',
      buttons: ['Выбрать папку…', 'Выйти'], defaultId: 0, cancelId: 1});
    const d = response === 0 ? await askDataDir({change: true}) : null;
    if (!d) { app.quit(); return; }
    ROOT = d;
    log.setDir(logLib.dir(ROOT));
    log.info('папка данных', {dir: ROOT});
    if (!TEST) datadir.save(app.getPath('userData'), d);
  }
  startNews(hadDataDir);
  protocol.handle('app', serve);
  setupIpc();
  if (!process.env.HEALTH_SMOKE) createTray();
  const cfg = datadir.readCfg(app.getPath('userData')), loginCfg = cfg.openAtLogin;
  // автозапуск — только с постоянного места: из образа диска или «Загрузок» после перезагрузки он не найдётся
  const stablePlace = placement.stable({platform: process.platform, inApps: MAC && app.isInApplicationsFolder(),
    dontAsk: !!cfg.noMovePrompt, execPath: process.execPath});
  // первый запуск с треем — включить; включённый — записать заново нынешний путь (Windows: у новой версии другой
  // portable-exe; Mac: включали, пока SEL жила в «Загрузках», а теперь она в «Программах»); выключенный не включаем
  if (LOGIN_OK && placement.loginAtStart({on: loginCfg, stable: stablePlace})) saveLogin(true);
  if (process.env.HEALTH_SMOKE) smoke();
  try {
    profiles.resume(ROOT);                                     // перенос, прерванный в прошлый раз, — довести
    if (profiles.needsMigration(ROOT)) firstRun = 'migrate';   // данные 1.x в корне: спросить имя и перенести
    else if (!profiles.list(ROOT).length) firstRun = 'new';   // новичок: знакомство (имя, сервисы)
    else {
      const old = profiles.oldRootData(ROOT);
      if (old && old.sig !== datadir.readCfg(app.getPath('userData')).oldRootSig && !process.env.HEALTH_SMOKE) {
        showWin();
        const {response} = await dialog.showMessageBox(win, {type: 'question', title: 'SEL',
          message: 'В папке данных, вне профилей, лежат старые данные',
          detail: `Записей: ${old.rows}. SEL их не показывает — так бывает после запуска старой версии или восстановления копии. ` +
            'Можно перенести их в новый профиль.', buttons: ['Перенести в новый профиль', 'Оставить как есть'], defaultId: 0, cancelId: 1});
        if (response === 0) firstRun = 'adopt'; else skipOld();
      }
    }
    if (firstRun) {                                          // новичок — знакомство; перенос и старые данные — экран имени
      if (!process.env.HEALTH_SMOKE) showWin();
      win.loadURL(firstRun === 'new' ? 'app://h/portal/welcome.html' : `app://h/portal/profile.html?first=${firstRun}`);
      return;
    }
    openStart();
    if (process.env.HEALTH_SMOKE) { if (process.env.HEALTH_SMOKE_UPDATE) await updater.runAll(DATA); return; }
  } catch (e) {                                              // перенос или чтение профилей не удались — не пустое окно, а причина
    log.crash('не получилось открыть данные', e);
    const text = `Не получилось открыть данные: ${e.message}\n\nПапка: ${ROOT}\nЕсли её держит другая программа (Finder, OneDrive, ` +
      'антивирус) — закройте её и запустите SEL снова. Перенос продолжится с того места, где остановился; данные не пропадут.';
    if (process.env.HEALTH_SMOKE) { console.log('SMOKE-ERROR ' + text); app.quit(); return; }
    showWin();
    await dialog.showMessageBox(win, {type: 'error', title: 'SEL', message: 'SEL не может открыть данные', detail: text});
    app.quit(); return;
  }
  syncScale();                                               // весы включены — слушать
  if (process.env.HEALTH_CONNECT) console.log('CONNECT ' + JSON.stringify(await connect(process.env.HEALTH_CONNECT)));
  else if (firstOpen(PROFILE)) updateAll();
});

app.on('window-all-closed', () => { if (!tray) app.quit(); });   // с треем окно не закрывается, а прячется
app.on('second-instance', showWin);              // вторая SEL — показать окно этой
// Mac: клик в Dock, повторный запуск из Finder. Первый запуск тоже присылает activate — при запуске без окна
// (вход в систему) первые секунды его не слушаем, иначе окно покажется само
app.on('activate', () => { if (HIDDEN && Date.now() - readyAt < 5000) return; showWin(); });

module.exports = {connect, finishFatSecret, services, keys, userKey};
