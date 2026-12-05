// Проверочный набор фото, шаг 1 — поиск фигуры (медленно, результат в кэш). Запускает scripts/photos_bench.js detect:
//   electron desktop/bench/photos_detect.js <jobs.json>
// jobs.json = {cacheDirs: {источник: папка}, params, jobs: [{source, id, file, pose, sha, crops | null, gt?}]}; crops null — свои снимки:
// варианты кадра (scripts/photos_bench_lib.js VARIANTS) режутся по точкам, найденным на целом снимке. Каждый вариант — ещё и
// зеркально. Кэш: <cacheDirs[source]>/<id>__<variant>.json (точки MediaPipe как есть, маска RLE, рамка среза, правильная поза).
// Режим zones (scripts/photos_bench.js zones): cfg = {mode: 'zones', zonesDir, sheetsDir | null, params, jobs: [{id, file, pose, sha,
// date, s, key}]} — замеры зон по вариантам дрожания (B.zoneVariants) → <zonesDir>/<sha>.json ({v, why, vMask, ms} и figs — макушка и
// подошвы по маске и по краю снимка, px; без контуров; zonesDir — только в PHOTO_BENCH_OWN, не в git); ключ не совпал — пересчёт. sheetsDir — ещё листы <sheetsDir>/<линия>.jpg (вырезки full с уточнённым контуром).
// dumpDir — ещё контуры и точки всех вариантов <dumpDir>/<sha>.json (разбор замеров в Node без снимков).
// Не часть приложения: main.js это не подключает, в сборку не входит.
'use strict';
const {app, BrowserWindow} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../../scripts/photos_bench_lib.js');

const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
const out = (job, variant) => path.join(cfg.cacheDirs[job.source], `${job.id}__${variant}.json`);
/** Запись кэша, если она про этот снимок (sha) и эти параметры; иначе null — пересчитать (имя файла — по id: одна дата и
 *  поза у двух профилей или заменённый оригинал дают то же имя). */
function cached(job, variant) {
  try { const r = JSON.parse(fs.readFileSync(out(job, variant), 'utf8')); return B.cacheFresh(r, job, cfg.params) ? r : null; }
  catch (e) { return null; }
}

async function main() {
  const win = new BrowserWindow({show: false, webPreferences: {backgroundThrottling: false}});
  await win.loadFile(path.join(__dirname, 'detect.html'));
  const call = (fn, ...args) => win.webContents.executeJavaScript(`Bench.${fn}(${args.map(a => JSON.stringify(a)).join(', ')})`);
  if (cfg.mode === 'zones') return zonesMain(win, call);
  let fresh = 0, n = 0;
  for (const job of cfg.jobs) {
    n++;
    fs.mkdirSync(cfg.cacheDirs[job.source], {recursive: true});
    const wanted = (job.crops ? job.crops.map(c => c.variant) : B.VARIANTS).flatMap(v => [v, v + '_mirror']);
    if (wanted.every(v => cached(job, v))) continue;
    try {
      const {w, h} = await call('load', fs.readFileSync(job.file).toString('base64'), path.basename(job.file));
      const save = (crop, r) => {
        const variant = crop.mirror ? crop.variant + '_mirror' : crop.variant;
        const mask = r.mask && {w: r.mask.w, h: r.mask.h, rle: B.rleEncode(Buffer.from(r.mask.b64, 'base64'))};
        const rec = {key: B.cacheKey({sha: job.sha, variant, params: cfg.params}), source: job.source, id: job.id, variant,
          truth: crop.mirror ? B.truthMirror(job.pose) : job.pose, crop: {x: crop.x, y: crop.y, w: crop.w, h: crop.h, mirror: crop.mirror},
          full: {w, h}, w: r.w, h: r.h, lm: r.lm, mask, ms: r.ms, params: cfg.params, gt: job.gt || null};
        fs.writeFileSync(out(job, variant), JSON.stringify(rec));
        fresh++;
        return rec;
      };
      const both = c => [Object.assign({}, c, {mirror: false}), Object.assign({}, c, {mirror: true})];
      let crops = job.crops;
      if (!crops) {
        // целый снимок — первым: по его точкам режутся остальные варианты
        let full = cached(job, 'full');
        if (!full) {
          const c = {variant: 'full', x: 0, y: 0, w, h, mirror: false};
          full = save(c, (await call('run', [c], cfg.params))[0]);
        }
        const lmPx = full.lm && full.lm.map(p => ({x: p.x * w, y: p.y * h, visibility: p.visibility}));
        crops = B.VARIANTS.map(v => lmPx || v === 'full' ? Object.assign({variant: v}, B.cropBox(v, lmPx, w, h, job.id)) : null)
          .filter(c => c && c.w);
      }
      const todo = crops.flatMap(both).filter(c => !cached(job, c.mirror ? c.variant + '_mirror' : c.variant));
      const res = todo.length ? await call('run', todo, cfg.params) : [];
      todo.forEach((c, i) => save(c, res[i]));
      await call('free');
      console.log(`${n}/${cfg.jobs.length} ${job.id}`);
    } catch (e) {
      console.log(`ОШИБКА ${job.id}: ${e.message}`);
      process.exitCode = 1;                                   // прогон со сбоями — не «успех» (кэш — не сбой)
      await win.loadFile(path.join(__dirname, 'detect.html'));   // после сбоя wasm страница мертва — заново
    }
  }
  console.log(`готово: ${fresh} новых`);
}

/** Зоны по вариантам дрожания → кэш; с листами — вырезки full всех серий по линиям (посчитанное раньше — только full, кэш не трогаем). */
async function zonesMain(win, call) {
  const tiles = {}, t0 = Date.now();
  let fresh = 0, n = 0;
  fs.mkdirSync(cfg.zonesDir, {recursive: true});
  for (const job of cfg.jobs) {
    n++;
    const f = path.join(cfg.zonesDir, `${job.sha}.json`);
    let old = null;
    try { old = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* нет или битый — пересчёт */ }
    const cached = old && old.key === job.key;
    if (cached && !cfg.sheetsDir && !cfg.dumpDir) continue;
    try {
      const {w, h} = await call('load', fs.readFileSync(job.file).toString('base64'), path.basename(job.file));
      const variants = B.zoneVariants(w, h, job.id).filter(v => !cached || cfg.dumpDir || v.id === 'full');
      const r = await call('zones', variants, job.pose, {s: cfg.sheetsDir ? job.s : null, label: job.date, dump: !!cfg.dumpDir, tile: cfg.tile});
      if (cfg.dumpDir) { fs.mkdirSync(cfg.dumpDir, {recursive: true}); fs.writeFileSync(path.join(cfg.dumpDir, `${job.sha}.json`), JSON.stringify({id: job.id, sha: job.sha, pose: job.pose, date: job.date, dump: r.dump})); }
      await call('free');
      if (!cached) {
        fs.writeFileSync(f, JSON.stringify({key: job.key, id: job.id, sha: job.sha, pose: job.pose, date: job.date, variants: r.variants, figs: r.figs}));
        fresh++;
      }
      for (const t of r.tiles) { const line = B.lineOf(job.pose, t.id); if (line) (tiles[line] = tiles[line] || []).push(t.b64); }
      console.log(`${n}/${cfg.jobs.length} ${job.id}${cached ? ' (кэш)' : ''}`);
    } catch (e) {
      console.log(`ОШИБКА ${job.id}: ${e.message}`);
      process.exitCode = 1;                                   // прогон со сбоями — не «успех» (кэш — не сбой)
      await win.loadFile(path.join(__dirname, 'detect.html'));
    }
  }
  if (cfg.sheetsDir) {
    fs.mkdirSync(cfg.sheetsDir, {recursive: true});
    for (const [line, list] of Object.entries(tiles)) {
      fs.writeFileSync(path.join(cfg.sheetsDir, `${line}.jpg`), Buffer.from(await call('sheet', list), 'base64'));
      console.log(`лист ${line}: ${list.length} вырезок`);
    }
  }
  console.log(`готово: ${fresh} новых, ${Math.round((Date.now() - t0) / 1000)} с`);
}

app.whenReady().then(main).catch(e => { console.error(e); process.exitCode = 1; }).finally(() => app.exit(process.exitCode || 0));   // сбой — не «успех»
