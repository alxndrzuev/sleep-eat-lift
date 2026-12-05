// Протокол app://h/ — белый список: страницы приложения и фото; data.js — не файл (собирается из CSV); остальное — null (404).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const {resolve, isDataJs, isPhotosIndex} = require('../protocol');

const PORTAL = '/app/portal', DATA = '/Users/u/Documents тест/SEL/data';

test('allowed', () => {
  assert.strictEqual(resolve('app://h/portal/dashboard.html', PORTAL, DATA), path.join(PORTAL, 'dashboard.html'));
  assert.strictEqual(resolve('app://h/portal/vendor/libheif.js', PORTAL, DATA), path.join(PORTAL, 'vendor/libheif.js'));
  assert.strictEqual(resolve('app://h/data/photos/aligned/a%20b.jpg', PORTAL, DATA), path.join(DATA, 'photos/aligned/a b.jpg'));
});

test('denied', () => {
  for (const u of ['app://h/data/body.csv', 'app://h/data/meta.json', 'app://h/data/secrets/fatsecret.json',
                   'app://h/data/../data/secrets/x', 'app://h/data/photos/../secrets/x', 'app://h/data/photos/%2e%2e/secrets/x',
                   'app://h/portal/../../etc/passwd', 'app://h/portal/%2e%2e/%2e%2e/etc/passwd', 'app://other/portal/dashboard.html',
                   'app://h/', 'app://h/data/photos', 'app://h/data/data.js'])
    assert.strictEqual(resolve(u, PORTAL, DATA), null, u);
});

test('data.js is built from CSV, not a file from the data folder', () => {
  for (const u of ['app://h/data/data.js', 'app://h/data/data.js?v=2']) assert.ok(isDataJs(u), u);
  for (const u of ['app://h/portal/data.js', 'app://h/data/photos/data.js', 'app://other/data/data.js', 'file:///data/data.js', 'nonsense'])
    assert.ok(!isDataJs(u), u);
});

test('CSP: nothing from outside, no plugins, wasm allowed for photos', () => {
  const {CSP} = require('../protocol');
  const dir = Object.fromEntries(CSP.split('; ').map(x => { const [k, ...v] = x.split(' '); return [k, v]; }));
  assert.deepStrictEqual(dir['default-src'], ["'self'"]);
  assert.deepStrictEqual(dir['object-src'], ["'none'"]);
  for (const k of ['script-src', 'connect-src', 'img-src', 'style-src', 'worker-src', 'font-src'])
    for (const v of dir[k]) assert.ok(!/^(https?:|\*|ws)/.test(v), `${k}: ${v}`);
  assert.ok(dir['script-src'].includes("'wasm-unsafe-eval'"));
  assert.ok(!dir['script-src'].includes("'unsafe-eval'"));
});

test('photo index is rebuilt from data, never served as a script file from the data folder', () => {
  for (const u of ['app://h/data/photos/photos.js', 'app://h/data/photos/photos.js?t=5']) {
    assert.ok(isPhotosIndex(u), u);
    assert.strictEqual(resolve(u, PORTAL, DATA), null, u);
  }
  for (const u of ['app://h/data/photos/view/photos.js', 'app://h/portal/photos.js', 'app://other/data/photos/photos.js']) assert.ok(!isPhotosIndex(u), u);
});

test('from the photo folder — only pictures: a page or script put into the data is not served', () => {
  for (const u of ['app://h/data/photos/x.html', 'app://h/data/photos/view/x.js', 'app://h/data/photos/x.svg', 'app://h/data/photos/originals/x'])
    assert.strictEqual(resolve(u, PORTAL, DATA), null, u);
  for (const u of ['app://h/data/photos/originals/IMG_1.HEIC', 'app://h/data/photos/thumbs/a.jpg', 'app://h/data/photos/zones/a.png'])
    assert.ok(resolve(u, PORTAL, DATA), u);
});
