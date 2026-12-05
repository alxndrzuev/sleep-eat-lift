// Файлы фото для страницы «Фото» в приложении — только внутри data/photos (страница сама строит из этого
// подобие FileSystemDirectoryHandle: portal/photos_fs.js). Любой путь наружу — ошибка «недопустимый путь».
const fs = require('node:fs');
const path = require('node:path');
const {atomicWrite} = require('./store');

function safe(root, rel, allowRoot = false) {
  const parts = String(rel).split('/');
  if (rel === '' && allowRoot) return root;
  if (rel === '' || parts.some(p => !p || p === '.' || p === '..' || p.includes('\\') || p.includes('\0')) || path.isAbsolute(rel))
    throw new Error('недопустимый путь: ' + rel);
  const p = path.join(root, ...parts);
  // корень — папка photos внутри настоящей папки профиля: если сама photos — ссылка наружу, её цель корнем не считается
  const parent = path.dirname(root), realParent = fs.realpathSync(parent), realRoot = path.join(realParent, path.basename(root));
  let probe = p;                                    // ближайший существующий предок не должен уводить наружу (симлинки)
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  const real = fs.realpathSync(probe);
  const ok = real === realRoot || real.startsWith(realRoot + path.sep) || (probe === parent && real === realParent);   // photos ещё нет
  if (!ok) throw new Error('недопустимый путь: ' + rel);
  return p;
}

function notFound(rel) { const e = new Error('нет файла: ' + rel); e.code = 'NotFoundError'; return e; }

function list(root, rel) {
  const p = safe(root, rel, true);
  if (!fs.existsSync(p)) throw notFound(rel);
  return fs.readdirSync(p, {withFileTypes: true}).filter(d => d.isFile() || d.isDirectory())
    .map(d => ({name: d.name, kind: d.isDirectory() ? 'directory' : 'file'})).sort((a, b) => (a.name < b.name ? -1 : 1));
}

function read(root, rel) {
  const p = safe(root, rel);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw notFound(rel);
  return new Uint8Array(fs.readFileSync(p));
}

function write(root, rel, bytes) {
  const p = safe(root, rel);
  fs.mkdirSync(path.dirname(p), {recursive: true});
  atomicWrite(p, Buffer.from(bytes));
}

function mkdir(root, rel) { fs.mkdirSync(safe(root, rel), {recursive: true}); }

/** Удалить файл (страница удаляет только файлы). Папку — только пустую: испорченная запись индекса, указавшая на
 *  originals/, не сотрёт все оригиналы. */
function remove(root, rel) {
  const p = safe(root, rel);
  if (!fs.existsSync(p)) throw notFound(rel);
  if (fs.lstatSync(p).isDirectory()) fs.rmdirSync(p); else fs.rmSync(p);
}

function exists(root, rel) {
  const p = safe(root, rel);
  return !fs.existsSync(p) ? null : fs.statSync(p).isDirectory() ? 'directory' : 'file';
}

const INDEX_HEAD = 'window.PHOTOS_INDEX = ';
/** Индекс фото (photos/photos.js, «window.PHOTOS_INDEX = {…};») → скрипт для страницы, собранный заново из одних данных:
 *  что бы ни лежало в файле (профиль от другого человека, восстановленная копия), странице не выполнится ничего, кроме
 *  присваивания JSON. Нет файла — undefined; не разбирается — undefined и error (страница его не перезапишет: photos_app
 *  читает индекс заново и откажется). → {js, error?}. */
function indexScript(root) {
  const f = path.join(root, 'photos.js');
  let text;
  try { text = fs.readFileSync(safe(root, 'photos.js')); } catch (e) { return {js: INDEX_HEAD + 'undefined;\n'}; }
  text = text.toString('utf8');
  const m = /PHOTOS_INDEX\s*=\s*([\s\S]*?);\s*$/.exec(text);
  let j = null;
  try { j = m && JSON.parse(m[1]); } catch (e) { /* ниже */ }
  if (!j || typeof j !== 'object' || Array.isArray(j) || !j.photos || typeof j.photos !== 'object' || Array.isArray(j.photos))
    return {js: INDEX_HEAD + 'undefined;\n', error: `${path.basename(f)}: не индекс фото`};
  return {js: INDEX_HEAD + JSON.stringify(j) + ';\n'};
}

module.exports = {list, read, write, mkdir, remove, exists, safe, indexScript};
