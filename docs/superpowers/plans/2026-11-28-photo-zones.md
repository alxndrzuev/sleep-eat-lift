# Фото: сравнение по зонам — план работ (этап А)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Вырезки плеч, рук и живота сбоку, совмещённые по своей зоне, с уточнённым по снимку краем, замерами в мм и полосой шума; проверочный набор меряет повторяемость и шум замеров.

**Architecture:** Новая чистая логика зон — `portal/photos_zones.js` (без DOM, тесты в Node): рамка зоны по суставам, контур маски, уточнение края по пикселям, замеры, матрица вырезки, шум, SVG-график. `photos_app.js` вызывает её при загрузке/пересборке (пиксели — из canvas), пишет `photos/zones/*.jpg` и поле `zones` в индексе. Страница `photos.html` показывает зоны, контур, замеры. Набор (`scripts/photos_bench.js` + `desktop/bench/`) гоняет те же функции на своих снимках с дрожанием.

**Tech Stack:** JS без зависимостей (страница с app://, Node `node:test`), MediaPipe из `portal/vendor/` (как сейчас), Electron без окна для набора.

**Spec:** `docs/superpowers/specs/2026-11-28-photo-zones-design.md`

## Global Constraints

- Масштаб зон — только общий `s` из `PhotosCore.alignAll` (рост = `FRAME.HS` = 4300 px шаблона). В зонах — только поворот и сдвиг; никаких масштабов/деформаций по краям мягких тканей.
- Замеры хранятся в px оригинала; в px шаблона — `× sfit` (текущий масштаб снимка), в мм — `× height_cm × 10 / 4300`.
- Нет замера (не `0`), если край неуверенный или зона обрезана; каждая цифра на странице — с шумом.
- Фото, вырезки, контуры, замеры пользователя — не в git; всё из своих снимков в наборе — только в `PHOTO_BENCH_OWN` (`~/Documents/SEL/photo-bench-own`). Сеть — нет.
- Загрузка серии — не больше +1 с на снимок (замер — в задаче 8).
- 65 нынешних снимков: поза и выравнивание всей фигуры не меняются (прежняя планка `baseline.json`: сдвиг ≤ 5 px).
- Текст в `innerHTML` — только через `esc()`; новые скрипты страницы — обычными `<script>` (страница без модулей и fetch).
- Перед каждым коммитом — `cd desktop && npm test` и `node scripts/public_check.js`; страницу трогали — `RENDER=1 npm test`.
- Каждое заметное изменение — пункт в «Не выпущено» `desktop/CHANGELOG.md` в том же коммите (для пользователя, без имён файлов).
- Коммиты — с `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; push — только по просьбе.

## Review Focus

- **Индекс без зон** (до пересборки, старые `kp` без `j`): страница работает как сейчас, показывает плашку «пересоберите», зоны недоступны — тест в задаче 6.
- **Зона обрезана** (локоть вне кадра, голова срезана у плеч): замера нет (`why: "обрезано"`), вырезка не пишется, ничего не падает — тест в задаче 3 и 5.
- **Слабый контраст** (светлая кожа на светлой стене): точки края `ok:false`, замер `why: "край"` вместо неверной цифры — тест в задаче 2/3.
- **Рост не введён или введён не так** («17,5», «1750», пусто): без роста — проценты к первой серии; неверный — ошибка у поля, ничего не пишется — тест в задаче 4 и 6.
- **Мало серий / у A или B нет замера**: <5 серий — полоса «оценка грубая»; нет замера у A или B — «нет замера», без NaN — тест в задаче 4 и 6.

---

### Task 1: Суставы в точках фигуры и рамка зоны

**Files:**
- Modify: `portal/photos_core.js` (`keypointsFromLandmarks`: поле `j`)
- Create: `portal/photos_zones.js`
- Test: `desktop/test/portal_photos.test.js` (поле `j`), `desktop/test/portal_photos_zones.test.js` (новый)

**Interfaces:**
- Produces: `kp.j = {sl, sr, el, er, wl, wr, hl, hr}` — точки MediaPipe 11, 12, 13, 14, 15, 16, 23, 24 в px снимка (`[x, y]`, `null` — не видна/за краем, те же правила `p(i)`, что для прочих точек).
- Produces: `PhotosZones` (глобал, как `PhotosCore`):
  - `ZONES_VERSION = 1`
  - `ZONES = {shoulders: {poses: ["front", "back"], w: 2000, h: 1300, at: [1000, 480]}, arm: {poses: ["front_flex", "back_flex"], w: 1300, h: 900, at: [650, 450]}, belly: {poses: ["side", "side_left"], w: 1500, h: 1700, at: [750, 850]}}` — размер вырезки и куда ставится опорная точка, px шаблона (= px вырезки).
  - `zonesFor(pose) → string[]` — id вырезок позы: `front`/`back` → `["shoulders"]`, `front_flex`/`back_flex` → `["arm_r", "arm_l"]`, `side`/`side_left` → `["belly"]`, прочее → `[]`. Тип зоны по id: `kind(id) → "shoulders"|"arm"|"belly"`.
  - `frame(id, kp) → {angle, center: [x, y], axis: [[x,y],[x,y]]} | null` — в px снимка: `shoulders` — линия `sl–sr` горизонтально (угол приводится в ±π/2), опорная точка — середина плеч; `arm_r`/`arm_l` — отрезок `sr→er` / `sl→el` горизонтально (наименьший поворот), опорная — его середина; `belly` — `neck→root` вертикально, опорная — точка на 65 % от `neck` к `root`. `axis` — отрезок, вдоль которого меряем (плечи: `sl–sr`; рука: плечо–локоть; живот: `neck–root`). Нужной точки нет → `null`.
  - `roi(id, kp, w, h) → {x, y, w, h} | null` — прямоугольник снимка (px), где ищем край: рамка вырезки зоны, переведённая в px снимка с масштабом `torso/1260` (1260 px — корпус в шаблоне), +10 % поля, обрезанная краем кадра; `frame` null → `null`.

- [ ] **Step 0: Исходная точка набора (до любых правок).** Своих снимков в кэше набора ещё нет (`PHOTO_BENCH_OWN` пуст):
  `node scripts/photos_bench.js detect --source own` (текущий профиль; другой — `--profile <id>`; в фоне, Electron) →
  `node scripts/photos_bench.js eval --baseline` → `PHOTO_BENCH_OWN/baseline.json` и отчёт (раздел «Сдвиг выравнивания»
  теперь с цифрами). Ничего из этого не в проекте.
- [ ] **Step 1: Тесты**
  - `portal_photos.test.js`: `keypoints: joints j — shoulders, elbows, wrists, hips in image px; invisible → null` — из `lm` с `visibility 0.9` у 11–16, 23, 24 и `0.1` у 15: `kp.j.sl` = `[x11·w, y11·h]`, `kp.j.wl === null`.
  - `portal_photos_zones.test.js`: `zonesFor: shoulders for front/back, two arms for flex poses, belly for side poses, none for unknown`; `frame shoulders: tilted shoulder line → angle undoes the tilt, center between shoulders` (плечи `[400,1000]`, `[600,1040]` → `angle ≈ −atan2(40,200)`, центр `[500,1020]`); `frame arm: humerus pointing left is turned by the smallest angle, not flipped` (|angle| ≤ π/2); `frame belly: vertical axis, center at 65 % neck→root`; `frame: missing elbow → null for that arm only`; `roi: clipped by the photo, null without frame`.
- [ ] **Step 2:** `cd desktop && node --test test/portal_photos_zones.test.js test/portal_photos.test.js` → FAIL (нет `PhotosZones`, нет `j`).
- [ ] **Step 3:** Реализовать; `photos_zones.js` — тот же каркас `(function (root) {...})(globalThis)`, загрузка в тестах — `load('photos_zones.js')` из `test/_portal.js` (после `photos_core.js`, зоны берут `FRAME` оттуда).
- [ ] **Step 4:** Тесты → PASS; весь `npm test` → PASS.
- [ ] **Step 5:** Коммит «Фото, зоны: суставы в точках фигуры, рамка зоны».

### Task 2: Контур маски и уточнение края по снимку

**Files:**
- Modify: `portal/photos_zones.js`
- Test: `desktop/test/portal_photos_zones.test.js`

**Interfaces:**
- Produces: `maskContour(mask: {w, h, data}, W, H, step) → [[x, y], …]` — внешний контур самой большой связной области маски (порог 0.5), обход Мура по сетке маски, переведён в px снимка `W×H` (центры клеток), передискретизирован по длине дуги с шагом `step` px снимка; замкнутый (последняя точка ≠ первой).
- Produces: `stepOf(kp) → number` — `0.004 × torso` px снимка (torso = `|neck − root|`).
- Produces: `refineContour(pix: {x0, y0, w, h, data: RGBA}, poly, kp) → [{x, y, ok}]` — точки `poly` внутри `pix` уточнены, вне — как были, `ok: null`. Алгоритм:

```
нормаль n_i — перпендикуляр к (p_{i+1} − p_{i−1}), наружу (полигон обходится по часовой — проверить знак площади)
профиль вдоль n_i: t ∈ [−R, R] с шагом 0.5 px, R = 0.018 × torso; цвет — билинейно, затем сглаживание по t (гаусс σ = 1.5 px)
g(t) = |d/dt RGB| (евклидова норма); пик g — край; уточнение пика параболой по 3 соседям
ok = g_пик ≥ CONTRAST_MIN (12 единиц RGB на px) и пик не на краю полосы (|t| < R − 2)
после всех точек: смещение t_i против скользящей медианы (окно 7) > 3·MAD + 2 px → ok = false, t_i = медиана
```

- Константы `CONTRAST_MIN = 12`, `SEARCH = 0.018`, `STEP = 0.004` — в `PhotosZones` (подбираются в задаче 8).

- [ ] **Step 1: Тесты** (синтетические картинки, генератор в тесте: фон `(225,222,215)`, «тело» — прямоугольник/эллипс `(205,170,150)`, размытие края σ 3 px, маска — та же фигура грубо в 1/6 разрешения со сдвигом края на 8 px):
  - `maskContour: rectangle mask → closed contour along its border, step respected` (соседние точки на расстоянии `step ± 1`).
  - `maskContour: two blobs → only the larger one`.
  - `refineContour: blurred edge, mask off by 8 px → refined edge within 0.5 px of the true one` (для всех точек внутри `pix` с `ok: true`).
  - `refineContour: shadow strip 15 px outside the body → edge stays on the body` (тень `(200,198,192)`, слабее края).
  - `refineContour: body colour ≈ background (contrast < CONTRAST_MIN) → ok false`.
  - `refineContour: one spike (door frame at 10 px) → outlier marked, replaced by neighbours`.
  - `refineContour: points outside pix untouched, ok null`.
- [ ] **Step 2:** Запустить → FAIL.
- [ ] **Step 3:** Реализовать.
- [ ] **Step 4:** → PASS; `npm test` → PASS.
- [ ] **Step 5:** Коммит «Фото, зоны: контур маски и уточнение края по снимку».

### Task 3: Замеры, матрица вырезки, упрощение контура

**Files:**
- Modify: `portal/photos_zones.js`
- Test: `desktop/test/portal_photos_zones.test.js`

**Interfaces:**
- Consumes: `frame`, `refineContour` (точки `{x, y, ok}`).
- Produces: `measure(id, pts, kp, roi) → {v: number | null, why: null | "край" | "обрезано"}` — px снимка. Повернуть точки на `frame.angle` вокруг `frame.center`; дальше:
  - `shoulders`: строки y от линии плеч до `+0.30·torso` вниз, шаг 1 px; ширина строки = (самое правое − самое левое пересечение контура); `v` = среднее 5 наибольших строк.
  - `arm_*`: сечения поперёк оси «плечо–локоть» на t ∈ [0.25, 0.75] (шаг 1 px вдоль оси); ширина = отрезок пересечения, содержащий точку оси; `v` = среднее 5 наибольших.
  - `belly`: строки y ∈ [neck + 0.40·L, neck + 0.95·L], L = root − neck (по оси); ширина = отрезок пересечения, содержащий точку оси; строки в пределах ±0.06·L от `wl`/`wr` (запястья) — не в счёт; `v` = среднее 5 наибольших.
  - Концы выбранных отрезков лежат на рёбрах с `ok === false` → `{v: null, why: "край"}`; полоса меряния выходит за `roi` или за кадр, или контур касается края кадра в полосе → `{v: null, why: "обрезано"}`.
- Produces: `cropMatrix(id, kp, s) → [a, b, c, d, e, f]` (снимок → вырезка, canvas `setTransform`): поворот на `frame.angle` вокруг `frame.center`, масштаб `s`, `frame.center` → `ZONES[kind].at`.
- Produces: `simplify(pts, tol) → pts` — Дуглас–Пекер для замкнутого контура; `contourInCrop(pts, m, w, h) → number[]` — точки в координатах вырезки, только внутри неё (+20 px), целые, плоский массив `[x0, y0, x1, y1, …]`, разрыв (выход за вырезку) — `-1, -1`; не больше 400 точек (после `simplify` с `tol = 1.5`).

- [ ] **Step 1: Тесты** (синтетические контуры с известными размерами):
  - `measure shoulders: torso 400 px wide with arms → widest band row = 520 px` (точный прямоугольник: `v === 520 ± 0.5`).
  - `measure shoulders: same figure tilted 3° → same width ± 1 px` (поворот снят `frame`).
  - `measure arm: humerus at 20°, arm 110 px thick → 110 ± 1`.
  - `measure belly: torso depth 300 px; wrist in front at belly level → those rows skipped, still 300 ± 1`.
  - `measure: extreme point on ok:false edge → v null, why "край"`.
  - `measure: band leaves the photo (elbow at the bottom edge) → v null, why "обрезано"`.
  - `cropMatrix: shoulder centre lands at ZONES.shoulders.at, shoulder line horizontal, scale s`.
  - `contourInCrop: ≤ 400 points, gaps marked -1, -1`.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Реализовать.
- [ ] **Step 4:** → PASS; `npm test` → PASS.
- [ ] **Step 5:** Коммит «Фото, зоны: замеры, матрица вырезки».

### Task 4: Ряды замеров, шум, мм, график

**Files:**
- Modify: `portal/photos_zones.js`
- Test: `desktop/test/portal_photos_zones.test.js`

**Interfaces:**
- Produces: `NOISE_FLOOR = {shoulders: 7, arm: 5, belly: 7}` — px шаблона (≈ 3 / 2 / 3 мм), уточняется в задаче 8.
- Produces: `LINES = [{id: "shoulders_front", zone: "shoulders", poses: ["front"], name: "Ширина по дельтам, спереди"}, {id: "shoulders_back", zone: "shoulders", poses: ["back"], name: "Ширина по дельтам, сзади"}, {id: "arm_front", zone: "arm", poses: ["front_flex"], name: "Ширина руки, бицепс спереди"}, {id: "arm_back", zone: "arm", poses: ["back_flex"], name: "Ширина руки, бицепс сзади"}, {id: "belly", zone: "belly", poses: ["side", "side_left"], name: "Толщина живота сбоку"}]` (`belly`: `side`, нет — `side_left`).
- Produces: `series(index, lineId) → [{date, v}]` — `v` в px шаблона = `meas.v × (p.sfit ?? p.s)`; рука — среднее `arm_r`, `arm_l` (одна есть — она), плюс `{r, l}` для подсказки; без замера — дата пропускается; по дате.
- Produces: `noise(values: number[], floor) → {trend: number[], sigma, rough}` — тренд: скользящая медиана окна 3 (края — окно 2); `sigma = max(1.4826 · median|v − trend|, floor)`; `rough = values.length < 5` (тогда `sigma = floor`).
- Produces: `parseHeight(v) → number` — «175», «175,5» → см; вне 100–250 или не число → ошибка «Рост: число от 100 до 250 см».
- Produces: `fmtChange(a, b, sigma, heightCm) → {text, within}` — с ростом: `"47,1 → 47,6 см (+5 мм) · шум ±3 мм"`; без роста: `"+1,1 % к A · шум ±0,6 %"`; `within = |b − a| < 2·sigma` → в тексте «в пределах погрешности»; `a` или `b` null → `{text: "нет замера", within: null}`.
- Produces: `chartSvg(points: [{date, v}], {sigma, trend, rough, a, b, width, height, fmt}) → string` — SVG: точки, линия тренда, полоса ±2σ вокруг тренда, отметки A и B (`var(--a)`, `var(--b)` — цвета точек A/B страницы); подпись «оценка грубая» при `rough`. Значения — числа, текста из данных нет.

- [ ] **Step 1: Тесты**: `series: v in template px via sfit, falls back to s, arm = mean of both`; `series: photos without zones skipped`; `noise: known jitter around a line → sigma ≈ its MAD`; `noise: < 5 values → rough, sigma = floor`; `parseHeight: "175,5" → 175.5; "1750", "17,5", "" → error`; `fmtChange: mm with height, % without, within noise → «в пределах погрешности», null → «нет замера»`; `chartSvg: band, trend, A and B marks, no NaN in the markup`.
- [ ] **Step 2:** → FAIL. **Step 3:** Реализовать. **Step 4:** → PASS; `npm test`.
- [ ] **Step 5:** Коммит «Фото, зоны: ряды замеров, шум, график».

### Task 5: Приложение — зоны при загрузке и пересборке

**Files:**
- Modify: `portal/photos_app.js`
- Test: `desktop/test/photos_replace.test.js` (или новый `desktop/test/photos_zones_app.test.js` по тому же каркасу `vm` + `photosfs`)

**Interfaces:**
- Consumes: всё из задач 1–3.
- Produces: `detectFull(img) → {kp, mask} | {kp: null}` — как `detect`, но и маска (в сетке всего снимка, после `unpadDetection`); `detect(img)` = `(await detectFull(img)).kp`.
- Produces: `zoneContours(img, kp, mask, pose) → {[id]: {pts, roi, meas}}` — на каждую зону позы: `roi` → `getImageData` только этого прямоугольника (не весь снимок) → `refineContour` по `maskContour(mask, img.width, img.height, stepOf(kp))` → `measure`. Также `measMask` — тот же `measure` по неуточнённому контуру (для набора).
- Produces: `renderZone(img, m, w, h, quality = 0.9) → Blob` (JPEG, фон `FRAME.BG`).
- Produces: `setHeight(dir, cm) → index` — `parseHeight`, пишет `index.height_cm`.
- Index: у снимка `zones = {v: ZONES_VERSION, s, [id]: {w, h, m, contour, meas: {v, why}}}`, `sfit` (у всех снимков с `kp` — текущий `alignAll`), `index.height_cm` (не трогается пересборкой).
- `processBatch`: шаг 1 — `detectFull`, `e.zc = zoneContours(...)` (в памяти); шаг 2 — для каждой зоны `cropMatrix(id, kp, tf.s)`, `renderZone` → `zones/<name>_<id>.jpg` (только если `meas.why !== "обрезано"`), `contourInCrop`; потом `sfit` всем снимкам из `tfs`. `removePhoto` — удалить и `zones/<name>_*.jpg` (по списку `zonesFor(pose)`). `rebuildAll` — переносит `height_cm`.

- [ ] **Step 1: Тесты** (каркас `photos_replace.test.js`, библиотеки не грузятся): `rebuildAll keeps height_cm`; `removePhoto removes zone crops too`; `setHeight: writes height_cm, bad value → error, index unchanged`.
- [ ] **Step 2:** → FAIL. **Step 3:** Реализовать. **Step 4:** → PASS; `npm test`.
- [ ] **Step 5:** Проверка без клика: `cd desktop && HEALTH_DOCUMENTS=<копия папки данных во временной папке> HEALTH_SMOKE=1 HEALTH_PAGE=photos.html HEALTH_SMOKE_JS='<запуск PhotosApp.rebuildAll и вывод числа zones/*.jpg и времени>' npx electron .` — в копии появились `zones/*.jpg`, у снимков `zones.v === 1`, время на снимок записать. Копия — в scratchpad, не в проекте; после — удалить.
- [ ] **Step 6:** Коммит «Фото, зоны: вырезки и замеры при загрузке и пересборке».

### Task 6: Страница «Фото» — зоны, контур, замеры, рост

**Files:**
- Modify: `portal/photos.html`, `portal/photos_core.js` (`buildView`)
- Test: `desktop/test/portal_photos.test.js` (`buildView`), `desktop/test/portal_pages.test.js` (порядок скриптов), `desktop/test/portal_render.test.js` (RENDER)

**Interfaces:**
- Consumes: `PhotosZones.*` (задачи 1, 4), `PhotosApp.setHeight` (задача 5).
- Produces: `buildView(...)` дополнительно: `zone: {"<name>_<id>": url}` (`zones/<name>_<id>.jpg?v=`), `zoneInfo: {"<name>_<id>": {w, h, contour, meas}}`, `needRebuild: boolean` (есть снимок поз зон с `kp`, но без `zones` или `zones.v !== ZONES_VERSION`), `height_cm`.
- Разметка: `<script src="photos_zones.js"></script>` — после `photos_core.js`, до `photos_app.js`.
- Карточка сравнения: переключатель `#zone` — «Фигура | Плечи | Руки | Живот сбоку» (как `.seg`); в зоне — только её позы; «Руки» — две пары (правая, левая), подписи по человеку; галочка «Контур» — контур A (цвет точки A) поверх B в «Рядом» и «Ползунок» (SVG поверх картинки по `contour`, разрывы `-1,-1`); строка замера под сравнением — `fmtChange`. «Фигура» — всё как сейчас.
- Карточка «Замеры» (под сравнением, если есть хоть один замер): графики `chartSvg` по `LINES` (только с данными), поле «Рост, см» (`inApp` или есть папка; ошибка — под полем), без роста — подсказка «укажите рост, чтобы видеть мм».
- Плашка при `needRebuild`: «Для сравнения по зонам пересоберите фото (≈ 1–2 мин)» + кнопка — тот же обработчик, что «Пересобрать всё».

- [ ] **Step 1: Тесты**: `buildView: zone urls and info from index; old index (no zones, no j) → empty maps, needRebuild true`; `buildView: zones of the current version → needRebuild false`; `portal_pages`: порядок скриптов `photos_core.js` → `photos_zones.js` → `photos_app.js`; `portal_render` (RENDER=1): страница на тестовом индексе с зонами — переключатель зон, карточка «Замеры» с SVG, без ошибок в консоли; на индексе без зон — плашка.
- [ ] **Step 2:** → FAIL. **Step 3:** Реализовать. **Step 4:** `npm test` и `RENDER=1 npm test` → PASS.
- [ ] **Step 5:** Коммит «Фото: сравнение по зонам, контур, замеры» + пункт в «Не выпущено» → «Новое»: сравнение плеч, рук и живота сбоку отдельно, точно совмещённое по каждой зоне; контур прошлой серии; замеры в мм с погрешностью (рост — на странице «Фото»); после обновления — один раз «Пересобрать всё».

### Task 7: Проверочный набор — повторяемость и шум замеров

**Files:**
- Modify: `desktop/bench/detect_page.js` (`Bench.zones`, `Bench.sheet`), `desktop/bench/photos_detect.js` (режим задания `zones`/`sheet`), `desktop/bench/detect.html` (подключить `photos_zones.js`), `scripts/photos_bench.js` (команда `zones`), `scripts/photos_bench_lib.js` (оценка зон, отчёт)
- Test: `desktop/test/photos_bench.test.js`

**Interfaces:**
- Consumes: `PhotosApp.detectFull`, `PhotosApp.zoneContours` (задача 5).
- Produces: `node scripts/photos_bench.js zones [--profile <id>] [--sheet]` — только свои снимки, позы зон. На снимок — варианты дрожания: `full`; срез со сдвигом границ ±3 % (`cropBox('full', …, amp 0.03)`, 2 зерна); копия для поиска `side` 920 и 1126; `full_mirror`. Результат на вариант и зону: `{v, why, vMask}` (px снимка). Кэш — `PHOTO_BENCH_OWN/zones/<sha>.json`, ключ — sha снимка + `ZONES_VERSION` + sha256 текста `photos_zones.js` + параметры поиска (поменялся код зон — пересчёт сам). `--sheet` — листы `PHOTO_BENCH_OWN/sheets/<line>.jpg`: вырезки всех серий линии с уточнённым контуром (зелёный — `ok`, красный — неуверенный).
- Produces: `B.evaluateZones(records, {index, heightCm}) → stats`, `B.reportZones(stats) → markdown` — разделы в `report.md`:
  1. **Повторяемость**: по линии — медиана и p90 |v_вариант − v_full| (мм при известном росте — из `index.height_cm` или `--height-cm`, иначе % от v), и доля вариантов без замера.
  2. **Шум по сериям**: `noise()` по `full` в px шаблона и мм (σ, rough).
  3. **До/после уточнения**: σ по сериям для `v` против `vMask`.
  4. Планка «А готово»: p90 повторяемости ≤ 2 мм у рук, ≤ 3 мм у плеч и живота; σ(уточнено) < σ(маска) по каждой линии; ✅/❌ по пунктам.
- В отчёт — только сводные цифры (без координат и значений по снимкам).

- [ ] **Step 1: Тесты** на фикстуре записей (без фото): `evaluateZones: repeatability median/p90 per line in mm with height, % without`; `evaluateZones: series noise and refined-vs-mask`; `reportZones: no per-photo values, bar lines with ✅/❌`; `zones cache key changes with photos_zones.js text`.
- [ ] **Step 2:** → FAIL. **Step 3:** Реализовать. **Step 4:** → PASS; `npm test`.
- [ ] **Step 5:** Коммит «Проверочный набор: повторяемость и шум замеров по зонам».

### Task 8: Прогон на своих снимках, подбор констант, проверка глазами

**Files:**
- Modify (по результатам): `portal/photos_zones.js` (`CONTRAST_MIN`, `SEARCH`, `STEP`, полосы замеров, `NOISE_FLOOR`)

- [ ] **Step 1:** `PHOTO_BENCH_OWN/baseline.json` есть (задача 1, шаг 0).
- [ ] **Step 2:** `node scripts/photos_bench.js zones --sheet` (в фоне, Electron) → `node scripts/photos_bench.js eval` → `report.md`.
- [ ] **Step 3:** Посмотреть листы (`sips -Z 1600` в scratchpad → Read): контур лежит по краю тела на всех вырезках; где нет — причина (свет, фон, одежда) → правка констант/полос → повтор шагов 2–3. Каждую правку — с цифрами «до/после» в сообщении коммита.
- [ ] **Step 4:** Планка из отчёта: всё ✅ — дальше; что-то ❌ — остановиться и показать пользователю цифры (решаем вместе, дизайн это требует).
- [ ] **Step 5:** `NOISE_FLOOR` = p90 повторяемости по зоне (в px шаблона), если он больше нынешнего. Прежние разделы отчёта (позы, выравнивание 65 снимков против `baseline.json`) — без ухудшений. Время зон на снимок (из кэша) — ≤ 1 с.
- [ ] **Step 6:** `npm test`, `public_check`, коммит «Фото, зоны: константы по проверочному набору (…цифры…)».

### Task 9: Уточнение макушки и подошв для общего масштаба (по цифрам)

Из дизайна (этап А, п. 1): тем же поиском края уточнить `crown` и `sole` — это улучшает выравнивание всей фигуры.
Берётся, только если разброс точек подгонки по набору не вырос.

**Files:**
- Modify: `portal/photos_zones.js` (`refinePoint`), `portal/photos_app.js` (шаг 1 `processBatch`: уточнить `kp.crown`/`kp.sole` по пикселям), `desktop/bench/detect_page.js` + `scripts/photos_bench_lib.js` (в кэше зон — уточнённые `crown`/`sole`; `eval` подставляет их в `kp` перед `alignAll`)
- Test: `desktop/test/portal_photos_zones.test.js`, `desktop/test/photos_bench.test.js`

**Interfaces:**
- Produces: `refinePoint(pix, pt, dir: [0, -1] | [0, 1], kp) → {pt: [x, y], ok}` — поиск края вдоль вертикали от точки силуэта (тот же профиль и порог, что `refineContour`); `ok: false` → точка не меняется.

- [ ] **Step 1: Тесты**: `refinePoint: crown off by 10 px on a blurred head edge → within 0.5 px`; `refinePoint: no contrast → unchanged, ok false`; `eval uses refined crown/sole when present in the zones cache`.
- [ ] **Step 2:** → FAIL. **Step 3:** Реализовать. **Step 4:** → PASS; `npm test`.
- [ ] **Step 5:** `zones` + `eval`: разброс точек подгонки (раздел «согласованность целых») и сдвиг против `baseline.json`. Не хуже по всем позам — коммит «Фото: макушка и подошвы по краю снимка (…цифры…)» + пункт в «Не выпущено» → «Изменено»; хуже — откатить код задачи, записать цифры в итог этапа.

### Task 10: Документы, проверка, установка

**Files:**
- Modify: `docs/06_фото_инструкция.md`, `desktop/data_readme.md`, `desktop/CHANGELOG.md` (если не всё внесено), `CLAUDE.md` (строка про `photos_zones.js` в структуре)

- [ ] **Step 1:** `docs/06`: зоны и замеры (что меряется, где, полоса шума, рост), `zones/` и поле `zones` в таблице «Где лежат фото», разбор для Claude — смотреть вырезки зон и замеры, раздел набора — команда `zones`, планка, итог прогона (цифры из задачи 8). `data_readme.md`: `zones/`, `zones`, `sfit`, `height_cm`. `CLAUDE.md`: `photos_zones.js` в списке страницы «Фото».
- [ ] **Step 2:** `cd desktop && npm test && RENDER=1 npm test` → PASS; `node scripts/public_check.js` → «Чисто».
- [ ] **Step 3:** Коммит «Фото, зоны: документы».
- [ ] **Step 4:** `cd desktop && npm run app:mac` (правило проекта). Сказать пользователю, что проверить: «Фото» → «Пересобрать всё» → «Плечи», «Руки», «Живот сбоку», галочка «Контур», рост и карточка «Замеры».
- [ ] **Step 5:** Сообщить итог этапа А с цифрами отчёта и предложить решение по этапу Б (какие части по цифрам стоит брать).
