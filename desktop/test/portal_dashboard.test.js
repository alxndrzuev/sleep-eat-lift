// Сводка (dashboard.html): расчёты из встроенного скрипта страницы — выполняются в Node с помощниками дат из common.js.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const {source} = require('./_portal');

/** Функции страницы по именам + P, iso, addD, mean из common.js → контекст vm (часовой пояс — TZ процесса). */
function page(today) {
  const common = source('common.js'), html = source('dashboard.html');
  const pick = (src, re) => { const m = src.match(re); assert.ok(m, String(re)); return m[0]; };
  const code = [
    ...['DAY', 'P', 'iso', 'addD', 'mean'].map(n => pick(common, new RegExp(`^const ${n} = .*$`, 'm'))),
    pick(html, /^function rolling\(arr, n\)\{[\s\S]*?\n\}/m),
    pick(html, /^function weekStart\(d\).*$/m),
    `const today = P('${today}'); const weekly = {};`,
    pick(html, /^function weeksBetween\(days\).*$/m),
  ].join('\n');
  const ctx = vm.createContext({});
  vm.runInContext(code, ctx);
  return ctx;
}

test('rolling: mean of the last n calendar days, one pass; gaps and unsorted input', () => {
  const {rolling} = page('2026-01-10');
  const r = rolling([['2026-01-03', 6], ['2026-01-01', 2], ['2026-01-02', 4], ['2026-01-09', 10]], 3);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), [['2026-01-01', 2], ['2026-01-02', 3], ['2026-01-03', 4], ['2026-01-09', 10]]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(rolling([], 7))), []);
  // дату в CSV поправили руками неверно — страница не падает, остальные дни считаются
  const bad = rolling([['2026-01-01', 2], ['2026-13-01', 8], ['2026-01-02', 4]], 3);
  assert.strictEqual(bad.length, 3);
  assert.ok(bad.every(([, v]) => Number.isFinite(v)));
});

test('weeksBetween: Mondays across the daylight-saving change', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';                    // 29.03.2026 — переход на летнее время
  try {
    const keys = JSON.parse(JSON.stringify(page('2026-04-08').weeksBetween(21).map(([k]) => k)));
    assert.deepStrictEqual(keys, ['2026-03-16', '2026-03-23', '2026-03-30', '2026-04-06']);
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test('weight and fat axes follow the profile, not fixed numbers', () => {
  const html = source('dashboard.html');
  assert.ok(!/Math\.min\(\.\.\.wv,\s*\d/.test(html) && !/Math\.min\(\.\.\.fv,\s*\d/.test(html), 'без чужих «зашитых» границ шкалы');
  const around = vm.runInNewContext(`(${html.match(/const around = (\([\s\S]*?\};)/)[1].replace(/;$/, '')})`);
  assert.deepStrictEqual([...around([100.2, 101], 4)], [98, 103]);
  assert.deepStrictEqual([...around([60, 70], 4)], [59, 71]);
});
