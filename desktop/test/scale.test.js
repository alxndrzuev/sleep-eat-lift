// Весы Xiaomi Mi Body Composition Scale 2: разбор пакетов (живые пакеты пробы 05.12.2026), жир, приём замеров, запись в body.csv.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../store');
const scale = require('../scale');

const hex = s => s.replace(/ /g, '');
function tmp() {
  const dir = store.dataDir(fs.mkdtempSync(path.join(os.tmpdir(), 'health-scale-')));
  store.init(dir);
  return dir;
}

test('parse: live, stable, removed with impedance', () => {
  assert.deepStrictEqual(scale.parse(hex('02 04 b3 07 03 09 12 21 2d 00 00 5e 38')),
    {kg: 72.15, stable: false, removed: false, impedance: null, clock: '1971-03-09T18:33:45'});
  assert.deepStrictEqual(scale.parse(hex('02 24 b3 07 03 09 12 21 30 00 00 18 38')),
    {kg: 71.8, stable: true, removed: false, impedance: null, clock: '1971-03-09T18:33:48'});
  assert.deepStrictEqual(scale.parse(hex('02 a6 b3 07 03 09 12 24 09 51 02 18 38')),
    {kg: 71.8, stable: true, removed: true, impedance: 593, clock: '1971-03-09T18:36:09'});
});

test('parse: failed impedance, pounds, wrong length', () => {
  assert.strictEqual(scale.parse(hex('02 24 b3 07 03 09 12 21 30 fe ff 18 38')).impedance, null);
  assert.strictEqual(scale.parse(hex('02 a4 b3 07 03 09 12 21 36 fd ff 18 38')).impedance, null);
  // фунты: бит 0 первого байта, вес в сотых фунта
  assert.strictEqual(scale.parse(hex('03 24 b3 07 03 09 12 21 30 00 00 2c 3e')).kg, 72.19);   // 15916/100 lb
  assert.strictEqual(scale.parse(hex('02 24 b3 07 03 09 12 21 30 00 00 18')), null);
  assert.strictEqual(scale.parse('zz'), null);
});

test('fatPct: openScale formula, no impedance — null', () => {
  assert.strictEqual(scale.fatPct({kg: 71.8, impedance: 593, height: 184, age: 33, sex: 'm'}), 17.5);
  assert.strictEqual(scale.fatPct({kg: 71.8, impedance: null, height: 184, age: 33, sex: 'm'}), null);
  assert.strictEqual(scale.fatPct({kg: 71.8, impedance: 593, height: null, age: 33, sex: 'm'}), null);
  const f = scale.fatPct({kg: 60, impedance: 550, height: 168, age: 30, sex: 'f'});
  assert.ok(f > 20 && f < 40, String(f));
});

// пакеты пробы 05.12: живые (встал, устойчиво, мерит жир), затем «сошёл» много раз
const LIVE = [
  ['08:51:07', '02 04 b3 07 03 09 12 23 36 00 00 04 38'],
  ['08:51:10', '02 24 b3 07 03 09 12 23 38 00 00 18 38'],
  ['08:51:13', '02 24 b3 07 03 09 12 23 38 fe ff 18 38'],
  ['08:51:15', '02 26 b3 07 03 09 12 23 38 51 02 18 38'],
];
const GONE = '02 a6 b3 07 03 09 12 24 09 51 02 18 38';
const at = t => new Date(`2026-12-05T${t}Z`);

test('receiver: one measurement from many packets, time by scale clock', () => {
  const saved = [], offsets = [];
  const r = scale.createReceiver({save: m => saved.push(m), offset: null, onOffset: o => offsets.push(o)});
  for (const [t, p] of LIVE) r.packet(hex(p), at(t));
  for (let i = 0; i < 20; i++) r.packet(hex(GONE), new Date(at('08:51:24').getTime() + i * 1000));
  assert.strictEqual(saved.length, 1);
  assert.deepStrictEqual({kg: saved[0].kg, impedance: saved[0].impedance}, {kg: 71.8, impedance: 593});
  // сдвиг часов весов — по живому пакету 18:35:54 ↔ 08:51:07 → сошёл в 18:36:09 = 08:51:22
  assert.strictEqual(saved[0].at.toISOString(), '2026-12-05T08:51:22.000Z');
  assert.strictEqual(offsets.length, 1);
});

test('receiver: only "removed" packets after wake — known offset gives scale time; unknown — receive time', () => {
  const offset = at('08:51:07') - Date.parse('1971-03-09T18:35:54Z');
  const a = [];
  scale.createReceiver({save: m => a.push(m), offset}).packet(hex(GONE), at('09:30:00'));
  assert.strictEqual(a[0].at.toISOString(), '2026-12-05T08:51:22.000Z');
  const b = [];
  scale.createReceiver({save: m => b.push(m), offset: null}).packet(hex(GONE), at('09:30:00'));
  assert.strictEqual(b[0].at.toISOString(), '2026-12-05T09:30:00.000Z');
});

test('receiver: stepped off before the weight settled — nothing', () => {
  const saved = [];
  const r = scale.createReceiver({save: m => saved.push(m), offset: null});
  r.packet(hex('02 84 b3 07 03 09 12 21 2d 00 00 5e 38'), at('08:48:58'));
  assert.strictEqual(saved.length, 0);
});

const ME = {height: 184, birthYear: 1993, sex: 'm'};
const M = (iso, kg, impedance = 593) => ({at: new Date(iso), kg, impedance});
const row = (dir, d) => store.read(dir, 'body.csv').find(r => r.date === d);

test('record: empty day — weight, fat, impedance, note «Весы»', () => {
  const dir = tmp();
  store.upsert(dir, 'body.csv', {'2026-11-29': {weight_kg: 72.6, note: 'FatSecret'}});
  const r = scale.record(dir, M('2026-12-05T08:51:22Z', 71.8), ME);
  assert.deepStrictEqual(r, {written: true, date: '2026-12-05'});
  assert.deepStrictEqual(row(dir, '2026-12-05'), {date: '2026-12-05', weight_kg: '71.8', note: 'Весы', fat_pct: '17.5', impedance: '593'});
});

test('record: replaces FatSecret, keeps manual and the first weighing of the day', () => {
  const dir = tmp();
  store.upsert(dir, 'body.csv', {'2026-12-04': {weight_kg: 72, note: 'FatSecret'}, '2026-12-03': {weight_kg: 72.2}});
  assert.strictEqual(scale.record(dir, M('2026-12-04T06:00:00Z', 71.9), ME).written, true);
  assert.strictEqual(row(dir, '2026-12-04').note, 'Весы');
  assert.deepStrictEqual(scale.record(dir, M('2026-12-04T09:00:00Z', 71.5), ME), {written: false, why: 'day', date: '2026-12-04'});
  assert.strictEqual(row(dir, '2026-12-04').weight_kg, '71.9');
  assert.deepStrictEqual(scale.record(dir, M('2026-12-03T06:00:00Z', 71.9), ME), {written: false, why: 'manual', date: '2026-12-03'});
  assert.strictEqual(row(dir, '2026-12-03').weight_kg, '72.2');
});

test('record: someone else on the scale (±5 kg) — not written; no impedance — fat empty', () => {
  const dir = tmp();
  store.upsert(dir, 'body.csv', {'2026-12-01': {weight_kg: 71.8, note: 'Весы'}});
  assert.deepStrictEqual(scale.record(dir, M('2026-12-05T06:00:00Z', 58.3), ME), {written: false, why: 'far', date: '2026-12-05'});
  assert.strictEqual(row(dir, '2026-12-05'), undefined);
  assert.strictEqual(scale.record(dir, M('2026-12-05T06:00:00Z', 71.6, null), ME).written, true);
  assert.deepStrictEqual([row(dir, '2026-12-05').fat_pct, row(dir, '2026-12-05').impedance], ['', '']);
});

test('record: no person data — weight without fat', () => {
  const dir = tmp();
  scale.record(dir, M('2026-12-05T06:00:00Z', 71.8), {});
  assert.deepStrictEqual([row(dir, '2026-12-05').weight_kg, row(dir, '2026-12-05').fat_pct, row(dir, '2026-12-05').impedance], ['71.8', '', '593']);
});
