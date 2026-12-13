// Страницы приложения: порядок подключения скриптов, меню, синтаксис кода страниц.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {PORTAL, source} = require('./_portal');

const PAGES = ['dashboard.html', 'nutrition.html', 'training.html', 'recovery.html', 'photos.html'];
const order = (h, tags) => assert.deepStrictEqual(tags.map(t => h.indexOf(t)), tags.map(t => h.indexOf(t)).sort((a, b) => a - b));

test('pages load data, dataset and common in order', () => {
  for (const p of PAGES.slice(0, -1)) {
    const h = source(p);
    assert.ok(h.includes('<link rel="stylesheet" href="common.css">'), p);
    order(h, ['<script src="../data/data.js"></script>', '<script src="dataset.js"></script>', '<script src="common.js"></script>']);
    assert.doesNotMatch(h, /\/\*(COMMON_CSS|COMMON_JS|DATA)\*\//, p);
  }
});

test('nutrition loads the food week and its report after common', () => {
  order(source('nutrition.html'), ['<script src="common.js"></script>', '<script src="foodweek.js"></script>', '<script src="foodreport.js"></script>']);
});

test('food week dialog sits inside .viz-root (theme colours and font live there)', () => {
  const h = source('nutrition.html'), i = h.indexOf('<div class="viz-root">'), j = h.indexOf('id="foodweek"');
  assert.ok(i >= 0 && j > i);
  const seg = h.slice(i, j);
  assert.ok((seg.match(/<div\b/g) || []).length > (seg.match(/<\/div>/g) || []).length, 'диалог вне .viz-root');
});

test('photos page scripts: data, photo index, logic, processing — in order', () => {
  const h = source('photos.html');
  order(h, ['<script src="../data/data.js"></script>', '<script src="dataset.js"></script>', '<script src="../data/photos/photos.js"></script>',
            '<script src="photos_core.js"></script>', '<script src="photos_zones.js"></script>', '<script src="photos_app.js"></script>']);
  assert.ok(!h.includes('photos_data.js'));
});

test('settings page scripts in order, without common.js', () => {
  const h = source('settings.html');
  order(h, ['<script src="../data/data.js"></script>', '<script src="dataset.js"></script>', '<script src="nav.js"></script>']);
  assert.ok(h.includes('<nav class="nav" id="nav"></nav>'));
});

test('menu: every page has an empty <nav id="nav"> and loads nav.js; links point to existing pages', () => {
  for (const p of PAGES) {
    const h = source(p);
    assert.ok(h.includes('<nav class="nav" id="nav"></nav>'), p);
    assert.ok(h.indexOf('<script src="dataset.js"></script>') < h.indexOf('<script src="nav.js"></script>'), p);
  }
  for (const [, href] of source('nav.js').matchAll(/\["([a-z]+\.html)"/g)) assert.ok(fs.existsSync(path.join(PORTAL, href)), href);
});

test('empty period on «Тренировки» shows the last workouts', () => {
  const h = source('training.html');
  assert.ok(h.includes('За период тренировок нет. Последняя —'));
  assert.ok(h.includes('table(all.slice(0,5))'));
});

test('workouts only on their own page, not on «Восстановление»', () => {
  assert.ok(!source('recovery.html').includes('Тренировки за период'));
  assert.ok(!source('recovery.html').includes('whoop_workouts'));
  assert.ok(source('nav.js').includes('"training.html"'));
});

test('page JavaScript parses (data.js + dataset + common + inline code)', () => {
  const head = 'const RAW = {"tables": {}, "meta": {"plan": {}}, "modules": [], "updated": "2026-11-21"};\n' + source('dataset.js');
  for (const p of [...PAGES, 'settings.html', 'whatsnew.html', 'profile.html', 'welcome.html']) {
    const inline = [...source(p).matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
    const code = (!PAGES.includes(p) || p === 'photos.html' ? '' : head + '\n' + source('common.js')) + '\n' + inline;
    assert.doesNotThrow(() => new vm.Script(code, {filename: p}), p);
  }
});

test('every page: window title «<section> · SEL» (Electron shows the page title in the window bar)', () => {
  for (const p of fs.readdirSync(PORTAL).filter(f => f.endsWith('.html'))) {
    const t = /<title>([^<]*)<\/title>/.exec(source(p));
    assert.ok(t && / · SEL$/.test(t[1]), p + ': ' + (t && t[1]));
  }
});

test('profile.html — the name screen: no menu, name field up to 40, creates the profile, three modes', () => {
  const h = source('profile.html');
  assert.ok(!h.includes('id="nav"'), 'на экране имени меню нет');
  assert.match(h, /<input[^>]*id="name"[^>]*maxlength="40"/);
  assert.ok(h.includes('health.createProfile('));
  assert.ok(h.includes('health.skipAdopt('));
  for (const m of ['migrate', 'new', 'adopt']) assert.ok(h.includes(`${m}:`), m);
});

// знакомство при первом запуске: видимый текст страницы — разметка вне <script>/<style> (без комментариев) и русские строки в её коде
function welcomeText(h) {
  const outside = h.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, '');   // комментарии не видны
  const code = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n').replace(/(^|\s)\/\/[^\n]*/g, '$1');
  const strings = [...code.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)].map(m => m[0]).filter(x => /[а-яё]/i.test(x));
  return outside + '\n' + strings.join('\n');
}

test('welcome.html — three steps, no menu, no technical words', () => {
  const h = source('welcome.html');
  for (const s of ['id="step1"', 'id="step2"', 'id="step3"', 'Добро пожаловать в SEL', 'Как вас зовут?', 'Подключите сервисы',
                   'У меня уже есть данные SEL', 'createProfile(', '{stay: true}', 'pickFolder(', 'welcomeDone(', 'connect(', 'codeEntered('])
    assert.ok(h.includes(s), s);
  assert.ok(!h.includes('<nav') && !h.includes('id="nav"'), 'меню на знакомстве нет');
  assert.match(h, /<input[^>]*maxlength="40"[^>]*autofocus|<input[^>]*autofocus[^>]*maxlength="40"/);
  const text = welcomeText(h);
  assert.ok(text.includes('Добро пожаловать в SEL') && text.includes('Код со страницы FatSecret:'), 'видимый текст собран');
  // слова с начала: «ключ» внутри «Подключить» — не технический
  assert.doesNotMatch(text, /(?<![а-яё])(папк[аеиу] данных|ключ|профил|CSV|токен)/i);
  // без приложения — сообщение; профиль уже открыт («Назад», ⌘R) — сразу сводка
  assert.ok(h.includes('Знакомство есть только в приложении SEL'));
  assert.match(h, /profiles\(\)\.then\(i => \{ if \(i\.current\) location\.replace\('dashboard\.html'\)/);
  // мост и main.js: имена каналов совпадают; с экрана знакомства «Готово» ведёт на сводку
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  for (const ch of ["'health:pickFolder'", "'health:welcomeDone'", "'health:welcomeInfo'"]) assert.ok(pre.includes(ch), ch);
  assert.ok(pre.includes("createProfile: (name, opts) => ipcRenderer.invoke('health:profileCreate', name, opts)"));
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  for (const ch of ["ipc('health:pickFolder'", "ipc('health:welcomeDone'", "ipc('health:welcomeInfo'", "'/welcome.html'", 'app://h/portal/welcome.html'])
    assert.ok(main.includes(ch), ch);
});

test('welcome «Готово»: not via useProfile (locked while a sign-in loads a year) and not blocked by a background load', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(main.includes("ipc('health:welcomeDone', () => answer(welcomeDone))"));
  const fn = main.match(/\nfunction welcomeDone\(\) \{[\s\S]*?\n\}\n/);
  assert.ok(fn, 'function welcomeDone');
  for (const call of ['useProfile(', 'updateAll(', 'lockReason(']) assert.ok(!fn[0].includes(call), call);
  assert.ok(fn[0].includes("'/welcome.html'") && fn[0].includes('win.loadURL(START)') && fn[0].includes('navigationHistory.clear()'));
  // страница: «Готово» ждёт только вход (окно, код), не загрузку; второй сервис — не ждёт загрузку первого
  const h = source('welcome.html');
  assert.match(h, /const signing = signingIn\(busy, codeBusy, s\.services \|\| \{\}\);/);
  // вход — пока у сервиса, который подключают, нет доступа; подключён и грузит год — уже не вход
  const signingIn = new Function('return ' + h.match(/const signingIn = (\([^\n]*);/)[1])();
  const idle = {fatsecret: false, whoop: false};
  assert.strictEqual(signingIn(idle, false, {}), false);
  assert.strictEqual(signingIn({fatsecret: true, whoop: false}, false, {fatsecret: {connected: false}}), true, 'окно входа открыто');
  assert.strictEqual(signingIn({fatsecret: true, whoop: false}, false, {fatsecret: {connected: true}}), false, 'вошли, грузим год');
  assert.strictEqual(signingIn({fatsecret: true, whoop: true}, false, {fatsecret: {connected: true}, whoop: {connected: false}}), true,
    'FatSecret грузит год, а в Whoop ещё входят — «Готово» ждёт вход (его ошибку надо показать здесь)');
  assert.strictEqual(signingIn(idle, true, {}), true, 'код FatSecret меняют на доступ');
  // ошибка первой загрузки после входа видна; код FatSecret отправляется, не закрывая окно входа (как в «Настройках»)
  assert.ok(h.includes("v.connected && v.lastError"));
  assert.ok(h.includes("$('#fscodebtn').disabled = codeBusy || s.updating;"));
  assert.match(h, /\$\('#done'\)\.disabled = signing \|\| doneBusy;/);
  assert.doesNotMatch(h, /\$\('#done'\)\.disabled = [^;\n]*updating/);
  assert.match(h, /btn\.disabled = busy\[name\] \|\| signing/);
  assert.ok(h.includes('if (busy[name]) return;'));
  assert.match(h, /id="loading" hidden>Загружаю данные…/);
  assert.ok(h.includes("$('#loading').hidden = !s.updating;"));
});

test('welcome.html — services without an app key are hidden, oob shows the code field', () => {
  const h = source('welcome.html');
  assert.ok(h.includes('hasKey'));
  assert.ok(h.includes('oob'));
  for (const s of ['FatSecret — питание и вес', 'Whoop — сон и тренировки', 'Можно позже — в „Настройках“']) assert.ok(h.includes(s), s);
});

test('settings are only about the open profile: no profiles card there (it is a window from the menu); photos report writing', () => {
  const h = source('settings.html');
  assert.ok(!h.includes('id="profiles"'));
  for (const call of ['renameProfile(', 'removeProfile(', 'createProfile(']) assert.ok(!h.includes(call), call);
  const nav = source('nav.js');
  for (const call of ['renameProfile(', 'removeProfile(', 'profileInfo(', 'createProfile(']) assert.ok(nav.includes(call), call);
  assert.ok(source('photos.html').includes('window.pageBusy'));
});

test('no prompt() in pages: Electron does not support it (throws «prompt() is not supported») — Nav.ask instead', () => {
  for (const f of fs.readdirSync(PORTAL).filter(f => /\.(html|js)$/.test(f))) assert.ok(!/(^|[^.\w])prompt\(/.test(source(f)), f);
  assert.ok(source('nav.js').includes('function ask('));
});

test('«Обновить данные» is not in the top menu: time and the button sit at the end of the line under the heading', () => {
  const nav = source('nav.js');
  const line = nav.slice(nav.indexOf('function updateLine('), nav.indexOf('// ---------- профили'));
  assert.ok(line.includes('getElementById("sub")'), 'строка под заголовком');
  assert.ok(!line.includes('nav.appendChild'), 'не в меню');
  for (const p of ['nutrition.html', 'training.html', 'recovery.html']) assert.ok(source(p).includes('id="sub"'), p);
  // на «Питании» «обновлено» было датой открытия страницы, а не загрузки — теперь настоящее время из строки обновления
  assert.ok(!source('nutrition.html').includes('обновлено ${fmtDY(today)}'));
});

test('period dates sit next to the period buttons, not under the heading; no «N дней», no «данные Whoop по», no «Обновлено» on the dashboard', () => {
  for (const p of ['nutrition.html', 'training.html', 'recovery.html', 'dashboard.html']) {
    const h = source(p);
    assert.match(h, /<div class="controls">\s*<span class="period" id="period"><\/span>/, p);
    assert.ok(!h.includes('dni(S.n)'), p);
    assert.ok(h.includes("$('#period').textContent"), p);
    assert.ok(!h.includes('данные Whoop по'), p);
  }
  assert.ok(!source('dashboard.html').includes('id="updated"'));
  assert.ok(!source('nav.js').includes('syncText'));
});

test('theme is chosen in «Настройки» (light / dark / auto), not by a button on every page; every page applies it', () => {
  for (const f of fs.readdirSync(PORTAL).filter(f => f.endsWith('.html'))) {
    const h = source(f);
    assert.ok(!h.includes('id="theme"'), f + ': кнопки «Тема» на странице нет');
    assert.ok(!h.includes("localStorage.getItem('theme')"), f + ': тему применяет nav.js');
    assert.ok(h.includes('src="nav.js"'), f + ': nav.js применяет тему');
  }
  assert.ok(!source('common.js').includes("$('#theme')"));
  const s = source('settings.html');
  assert.match(s, /<div class="seg" id="themes">\s*<button data-t="light">Светлая<\/button><button data-t="dark">Тёмная<\/button><button data-t="auto">Авто<\/button>/);
  assert.ok(source('photos.html').includes(':root[data-theme="dark"] .viz-root'), '«Фото» — и выбранная тёмная тема');
});

test('name screen opened again (e.g. «Назад» after the first launch) with a profile already open → goes to the dashboard', () => {
  const h = source('profile.html');
  assert.match(h, /health\.profiles\(\)\.then\(i => \{ if \(i\.current\) location\.replace\('dashboard\.html'\)/);
});

test('FatSecret of another person: link and its code on «Настройки», link URL only as a field value', () => {
  const s = source('settings.html');
  for (const call of ['H.fatsecretLink()', 'H.fatsecretLinkCancel()', 'H.codeEntered(']) assert.ok(s.includes(call), call);
  assert.ok(s.includes("$('#fslinkurl').value = link.url"), 'ссылка — в value поля, не в innerHTML');
  assert.ok(!/innerHTML[^;]*link\./.test(s));
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  for (const ch of ["'health:fsLink'", "'health:fsLinkCancel'"]) assert.ok(pre.includes(ch), ch);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  for (const ch of ["ipc('health:fsLink'", "ipc('health:fsLinkCancel'", 'fatsecretLink: fsLinkStatus()']) assert.ok(main.includes(ch), ch);
});

test('«Весы» on «Настройки»: Mac only, tester without writing, texts not as markup', () => {
  const s = source('settings.html');
  assert.ok(s.includes('<div class="card" id="scale" hidden>'), 'карточка скрыта, пока приложение не скажет, что это Mac');
  assert.ok(s.includes("$('#scale').hidden = !x.available"));
  assert.ok(s.includes('if (H.scale) {'), 'без моста весов (iPhone, браузер) — карточки нет');
  for (const call of ['H.scale()', 'H.scaleSave(', 'H.scaleTest(', 'H.onScale(', 'H.onScalePacket(']) assert.ok(s.includes(call), call);
  assert.ok(s.includes("$('#scElseText').textContent"), 'имя профиля — текстом');
  assert.ok(s.includes('Проверка ничего не записывает'));
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  for (const ch of ["'health:scale'", "'health:scaleSave'", "'health:scaleTest'", "'health:scalePacket'"]) assert.ok(pre.includes(ch), ch);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  for (const ch of ["ipc('health:scale'", "ipc('health:scaleSave'", "ipc('health:scaleTest'"]) assert.ok(main.includes(ch), ch);
  assert.ok(main.includes("process.platform !== 'darwin'"), 'слушатель — только на Mac');
  const pkg = require('../package.json');
  assert.deepStrictEqual(pkg.build.mac.extraResources, [{from: 'native/build/selscale', to: 'selscale'}]);
  assert.ok(pkg.build.mac.extendInfo.NSBluetoothAlwaysUsageDescription);
});

test('«Настройки»: вкладки «Общие» и «Интеграции»; сервисы и весы — в «Интеграциях», «О себе» и цели — в «Общих»', () => {
  const s = source('settings.html');
  assert.ok(s.includes('<button data-tab="general">Общие</button><button data-tab="integrations">Интеграции</button>'));
  const tabOf = id => {
    const i = s.indexOf(`<div class="card" id="${id}"`), g = s.indexOf('<div class="tab" data-tab="general"'), n = s.indexOf('<div class="tab" data-tab="integrations"');
    assert.ok(i > 0, id);
    return n < g ? (i > g ? 'general' : 'integrations') : (i > n ? 'integrations' : 'general');
  };
  for (const id of ['fatsecret', 'whoop', 'scale']) assert.strictEqual(tabOf(id), 'integrations', id);
  for (const id of ['person', 'history', 'plan', 'supps']) assert.strictEqual(tabOf(id), 'general', id);
  assert.ok(!s.includes('scHeight'), 'рост и прочее — не в карточке весов');
  for (const call of ['H.person()', 'H.savePerson(']) assert.ok(s.includes(call), call);
  assert.ok(s.includes("$('#personWho').textContent"), 'имя профиля — текстом');
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  for (const ch of ["'health:person'", "'health:personSave'"]) assert.ok(pre.includes(ch), ch);
});

test('«Запуск» в «Общих»: автозапуск, подсказка про разрешение macOS; main.js — трей, один экземпляр, выход', () => {
  const s = source('settings.html');
  assert.ok(s.includes('<div class="card" id="login" hidden>'), 'карточка скрыта, пока приложение не скажет, что автозапуск есть');
  const i = s.indexOf('<div class="card" id="login"'), g = s.indexOf('<div class="tab" data-tab="general"'), n = s.indexOf('<div class="tab" data-tab="integrations"');
  assert.ok(i > g && (n < g || i < n), '«Запуск» — во вкладке «Общие»');
  assert.ok(s.includes('if (H.login) {'), 'без моста (браузер) — карточки нет');
  for (const call of ['H.login()', 'H.loginSave(', 'H.onLogin(']) assert.ok(s.includes(call), call);
  for (const t of ["$('#login').hidden = !x.available", "$('#loginOn').checked = x.on", "$('#loginApprove').hidden = !x.needsApproval"])
    assert.ok(s.includes(t), t);
  assert.ok(s.includes('Объекты входа'));
  assert.ok(!s.includes('Слышно, пока SEL открыт'), 'весы слышно и в фоне');
  const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  for (const ch of ["'health:login'", "'health:loginSave'"]) assert.ok(pre.includes(ch), ch);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  for (const ch of ["ipc('health:login'", "ipc('health:loginSave'", 'requestSingleInstanceLock()', "app.on('second-instance'",
                    "app.on('activate'", "'session-end'", 'quitting = true', 'new Tray(', 'trayLib.startedAtLogin(', 'app.setLoginItemSettings('])
    assert.ok(main.includes(ch), ch);
  assert.ok(!main.includes("app.on('window-all-closed', () => app.quit())"), 'закрытое окно — в трей, а не выход');
  const show = main.slice(main.indexOf('function showWin()'), main.indexOf('function loginInfo()'));
  assert.ok(show.includes('app.focus({steal: true})'), 'Mac: окно из трея — поверх других программ');
  assert.ok(show.includes('trayLib.updateOnShow('), 'обновление при открытии — только из спрятанного окна');
  assert.ok(main.includes('app.relaunch(Object.assign({args: trayLib.relaunchArgs(process.argv)}'), 'перезапуск — без --hidden');
  assert.ok(main.includes('execPath: process.env.PORTABLE_EXECUTABLE_FILE'), 'Windows portable: перезапуск — сам exe, а не распакованная копия');
});

test('«Настройки»: подсказки целей — на выбранную дату; ошибка кода FatSecret не стирается обновлением статуса', () => {
  const s = source('settings.html');
  assert.ok(s.includes("$('#date').addEventListener('change', hints)"), 'смена даты пересчитывает подсказки и калории');
  assert.ok(s.includes("DATA.targets.filter(r => r.start <= ds)"), 'как сохранение: по каждой колонке — последнее значение не позже даты');
  assert.ok(!s.includes('DATA.goals || {})[col]'), 'не цели на сегодня');
  assert.ok(s.includes('v.lastError || authErr[name]'), 'show() держит ошибку входа');
});

test('после смены профиля старые запросы отклоняются даже при возврате в прежний профиль', async t => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const handlers = {}, calls = [];
  const ROOT = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sel-profiles-'));
  t.after(() => fs.rmSync(ROOT, {recursive: true, force: true}));
  const profiles = require('../profiles'), today = () => '2026-12-10';
  const first = profiles.create(ROOT, 'А', today()), second = profiles.create(ROOT, 'Б', today());
  const ctx = {ROOT, profiles, today, store: require('../store'), datadir: require('../datadir'),
    TEST: true, app: {getVersion: () => '2.6.0'}, updaterLib: {create: () => ({})}, services: {}, log: {info() {}}, pending: {},
    Response, isDataJs: () => true, CSP: '', profileEpoch: 0, need: () => ctx.DATA, answer: fn => fn(),
    ipc: (name, fn) => { handlers[name] = fn; }, alcohol: new Proxy({}, {get: (_, key) => () => calls.push(key)})};
  vm.runInNewContext(main.slice(main.indexOf('function openProfile('), main.indexOf('/** Переключиться на профиль')), ctx);
  vm.runInNewContext(main.slice(main.indexOf('function serve(req)'), main.indexOf('  if (isPhotosIndex(req.url))')) + '}', ctx);
  vm.runInNewContext(main.slice(main.indexOf('const forEvening = '), main.indexOf("ipc('health:folder'")), ctx);
  ctx.openProfile(first.id);
  const js = await ctx.serve({url: 'app://h/data/data.js'}).text();
  const page = {profileEpoch: vm.runInNewContext(js + '\nRAW.profileEpoch'), expected: [], expectedMorning: null, note: 'Текст'};
  const args = {alcohol: ['мало'], alcoholEdit: [], alcoholAdd: ['мало', 'Текст'], alcoholRemove: []};
  const request = ([name, fields]) => handlers['health:' + name]('2026-12-09', ...fields, page);
  for (const action of Object.entries(args)) await request(action);
  for (const profile of [second, first]) {
    ctx.openProfile(profile.id);
    assert.strictEqual(ctx.DATA, profile.dir);
    for (const action of Object.entries(args)) assert.strictEqual((await request(action)).ok, false);
  }
  assert.deepStrictEqual(calls, ['answer', 'editEvening', 'add', 'removeEvening']);
});

test('unsaved input survives a background update: nav.js marks typing, main.js reloads only an idle page; buttons «Обновить» reload', () => {
  const nav = source('nav.js'), main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(nav.includes('document.addEventListener("input"') && nav.includes('window.selEditing = true'), 'ввод человека отмечается');
  assert.ok(nav.includes('e.isTrusted'), 'только ввод человека, не программные значения');
  assert.ok(main.includes("executeJavaScript('window.selReloadPending = !!window.selEditing', true)"));
  const upd = main.slice(main.indexOf('async function updateAll('), main.indexOf('function ipc('));
  assert.ok(upd.includes('reloadIfIdle()') && !/\breload\(\)/.test(upd), 'фоновое обновление — только reloadIfIdle');
  assert.ok(nav.includes('window.selEditing = false; window.health.update()'), '«Обновить» под заголовком — перезагрузить');
  assert.ok(source('settings.html').includes('window.selEditing = false; H.update()'));
});
