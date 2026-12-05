#!/usr/bin/env node
// Проверка перед коммитом в публичный репозиторий: в файлах проекта нет личного из папки данных.
//
// Ищет в каждом файле, который попадёт в git (отслеживаемые и новые, не игнорируемые; кроме portal/vendor — сторонние
// библиотеки с хэшами) — и в рабочей копии, и в версии из индекса git (её заберёт коммит), строки CSV, id тренировок Whoop, id и названия продуктов из дневника (food_entries.csv), значения из secrets/*.json и строки личных
// документов data/docs/*.md. Почта автора коммитов — только noreply GitHub.
//
//   node scripts/public_check.js            # код выхода 1 — нашлось личное (что и где; значения секретов не печатаются)
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {rootDir, allDirs} = require('./csv');
const store = require('../desktop/store');

const ROOT = path.join(__dirname, '..');
const DATE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?(Z|[+-]\d{2}:?\d{2})?$/;
const SKIP = ['portal/vendor/'];
const PRIVATE_DIRS = ['secrets/', 'photo-bench-own/', 'dist/'];   // в репозитории, но только в .gitignore: ключи приложений, свои снимки набора, сборки
const PRIVATE_FILES = ['CLAUDE.local.md'];                      // личные заметки проекта — только в .gitignore

/** Все строки и числа из JSON (вглубь), кроме true/false и null. */
function strings(v, out = []) {
  if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => strings(x, out));
  else if (typeof v === 'string' || typeof v === 'number') out.push(String(v));
  return out;
}

const lines = f => fs.readFileSync(f, 'utf8').split(/\r?\n/);
const list = (dir, ext) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort() : [];

/** Map {строка: вид} — что не должно встречаться в публичных файлах. */
function needles(data) {
  const out = new Map();
  for (const f of list(data, '.csv')) {
    const rows = lines(path.join(data, f)).slice(1);
    // пустые колонки в конце строки (новые колонки схемы) не мешают узнать строку, скопированную до них
    for (const raw of rows) {
      const r = raw.replace(/,+$/, '');
      if (raw.length >= 25) out.set(raw, `строка ${f}`);
      if (r.length >= 25) out.set(r, `строка ${f}`);
      // вес — короткая строка «дата,вес»: её копия в публичном файле — тоже личное
      if (f === 'body.csv' && /^\d{4}-\d{2}-\d{2},\d/.test(r)) out.set(r.split(',').slice(0, 2).join(','), 'вес из body.csv');
    }
    if (f === 'whoop_workouts.csv')
      for (const r of rows) { const id = r.split(',')[0]; if (id.length >= 12) out.set(id, 'id тренировки Whoop'); }
    if (f === 'food_entries.csv') {                                     // названия бывают в кавычках с запятыми — читаем как CSV
      let rows;
      try { rows = store.read(data, f); } catch (e) { rows = []; }
      for (const r of rows) {
        if (r.id.length >= 10) out.set(r.id, 'id записи дневника');
        if (r.name.length >= 12) out.set(r.name, 'продукт из дневника');
      }
    }
  }
  const sec = path.join(data, 'secrets');
  for (const f of list(sec, '.json')) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(sec, f), 'utf8')); } catch (e) { continue; }
    for (const s of strings(j))
      if (s.length >= 8 && !DATE.test(s) && !s.startsWith('http')) out.set(s, `значение из secrets/${f}`);
  }
  const docs = path.join(data, 'docs');
  for (const f of list(docs, '.md'))
    for (let line of lines(path.join(docs, f))) {
      line = line.trim();
      if (line.length >= 40 && !line.startsWith('|---') && !line.startsWith('---')) out.set(line, `строка личного документа ${f}`);
    }
  return out;
}

/** Файлы, которые попадут в git: в индексе (даже если в рабочей папке их уже нет) и новые не игнорируемые
 *  (кроме сторонних библиотек). */
function publicFiles(root) {
  const z = a => execFileSync('git', a, {cwd: root}).toString().split('\0').filter(Boolean);
  const staged = new Set(z(['ls-files', '-z', '--cached']));
  return [...new Set([...staged, ...z(['ls-files', '-z', '--others', '--exclude-standard'])])]
    .filter(p => !SKIP.some(s => p.startsWith(s)) && (staged.has(p) || fs.statSync(path.join(root, p), {throwIfNoEntry: false})?.isFile()));
}

/** Что проверять в файле: рабочая копия и версия в индексе git (её и заберёт коммит), если она другая. */
function contents(root, p) {
  const out = [];
  const st = fs.statSync(path.join(root, p), {throwIfNoEntry: false});
  if (st && st.isFile()) out.push(fs.readFileSync(path.join(root, p)));
  try {
    const idx = execFileSync('git', ['show', ':' + p], {cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28});
    if (!out.some(b => b.equals(idx))) out.push(idx);
  } catch (e) { /* не в индексе (новый файл) */ }
  return out;
}

/** [[файл, вид]] — что из папки данных нашлось в файлах (в рабочей копии или в индексе).
 *  data — папка или список папок (корень и все профили: csv.allDirs). */
function leaks(root, files, data) {
  const ns = [].concat(data).flatMap(d => [...needles(d)]).concat([...repoSecretNeedles(root)]).map(([s, kind]) => [Buffer.from(s), kind]);
  const out = [];
  for (const p of files) {
    const bufs = contents(root, p);
    for (const [n, kind] of ns) if (bufs.some(b => b.includes(n))) out.push([p, kind]);
  }
  return out;
}

/** Ссылки (symlink) в индексе git → пути. Ссылка уносит в публичный репозиторий путь этого компьютера. */
function symlinks(root) {
  return execFileSync('git', ['ls-files', '-s', '-z'], {cwd: root}).toString().split('\0')
    .filter(l => l.startsWith('120000 ')).map(l => l.slice(l.indexOf('\t') + 1));
}

/** Значения ключей приложений из secrets/ репозитория — их тоже не должно быть в публичных файлах. */
function repoSecretNeedles(root) {
  const out = new Map(), sec = path.join(root, 'secrets');
  for (const f of list(sec, '.json')) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(sec, f), 'utf8')); } catch (e) { continue; }
    for (const s of strings(j))
      if (s.length >= 8 && !DATE.test(s) && !s.startsWith('http')) out.set(s, `значение из secrets/${f} репозитория`);
  }
  return out;
}

/** Файлы, которые попадут в git, из папок, которые должны быть только в .gitignore. */
const privateTracked = files => files.filter(p => PRIVATE_DIRS.some(d => p.startsWith(d)) || PRIVATE_FILES.includes(p));

/** Почта для коммитов в этом репозитории — noreply GitHub. */
function authorOk(root) {
  try { return execFileSync('git', ['config', 'user.email'], {cwd: root}).toString().trim().endsWith('@users.noreply.github.com'); }
  catch (e) { return false; }
}

/** Есть ли с чем сверять: CSV или secrets/ в корне или в любом профиле (с 2.0 всё личное — в профилях). */
const hasData = data => !!data && fs.existsSync(data) &&
  allDirs(data).some(d => fs.existsSync(path.join(d, 'secrets')) || list(d, '.csv').length > 0);

function main() {
  const data = rootDir(), files = publicFiles(ROOT);
  // без папки данных SEL сверять CSV не с чем, но ключи репозитория, папки не для git, ссылки и почту — проверяем всегда
  if (!hasData(data)) console.log(`Папка данных не найдена (${data || 'не выбрана в SEL'}) — CSV сверять не с чем`);
  const found = leaks(ROOT, files, hasData(data) ? allDirs(data) : []);
  for (const [p, kind] of found) console.log(`ЛИЧНОЕ: ${p} — ${kind}`);
  for (const p of privateTracked(files)) {
    console.log(`ЛИЧНОЕ: ${p} — папка не для git (должна быть в .gitignore): git rm --cached ${p}`);
    found.push([p, 'папка не для git']);
  }
  for (const p of symlinks(ROOT)) {
    console.log(`ЛИЧНОЕ: ${p} — ссылка в git (путь этого компьютера): git rm --cached ${p}`);
    found.push([p, 'ссылка']);
  }
  if (!authorOk(ROOT)) {
    console.log('ЛИЧНОЕ: почта автора коммитов не noreply GitHub — git config user.email <id>+<логин>@users.noreply.github.com');
    found.push(['git config', 'почта']);
  }
  if (!found.length) console.log(`Чисто: ${files.length} файлов проверено`);
  return found.length ? 1 : 0;
}

if (require.main === module) process.exit(main());

module.exports = {needles, hasData, repoSecretNeedles, privateTracked, publicFiles, leaks, symlinks, authorOk, ROOT};
