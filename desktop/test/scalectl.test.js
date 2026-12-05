// Слушатель весов из main.js: строки JSON из stdout (в том числе разрезанные посередине), перезапуск после сбоя, остановка.
const test = require('node:test');
const assert = require('node:assert');
const {EventEmitter} = require('node:events');
const scalectl = require('../scalectl');

function fakeSpawn() {
  const made = [];
  const spawn = (bin, args) => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stdin = {ended: false, end() { this.ended = true; }};
    c.killed = false; c.kill = () => { c.killed = true; };
    made.push({bin, c});
    return c;
  };
  return {spawn, made};
}

test('lines from stdout: state and packets, split chunks glued, junk skipped', () => {
  const {spawn, made} = fakeSpawn(), states = [], packets = [];
  const ctl = scalectl.create({bin: '/x/selscale', spawn, onState: s => states.push(s), onPacket: p => packets.push(p)});
  ctl.start();
  ctl.start();                                                   // второй раз — тот же процесс
  assert.strictEqual(made.length, 1);
  const out = made[0].c.stdout;
  out.emit('data', Buffer.from('{"t":"state","v":"on"}\n{"t":"adv","u":"181B","p":"DEV-1","d":"02a6e4'));
  out.emit('data', Buffer.from('0701010a0012f401803e","r":-67}\nnot json\n'));
  assert.deepStrictEqual(states, ['on']);
  assert.strictEqual(packets.length, 1);
  assert.deepStrictEqual({u: packets[0].u, p: packets[0].p, d: packets[0].d, r: packets[0].r}, {u: '181B', p: 'DEV-1', d: '02a6e40701010a0012f401803e', r: -67});
  assert.ok(packets[0].at instanceof Date);
});

test('crash — restart later; stop — no restart, stdin closed', () => {
  const {spawn, made} = fakeSpawn(), timers = [], states = [];
  const ctl = scalectl.create({bin: '/x/selscale', spawn, onState: s => states.push(s), onPacket() {},
    setTimeout: (fn, ms) => { timers.push({fn, ms}); return timers.length; }, clearTimeout: () => {}});
  ctl.start();
  made[0].c.emit('exit', 1);
  assert.deepStrictEqual(states, ['stopped']);
  assert.strictEqual(timers.length, 1);
  assert.strictEqual(timers[0].ms, 30000);
  timers[0].fn();
  assert.strictEqual(made.length, 2);
  ctl.stop();
  assert.ok(made[1].c.stdin.ended);
  made[1].c.emit('exit', 0);
  assert.strictEqual(timers.filter(t => t.ms === 30000).length, 1);   // остановили — не перезапускаем
  assert.strictEqual(ctl.running(), false);
});

test('no binary (spawn error) — state «missing», no crash', () => {
  const states = [];
  const ctl = scalectl.create({bin: '/nope', spawn: () => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stdin = {end() {}};
    c.kill = () => {}; setImmediate(() => c.emit('error', Object.assign(new Error('ENOENT'), {code: 'ENOENT'}))); return c; },
    onState: s => states.push(s), onPacket() {}, setTimeout: () => 0});
  ctl.start();
  return new Promise(r => setImmediate(() => { assert.deepStrictEqual(states, ['missing']); r(); }));
});
