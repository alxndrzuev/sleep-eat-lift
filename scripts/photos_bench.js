#!/usr/bin/env node
// Проверочный набор фото (docs/superpowers/specs/2026-11-27-photo-recognition-design.md, docs/06 → «Проверочный набор»).
// Где лежит: публичные фото и их кэш — в проекте, photo-bench/ (в .gitignore; PHOTO_BENCH — другая папка; на другом
// компьютере — `fetch --yes`, потом `detect`). Всё, что получено из снимков пользователя (свои, доснятые), — отдельно,
// не в git: PHOTO_BENCH_OWN, по умолчанию photo-bench-own/ в корне репозитория (в .gitignore; public_check следит, что не в git).
//
//   node scripts/photos_bench.js detect [--source coco|own|extra|all] (по умолчанию coco) [--profile <id>] [--limit N] [--min-detect X] [--side N] [--pad P]
//        поиск фигуры (Electron без окна, библиотеки приложения) → кэш; уже посчитанное не повторяет. Как в приложении:
//        обычный прогон + прогон с полем (повтор там, где фигура не нашлась); --no-retry — без второго
//   node scripts/photos_bench.js fetch [--yes] [--max N]
//        публичные фото COCO 2017 val: без --yes — только что и откуда скачает; с --yes — разметка (архив 241 МБ, из него
//        остаётся person_keypoints_val2017.json) и подходящие снимки поштучно → photo-bench/public/
//   node scripts/photos_bench.js eval [--baseline] [--no-retry] [--min-detect X] [--side N] [--pad P] [--profile <id>] [--height-cm N]
//        оценка кэша текущим portal/photos_core.js → консоль и photo-bench/report.md (только сводные цифры); --baseline — до
//        правок алгоритма сохранить исходную точку (позы и выровненные точки целых своих снимков) в PHOTO_BENCH_OWN/baseline.json
//        + разделы зон (если был `zones`): повторяемость, шум по сериям, до/после уточнения края (на общих датах), планка
//        «А готово»; мм — по росту --height-cm N (важнее), иначе height_cm из индекса фото профиля, иначе в % от замера
//        (рост никуда не пишется); раздел «макушка и подошвы по краю снимка» (уточнены в прогоне zones; в приложение не взято):
//        согласованность целых по позам, сдвиг против исходной точки, σ зон — с уточнением и без
//   node scripts/photos_bench.js zones [--profile <id>] [--sheet [--tile K]] [--dump] [--only ГГГГ-ММ-ДД]
//        свои снимки поз с зонами (плечи, руки, живот): замеры по уточнённому краю и по голой маске на вариантах дрожания (full,
//        два среза ±3 %, копия для поиска 920 и 1126, зеркало) → PHOTO_BENCH_OWN/zones/<sha>.json (поменялся код photos_zones.js,
//        photos_app.js, photos_core.js — пересчёт сам); --sheet — ещё листы для глаз PHOTO_BENCH_OWN/sheets/<линия>.jpg (вырезки
//        всех серий, контур: зелёный — край уверенный, оранжевый — выброс, заменён по соседям, красный — неуверенный; синие —
//        отрезки замера; --tile K — масштаб вырезки, по умолчанию 0.25). Масштаб вырезок — из кэша поиска (сначала detect --source own);
//        --dump — ещё контуры всех вариантов → PHOTO_BENCH_OWN/dump/<sha>.json (разбор замеров без снимков); --only — одна дата
//   доснятые снимки (поза — в начале имени: side_arms_1.jpg) — в PHOTO_BENCH_OWN/extra/
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const B = require('./photos_bench_lib.js');
const Z = globalThis.PhotosZones;                       // подключает photos_bench_lib.js

const ROOT = path.join(__dirname, '..');
const BENCH = process.env.PHOTO_BENCH || path.join(ROOT, 'photo-bench');
const PRIVATE = process.env.PHOTO_BENCH_OWN || path.join(__dirname, '..', 'photo-bench-own');
const SOURCES = ['coco', 'own', 'extra'];
const MODEL = 'pose_landmarker_full';

/** --ключ значение → {ключ: значение}; первое слово — команда. */
function parseArgs(argv) {
  const o = {cmd: argv[0]};
  for (let i = 1; i < argv.length; i++) {
    const m = /^--(.+)$/.exec(argv[i]);
    if (!m) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) o[m[1]] = true; else { o[m[1]] = next; i++; }
  }
  return o;
}

/** Параметры поиска фигуры (от них зависит результат MediaPipe) и папки кэша под них: dir — общая (params.json),
 *  dirs[источник] — coco в проекте, свои и доснятые — вне проекта. */
function params(o) {
  const D = globalThis.PhotosCore.DETECT;               // как в приложении (portal/photos_core.js)
  const p = {model: MODEL, side: o.side ? Number(o.side) : D.side, minDetect: o['min-detect'] ? Number(o['min-detect']) : D.minDetect};
  if (o.pad) p.pad = Number(o.pad);                     // без --pad — тот же ключ кэша, что до появления поля
  const tag = 'p' + crypto.createHash('sha1').update(JSON.stringify(p)).digest('hex').slice(0, 8);
  return {p, dir: path.join(BENCH, 'cache', tag),
          dirs: {coco: path.join(BENCH, 'cache', tag, 'coco'), own: path.join(PRIVATE, 'cache', tag, 'own'), extra: path.join(PRIVATE, 'cache', tag, 'extra')}};
}

/** Задания на поиск фигуры по источникам. */
function jobs(o) {
  const src = o.source || 'coco', limit = o.limit ? Number(o.limit) : Infinity, out = [];
  if (src === 'own' || src === 'all') {
    const dir = require('./csv.js').profileDir(process.env, undefined, o.profile || null);
    if (!dir) throw new Error('Папка данных не найдена: откройте SEL и выберите её (или HEALTH_DATA=<папка>)');
    const photos = path.join(dir, 'photos'), idx = path.join(photos, 'photos.js');
    if (fs.existsSync(idx)) out.push(...B.ownJobs(B.readIndex(idx), photos).slice(0, limit).map(j => Object.assign(j, {source: 'own', crops: null})));
  }
  if (src === 'extra' || src === 'all')
    out.push(...B.extraJobs(path.join(PRIVATE, 'extra'), console.warn).slice(0, limit).map(j => Object.assign(j, {source: 'extra', crops: null})));
  if (src === 'coco' || src === 'all') {
    const f = path.join(BENCH, 'public', 'coco.json');
    if (fs.existsSync(f)) out.push(...JSON.parse(fs.readFileSync(f, 'utf8')).slice(0, limit)
      .map(c => ({source: 'coco', id: c.id, file: path.join(BENCH, 'public', 'coco', c.file), pose: c.truth.pose, sha: c.id,
                  crops: B.cocoCrops(c), gt: c.kps})).filter(j => fs.existsSync(j.file)));
  }
  return out;
}

const ANN_URL = 'http://images.cocodataset.org/annotations/annotations_trainval2017.zip';
const ANN_FILE = 'annotations/person_keypoints_val2017.json';

function fetchCoco(o) {
  const pub = path.join(BENCH, 'public'), ann = path.join(pub, 'person_keypoints_val2017.json');
  if (!o.yes) {
    console.log(`Скачает:\n  ${ANN_URL} — архив разметки, 241 МБ (останется только ${path.basename(ANN_FILE)}, ~10 МБ)` +
      `\n  подходящие снимки COCO val2017 поштучно с images.cocodataset.org (несколько сотен, ~150 КБ каждый)\n  → ${pub}` +
      `\nЗапуск: node scripts/photos_bench.js fetch --yes`);
    return 0;
  }
  fs.mkdirSync(path.join(pub, 'coco'), {recursive: true});
  const curl = (url, out) => spawnSync('curl', ['-fsSL', '--retry', '2', '-o', out, url], {stdio: 'inherit'}).status === 0;
  if (!fs.existsSync(ann)) {
    const zip = path.join(pub, 'annotations.zip');
    console.log('разметка…');
    if (!curl(ANN_URL, zip)) throw new Error('не скачался ' + ANN_URL);
    const r = spawnSync('unzip', ['-o', '-j', zip, ANN_FILE, '-d', pub], {stdio: 'inherit'});
    fs.rmSync(zip, {force: true});
    if (r.status !== 0) throw new Error('не распаковался ' + ANN_FILE);
  }
  let sel = B.cocoSelect(JSON.parse(fs.readFileSync(ann, 'utf8')));
  if (o.max) sel = sel.slice(0, Number(o.max));
  const by = {};
  for (const c of sel) by[c.truth.pose || 'unclear'] = (by[c.truth.pose || 'unclear'] || 0) + 1;
  console.log(`отобрано людей: ${sel.length}`, by);
  let n = 0;
  for (const c of sel) {
    const f = path.join(pub, 'coco', c.file);
    if (!fs.existsSync(f) && !curl(c.url, f)) { console.log('не скачался ' + c.url); continue; }
    if (++n % 50 === 0) console.log(`${n}/${sel.length}`);
  }
  fs.writeFileSync(path.join(pub, 'coco.json'), JSON.stringify(sel));
  console.log(`снимков: ${n} → ${path.join(pub, 'coco')}`);
  return 0;
}

/** Поиск фигуры как в приложении: обычный прогон и прогон с полем (повтор, где фигура не нашлась); --pad — только он. */
function detect(o) {
  const runs = o.pad || o['no-retry'] ? [o] : [o, Object.assign({}, o, {pad: globalThis.PhotosCore.DETECT.retryPad})];
  let code = 0;
  for (const r of runs) code = code || detectRun(r);
  return code;
}

function detectRun(o) {
  const {p, dir, dirs} = params(o), list = jobs(o);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'params.json'), JSON.stringify(p, null, 1));
  const file = path.join(os.tmpdir(), `photo-bench-jobs-${process.pid}.json`);   // в задании — пути к своим снимкам: не в проект
  console.log(`снимков: ${list.length}, кэш: ${[...new Set(list.map(j => dirs[j.source]))].join(', ') || '—'}`);
  return runBench(file, {cacheDirs: dirs, params: p, jobs: list});
}

/** Задание (пути к своим снимкам) → временный файл вне проекта → Electron без окна; файл удаляется всегда. */
function runBench(file, cfg) {
  try {
    fs.writeFileSync(file, JSON.stringify(cfg));
    const electron = require(path.join(ROOT, 'desktop', 'node_modules', 'electron'));
    const r = spawnSync(electron, [path.join(ROOT, 'desktop', 'bench', 'photos_detect.js'), file], {stdio: 'inherit'});
    if (r.error || r.status === null) { console.error('Прогон не завершился: ' + (r.error ? r.error.message : 'сигнал ' + r.signal)); return 1; }
    return r.status;
  } finally { fs.rmSync(file, {force: true}); }
}

/** Все записи кэша под параметры (все источники). */
function readCache(dirs) {
  const out = [];
  for (const d of Object.values(dirs)) if (fs.existsSync(d))
    for (const f of fs.readdirSync(d)) if (f.endsWith('.json')) out.push(JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')));
  return out;
}

/** Записи кэша только про нынешние снимки (тот же sha и параметры): старые записи заменённых снимков и одноимённые
 *  другого профиля в оценку не идут. */
function freshFor(o, recs) {
  const p = params(o).p, by = new Map();
  // задания — по всем источникам, что есть в кэше (не только --source и без --limit): eval оценивает весь кэш
  for (const source of new Set(recs.map(r => r.source)))
    try { for (const j of jobs(Object.assign({}, o, {source, limit: undefined}))) by.set(`${j.source}|${j.id}`, j); }
    catch (e) { console.warn(`кэш ${source} не проверить: ${e.message}`); }
  return recs.filter(r => B.cacheFresh(r, by.get(`${r.source}|${r.id}`), p));
}

/** Кэш поиска под параметры; без --pad и --no-retry — с повтором с полем, как в приложении. */
function cacheEntries(o) {
  const entries = freshFor(o, readCache(params(o).dirs));
  if (entries.length && !o.pad && !o['no-retry']) {
    const po = Object.assign({}, o, {pad: globalThis.PhotosCore.DETECT.retryPad});
    const retry = freshFor(po, readCache(params(po).dirs));
    if (retry.length) return B.mergeRetry(entries, retry);
    console.warn('нет прогона с полем — оценка без повтора (node scripts/photos_bench.js detect)');
  }
  return entries;
}

/** Папка photos профиля и её индекс (null — индекса нет). */
function ownIndex(o) {
  const dir = require('./csv.js').profileDir(process.env, undefined, o.profile || null);
  if (!dir) throw new Error('Папка данных не найдена: откройте SEL и выберите её (или HEALTH_DATA=<папка>)');
  const photos = path.join(dir, 'photos'), idx = path.join(photos, 'photos.js');
  return {photos, index: fs.existsSync(idx) ? B.readIndex(idx) : null};
}

/** Записи кэша поиска только снимков профиля (масштаб s — подгонка по его снимкам, как в приложении). */
const mine = (entries, index) => entries.filter(e => e.source === 'own' && index && index.photos && index.photos[e.id]);

/** Параметры замеров зон (в ключ кэша): поиск фигуры как в приложении + дрожание. */
function zoneParams() {
  const D = globalThis.PhotosCore.DETECT;
  return {model: MODEL, side: D.side, minDetect: D.minDetect, retryPad: D.retryPad, amp: B.JITTER, sides: B.ZONE_SIDES, variants: B.ZONE_VARIANTS};
}

/** Замеры зон своих снимков по вариантам дрожания (Electron без окна) → PRIVATE/zones; --sheet — листы в PRIVATE/sheets. */
function zones(o) {
  const {photos, index} = ownIndex(o);
  if (!index) throw new Error('В профиле нет фото');
  const s = B.scalesOf(mine(cacheEntries({profile: o.profile}), index)), text = B.zonesText(), p = zoneParams();
  if (o.sheet && !Object.keys(s).length) console.warn('нет кэша поиска своих снимков — листы по масштабу из индекса (node scripts/photos_bench.js detect --source own)');
  const list = B.ownJobs(index, photos).filter(j => Z.zonesFor(j.pose).length && fs.existsSync(j.file)).sort((a, b) => a.id < b.id ? -1 : 1)
    .map(j => { const q = index.photos[j.id]; return Object.assign(j, {date: q.date, s: s[j.id] || q.sfit || q.s || null, key: B.zonesKey({sha: j.sha, pose: j.pose, zonesText: text, params: p})}); });
  const file = path.join(os.tmpdir(), `photo-bench-zones-${process.pid}.json`);   // пути к своим снимкам — не в проект
  console.log(`снимков с зонами: ${list.length} → ${path.join(PRIVATE, 'zones')}`);
  return runBench(file, {mode: 'zones', zonesDir: path.join(PRIVATE, 'zones'), sheetsDir: o.sheet ? path.join(PRIVATE, 'sheets') : null,
    dumpDir: o.dump ? path.join(PRIVATE, 'dump') : null, tile: o.tile ? Number(o.tile) : undefined, params: p,
    jobs: o.only ? list.filter(j => j.date === o.only) : list});
}

/** Записи кэша зон под нынешний код зон и индекс профиля → {recs, index}; null — зон не считали (или нет папки данных). */
function zoneRecords(o) {
  const zdir = path.join(PRIVATE, 'zones');
  if (!fs.existsSync(zdir)) return null;
  let index;
  try { ({index} = ownIndex(o)); } catch (e) { console.warn(`зоны: ${e.message} — разделы зон пропущены`); return null; }
  const text = B.zonesText(), p = zoneParams(), recs = [];
  let stale = 0;
  for (const f of fs.readdirSync(zdir)) if (f.endsWith('.json')) {
    const r = JSON.parse(fs.readFileSync(path.join(zdir, f), 'utf8'));
    if (r.key === B.zonesKey({sha: r.sha, pose: r.pose, zonesText: text, params: p})) recs.push(r); else stale++;
  }
  if (stale) console.warn(`зоны: ${stale} записей под прежний код зон — не в счёт (node scripts/photos_bench.js zones)`);
  const photos = (index && index.photos) || {};
  return {recs: recs.filter(r => photos[r.id] && (!photos[r.id].sha || photos[r.id].sha === r.sha)), index: index || {photos: {}}};
}

/** Цифры зон: масштаб s — alignAll по точкам записей поиска entries (с уточнёнными макушкой и подошвами или без). */
function zonesEval(o, zr, entries) {
  const heightCm = o['height-cm'] ? Z.parseHeight(o['height-cm']) : null;
  return B.evaluateZones(zr.recs, {index: zr.index, heightCm, s: B.scalesOf(mine(entries, zr.index))});
}

function evalCmd(o) {
  const {p} = params(o), raw = cacheEntries(o);
  if (!raw.length) throw new Error('Кэш пуст — сначала: node scripts/photos_bench.js fetch --yes, потом detect');
  // макушка и подошвы — по маске, как в приложении; по краю снимка (из прогона zones) — только в разделе «с уточнением и без»
  const zr = zoneRecords(o);
  const bf = path.join(PRIVATE, 'baseline.json');         // из своих снимков — вне проекта
  if (o.baseline) {
    fs.mkdirSync(PRIVATE, {recursive: true});
    const b = B.baselineOf(raw);
    fs.writeFileSync(bf, JSON.stringify(b));
    console.log(`исходная точка: ${Object.keys(b).length} снимков → ${bf}`);
  }
  const baseline = fs.existsSync(bf) ? JSON.parse(fs.readFileSync(bf, 'utf8')) : null, stats = B.evaluate(raw, {baseline});
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const zones = zr && zr.recs.length ? zonesEval(o, zr, raw) : null;
  const refine = zr && zr.recs.length ? B.reportRefine(B.refineStats(raw, zr.recs, {baseline}), zones, zonesEval(o, zr, B.withRefined(raw, B.refinedOf(zr.recs)))) : null;
  const text = B.report(stats, {date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`, params: p}) +
    (zones ? '\n' + B.reportZones(zones) : '') + (refine ? '\n' + refine : '');
  fs.mkdirSync(BENCH, {recursive: true});
  fs.writeFileSync(path.join(BENCH, 'report.md'), text);
  console.log(text);
  return 0;
}

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  const cmds = {detect, fetch: fetchCoco, eval: evalCmd, zones};
  if (!cmds[o.cmd]) { console.error('Команды: ' + Object.keys(cmds).join(', ') + ' (см. начало scripts/photos_bench.js)'); process.exit(1); }
  try { process.exit(cmds[o.cmd](o)); } catch (e) { console.error('ОШИБКА: ' + e.message); process.exit(1); }
}

module.exports = {parseArgs, params, BENCH, PRIVATE, SOURCES, cacheEntries, ownIndex, mine};
