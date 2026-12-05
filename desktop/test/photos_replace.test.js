// «Фото»: замена снимка, который уже есть, — если новый не удалось разобрать (HEIC, библиотеки, поиск фигуры, нет места),
// прежний оригинал и запись в индексе остаются. Страница (photos_app.js) — в Node поверх настоящего photosfs.js;
// библиотеки не загружаются (как при сбое), поэтому разбор нового снимка падает.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const pfs = require('../photosfs');
const {source} = require('./_portal');

function page(seen = []) {                       // seen — журнал: чтения оригиналов и разбор снимков, по порядку
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'health-photo-')), 'photos');
  fs.mkdirSync(root);
  const call = f => async (...a) => { try { return f(root, ...a); } catch (e) { throw Object.assign(new Error(e.message), {code: e.code}); } };
  const read = call(pfs.read);
  const health = {photos: {list: call(pfs.list), read: async (rel, ...a) => { if (/^originals\//.test(rel)) seen.push('read'); return read(rel, ...a); }, write: call(pfs.write), mkdir: call(pfs.mkdir),
                           remove: call(pfs.remove), exists: call(pfs.exists)}};
  const document = {currentScript: null, createElement: () => ({}), head: {appendChild: s => setTimeout(() => s.onerror())}};
  const ctx = vm.createContext({health, document, File, Blob, TextEncoder, Uint8Array, ArrayBuffer, DOMException, crypto, console, setTimeout,
                                createImageBitmap: async () => { seen.push('decode'); throw new Error('не удалось разобрать снимок'); }});
  ctx.window = ctx;
  for (const f of ['photos_core.js', 'photos_fs.js', 'photos_app.js']) vm.runInContext(source(f), ctx, {filename: f});
  return {root, dir: ctx.PhotosFs.root(), app: ctx.PhotosApp};
}

const OLD = {date: '2026-11-01', pose: 'front', original: 'originals/2026-11-01_front.jpg', kp: null, by: null, feet_cut: false, v: 1, sha: 'x', shot: null};

for (const [what, name, type] of [['другой формат (HEIC вместо JPG)', 'IMG_1.heic', 'image/heic'], ['тот же формат', 'IMG_1.jpg', 'image/jpeg']])
  test(`замена не удалась — прежний оригинал и индекс на месте: ${what}`, async () => {
    const {root, dir, app} = page();
    fs.mkdirSync(path.join(root, 'originals'));
    fs.writeFileSync(path.join(root, 'originals', '2026-11-01_front.jpg'), 'OLD');
    await app.writeIndex(dir, {version: 1, photos: {'2026-11-01_front': OLD}});
    const res = await app.saveSeries(dir, [{file: new File(['NEW'], name, {type}), date: '2026-11-01', pose: 'front'}]);
    assert.strictEqual(res.saved, 0);
    assert.strictEqual(res.failed.length, 1);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, 'originals')), ['2026-11-01_front.jpg']);
    assert.strictEqual(fs.readFileSync(path.join(root, 'originals', '2026-11-01_front.jpg'), 'utf8'), 'OLD');
    assert.deepStrictEqual(JSON.parse(JSON.stringify((await app.readIndex(dir)).photos['2026-11-01_front'])), OLD);
  });

test('broken photo index is an error, not an empty index (writing over it would drop every series); missing — empty', async () => {
  const {root, dir, app} = page();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(await app.readIndex(dir))), {version: 1, photos: {}});
  fs.writeFileSync(path.join(root, 'photos.js'), 'window.PHOTOS_INDEX = {"version": 1, "photos": {"2026-11-01_fr');
  await assert.rejects(app.readIndex(dir), /не читается/);
  await assert.rejects(app.setHeight(dir, '180'));
  assert.ok(fs.readFileSync(path.join(root, 'photos.js'), 'utf8').endsWith('"2026-11-01_fr'));
});

test('rebuild: a photo that fails to process keeps its old entry; a broken index is rebuilt from originals', async () => {
  const {root, dir, app} = page();
  fs.mkdirSync(path.join(root, 'originals'));
  fs.writeFileSync(path.join(root, 'originals', '2026-11-01_front.jpg'), 'OLD');
  await app.writeIndex(dir, {version: 1, photos: {'2026-11-01_front': OLD}});
  const res = await app.rebuildAll(dir);
  assert.strictEqual(res.failed.length, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify((await app.readIndex(dir)).photos['2026-11-01_front'])), OLD);
  fs.writeFileSync(path.join(root, 'photos.js'), 'испорчен');
  await app.rebuildAll(dir);
  assert.deepStrictEqual(Object.keys((await app.readIndex(dir)).photos), []);
});

test('remove: a file that cannot be deleted is an error, the entry stays', async () => {
  const {root, dir, app} = page();
  fs.mkdirSync(path.join(root, 'originals'));
  fs.writeFileSync(path.join(root, 'originals', '2026-11-01_front.jpg'), 'OLD');
  await app.writeIndex(dir, {version: 1, photos: {'2026-11-01_front': Object.assign({}, OLD, {original: 'originals'})}});   // испорчена
  await assert.rejects(app.removePhoto(dir, '2026-11-01_front'));
  assert.ok(fs.existsSync(path.join(root, 'originals', '2026-11-01_front.jpg')));
  assert.ok((await app.readIndex(dir)).photos['2026-11-01_front']);
});

test('rebuild reads originals one at a time — not the whole archive into memory first', async () => {
  const seen = [];
  const {root, dir, app} = page(seen);
  fs.mkdirSync(path.join(root, 'originals'));
  for (const d of ['01', '02', '03']) fs.writeFileSync(path.join(root, 'originals', `2026-11-${d}_front.jpg`), 'X');
  await app.rebuildAll(dir, what => { if (/читаю снимок/.test(what)) seen.push('step'); });
  assert.deepStrictEqual(seen, ['step', 'read', 'step', 'read', 'step', 'read'], 'каждый оригинал — на своём шаге');
});
