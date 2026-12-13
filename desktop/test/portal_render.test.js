// Отрисовка страниц в headless Chrome (file://) — только при RENDER=1 и если есть Chrome:  RENDER=1 npm test
// Временная папка: portal → ссылка на настоящий portal/, data/data.js — собирает store.js из CSV временной папки данных.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {spawnSync} = require('node:child_process');
const store = require('../store');
const {profileDir} = require('../../scripts/csv');
const {PORTAL, source} = require('./_portal');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !(process.env.RENDER === '1' && fs.existsSync(CHROME)) && 'RENDER=1 и Chrome';

/** Страница из папки base → DOM после отрисовки, без <script> и <style> (только то, что видно). */
function render(base, page) {
  const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--virtual-time-budget=4000', '--dump-dom',
    pathToFileURL(path.join(base, 'portal', page)).href], {encoding: 'utf8', timeout: 60000});
  return r.stdout.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
}

function site(dataFolder, updated = '2026-11-21') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-render-'));
  fs.symlinkSync(PORTAL, path.join(base, 'portal'));
  fs.mkdirSync(path.join(base, 'data'));
  fs.writeFileSync(path.join(base, 'data', 'data.js'), 'const RAW = ' + JSON.stringify(store.raw(dataFolder, updated)) + ';\n');
  return base;
}

/** Временная папка данных с пустыми CSV → {put(имя, строки), page(страница)}. */
function data() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-render-data-'));
  store.init(dir);
  return {
    put: (name, rows) => store.write(dir, name, rows),
    page: (name, updated) => { const base = site(dir, updated); try { return render(base, name); } finally { fs.rmSync(base, {recursive: true, force: true}); } },
  };
}

const days = (n, row) => Array.from({length: n}, (_, i) => Object.assign({date: `2026-11-${String(i + 1).padStart(2, '0')}`}, row));

function fatsecret(d) {
  d.put('nutrition_daily.csv', days(20, {kcal: '2100', protein: '120', fat: '60', carbs: '250'}));
  d.put('body.csv', [{date: '2026-11-10', weight_kg: '75.5'}, {date: '2026-11-20', weight_kg: '75.8'}]);
  d.put('goal_weight.csv', [{date: '2026-11-01', goal_weight_kg: '80'}]);
  d.put('targets.csv', [{start: '2026-11-01', kcal: '2200', protein: '130', fat: '70', carbs: '260'}]);
  return d;
}
// текст из CSV и от сервисов (заметки, вид спорта) выводится как текст, а не как разметка
const TAG = '<img src="x" id="injected">';
const has = (dom, s) => assert.ok(dom.includes(s), s);
const hasNot = (dom, s) => assert.ok(!dom.includes(s), s);

test('FatSecret only: dashboard', {skip}, () => {
  const dom = fatsecret(data()).page('dashboard.html');
  has(dom, 'href="nutrition.html"');
  hasNot(dom, 'href="training.html"');
  hasNot(dom, 'Recovery');
  hasNot(dom, '/ 8');
  for (const card of ['supps', 'plan'])                              // пустые блоки скрыты
    assert.match(dom, new RegExp(`id="card-${card}"[^>]*hidden`), card);
  for (const gone of ['card-events', 'card-labs', 'card-good', 'id="prio"', 'Самочувствие', 'Талия'])   // убраны в 1.2
    hasNot(dom, gone);
  has(dom, 'цель 80');
  has(dom, 'цель 2');                                                // калории: «цель 2 200» из targets.csv
});

test('Whoop only: dashboard', {skip}, () => {
  const d = data();
  d.put('whoop_daily.csv', days(20, {recovery: '60', hrv: '70', rhr: '55', sleep_h: '7.5', steps: '8000'}));
  const dom = d.page('dashboard.html');
  has(dom, 'href="training.html"');
  hasNot(dom, 'href="nutrition.html"');
  hasNot(dom, 'Калории');
  hasNot(dom, 'Подключите');
});

function workouts(d) {
  d.put('whoop_daily.csv', days(20, {recovery: '60', hrv: '70', rhr: '55', sleep_h: '7'}));
  d.put('whoop_workouts.csv', [{id: '1', date: '2026-11-10', start: '2026-11-10 19:00', sport: 'squash', duration_min: '60'},
                               {id: '2', date: '2026-11-12', start: '2026-11-12 19:00', sport: 'weightlifting_msk', duration_min: '60'},
                               {id: '3', date: '2026-11-12', start: '2026-11-12 20:05', sport: 'cycling', duration_min: '15'}]);
  return d;
}

test('«Кардио» on «Тренировки» for everyone, no goals — no plan numbers', {skip}, () => {
  const dom = workouts(data()).page('training.html');
  has(dom, 'Кардио');
  hasNot(dom, 'Сквош');
  hasNot(dom, 'Другое');
  hasNot(dom, 'план 2');
  has(dom, 'Вид тренировки меняется в приложении, где она записана');           // меток в SEL нет
});

test('no goals: dashboard and «Восстановление» render', {skip}, () => {
  const d = workouts(data());
  const dom = d.page('dashboard.html');
  has(dom, 'Силовые, 4 нед');
  has(dom, 'Кардио, 4 нед');
  hasNot(dom, '<small> / ');
  hasNot(dom, 'NaN');
  const rec = d.page('recovery.html');
  hasNot(rec, 'NaN');
  has(rec, '7,5');                                                   // цель сна по умолчанию
});

test('workout and sleep goals from «Цели»', {skip}, () => {
  const d = workouts(data());
  d.put('targets.csv', [{start: '2026-11-01', sleep_h: '8', strength_wk: '2', cardio_wk: '3'}]);
  const dom = d.page('dashboard.html');
  has(dom, '/ 8</small>');                                           // силовые: 2 в неделю × 4
  has(dom, '/ 12</small>');                                          // кардио: 3 × 4
  has(dom, 'цель 8');
  has(d.page('training.html'), 'план 2 в неделю');
});

test('only one workout goal: the other shows no «/ 0»', {skip}, () => {
  const d = workouts(data());
  d.put('targets.csv', [{start: '2026-11-01', strength_wk: '2'}]);
  const dom = d.page('dashboard.html');
  has(dom, '/ 8</small>');
  hasNot(dom, '/ 0</small>');
  hasNot(d.page('training.html'), '+ 0 кардио');
});

test('plan text on the dashboard: escaped, line breaks kept', {skip}, () => {
  const d = data();
  d.put('body.csv', [{date: '2026-11-10', weight_kg: '75.5'}]);
  d.put('plans.csv', [{start: '2026-10-01', text: 'старый'}, {start: '2026-11-16', text: 'Сон 7,5+\n' + TAG}]);
  const dom = d.page('dashboard.html');
  hasNot(dom, TAG);
  has(dom, 'Сон 7,5+\n&lt;img');
  has(dom, 'с 16 нояб');
  hasNot(dom, 'старый');
});

test('empty dashboard', {skip}, () => {
  has(data().page('dashboard.html'), 'Подключите FatSecret или Whoop');
  has(source('common.css'), '[hidden]{display:none!important}');
});

test('nutrition without targets (new user) renders', {skip}, () => {
  const d = fatsecret(data());
  d.put('targets.csv', []);
  const dom = d.page('nutrition.html');
  assert.ok(dom.split('<svg').length - 1 >= 3);
  hasNot(dom, 'цель null');
  has(dom, 'ккал');
  for (const lab of ['Выполнил', 'Рядом с целью', 'Мимо цели', 'смена цели']) hasNot(dom, lab);   // без целей не с чем сравнивать
});

test('only sleep and workout goals: «Питание» has no nutrition goal', {skip}, () => {
  const d = fatsecret(data());
  d.put('targets.csv', [{start: '2026-11-01', sleep_h: '8', strength_wk: '2'}]);
  const dom = d.page('nutrition.html');
  hasNot(dom, 'null');
  for (const lab of ['Выполнил', 'Мимо цели', 'смена цели']) hasNot(dom, lab);
  has(dom, 'Не задана');
});

test('target set today, diary kept long ago — history not cut', {skip}, () => {
  const d = fatsecret(data());
  d.put('targets.csv', [{start: '2026-11-21', kcal: '2100', protein: '120', fat: '60', carbs: '270'}]);
  const dom = d.page('nutrition.html');
  hasNot(dom, '0 дней');
  hasNot(dom, 'NaN');
  has(dom, '14 дней с полными записями');                             // история не обрезана — все 14 дней периода
  assert.match(dom, /id="period"[^>]*>\d+ \S+ 20\d\d г\. — \d+ \S+ 20\d\d г\./);
});

test('targets of the last 2 weeks under the calendar', {skip}, () => {
  const d = fatsecret(data());
  const t = (start, kcal, protein) => ({start, kcal: String(kcal), protein: String(protein), fat: '60', carbs: '270'});
  d.put('targets.csv', [t('2026-10-01', 2100, 120), t('2026-11-18', 2300, 140)]);
  let dom = d.page('nutrition.html');
  has(dom, 'Цели за эти 2 недели');
  has(dom, '2&nbsp;300');
  hasNot(dom, 'История целей');
  d.put('targets.csv', [t('2026-10-01', 2100, 120), t('2026-11-18', 2100, 120)]);
  dom = d.page('nutrition.html');
  has(dom, 'Цель по питанию');
  has(dom, 'с 1 окт');
});

test('dashboard without targets', {skip}, () => {
  const d = fatsecret(data());
  d.put('targets.csv', []);
  assert.ok(d.page('dashboard.html').split('<svg').length - 1 >= 2);
});

test('nutrition calendar: Monday — the new week\'s column with today (day still going)', {skip}, () => {
  const d = fatsecret(data());
  d.put('nutrition_daily.csv', [...days(20, {kcal: '2100', protein: '120', fat: '60', carbs: '250'}),
                                {date: '2026-11-23', kcal: '1500', protein: '90', fat: '45', carbs: '190'}]);
  const dom = d.page('nutrition.html', '2026-11-23');                // понедельник
  assert.match(dom, /<rect class="c today" data-d="2026-11-23"/);
  has(dom, 'data-d="2026-11-22"');
});

test('Whoop calendars: Monday — today pale and outside the period (only complete days count)', {skip}, () => {
  const d = data();
  d.put('whoop_daily.csv', days(23, {recovery: '60', hrv: '70', rhr: '55', sleep_h: '7.5'}));
  d.put('whoop_workouts.csv', [{id: '1', date: '2026-11-23', start: '2026-11-23 08:00', sport: 'squash', duration_min: '60'}]);
  for (const page of ['training.html', 'recovery.html']) {
    const dom = d.page(page, '2026-11-23');                          // понедельник, данные Whoop за сегодня уже есть
    assert.match(dom, /<rect class="c today" data-d="2026-11-23"/, page);
    has(dom, '9 нояб. 2026 г. — 22 нояб. 2026 г.');                  // 2 недели — по вчера
    hasNot(dom, 'данные Whoop по');                                  // под заголовком — только «обновлено … · Обновить»
  }
  const fresh = data();                                              // новичок: данные Whoop только за сегодня
  fresh.put('whoop_daily.csv', [{date: '2026-11-23', recovery: '60', hrv: '70', rhr: '55', sleep_h: '7.5'}]);
  for (const page of ['training.html', 'recovery.html']) {
    const dom = fresh.page(page, '2026-11-23');
    assert.match(dom, /<rect class="c today" data-d="2026-11-23"/, page);
    hasNot(dom, 'NaN');
    assert.doesNotMatch(dom, /width="-/, page);                      // рамка пустого периода не выворачивается
  }
});

// окно недели с продуктами: обе недели рисуются в <dialog id="foodweek"> сразу (открывается кнопкой «Подробно»)
function foodweek() {
  const d = fatsecret(data());
  d.put('nutrition_daily.csv', Array.from({length: 27}, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
    .filter(ds => ds !== '2026-11-18').map(date => ({date, kcal: '2100', protein: '120', fat: '60', carbs: '250'})));
  const fe = (id, date, meal, name, amount) => ({id, date, meal, name, amount, kcal: '100'});
  d.put('food_entries.csv', [fe('1', '2026-11-24', 'dinner', 'Лосось', '130 г'), fe('2', '2026-11-24', 'breakfast', 'Каша овсяная', '50 г'),
                             fe('3', '2026-11-25', 'lunch', 'Сыр "Лёгкий", 20%', '20 г'), fe('4', '2026-11-26', 'lunch', TAG, '1 шт')]);
  const dom = d.page('nutrition.html', '2026-11-27');
  return {dom, fw: dom.slice(dom.indexOf('id="foodweek"'), dom.indexOf('</dialog>', dom.indexOf('id="foodweek"')))};
}

test('food week: both weeks in the dialog, meals in order, escaped', {skip}, () => {
  const {dom, fw} = foodweek();
  has(fw, 'эта неделя');
  has(fw, 'прошлая неделя');
  assert.ok(fw.indexOf('Каша овсяная') < fw.indexOf('Лосось'), 'завтрак раньше ужина');
  has(fw, 'Завтрак');
  has(fw, 'Сыр "Лёгкий", 20%');                               // в тексте Chrome пишет кавычки как есть
  has(fw, '20 г');
  hasNot(dom, TAG);
  has(fw, '&lt;img');
});

test('food week: day with total but no products, empty and future days', {skip}, () => {
  const {fw} = foodweek();
  assert.match(fw, /data-d="2026-11-17"[\s\S]*?продукты не загружены/);
  assert.match(fw, /data-d="2026-11-18"[^>]*>[\s\S]*?не записывал/);
  assert.match(fw, /class="fw-day future" data-d="2026-11-28"/);
});

test('food week: «Подробно» on the two-week block, day cards carry their date', {skip}, () => {
  const {dom} = foodweek();
  const l2 = dom.slice(dom.indexOf('id="last2"'));
  assert.match(l2, /<button[^>]*>Подробно<\/button>/);
  assert.match(l2, /class="d"[^>]*data-d="2026-11-24"/);
});

test('food week: «Поделиться» sits next to «Закрыть», hidden outside the app (no window.health)', {skip}, () => {
  const {fw} = foodweek();
  assert.match(fw, /<button[^>]*class="fw-share"[^>]*hidden[^>]*>Поделиться<\/button>/);
  assert.ok(fw.indexOf('fw-share') < fw.indexOf('fw-close'), 'кнопка — перед «Закрыть»');
});

test('empty nutrition', {skip}, () => {
  has(data().page('nutrition.html'), 'Подключите FatSecret или Whoop');
});

test('nutrition: only weight (scale, no diary) — invite, not a broken page; first entry today — no NaN', {skip}, () => {
  const d = data();
  d.put('body.csv', [{date: '2026-11-20', weight_kg: '75.8', note: 'Весы'}]);
  has(d.page('nutrition.html'), 'Подключите FatSecret или Whoop');
  d.put('nutrition_daily.csv', [{date: '2026-11-21', kcal: '2100', protein: '120', fat: '60', carbs: '250'}]);
  const dom = d.page('nutrition.html');
  hasNot(dom, 'NaN');
  hasNot(dom, 'Прошлый такой же период');
  has(dom, 'Нет дней в периоде');
});

test('nutrition without a target: no «к цели», «цель не задана»', {skip}, () => {
  const d = fatsecret(data());
  d.put('targets.csv', []);
  const dom = d.page('nutrition.html');
  hasNot(dom, 'к цели');
  has(dom, 'цель не задана');
});


test('dashboard: plan and supplements without any service — shown, not the «connect» page', {skip}, () => {
  const d = data();
  d.put('plans.csv', [{start: '2026-11-01', text: 'Ложиться до 23:30'}]);
  d.put('supplements.csv', [{name: 'Магний', start: '2026-11-01'}]);
  const dom = d.page('dashboard.html');
  hasNot(dom, 'Подключите FatSecret или Whoop');
  has(dom, 'Ложиться до 23:30');
  has(dom, 'Магний');
});

test('escaped: supplements on the dashboard', {skip}, () => {
  const d = data();
  d.put('supplements.csv', [{name: TAG, start: '2026-11-01'}]);
  d.put('body.csv', [{date: '2026-11-10', weight_kg: '75.5'}]);
  const dom = d.page('dashboard.html');
  hasNot(dom, TAG);
  has(dom, '&lt;img');
});

test('escaped: sport name on «Тренировки»', {skip}, () => {
  const d = data();
  d.put('whoop_daily.csv', days(20, {recovery: '60', hrv: '70', rhr: '55'}));
  d.put('whoop_workouts.csv', [{id: '1', date: '2026-11-18', start: '2026-11-18 19:00', sport: TAG, duration_min: '45'}]);
  const dom = d.page('training.html');
  hasNot(dom, TAG);
  has(dom, '&lt;img');
});

test('owner data folder: workout goal, plan, all menu items', {skip}, t => {
  const dir = profileDir();
  if (!dir || !fs.existsSync(path.join(dir, 'targets.csv'))) return t.skip('нет папки данных');
  const base = site(dir);                                            // настоящие данные — только читаем
  let dom;
  try { dom = render(base, 'dashboard.html'); }
  finally { fs.rmSync(base, {recursive: true, force: true}); }      // копия данных не остаётся, даже если отрисовка упала
  const now = store.read(dir, 'targets.csv').filter(r => r.start <= '2026-11-21').pop() || {};
  if (now.strength_wk) has(dom, `/ ${Number(now.strength_wk) * 4}`);
  if (store.read(dir, 'whoop_daily.csv').length) has(dom, 'href="training.html"');   // текущим может быть пустой профиль
  if (store.read(dir, 'plans.csv').length) has(dom, '<h2>План');
});

// Ошибки скриптов страницы — в атрибут <html>, видно в DOM.
const ERRS = `;(() => { const el = document.documentElement, put = m => el.setAttribute('data-errors', (el.getAttribute('data-errors') || '') + m + ' | ');
  window.addEventListener('error', e => put(e.message)); window.addEventListener('unhandledrejection', e => put(String(e.reason)));
  const ce = console.error; console.error = (...a) => { put(a.join(' ')); ce.apply(console, a); }; })();\n`;

test('«Восстановление»: комментарий без оценки, сохранение по Enter и черновик в другой строке', {skip}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-render-data-'));
  store.init(dir);
  store.write(dir, 'whoop_daily.csv', days(20, {recovery: '60', hrv: '70', rhr: '55'}));
  store.write(dir, 'events.csv', days(8).map(({date}, i) => ({start: date, end: date, type: 'алкоголь',
    level: 'мало', description: i === 7 ? 'Первая\nВторая' : i ? 'добавлено вручную' : 'Тест ">' + TAG})));
  const alcohol = require('../alcohol');
  alcohol.editEvening(dir, '2026-11-07', {note: 'подтверждено в приложении'});
  alcohol.add(dir, '2026-11-06', 'мало', 'добавлено вручную', '2026-11-21');
  alcohol.editEvening(dir, '2026-11-04', {note: '\\добавлено вручную'});
  store.write(dir, 'alcohol_check.csv', [{date: '2026-11-10', status: 'да'}]);
  const base = site(dir);
  try {
    fs.appendFileSync(path.join(base, 'data', 'data.js'), ERRS + `
      window.health = {status: async () => ({}), onStatus() {}, editAlcohol: async (day, changes) => {
        if (day === '2026-11-08') {
          if (changes.expected[0][0] !== 'Первая\\nВторая' || changes.expected[0][3] !== day || changes.expectedMorning !== null) throw Error('снимок');
          if (!$('.rrow .del').disabled) throw Error('удаление во время сохранения');
          if (changes.level === 'много' && !('note' in changes)) return {ok:true, expected:[['Первая\\nВторая','много',day,day]]};
          if (changes.note === 'Первая\\nНовая' && changes.expected[0][1] === 'много') return {ok:true, expected:[[changes.note,'много',day,day]]};
          throw Error('перенос строки');
        }
        if (day !== '2026-11-09' || changes.note !== 'Ужин' || 'level' in changes || changes.expectedMorning?.status !== 'да') throw Error('неверная запись');
        return {ok: true};
      }};
      window.alert = text => {throw Error(text)};
      window.addEventListener('load', async () => {
        const notes = [...document.querySelectorAll('.rrow textarea')].map(input => input.value);
        if (notes[2] !== 'подтверждено в приложении' || notes[3] !== 'добавлено вручную' || notes[4] !== '' || notes[5] !== '\\\\добавлено вручную')
          throw Error('служебная пометка и комментарий');
        const second = document.querySelectorAll('.rrow')[1], select = second.querySelector('select');
        select.value = 'много'; select.dispatchEvent(new Event('change'));
        await second.querySelector('.save').onclick();
        if (select.dataset.was !== 'много') throw Error('оценка многострочной записи');
        const multi = second.querySelector('textarea');
        multi.value = multi.value.replace('Вторая','Новая'); multi.dispatchEvent(new Event('input'));
        await second.querySelector('.save').onclick();
        if (!second.querySelector('.save').hidden) throw Error('многострочная правка');
        const draft = $('.recent details textarea'), input = $('.rrow textarea'), save = $('.rrow .save');
        if (!save.hidden || input.value || draft.value !== ${JSON.stringify('Тест ">' + TAG)}) throw Error('исходное состояние');
        draft.value = 'Черновик'; draft.dispatchEvent(new Event('input'));
        input.value = ' Ужин '; input.dispatchEvent(new Event('input'));
        $('#range button').click();
        if (save.hidden || !input.isConnected) throw Error('потеря ввода');
        input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
        await new Promise(resolve => setTimeout(resolve, 0));
        $('#alhm [data-d="2026-11-09"]').dispatchEvent(new MouseEvent('mouseenter'));
        if (save.hidden && input.value === 'Ужин' && draft.value === 'Черновик' && window.selEditing &&
            $('.alcal .tip').textContent.includes('Ужин'))
          document.documentElement.dataset.saved = 'yes';
      });`);
    const dom = render(base, 'recovery.html');
    hasNot(dom, 'data-errors');
    hasNot(dom, 'id="injected"');
    has(dom, 'data-saved="yes"');
  } finally { fs.rmSync(base, {recursive: true, force: true}); fs.rmSync(dir, {recursive: true, force: true}); }
});

test('«Восстановление»: смена дня, отмена действий при открытом черновике, отложенное обновление', {skip}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-render-data-'));
  store.init(dir);
  store.write(dir, 'whoop_daily.csv', days(20, {recovery: '60', hrv: '70', rhr: '55'}));
  store.write(dir, 'events.csv', [{start: '2026-11-09', type: 'алкоголь'}, {start: '2026-11-08', type: 'алкоголь'}]);
  store.write(dir, 'alcohol_check.csv', [{date: '2026-11-18', status: '?'}]);
  const base = site(dir);
  try {
    fs.appendFileSync(path.join(base, 'data', 'data.js'), ERRS + `
      window.health = {status: async () => ({}), onStatus() {}, editAlcohol: async () => ({ok:true})};
      window.addEventListener('load', async () => {
        const date = $('#aldate'), note = $('.rrow textarea');
        if (!sessionStorage.getItem('saved')) {
          note.value = 'Ужин'; note.dispatchEvent(new Event('input'));
          window.selReloadPending = true;
          sessionStorage.setItem('saved','1');
          await $('.rrow .save').onclick(); // после сохранения последней правки страница перечитает данные
          return;
        }
        date.max = '2020-01-02'; date.defaultValue = date.value = '2020-01-01';
        $('#alnote').dispatchEvent(new Event('beforeinput'));
        if (date.value !== iso(addD(new Date(), -1)) || date.max !== iso(new Date())) throw Error('вчера');
        $('.addrow .lv').click();
        date.value = date.defaultValue = '2020-01-01'; date.max = '2020-01-02';
        window.dispatchEvent(new Event('focus'));
        if (date.value !== '2020-01-01') throw Error('дата в начатой записи');
        $('.addrow .lv').click();
        if (window.selEditing || !$('#aladd').disabled || date.value !== iso(addD(new Date(), -1))) throw Error('отмена оценки');
        date.max = '2020-01-02'; date.value = '2020-01-01'; date.dispatchEvent(new Event('input'));
        date.defaultValue = date.value; // новая дата «вчера» совпала с явно выбранной
        window.dispatchEvent(new Event('focus'));
        if (date.value !== '2020-01-01' || date.max !== iso(new Date())) throw Error('выбор даты');
        note.value = 'Черновик'; note.dispatchEvent(new Event('input'));
        let warnings = 0;
        window.confirm = message => {if (message.includes('без сохранения')) { warnings++; return false; } return true;};
        $('.addrow .lv').click();
        $('#aladd').click(); $('.row .no').click(); document.querySelectorAll('.rrow .del')[1].click();
        if (warnings !== 3 || note.value !== 'Черновик') throw Error('черновик потерян');
        document.documentElement.dataset.refreshed = 'yes';
      });`);
    const dom = render(base, 'recovery.html');
    hasNot(dom, 'data-errors');
    has(dom, 'data-refreshed="yes"');
  } finally { fs.rmSync(base, {recursive: true, force: true}); fs.rmSync(dir, {recursive: true, force: true}); }
});

/** Страница «Фото» на индексе index; clicks — селекторы, по которым щёлкнуть после загрузки (по порядку). */
function photosPage(index, clicks = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-render-data-'));
  store.init(dir);
  const base = site(dir);
  try {
    fs.appendFileSync(path.join(base, 'data', 'data.js'), ERRS);   // ошибки скриптов страницы — в атрибут <html>, видно в DOM
    fs.mkdirSync(path.join(base, 'data', 'photos'));
    fs.writeFileSync(path.join(base, 'data', 'photos', 'photos.js'), `window.PHOTOS_INDEX = ${JSON.stringify(index)};
window.addEventListener('load', () => { for (const s of ${JSON.stringify(clicks)}) { const el = document.querySelector(s); if (el) el.click(); else console.error('нет ' + s); } });\n`);
    return render(base, 'photos.html');
  } finally { fs.rmSync(base, {recursive: true, force: true}); fs.rmSync(dir, {recursive: true, force: true}); }
}

const text = html => html.replace(/<[^>]+>/g, '');
const ZV = require('./_portal').load('photos_core.js', 'photos_zones.js')('PhotosZones.ZONES_VERSION');
const KP0 = {w: 3000, h: 4000, neck: [1500, 1000], root: [1500, 2200]};
const zrec = (w, h, v, contour) => ({w, h, m: [1, 0, 0, 1, 0, 0], contour, meas: {v, why: null}});
/** Две серии: спереди (плечи), бицепс (две руки), сбоку (живот); замеры B больше A. */
function zonesIndex(heightCm) {
  const photos = {};
  for (const [date, k] of [['2026-09-01', 0], ['2026-10-01', 1]]) {
    const ph = (pose, zones) => { photos[`${date}_${pose}`] = {date, pose, kp: KP0, v: 7, s: 1, sfit: 1, zones: Object.assign({v: ZV, s: 1}, zones)}; };
    ph('front', {shoulders: zrec(2000, 1300, 1100 + 12 * k, [450, 420, 1550, 420, 1600, 1250, 400, 1250])});
    ph('front_flex', {arm_r: zrec(1300, 900, 300 + 8 * k, [100, 300, 1200, 280, 1200, 620, 100, 600]),
                      arm_l: zrec(1300, 900, 296 + 9 * k, [100, 310, 1200, 290, -1, -1, 100, 590])});
    ph('side', {belly: zrec(1500, 1700, 700 + 3 * k, [500, 0, 1000, 0, 1050, 1700, 450, 1700])});
  }
  return heightCm ? {version: 1, height_cm: heightCm, photos} : {version: 1, photos};
}

test('«Фото»: zone switch, «Замеры» with a chart per line, mm with height, no errors', {skip}, () => {
  const dom = photosPage(zonesIndex(175));
  hasNot(dom, 'data-errors');
  for (const z of ['Фигура', 'Плечи', 'Руки', 'Живот сбоку']) assert.match(dom, new RegExp(`<div class="seg" id="zone">[\\s\\S]*?>${z}</button>`), z);
  assert.match(dom, /id="zrebuild"[^>]*hidden/);                   // зоны нынешней версии — пересобирать не надо
  const card = dom.slice(dom.indexOf('id="zcard"'), dom.indexOf('id="stripCard"'));
  assert.doesNotMatch(card, /^id="zcard"[^>]*hidden/);
  assert.strictEqual((card.match(/<svg/g) || []).length, 3);       // плечи спереди, рука спереди, живот; сзади снимков нет — графиков нет
  for (const n of ['Ширина по дельтам, спереди', 'Ширина руки, бицепс спереди', 'Толщина живота сбоку']) has(card, n);
  hasNot(card, 'сзади');
  hasNot(card, 'укажите рост');
  hasNot(dom, 'NaN');
  assert.match(dom, /id="zline"[^>]*hidden/);                      // «Фигура» — строки замера нет
});

test('«Фото»: «Плечи» — crops A and B, contour of A over B, measurement line', {skip}, () => {
  for (const m of ['pair', 'slider']) {
    const dom = photosPage(zonesIndex(175), ['#zone [data-z="shoulders"]', `#mode [data-m="${m}"]`, '#contour']);
    hasNot(dom, 'data-errors');
    has(dom, 'zones/2026-09-01_front_shoulders.jpg?v=7');
    has(dom, 'zones/2026-10-01_front_shoulders.jpg?v=7');
    assert.match(dom, /<svg class="zcontour"[^>]*viewBox="0 0 2000 1300"/, m);
    assert.match(dom, /vector-effect="non-scaling-stroke"/);
    has(dom, '450,420 1550,420 1600,1250 400,1250');                // контур A — из индекса, только числа
    const line = dom.slice(dom.indexOf('id="zline"'), dom.indexOf('</div>', dom.indexOf('id="zline"')));
    has(line, 'Ширина по дельтам, спереди');
    assert.match(text(line), /см \(\+\d+ мм\) · шум ±\d+ мм/);
    assert.match(dom, /id="src"[^>]*hidden/);                       // «Выровнено / Оригинал» — только для фигуры
    hasNot(dom, 'NaN');
  }
});

test('«Фото»: «Руки» — right and left arm pairs; without height — % and the hint', {skip}, () => {
  const dom = photosPage(zonesIndex(null), ['#zone [data-z="arm"]', '#contour']);
  hasNot(dom, 'data-errors');
  has(dom, 'Правая рука');
  has(dom, 'Левая рука');
  for (const n of ['2026-09-01_front_flex_arm_r', '2026-10-01_front_flex_arm_r', '2026-09-01_front_flex_arm_l', '2026-10-01_front_flex_arm_l'])
    has(dom, `zones/${n}.jpg`);
  assert.strictEqual((dom.match(/<svg class="zcontour"/g) || []).length, 2);   // по контуру на каждую руку B
  const line = dom.slice(dom.indexOf('id="zline"'), dom.indexOf('</div>', dom.indexOf('id="zline"')));
  has(line, 'Ширина руки, бицепс спереди');
  assert.match(text(line), /% к A · шум ±/);
  assert.match(line, /title="[^"]*правая[^"]*левая/);
  has(dom, 'укажите рост, чтобы видеть мм');
});

test('«Фото»: index without zones (before the update) — rebuild banner, no «Замеры»', {skip}, () => {
  const idx = zonesIndex(null);
  for (const p of Object.values(idx.photos)) delete p.zones;
  const dom = photosPage(idx);
  hasNot(dom, 'data-errors');
  const i = dom.indexOf('id="zrebuild"');
  assert.ok(i >= 0);
  assert.doesNotMatch(dom.slice(i, dom.indexOf('>', i)), /hidden/);
  has(dom, 'Для сравнения по зонам пересоберите фото (несколько минут)');
  assert.match(dom, /id="zcard"[^>]*hidden/);
  assert.match(dom, /id="zone"[^>]*hidden/);                       // зон нет — и переключателя нет
});

test('«Фото»: one arm not measured → «нет замера» naming that arm; «Сбоку слева» — its own number; axis dates in Russian', {skip}, () => {
  const idx = zonesIndex(null);
  idx.photos['2026-10-01_front_flex'].zones.arm_l.meas = {v: null, why: 'край'};
  for (const [date, v] of [['2026-09-01', 880], ['2026-10-01', 900]])
    idx.photos[`${date}_side_left`] = {date, pose: 'side_left', kp: KP0, v: 7, s: 1, sfit: 1,
      zones: {v: ZV, s: 1, belly: zrec(1500, 1700, v, [500, 0, 1000, 0, 1050, 1700, 450, 1700])}};
  const lineOf = dom => text(dom.slice(dom.indexOf('id="zline"'), dom.indexOf('</div>', dom.indexOf('id="zline"'))));
  const arms = photosPage(idx, ['#zone [data-z="arm"]']);
  hasNot(arms, 'data-errors');
  assert.match(lineOf(arms), /нет замера — 1 окт\. 2026 г\.: левая рука — край тела не найден уверенно/);
  const left = photosPage(idx, ['#zone [data-z="belly"]', '#poses [data-p="side_left"]']);
  hasNot(left, 'data-errors');
  assert.match(lineOf(left), /\+2,3 % к A/);                        // 880 → 900 со своего снимка, не 700 → 703 со «Сбоку справа»
  has(left, '>1 сент. 2026</text>');                                // подписи оси графиков — по-русски
  hasNot(left, '>2026-09-01</text>');
});

test('welcome.html: draws without errors; outside the app — step 1 and a message, steps 2–3 hidden', {skip}, () => {
  const dom = data().page('welcome.html');
  has(dom, 'Добро пожаловать в SEL');
  has(dom, 'Знакомство есть только в приложении SEL');                // без window.health
  has(dom, 'class="sellogo"');                                       // логотип нарисован — скрипт страницы дошёл до конца
  assert.match(dom, /id="step2"[^>]*hidden/);
  assert.match(dom, /id="step3"[^>]*hidden/);
});
