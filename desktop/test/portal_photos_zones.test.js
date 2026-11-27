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
  assert.strictEqual(r.x, 0); near(r.x + r.w, 500 + hw, 1);                // слева обрезано кадром near(r.y, 1450 - 850 * k * 1.1, 1);
  assert.strictEqual(r.y + r.h, 2000);                                      // снизу обрезано краем кадра
  assert.strictEqual(roi('arm_r', kp, 1000, 2000), null);                   // локтя нет
  assert.strictEqual(roi('belly', {neck: null, root: null}, 1000, 2000), null);
  const c = roi('shoulders', kp, 700, 900);
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 700 && c.y + c.h <= 900);
});
