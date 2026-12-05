// Страница «Фото»: обработка снимков в браузере — HEIC (libheif), поиск фигуры (MediaPipe), выровненный кадр (canvas).
// Библиотеки — portal/vendor/ (scripts/vendor_fetch.py), грузятся только при загрузке/пересборке, по одной, тегами <script>:
// страница открыта с file://, fetch и модули там запрещены. Логика без DOM — photos_core.js.
(function (root) {
  "use strict";
  const C = root.PhotosCore;
  const SELF = document.currentScript && document.currentScript.src;
  const VENDOR_BASE = SELF ? SELF.replace(/[^/]*$/, "vendor/") : "vendor/";
  const VENDOR = ["mediapipe_vision.js", "mediapipe_wasm_loader.js", "mediapipe_wasm.b64.js", "pose_model.b64.js", "libheif.js", "exifr.js"];
  let vendorReady = null, heif = null, heifDecoder = null, landmarker = null, minDetect = null;

  const b64bytes = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const addScript = src => new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => fail(new Error("Не загрузилась библиотека " + src.split("/").pop()));
    document.head.appendChild(s);
  });
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const toBlob = (c, q) => new Promise((ok, fail) => c.toBlob(b => b ? ok(b) : fail(new Error("Не удалось сохранить JPEG")), "image/jpeg", q));

  /** Подключить библиотеки и создать поиск фигуры (один раз за жизнь страницы). */
  function loadVendor() {
    return vendorReady = vendorReady || (async () => {
      for (const f of VENDOR) await addScript(VENDOR_BASE + f);
      heif = await root.libheif();
      // загрузчик wasm подключён своим тегом (у MediaPipe тег с crossOrigin — с file:// не грузится), сам wasm — Blob URL
      const wasm = URL.createObjectURL(new Blob([b64bytes(root.VENDOR_B64.vision_wasm)], {type: "application/wasm"}));
      landmarker = await root.Vision.PoseLandmarker.createFromOptions({wasmLoaderPath: "", wasmBinaryPath: wasm}, {
        baseOptions: {modelAssetBuffer: b64bytes(root.VENDOR_B64.pose_model), delegate: "CPU"}, runningMode: "IMAGE", numPoses: 1,
        outputSegmentationMasks: true, minPoseDetectionConfidence: C.DETECT.minDetect});
      minDetect = C.DETECT.minDetect;
      URL.revokeObjectURL(wasm);
      delete root.VENDOR_B64.vision_wasm; delete root.VENDOR_B64.pose_model;   // ~30 МБ строк больше не нужны
    })().catch(e => { vendorReady = null; throw e; });
  }

  const isHeic = file => /\.(heic|heif)$/i.test(file.name || "") || /hei[cf]/i.test(file.type || "");

  /** Файл → картинка с учётом поворота: {img: canvas | ImageBitmap, w, h}. После работы — release(img). */
  async function decode(file) {
    if (!isHeic(file)) {
      const bmp = await createImageBitmap(file, {imageOrientation: "from-image"});
      return {img: bmp, w: bmp.width, h: bmp.height};
    }
    await loadVendor();
    // один декодер на страницу и контекст освобождается сразу: libheif-js сам освобождает контекст только при следующем
    // decode того же декодера — новый HeifDecoder на каждый снимок оставлял в wasm-куче по копии файла
    const dec = heifDecoder = heifDecoder || new heif.HeifDecoder();
    const list = dec.decode(new Uint8Array(await file.arrayBuffer()));
    const data = await (async () => {
      try {
        if (!list.length) throw new Error("HEIC не читается");
        const im = list.find(x => x.is_primary()) || list[0], d = new ImageData(im.get_width(), im.get_height());
        await new Promise((ok, fail) => im.display(d, r => r ? ok() : fail(new Error("HEIC не раскладывается"))));
        return d;
      } finally {
        list.forEach(x => x.free());
        if (dec.decoder) { heif.heif_context_free(dec.decoder); dec.decoder = null; }
      }
    })();
    const w = data.width, h = data.height;
    const c = canvas(w, h);
    c.getContext("2d").putImageData(data, 0, 0);
    return {img: c, w, h};
  }

  function release(img) {
    if (!img) return;
    if (img.close) img.close(); else { img.width = 0; img.height = 0; }
  }

  /**
   * Поиск фигуры, результат MediaPipe как есть: {lm — 33 точки (нормированные), mask — {w, h, data: Float32Array} | null,
   * ms — время}. opts.side — длинная сторона копии для поиска (DETECT.side), opts.minDetect — порог уверенности поиска,
   * opts.pad — поле сверху и снизу (доля высоты снимка; точки и маска возвращаются в координатах снимка).
   */
  async function detectRaw(img, opts = {}) {
    await loadVendor();
    if (opts.minDetect != null && opts.minDetect !== minDetect) {
      await landmarker.setOptions({minPoseDetectionConfidence: opts.minDetect});
      minDetect = opts.minDetect;
    }
    const t0 = performance.now();
    const pad = opts.pad || 0, kp = 1 + 2 * pad;
    const size = C.detectSize(img.width, Math.round(img.height * kp), opts.side || C.DETECT.side);
    const c = canvas(size.w, size.h), ctx = c.getContext("2d"), ih = size.h / kp;
    if (pad) { ctx.fillStyle = C.FRAME.BG; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(img, 0, ih * pad, c.width, ih);
    const res = landmarker.detect(c);
    release(c);
    const masks = (res && res.segmentationMasks) || [];
    try {
      const lm = (res && res.landmarks && res.landmarks[0]) || null, m = masks[0];
      const mask = lm && m ? {w: m.width, h: m.height, data: Float32Array.from(m.getAsFloat32Array())} : null;
      const det = pad ? C.unpadDetection({lm, mask}, pad) : {lm, mask};
      return {lm: det.lm, mask: det.mask, ms: Math.round(performance.now() - t0)};
    } finally { masks.forEach(x => x.close && x.close()); }
  }

  /**
   * Опорные точки фигуры в пикселях снимка (+ макушка, подошвы, центр корпуса по маске) и маска MediaPipe (в сетке всего снимка)
   * → {kp, mask}; фигура не найдена → {kp: null, mask: null}.
   * Не нашлась — ещё попытка с полем сверху и снизу: на обрезанном снимке (нет головы или ног) человек не упирается в край.
   */
  async function detectFull(img) {
    for (const opts of [{}, {pad: C.DETECT.retryPad}]) {
      const det = await detectRaw(img, opts), kp = C.figureFromDetection(det, img.width, img.height);
      if (kp) return {kp, mask: det.mask};
    }
    return {kp: null, mask: null};
  }

  /** Опорные точки фигуры (detectFull без маски) или null. */
  async function detect(img) { return (await detectFull(img)).kp; }

  // ---------- зоны сравнения (плечи, руки, живот сбоку): логика — photos_zones.js, здесь — пиксели и файлы ----------
  const Zn = () => root.PhotosZones;                                  // подключается своим <script>; нет — зоны не считаются

  /**
   * Край и замеры зон позы по снимку в полном разрешении: контур маски — один на снимок, уточняется отдельно в каждой зоне
   * по пикселям только её прямоугольника (getImageData всего 24-Мп снимка — ~100 МБ). → {[id]: {pts, roi, meas, measMask}}
   * (замеры — px снимка; measMask — тот же замер по неуточнённому контуру, для проверочного набора); у позы нет зон → null.
   * Нет рамки зоны → «обрезано»; нет маски или её контура → «край» (pts null).
   */
  function zoneContours(img, kp, mask, pose) {
    const Z = Zn(), ids = Z && kp ? Z.zonesFor(pose) : [];
    if (!ids.length) return null;
    const W = img.width, H = img.height, poly = mask ? Z.maskContour(mask, W, H, Z.stepOf(kp)) : [], out = {};
    for (const id of ids) {
      const r = Z.roi(id, kp, W, H);
      if (!r) { out[id] = {pts: null, roi: r, meas: {v: null, why: "обрезано"}, measMask: {v: null, why: "обрезано"}}; continue; }
      if (poly.length < 3) { out[id] = {pts: null, roi: r, meas: {v: null, why: "край"}, measMask: {v: null, why: "край"}}; continue; }   // края нет, рамка есть — вырезка будет
      const x0 = Math.floor(r.x), y0 = Math.floor(r.y), w = Math.min(W, Math.ceil(r.x + r.w)) - x0, h = Math.min(H, Math.ceil(r.y + r.h)) - y0;
      const c = canvas(w, h), ctx = c.getContext("2d", {willReadFrequently: true});
      let data;
      try { ctx.drawImage(img, x0, y0, w, h, 0, 0, w, h); data = ctx.getImageData(0, 0, w, h).data; } finally { release(c); }
      const pts = Z.refineContour({x0, y0, w, h, data}, poly, kp);
      const inRoi = p => p[0] >= r.x && p[1] >= r.y && p[0] <= r.x + r.w && p[1] <= r.y + r.h;
      out[id] = {pts, roi: r, meas: Z.measure(id, pts, kp, r),
                 measMask: Z.measure(id, poly.map(p => ({x: p[0], y: p[1], ok: inRoi(p) ? true : null})), kp, r)};
    }
    return out;
  }

  /**
   * Запись зон снимка для индекса по итогам zoneContours и масштабу s (alignAll): {zones: {v, s, [id]: {w, h, m, contour, meas}},
   * crops: [{id, m, w, h}] — что нарисовать, none: [id] — вырезки нет (зона обрезана или нет рамки; у такой зоны в индексе — только meas).
   * Нет точек контура (маски не было) — вырезка с пустым контуром.
   */
  function zoneRecord(kp, zc, s) {
    const Z = Zn(), zones = {v: Z.ZONES_VERSION, s}, crops = [], none = [];
    const r = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
    for (const [id, z] of Object.entries(zc)) {
      const meas = {v: Number.isFinite(z.meas.v) ? r(z.meas.v, 2) : null, why: z.meas.why}, raw = Z.cropMatrix(id, kp, s);
      if (meas.why === "обрезано" || !raw) { zones[id] = {meas}; none.push(id); continue; }
      const {w, h} = Z.ZONES[Z.kind(id)], m = raw.map((x, i) => r(x, i < 4 ? 6 : 2));
      zones[id] = {w, h, m, contour: z.pts ? Z.contourInCrop(z.pts, m, w, h) : [], meas};
      crops.push({id, m, w, h});
    }
    return {zones, crops, none};
  }

  /** Вырезка зоны w×h по матрице m (cropMatrix: снимок → вырезка) → JPEG, поле — FRAME.BG. */
  async function renderZone(img, m, w, h, quality = 0.9) {
    const c = canvas(w, h);
    try {
      const ctx = c.getContext("2d");
      ctx.fillStyle = C.FRAME.BG; ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = "high";
      ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      ctx.drawImage(img, 0, 0);
      return await toBlob(c, quality);
    } finally { release(c); }
  }

  /** Удалить вырезки зон снимка (по зонам его позы), кроме keep; только те, что есть (иначе приложение пишет в журнал «нет файла»). */
  async function removeZoneCrops(dir, name, pose, keep = []) {
    const Z = Zn(), ids = (Z ? Z.zonesFor(pose) : []).filter(id => !keep.includes(id)), have = new Set();
    if (!ids.length) return;
    try { for await (const [n] of (await dir.getDirectoryHandle("zones")).entries()) have.add(n); } catch (e) { return; }   // нет zones/ — нечего удалять
    for (const id of ids) if (have.has(`${name}_${id}.jpg`)) await removeFile(dir, `zones/${name}_${id}.jpg`);
  }

  /** Выровненный кадр FRAME.W×FRAME.H (× scale — для превью) по матрице из PhotosCore.alignAll (поворот + масштаб) → JPEG. */
  async function renderAligned(img, tf, scale = 1, quality = 0.9) {
    const F = C.FRAME, c = canvas(Math.round(F.W * scale), Math.round(F.H * scale)), ctx = c.getContext("2d");
    ctx.fillStyle = F.BG; ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.setTransform(tf.a * scale, tf.b * scale, tf.c * scale, tf.d * scale, tf.e * scale, tf.f * scale);
    ctx.drawImage(img, 0, 0);
    try { return await toBlob(c, quality); } finally { release(c); }
  }

  /** Уменьшенная копия (длинная сторона ≤ maxSide) → JPEG. */
  async function renderScaled(img, maxSide, quality) {
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = canvas(Math.round(img.width * k), Math.round(img.height * k)), ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, c.width, c.height);
    try { return await toBlob(c, quality); } finally { release(c); }
  }

  /** Отпечаток файла (SHA-256, hex) — узнать тот же файл при повторной загрузке. */
  async function sha256(file) {
    const h = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
  }

  /** Дата съёмки из EXIF (HEIC/JPEG) или null. */
  async function readExif(file) {
    await loadVendor();
    try {
      const x = await root.exifr.parse(file, {tiff: true, exif: true, xmp: false});
      return (x && (x.DateTimeOriginal || x.CreateDate)) || null;
    } catch (e) { return null; }
  }

  // ---------- папка data/photos внутри проекта (File System Access API; ссылка на папку — в IndexedDB) ----------

  const DB = "health-photos";
  let dirOverride = null;
  const idb = () => new Promise((ok, fail) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore("handles");
    q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error);
  });
  async function idbDo(mode, fn) {
    const db = await idb();
    try {
      return await new Promise((ok, fail) => {
        const t = db.transaction("handles", mode), q = fn(t.objectStore("handles"));
        t.oncomplete = () => ok(q.result); t.onerror = () => fail(t.error);
      });
    } finally { db.close(); }
  }
  const idbGet = k => idbDo("readonly", s => s.get(k)).catch(() => null);
  const idbSet = (k, v) => idbDo("readwrite", s => s.put(v, k));

  /** Для проверок: писать в эту папку (например, OPFS), минуя выбор. */
  function useDirectory(handle) { dirOverride = handle; }

  /** Забыть папку; прежнюю выбранную оставить как «last» — следующее окно выбора откроется сразу в ней. */
  async function forgetDir() {
    dirOverride = null;
    const saved = await idbGet("dir");
    const rootH = saved && (saved.kind ? saved : saved.root);
    if (rootH) await idbSet("last", rootH).catch(() => null);
    await idbDo("readwrite", s => s.delete("dir")).catch(() => null);
  }

  /** Папка уже выбрана (тогда Chrome максимум переспросит доступ), иначе нужен шаг «Где сохранять». */
  async function hasDir() { return !!dirOverride || !!appDir() || !!(await idbGet("dir")); }

  /** В приложении SEL папка фото известна заранее (data/photos пользователя) — выбор не нужен. */
  function appDir() { return root.PhotosFs ? root.PhotosFs.root() : null; }

  /** Спуститься от выбранной папки по пути (data → photos), создавая недостающие папки. */
  async function descend(h, path) {
    for (const part of path) h = await h.getDirectoryHandle(part, {create: true});
    return h;
  }

  /** Куда писать от выбранной папки: путь по PhotosCore.resolveFolder (папка проекта → data/photos) или null. */
  async function targetPath(h) {
    const kids = [];
    for await (const [n] of h.entries()) kids.push(n);
    return C.resolveFolder(h.name, kids);
  }

  /**
   * Папка для записи фото. interactive — можно спросить доступ / открыть выбор (только из обработчика клика).
   * Выбрать можно папку проекта (sleep-eat-lift), data или саму photos — фото всё равно лягут в data/photos (PhotosCore.resolveFolder).
   * В IndexedDB — выбранная папка; куда писать от неё, считается каждый раз заново (в т.ч. для выбора в прежнем формате).
   * Другую папку не принимаем: сохранённое туда страница не увидит.
   */
  async function getDir({interactive}) {
    if (dirOverride) return dirOverride;
    if (appDir()) return appDir();
    const saved = await idbGet("dir");
    const rootH = saved && (saved.kind ? saved : saved.root);           // прежний формат — сама папка
    if (rootH) {
      let perm = await rootH.queryPermission({mode: "readwrite"});
      if (perm !== "granted") {
        if (!interactive) return null;
        perm = await rootH.requestPermission({mode: "readwrite"});
      }
      if (perm !== "granted") return null;
      const r = await targetPath(rootH);
      if (r.path) return descend(rootH, r.path);
      await forgetDir();                                                  // запомнена не та папка — спросить заново
      if (!interactive) return null;
    }
    if (!interactive) return null;
    if (!root.showDirectoryPicker) throw new Error("Этот браузер не умеет сохранять в папку — откройте страницу в Chrome или Edge.");
    // окно выбора — сразу в прежней папке проекта, если она была (иначе — «Документы»; путь к проекту страница подсказывает)
    const last = await idbGet("last");
    let picked;
    for (const startIn of last ? [last, "documents"] : ["documents"]) {
      try { picked = await root.showDirectoryPicker({id: "health-project", mode: "readwrite", startIn}); break; }
      catch (e) { if (e.name === "AbortError") return null; if (startIn === "documents") throw e; }   // прежней папки нет — с «Документов»
    }
    const r = await targetPath(picked);
    if (!r.path) { alert(r.warn); return null; }
    await idbSet("dir", {root: picked});
    await idbSet("last", picked).catch(() => null);
    return descend(picked, r.path);
  }

  async function fileIn(dir, path, create) {
    const parts = path.split("/");
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, {create});
    return d.getFileHandle(parts[parts.length - 1], {create});
  }
  async function writeFile(dir, path, data) {
    const w = await (await fileIn(dir, path, true)).createWritable();
    await w.write(data); await w.close();
  }
  async function removeFile(dir, path) {
    const parts = path.split("/");
    try {
      let d = dir;
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
      await d.removeEntry(parts[parts.length - 1]);
    } catch (e) {                                                    // нет файла — и не надо; другое (занят, нет прав) — ошибка:
      if (!isNotFound(e)) throw e;                                   // иначе снимок «удалён», а файл остался на диске
    }
  }

  const isNotFound = e => e && (e.name === "NotFoundError" || /NotFoundError/.test(e.message || ""));
  const INDEX_HEAD = "// Собрано страницей portal/photos.html — не править руками\nwindow.PHOTOS_INDEX = ";
  /** Индекс из папки (photos.js); нет файла — пустой. Есть, но не читается — ошибка: пустой индекс, записанный поверх,
   *  убрал бы со страницы все прежние серии. */
  async function readIndex(dir) {
    let text;
    try { text = await (await (await fileIn(dir, "photos.js", false)).getFile()).text(); }
    catch (e) { if (isNotFound(e)) return {version: 1, photos: {}}; throw e; }
    const m = /PHOTOS_INDEX\s*=\s*([\s\S]*?);\s*$/.exec(text);
    let j = null;
    try { j = m && JSON.parse(m[1]); } catch (e) { /* ниже — ошибка */ }
    if (!j || typeof j !== "object" || !j.photos || typeof j.photos !== "object")
      throw new Error("Индекс фото (photos/photos.js) не читается — SEL его не трогает; восстановите файл из копии или пересоберите фото");
    return j;
  }
  async function writeIndex(dir, index) {
    index.folder_id = index.folder_id || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
    try { await fileIn(dir, ".gitignore", false); }                  // фото — только на этом компьютере, в git не попадают
    catch (e) { await writeFile(dir, ".gitignore", "# фото формы — только на этом компьютере, в git не попадают (пишет страница portal/photos.html)\n*\n"); }
    await writeFile(dir, "photos.js", INDEX_HEAD + JSON.stringify(index) + ";\n");
    return index;
  }

  const extOf = file => {
    const m = /\.([A-Za-z0-9]+)$/.exec(file.name || "");
    if (m) return m[1].toLowerCase().replace("jpeg", "jpg");
    return /hei[cf]/i.test(file.type) ? "heic" : /png/.test(file.type) ? "png" : "jpg";
  };

  /**
   * Обработать снимки и записать в папку: оригинал (если upload), view/, aligned/ (если найдена фигура), thumbs/, zones/ (вырезки зон позы).
   * entries: [{name, date, pose, file, upload}]; index меняется на месте. Сначала точки фигуры и край зон по всем снимкам (в памяти
   * до шага 2 — только e.zc: точки контура и замеры, без маски и пикселей), потом общая подгонка позы (PhotosCore.alignAll), потом
   * отрисовка — каждый снимок читается дважды. Строго по одному: память. Сбой зон снимок не теряет: он сохраняется без zones,
   * ошибка — в failed с zones: true. У всех снимков с точками — sfit (масштаб нынешней подгонки). ms — время всего и зон.
   */
  async function processBatch(dir, entries, index, onProgress) {
    const v = Date.now(), failed = [], thumbScale = 240 / C.FRAME.H, ms = {total: 0, zones: 0};
    const zoneFail = (e, err) => failed.push({name: e.name, error: "зоны: " + String(err && err.message || err), zones: true});
    const say = (i, what) => onProgress && onProgress(`${i + 1} из ${entries.length}: ${what}`, i, entries.length);
    // 1) оригинал, точки фигуры, view — по одному снимку
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      let d = null;
      try {
        // замена снимка: сначала всё разобрать и отрисовать в памяти, потом писать; прежний оригинал — удалить последним.
        // Не разобрался (HEIC, библиотеки, фигура, нет места) — прежний оригинал и запись в индексе остаются как были
        const old = index.photos[e.name];
        say(i, "читаю снимок");
        const sha = await sha256(e.file), shot = await readExif(e.file);   // чтобы узнать те же снимки при повторной загрузке
        d = await decode(e.file);
        say(i, "ищу фигуру");
        const {kp, mask} = await detectFull(d.img);
        e.zc = null;
        if (kp) {
          const t = Date.now();
          try { e.zc = zoneContours(d.img, kp, mask, e.pose); } catch (err) { zoneFail(e, err); }
          for (const z of Object.values(e.zc || {})) { delete z.measMask; delete z.roi; }   // до шага 2 — только точки и замер
          ms.zones += Date.now() - t;
        }
        const view = await renderScaled(d.img, 2400, 0.85), thumb = kp ? null : await renderScaled(d.img, 240, 0.8);
        if (e.upload) {
          say(i, "сохраняю оригинал");
          e.original = `originals/${e.name}.${extOf(e.file)}`;
          await writeFile(dir, e.original, e.file);                        // тот же формат — замена файла целиком (photosfs: .tmp → rename)
        }
        await writeFile(dir, `view/${e.name}.jpg`, view);
        if (!kp) {
          await removeFile(dir, `aligned/${e.name}.jpg`);
          await removeZoneCrops(dir, e.name, e.pose);
          await writeFile(dir, `thumbs/${e.name}.jpg`, thumb);
        } else {
          e.ok = true;
          if (!e.zc) await removeZoneCrops(dir, e.name, e.pose).catch(() => {});   // зон нет (сбой, поза без зон) — прежние вырезки не оставлять
        }
        index.photos[e.name] = {date: e.date, pose: e.pose, original: e.original || (old && old.original), kp, by: null, feet_cut: false, v,
                                sha, shot: shot ? shot.getTime() : null};
        if (e.upload && old && old.original && old.original !== e.original) await removeFile(dir, old.original);
      } catch (err) {
        e.zc = null;
        failed.push({name: e.name, error: String(err && err.message || err)});
      } finally { if (d) release(d.img); }
    }
    // 2) общая подгонка позы — по всем снимкам в папке (новые подстраиваются под шаблон, старые не перерисовываются)
    const tfs = C.alignAll(Object.entries(index.photos).map(([name, p]) => ({name, pose: p.pose, kp: p.kp})));
    const todo = entries.filter(e => e.ok && tfs[e.name]);
    for (let i = 0; i < todo.length; i++) {
      const e = todo[i], tf = tfs[e.name], p = index.photos[e.name];
      onProgress && onProgress(`Выравниваю: ${i + 1} из ${todo.length}`, i, todo.length);
      let d = null;
      try {
        d = await decode(e.file);
        await writeFile(dir, `aligned/${e.name}.jpg`, await renderAligned(d.img, tf));
        await writeFile(dir, `thumbs/${e.name}.jpg`, await renderAligned(d.img, tf, thumbScale, 0.8));
        Object.assign(p, {by: tf.by, feet_cut: tf.feet_cut, s: Math.round(tf.s * 1e5) / 1e5, th: Math.round(tf.th * 1e5) / 1e5});
        if (e.zc) {                                                     // вырезки зон — из того же снимка, масштаб — общий (p.s)
          const t = Date.now();
          try {
            const rec = zoneRecord(p.kp, e.zc, p.s);
            for (const c of rec.crops) await writeFile(dir, `zones/${e.name}_${c.id}.jpg`, await renderZone(d.img, c.m, c.w, c.h));
            await removeZoneCrops(dir, e.name, e.pose, rec.crops.map(c => c.id));
            p.zones = rec.zones;
          } catch (err) {
            delete p.zones; zoneFail(e, err);
            try { await removeZoneCrops(dir, e.name, e.pose); } catch (_) { /* уборка не должна сбросить снимок */ }
          }
          ms.zones += Date.now() - t;
        }
      } catch (err) {
        p.kp = null;     // без выровненной версии — страница покажет view
        delete p.zones;
        failed.push({name: e.name, error: String(err && err.message || err)});
        try { await removeZoneCrops(dir, e.name, e.pose); } catch (_) { /* прежняя ошибка важнее */ }
      } finally { e.zc = null; if (d) release(d.img); }
    }
    // масштаб нынешней подгонки — всем снимкам с точками (старые вырезки не перерисовываются, замеры переводятся по sfit)
    for (const [name, p] of Object.entries(index.photos)) {
      if (p.kp && tfs[name]) p.sfit = Math.round(tfs[name].s * 1e5) / 1e5; else delete p.sfit;
    }
    ms.total = Date.now() - v;
    const lost = failed.filter(f => !f.zones);
    return {failed, ms, noFigure: entries.filter(e => index.photos[e.name] && !index.photos[e.name].kp && !lost.some(f => f.name === e.name)).map(e => e.name)};
  }

  /** Сколько снимков сохранено: сбой зон снимок не теряет. */
  const savedOf = (entries, res) => entries.length - new Set(res.failed.filter(f => !f.zones).map(f => f.name)).size;

  /** Удалить снимок из папки: оригинал, view, aligned, thumbs, вырезки зон и запись в индексе → новый индекс. */
  async function removePhoto(dir, name) {
    const index = await readIndex(dir), p = index.photos[name];
    if (p && p.original) await removeFile(dir, p.original);
    for (const sub of ["view", "aligned", "thumbs"]) await removeFile(dir, `${sub}/${name}.jpg`);
    const n = C.parseName(name + ".jpg");
    await removeZoneCrops(dir, name, (p && p.pose) || (n && n.pose));
    delete index.photos[name];
    return writeIndex(dir, index);
  }

  /** Загрузка: rows [{file, date, pose}] (уже без «не сохранять» и без отказа заменять). */
  async function saveSeries(dir, rows, onProgress) {
    const index = await readIndex(dir);
    const entries = rows.map(r => ({name: `${r.date}_${r.pose}`, date: r.date, pose: r.pose, file: r.file, upload: true}));
    const res = await processBatch(dir, entries, index, onProgress);
    return Object.assign(res, {index: await writeIndex(dir, index), saved: savedOf(entries, res)});
  }

  /** Пересобрать всё из originals/: точки, view, aligned, thumbs, зоны, индекс (folder_id и рост сохраняются). */
  async function rebuildAll(dir, onProgress) {
    // пересборка — и есть починка испорченного индекса: его не читается — начинаем с пустого
    const old = await readIndex(dir).catch(() => ({version: 1, photos: {}})), index = {version: 1, folder_id: old.folder_id, photos: {}}, entries = [], skipped = [];
    if (old.height_cm != null) index.height_cm = old.height_cm;
    let orig;
    try { orig = await dir.getDirectoryHandle("originals"); } catch (e) { throw new Error("В папке нет originals/ — пересобирать нечего"); }
    for await (const [fname, h] of orig.entries()) {
      if (h.kind !== "file" || fname.startsWith(".")) continue;
      const n = C.parseName(fname);
      if (!n) { skipped.push(fname); continue; }
      const name = `${n.date}_${n.pose}`;
      if (entries.some(e => e.name === name)) { skipped.push(fname); continue; }
      entries.push({name, date: n.date, pose: n.pose, file: await h.getFile(), original: `originals/${fname}`, upload: false});
    }
    entries.sort((a, b) => a.name < b.name ? -1 : 1);
    const res = await processBatch(dir, entries, index, onProgress);
    // снимок не пересобрался (HEIC не открылся) — остаётся прежняя запись: серия не пропадёт со страницы
    for (const f of res.failed) if (!f.zones && !index.photos[f.name] && old.photos && old.photos[f.name]) index.photos[f.name] = old.photos[f.name];
    return Object.assign(res, {index: await writeIndex(dir, index), saved: savedOf(entries, res), skipped});
  }

  /** Рост для замеров в мм: «175», «175,5» → index.height_cm; неверное значение — ошибка, индекс не меняется. */
  async function setHeight(dir, cm) {
    const Z = Zn();
    if (!Z) throw new Error("Зоны не подключены");
    const x = Z.parseHeight(cm), index = await readIndex(dir);
    index.height_cm = x;
    return writeIndex(dir, index);
  }

  /** Диагностика: сколько памяти занял декодер HEIC (байт wasm-кучи). */
  const memory = () => ({heif: heif ? heif.HEAPU8.length : 0});

  root.PhotosApp = Object.assign(root.PhotosApp || {}, {loadVendor, decode, release, detect, detectFull, detectRaw, renderAligned, renderScaled, readExif,
    zoneContours, zoneRecord, renderZone, getDir, hasDir, forgetDir, useDirectory, readIndex, writeIndex, saveSeries, rebuildAll, removePhoto, setHeight,
    sha256, memory});
})(window);
