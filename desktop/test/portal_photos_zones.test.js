// portal/photos_zones.js — зоны сравнения фото: какие вырезки у позы, рамка (поворот, центр) и область поиска края.
const test = require('node:test');
const assert = require('node:assert');
const {load, J} = require('./_portal');

const js = load('photos_core.js', 'photos_zones.js');
const near = (a, b, d = 1e-9) => assert.ok(Math.abs(a - b) <= d, `${a} ≠ ${b}`);

test('zonesFor: shoulders for front/back, two arms for flex poses, belly for side poses, none for unknown', () => {
  const z = p => js(`PhotosZones.zonesFor(${JSON.stringify(p)})`);
  assert.deepStrictEqual(z('front'), ['shoulders']);
  assert.deepStrictEqual(z('back'), ['shoulders']);
  assert.deepStrictEqual(z('front_flex'), ['arm_r', 'arm_l']);
  assert.deepStrictEqual(z('back_flex'), ['arm_r', 'arm_l']);
  assert.deepStrictEqual(z('side'), ['belly']);
  assert.deepStrictEqual(z('side_left'), ['belly']);
  assert.deepStrictEqual(z('other'), []);
  assert.strictEqual(js('PhotosZones.ZONES_VERSION'), 2);
  assert.deepStrictEqual(['shoulders', 'arm_r', 'arm_l', 'belly'].map(i => js(`PhotosZones.kind(${JSON.stringify(i)})`)), ['shoulders', 'arm', 'arm', 'belly']);
});

const fr = (id, kp) => js(`PhotosZones.frame(${JSON.stringify(id)}, ${JSON.stringify(kp)})`);

test('frame shoulders: tilted shoulder line → angle undoes the tilt, center between shoulders', () => {
  const f = fr('shoulders', {j: {sl: [400, 1000], sr: [600, 1040]}});
  near(f.angle, -Math.atan2(40, 200));
  assert.deepStrictEqual(f.center, [500, 1020]);
  assert.deepStrictEqual(f.axis, [[400, 1000], [600, 1040]]);
});

test('frame shoulders: line pointing the other way is brought to ±π/2', () => {
  const f = fr('shoulders', {j: {sl: [600, 1000], sr: [400, 1040]}});
  assert.ok(Math.abs(f.angle) <= Math.PI / 2);
  near(f.angle, Math.atan2(40, 200));
});

test('frame arm: humerus pointing left is turned by the smallest angle, not flipped', () => {
  const f = fr('arm_r', {j: {sr: [500, 1000], er: [300, 1020]}});         // плечо→локоть влево
  assert.ok(Math.abs(f.angle) <= Math.PI / 2);
  near(f.angle, Math.atan2(20, 200));                                      // поворот на −угол(−200, 20) приведён к ±π/2
  assert.deepStrictEqual(f.center, [400, 1010]);
  assert.deepStrictEqual(f.axis, [[500, 1000], [300, 1020]]);
  const g = fr('arm_l', {j: {sl: [500, 1000], el: [700, 1000]}});
  near(g.angle, 0);
});

test('frame belly: vertical axis, center at 65 % neck→root', () => {
  const f = fr('belly', {neck: [500, 800], root: [540, 1800]});
  near(f.angle, Math.atan2(40, 1000));                                     // ось наклонена вправо внизу → поворот против часовой
  near(f.center[0], 500 + 0.65 * 40); near(f.center[1], 800 + 0.65 * 1000);
  assert.deepStrictEqual(f.axis, [[500, 800], [540, 1800]]);
});

test('frame: missing elbow → null for that arm only', () => {
  const kp = {j: {sl: [500, 1000], el: null, sr: [300, 1000], er: [200, 1100]}};
  assert.strictEqual(fr('arm_l', kp), null);
  assert.ok(fr('arm_r', kp));
  assert.strictEqual(fr('shoulders', {j: {sl: [1, 1]}}), null);
  assert.strictEqual(fr('belly', {neck: [1, 1], root: null}), null);
});

test('roi: clipped by the photo, null without frame', () => {
  const kp = {neck: [500, 800], root: [500, 1800], j: {sl: [400, 800], sr: [600, 800]}};
  const roi = (id, k, w, h) => js(`PhotosZones.roi(${JSON.stringify(id)}, ${JSON.stringify(k)}, ${w}, ${h})`);
  const k = 1000 / 1260, hw = 750 * k * 1.1;                                // корпус 1000 px → масштаб 1000/1260, поле 10 %
  const r = roi('belly', kp, 1400, 2000);                                   // центр (500, 1450), ось вертикальна
  assert.strictEqual(r.x, 0); near(r.x + r.w, 500 + hw, 1);                // слева обрезано кадром
  near(r.y, 1450 - 850 * k * 1.1, 1);
  assert.strictEqual(r.y + r.h, 2000);                                      // снизу обрезано краем кадра
  assert.strictEqual(roi('arm_r', kp, 1000, 2000), null);                   // локтя нет
  assert.strictEqual(roi('belly', {neck: null, root: null}, 1000, 2000), null);
  const c = roi('shoulders', kp, 700, 900);
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 700 && c.y + c.h <= 900);
});

test('roi: tilted frame — the area holds all four zone corners mapped into the photo (template x axis → shoulder line)', () => {
  const th = 10 * Math.PI / 180, sl = [2000, 3000], sr = [2000 + 400 * Math.cos(th), 3000 + 400 * Math.sin(th)];
  const kp = {neck: [2200, 2900], root: [2200, 3900], j: {sl, sr}};                 // корпус 1000 px, снимок большой — без обрезки
  const r = js(`PhotosZones.roi("shoulders", ${JSON.stringify(kp)}, 6000, 6000)`);
  const k = 1000 / 1260, c = [(sl[0] + sr[0]) / 2, (sl[1] + sr[1]) / 2], z = {w: 2000, h: 1300, at: [1000, 480]};
  const xs = [], ys = [];
  for (const [dx, dy] of [[-z.at[0], -z.at[1]], [z.w - z.at[0], -z.at[1]], [z.w - z.at[0], z.h - z.at[1]], [-z.at[0], z.h - z.at[1]]]) {
    const ex = dx * k * 1.1, ey = dy * k * 1.1;                                                // ось x шаблона идёт вдоль линии плеч: поворот на +th
    const x = c[0] + Math.cos(th) * ex - Math.sin(th) * ey, y = c[1] + Math.sin(th) * ex + Math.cos(th) * ey;
    xs.push(x); ys.push(y);
    assert.ok(x >= r.x - 1e-6 && x <= r.x + r.w + 1e-6 && y >= r.y - 1e-6 && y <= r.y + r.h + 1e-6, `угол ${x},${y} вне области`);
  }
  near(r.x, Math.min(...xs), 1); near(r.y, Math.min(...ys), 1);                       // область — ровно охват углов (с полем 10 %)
  near(r.x + r.w, Math.max(...xs), 1); near(r.y + r.h, Math.max(...ys), 1);
});

// --- контур маски ---
const contour = (mask, W, H, step) => js(`PhotosZones.maskContour(${JSON.stringify(mask)}, ${W}, ${H}, ${step})`);
const gridMask = (w, h, on) => { const data = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.push(on(x, y) ? 0.9 : 0.1); return {w, h, data}; };

test('stepOf: 0.4 % of the torso; constants exported', () => {
  near(js('PhotosZones.stepOf({neck: [100, 200], root: [100, 1200]})'), 4, 1e-9);
  assert.deepStrictEqual(js('[PhotosZones.CONTRAST_MIN, PhotosZones.SEARCH, PhotosZones.STEP]'), [12, 0.018, 0.004]);
});

test('maskContour: rectangle mask → closed contour along its border, step respected', () => {
  const W = 360, H = 480, step = 5;                                          // клетка маски 6×6 px снимка
  const c = contour(gridMask(60, 80, (x, y) => x >= 10 && x <= 39 && y >= 15 && y <= 64), W, H, step);
  const [l, r, t, b] = [10.5 * 6, 39.5 * 6, 15.5 * 6, 64.5 * 6];            // центры крайних клеток
  const per = 2 * (r - l + b - t);
  assert.ok(Math.abs(c.length - per / step) <= 1, `${c.length} точек на периметр ${per}`);
  for (const [x, y] of c) {
    assert.ok(x >= l - 1e-6 && x <= r + 1e-6 && y >= t - 1e-6 && y <= b + 1e-6, `${x},${y} вне прямоугольника`);
    assert.ok(Math.min(Math.abs(x - l), Math.abs(x - r), Math.abs(y - t), Math.abs(y - b)) < 1e-6, `${x},${y} не на границе`);
  }
  assert.notDeepStrictEqual(c[0], c[c.length - 1]);                         // замкнутый: последняя ≠ первой
  const d = c.map((p, i) => { const q = c[(i + 1) % c.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]); });
  assert.ok(d.every(v => v <= step + 1 && v >= step / Math.SQRT2 - 1e-6), 'шаг по хорде');
  assert.ok(d.filter(v => Math.abs(v - step) > 1).length <= 4, 'шаг ±1 везде, кроме углов');
});

test('maskContour: two blobs → only the larger one; empty mask → []', () => {
  const m = gridMask(50, 40, (x, y) => (x >= 5 && x <= 25 && y >= 5 && y <= 30) || (x >= 35 && x <= 44 && y >= 10 && y <= 15));
  const c = contour(m, 500, 400, 8);                                         // клетка 10×10 px
  assert.ok(c.length > 20);
  assert.ok(c.every(([x, y]) => x >= 55 - 1e-6 && x <= 255 + 1e-6 && y >= 55 - 1e-6 && y <= 305 + 1e-6));
  assert.deepStrictEqual(contour(gridMask(10, 10, () => false), 100, 100, 4), []);
});

// --- уточнение края по снимку: синтетические картинки строятся в контексте страницы (пиксели не гоняем через JSON) ---
/** Расстояние до края эллипса-«тела» (первого порядка), > 0 снаружи. */
function edist(o, x, y) {
  const u = (x - o.cx) / o.a, v = (y - o.cy) / o.b, r = Math.hypot(u, v) || 1e-9;
  return (r - 1) / Math.hypot(u / o.a / r, v / o.b / r);
}
/**
 * Сцена: фон o.bg (по умолчанию 225,222,215), тело — эллипс, край размыт гауссом sig; тень — полоса d0…d1 снаружи; bar — прямоугольник;
 * cloth — одежда на теле: где x ≥ x0 (и x ≤ x1, если есть) и y0 ≤ y ≤ y1, тело цвета c (трусы; цвет стены — щель); band — полоса цвета c шириной w по краю тела изнутри
 * (y 240…360); noise — шум σ по каналам (гаусс, всегда одна и та же последовательность).
 */
function scene(o) {
  const erf = x => { const s = Math.sign(x), t = 1 / (1 + 0.3275911 * Math.abs(x));
    return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); };
  const P = z => 0.5 * (1 + erf(z / Math.SQRT2)), BG = o.bg || [225, 222, 215], body = o.body || [205, 170, 150], sig = o.sig;
  const color = (x, y) => {
    const d = edist(o, x, y), c = BG.slice(), add = (col, al) => { for (let k = 0; k < 3; k++) c[k] += al * (col[k] - BG[k]); };
    const on = (col, al) => { for (let k = 0; k < 3; k++) bc[k] += al * (col[k] - bc[k]); }, bc = body.slice();
    if (o.band) on(o.band.c, P((d + o.band.w) / sig) * (P((y - 240) / sig) - P((y - 360) / sig)));
    if (o.cloth) { const r = o.cloth; on(r.c, (P((x - r.x0) / sig) - (r.x1 == null ? 0 : P((x - r.x1) / sig))) * (P((y - r.y0) / sig) - P((y - r.y1) / sig))); }
    add(bc, P(-d / sig));
    if (o.shadow) add(o.shadow.c, P((d - o.shadow.d0) / sig) - P((d - o.shadow.d1) / sig));
    if (o.bar) { const r = o.bar; add(r.c, (P((x - r.x0) / sig) - P((x - r.x1) / sig)) * (P((y - r.y0) / sig) - P((y - r.y1) / sig))); }
    return c;
  };
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const pix = (x0, y0, w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const c = color(x0 + i + 0.5, y0 + j + 0.5), q = (j * w + i) * 4;
      for (let k = 0; k < 3; k++) data[q + k] = c[k] + (o.noise ? o.noise * gauss() : 0);
      data[q + 3] = 255;
    }
    return {x0, y0, w, h, data};
  };
  // маска — та же фигура грубо (клетка cell px, по умолчанию 6), край сдвинут наружу на grow px
  const mw = Math.round(o.W / (o.cell || 6)), mh = Math.round(o.H / (o.cell || 6)), md = new Float32Array(mw * mh);
  for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) md[j * mw + i] = edist(o, (i + 0.5) * o.W / mw, (j + 0.5) * o.H / mh) <= o.grow ? 1 : 0;
  return {pix, mask: {w: mw, h: mh, data: md}};
}
const KP = {neck: [240, 0], root: [240, 1000]};                              // корпус 1000 px → полоса ±18 px, шаг 4 px
const BASE = {W: 480, H: 600, cx: 240, cy: 300, a: 130, b: 210, sig: 3, grow: 8};
/** Сцена o → {poly — контур маски, out — уточнённые точки} для области снимка r (по умолчанию весь снимок). */
function refine(o, r) {
  const ctx = load('photos_core.js', 'photos_zones.js');
  ctx(`(globalThis.edist = ${edist}, globalThis.scene = ${scene}, 0)`);
  const s = JSON.stringify(Object.assign({}, BASE, o)), q = r || [0, 0, BASE.W, BASE.H];
  return ctx(`(() => { const s = scene(${s}); const poly = PhotosZones.maskContour(s.mask, ${BASE.W}, ${BASE.H}, PhotosZones.stepOf(${JSON.stringify(KP)}));
    return {poly, out: PhotosZones.refineContour(s.pix(${q.join(',')}), poly, ${JSON.stringify(KP)})}; })()`);
}
const truth = (o, p) => Math.abs(edist(Object.assign({}, BASE, o), p.x, p.y));

test('refineContour: blurred edge, mask off by 8 px → refined edge within 0.5 px of the true one', () => {
  const {poly, out} = refine({});
  assert.strictEqual(out.length, poly.length);
  const mask = poly.map(([x, y]) => truth({}, {x, y}));
  assert.ok(Math.max(...mask) > 5, 'маска действительно мимо края');
  const ok = out.filter(p => p.ok === true);
  assert.ok(ok.length >= 0.97 * out.length, `уверенных ${ok.length} из ${out.length}`);
  const err = ok.map(p => truth({}, p));
  assert.ok(Math.max(...err) <= 0.5, `ошибка до ${Math.max(...err).toFixed(2)} px`);
});

test('refineContour: normals on a staircase mask follow the true edge (tangent over ±3 points)', () => {
  const {poly, out} = refine({});
  const o = BASE, ang = [];
  out.forEach((p, i) => {                                                    // сдвиг уточнённой точки идёт вдоль нормали
    const dx = p.x - poly[i][0], dy = p.y - poly[i][1], d = Math.hypot(dx, dy);
    if (p.ok !== true || d < 2) return;
    const u = (p.x - o.cx) / o.a / o.a, v = (p.y - o.cy) / o.b / o.b;      // нормаль эллипса
    ang.push(Math.acos(Math.min(1, Math.abs(dx * u + dy * v) / d / Math.hypot(u, v))) * 180 / Math.PI);
  });
  ang.sort((a, b) => a - b);
  assert.ok(ang.length > 100);
  assert.ok(ang[ang.length >> 1] <= 5 && ang[ang.length - 1] <= 15, `угол: медиана ${ang[ang.length >> 1].toFixed(1)}°, наибольший ${ang[ang.length - 1].toFixed(1)}°`);
});

test('refineContour: shadow strip 15 px outside the body → edge stays on the body', () => {
  const o = {shadow: {c: [200, 198, 192], d0: 15, d1: 25}};
  const {out} = refine(o);
  const ok = out.filter(p => p.ok === true);
  assert.ok(ok.length >= 0.97 * out.length, `уверенных ${ok.length} из ${out.length}`);
  assert.ok(ok.every(p => truth(o, p) <= 0.5), 'край ушёл на тень');
});

test('refineContour: door-frame line just outside a low-contrast body edge (stronger than it) → edge stays on the body', () => {
  // тело светлое (перепад с фоном ~45), за правым краем x 370 — длинная серая линия рамы x 378…382 (перепад ~80)
  const o = {body: [215, 195, 180], bar: {c: [175, 175, 170], x0: 378, x1: 382, y0: 200, y1: 400}};
  const {out} = refine(o);
  const ok = out.filter(p => p.ok === true);
  assert.ok(ok.length >= 0.9 * out.length, `уверенных ${ok.length} из ${out.length}`);
  const bad = ok.filter(p => truth(o, p) > 1);
  assert.strictEqual(bad.length, 0, `на раме: ${bad.slice(0, 3).map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')}`);
});

test('refineContour: darker line on the skin 4 px wide, 11 px inside the edge (jump ~45 % of the edge) → edge stays on the body or ok false', () => {
  // правый край тела x 370 на y 300; полоса на коже x 355…359 (−22 по каналам: перепад ~38 против ~85 у края), y 240…360.
  // Ближе к краю (6 px) полосу сливает с краем размытие σ 3 — там ошибки нет и без проверки
  const o = {bar: {c: [203, 200, 193], x0: 355, x1: 359, y0: 240, y1: 360}};
  const {out} = refine(o);
  const bad = out.filter(p => p.ok === true && truth(o, p) > 1);
  assert.strictEqual(bad.length, 0, `край на полосе: ${bad.slice(0, 3).map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')}`);
  assert.ok(out.filter(p => p.ok === true).length >= 0.9 * out.length);
});

// линия на коже у правого края (x 370 на y 300), y 240…360: [тело, x0, x1, на сколько темнее фона по каналам]
const LIGHT = [215, 195, 180];
const skinLine = (body, x0, x1, d) => Object.assign(body ? {body} : {}, {bar: {c: [225 - d, 222 - d, 215 - d], x0, x1, y0: 240, y1: 360}});
const offLine = (o, tol) => refine(o).out.filter(p => p.ok === true && truth(o, p) > tol);

// батарея сцен у правого края тела (x 370 на y 300; по ревью задачи 8): рамы двери за телом на разном зазоре, тень вплотную к телу,
// линии на коже, светлая кожа на белой стене; тёмный и серый фон, шум, тёмная одежда, тонкие линии, кадр сразу за телом.
// Край — на теле (≤ 1.5 px; сцена B — ≤ 2.5) или неуверенно; уверенных — не меньше половины. o.r — область снимка (иначе RIGHT)
const W = [225, 222, 215], WHITE = [246, 245, 242], dk = (c, d) => c.map(x => x - d);
const BATTERY = (() => {
  const list = [['plain', {}], ['light body', {body: LIGHT}], ['light skin, white wall', {body: [228, 205, 190], bg: [246, 245, 242]}]];
  for (const [fn, fc] of [['light frame', [175, 175, 170]], ['dark frame', [120, 120, 115]]]) for (const [bn, body] of [['light', LIGHT], ['default', null]])
    for (const gap of [2, 4, 6, 8, 10]) list.push([`${fn}, ${bn} body, gap ${gap}`, Object.assign(body ? {body} : {}, {bar: {c: fc, x0: 370 + gap, x1: 374 + gap, y0: 200, y1: 400}})]);
  for (const d of [30, 40, 50]) for (const w of [8, 12]) for (const d0 of [0, 2]) list.push([`contact shadow −${d}, ${w} px, gap ${d0}`, {shadow: {c: dk(W, d), d0, d1: d0 + w}}]);
  for (const [n, body, x0, x1, d] of [['A', LIGHT, 358, 364, 40], ['B', LIGHT, 356, 362, 30], ['C', LIGHT, 361, 365, 40], ['D3', null, 362, 365, 40],
    ['D4', null, 361, 365, 40], ['10 px inside, light', LIGHT, 354, 360, 40], ['10 px inside, default', null, 354, 360, 60]])
    list.push([`line on skin ${n}`, skinLine(body, x0, x1, d), n === 'B' ? 2.5 : 1.5]);
  // тёмный и серый фон: размытие смешивает RGB линейно, цветность — нет (середина по цветности уезжала наружу на 1.3…5.7 px)
  for (const [bn, bg] of [['mid-grey', [90, 90, 92]], ['dark', [25, 25, 28]], ['near-black', [6, 6, 8]]]) for (const [b2, body] of [['default', null], ['light', LIGHT]])
    for (const sig of [3, 1.5]) list.push([`${bn} background, ${b2} body, σ ${sig}`, Object.assign(body ? {body} : {}, {bg, sig})]);
  // шум по каналам (у почти чёрного цветность — шум ~1/(r + g + b): без приглушения DARK фон рвётся, край уезжает наружу)
  for (const [n, o] of [['light wall', {}], ['light skin, white wall', {body: [228, 205, 190], bg: [246, 245, 242]}], ['mid-grey', {bg: [90, 90, 92]}],
    ['dark', {bg: [25, 25, 28]}], ['dark', {bg: [25, 25, 28]}, 8], ['near-black', {bg: [6, 6, 8]}, 3], ['near-black', {bg: [6, 6, 8]}, 6]].map(([n, o, z]) => [n, Object.assign(o, {noise: z || 4})]))
    list.push([`${n} background, noise ${o.noise}`, o]);
  // тёмные трусы ниже пояса (y ≥ 300): у края — тёмное на светлой стене
  for (const [cn, c] of [['black', [25, 25, 30]], ['navy', [35, 40, 70]], ['dark grey', [70, 70, 72]]]) for (const noise of [0, 3])
    list.push([`${cn} briefs below the waist, noise ${noise}`, {cloth: {c, x0: -1e4, y0: 300, y1: 1e4}, noise}]);
  // одежда без оттенка на серой стене: тело и фон различаются только яркостью — положение по полному RGB, не по оттенку
  for (const [cn, c] of [['neutral black', [30, 30, 30]], ['near-neutral grey', [72, 70, 70]], ['near-neutral black', [31, 30, 30]]]) for (const noise of [0, 3])
    list.push([`${cn} clothing, neutral wall, noise ${noise}`, {body: c, bg: [230, 230, 230], noise}]);
  // тонкая тёмная линия на коже (σ 1) и щель цвета стены 2–2.5 px в 6 px от края (σ 0.7–1): фон не дольше RUN — не край
  for (const [x0, x1, d] of [[362, 363, 60], [362, 364, 60], [360, 362, 80], [364, 365, 80], [365, 366, 50]])
    list.push([`thin line ${x0}–${x1} −${d} on the skin, σ 1`, {sig: 1, body: LIGHT, bar: {c: dk(W, d), x0, x1, y0: 240, y1: 360}}]);
  for (const [w, sig] of [[2, 0.7], [2.5, 0.7], [2.5, 1]]) list.push([`wall-coloured slit ${w} px, 6 px inside, σ ${sig}`, {sig, cloth: {c: W, x0: 364 - w, x1: 364, y0: 270, y1: 330}}]);
  // бледная кожа на белой стене, оттенка в перепаде мало (0.24, 0.22): светлая рама за телом, тень вплотную с шумом —
  // край по-прежнему по оттенку (тень и рама серые), без скачка на полный RGB
  for (const body of [[226, 214, 204], [222, 210, 200]]) {
    for (const gap of [2, 4]) list.push([`pale skin ${body}, light frame, gap ${gap}`, {body, bg: WHITE, bar: {c: [200, 200, 196], x0: 370 + gap, x1: 374 + gap, y0: 200, y1: 400}}]);
    list.push([`pale skin ${body}, contact shadow −20, noise 3`, {body, bg: WHITE, shadow: {c: dk(WHITE, 20), d0: 0, d1: 8}, noise: 3}]);
  }
  // кадр кончается в 32 px за краем: фон за полосой — у части точек вне снимка, берётся у соседей
  list.push(['photo ends 32 px past the edge', {r: [300, 170, 110, 260]}]);
  return list;
})();
// тело и фон не различить → ни одной уверенной точки: тело ≈ фон (CONTRAST_MIN, SEP), лёгкий оттенок с шумом (перепад < CONTRAST_MIN),
// серая одежда с тенью вплотную (признаки тела и фона ближе SEP: тень ближе к одежде, чем к стене)
const UNSURE = [['body ≈ background', {body: [228, 224, 218]}], ['body ≈ background, darker', {body: [219, 216, 212]}],
  ['faint tint +5, noise 3', {body: [230, 220, 212], noise: 3}], ['faint green tint, noise 3', {body: [222, 226, 213], noise: 3}],
  ['grey shirt −25, contact shadow −30', {body: dk(W, 25), shadow: {c: dk(W, 30), d0: 0, d1: 8}}],
  ['grey shirt −30, contact shadow −35', {body: dk(W, 30), shadow: {c: dk(W, 35), d0: 0, d1: 8}}]];
const RIGHT = [300, 170, 180, 260];                                         // считаем только правый край (быстрее): рамы, тени, линии — там

test('refineContour: scene battery — edge on the body (≤ 1.5 px) or ok false; indistinguishable → no confident point', () => {
  const fails = [];
  for (const [name, o, tol = 1.5] of BATTERY) {
    const {out} = refine(o, o.r || RIGHT), ok = out.filter(p => p.ok === true), err = ok.map(p => truth(o, p)), max = Math.max(0, ...err);
    const seen = out.filter(p => p.ok !== null).length;
    if (max > tol || ok.length < 0.5 * seen) fails.push(`${name}: уверенных ${ok.length}/${seen}, ошибка до ${max.toFixed(1)} px`);
  }
  for (const [name, o] of UNSURE) {
    const n = refine(o, RIGHT).out.filter(p => p.ok === true).length;
    if (n) fails.push(`${name}: уверенных ${n}`);
  }
  assert.deepStrictEqual(fails, []);
});

test('refineContour: hue share of the body changes a little → the edge does not jump (grey weight is a ramp, not a step)', () => {
  // доля оттенка в перепаде «тело − стена» 0.242 / 0.251 / 0.267 — по соседству на одном контуре; рама и тень вплотную
  for (const extra of [{bar: {c: [200, 200, 196], x0: 372, x1: 376, y0: 200, y1: 400}}, {shadow: {c: dk(WHITE, 30), d0: 0, d1: 8}}]) {
    const outs = [[226, 214, 204], [226, 214, 203], [227, 214, 203]].map(body => refine(Object.assign({body, bg: WHITE}, extra), RIGHT).out);
    for (let k = 1; k < outs.length; k++) outs[k].forEach((p, i) => {
      const q = outs[k - 1][i];
      if (p.ok === true && q.ok === true) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) <= 0.5, `${JSON.stringify(extra).slice(2, 7)}, точка ${i}: скачок ${Math.hypot(p.x - q.x, p.y - q.y).toFixed(2)} px`);
    });
  }
  // и через сам переход от полного RGB к оттенку (доля 0.03…0.25) на простом крае
  const outs = [[216, 214, 210], [218, 214, 208], [220, 214, 206], [222, 214, 205], [224, 214, 204], [226, 214, 203]].map(body => refine({body, bg: WHITE}, RIGHT).out);
  for (let k = 1; k < outs.length; k++) outs[k].forEach((p, i) => {
    const q = outs[k - 1][i];
    if (p.ok === true && q.ok === true) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) <= 0.5, `тело ${k}, точка ${i}: скачок ${Math.hypot(p.x - q.x, p.y - q.y).toFixed(2)} px`);
  });
});

// Известные ограничения (docs/06): закреплено, как есть сейчас, — край уходит не дальше указанного. Стало лучше — сцену в батарею.
// · предмет вплотную, похожий на кожу оттенком (полотенце, сумка, деревянная рама при зазоре ≤ 4 px): для «тело или фон» он — тело;
// · тёмная полоса по краю изнутри (чёрные трусы с вертикальной границей у края, тёмная кромка одежды): то же, что тёмная дверь или рама
//   вплотную к телу — проверка «тёмное у края → неуверенно» снимала замер с рук у тёмной двери (без замера спереди 13 → 35 %);
// · серая одежда (без оттенка) и тень вплотную темнее неё: тень ближе к одежде, чем к стене.
const LIMITS = (() => {
  const list = [];
  for (const [n, c, w, max] of [['red towel', [190, 70, 60], 8, 12], ['red towel', [190, 70, 60], 12, 16], ['brown bag', [120, 80, 55], 8, 9.5], ['brown bag', [120, 80, 55], 12, 13.5],
    ['beige bag', [190, 160, 120], 8, 10], ['beige bag', [190, 160, 120], 12, 14], ['skin-like towel', [215, 180, 160], 8, 9], ['skin-like towel', [215, 180, 160], 12, 13]])
    list.push([`${n} touching, ${w} px`, {shadow: {c, d0: 0, d1: w}}, max]);
  for (const [n, c, body, gap, max] of [['wood', [170, 120, 80], null, 2, 12], ['wood', [170, 120, 80], null, 4, 12], ['wood', [170, 120, 80], LIGHT, 4, 15],
    ['dark wood', [120, 80, 50], null, 4, 10], ['dark wood', [120, 80, 50], LIGHT, 6, 13.5], ['beige', [200, 175, 140], LIGHT, 4, 12]])
    list.push([`${n} frame, ${body ? 'light' : 'default'} body, gap ${gap}`, Object.assign(body ? {body} : {}, {bar: {c, x0: 370 + gap, x1: 374 + gap, y0: 200, y1: 400}}), max]);
  for (const [n, c, w, max] of [['black', [25, 25, 30], 8, 10], ['black', [25, 25, 30], 12, 14], ['navy', [35, 40, 70], 8, 11]])
    list.push([`${n} band ${w} px along the edge`, {band: {c, w}}, max]);
  for (const [x0, max] of [[358, 14], [362, 10]]) list.push([`black briefs from x ${x0} to the edge`, {cloth: {c: [25, 25, 30], x0, y0: 240, y1: 360}}, max]);
  list.push(['grey shirt −40, contact shadow −60', {body: dk(W, 40), shadow: {c: dk(W, 60), d0: 0, d1: 8}}, 10.5]);
  // бледная кожа на белой стене с шумом: оттенка в перепаде мало (10–13 единиц), положение по оттенку шумит (полный RGB тише,
  // но с ним рама и тень вплотную уводят край — это важнее); одежда с едва заметным оттенком (доля 0.13) и светлая рама вплотную
  for (const [body, noise, max] of [[[222, 210, 200], 4, 2.5], [[238, 228, 220], 3, 2.5], [[240, 232, 225], 4, 3.5]])
    list.push([`pale skin ${body}, white wall, noise ${noise}`, {body, bg: WHITE, noise}, max]);
  list.push(['greyish body (hue share 0.13), light frame, gap 2', {body: [220, 214, 206], bg: WHITE, bar: {c: [200, 200, 196], x0: 372, x1: 376, y0: 200, y1: 400}}, 2.5]);
  return list;
})();

test('refineContour: known limitations — confident edge never runs past the recorded bound (touching objects, dark band at the edge)', () => {
  const fails = [];
  for (const [name, o, bound] of LIMITS) {
    const ok = refine(o, RIGHT).out.filter(p => p.ok === true), max = Math.max(0, ...ok.map(p => truth(o, p)));
    if (max > bound) fails.push(`${name}: ошибка до ${max.toFixed(1)} > ${bound} px`);
  }
  assert.deepStrictEqual(fails, []);
});

test('refineContour: body colour ≈ background (contrast < CONTRAST_MIN) → ok false', () => {
  // перепад «тело ↔ фон» 4.7 и 9 единиц RGB < 12 (в 4–8 px от размытого σ 3 края видно ~0.9 перепада); в других тестах — 85.6
  for (const body of [[228, 224, 218], [219, 216, 212]]) {
    const {poly, out} = refine({body});
    assert.ok(out.every(p => p.ok === false), `${body}: есть уверенные`);
    out.forEach((p, i) => { assert.strictEqual(p.x, poly[i][0]); assert.strictEqual(p.y, poly[i][1]); });  // неуверенная — как была
  }
});

test('refineContour: one spike (body-coloured, 12 px out, 12 px tall — a finger) → outlier marked, replaced by neighbours', () => {
  const o = {sig: 1, bar: {c: [205, 170, 150], x0: 370, x1: 382, y0: 295, y1: 305}};   // правый край тела x = 370 на y = 300; выступ цвета тела до x 382
  const {poly, out} = refine(o);
  const hit = (p, i) => Math.abs(poly[i][1] - 300) < 4 && poly[i][0] > 300;  // профили, задевающие косяк
  assert.ok(out.filter(hit).length >= 1);
  out.forEach((p, i) => {
    const moved = p.ok === false && (p.x !== poly[i][0] || p.y !== poly[i][1]);   // выброс заменён медианой соседей
    if (hit(p, i)) assert.ok(moved, `точка ${i} (${poly[i]}): не выброс`);
    if (moved) assert.ok(Math.abs(poly[i][1] - 300) <= 6 && poly[i][0] > 300, `точка ${i} (${poly[i]}): выброс вне выступа`);
    if (moved) assert.ok(truth(o, p) <= 1, `замена ${p.x},${p.y} не по соседям`);
  });
});

test('refineContour: coarse mask (16 px cells) + body-coloured spike → outliers replaced along the smoothed contour, not the staircase', () => {
  const o = {cell: 16, sig: 1, bar: {c: [205, 170, 150], x0: 370, x1: 382, y0: 294, y1: 306}};
  const {poly, out} = refine(o);
  const moved = out.filter((p, i) => p.ok === false && (p.x !== poly[i][0] || p.y !== poly[i][1]));
  assert.ok(moved.length >= 1, 'косяк не помечен');
  for (const p of moved) assert.ok(truth(o, p) <= 2, `замена ${p.x.toFixed(1)},${p.y.toFixed(1)} в ${truth(o, p).toFixed(2)} px от края`);
  const ok = out.filter(p => p.ok === true);
  assert.ok(ok.length >= 0.9 * out.length, `уверенных ${ok.length} из ${out.length}`);
  for (const p of ok) assert.ok(truth(o, p) <= 1, `${p.x.toFixed(1)},${p.y.toFixed(1)} в ${truth(o, p).toFixed(2)} px от края`);
});

test('refineContour: body-coloured spike under blur σ 3 → replaced from neighbours within the blurred silhouette (≤ 3.5 px), fix true', () => {
  // при σ 3 выступ 12 px высотой размыт и по y: на 1 px за его концом в снимке ещё 0.37 цвета выступа, середина силуэта (α = ½)
  // там на 3.4 px снаружи эллипса. Соседи выброса стоят на этом размытом силуэте — замена по ним не дальше 3.5 px; дальше 10 px
  // от выступа по y — край тела, ≤ 1 px
  for (const o of [{sig: 3, bar: {c: [205, 170, 150], x0: 370, x1: 382, y0: 295, y1: 305}}, {cell: 16, sig: 3, bar: {c: [205, 170, 150], x0: 370, x1: 382, y0: 294, y1: 306}}]) {
    const {poly, out} = refine(o);
    const moved = out.filter((p, i) => p.ok === false && (p.x !== poly[i][0] || p.y !== poly[i][1]));
    assert.ok(moved.length >= 1, 'выступ не помечен');
    for (const p of moved) { assert.strictEqual(p.fix, true); assert.ok(truth(o, p) <= 3.5, `замена ${p.x.toFixed(1)},${p.y.toFixed(1)} в ${truth(o, p).toFixed(2)} px`); }
    for (const p of out.filter(p => p.ok === true && p.x > 300))
      assert.ok(truth(o, p) <= (Math.abs(p.y - 300) <= 16 ? 3.5 : 1), `${p.x.toFixed(1)},${p.y.toFixed(1)} в ${truth(o, p).toFixed(2)} px от края`);
  }
});

test('refineContour: outlier replaced from a majority of confident neighbours → fix true; weak contrast → no fix', () => {
  const o = {cell: 16, sig: 1, bar: {c: [205, 170, 150], x0: 370, x1: 382, y0: 294, y1: 306}};
  const {poly, out} = refine(o);
  const moved = out.filter((p, i) => p.ok === false && (p.x !== poly[i][0] || p.y !== poly[i][1]));
  assert.ok(moved.length >= 1);
  for (const p of moved) assert.strictEqual(p.fix, true);
  assert.ok(out.filter(p => p.ok === true).every(p => !p.fix));
  assert.ok(refine({body: [228, 224, 218]}).out.every(p => p.ok === false && !p.fix));
});

test('refineContour: points outside pix untouched, ok null', () => {
  const r = [240, 60, 240, 480];                                             // правая половина снимка, со сдвигом начала
  const {poly, out} = refine({}, r);
  const R = 26.5;                                                            // полоса поиска 18 + запас на перепад 8 + полпикселя
  let inside = 0;
  out.forEach((p, i) => {
    const [x, y] = poly[i];
    if (x < r[0] || y < r[1] || y > r[1] + r[3]) { assert.strictEqual(p.ok, null); assert.strictEqual(p.x, x); assert.strictEqual(p.y, y); }
    if (x > r[0] + R && y > r[1] + R && y < r[1] + r[3] - R) { assert.notStrictEqual(p.ok, null); if (p.ok) { inside++; assert.ok(truth({}, p) <= 0.5); } }
  });
  assert.ok(inside > 100, `уточнено ${inside}`);                             // сдвиг начала pix учтён: края точные
});

// --- макушка и подошвы: тот же поиск края по одной точке вдоль вертикали (эллипс BASE: макушка y 90, низ y 510, x 240) ---
/** refinePoint по сцене o: точка pt, направление dir, область снимка r (по умолчанию весь снимок; 'box' — pointBox вокруг pt). */
function refinePt(o, pt, dir, r) {
  const ctx = load('photos_core.js', 'photos_zones.js');
  ctx(`(globalThis.edist = ${edist}, globalThis.scene = ${scene}, 0)`);
  const s = JSON.stringify(Object.assign({}, BASE, o));
  const q = r === 'box' ? `(b => [b.x, b.y, b.w, b.h])(PhotosZones.pointBox(${J(pt)}, ${J(KP)}, ${BASE.W}, ${BASE.H}))` : J(r || [0, 0, BASE.W, BASE.H]);
  return ctx(`(() => { const s = scene(${s}), q = ${q}; return PhotosZones.refinePoint(s.pix(...q), ${J(pt)}, ${J(dir)}, ${J(KP)}); })()`);
}
const TO_UP = [0, -1], TO_DOWN = [0, 1];

test('refinePoint: crown off by 10 px on a blurred head edge → within 0.5 px', () => {
  for (const y of [80, 100]) {                                               // маска выше и ниже края
    const r = refinePt({}, [240, y], TO_UP);
    assert.strictEqual(r.ok, true, `y ${y}`);
    assert.strictEqual(r.pt[0], 240);                                        // только по вертикали
    assert.ok(Math.abs(r.pt[1] - 90) <= 0.5, `y ${y} → ${r.pt[1]}`);
  }
});

test('refinePoint: dark hair on a light wall → crown on the hair edge (body colour from the hair just inside)', () => {
  // волосы — верх эллипса до y 140 (тёмно-каштановые, почти без оттенка), стена светлая и белая; шум 3
  for (const bg of [[225, 222, 215], [246, 245, 242]]) for (const noise of [0, 3]) {
    const r = refinePt({bg, noise, cloth: {c: [45, 35, 30], x0: -1e4, y0: -1e4, y1: 140}}, [240, 100], TO_UP);
    assert.strictEqual(r.ok, true, `${bg} шум ${noise}`);
    assert.ok(Math.abs(r.pt[1] - 90) <= 0.5, `${bg} шум ${noise} → ${r.pt[1]}`);
  }
});

test('refinePoint: soles on a grey floor, mask 8 px inside → within 0.5 px', () => {
  const r = refinePt({bg: [150, 148, 145]}, [240, 502], TO_DOWN);
  assert.strictEqual(r.ok, true);
  assert.ok(Math.abs(r.pt[1] - 510) <= 0.5, `→ ${r.pt[1]}`);
});

test('refinePoint: no contrast → unchanged, ok false', () => {
  for (const [body, pt, dir] of [[[228, 224, 218], [240, 82], TO_UP], [[219, 216, 212], [240, 502], TO_DOWN]]) {
    const r = refinePt({body}, pt, dir);
    assert.strictEqual(r.ok, false, `${body}`);
    assert.deepStrictEqual(r.pt, pt);
  }
  const r = refinePt({bg: [205, 172, 148]}, [240, 502], TO_DOWN);               // пол цвета стоп (дерево ≈ кожа)
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.pt, [240, 502]);
});

test('refinePoint: never moves farther than the search band; profile outside pix → unchanged, ok false', () => {
  const R = 18;                                                              // полоса ±0.018 · корпус 1000 px
  for (const y of [40, 60, 70, 110, 120, 140]) {
    const r = refinePt({}, [240, y], TO_UP);
    assert.ok(Math.abs(r.pt[1] - y) <= R + 1e-9, `y ${y} → ${r.pt[1]}`);
    if (Math.abs(y - 90) > R) assert.strictEqual(r.ok, false, `y ${y}: края в полосе нет`);
  }
  const r = refinePt({}, [240, 80], TO_UP, [200, 60, 80, 60]);                  // pix не вмещает фон за полосой
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.pt, [240, 80]);
});

test('pointBox: the small area around the point holds the whole profile — same result as on the whole photo', () => {
  for (const [o, pt, dir] of [[{}, [240, 80], TO_UP], [{bg: [150, 148, 145]}, [240, 502], TO_DOWN], [{cloth: {c: [45, 35, 30], x0: -1e4, y0: -1e4, y1: 140}}, [240, 100], TO_UP]]) {   // без шума: шум сцены зависит от порядка пикселей
    const a = refinePt(o, pt, dir), b = refinePt(o, pt, dir, 'box');
    assert.strictEqual(b.ok, a.ok); assert.ok(Math.abs(a.pt[1] - b.pt[1]) < 1e-9, `${a.pt} ≠ ${b.pt}`);
  }
  const b = js(`PhotosZones.pointBox([240, 80], ${J(KP)}, 480, 600)`);
  assert.ok(b.w <= 140 && b.h <= 140, J(b));                                // не весь снимок
  const c = js(`PhotosZones.pointBox([5, 590], ${J(KP)}, 480, 600)`);        // у края снимка — обрезана им
  assert.ok(c.x === 0 && c.y + c.h === 600 && Number.isInteger(c.w) && Number.isInteger(c.y), J(c));
});

// ── замеры, матрица вырезки, упрощение контура ──
const dense = (poly, step = 4) => {                                         // замкнутый многоугольник → точки {x, y, ok} с шагом ≈ step
  const out = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push({x: a[0] + (b[0] - a[0]) * k / n, y: a[1] + (b[1] - a[1]) * k / n, ok: true});
  });
  return out;
};
const spin = (p, a, c) => [c[0] + Math.cos(a) * (p[0] - c[0]) - Math.sin(a) * (p[1] - c[1]), c[1] + Math.sin(a) * (p[0] - c[0]) + Math.cos(a) * (p[1] - c[1])];
const meas = (id, pts, kp) => js(`PhotosZones.measure(${JSON.stringify(id)}, ${JSON.stringify(pts)}, ${JSON.stringify(kp)}, PhotosZones.roi(${JSON.stringify(id)}, ${JSON.stringify(kp)}, ${kp.w}, ${kp.h}))`);
// торс 400 px (x 300…700, y 100…1000) с руками по 60 px (x 240…300 и 700…760, y 300…700)
const BODY = [[300, 100], [700, 100], [700, 300], [760, 300], [760, 700], [700, 700], [700, 1000], [300, 1000], [300, 700], [240, 700], [240, 300], [300, 300]];
const KPS = {w: 1000, h: 1200, neck: [500, 100], root: [500, 1000], j: {sl: [270, 310], sr: [730, 310]}};

test('measure shoulders: torso 400 px wide with arms → band row width = 520 px', () => {
  const m = meas('shoulders', dense(BODY), KPS);
  assert.strictEqual(m.why, null);
  near(m.v, 520, 0.5);
});

test('measure shoulders: same figure tilted 3° → same width ± 1 px', () => {
  const a = 3 * Math.PI / 180, c = [500, 600], R = p => spin(p, a, c);
  const kp = {w: 1000, h: 1200, neck: R(KPS.neck), root: R(KPS.root), j: {sl: R(KPS.j.sl), sr: R(KPS.j.sr)}};
  const m = meas('shoulders', dense(BODY.map(R)), kp);
  assert.strictEqual(m.why, null);
  near(m.v, 520, 1);
});

test('measure arm: humerus at 20°, arm 110 px thick → 110 ± 1', () => {
  const a = 20 * Math.PI / 180, S = [400, 400], R = p => spin(p, a, S);
  const arm = [[350, 345], [750, 345], [750, 455], [350, 455]].map(R);      // вдоль плеча −50…350, толщина 110
  const kp = {w: 1000, h: 1200, neck: [500, 200], root: [500, 1100], j: {sr: S, er: R([700, 400])}};
  const m = meas('arm_r', dense(arm), kp);
  assert.strictEqual(m.why, null);
  near(m.v, 110, 1);
});

test('measure belly: torso depth 300 px; wrist in front at belly level → those rows skipped, still 300 ± 1', () => {
  const poly = [[350, 100], [650, 100], [650, 660], [760, 660], [760, 740], [650, 740], [650, 1000], [350, 1000]];
  const kp = {w: 1000, h: 1200, neck: [500, 100], root: [500, 1000], j: {wl: [700, 700]}};
  const m = meas('belly', dense(poly), kp);
  assert.strictEqual(m.why, null);
  near(m.v, 300, 1);
});

// корпус сбоку: спина x 350, перед наклонный x 650 + 0.2·(y − 450) на y 450…850 → толщина 300 + 0.2·(y − 450); полоса живота —
// y 550…802 (0.50…0.78 шея–таз): средняя 300 + 0.2·226 = 345.2 (полоса сдвинется — среднее тоже); выше — грудь, ниже — ягодицы
const SIDE_BODY = [[300, 100], [650, 100], [650, 450], [730, 850], [730, 1000], [250, 1000], [250, 850], [350, 850], [350, 450], [300, 450]];
const SIDE_KP = {w: 1000, h: 1200, neck: [500, 100], root: [500, 1000], j: {}};
const SIDE_V = 300 + 0.2 * (676 - 450);
const weakFront = (...ys) => dense(SIDE_BODY, 2).map(p => Object.assign(p, p.x > 500 && ys.some(([a, b]) => p.y >= a && p.y <= b) ? {ok: false} : {}));

test('measure belly: mean depth over exactly 0.50…0.78 neck→root (sloped front pins both bounds) — chest and glutes do not count', () => {
  const m = meas('belly', dense(SIDE_BODY, 2), SIDE_KP);
  assert.strictEqual(m.why, null);
  near(m.v, SIDE_V, 0.5);
});

test('measure belly: steps at and inside both bounds — the band is exactly 0.50…0.78 (wider or narrower changes the mean)', () => {
  // толщина: 360 на 0.45…0.50 и 0.78…0.83, 320 на 0.50…0.55 и 0.73…0.78, 300 в середине (ступеньки на полпикселя от строк)
  const steps = [[100, 300], [504.5, 360], [549.5, 320], [594.5, 300], [757.5, 320], [802.5, 360], [847.5, 300], [1000, 300]];
  const front = [];
  for (let i = 0; i + 1 < steps.length; i++) front.push([350 + steps[i][1], steps[i][0]], [350 + steps[i][1], steps[i + 1][0]]);
  const poly = [...front, [350, 1000], [350, 100]];
  const depth = y => { let d = 300; for (const [y0, v] of steps) if (y > y0) d = v; return d; };
  let sum = 0, n = 0;
  for (let y = 550; y <= 802; y++) { sum += depth(y); n++; }
  const m = meas('belly', dense(poly, 2), SIDE_KP);
  assert.strictEqual(m.why, null);
  near(m.v, sum / n, 0.5);
});

test('measure belly: uncertain front edge on 10 % of the band → those rows interpolated from confident neighbours, mean unchanged', () => {
  const m = meas('belly', weakFront([600, 625]), SIDE_KP);
  assert.strictEqual(m.why, null);
  near(m.v, SIDE_V, 0.5);
});

test('measure belly: uncertain run longer than 15 % of the band, or > 25 % of rows in short runs → "край"', () => {
  assert.deepStrictEqual(meas('belly', weakFront([600, 651]), SIDE_KP), {v: null, why: 'край'});
  assert.deepStrictEqual(meas('belly', weakFront([560, 585], [610, 635], [660, 685], [710, 735]), SIDE_KP), {v: null, why: 'край'});
});

test('measure: extreme point on ok:false edge → v null, why "край"', () => {
  const pts = dense(BODY).map(p => Object.assign(p, {ok: p.x !== 240}));
  assert.deepStrictEqual(meas('shoulders', pts, KPS), {v: null, why: 'край'});
});

test('measure: extreme point replaced from its neighbours (ok false, fix) → measured, not "край"', () => {
  const pts = dense(BODY).map(p => Object.assign(p, p.x === 240 ? {ok: false, fix: true} : {}));
  const m = meas('shoulders', pts, KPS);
  assert.strictEqual(m.why, null);
  near(m.v, 520, 0.5);
});

test('measure: point outside the examined area (ok null) → "обрезано", checked before "край"', () => {
  const pts = dense(BODY).map(p => Object.assign(p, {ok: p.x === 240 ? false : p.x === 760 ? null : true}));
  assert.deepStrictEqual(meas('shoulders', pts, KPS), {v: null, why: 'обрезано'});
});

test('measure: band leaves the photo (elbow at the bottom edge) → v null, why "обрезано"', () => {
  const poly = [[345, 950], [455, 950], [455, 1199], [345, 1199]];         // рука вниз, локоть далеко за нижним краем, контур обрезан кадром
  const kp = {w: 1000, h: 1200, neck: [500, 200], root: [500, 1100], j: {sr: [400, 1000], er: [400, 1400]}};
  assert.deepStrictEqual(meas('arm_r', dense(poly), kp), {v: null, why: 'обрезано'});
});

test('measure: contour touching the photo border inside the band → "обрезано"', () => {
  const pts = dense(BODY.map(([x, y]) => [x === 240 ? 1 : x, y]));         // левая рука у самого края кадра
  assert.strictEqual(meas('shoulders', pts, KPS).why, 'обрезано');
});

test('cropMatrix: shoulder centre lands at ZONES.shoulders.at, shoulder line horizontal, scale s', () => {
  const kp = {j: {sl: [400, 1000], sr: [600, 1040]}}, s = 0.8;
  const m = js(`PhotosZones.cropMatrix("shoulders", ${JSON.stringify(kp)}, ${s})`), at = js('PhotosZones.ZONES.shoulders.at');
  const ap = p => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  const c = ap([500, 1020]), l = ap(kp.j.sl), r = ap(kp.j.sr);
  near(c[0], at[0], 1e-6); near(c[1], at[1], 1e-6);
  near(l[1], r[1], 1e-6);
  near(Math.hypot(r[0] - l[0], r[1] - l[1]), s * Math.hypot(200, 40), 1e-6);
  assert.ok(r[0] > l[0]);
});

test('simplify: closed contour keeps corners, drops collinear points', () => {
  const sq = dense([[0, 0], [100, 0], [100, 100], [0, 100]], 5);
  const out = js(`PhotosZones.simplify(${JSON.stringify(sq)}, 1.5)`);
  assert.strictEqual(out.length, 4);
});

test('contourInCrop: ≤ 400 points, gaps marked -1, -1', () => {
  const m = [1, 0, 0, 1, 0, 0];
  const circle = Array.from({length: 3000}, (_, i) => [450 + 400 * Math.cos(i / 3000 * 2 * Math.PI), 200 + 400 * Math.sin(i / 3000 * 2 * Math.PI)]);
  const out = js(`PhotosZones.contourInCrop(${JSON.stringify(circle)}, ${JSON.stringify(m)}, 400, 400)`);
  assert.ok(out.length % 2 === 0 && out.length / 2 <= 400);
  assert.ok(out.every(Number.isInteger));
  let gaps = 0, real = 0;
  for (let i = 0; i < out.length; i += 2) { if (out[i] === -1 && out[i + 1] === -1) gaps++; else { real++; assert.ok(out[i] >= -20 && out[i] <= 420 && out[i + 1] >= -20 && out[i + 1] <= 420); } }
  assert.ok(gaps >= 1 && real > 10);
  const inside = js(`PhotosZones.contourInCrop(${JSON.stringify(circle.map(p => [p[0] / 5 + 100, p[1] / 5 + 100]))}, ${JSON.stringify(m)}, 400, 400)`);
  assert.ok(inside.length / 2 <= 400 && !inside.includes(-1));
});

// ── полосы замера: сужающиеся контуры, где верна только своя полоса и своё «среднее 5 наибольших» ──
test('measure shoulders: band 0.05…0.20·torso below the shoulder line (y 355…490); v = mean row width, wider arms below do not count', () => {
  const half = y => y <= 450 ? 200 + (y - 310) : 340 - (y - 450) * 140 / 130;       // пик ширины у y 450; ниже y 590 — руки шире (400)
  const R = [[250, 150], [250, 400], [309, 400], [309, 200], [310, 200], [450, 340], [580, 200], [590, 200], [590, 400], [700, 400], [700, 150], [1000, 150]];
  const poly = [[350, 100], [650, 100], ...R.map(([y, h]) => [500 + h, y]), ...R.slice().reverse().map(([y, h]) => [500 - h, y])];  // голова сверху
  const w = []; for (let y = 355; y <= 490; y++) w.push(2 * half(y));
  const exp = w.reduce((a, b) => a + b) / w.length;
  const m = meas('shoulders', dense(poly), KPS);
  assert.strictEqual(m.why, null);
  near(m.v, exp, 0.5);
});

test('measure arm: thickness grows along the humerus → v = 5 sections around the 80th percentile of width (u ≈ 195)', () => {
  const a = 20 * Math.PI / 180, S = [400, 400], R = p => spin(p, a, S), th = u => 60 + 0.8 * u;
  const top = [], bot = [];
  for (let u = -50; u <= 350; u += 10) { top.push([400 + u, 400 - th(u) / 2]); bot.unshift([400 + u, 400 + th(u) / 2]); }
  const kp = {w: 1000, h: 1200, neck: [500, 200], root: [500, 1100], j: {sr: S, er: R([701, 400])}};
  const m = meas('arm_r', dense(top.concat(bot).map(R), 2), kp);                    // плечо–локоть 301 px: сечения u = 75.25 … 225.25
  assert.strictEqual(m.why, null);
  near(m.v, th(195.25), 0.5);                                                         // 151 сечение: 80-й процентиль — 30-е от широкого
});

// рука по оси x: плечо (400, 400), локоть (700, 400), толщина 100 (y 350…450) → полоса сечений x 475…625
const ARM_KP = {w: 1000, h: 1200, neck: [200, 200], root: [200, 1100], j: {sr: [400, 400], er: [700, 400]}};

test('measure arm: forearm rising inside the band (elbow end) → section through the forearm is not the arm width', () => {
  const poly = [[380, 350], [600, 350], [600, 150], [720, 150], [720, 450], [380, 450]];   // предплечье x 600…720 вверх до y 150
  const m = meas('arm_r', dense(poly, 2), ARM_KP);
  assert.strictEqual(m.why, null);
  near(m.v, 100, 1);
});

test('measure arm: torso merged below the arm at the shoulder end (armpit inside the band) → torso is not the arm width', () => {
  const poly = [[300, 350], [720, 350], [720, 450], [500, 450], [500, 700], [300, 700]];   // корпус x 300…500 под рукой
  const m = meas('arm_r', dense(poly, 2), ARM_KP);
  assert.strictEqual(m.why, null);
  near(m.v, 100, 1);
});

// рука 100 px с пологим «бицепсом» 110 px у x 550; неуверенный край — у точек верхнего края с x в [a, b]
const BULGE = [[380, 350], [530, 350], [550, 340], [570, 350], [720, 350], [720, 450], [380, 450]];
const weakTop = (a, b) => dense(BULGE, 2).map(p => Object.assign(p, p.y < 355 && p.x >= a && p.x <= b ? {ok: false} : {}));

test('measure arm: uncertain edge over the widest sections → "край" (the percentile could sit there)', () => {
  assert.deepStrictEqual(meas('arm_r', weakTop(530, 570), ARM_KP), {v: null, why: 'край'});
});

test('measure arm: uncertain edge only on narrow sections → measured, same value as with a confident edge', () => {
  const m = meas('arm_r', weakTop(476, 500), ARM_KP), all = meas('arm_r', weakTop(0, -1), ARM_KP);
  assert.strictEqual(m.why, null);
  assert.ok(all.v > 100 && all.v <= 110, `v ${all.v}`);
  near(m.v, all.v, 1e-9);
});

test('measure arm: free part shorter than 20 % of the band (torso merged up to x 540, forearm from x 565) → "край"', () => {
  const poly = [[300, 350], [565, 350], [565, 150], [720, 150], [720, 450], [540, 450], [540, 700], [300, 700]];
  assert.deepStrictEqual(meas('arm_r', dense(poly, 2), ARM_KP), {v: null, why: 'край'});
});

test('measure arm: uncertain edge over more than 40 % of the sections → "край"', () => {
  assert.deepStrictEqual(meas('arm_r', weakTop(470, 570), ARM_KP), {v: null, why: 'край'});
});

// рука вниз: плечо (400, 1000), локоть (400, 1400) → полоса y 1100…1300; контур кончается на y 1150 (ok true, от края кадра > 2 px)
const DOWN = dense([[345, 950], [455, 950], [455, 1150], [345, 1150]]);
const downKp = h => ({w: 1000, h, neck: [500, 200], root: [500, 1100], j: {sr: [400, 1000], er: [400, 1400]}});
const measRoi = (kp, roi) => js(`PhotosZones.measure("arm_r", ${JSON.stringify(DOWN)}, ${JSON.stringify(kp)}, ${JSON.stringify(roi)})`);

test('measure: band reaches past the photo border while the contour ends 50 px short of it → "обрезано"', () => {
  assert.deepStrictEqual(measRoi(downKp(1200), null), {v: null, why: 'обрезано'});
  near(measRoi(downKp(1600), null).v, 110, 1);                                       // контроль: кадр длиннее полосы
});

test('measure: band fits the photo but extends past roi → "обрезано"', () => {
  assert.deepStrictEqual(measRoi(downKp(1600), {x: 0, y: 0, w: 1000, h: 1200}), {v: null, why: 'обрезано'});
  near(measRoi(downKp(1600), {x: 0, y: 0, w: 1000, h: 1400}).v, 110, 1);
});

// ---- ряды замеров, шум, мм, график ----
const zone = v => ({w: 1, h: 1, m: [1, 0, 0, 1, 0, 0], contour: [], meas: {v, why: v == null ? 'нет' : null}});
const ZV = js('PhotosZones.ZONES_VERSION');
const idx = photos => ({version: 1, folder_id: 'x', photos});
const ser = (index, line) => js(`PhotosZones.series(${JSON.stringify(index)}, ${JSON.stringify(line)})`);

test('series: v in template px via sfit, falls back to s, arm = mean of both (one-arm dates dropped)', () => {
  const index = idx({
    '2026-01-01_front': {date: '2026-01-01', pose: 'front', s: 2, sfit: 3, zones: {v: ZV, s: 2, shoulders: zone(100)}},
    '2026-01-05_front': {date: '2026-01-05', pose: 'front', s: 2, zones: {v: ZV, s: 2, shoulders: zone(100)}},
    '2026-01-02_front_flex': {date: '2026-01-02', pose: 'front_flex', s: 1, zones: {v: ZV, s: 1, arm_r: zone(40), arm_l: zone(50)}},
    '2026-01-03_front_flex': {date: '2026-01-03', pose: 'front_flex', s: 1, zones: {v: ZV, s: 1, arm_r: zone(40), arm_l: zone(null)}},
    '2026-01-04_back_flex': {date: '2026-01-04', pose: 'back_flex', s: 1, zones: {v: ZV, s: 1, arm_r: zone(40), arm_l: zone(50)}}});
  assert.deepStrictEqual(ser(index, 'shoulders_front'), [{date: '2026-01-01', v: 300}, {date: '2026-01-05', v: 200}]);
  assert.deepStrictEqual(ser(index, 'arm_front'), [{date: '2026-01-02', v: 45, r: 40, l: 50}]);   // 01-03: только правая — не в ряду
  assert.deepStrictEqual(ser(index, 'arm_back'), [{date: '2026-01-04', v: 45, r: 40, l: 50}]);
});

test('series: arm line only on dates where both arms are measured — mean of one arm vs two would be asymmetry, not growth', () => {
  const fl = (date, r, l) => [`${date}_front_flex`, {date, pose: 'front_flex', s: 1, zones: {v: ZV, s: 1, arm_r: zone(r), arm_l: zone(l)}}];
  const index = idx(Object.fromEntries([fl('2026-01-01', 40, 50), fl('2026-01-02', 41, null), fl('2026-01-03', null, 52),
    fl('2026-01-04', null, null), fl('2026-01-05', 42, 54)]));
  assert.deepStrictEqual(ser(index, 'arm_front'), [{date: '2026-01-01', v: 45, r: 40, l: 50}, {date: '2026-01-05', v: 48, r: 42, l: 54}]);
});

test('series: photos without zones, stale version or no measurement skipped', () => {
  const index = idx({
    '2026-01-01_front': {date: '2026-01-01', pose: 'front', s: 1},
    '2026-01-02_front': {date: '2026-01-02', pose: 'front', s: 1, zones: {v: 0, s: 1, shoulders: zone(100)}},
    '2026-01-03_front': {date: '2026-01-03', pose: 'front', s: 1, zones: {v: ZV, s: 1, shoulders: zone(null)}},
    '2026-01-04_front': {date: '2026-01-04', pose: 'front', s: 1, zones: {v: ZV, s: 1}},
    '2026-01-05_front': {date: '2026-01-05', pose: 'front', s: 1, zones: {v: ZV, s: 1, shoulders: zone(90)}}});
  assert.deepStrictEqual(ser(index, 'shoulders_front'), [{date: '2026-01-05', v: 90}]);
});

test('series: belly takes side, side_left only without side on that date', () => {
  const index = idx({
    '2026-01-01_side': {date: '2026-01-01', pose: 'side', s: 1, zones: {v: ZV, s: 1, belly: zone(10)}},
    '2026-01-01_side_left': {date: '2026-01-01', pose: 'side_left', s: 1, zones: {v: ZV, s: 1, belly: zone(20)}},
    '2026-01-02_side_left': {date: '2026-01-02', pose: 'side_left', s: 1, zones: {v: ZV, s: 1, belly: zone(30)}},
    '2026-01-03_side': {date: '2026-01-03', pose: 'side', s: 1, zones: {v: ZV, s: 1, belly: zone(null)}},
    '2026-01-03_side_left': {date: '2026-01-03', pose: 'side_left', s: 1, zones: {v: ZV, s: 1, belly: zone(40)}}});
  assert.deepStrictEqual(ser(index, 'belly'), [{date: '2026-01-01', v: 10}, {date: '2026-01-02', v: 30}, {date: '2026-01-03', v: 40}]);
});

const nz = (vals, floor) => js(`PhotosZones.noise(${JSON.stringify(vals)}, ${floor})`);

test('noise: known jitter around a line → sigma ≈ its MAD', () => {
  const vals = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i, k) => 100 + 2 * i + (k % 2 ? 3 : -3));
  const r = nz(vals, 1);
  assert.strictEqual(r.rough, false);
  assert.strictEqual(r.trend.length, vals.length);
  assert.ok(r.sigma > 2 && r.sigma < 6, String(r.sigma));
  assert.ok(Math.abs(r.sigma - 1.4826 * 3) < 2, String(r.sigma));
});

test('noise: floor applies when data is smoother than the floor', () => {
  assert.strictEqual(nz([1, 2, 3, 4, 5, 6], 7).sigma, 7);
});

test('noise: < 5 values → rough, sigma = floor', () => {
  const r = nz([10, 50, 12, 90], 5);
  assert.strictEqual(r.rough, true);
  assert.strictEqual(r.sigma, 5);
  assert.strictEqual(r.trend.length, 4);
  assert.deepStrictEqual(nz([], 5), {trend: [], sigma: 5, rough: true});
  assert.deepStrictEqual(nz([8], 5).trend, [8]);
});

test('noise: trend is a window-3 median, edges window 2', () => {
  assert.deepStrictEqual(nz([1, 9, 2, 3, 4], 1).trend, [5, 2, 3, 3, 3.5]);
});

test('parseHeight: "175,5" → 175.5; "1750", "17,5", "" → error', () => {
  const p = v => js(`PhotosZones.parseHeight(${JSON.stringify(v)})`);
  assert.strictEqual(p('175'), 175);
  assert.strictEqual(p('175,5'), 175.5);
  assert.strictEqual(p(' 175.5 '), 175.5);
  for (const bad of ['1750', '17,5', '', 'abc', null]) assert.throws(() => p(bad), /Рост: число от 100 до 250 см/);
});

const fc = (a, b, s, h) => js(`PhotosZones.fmtChange(${a}, ${b}, ${s}, ${h})`);

test('fmtChange: mm with height, % without, within noise → «в пределах погрешности», null → «нет замера»', () => {
  // 4300 px шаблона = 175 см → 1 px = 0,4070 мм; шум на подписи — ±2σ
  const k = 4300 / 1750;                                              // px на мм
  const r = fc(470 * k, 475 * k + 0.01, 3 * k, 175);
  assert.strictEqual(r.within, true);
  assert.match(r.text, /^47,0 → 47,5 см \(\+5 мм\) · шум ±6 мм/);
  assert.match(r.text, /в пределах погрешности/);
  const r2 = fc(470 * k, 490 * k, 3 * k, 175);
  assert.strictEqual(r2.text, '47,0 → 49,0 см (+20 мм) · шум ±6 мм');
  assert.strictEqual(r2.within, false);
  const r3 = fc(490 * k, 470 * k, 3 * k, 175);
  assert.strictEqual(r3.text, '49,0 → 47,0 см (−20 мм) · шум ±6 мм');
  const p = fc(100, 101.1, 0.6, null);
  assert.strictEqual(p.text, '+1,1 % к A · шум ±1,2 % · в пределах погрешности');
  assert.match(p.text, /^\+1,1 % к A · шум ±1,2 %/);
  assert.strictEqual(p.within, true);
  assert.match(fc(100, 90, 1, null).text, /^−10,0 % к A/);
  assert.deepStrictEqual(fc(null, 5, 1, 175), {text: 'нет замера', within: null});
  assert.deepStrictEqual(fc(5, null, 1, null), {text: 'нет замера', within: null});
});

test('chartSvg: band, trend, A and B marks, no NaN in the markup', () => {
  const pts = [['2026-01-01', 100], ['2026-01-10', 104], ['2026-02-01', 98], ['2026-03-01', 110], ['2026-03-05', 112]].map(([date, v]) => ({date, v}));
  const n = js(`PhotosZones.noise(${JSON.stringify(pts.map(p => p.v))}, 2)`);
  const svg = js(`PhotosZones.chartSvg(${JSON.stringify(pts)}, ${JSON.stringify({sigma: n.sigma, trend: n.trend, rough: n.rough, a: '2026-01-01', b: '2026-03-05', width: 400, height: 200})})`);
  assert.match(svg, /^<svg [^>]*width="400"[^>]*height="200"[^>]*viewBox="0 0 400 200"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg), svg);
  assert.ok(svg.includes('var(--series-1)') && svg.includes('var(--series-2)'));
  assert.match(svg, /<polygon/);                                      // полоса ±2σ
  assert.match(svg, /<polyline/);                                     // тренд
  assert.strictEqual((svg.match(/<circle/g) || []).length >= 5, true);
  assert.ok(!/оценка грубая/.test(svg));                              // 5 точек — оценка не грубая
  const one = js(`PhotosZones.chartSvg([{date: '2026-01-01', v: 5}], ${JSON.stringify({sigma: 3, trend: [5], rough: true, a: '2026-01-01', b: null, width: 300, height: 150})})`);
  assert.match(one, /оценка грубая/);
  assert.ok(!/NaN|undefined|Infinity/.test(one), one);
});

test('fmtChange: no A (0 or less) in % mode → «нет замера», not Infinity', () => {
  assert.deepStrictEqual(fc(0, 5, 1, null), {text: 'нет замера', within: null});
  assert.deepStrictEqual(fc(-3, 5, 1, null), {text: 'нет замера', within: null});
  assert.match(fc(0, 5, 1, 175).text, /^0,0 → /);                     // в мм ноль — просто число (на деле замера 0 не бывает)
});

const chart = (pts, o) => js(`PhotosZones.chartSvg(${JSON.stringify(pts)}, ${JSON.stringify(o)})`);
const clean = svg => assert.ok(!/NaN|undefined|Infinity/.test(svg), svg);

test('chartSvg: 0 and 2 points, equal values, sigma 0 — valid markup', () => {
  const none = chart([], {sigma: 2, trend: [], rough: true});
  assert.match(none, /^<svg [\s\S]*<\/svg>$/);
  clean(none);
  assert.ok(!/<circle/.test(none));
  const two = [{date: '2026-01-01', v: 100}, {date: '2026-02-01', v: 104}];
  const t2 = chart(two, {sigma: 2, trend: [100, 104], rough: true, a: '2026-01-01', b: '2026-02-01'});
  clean(t2);
  assert.strictEqual((t2.match(/<circle/g) || []).length, 2);
  assert.match(t2, /<polygon/);
  assert.strictEqual((t2.match(/stroke-dasharray/g) || []).length, 2);  // отметки A и B
  assert.ok(!/stroke-dasharray/.test(chart(two, {a: '2025-06-01', b: '2026-05-01'})));   // вне ряда — не рисуются (не налезают на подписи)
  const eq = chart([{date: '2026-01-01', v: 50}, {date: '2026-02-01', v: 50}, {date: '2026-03-01', v: 50}], {sigma: 0, trend: [50, 50, 50]});
  clean(eq);
  assert.ok(!/<polygon/.test(eq));                                    // σ 0 — полосы нет
  assert.match(eq, /<polyline/);
  const same = chart([{date: '2026-01-01', v: 50}, {date: '2026-01-01', v: 50}], {sigma: 0, trend: [50, 50]});   // одна дата
  clean(same);
});

test('chartSvg: points with a bad date or non-finite value are skipped', () => {
  const svg = js(`PhotosZones.chartSvg([{date: '2026-01-01', v: 100}, {date: 'не дата', v: 101}, {date: '2026-02-01', v: null},
    {date: '2026-02-10', v: NaN}, {date: '2026-03-01', v: Infinity}, {date: '2026-03-05', v: 104}], {sigma: 1, trend: [100, 101, 0, 0, 0, 104]})`);
  clean(svg);
  assert.strictEqual((svg.match(/<circle/g) || []).length, 2);
  assert.ok(!svg.includes('не дата'));
  assert.ok(svg.includes('2026-03-05'));
});

test('chartSvg: dateFmt formats the axis dates (escaped)', () => {
  const svg = js(`PhotosZones.chartSvg([{date: '2026-01-01', v: 1}, {date: '2026-02-01', v: 2}], {dateFmt: d => d === '2026-01-01' ? '1 янв. <b>' : '1 февр.'})`);
  assert.ok(svg.includes('>1 янв. &lt;b&gt;</text>'), svg);
  assert.ok(svg.includes('>1 февр.</text>'));
  assert.ok(!svg.includes('2026-01-01<'));
});
