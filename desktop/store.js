// Данные пользователя приложения: CSV в «Документы/SEL/data» — единственный код записи (им же пишет scripts/csv.js)
// (колонки по схеме, сортировка по ключу, LF, числа без лишних нулей); RAW для страниц портала — dataJs(), из CSV в момент запроса.
const fs = require('node:fs');
const path = require('node:path');
const SCHEMA = require('./schema.json');
const {pyRound} = require('./pyround');

const TEXT = new Set(SCHEMA.text);
const README_MARK = '# Папка данных SEL';   // первая строка desktop/data_readme.md — так узнаём свой README

function dataDir(documents) { return path.join(documents, 'SEL', 'data'); }

const keyOf = name => SCHEMA.key[name] || 'date';
const sortOf = name => SCHEMA.sort[name] || keyOf(name);

/** Папки, CSV с заголовками и README.md; существующие CSV не трогает. → имена созданных CSV.
 *  data.js прежних версий (копия CSV на диске) удаляет: страницы получают данные прямо из CSV (dataJs).
 *  meta.json прежних версий (только alcohol_from — с какого утра размечать алкоголь) удаляет; в нём есть что-то ещё
 *  (план, журнал из самых старых версий) — не трогает. */
function init(dir) {
  for (const sub of ['', 'secrets', 'photos']) fs.mkdirSync(path.join(dir, sub), {recursive: true});
  for (const old of ['data.js', 'data.js.tmp']) fs.rmSync(path.join(dir, old), {force: true});
  const meta = path.join(dir, 'meta.json');
  let old = null;
  try { old = JSON.parse(fs.readFileSync(meta, 'utf8')); } catch (e) {}   // нет файла или не JSON — не трогаем
  if (old && typeof old === 'object' && !Array.isArray(old) && Object.keys(old).every(k => k === 'alcohol_from')) fs.rmSync(meta);
  const created = [];
  for (const [name, cols] of Object.entries(SCHEMA.schema)) {
    const f = path.join(dir, name);
    if (!fs.existsSync(f)) { fs.writeFileSync(f, cols.join(',') + '\n'); created.push(name); }
  }
  writeReadme(dir);
  return created;
}

// ---------- CSV ----------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (q) throw new Error('кавычка не закрыта — файл обрезан или испорчен');   // иначе остаток файла стал бы одной ячейкой
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const quote = v => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;

/** CSV → [{колонка: строка}] (пустой список, если файла нет); заголовок сверяется со схемой. */
function read(dir, name) {
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) return [];
  let parsed;
  try { parsed = parseCsv(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(`${name}: ${e.message}`); }
  const [head, ...rows] = parsed;
  if (!head) return [];                                                  // пустой файл (0 байт) — строк нет
  const cols = SCHEMA.schema[name], dropped = (SCHEMA.dropped || {})[name] || [];
  // новые колонки добавляются только в конец: старый файл без них читается (пустыми), при записи они появятся;
  // убранные из схемы (schema.json → dropped) в старом файле пропускаются и исчезают при записи
  const kept = head.filter(c => !dropped.includes(c));
  // в тексте ошибки (он уходит в журнал) — заголовок, только если он похож на заголовок: без заголовка первой строкой
  // стоят данные человека
  if (cols && kept.join(',') !== cols.slice(0, kept.length).join(','))
    throw new Error(`${name}: заголовок ${head.every(c => /^[\p{L}_][\p{L}\p{N}_ ]*$/u.test(c)) ? `«${head}»` : 'не тот (первая строка — не названия колонок)'}, ожидался «${cols}»`);
  const all = cols || head;
  // ячеек больше, чем колонок: разбор сбился (запятая без кавычек) — не читаем, иначе следующая запись потеряет данные.
  // В ошибке — только номер строки, не её содержимое (ошибка уходит в журнал)
  const bad = rows.findIndex(r => r.length > head.length && r.slice(head.length).some(c => c !== ''));
  if (bad >= 0) throw new Error(`${name}, строка ${bad + 2}: ячеек больше, чем колонок`);
  return rows.filter(r => r.length > 1 || r[0] !== '').map(r => Object.fromEntries(all.map(c => [c, r[head.indexOf(c)] ?? ''])));
}

function sortedRows(name, rows) {
  const k = sortOf(name), key = r => name === 'events.csv' ? String(r[k] || '').trim() : r[k] || '';
  return rows.slice().sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
}

function write(dir, name, rows) {
  const cols = SCHEMA.schema[name], sorted = sortedRows(name, rows);
  const lines = [cols.join(',')].concat(sorted.map(r => cols.map(c => quote(r[c] == null ? '' : String(r[c]))).join(',')));
  atomicWrite(path.join(dir, name), lines.join('\n') + '\n');
  return sorted;   // порядок записанных строк для проверки перед откатом
}

/** Откат после сбоя записи второй таблицы. Захватываем текущий файл переименованием и
 *  проверяем именно его. Если за это время на прежнее место уже записали файл, не заменяем
 *  его: обе версии для восстановления остаются внутри профиля. */
function restore(dir, name, before, written) {
  const tmp = fs.mkdtempSync(path.join(dir, 'sel-restore-')), current = path.join(tmp, 'current');
  const dest = path.join(dir, name), saved = path.join(current, name);
  try {
    fs.mkdirSync(current);
    write(tmp, name, before);
    fs.renameSync(dest, saved);
    let unchanged = false;
    try { unchanged = require('node:util').isDeepStrictEqual(read(current, name), written); }
    finally {
      const src = unchanged ? path.join(tmp, name) : saved;
      try { fs.linkSync(src, dest); }  // установка без замены чужого файла
      catch (e) {
        if (e.code === 'EEXIST') throw e;
        fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);   // том без жёстких ссылок
      }
    }
    if (!unchanged) throw new Error('файл изменился');
  } catch {
    throw new Error('Не удалось сохранить утреннюю отметку, откат отменён. Проверьте вечер. Копии в папке профиля: ' + path.basename(tmp));
  }
  fs.rmSync(tmp, {recursive: true, force: true});
}

/** Записать файл целиком: во временный рядом (новый, свой у процесса — не по чужой ссылке и не поверх записи
 *  scripts/csv.js), потом переименовать. */
function atomicWrite(f, data, opts = {}) {
  const tmp = `${f}.${process.pid}.tmp`;
  fs.rmSync(tmp, {force: true});                     // ссылка с таким именем — удаляется сама ссылка, не её цель
  try {
    fs.writeFileSync(tmp, data, Object.assign({flag: 'wx'}, opts));
    fs.renameSync(tmp, f);
  } catch (e) { fs.rmSync(tmp, {force: true}); throw e; }
}

/** Число для CSV, как lib.fmt_num: до 0,01, без лишних нулей (72.0 → "72", 72.50 → "72.5"). */
function fmtNum(x) {
  const r = pyRound(Number(x), 2);
  return String(r);
}

/** Файлы, где строки различаются не только ключом (schema.json → no_upsert), по ключу не пишем и не удаляем. */
function keyedOk(name) {
  if ((SCHEMA.no_upsert || []).includes(name)) throw new Error(name + ': запись только через приложение (строки различаются не только ключом)');
}

/** {ключ: {колонка: значение}} → обновить/добавить (null не затирает). → {added, updated, total}. */
function upsert(dir, name, fresh) {
  keyedOk(name);
  const k = keyOf(name), cols = SCHEMA.schema[name];
  const cur = new Map(read(dir, name).map(r => [r[k], r]));
  let added = 0, updated = 0;
  for (const [kv, vals] of Object.entries(fresh)) {
    let row = cur.get(kv); const isNew = !row;
    if (isNew) { row = Object.fromEntries(cols.map(c => [c, ''])); row[k] = kv; cur.set(kv, row); added++; }
    let changed = false;
    for (const [c, v] of Object.entries(vals)) {
      if (v == null || !cols.includes(c)) continue;
      const s = typeof v === 'number' ? fmtNum(v) : String(v);
      if (row[c] !== s) { row[c] = s; changed = true; }
    }
    if (changed && !isNew) updated++;
  }
  write(dir, name, [...cur.values()]);
  return {added, updated, total: cur.size};
}

/** Удалить строки по ключам. → сколько удалено. */
function remove(dir, name, keys) {
  keyedOk(name);
  const k = keyOf(name), drop = new Set(keys);
  const rows = read(dir, name), keep = rows.filter(r => !drop.has(r[k]));
  if (keep.length !== rows.length) write(dir, name, keep);
  return rows.length - keep.length;
}

// ---------- RAW для страниц портала ----------
/** Строки CSV для портала: числа — числами (кроме schema.json → text), пустое → null, по дате. */
function load(dir, name, rows = read(dir, name)) {
  return rows.map((row, i) => {
    const r = {};
    for (const [c, v0] of Object.entries(row)) {
      // Сверяем с исходным описанием при правке вечера, в том числе с пробелами по краям.
      const v = name === 'events.csv' && c === 'description' ? v0 : (v0 || '').trim();
      if (TEXT.has(c)) { r[c] = v || null; continue; }
      if (!v) { r[c] = null; continue; }
      const x = Number(v.replace(',', '.'));
      if (Number.isNaN(x)) throw new Error(`${name}, строка ${i + 2}: «${c}» = «${v}» — не число`);   // +2: заголовок и счёт с 1
      r[c] = x;
    }
    return r;
  }).sort((a, b) => { const x = a.date || a.start || '', y = b.date || b.start || ''; return x < y ? -1 : x > y ? 1 : 0; });
}

function readJson(f) {
  try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; } catch (e) { return {}; }
}

/** Подключённые модули — как lib.modules (fatsecret, photos, whoop; telegram в приложении нет). */
function modules(dir) {
  const out = [];
  if (readJson(path.join(dir, 'secrets', 'fatsecret.json')).access_token) out.push('fatsecret');
  out.push('photos');
  if (readJson(path.join(dir, 'secrets', 'whoop.json')).refresh_token) out.push('whoop');
  return out;
}

// ---------- sync.json: когда сервис последний раз обновился успешно ({fatsecret: ISO, whoop: ISO}) ----------
const SYNC = 'sync.json';
const readSync = dir => readJson(path.join(dir, SYNC));
function saveSync(dir, name, iso) {
  const f = path.join(dir, SYNC);
  fs.writeFileSync(f + '.tmp', JSON.stringify(Object.assign(readSync(dir), {[name]: iso}), null, 2) + '\n');
  fs.renameSync(f + '.tmp', f);
}

function raw(dir, today, mods) {
  // испорченный файл (не тот заголовок, не число) — таблица пустая, ошибка — страницам (Nav покажет), файл не трогаем:
  // приложение открывается, а исправить файл можно руками
  const tables = {}, errors = [];
  for (const name of Object.keys(SCHEMA.schema)) {
    try { tables[name] = load(dir, name); } catch (e) { tables[name] = []; errors.push(e.message); }
  }
  return {tables, modules: mods || modules(dir), updated: today, sync: readSync(dir), errors};
}

/** Скрипт app://h/data/data.js — `const RAW = …` из CSV прямо сейчас (на диск не пишется); расчёт — portal/dataset.js. */
function dataJs(dir, today, mods, profileEpoch) {
  return '// Собрано приложением SEL из CSV при открытии страницы; расчёт — portal/dataset.js\nconst RAW = ' +
    JSON.stringify({...raw(dir, today, mods), profileEpoch}) + ';\n';
}

/** README.md в папке данных — описание файлов для того, кто читает папку (человек или LLM); шаблон — data_readme.md.
 *  Чужой README.md (не начинается с заголовка шаблона) не трогаем: папку могли выбрать вместе с ним. */
function writeReadme(dir) {
  const want = fs.readFileSync(path.join(__dirname, 'data_readme.md'), 'utf8'), f = path.join(dir, 'README.md');
  if (fs.existsSync(f)) {
    const cur = fs.readFileSync(f, 'utf8');
    if (cur === want || !cur.startsWith(README_MARK)) return;
  }
  fs.writeFileSync(f + '.tmp', want);
  fs.renameSync(f + '.tmp', f);
}

module.exports = {dataDir, init, read, write, sortedRows, restore, upsert, remove, load, raw, dataJs, writeReadme, modules, fmtNum, readJson, readSync, saveSync, SCHEMA, atomicWrite};
