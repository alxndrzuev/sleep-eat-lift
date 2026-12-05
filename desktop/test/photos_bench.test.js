// scripts/photos_bench_lib.js — проверочный набор фото: нарезка вариантов кадра, кэш, разметка, оценка (без настоящих фото).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const B = require('../../scripts/photos_bench_lib.js');

// фигура на снимке 1000×2000 (пиксели): лицо 150…260, плечи 400, таз 900, колени 1400, щиколотки 1800
function figure({face = true, ankles = true} = {}) {
  const lm = Array.from({length: 33}, () => ({x: 0, y: 0, visibility: 0}));
  const set = (i, x, y) => { lm[i] = {x, y, visibility: 0.9}; };
  if (face) { set(0, 500, 200); for (let i = 1; i <= 8; i++) set(i, 480 + i * 5, 150 + i * 5); set(9, 490, 260); set(10, 510, 260); }
  set(11, 600, 400); set(12, 400, 400); set(13, 620, 650); set(14, 380, 650); set(15, 630, 880); set(16, 370, 880);
  set(23, 560, 900); set(24, 440, 900); set(25, 560, 1400); set(26, 440, 1400);
  if (ankles) { set(27, 560, 1800); set(28, 440, 1800); set(29, 560, 1830); set(30, 440, 1830); set(31, 600, 1850); set(32, 400, 1850); }
  return lm;
}

test('crop boxes: full is the whole photo', () => {
  assert.deepStrictEqual(B.cropBox('full', figure(), 1000, 2000, 'a', 0), {x: 0, y: 0, w: 1000, h: 2000});
});

test('crop boxes: no_head cuts below the face and above shoulders', () => {
  const b = B.cropBox('no_head', figure(), 1000, 2000, 'a', 0);
  assert.deepStrictEqual(b, {x: 0, y: 330, w: 1000, h: 1670});          // (260 + 400) / 2
  for (const seed of ['a', 'b', 'c', 'd', 'e']) {
    const j = B.cropBox('no_head', figure(), 1000, 2000, seed);
    assert.ok(j.y > 260 && j.y < 400, `${seed}: ${j.y}`);
  }
});

test('crop boxes: no_feet between knees and ankles', () => {
  assert.deepStrictEqual(B.cropBox('no_feet', figure(), 1000, 2000, 'a', 0), {x: 0, y: 0, w: 1000, h: 1600});
});

test('crop boxes: core — from the neck to mid-shin', () => {
  assert.deepStrictEqual(B.cropBox('core', figure(), 1000, 2000, 'a', 0), {x: 0, y: 330, w: 1000, h: 1270});
});

test('crop boxes: tight — shoulders and knees inside', () => {
  assert.deepStrictEqual(B.cropBox('tight', figure(), 1000, 2000, 'a', 0), {x: 0, y: 325, w: 1000, h: 1150});   // ± 0.15 · корпус 500
  for (const seed of ['a', 'b', 'c', 'd', 'e']) {
    const j = B.cropBox('tight', figure(), 1000, 2000, seed);
    assert.ok(j.y < 400 && j.y + j.h > 1400, `${seed}: ${J(j)}`);
  }
});

const J = JSON.stringify;

test('crop boxes: jitter is deterministic per seed and within ±3 %', () => {
  const a = B.cropBox('no_feet', figure(), 1000, 2000, 'x'), b = B.cropBox('no_feet', figure(), 1000, 2000, 'x');
  assert.deepStrictEqual(a, b);
  const hs = ['p', 'q', 'r', 's', 't'].map(s => B.cropBox('no_feet', figure(), 1000, 2000, s).h);
  assert.ok(new Set(hs).size > 1, J(hs));
  for (const h of hs) assert.ok(Math.abs(h - 1600) <= 60, J(hs));
});

test('crop boxes: impossible variants → null', () => {
  assert.strictEqual(B.cropBox('no_head', figure({face: false}), 1000, 2000, 'a'), null);
  assert.strictEqual(B.cropBox('core', figure({face: false}), 1000, 2000, 'a'), null);
  assert.strictEqual(B.cropBox('no_feet', figure({ankles: false}), 1000, 2000, 'a'), null);
  assert.ok(B.cropBox('tight', figure({face: false, ankles: false}), 1000, 2000, 'a'));
});

test('mirror truth', () => {
  assert.deepStrictEqual(['side', 'side_left', 'front', 'back_flex'].map(B.truthMirror), ['side_left', 'side', 'front', 'back_flex']);
});

test('rle roundtrip', () => {
  const data = [0, 0.2, 0.9, 1, 1, 0, 0.6, 0, 0];
  const rle = B.rleEncode(data);
  assert.deepStrictEqual(rle, [2, 3, 1, 1, 2]);
  assert.deepStrictEqual([...B.rleDecode(rle, data.length)], [0, 0, 1, 1, 1, 0, 1, 0, 0]);
  assert.deepStrictEqual(B.rleEncode([1, 1]), [0, 2]);
  assert.deepStrictEqual([...B.rleDecode([0, 2], 2)], [1, 1]);
});

test('cache key differs by params and variant', () => {
  const k = o => B.cacheKey(Object.assign({sha: 'abc', variant: 'full', params: {model: 'full', side: 1024}}, o));
  assert.strictEqual(k({}), k({}));
  assert.notStrictEqual(k({}), k({variant: 'tight'}));
  assert.notStrictEqual(k({}), k({params: {model: 'full', side: 1536}}));
  assert.notStrictEqual(k({}), k({params: {model: 'heavy', side: 1024}}));
});

test('cache record is fresh only for the same photo (sha) and params: replaced original or another profile\'s same name — recompute', () => {
  const params = {model: 'full', side: 1024};
  const rec = {variant: 'full_mirror', key: B.cacheKey({sha: 's1', variant: 'full_mirror', params})};
  assert.ok(B.cacheFresh(rec, {sha: 's1'}, params));
  assert.ok(!B.cacheFresh(rec, {sha: 's2'}, params), 'тот же id, другой снимок');
  assert.ok(!B.cacheFresh(rec, {sha: 's1'}, {model: 'full', side: 1536}));
  assert.ok(!B.cacheFresh(rec, undefined, params), 'снимка больше нет в заданиях');
  assert.ok(!B.cacheFresh(null, {sha: 's1'}, params));
});

test('own jobs from index', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
  fs.writeFileSync(path.join(dir, 'photos.js'), '// Собрано страницей\nwindow.PHOTOS_INDEX = ' + J({version: 1, photos: {
    '2026-01-01_front': {date: '2026-01-01', pose: 'front', original: 'originals/2026-01-01_front.heic', sha: 's1'},
    '2026-01-01_side': {date: '2026-01-01', pose: 'side', original: 'originals/2026-01-01_side.jpg', sha: 's2'}}}) + ';\n');
  const idx = B.readIndex(path.join(dir, 'photos.js'));
  assert.deepStrictEqual(B.ownJobs(idx, dir), [
    {id: '2026-01-01_front', file: path.join(dir, 'originals/2026-01-01_front.heic'), pose: 'front', sha: 's1'},
    {id: '2026-01-01_side', file: path.join(dir, 'originals/2026-01-01_side.jpg'), pose: 'side', sha: 's2'}]);
});

test('extra jobs: pose from file name, side_left before side', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
  for (const f of ['side_arms_1.jpg', 'side_left_arms.HEIC', 'front_x.jpg', 'IMG_1.jpg', 'notes.txt']) fs.writeFileSync(path.join(dir, f), f);
  const jobs = B.extraJobs(dir);
  assert.deepStrictEqual(jobs.map(j => [j.id, j.pose]), [['extra_front_x', 'front'], ['extra_side_arms_1', 'side'], ['extra_side_left_arms', 'side_left']]);
  assert.match(jobs[0].sha, /^[0-9a-f]{64}$/);
  assert.deepStrictEqual(B.extraJobs(path.join(dir, 'нет')), []);
});

// COCO: 17 точек [x, y, v] подряд (v: 0 — нет, 1 — размечена, но не видна, 2 — видна); left/right — от человека
function coco(pts) {
  const k = Array(51).fill(0);
  for (const [i, [x, y, v = 2]] of Object.entries(pts)) { k[i * 3] = x; k[i * 3 + 1] = y; k[i * 3 + 2] = v; }
  return k;
}
// лицом к камере: левое плечо человека — справа на снимке; корпус 500 px
const FRONT = {0: [500, 200], 3: [530, 190], 4: [470, 190], 5: [620, 400], 6: [380, 400], 9: [640, 880], 10: [360, 880],
  11: [570, 900], 12: [430, 900], 13: [565, 1400], 14: [435, 1400], 15: [560, 1800], 16: [440, 1800]};
const mirrorX = (pts, cx = 500) => Object.fromEntries(Object.entries(pts).map(([i, [x, y, v]]) => [i, [2 * cx - x, y, v]]));
// боком, смотрит вправо на снимке (правый бок к камере): плечи и таз почти в одной точке по x, нос впереди ушей
const SIDE = {0: [560, 200], 4: [500, 195], 5: [505, 400, 1], 6: [495, 400], 9: [520, 880, 1], 10: [510, 880],
  11: [505, 900, 1], 12: [495, 900], 13: [520, 1400, 1], 14: [515, 1400], 15: [500, 1800, 1], 16: [495, 1800]};

test('coco truth: front, back, side right/left, unclear 3/4, arms up', () => {
  const t = pts => B.cocoTruth(coco(pts)).pose;
  assert.strictEqual(t(FRONT), 'front');
  const up = Object.assign({}, FRONT, {9: [650, 230], 10: [350, 230]});
  assert.strictEqual(t(up), 'front_flex');
  assert.strictEqual(t(mirrorX(FRONT)), 'back');                    // левое плечо слева на снимке — спиной
  assert.strictEqual(t(Object.assign(mirrorX(up), {0: [0, 0, 0], 3: [0, 0, 0], 4: [0, 0, 0]})), 'back_flex');
  assert.strictEqual(t(SIDE), 'side');
  assert.strictEqual(t(mirrorX(SIDE)), 'side_left');
  const threeQ = Object.assign({}, FRONT, {5: [570, 400], 6: [450, 400], 11: [540, 900], 12: [470, 900]});   // sw 0.24
  assert.deepStrictEqual(B.cocoTruth(coco(threeQ)), {pose: null, facing: 'unclear', up: false});
  const half = Object.assign({}, FRONT, {9: [640, 380], 10: [360, 880]});                 // одна кисть у плеча — неясно
  assert.strictEqual(t(half), null);
  assert.strictEqual(t({0: [500, 200]}), null);
});

test('coco select: one large standing person only', () => {
  const name = id => String(id).padStart(12, '0') + '.jpg';
  const img = (id, h = 2000) => ({id, height: h, width: 1000, file_name: name(id), coco_url: `http://images.cocodataset.org/val2017/${name(id)}`});
  const ann = (image_id, pts, bh = 1800, extra = {}) => Object.assign({image_id, category_id: 1, bbox: [300, 100, 400, bh], keypoints: coco(pts), iscrowd: 0}, extra);
  const sitting = Object.assign({}, FRONT, {13: [565, 880], 14: [435, 880]});            // колени на высоте таза
  const noKnees = Object.assign({}, FRONT, {13: [0, 0, 0]});
  // разметка скачана без проверки: имя с путём наружу или чужой адрес — не берём
  // id идёт в имя файла кэша: только целое и то же, что в имени снимка
  const evil = [Object.assign(img(6), {file_name: '../../../.zshrc'}), Object.assign(img(7), {coco_url: 'https://evil.example/x.jpg'}),
                Object.assign(img(8), {id: '8/../../../x'}), Object.assign(img(9), {id: 10})];
  const data = {images: [img(1), img(2), img(3), img(4), img(5), ...evil], annotations: [
    ann(1, FRONT), ann(2, FRONT), ann(2, FRONT, 900), ann(3, sitting), ann(4, noKnees), ann(5, FRONT, 800), ann(6, FRONT), ann(7, FRONT),
    ann('8/../../../x', FRONT), ann(10, FRONT)]};
  const sel = B.cocoSelect(data);
  assert.deepStrictEqual(sel.map(s => s.id), ['coco_1']);
  assert.deepStrictEqual([sel[0].url, sel[0].file, sel[0].truth.pose, sel[0].w, sel[0].h], ['http://images.cocodataset.org/val2017/000000000001.jpg', '000000000001.jpg', 'front', 1000, 2000]);
});

test('coco crops: person box with margin, variants inside it', () => {
  const sel = {box: [300, 100, 400, 1800], kps: coco(FRONT), w: 1000, h: 2000, id: 'coco_1'};
  const cr = Object.fromEntries(B.cocoCrops(sel, 0).map(c => [c.variant, c]));
  assert.deepStrictEqual(cr.full, {variant: 'full', x: 260, y: 0, w: 480, h: 2000});    // ±10 % рамки, по высоте до краёв снимка
  assert.deepStrictEqual(cr.no_feet, {variant: 'no_feet', x: 260, y: 0, w: 480, h: 1600});
  assert.ok(cr.no_head.y > 200 && cr.no_head.y < 400);
  assert.ok(cr.tight && cr.core);
});

test('ground truth in crop coordinates: shifted, mirrored with left/right swapped', () => {
  const k = coco(FRONT), crop = {x: 260, y: 100, w: 480, h: 1800};
  const g = B.gtInCrop(k, Object.assign({mirror: false}, crop));
  assert.deepStrictEqual([g[15], g[16], g[17]], [360, 300, 2]);                        // левое плечо: 620 − 260, 400 − 100
  const m = B.gtInCrop(k, Object.assign({mirror: true}, crop));
  assert.deepStrictEqual([m[15], m[16], m[17]], [480 - (380 - 260), 300, 2]);          // левое ← правое, отражено
});

test('lr swap: detected straight / swapped / side → null', () => {
  const k = coco(FRONT);
  const mp = (map) => {
    const lm = Array.from({length: 33}, () => ({x: 0, y: 0, visibility: 0}));
    for (const [i, c] of Object.entries(map)) lm[i] = {x: k[c * 3] + 5, y: k[c * 3 + 1] - 5, visibility: 0.9};
    return lm;
  };
  assert.strictEqual(B.lrSwapped(mp({11: 5, 12: 6, 23: 11, 24: 12, 25: 13, 26: 14}), k), false);
  assert.strictEqual(B.lrSwapped(mp({11: 6, 12: 5, 23: 12, 24: 11, 25: 14, 26: 13}), k), true);
  assert.strictEqual(B.lrSwapped(mp({11: 5, 12: 6, 23: 11, 24: 12}), coco(SIDE)), null);
});

// ---------- оценка по кэшу ----------
/** 33 точки MediaPipe (нормированные) из {индекс: [x, y]}; остальные невидимы. */
function mlm(points) {
  const out = Array.from({length: 33}, () => ({x: 0, y: 0, z: 0, visibility: 0}));
  for (const [i, [x, y]] of Object.entries(points)) out[i] = {x, y, z: 0, visibility: 0.99};
  return out;
}
const FRONT_LM = {0: [0.5, 0.1], 7: [0.53, 0.1], 8: [0.47, 0.1], 11: [0.6, 0.2], 12: [0.4, 0.2], 15: [0.62, 0.45], 16: [0.38, 0.45],
  23: [0.56, 0.45], 24: [0.44, 0.45], 25: [0.56, 0.7], 26: [0.44, 0.7], 27: [0.56, 0.9], 28: [0.44, 0.9]};
const SIDE_LM = {11: [0.51, 0.2], 12: [0.49, 0.2], 23: [0.51, 0.45], 24: [0.49, 0.45], 25: [0.52, 0.7], 26: [0.5, 0.7], 15: [0.5, 0.45]};
const rec = (source, id, variant, truth, points, extra = {}) => Object.assign({source, id, variant, truth,
  crop: {x: 0, y: 0, w: 1000, h: 2000, mirror: variant.endsWith('_mirror')}, full: {w: 1000, h: 2000}, w: 1000, h: 2000,
  lm: points && mlm(points), mask: null, ms: 40, gt: null}, extra);

test('evaluate on a synthetic cache: found, pose, confusion, alignment shift, left/right', () => {
  const gt = coco({5: [600, 400], 6: [400, 400], 11: [560, 900], 12: [440, 900], 13: [560, 1400], 14: [440, 1400]});
  const entries = [rec('own', 'a', 'full', 'front', FRONT_LM), rec('own', 'a', 'no_head', 'front', FRONT_LM),
    rec('own', 'b', 'full', 'side', SIDE_LM), rec('own', 'b', 'tight', 'side', null),
    rec('own', 'c', 'full', 'back', FRONT_LM),
    rec('coco', 'coco_1', 'full', 'front', FRONT_LM, {gt}), rec('coco', 'coco_2', 'full', null, FRONT_LM)];
  const s = B.evaluate(entries);
  assert.deepStrictEqual(['n', 'found', 'correct'].map(k => s.rows['own|full'][k]), [3, 3, 2]);
  assert.deepStrictEqual(s.rows['own|full'].confusion, {front: {front: 1}, side: {side: 1}, back: {front: 1}});
  assert.deepStrictEqual(['n', 'found', 'correct'].map(k => s.rows['own|tight'][k]), [1, 0, 0]);
  assert.strictEqual(s.align.no_head.n, 1);
  assert.ok(s.align.no_head.median < 0.01, J(s.align));
  assert.deepStrictEqual(s.lr, {n: 1, swapped: 0});
  assert.strictEqual(s.unclear, 1);
  assert.strictEqual(s.base, null);
});

test('baseline: pose and aligned points of full photos; later runs compare against it', () => {
  const entries = [rec('own', 'a', 'full', 'front', FRONT_LM), rec('own', 'c', 'full', 'back', FRONT_LM)];
  const base = B.baselineOf(entries);
  assert.deepStrictEqual(Object.keys(base.photos).sort(), ['a', 'c']);
  assert.strictEqual(base.photos.a.pose, 'front');
  assert.deepStrictEqual(B.evaluate(entries, {baseline: base}).base, {n: 2, poseChanged: [], maxShift: 0, medianShift: 0, consistency: base.consistency});
  base.photos.a.pose = 'side';
  assert.deepStrictEqual(B.evaluate(entries, {baseline: base}).base.poseChanged, ['a']);
});

test('report: tables and the bar with ✅/❌, no user coordinates', () => {
  const pts = Object.assign({}, FRONT_LM, {11: [0.61234, 0.2]});
  const s = B.evaluate([rec('own', 'a', 'full', 'front', pts), rec('own', 'a', 'no_head', 'front', pts)]);
  const r = B.report(s, {date: '2026-11-27', params: {model: 'full', side: 1024, minDetect: null}});
  assert.match(r, /# Проверка фото — 2026-11-27/);
  assert.match(r, /\| own \| full \| 1 \| 100 % \| 100 % \|/);
  assert.match(r, /✅ свои: поза верна во всех найденных/);
  assert.match(r, /❌|✅/);
  assert.doesNotMatch(r, /612|0\.612/);
});

test('consistency of full photos: a point left out of the fit lands at the same height on every photo of a pose', () => {
  // пять снимков позы — один человек в разном масштабе и сдвиге: идеальное выравнивание, разброс 0
  const entries = [0.9, 1.0, 1.1, 0.95, 1.05].map((k, i) => {
    const P = Object.fromEntries(Object.entries(FRONT_LM).map(([j, [x, y]]) => [j, [x, (y * k * 2000 + 50 * i) / 2400]]));
    return Object.assign(rec('own', `a${i}`, 'full', 'front', P), {h: 2400});
  });
  const c = B.consistency(entries);
  assert.ok(c.mean < 0.5, J(c));
  assert.deepStrictEqual(Object.keys(c.points).sort(), ['ankle', 'knees', 'neck', 'root']);   // глаз в наборе нет
});

test('retry like the app: a variant without a figure is taken from the padded run, if found there', () => {
  const a = [rec('own', 'a', 'no_head', 'front', null), rec('own', 'b', 'full', 'front', FRONT_LM), rec('own', 'c', 'tight', 'front', null)];
  const r = [rec('own', 'a', 'no_head', 'front', FRONT_LM, {ms: 70}), rec('own', 'b', 'full', 'front', SIDE_LM), rec('own', 'c', 'tight', 'front', null)];
  const m = B.mergeRetry(a, r);
  assert.deepStrictEqual(m.map(e => [e.id, !!e.lm]), [['a', true], ['b', true], ['c', false]]);
  assert.strictEqual(m[0].ms, 40 + 70);                  // время — обе попытки
  assert.strictEqual(m[1], a[1]);                        // нашли с первой попытки — повтора нет
});

test('bench location: public photos and own photos — separate folders in the project, both ignored by git', () => {
  const root = path.join(__dirname, '..', '..');
  const env = Object.assign({}, process.env);
  delete env.PHOTO_BENCH; delete env.PHOTO_BENCH_OWN;
  const out = require('node:child_process').execFileSync(process.execPath, ['-e',
    'const b = require("./scripts/photos_bench.js"); console.log(JSON.stringify({pub: b.BENCH, own: b.PRIVATE, dirs: b.params({}).dirs}))'],
    {cwd: root, env, encoding: 'utf8'});
  const r = JSON.parse(out);
  assert.strictEqual(r.pub, path.join(root, 'photo-bench'));
  assert.strictEqual(r.own, path.join(root, 'photo-bench-own'));
  assert.ok(r.dirs.coco.startsWith(r.pub + path.sep));
  for (const s of ['own', 'extra']) assert.ok(r.dirs[s].startsWith(r.own + path.sep), s);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/photo-bench\/$/m);
});

test('eval reads the cache of every source, not only --source (own photos with the default coco)', () => {
  const root = path.join(__dirname, '..', '..'), t = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sel-bench-'));
  const prof = path.join(t, 'data', 'profiles', 'p1');
  fs.mkdirSync(path.join(prof, 'photos'), {recursive: true});
  fs.writeFileSync(path.join(prof, 'profile.json'), '{"name": "P"}');
  fs.writeFileSync(path.join(prof, 'photos', 'photos.js'), 'window.PHOTOS_INDEX = ' + JSON.stringify({photos: {
    a: {original: 'originals/a.jpg', pose: 'front', sha: 's1'}, b: {original: 'originals/b.jpg', pose: 'front', sha: 's2'}}}) + ';\n');
  const env = Object.assign({}, process.env, {PHOTO_BENCH: path.join(t, 'pub'), PHOTO_BENCH_OWN: path.join(t, 'own'), HEALTH_DATA: prof});
  const out = require('node:child_process').execFileSync(process.execPath, ['-e', `
    const fs = require('node:fs'), path = require('node:path'), b = require('./scripts/photos_bench.js'), L = require('./scripts/photos_bench_lib.js');
    const {p, dirs} = b.params({});
    fs.mkdirSync(dirs.own, {recursive: true});
    const put = (id, sha) => fs.writeFileSync(path.join(dirs.own, id + '__full.json'),
      JSON.stringify({key: L.cacheKey({sha, variant: 'full', params: p}), source: 'own', id, variant: 'full'}));
    put('a', 's1'); put('b', 'old');                            // b — снимок заменили, запись устарела
    console.log(JSON.stringify(b.cacheEntries({'no-retry': true}).map(e => e.id)));`], {cwd: root, env, encoding: 'utf8'});
  assert.deepStrictEqual(JSON.parse(out.trim().split('\n').pop()), ['a']);
  fs.rmSync(t, {recursive: true, force: true});
});

// ---------- зоны: повторяемость, шум по сериям, уточнение края (записи без фото) ----------
const Z = globalThis.PhotosZones;                         // photos_bench_lib.js подключает portal/photos_zones.js
const zm = (v, vMask = v, why = null) => ({v, why: v === null ? (why || 'край') : why, vMask, ms: 30});
/** Запись кэша зон: варианты дрожания → {зона: замер}; поля, которых нет, — без замера. */
const zrec = (id, pose, date, variants) => ({key: 'k', id, sha: 'sha_' + id, pose, date, variants});
const shoulders = vals => Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, {shoulders: zm(v)}]));

function repeatFixture() {
  const a = zrec('2026-01-01_front', 'front', '2026-01-01',
    shoulders({full: 1000, crop1: 1010, crop2: 995, side920: 1000, side1126: 1020, full_mirror: null}));
  const b = zrec('2026-01-08_front', 'front', '2026-01-08',
    shoulders({full: 900, crop1: 905, crop2: 910, side920: 895, side1126: 900, full_mirror: 900}));
  const arm = (r, l) => ({arm_r: zm(r), arm_l: zm(l)});
  const c = zrec('2026-01-01_front_flex', 'front_flex', '2026-01-01', {full: arm(300, 320), crop1: arm(300, 320), crop2: arm(300, 320),
    side920: arm(300, 320), side1126: arm(300, 320), full_mirror: arm(321, 300)});   // зеркало: правая рука ↔ левая
  const index = {photos: {[a.id]: {date: a.date, pose: 'front', sha: a.sha}, [b.id]: {date: b.date, pose: 'front', sha: b.sha, sfit: 0.5},
                          [c.id]: {date: c.date, pose: 'front_flex', sha: c.sha, sfit: 0.5}}};
  return {records: [a, b, c], index, s: {[a.id]: 0.5}};
}

test('zone jitter variants: full, two crops within ±3 %, two detection sizes, mirror; deterministic', () => {
  const v = B.zoneVariants(1000, 2000, 'a');
  assert.deepStrictEqual(v.map(x => x.id), ['full', 'crop1', 'crop2', 'side920', 'side1126', 'full_mirror']);
  assert.deepStrictEqual(v.find(x => x.id === 'side920'), {id: 'side920', side: 920});
  assert.deepStrictEqual(v.find(x => x.id === 'full_mirror'), {id: 'full_mirror', mirror: true});
  for (const c of v.filter(x => x.box).map(x => x.box)) {
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1000 && c.y + c.h <= 2000, J(c));
    assert.ok(c.x <= 30 && c.y <= 60 && c.x + c.w >= 970 && c.y + c.h >= 1940, J(c));
  }
  assert.notDeepStrictEqual(v[1].box, v[2].box);
  assert.deepStrictEqual(B.zoneVariants(1000, 2000, 'a'), v);
  assert.strictEqual(B.lineOf('front_flex', 'arm_l'), 'arm_front');
  assert.strictEqual(B.lineOf('side_left', 'belly'), 'belly');
  assert.strictEqual(B.lineOf('side', 'shoulders'), null);
});

test('evaluateZones / reportZones: measurements with > 10 % uncertain rows counted per line', () => {
  const {records, index, s} = repeatFixture();
  const rs = JSON.parse(J(records)), sh = rs.filter(r => r.pose === 'front');
  sh[0].variants.full.shoulders.weak = 0.2; sh[0].variants.crop1.shoulders.weak = 0.1; sh[1].variants.full.shoulders.weak = 0.11;
  const e = B.evaluateZones(rs, {index, heightCm: 172, s}), w = e.lines.shoulders_front.weak;
  assert.strictEqual(w.over10, 2);                                           // 0.1 — не больше 10 %
  assert.ok(w.meas >= 3);
  assert.match(B.reportZones(e), new RegExp(`\\| 2 из ${w.meas} \\|`));
});

test('evaluateZones: repeatability median/p90 per line in mm with height, % without', () => {
  const {records, index, s} = repeatFixture();
  // рост 172 см: 1 px шаблона = 0.4 мм; s = 0.5 → 1 px снимка = 0.2 мм
  const mm = B.evaluateZones(records, {index, heightCm: 172, s});
  assert.strictEqual(mm.unit, 'мм');
  const sh = mm.lines.shoulders_front.repeat;
  assert.deepStrictEqual([sh.pairs, sh.n, sh.missing], [10, 9, 1]);         // зеркало a без замера — не в счёт, отдельно
  assert.deepStrictEqual([sh.median, sh.p90], [1, 4]);                       // 0,0,0,1,1,1,2,2,4 мм
  const arm = mm.lines.arm_front.repeat;
  assert.deepStrictEqual([arm.pairs, arm.n, arm.p90], [10, 10, 0.2]);        // правая с правой: в зеркале — с левой
  // рост из индекса; --height-cm важнее
  assert.strictEqual(B.evaluateZones(records, {index: Object.assign({height_cm: 172}, index), s}).lines.shoulders_front.repeat.p90, 4);
  assert.strictEqual(B.evaluateZones(records, {index: Object.assign({height_cm: 100}, index), heightCm: 172, s}).lines.shoulders_front.repeat.p90, 4);
  // без роста — % от v
  const pc = B.evaluateZones(records, {index, s});
  assert.strictEqual(pc.unit, '%');
  assert.deepStrictEqual([pc.lines.shoulders_front.repeat.median, pc.lines.shoulders_front.repeat.p90], [0.6, 2]);
  // снимки не из индекса профиля — не в счёт
  assert.strictEqual(B.evaluateZones(records, {index: {photos: {}}, heightCm: 172, s}).lines.shoulders_front, undefined);
});

test('evaluateZones: series noise and refined-vs-mask', () => {
  const v = [1000, 1010, 1000, 1010, 1000, 1010], vm = [1000, 1040, 990, 1050, 980, 1060];
  const records = v.map((x, i) => zrec(`2026-02-0${i + 1}_front`, 'front', `2026-02-0${i + 1}`, {full: {shoulders: zm(x, vm[i])}}));
  // трудный снимок: уточнённый край не уверен, голая маска мерит — в сравнение «до/после» не идёт (только общие даты)
  records.push(zrec('2026-02-07_front', 'front', '2026-02-07', {full: {shoulders: zm(null, 1300)}}));
  records.push(zrec('2026-02-01_back', 'back', '2026-02-01', {full: {shoulders: zm(800)}}));
  const index = {photos: Object.fromEntries(records.map(r => [r.id, {date: r.date, pose: r.pose, sha: r.sha, sfit: 0.5}]))};
  const st = B.evaluateZones(records, {index, heightCm: 172});
  const sig = vals => Z.noise(vals.map(x => x * 0.5), 0).sigma;              // px шаблона — × sfit, как в приложении
  const n = st.lines.shoulders_front.noise;
  assert.strictEqual(n.n, 6);
  assert.strictEqual(n.rough, false);
  assert.strictEqual(n.sigma, Math.round(sig(v) * 10) / 10);
  assert.strictEqual(n.sigmaMm, Math.round(sig(v) * 0.4 * 10) / 10);
  const c = st.lines.shoulders_front.compare;
  assert.deepStrictEqual([c.n, c.onlyV, c.onlyMask], [6, 0, 1]);
  assert.strictEqual(c.sigma, Math.round(sig(v) * 10) / 10);
  assert.strictEqual(c.sigmaMask, Math.round(sig(vm) * 10) / 10);            // без трудного снимка
  assert.ok(c.sigma < c.sigmaMask);
  const back = st.lines.shoulders_back;                                      // одна серия — оценка грубая, σ нет
  assert.deepStrictEqual([back.noise.n, back.noise.rough, back.noise.sigma, back.compare.sigma], [1, true, null, null]);
});

test('reportZones: no per-photo values, bar lines with ✅/❌', () => {
  const {records, index, s} = repeatFixture();
  const r = B.reportZones(B.evaluateZones(records, {index, heightCm: 172, s}));
  for (const h of ['## Зоны: повторяемость', '## Зоны: шум по сериям', '## Зоны: до/после уточнения', '## Планка «А готово»']) assert.ok(r.includes(h), h);
  assert.match(r, /❌ Ширина по дельтам, спереди: p90 повторяемости 4 мм ≤ 3 мм/);
  assert.match(r, /✅ Ширина руки, бицепс спереди: p90 повторяемости 0\.2 мм ≤ 2 мм/);
  assert.match(r, /❌ Ширина по дельтам, спереди: σ\(уточнено\) < σ\(маска\) — мало общих серий/);
  assert.match(r, /голая маска — без проверки уверенности края/);
  assert.doesNotMatch(r, /2026-01|1010|\b905\b|\b895\b|\b321\b|172/);         // ни снимков, ни их замеров, ни роста
  const pc = B.reportZones(B.evaluateZones(records, {index, s}));
  assert.match(pc, /нужен рост \(--height-cm\) Ширина по дельтам, спереди: p90 повторяемости 2 % \(нужно ≤ 3 мм\)/);
  assert.doesNotMatch(pc.split('## Планка «А готово»')[1], /[✅❌] .*p90 повторяемости/);
});

test('zones cache key changes with photos_zones.js text', () => {
  const p = {side: 1024}, k = B.zonesKey({sha: 'x', pose: 'front', zonesText: 'a', params: p});
  assert.strictEqual(B.zonesKey({sha: 'x', pose: 'front', zonesText: 'a', params: {side: 1024}}), k);
  assert.notStrictEqual(B.zonesKey({sha: 'x', pose: 'front', zonesText: 'b', params: p}), k);
  assert.notStrictEqual(B.zonesKey({sha: 'y', pose: 'front', zonesText: 'a', params: p}), k);
  assert.notStrictEqual(B.zonesKey({sha: 'x', pose: 'back', zonesText: 'a', params: p}), k);
  assert.notStrictEqual(B.zonesKey({sha: 'x', pose: 'front', zonesText: 'a', params: {side: 920}}), k);
  // в ключе — код зон и приложения: photos_zones.js, photos_app.js (zoneContours), photos_core.js (поиск фигуры)
  const t = B.zonesText();
  for (const f of ['photos_zones.js', 'photos_app.js', 'photos_core.js'])
    assert.ok(t.includes(fs.readFileSync(path.join(__dirname, '..', '..', 'portal', f), 'utf8')), f);
});

test('bench page loads the zone logic', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'bench', 'detect.html'), 'utf8');
  assert.ok(html.indexOf('photos_core.js') < html.indexOf('photos_zones.js') && html.indexOf('photos_zones.js') < html.indexOf('detect_page.js'), html);
});

// ---------- макушка и подошвы по краю снимка ----------
/** Запись поиска целого своего снимка с маской-прямоугольником (силуэт → макушка и подошвы): y0…y1 — строки маски 100×200. */
function masked(id, y0, y1, k = 1) {
  const data = new Uint8Array(100 * 200);
  for (let y = y0; y <= y1; y++) for (let x = 40; x <= 60; x++) data[y * 100 + x] = 1;
  const P = Object.fromEntries(Object.entries(FRONT_LM).map(([j, [x, y]]) => [j, [x, y * k]]));
  return rec('own', id, 'full', 'front', P, {mask: {w: 100, h: 200, rle: B.rleEncode(data)}});
}

test('eval uses refined crown/sole when present in the zones cache', () => {
  const entries = [masked('a', 12, 190), masked('b', 14, 188, 0.99), masked('c', 10, 192, 1.01), rec('own', 'a', 'no_head', 'front', FRONT_LM)];
  const k0 = B.figure(entries[0]);
  assert.ok(k0.crown && k0.sole, 'силуэт из маски');
  const figs = id => { const k = B.figure(entries.find(e => e.id === id));
    return {crown0: k.crown, sole0: k.sole, crown: [k.crown[0], k.crown[1] - 7.5], sole: [k.sole[0], k.sole[1] + 4.2], crown_r: true, sole_r: id !== 'b'}; };
  const recs = ['a', 'b'].map(id => Object.assign(zrec(id, 'front', '2026-11-01', {full: {shoulders: zm(100)}}), {figs: {full: figs(id), crop1: figs(id)}}));
  const ref = B.refinedOf(recs), e1 = B.withRefined(entries, ref);
  assert.deepStrictEqual(Object.keys(ref).sort(), ['a', 'b']);
  const a = B.figure(e1[0]), b = B.figure(e1[1]), c = B.figure(e1[2]);
  assert.deepStrictEqual([a.crown[1], a.sole[1]], [k0.crown[1] - 7.5, k0.sole[1] + 4.2]);       // подставлены обе
  assert.strictEqual(b.crown[1], B.figure(entries[1]).crown[1] - 7.5);
  assert.strictEqual(b.sole[1], B.figure(entries[1]).sole[1]);                                    // подошвы не уточнились — по маске
  assert.deepStrictEqual(c, B.figure(entries[2]));                                                // у c записи зон нет
  assert.strictEqual(e1[3], entries[3]);                                                          // не целый — как есть
  // точка маски в кэше поиска другая (другой прогон) — уточнённая не подставляется
  const moved = B.withRefined(entries, {a: Object.assign({}, ref.a, {crown0: [ref.a.crown0[0], ref.a.crown0[1] + 5]})});
  assert.strictEqual(B.figure(moved[0]).crown[1], k0.crown[1]);
  // масштаб и согласованность — по подставленным точкам
  assert.notStrictEqual(B.scalesOf(e1).a, B.scalesOf(entries).a);
  const st = B.refineStats(entries, recs, {baseline: B.baselineOf(entries)});
  assert.deepStrictEqual([st.photos, st.found.crown, st.found.sole, st.applied], [3, {n: 2, of: 2}, {n: 1, of: 2}, {crown: 2, sole: 1}]);
  assert.deepStrictEqual(st.move.crown, {median: -7.5, p90: 7.5});
  assert.deepStrictEqual([st.repeat.crown.mask.n, st.repeat.crown.edge.median], [2, 0]);
  assert.strictEqual(st.without.base.maxShift, 0);
  assert.ok(st.with.base.maxShift > 0, 'с уточнением выравнивание другое');
  assert.ok(st.with.consistency.byPose.front && st.without.consistency.byPose.front);
  const r = B.reportRefine(st, null, null);
  assert.match(r, /## Макушка и подошвы по краю снимка/);
  assert.match(r, /\| front \|/);
  assert.match(r, /### Планка «макушка и подошвы по краю»\n\n(✅|❌) front: согласованность/);
  for (const k of [a.crown, a.sole, k0.crown, k0.sole]) assert.doesNotMatch(r, new RegExp(`\\b${k[1]}\\b`));   // координат нет
});
