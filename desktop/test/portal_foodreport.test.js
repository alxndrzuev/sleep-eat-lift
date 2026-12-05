// «Питание» → «Поделиться»: HTML отчёта о неделе для PDF (portal/foodreport.js — без DOM).
const test = require('node:test');
const assert = require('node:assert');
const {load, J} = require('./_portal');

const js = load('foodweek.js', 'foodreport.js');
const T1 = {start: '2026-11-01', kcal: 2600, protein: 150, fat: 80, carbs: 300};
const T2 = {start: '2026-12-09', kcal: 2400, protein: 160, fat: 70, carbs: 250};
const dates = start => [0, 1, 2, 3, 4, 5, 6].map(i => new Date(Date.parse(start + 'T00:00:00Z') + i * 864e5).toISOString().slice(0, 10));
const empty = start => dates(start).map(date => ({date, status: 'empty'}));
const meals = [['breakfast', 'Завтрак', [{name: 'Овсянка', amount: '80 г'}, {name: 'Яйца', amount: ''}]], ['lunch', 'Обед', [{name: 'Курица', amount: '200 г'}]]];
const html = o => js(`FoodReport.html(${J(Object.assign({profile: 'Александр', start: '2026-12-07', today: '2026-12-20',
  created: '2026-12-05', days: empty(o.start || '2026-12-07'), targets: [T1]}, o))})`);
const text = h => h.replace(/<style[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('header: profile, week range in one month, across months and across years', () => {
  assert.match(text(html({})), /Питание · Александр · 7–13 декабря 2026/);
  assert.match(text(html({start: '2026-11-23'})), /23–29 ноября 2026/);
  assert.match(text(html({start: '2026-11-30'})), /30 ноября – 6 декабря 2026/);
  assert.match(text(html({start: '2026-12-28'})), /28 декабря 2026 – 3 января 2027/);
  assert.match(text(html({})), /SEL · сформировано 5 дек 2026/);
});

test('targets: one for the whole week, changed mid-week (both with dates), none', () => {
  assert.match(text(html({})), /Цель: 2600 ккал · Б 150 · Ж 80 · У 300/);
  const t = text(html({targets: [T1, T2]}));
  assert.match(t, /с 7 дек: 2600 ккал · Б 150 · Ж 80 · У 300/);
  assert.match(t, /с 9 дек: 2400 ккал · Б 160 · Ж 70 · У 250/);
  assert.match(text(html({targets: []})), /Цель не задана/);
  assert.match(text(html({targets: [Object.assign({}, T1, {start: '2027-01-01'})]})), /Цель не задана/);   // цель в будущем
});

test('days: logged day with totals and meals, empty past day, today empty, future days left out', () => {
  const days = empty('2026-12-07');
  days[0] = {date: '2026-12-07', status: 'hit', k: 2450.4, p: 145, f: 82, c: 280, meals};
  days[1] = {date: '2026-12-08', status: 'partial', k: 900, p: 50, f: 30, c: 90};
  const t = text(html({days, today: '2026-12-10'}));
  assert.match(t, /Пн 7 дек 2450 ккал · Б 145 Ж 82 У 280/);
  assert.match(t, /Завтрак Овсянка 80 г · Яйца Обед Курица 200 г/);
  assert.match(t, /Вт 8 дек 900 ккал · Б 50 Ж 30 У 90 продукты не загружены/);
  assert.match(t, /Ср 9 дек — не записывал/);
  assert.match(t, /Чт 10 дек — сегодня — пока пусто/);
  assert.doesNotMatch(t, /Пт 11 дек|Вс 13 дек/);
  assert.match(t, /выполнил/);                         // легенда — только статусы этой недели
  assert.doesNotMatch(t, /мимо цели/);
  // «записан» без сравнения: цели нет или у дня только калории — легенда не утверждает «цели нет»
  days[2] = {date: '2026-12-09', status: 'full', k: 2100};
  assert.match(text(html({days, today: '2026-12-10'})), /записан, без сравнения с целью/);
});

test('day with products but no total is shown with its products, not as «не записывал»', () => {
  const days = empty('2026-12-07');
  days[0] = {date: '2026-12-07', status: 'empty', meals};
  const t = text(html({days, today: '2026-12-08'}));
  assert.match(t, /Пн 7 дек — ккал · Б — Ж — У — Завтрак Овсянка/);
  assert.doesNotMatch(t, /Пн 7 дек — не записывал/);
});

test('text from CSV and profile name is escaped; document is static with a CSP', () => {
  const days = empty('2026-12-07');
  days[0] = {date: '2026-12-07', status: 'near', k: 2000, p: 1, f: 1, c: 1, meals: [['other', 'Перекус', [{name: '<b>&"x\'', amount: '<i>'}]]]};
  const h = html({days, profile: '<img src=x>'});
  assert.ok(h.includes('&lt;b&gt;&amp;&quot;x&#39;') && h.includes('&lt;i&gt;') && h.includes('&lt;img src=x&gt;'));
  assert.ok(!h.includes('<b>&') && !h.includes('<img'));
  assert.ok(h.startsWith('<!DOCTYPE html>'));
  assert.match(h, /http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  assert.ok(!/<script/i.test(h));
});

test('fileName: profile, week dates, forbidden characters removed', () => {
  assert.strictEqual(js(`FoodReport.fileName('Александр', '2026-12-07')`), 'Питание Александр 07.12–13.12.pdf');
  assert.strictEqual(js(`FoodReport.fileName('Ал/екс:ей*?', '2026-12-28')`), 'Питание Алексей 28.12–03.01.pdf');
});
