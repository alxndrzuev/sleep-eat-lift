// portal/photos_zones.js — зоны сравнения фото: какие вырезки у позы, рамка (поворот, центр) и область поиска края.
const test = require('node:test');
const assert = require('node:assert');
const {load} = require('./_portal');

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
  assert.strictEqual(js('PhotosZones.ZONES_VERSION'), 1);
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
