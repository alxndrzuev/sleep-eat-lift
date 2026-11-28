// «Фото», зоны в приложении (photos_app.js): рост в индексе, удаление вырезок зон вместе со снимком, пересборка не теряет рост,
// край и замер зоны — по пикселям только её прямоугольника. Страница — в Node поверх настоящего photosfs.js; библиотеки не грузятся,
// canvas — поддельный (рисует синтетический снимок).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const pfs = require('../photosfs');
const {source} = require('./_portal');

/** Поддельный canvas: drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh) запоминает сдвиг, getImageData — пиксели img.paint(x, y) со сдвигом. */
function fakeCanvas(log, made) {
  const c = {width: 0, height: 0};
  made.push(c);
  let src = null, ox = 0, oy = 0;
  const ctx = {
    fillRect() {}, setTransform() {},
    drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh) {
      if (img.bad) throw new Error('снимок не рисуется');
      assert.ok(sw === dw && sh === dh && !dx && !dy, 'вырезка — без масштаба');
      src = img; ox = sx; oy = sy;
    },
    getImageData(x, y, w, h) {
      log.push(w * h);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const v = src.paint(ox + x + i, oy + y + j), q = (j * w + i) * 4;
        data[q] = data[q + 1] = data[q + 2] = v; data[q + 3] = 255;
      }
      return {width: w, height: h, data};
    },
  };
  c.getContext = () => ctx;
  return c;
}

function page() {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'health-photo-')), 'photos'), reads = [], canvases = [];
  fs.mkdirSync(root);
  const call = f => async (...a) => { try { return f(root, ...a); } catch (e) { throw Object.assign(new Error(e.message), {code: e.code}); } };
  const health = {photos: {list: call(pfs.list), read: call(pfs.read), write: call(pfs.write), mkdir: call(pfs.mkdir),
                           remove: call(pfs.remove), exists: call(pfs.exists)}};
  const document = {currentScript: null, createElement: tag => tag === 'canvas' ? fakeCanvas(reads, canvases) : ({}),
                    head: {appendChild: s => setTimeout(() => s.onerror())}};
  const ctx = vm.createContext({health, document, File, Blob, TextEncoder, Uint8Array, Uint8ClampedArray, ArrayBuffer, DOMException, crypto, console,
                                setTimeout, createImageBitmap: async () => { throw new Error('не удалось разобрать снимок'); }});
  ctx.window = ctx;
  for (const f of ['photos_core.js', 'photos_zones.js', 'photos_fs.js', 'photos_app.js']) vm.runInContext(source(f), ctx, {filename: f});
  return {root, dir: ctx.PhotosFs.root(), app: ctx.PhotosApp, Z: ctx.PhotosZones, reads, canvases};
}
const plain = x => JSON.parse(JSON.stringify(x));

test('rebuildAll keeps height_cm', async () => {
  const {root, dir, app} = page();
  fs.mkdirSync(path.join(root, 'originals'));
  fs.writeFileSync(path.join(root, 'originals', '2026-11-01_front.jpg'), 'X');
  await app.writeIndex(dir, {version: 1, folder_id: 'f1', height_cm: 175, photos: {}});
  const res = await app.rebuildAll(dir);
  assert.strictEqual(res.failed.length, 1);                          // снимок не разобрался (библиотек нет) — рост всё равно на месте
  const index = await app.readIndex(dir);
  assert.strictEqual(index.height_cm, 175);
  assert.strictEqual(index.folder_id, 'f1');
});

test('removePhoto removes zone crops too', async () => {
  const {root, dir, app} = page();
  fs.mkdirSync(path.join(root, 'zones'));
  for (const f of ['2026-11-01_front_flex_arm_r.jpg', '2026-11-01_front_flex_arm_l.jpg', '2026-11-01_front_shoulders.jpg'])
    fs.writeFileSync(path.join(root, 'zones', f), 'Z');
  const p = {date: '2026-11-01', kp: null, by: null, feet_cut: false, v: 1, sha: 'x', shot: null};
  await app.writeIndex(dir, {version: 1, photos: {'2026-11-01_front_flex': Object.assign({pose: 'front_flex'}, p),
                                                  '2026-11-01_front': Object.assign({pose: 'front'}, p)}});
  const index = await app.removePhoto(dir, '2026-11-01_front_flex');
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'zones')), ['2026-11-01_front_shoulders.jpg']);
  assert.deepStrictEqual(Object.keys(index.photos), ['2026-11-01_front']);
});

test('setHeight: writes height_cm, bad value → error, index unchanged', async () => {
  const {dir, app} = page();
  await app.writeIndex(dir, {version: 1, folder_id: 'f1', photos: {}});
  const index = await app.setHeight(dir, '175,5');
  assert.strictEqual(index.height_cm, 175.5);
  assert.strictEqual((await app.readIndex(dir)).height_cm, 175.5);
  await assert.rejects(app.setHeight(dir, 'abc'), /Рост/);
  await assert.rejects(app.setHeight(dir, '30'), /Рост/);
  assert.deepStrictEqual(plain(await app.readIndex(dir)), {version: 1, folder_id: 'f1', photos: {}, height_cm: 175.5});
});

// синтетический снимок 1000×2000: «тело» — прямоугольник x ∈ [300, 700), y ∈ [200, 1800), фон темнее; маска — грубая (1/8)
const W = 1000, H = 2000, body = (x, y) => x >= 300 && x < 700 && y >= 200 && y < 1800;
const IMG = {width: W, height: H, paint: (x, y) => body(x, y) ? 200 : 60};
function coarseMask(k) {
  const w = W / k, h = H / k, data = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = body((i + 0.5) * k, (j + 0.5) * k) ? 1 : 0;
  return {w, h, data};
}
const KP = {w: W, h: H, neck: [500, 300], root: [500, 900], j: {sl: [650, 350], sr: [350, 350]}};

test('zoneContours: edge refined on the zone rectangle only, width of the body found; mask-only width kept for the bench', async () => {
  const {app, reads} = page();
  const zc = app.zoneContours(IMG, KP, coarseMask(8), 'front');
  assert.deepStrictEqual(Object.keys(zc), ['shoulders']);
  const z = zc.shoulders;
  assert.strictEqual(z.meas.why, null);
  assert.ok(Math.abs(z.meas.v - 400) < 1.5, `ширина ${z.meas.v}`);
  assert.ok(Math.abs(z.measMask.v - 400) > Math.abs(z.meas.v - 400), 'по голой маске — грубее');
  assert.strictEqual(reads.length, 1);                               // одна зона — один прямоугольник
  assert.ok(reads[0] < W * H, 'не весь снимок');
  assert.ok(reads[0] <= Math.ceil(z.roi.w + 1) * Math.ceil(z.roi.h + 1));
  assert.ok(z.pts.length > 100 && z.pts.every(p => 'ok' in p));
  assert.strictEqual(app.zoneContours(IMG, KP, coarseMask(8), 'side_relaxed'), null);   // у позы нет зон
});

test('zoneRecord: crop and contour for measured and «край» zones, only the reason for «обрезано»', async () => {
  const {app, Z} = page();
  const zc = app.zoneContours(IMG, KP, coarseMask(8), 'front');
  const rec = plain(app.zoneRecord(KP, zc, 1.1));
  assert.strictEqual(rec.zones.v, Z.ZONES_VERSION);
  assert.strictEqual(rec.zones.s, 1.1);
  const s = rec.zones.shoulders;
  assert.deepStrictEqual([s.w, s.h], [Z.ZONES.shoulders.w, Z.ZONES.shoulders.h]);
  assert.strictEqual(s.m.length, 6);
  assert.ok(s.contour.length >= 8 && s.contour.length % 2 === 0);
  assert.strictEqual(s.meas.why, null);
  assert.ok(Math.abs(s.meas.v - 400) < 1.5);
  assert.ok(!('pts' in s) && !('measMask' in s) && !('roi' in s), 'в индекс — только вырезка, контур и замер');
  assert.deepStrictEqual(rec.crops.map(c => c.id), ['shoulders']);
  assert.deepStrictEqual(rec.none, []);
  // «край» — вырезка есть; «обрезано» — только причина, без вырезки и контура
  const edge = plain(app.zoneRecord(KP, {shoulders: Object.assign({}, zc.shoulders, {meas: {v: null, why: 'край'}})}, 1.1));
  assert.deepStrictEqual(edge.crops.map(c => c.id), ['shoulders']);
  assert.ok(edge.zones.shoulders.contour.length > 0);
  const cut = plain(app.zoneRecord(KP, {shoulders: Object.assign({}, zc.shoulders, {meas: {v: null, why: 'обрезано'}})}, 1.1));
  assert.deepStrictEqual(cut.zones.shoulders, {meas: {v: null, why: 'обрезано'}});
  assert.deepStrictEqual(cut.crops, []);
  assert.deepStrictEqual(cut.none, ['shoulders']);
});

test('zoneContours: no mask or empty contour → «край» (crop still made), no frame → «обрезано»', async () => {
  const {app, reads} = page();
  for (const mask of [null, {w: 125, h: 250, data: new Float32Array(125 * 250)}]) {
    const z = app.zoneContours(IMG, KP, mask, 'front').shoulders;
    assert.deepStrictEqual([z.meas.why, z.measMask.why, z.pts], ['край', 'край', null]);
    assert.ok(z.roi);
  }
  assert.strictEqual(reads.length, 0);                               // без контура пиксели не читаются
  const noFrame = app.zoneContours(IMG, Object.assign({}, KP, {j: {}}), coarseMask(8), 'front').shoulders;
  assert.strictEqual(noFrame.meas.why, 'обрезано');
});

test('zoneRecord: «край» without contour points → crop with an empty contour', async () => {
  const {app} = page();
  const rec = plain(app.zoneRecord(KP, app.zoneContours(IMG, KP, null, 'front'), 1.1));
  assert.deepStrictEqual(rec.crops.map(c => c.id), ['shoulders']);
  assert.deepStrictEqual(rec.zones.shoulders.contour, []);
  assert.deepStrictEqual(rec.zones.shoulders.meas, {v: null, why: 'край'});
  assert.deepStrictEqual(rec.none, []);
});

test('renderZone: canvas released even when drawing fails', async () => {
  const {app, canvases} = page();
  const bad = {width: 10, height: 10, bad: true};
  const c0 = canvases.length;
  await assert.rejects(app.renderZone(bad, [1, 0, 0, 1, 0, 0], 50, 40));
  const c = canvases[c0];
  assert.ok(c, 'canvas создан');
  assert.strictEqual(c.width, 0, 'canvas освобождён');
});
