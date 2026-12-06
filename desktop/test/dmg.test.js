// Окно установки (dmg): фон с запасом под macOS 26, размер окна после сборки (scripts/dmg_window.js),
// подсказка со своим значком (scripts/help_file.js) — package.json и картинки должны сходиться.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {patchBounds} = require('../scripts/dmg_window');
const help = require('../scripts/help_file');

const HERE = path.join(__dirname, '..');
const pkg = require('../package.json');
const pngSize = f => { const b = fs.readFileSync(path.join(HERE, 'build', f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('patchBounds: only WindowBounds changes, length stays the same', () => {
  const ds = Buffer.concat([Buffer.from([0, 1, 2, 0xff]), Buffer.from('bplist00…{{400, 460}, {760, 520}}…'), Buffer.from([0xfe, 0])]);
  const out = patchBounds(ds, {width: 660, height: 420});
  assert.strictEqual(out.length, ds.length);
  assert.ok(out.includes('{{400, 460}, {660, 420}}'));
  assert.deepStrictEqual([...out.subarray(0, 4)], [0, 1, 2, 0xff], 'двоичные байты вокруг не портятся');
  assert.deepStrictEqual([...out.subarray(-2)], [0xfe, 0]);
});

test('patchBounds: refuses to change length or guess between several bounds', () => {
  const ds = s => Buffer.from(s, 'latin1');
  assert.throws(() => patchBounds(ds('{{400, 460}, {760, 520}}'), {width: 1000, height: 420}), /другая длина/);
  assert.throws(() => patchBounds(ds('нет окна'), {width: 660, height: 420}), /0 строк/);
  assert.throws(() => patchBounds(ds('{{1, 2}, {3, 4}} {{5, 6}, {7, 8}}'), {width: 6, height: 4}), /2 строк/);
});

test('dmg: background is larger than the window (no white strips on macOS 26), window size set after build', () => {
  const {width, height} = pkg.build.dmg.window;
  const [bw, bh] = pngSize('background.png');
  assert.deepStrictEqual([width, height], [660, 420]);
  assert.ok(bw >= width + 60 && bh >= height + 60, `фон ${bw}×${bh} — нужен запас к окну ${width}×${height}`);
  assert.deepStrictEqual(pngSize('background@2x.png'), [bw * 2, bh * 2]);
  assert.strictEqual(String(bw).length, String(width).length, 'WindowBounds меняется на строку той же длины');
  assert.strictEqual(String(bh).length, String(height).length);
  assert.match(pkg.scripts['dist:mac'], /electron-builder[^&]*&& node scripts\/dmg_window\.js && node scripts\/collect\.js mac/);
  for (const c of pkg.build.dmg.contents)
    assert.ok(c.x + 48 <= width && c.y + 76 <= height, `значок ${c.path || 'SEL'} с подписью — внутри окна`);
});

test('dmg: help file comes from help_file.js (own icon, hidden .png), sources exist', () => {
  const c = pkg.build.dmg.contents.find(c => /dmg-out/.test(c.path || ''));
  assert.ok(c, 'подсказка в окне dmg');
  assert.strictEqual(path.join(HERE, c.path), help.OUT);
  assert.ok(Buffer.byteLength(path.basename(c.path, '.png')) < 40, 'имя короткое — подпись в одну строку');
  for (const f of ['Если SEL не открывается.png', 'help-icon.png', 'Если SEL не открывается (Windows).png'])
    assert.ok(fs.existsSync(path.join(HERE, 'build', f)), f);
  assert.deepStrictEqual(pngSize('help-icon.png'), [1024, 1024]);
  assert.match(fs.readFileSync(path.join(HERE, 'scripts', 'prepare.js'), 'utf8'), /require\('\.\/help_file'\)\.make\(\)/);
  assert.match(fs.readFileSync(path.join(HERE, '..', '.gitignore'), 'utf8'), /^\/desktop\/build\/dmg-out\/$/m);
});
