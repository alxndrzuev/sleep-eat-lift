// Весы Xiaomi Mi Body Composition Scale 2: разбор пакетов, жир, приём замеров, запись в body.csv.
// Все пакеты и замеры здесь выдуманы (разметка — как у настоящих весов): в публичный репозиторий — ни одного реального измерения.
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
  assert.deepStrictEqual(scale.parse(hex('02 04 e4 07 01 01 0a 00 00 00 00 d0 3e')),
    {kg: 80.4, stable: false, removed: false, impedance: null, clock: '2020-01-01T10:00:00'});
  assert.deepStrictEqual(scale.parse(hex('02 24 e4 07 01 01 0a 00 03 00 00 80 3e')),
    {kg: 80, stable: true, removed: false, impedance: null, clock: '2020-01-01T10:00:03'});
  assert.deepStrictEqual(scale.parse(hex('02 a6 e4 07 01 01 0a 00 12 f4 01 80 3e')),
    {kg: 80, stable: true, removed: true, impedance: 500, clock: '2020-01-01T10:00:18'});
});

test('parse: failed impedance, pounds, wrong length', () => {
  assert.strictEqual(scale.parse(hex('02 24 e4 07 01 01 0a 00 03 fe ff 80 3e')).impedance, null);
  assert.strictEqual(scale.parse(hex('02 a4 e4 07 01 01 0a 00 06 fd ff 80 3e')).impedance, null);
  // фунты: бит 0 первого байта, вес в сотых фунта
  assert.strictEqual(scale.parse(hex('03 24 e4 07 01 01 0a 00 03 00 00 e5 44')).kg, 80);      // 17637/100 lb
  assert.strictEqual(scale.parse(hex('02 24 e4 07 01 01 0a 00 03 00 00 80')), null);
  assert.strictEqual(scale.parse('zz'), null);
});

test('fatPct: openScale formula, no impedance — null', () => {
  assert.strictEqual(scale.fatPct({kg: 80, impedance: 500, height: 175, age: 40, sex: 'm'}), 26);
  assert.strictEqual(scale.fatPct({kg: 80, impedance: null, height: 175, age: 40, sex: 'm'}), null);
  assert.strictEqual(scale.fatPct({kg: 80, impedance: 500, height: null, age: 40, sex: 'm'}), null);
  const f = scale.fatPct({kg: 60, impedance: 550, height: 168, age: 30, sex: 'f'});
  assert.ok(f > 20 && f < 40, String(f));
});

// одно взвешивание: живые пакеты (встал, устойчиво, мерит жир), затем «сошёл» много раз
const LIVE = [
  ['07:00:00', '02 04 e4 07 01 01 0a 00 00 00 00 d0 3e'],
  ['07:00:03', '02 24 e4 07 01 01 0a 00 03 00 00 80 3e'],
  ['07:00:06', '02 24 e4 07 01 01 0a 00 03 fe ff 80 3e'],
  ['07:00:08', '02 26 e4 07 01 01 0a 00 03 f4 01 80 3e'],
];
const GONE = '02 a6 e4 07 01 01 0a 00 12 f4 01 80 3e';
const at = t => new Date(`2026-01-15T${t}Z`);

test('receiver: one measurement from many packets, time by scale clock', () => {
  const saved = [], offsets = [];
  const r = scale.createReceiver({save: m => saved.push(m), offset: null, onOffset: o => offsets.push(o)});
  for (const [t, p] of LIVE) r.packet(hex(p), at(t));
  for (let i = 0; i < 20; i++) r.packet(hex(GONE), new Date(at('07:00:20').getTime() + i * 1000));
  assert.strictEqual(saved.length, 1);
  assert.deepStrictEqual({kg: saved[0].kg, impedance: saved[0].impedance}, {kg: 80, impedance: 500});
  // сдвиг часов весов — по живому пакету 10:00:00 ↔ 07:00:00 → сошёл в 10:00:18 = 07:00:18
  assert.strictEqual(saved[0].at.toISOString(), '2026-01-15T07:00:18.000Z');
  assert.strictEqual(offsets.length, 1);
});

test('receiver: only "removed" packets after wake — known offset gives scale time; unknown — receive time', () => {
  const offset = at('07:00:00') - Date.parse('2020-01-01T10:00:00Z');
  const a = [];
  scale.createReceiver({save: m => a.push(m), offset}).packet(hex(GONE), at('09:30:00'));
  assert.strictEqual(a[0].at.toISOString(), '2026-01-15T07:00:18.000Z');
  const b = [];
  scale.createReceiver({save: m => b.push(m), offset: null}).packet(hex(GONE), at('09:30:00'));
  assert.strictEqual(b[0].at.toISOString(), '2026-01-15T09:30:00.000Z');
});

test('receiver: stepped off before the weight settled — nothing', () => {
  const saved = [];
  const r = scale.createReceiver({save: m => saved.push(m), offset: null});
  r.packet(hex('02 84 e4 07 01 01 0a 00 00 00 00 d0 3e'), at('07:00:00'));
  assert.strictEqual(saved.length, 0);
});

const ME = {height: 175, birthYear: 1986, sex: 'm'};
const M = (iso, kg, impedance = 500) => ({at: new Date(iso), kg, impedance});
const row = (dir, d) => store.read(dir, 'body.csv').find(r => r.date === d);

test('record: empty day — weight, fat, impedance, note «Весы»', () => {
  const dir = tmp();
  store.upsert(dir, 'body.csv', {'2026-01-10': {weight_kg: 80.6, note: 'FatSecret'}});
  const r = scale.record(dir, M('2026-01-15T07:00:18Z', 80), ME);
  assert.deepStrictEqual(r, {written: true, date: '2026-01-15'});
  assert.deepStrictEqual(row(dir, '2026-01-15'), {date: '2026-01-15', weight_kg: '80', note: 'Весы', fat_pct: '26', impedance: '500'});
});

test('record: replaces FatSecret, keeps manual and the first weighing of the day', () => {
  const dir = tmp();
  store.upsert(dir, 'body.csv', {'2026-12-04': {weight_kg: 80.2, note: 'FatSecret'}, '2026-12-03': {weight_kg: 80.4}});
  assert.strictEqual(scale.record(dir, M('2026-12-04T06:00:00Z', 80.1), ME).written, true);
  assert.strictEqual(row(dir, '2026-12-04').note, 'Весы');
  assert.deepStrictEqual(scale.record(dir, M('2026-12-04T09:00:00Z', 79.7), ME), {written: false, why: 'day', date: '2026-12-04'});
  assert.strictEqual(row(dir, '2026-12-04').weight_kg, '80.1');
  assert.deepStrictEqual(scale.record(dir, M('2026-12-03T06:00:00Z', 80.1), ME), {written: false, why: 'manual', date: '2026-12-03'});
  assert.strictEqual(row(dir, '2026-12-03').weight_kg, '80.4');
});

test('record: someone else on the scale (±5 kg) — not written; no impedance — fat empty', () => {
  const dir = tmp();
  store.upsert(dir, 'body.csv', {'2026-12-01': {weight_kg: 80, note: 'Весы'}});
  assert.deepStrictEqual(scale.record(dir, M('2026-12-05T06:00:00Z', 66.3), ME), {written: false, why: 'far', date: '2026-12-05'});
  assert.strictEqual(row(dir, '2026-12-05'), undefined);
  assert.strictEqual(scale.record(dir, M('2026-12-05T06:00:00Z', 79.8, null), ME).written, true);
  assert.deepStrictEqual([row(dir, '2026-12-05').fat_pct, row(dir, '2026-12-05').impedance], ['', '']);
});

test('record: no person data — weight without fat', () => {
  const dir = tmp();
  scale.record(dir, M('2026-12-05T06:00:00Z', 80), {});
  assert.deepStrictEqual([row(dir, '2026-12-05').weight_kg, row(dir, '2026-12-05').fat_pct, row(dir, '2026-12-05').impedance], ['80', '', '500']);
});
