// Файлы фото для страницы «Фото» в приложении: только внутри data/photos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pfs = require('../photosfs');

function tmp() {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'health-ph-')), 'photos');
  fs.mkdirSync(root);
  return root;
}

test('write, read, list, remove inside photos', () => {
  const root = tmp();
  pfs.write(root, 'aligned/2026-11-21_front.jpg', new Uint8Array([1, 2, 3]));
  pfs.write(root, 'photos.js', new TextEncoder().encode('window.PHOTOS_INDEX = {};'));
  assert.deepStrictEqual([...pfs.read(root, 'aligned/2026-11-21_front.jpg')], [1, 2, 3]);
  assert.deepStrictEqual(pfs.list(root, ''), [{name: 'aligned', kind: 'directory'}, {name: 'photos.js', kind: 'file'}]);
  assert.deepStrictEqual(pfs.list(root, 'aligned'), [{name: '2026-11-21_front.jpg', kind: 'file'}]);
  pfs.mkdir(root, 'originals');
  assert.ok(fs.statSync(path.join(root, 'originals')).isDirectory());
  pfs.remove(root, 'aligned/2026-11-21_front.jpg');
  assert.deepStrictEqual(pfs.list(root, 'aligned'), []);
  assert.throws(() => pfs.read(root, 'nope.jpg'), e => e.code === 'NotFoundError');
});

test('paths outside photos rejected', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, '..', 'secret.json'), '{}');
  fs.symlinkSync(path.join(root, '..'), path.join(root, 'link'));
  for (const bad of ['..', '../secret.json', 'a/../../secret.json', '/etc/passwd', 'a\\..\\b', 'link/secret.json', '', './x'])
    assert.throws(() => pfs.read(root, bad), /недопустимый путь/, bad);
  assert.throws(() => pfs.write(root, '../x', new Uint8Array([1])), /недопустимый путь/);
});

test('remove: a folder only if empty (a broken index entry pointing at originals/ does not wipe it)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pfs-rm-'));
  pfs.write(root, 'originals/a.jpg', new Uint8Array([1]));
  assert.throws(() => pfs.remove(root, 'originals'));
  assert.ok(fs.existsSync(path.join(root, 'originals', 'a.jpg')));
  pfs.remove(root, 'originals/a.jpg');
  pfs.remove(root, 'originals');
  assert.ok(!fs.existsSync(path.join(root, 'originals')));
});

test('write: a link named like the temporary file is not followed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pfs-tmp-')), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pfs-out-'));
  fs.writeFileSync(path.join(outside, 'victim'), 'keep');
  fs.mkdirSync(path.join(root, 'view'));
  fs.symlinkSync(path.join(outside, 'victim'), path.join(root, 'view', `a.jpg.${process.pid}.tmp`));
  pfs.write(root, 'view/a.jpg', new Uint8Array([7]));
  assert.strictEqual(fs.readFileSync(path.join(outside, 'victim'), 'utf8'), 'keep');
  assert.deepStrictEqual([...fs.readFileSync(path.join(root, 'view', 'a.jpg'))], [7]);
});

test('photos folder itself a link to elsewhere — its target is not treated as the photos folder', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pfs-link-'));
  const outside = path.join(base, 'outside'), profile = path.join(base, 'profile');
  fs.mkdirSync(outside); fs.mkdirSync(profile);
  fs.writeFileSync(path.join(outside, 'secret.jpg'), 'x');
  fs.symlinkSync(outside, path.join(profile, 'photos'));
  const root = path.join(profile, 'photos');
  assert.throws(() => pfs.read(root, 'secret.jpg'), /недопустимый путь/);
  assert.throws(() => pfs.write(root, 'a.jpg', new Uint8Array([1])), /недопустимый путь/);
  assert.throws(() => pfs.remove(root, 'secret.jpg'), /недопустимый путь/);
  assert.ok(fs.existsSync(path.join(outside, 'secret.jpg')));
  // папки photos ещё нет — первая запись её создаёт
  const fresh = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pfs-new-')), 'photos');
  pfs.write(fresh, 'photos.js', new TextEncoder().encode('window.PHOTOS_INDEX = {"photos":{}};'));
  assert.ok(fs.existsSync(path.join(fresh, 'photos.js')));
});

test('indexScript: only data reaches the page — code in photos.js is never executed', () => {
  const root = tmp();
  assert.strictEqual(pfs.indexScript(root).js, 'window.PHOTOS_INDEX = undefined;\n', 'нет файла — пусто');
  fs.writeFileSync(path.join(root, 'photos.js'), '// Собрано страницей\nwindow.PHOTOS_INDEX = {"version":1,"photos":{"a.jpg":{"date":"2026-11-21"}}};\n');
  const ok = pfs.indexScript(root);
  assert.strictEqual(ok.js, 'window.PHOTOS_INDEX = {"version":1,"photos":{"a.jpg":{"date":"2026-11-21"}}};\n');
  assert.strictEqual(ok.error, undefined);
  for (const evil of ['window.health.setWeight("2026-01-01", 1); window.PHOTOS_INDEX = {"photos":{}};',
                      'window.PHOTOS_INDEX = (()=>{ fetch("x"); return {photos:{}}; })();',
                      'window.PHOTOS_INDEX = {"photos":{}}; alert(1);', 'window.PHOTOS_INDEX = [1];']) {
    fs.writeFileSync(path.join(root, 'photos.js'), evil);
    const r = pfs.indexScript(root);
    assert.ok(!/health|fetch|alert/.test(r.js), evil);
    assert.match(r.js, /^window\.PHOTOS_INDEX = (undefined|\{"photos":\{\}\});\n$/, evil);
  }
});
