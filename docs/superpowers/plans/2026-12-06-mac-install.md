# Установка на Mac и знакомство — план работ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SEL для Mac раздаётся одним dmg, сама предлагает переехать в «Программы», а новичка встречает знакомство
(имя → подключение FatSecret и Whoop) вместо системного окна про папку данных.

**Architecture:** Решения «где живёт SEL» — чистые функции в новом `desktop/placement.js` (тесты в Node), их вызывает
`main.js` в начале `whenReady`. Папка данных новичка выбирается без вопроса (`datadir.firstDir`). Знакомство — новая
страница `portal/welcome.html` на существующих IPC (`createProfile` с `{stay: true}`, `connect`, `code`, `status`) и
двух новых (`health:pickFolder`, `health:welcomeDone`). dmg собирает electron-builder (цель `dmg`, `universal`), фон
и подсказку рисует headless Chrome, как `scripts/tray_icon.js`.

**Tech Stack:** Electron 45, electron-builder 26 (`dmg`, `universal`), Node 26 `node:test`, headless Chrome, `hdiutil`.

**Spec:** `docs/superpowers/specs/2026-12-06-mac-install-design.md`

## Global Constraints

- Ветка `mac-install` от `main`. Файлы и код ветки `iphone-app` не трогать; `desktop/core.js`, iCloud — их нет.
- После любых правок — `cd desktop && npm test` (страницы — `RENDER=1 npm test`); перед коммитом — `node scripts/public_check.js`.
- Каждый модуль, который подключает `main.js`, — в `build.files` (`test/build_files.test.js` проверит).
- Текст из CSV и от сервисов — в `innerHTML` только через `esc()`; на `welcome.html` — только `textContent`.
- На экранах знакомства нет слов «папка данных», «ключ», «профиль», «CSV», «токен».
- Тексты (точно): вопрос переезда — «Переместить SEL в папку „Программы“?», кнопки «Переместить» / «Не сейчас»,
  галочка «Больше не спрашивать»; надпись окна образа — «Перетащите SEL в „Программы“».
- Имя сборки для Mac — `SEL-${version}-mac.dmg`; zip для Mac больше не собирается. Подпись — `identity: "-"`,
  `hardenedRuntime: false` (как сейчас).
- `config.json` (userData): новый ключ `noMovePrompt: true` — «больше не спрашивать».
- Каждое заметное изменение — пункт в «Не выпущено» `desktop/CHANGELOG.md` в том же коммите. Выпуск (`npm run release`)
  в план не входит.
- Готово и закоммичено → `cd desktop && npm run app:mac` (правило проекта).

## Review Focus

1. **SEL открыта прямо из окна образа, переезд прошёл** — новая копия в /Applications запускается сама, окно образа
   ничего не держит; автозапуск не записан на путь `/Volumes/…` (Task 1 `stable`, Task 2).
2. **В «Программах» уже стоит SEL новее** — без подтверждения не заменяется (Task 1 `newer`, Task 2 conflictHandler).
3. **Переустановка: в «Документы/SEL» уже есть данные** — знакомства нет, сразу сводка; данные 1.x — прежний экран
   переноса (Task 3 тест `firstDir` + Task 4 smoke с готовой папкой).
4. **«У меня уже есть данные SEL» → выбрана папка без данных** — SEL остаётся на знакомстве с понятной ошибкой, а не
   создаёт пустую папку и не перезапускается (Task 4 тест страницы).
5. **FatSecret ушёл во вход «по коду» (oob)** — на шаге 3 появляется поле кода, а не вечное «не подключено» (Task 4).

---

### Task 1: `placement.js` — где живёт SEL (чистые функции)

**Files:**
- Create: `desktop/placement.js`
- Modify: `desktop/package.json` (`build.files` += `"placement.js"`)
- Test: `desktop/test/placement.test.js`

**Interfaces:**
- Produces:
  - `transient(execPath: string): boolean` — `true`, если путь внутри `/Volumes/` или содержит `/AppTranslocation/`.
  - `offerMove({platform, packaged, inApps, atLogin, check, dontAsk}): boolean` — `true` только при
    `platform === 'darwin' && packaged && !inApps && !atLogin && !check && !dontAsk`.
  - `stable({platform, inApps, dontAsk, execPath}): boolean` — не Mac → `true`; Mac → `inApps || (dontAsk && !transient(execPath))`.
  - `newer(installed: string|null, mine: string): boolean` — версия в /Applications строго новее нашей
    (через `changelog.cmp`); `null` → `false`.
  - `bundleVersion(appPath: string): string|null` — `CFBundleShortVersionString` из `Contents/Info.plist`
    (`plutil -extract … raw`), нет/не читается → `null`.

- [ ] **Step 1: Write the failing tests** — `test/placement.test.js`:
  - `transient`: `'/Volumes/SEL 2.5.0/SEL.app/Contents/MacOS/SEL'` → true;
    `'/private/var/folders/x/AppTranslocation/ABC/d/SEL.app/Contents/MacOS/SEL'` → true;
    `'/Applications/SEL.app/Contents/MacOS/SEL'` → false; `'/Users/a/Downloads/SEL.app/Contents/MacOS/SEL'` → false.
  - `offerMove`: базовый `{platform:'darwin', packaged:true, inApps:false, atLogin:false, check:false, dontAsk:false}` → true;
    по одному флагу «против» (win32, packaged:false, inApps:true, atLogin:true, check:true, dontAsk:true) → false каждый.
  - `stable`: `win32` → true; darwin inApps → true; darwin `/Volumes/…` dontAsk → false; darwin Downloads dontAsk → true;
    darwin Downloads без dontAsk → false.
  - `newer`: `('2.6.0','2.5.0')` → true; `('2.5.0','2.5.0')` → false; `('2.4.1','2.5.0')` → false; `(null,'2.5.0')` → false.
  - `bundleVersion` (skip не на darwin): временный `X.app/Contents/Info.plist` с `CFBundleShortVersionString` `2.6.0`
    → `'2.6.0'`; без Info.plist → `null`.
- [ ] **Step 2: Run** `cd desktop && node --test test/placement.test.js` — FAIL (`Cannot find module '../placement'`).
- [ ] **Step 3: Implement** `desktop/placement.js` с экспортом `{transient, offerMove, stable, newer, bundleVersion}`; `build.files` += `placement.js`.
- [ ] **Step 4: Run** `node --test test/placement.test.js test/build_files.test.js` — PASS.
- [ ] **Step 5: Commit** `git add desktop/placement.js desktop/test/placement.test.js desktop/package.json && git commit -m "Где живёт SEL: решения о переезде в «Программы» и автозапуске"`

### Task 2: Переезд в «Программы» и автозапуск только с постоянного пути (`main.js`)

**Files:**
- Modify: `desktop/main.js` (начало `app.whenReady().then(...)` и блок `loginCfg` там же), `desktop/CHANGELOG.md`

**Interfaces:**
- Consumes: Task 1 — `offerMove`, `stable`, `newer`, `bundleVersion`.
- Produces: `async function offerMoveToApplications(): Promise<void>` в `main.js` (ничего не возвращает; при успехе
  Electron сам перезапускает SEL); `config.json → noMovePrompt`.

- [ ] **Step 1: `offerMoveToApplications()`** — `await` сразу после строки `if (HIDDEN) {…}` в `whenReady` (нужен
  `HIDDEN` как `atLogin`) и до `createWindow()` (окно спрашивает без родителя, ничего ещё не запомнено). Внутри:
  - `if (!placement.offerMove({platform: process.platform, packaged: app.isPackaged, inApps: MAC && app.isInApplicationsFolder(), atLogin: HIDDEN, check: TEST || !!process.env.HEALTH_SMOKE, dontAsk: !!datadir.readCfg(app.getPath('userData')).noMovePrompt})) return;`
  - `dialog.showMessageBox({type: 'question', title: 'SEL', message: 'Переместить SEL в папку „Программы“?', detail: 'Так SEL будет на месте после перезагрузки Mac и сможет запускаться сама при входе в систему.', buttons: ['Переместить', 'Не сейчас'], defaultId: 0, cancelId: 1, checkboxLabel: 'Больше не спрашивать'})`.
  - галочка → `datadir.saveCfg(userData, {noMovePrompt: true})`; «Не сейчас» → `return`.
  - «Переместить» → `try { app.moveToApplicationsFolder({conflictHandler}) } catch (e) { log.warn('не перемещено в Программы', e); await dialog.showMessageBox({type: 'warning', title: 'SEL', message: 'Не получилось переместить SEL', detail: e.message + '\nSEL продолжит работать отсюда.'}); }`
  - `conflictHandler(type)`: `'existsAndRunning'` → `true`; `'exists'` → `v = placement.bundleVersion('/Applications/SEL.app')`;
    `placement.newer(v, app.getVersion())` → `showMessageBoxSync` «В „Программах“ SEL новее (${v}). Заменить её этой (${app.getVersion()})?»,
    кнопки «Не заменять» / «Заменить», `defaultId: 0` → вернуть `response === 1`; иначе `true`.
  - журнал: `log.info('переезд в Программы', {result})`.
- [ ] **Step 2: Автозапуск** — в блоке `if (LOGIN_OK && loginCfg === undefined) saveLogin(true);` добавить условие
  `placement.stable({platform: process.platform, inApps: MAC && app.isInApplicationsFolder(), dontAsk: !!cfg.noMovePrompt, execPath: process.execPath})`.
  Ветку Windows не менять.
- [ ] **Step 3: CHANGELOG** «Не выпущено» → «Новое»: «SEL, открытая не из „Программ“ (из окна установки или из
  „Загрузок“), предлагает переехать туда сама — тогда она на месте после перезагрузки и может запускаться при входе».
- [ ] **Step 4: Run** `cd desktop && npm test` — PASS; `HEALTH_DOCUMENTS=$(mktemp -d) HEALTH_SMOKE=1 npx electron .` —
  строка `SMOKE {…}` без окна переезда (check).
- [ ] **Step 5: Commit** `git add desktop/main.js desktop/CHANGELOG.md && git commit -m "Предложение переехать в «Программы»; автозапуск — только с постоянного места"`

### Task 3: Папка данных новичка — без вопроса (`datadir.js`, `main.js`)

**Files:**
- Modify: `desktop/datadir.js`, `desktop/main.js:313-321` (`resolveDataDir`)
- Test: `desktop/test/datadir.test.js`

**Interfaces:**
- Produces: `datadir.firstDir(cur: {dir, missing}, documents: string): string|null` — `!cur.dir && !cur.missing` →
  `defaultDir(documents)`, иначе `null`.

- [ ] **Step 1: Failing test** в `test/datadir.test.js`: `firstDir({dir: null, missing: null}, '/D')` → `path.join('/D','SEL','data')`;
  `firstDir({dir: null, missing: '/old'}, '/D')` → `null`; `firstDir({dir: '/x', missing: null}, '/D')` → `null`.
- [ ] **Step 2: Run** `node --test test/datadir.test.js` — FAIL (`firstDir is not a function`).
- [ ] **Step 3: Implement** `firstDir` + экспорт. В `resolveDataDir` после `if (cur.dir) return cur.dir;`:
  `const first = datadir.firstDir(cur, app.getPath('documents')); if (first) { datadir.save(userData, first); log.info('папка данных по умолчанию', {dir: first}); return first; }` — до `showWin()`.
  `askDataDir({missing})` остаётся для пропавшей папки.
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `git commit -am "Новичку папка данных — «Документы/SEL» без вопроса"`

### Task 4: Знакомство — `portal/welcome.html`

**Files:**
- Create: `portal/welcome.html`
- Modify: `desktop/main.js` (`firstRun === 'new'` → welcome; `createProfile(name, opts)`; `useProfile` — URL-проверка;
  IPC `health:pickFolder`, `health:welcomeDone`, `health:welcomeInfo`), `desktop/preload.js`, `desktop/CHANGELOG.md`
- Test: `desktop/test/portal_pages.test.js` (+ `PAGES`-список синтаксиса, строка с `'profile.html'`), `desktop/test/portal_render.test.js`

**Interfaces:**
- Consumes: существующие `window.health.status()`, `.onStatus(cb)`, `.connect(s)`, `.codeEntered(v)`, `.profiles()`,
  `Nav.logo(56)`.
- Produces (preload → main):
  - `health.createProfile(name, opts?)` → `health:profileCreate(name, opts)`; `opts.stay === true` и `firstRun === 'new'`
    → `profiles.create` + `openProfile(id)`, `firstRun = null`, **без** навигации и `updateAll`; → `{ok, id}` (через `answer`).
  - `health.welcomeInfo()` → `health:welcomeInfo` → `{where: string}`: `ROOT === datadir.defaultDir(documents)` →
    `MAC ? 'Документы/SEL' : 'Документы\\SEL'`, иначе `ROOT`.
  - `health.pickFolder()` → `health:pickFolder` → `showOpenDialog({properties: ['openDirectory']})`; отмена → `{ok: false}`;
    `datadir.fromPicked(p).existing === false` → `{ok: false, error: 'В этой папке нет данных SEL'}`; есть → `datadir.save`
    + `app.relaunch({args: trayLib.relaunchArgs(process.argv)}); app.exit(0)`.
  - `health.welcomeDone()` → `health:welcomeDone` → `answer(() => useProfile(PROFILE))`; в `useProfile` условие
    `getURL().includes('/profile.html')` расширить на `'/welcome.html'`.

- [ ] **Step 1: Failing page tests** в `test/portal_pages.test.js`:
  - `'welcome.html — three steps, no menu, no technical words'`: в источнике есть `id="step1"`, `id="step2"`, `id="step3"`,
    `'Добро пожаловать в SEL'`, `'Как вас зовут?'`, `'Подключите сервисы'`, `'У меня уже есть данные SEL'`, вызовы
    `createProfile(`, `{stay: true}`, `pickFolder(`, `welcomeDone(`, `connect(`, `codeEntered(`; нет `<nav` / `id="nav"`;
    регэксп `/папк[аеиу] данных|ключ|профил|CSV|токен/i` не находит совпадений в видимом тексте (тексты элементов
    и строковые литералы, кроме имён вызовов).
  - `'welcome.html — services without an app key are hidden, oob shows the code field'`: в коде есть `hasKey` и `oob`.
  - `welcome.html` добавить в список страниц, чей синтаксис проверяется (строка с `'profile.html'`).
- [ ] **Step 2: Run** `node --test test/portal_pages.test.js` — FAIL (`ENOENT welcome.html`).
- [ ] **Step 3: `portal/welcome.html`** — стиль и каркас как `profile.html` (`.box`, `.card`, `.btn`, `.link`, `.err`,
  `Nav.logo(56)`, `nav.js` без меню). Шаги — три `.card`, видна одна:
  1. «Добро пожаловать в SEL» / «Сон · питание · тренировки — в одном месте.» / «Данные хранятся только у вас: ${where}»
     / [Начать] / ссылка «У меня уже есть данные SEL» → `pickFolder()`; `{ok:false, error}` → `.err`.
  2. «Как вас зовут?» / поле (maxlength 40, autofocus) / [Дальше] → `createProfile(name, {stay: true})`; ошибка → `.err`.
  3. «Подключите сервисы» / строки «FatSecret — питание и вес», «Whoop — сон и тренировки» с [Подключить] и «✓» по
     `status().services[s].connected`; сервис с `hasKey === false` скрыт; при `status().oob` у FatSecret — поле
     «Код со страницы FatSecret:» + [Готово] → `codeEntered(v)`; подпись «Можно позже — в „Настройках“»; [Готово] → `welcomeDone()`.
  Без `window.health` — как в `profile.html`: «Знакомство есть только в приложении SEL». Если `profiles().current`
  уже есть при открытии — `location.replace('dashboard.html')`.
- [ ] **Step 4: main.js + preload** — по Interfaces; в `whenReady`: `firstRun === 'new'` → `win.loadURL('app://h/portal/welcome.html')`,
  иначе прежнее `profile.html?first=…`. `protocol.js` отдаёт любой файл portal/ — не трогать.
- [ ] **Step 5: Render test** в `test/portal_render.test.js` — через тот же помощник `page(...)`, что у остальных страниц:
  `welcome.html` рисуется в Chrome без ошибок, виден «Добро пожаловать в SEL» (без `window.health` — сообщение «Знакомство есть только в приложении SEL»).
- [ ] **Step 6: Run** `cd desktop && RENDER=1 npm test` — PASS; smoke новичка:
  `HEALTH_DOCUMENTS=$(mktemp -d) HEALTH_SMOKE=1 npx electron .` → в `text` есть «Добро пожаловать в SEL»; smoke с
  папкой, где уже есть профиль (создать во временной папке через `profiles.create(store.dataDir(<папка>), 'Тест', '2026-12-06')`
  коротким `node -e` — `HEALTH_DOCUMENTS` это «Документы», корень данных — `store.dataDir` от неё) → сводка, не знакомство.
- [ ] **Step 7: CHANGELOG** «Новое»: «Знакомство при первом запуске: как вас зовут и подключение FatSecret и Whoop —
  без вопросов про папки. Если данные SEL уже есть (переустановка) — ссылка „У меня уже есть данные SEL“».
- [ ] **Step 8: Commit** `git add portal/welcome.html desktop/main.js desktop/preload.js desktop/test desktop/CHANGELOG.md && git commit -m "Знакомство при первом запуске: имя и подключение сервисов"`

### Task 5: Сборка — один универсальный dmg с окном установки и подсказкой

**Files:**
- Create: `desktop/build/dmg/background.html`, `desktop/build/dmg/help.html` (исходники картинок),
  `desktop/scripts/dmg_art.js` (рисует), `desktop/build/background.png`, `desktop/build/background@2x.png`,
  `desktop/build/Если SEL не открывается.png` (результаты, в git)
- Modify: `desktop/package.json` (`mac`, `dmg`), `desktop/scripts/collect.js`, `desktop/scripts/install.js`, `desktop/CHANGELOG.md`
- Test: `desktop/test/dist.test.js`, `desktop/test/install.test.js`

**Interfaces:**
- Consumes: ничего из задач 1–4.
- Produces: `dist/<версия|dev>/SEL-<версия>-mac.dmg`; `install.js` ставит из него.

- [ ] **Step 1: Failing tests.**
  - `dist.test.js`: в тесте collect заменить `SEL-${version}-mac-arm64.zip` на `SEL-${version}-mac.dmg` (и `.dmg.blockmap`
    рядом — должен быть отброшен); ожидания `ls()` — с `.dmg`.
  - `install.test.js`: `zipApp` → `dmgApp(dist, file)`: `hdiutil create -quiet -srcfolder <src> -volname SEL -format UDZO <dist>/<FOLDER>/SEL-${VERSION}-mac.dmg`;
    тест `'replaces installed app with the build for this Mac'` → `'replaces installed app from the dmg'` (один dmg, без
    второй архитектуры), остальные тесты — на `dmgApp`; новый тест: после установки `hdiutil info` не содержит
    смонтированного тома с путём из временной папки теста.
- [ ] **Step 2: Run** `node --test test/dist.test.js test/install.test.js` — FAIL.
- [ ] **Step 3: collect.js** — `OF.mac = f => /-mac\.dmg$/.test(f)`; `mine = f => /\.(dmg|exe)$/.test(f) && f.includes(`-${VERSION}-`)`
  (и в чистке `dev` — `/\.(dmg|exe)$/`); комментарий в шапке — dmg.
- [ ] **Step 4: install.js** — `DMG = path.join(DIST, FOLDER, `${NAME}-${VERSION}-mac.dmg`)`; ошибка «Нет сборки … — сначала
  npm run dist:mac» как была; распаковку `ditto -x -k` заменить на `hdiutil attach -nobrowse -readonly -noautoopen -mountpoint <tmp>/mnt <DMG>`
  → копия `<tmp>/mnt/SEL.app` прежним способом (`next`/`prev`) → `hdiutil detach <tmp>/mnt` в `finally` (до `rmSync(tmp)`).
- [ ] **Step 5: Run** `node --test test/dist.test.js test/install.test.js` — PASS.
- [ ] **Step 6: Картинки.** `scripts/dmg_art.js` по образцу `scripts/tray_icon.js` (headless Chrome, проверка размера,
  запись через временный файл): `build/dmg/background.html` → `build/background.png` 660×420 и `background@2x.png`
  1320×840; `build/dmg/help.html` → `build/Если SEL не открывается.png` 1200×900. Фон: светлый, стрелка от места
  значка SEL (x 170, y 180) к «Программам» (x 490, y 180), надпись «Перетащите SEL в „Программы“», внизу мелко:
  «Mac не открывает SEL? Откройте „Если SEL не открывается“». Подсказка — три пронумерованных шага-схемы (не снимки):
  1 «Дважды щёлкните SEL в „Программах“ — Mac скажет, что не может проверить приложение. Нажмите „Готово“.»
  2 «Откройте  › Системные настройки › Конфиденциальность и безопасность, прокрутите вниз.»
  3 «Напротив „SEL заблокировано“ нажмите „Всё равно открыть“ и подтвердите паролем Mac. Это нужно один раз.»
  Перед текстами шагов 1 и 3 — проверить настоящие формулировки на этом Mac: скачанной копии поставить
  `xattr -w com.apple.quarantine "0081;$(printf %x $(date +%s));Safari;" SEL.app` и открыть.
- [ ] **Step 7: package.json** — `mac.target: [{"target": "dmg", "arch": ["universal"]}]`, `mac.artifactName: "SEL-${version}-mac.${ext}"`,
  `mac.x64ArchFiles: "Contents/Resources/selscale"`; новый ключ `dmg`:
  `{"title": "SEL ${version}", "background": "build/background.png", "window": {"width": 660, "height": 420}, "iconSize": 96,
  "contents": [{"x": 170, "y": 180, "type": "file"}, {"x": 490, "y": 180, "type": "link", "path": "/Applications"},
  {"x": 330, "y": 340, "type": "file", "path": "build/Если SEL не открывается.png"}], "writeUpdateInfo": false}`.
- [ ] **Step 8: Сборка** `cd desktop && npm run dist:mac` — в `dist/dev/` один `SEL-<версия>-mac.dmg` (~200 МБ), zip нет;
  `lipo -archs` у `SEL.app/Contents/MacOS/SEL` и `Contents/Resources/selscale` из смонтированного dmg → `x86_64 arm64`;
  строка afterPack «приватность: ок» есть. Открыть dmg — вид окна как на фоне, значки на местах.
- [ ] **Step 9: CHANGELOG** «Изменено»: «SEL для Mac — один файл .dmg для всех Mac (Apple M и Intel): открыть и
  перетащить SEL в „Программы“. Внутри — картинка, что делать, если Mac не открывает SEL».
- [ ] **Step 10: Commit** `git add desktop/build desktop/scripts desktop/package.json desktop/test desktop/CHANGELOG.md && git commit -m "Mac: один универсальный dmg с окном установки и подсказкой"`

### Task 6: Документы и проверка целиком

**Files:**
- Modify: `README.md`, `CLAUDE.md`

- [ ] **Step 1: README** — новый раздел «Установка для друзей» перед «Как запустить у себя»: открыть присланный
  `SEL-<версия>-mac.dmg` → перетащить SEL в «Программы» → открыть; если Mac не открывает — те же три шага, что на
  картинке; Windows — присланный `SEL-<версия>-win-x64.exe`, SmartScreen → «Подробнее» → «Выполнить в любом случае».
- [ ] **Step 2: CLAUDE.md** — «Сборка»: `dist/<версия>/SEL-<версия>-mac.dmg` (универсальный) вместо двух zip;
  `install.js` ставит из dmg; в «Код» — `placement.js` (где живёт SEL: переезд в «Программы», автозапуск);
  в структуре portal/ — `welcome.html` (знакомство новичка; `profile.html` — перенос 1.x и старых данных).
- [ ] **Step 3: Тесты и приватность** — `cd desktop && RENDER=1 npm test` PASS; `node scripts/public_check.js` → «Чисто».
- [ ] **Step 4: Commit** `git commit -am "Документы: установка из dmg, знакомство"`
- [ ] **Step 5: Установка и ручная проверка** — `cd desktop && npm run app:mac`. Затем как друг: скопировать dmg,
  пометить его как скачанный (`xattr -w com.apple.quarantine …`), отдельная учётная запись macOS (или временно убрать
  `~/Library/Application Support/SEL/config.json` — сначала копия!): открыть dmg → запустить SEL прямо из окна →
  блокировка → шаги из подсказки → вопрос «Переместить…» → «Переместить» → SEL перезапустилась из /Applications →
  знакомство → имя → подключить FatSecret → «Готово» → сводка с загрузкой. Проверить: `Системные настройки › Основные ›
  Объекты входа` — SEL указывает на /Applications. Вернуть config.json.
