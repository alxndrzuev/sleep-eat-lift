// «Поделиться» PDF: печать HTML в скрытом окне, временная папка, меню «Поделиться» (Mac) / «Сохранить» (Windows) — share.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const share = require('../share');

const HTML = '<!DOCTYPE html><html><body>отчёт</body></html>';

/** Поддельный Electron: что открывали, что печатали, кому показали меню. */
function fake({fail = false, save = null} = {}) {
  const seen = {windows: [], menus: [], dialogs: []};
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts; this.closed = false; seen.windows.push(this);
      this.webContents = {
        on: (ev, fn) => { (this.handlers ||= {})[ev] = fn; },
        setWindowOpenHandler: fn => { this.openHandler = fn; },
        loadURL: async url => { this.url = url; },
        printToPDF: async o => { this.printOpts = o; if (fail) throw new Error('печать упала'); return Buffer.from('%PDF-1.4 test'); },
      };
    }
    destroy() { this.closed = true; }
    isDestroyed() { return this.closed; }
  }
  class ShareMenu { constructor(item) { this.item = item; seen.menus.push(this); } popup(o) { this.popupOpts = o; } }
  const session = {fromPartition: p => ({webRequest: {onBeforeRequest: fn => { seen.partition = p; seen.filter = fn; }}})};
  const dialog = {showSaveDialog: async (win, o) => { seen.dialogs.push(o); return save ? {canceled: false, filePath: save} : {canceled: true}; }};
  return {electron: {BrowserWindow, ShareMenu, dialog, session}, seen};
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sel-share-test-'));

test('safeName: forbidden and control characters removed, always .pdf, empty → «Отчёт.pdf»', () => {
  assert.strictEqual(share.safeName('Питание Ал/екс:ей 07.12–13.12.pdf'), 'Питание Алексей 07.12–13.12.pdf');
  assert.strictEqual(share.safeName('a\u0000b\nc*?"<>|\\'), 'abc.pdf');
  assert.strictEqual(share.safeName('../../etc/passwd'), '....etcpasswd.pdf');
  assert.strictEqual(share.safeName(''), 'Отчёт.pdf');
  assert.strictEqual(share.safeName(null), 'Отчёт.pdf');
  assert.ok(share.safeName('я'.repeat(500)).length <= 120);
});

test('pdf on Mac: hidden window without JS or preload, A4, file in SEL-share, share menu gets its path', async () => {
  const {electron, seen} = fake(), t = tmp(), win = {};
  const r = await share.pdf({html: HTML, name: 'Питание А 07.12–13.12.pdf', win, electron, platform: 'darwin', tmp: t});
  const w = seen.windows[0];
  assert.strictEqual(w.opts.show, false);
  assert.strictEqual(w.opts.webPreferences.javascript, false);
  assert.strictEqual(w.opts.webPreferences.sandbox, true);
  assert.strictEqual(w.opts.webPreferences.preload, undefined);
  assert.ok(w.url.startsWith('data:text/html;base64,'));
  assert.strictEqual(Buffer.from(w.url.split(',')[1], 'base64').toString('utf8'), HTML);
  assert.strictEqual(w.printOpts.pageSize, 'A4');
  assert.deepStrictEqual(w.openHandler(), {action: 'deny'});
  assert.strictEqual(seen.partition, w.opts.webPreferences.partition, 'фильтр — на сессии окна отчёта');
  const verdict = url => { let v; seen.filter({url}, x => { v = x; }); return v; };
  assert.deepStrictEqual(verdict('https://example.com/x.png'), {cancel: true}, 'в сеть окно отчёта не ходит');
  assert.deepStrictEqual(verdict('app://h/data/data.js'), {cancel: true});
  assert.deepStrictEqual(verdict('data:text/html;base64,AA'), {cancel: false});
  let prevented = false; w.handlers['will-navigate']({preventDefault: () => { prevented = true; }});
  assert.ok(prevented, 'переход из окна отчёта запрещён');
  assert.ok(w.closed, 'скрытое окно закрыто');
  const f = path.join(t, 'SEL-share', 'Питание А 07.12–13.12.pdf');
  assert.deepStrictEqual(seen.menus[0].item, {filePaths: [f]});
  assert.strictEqual(seen.menus[0].popupOpts.browserWindow, win);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '%PDF-1.4 test');
  assert.deepStrictEqual(r, {ok: true});
});

test('pdf on Windows: save dialog with the name, written there; cancel is not an error', async () => {
  const t = tmp(), dest = path.join(t, 'out.pdf');
  const a = fake({save: dest});
  const r = await share.pdf({html: HTML, name: 'Питание.pdf', win: {}, electron: a.electron, platform: 'win32', tmp: t, docs: '/docs'});
  assert.strictEqual(a.seen.dialogs[0].defaultPath, path.join('/docs', 'Питание.pdf'));
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), '%PDF-1.4 test');
  assert.deepStrictEqual(r, {ok: true, saved: dest});
  assert.strictEqual(a.seen.menus.length, 0);
  const b = fake();
  assert.deepStrictEqual(await share.pdf({html: HTML, name: 'x', win: {}, electron: b.electron, platform: 'win32', tmp: t, docs: '/docs'}),
    {ok: true, canceled: true});
});

test('pdf: not a report or too big → error, no window; print failure still closes the window', async () => {
  const {electron, seen} = fake(), t = tmp();
  for (const html of [null, 42, '<html>', '<!DOCTYPE html>' + 'x'.repeat(3 * 1024 * 1024)])
    await assert.rejects(share.pdf({html, name: 'x', win: {}, electron, platform: 'darwin', tmp: t}), /Отчёт не собран/);
  assert.strictEqual(seen.windows.length, 0);
  const f = fake({fail: true});
  await assert.rejects(share.pdf({html: HTML, name: 'x', win: {}, electron: f.electron, platform: 'darwin', tmp: t}), /печать упала/);
  assert.ok(f.seen.windows[0].closed);
});

test('pdf: PDFs shared more than 10 minutes ago are removed before the new one (SEL may run for days in the tray)', async () => {
  const {electron} = fake(), t = tmp(), d = path.join(t, 'SEL-share');
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'old.pdf'), 'x'); fs.writeFileSync(path.join(d, 'fresh.pdf'), 'x');
  const old = (Date.now() - 11 * 60e3) / 1000;
  fs.utimesSync(path.join(d, 'old.pdf'), old, old);
  await share.pdf({html: HTML, name: 'new.pdf', win: {}, electron, platform: 'darwin', tmp: t});
  assert.deepStrictEqual(fs.readdirSync(d).sort(), ['fresh.pdf', 'new.pdf']);
});

test('pdf on Mac: the shared PDF is removed by a timer after 10 minutes even if nothing else is shared', async () => {
  const {electron} = fake(), t = tmp(), timers = [];
  await share.pdf({html: HTML, name: 'a.pdf', win: {}, electron, platform: 'darwin', tmp: t, later: (fn, ms) => { timers.push({fn, ms}); }});
  assert.strictEqual(timers.length, 1);
  assert.ok(timers[0].ms > 10 * 60e3 && timers[0].ms < 11 * 60e3);
  const f = path.join(t, 'SEL-share', 'a.pdf'), old = (Date.now() - 11 * 60e3) / 1000;
  fs.utimesSync(f, old, old);                                   // таймер сработал — прошло больше 10 минут
  timers[0].fn();
  assert.ok(!fs.existsSync(f));
  share.clean(t); timers[0].fn();                               // папку уже убрали при выходе — не ошибка
});

test('clean removes SEL-share with its files; missing folder is fine', () => {
  const t = tmp();
  fs.mkdirSync(path.join(t, 'SEL-share'));
  fs.writeFileSync(path.join(t, 'SEL-share', 'a.pdf'), 'x');
  share.clean(t);
  assert.ok(!fs.existsSync(path.join(t, 'SEL-share')));
  share.clean(t);
  assert.strictEqual(share.dir(t), path.join(t, 'SEL-share'));
});
