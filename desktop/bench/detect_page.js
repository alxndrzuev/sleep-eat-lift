// Проверочный набор фото: страница поиска фигуры (окно без показа, desktop/bench/photos_detect.js).
// Снимок декодируется один раз (PhotosApp.decode — HEIC и поворот как в приложении), дальше — варианты кадра.
// Зоны (Bench.zones) — тот же путь, что при загрузке в приложении: PhotosApp.detectFull → PhotosApp.zoneContours.
(function (root) {
  "use strict";
  let img = null;

  /** Снимок (base64) → в память страницы; {w, h} уже повёрнутой картинки. */
  async function load(b64, name) {
    free();
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const d = await PhotosApp.decode(new File([u], name));
    img = d.img;
    return {w: d.w, h: d.h};
  }

  function free() { if (img) PhotosApp.release(img); img = null; }

  /** Варианты кадра [{variant, x, y, w, h, mirror}] → [{variant, w, h, lm, mask: {w, h, b64} | null, ms}]; маска — 0/1 байтами. */
  async function run(crops, params) {
    const out = [];
    for (const cr of crops) {
      const c = document.createElement("canvas");
      c.width = cr.w; c.height = cr.h;
      const ctx = c.getContext("2d");
      if (cr.mirror) ctx.setTransform(-1, 0, 0, 1, cr.w, 0);
      ctx.drawImage(img, -cr.x, -cr.y);
      const r = await PhotosApp.detectRaw(c, {side: params.side, minDetect: params.minDetect, pad: params.pad || 0});
      c.width = 0; c.height = 0;
      let mask = null;
      if (r.mask) {
        const bytes = new Uint8Array(r.mask.data.length);
        for (let i = 0; i < bytes.length; i++) bytes[i] = r.mask.data[i] > 0.5 ? 1 : 0;
        let s = "";
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        mask = {w: r.mask.w, h: r.mask.h, b64: btoa(s)};
      }
      out.push({variant: cr.variant, w: cr.w, h: cr.h, lm: r.lm && r.lm.map(p => ({x: p.x, y: p.y, z: p.z, visibility: p.visibility})), mask, ms: r.ms});
    }
    return out;
  }

  // ---------- зоны: варианты дрожания и листы для глаз ----------
  const TILE = 0.25;                                                  // вырезка на листе — четверть размера (px шаблона)
  const mirrorPose = p => p === "side" ? "side_left" : p === "side_left" ? "side" : p;
  const rnd = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

  /** Как PhotosApp.detectFull, но с другим размером копии для поиска: обычный прогон, не нашлась — с полем. */
  async function detectAt(c, side) {
    for (const pad of [0, PhotosCore.DETECT.retryPad]) {
      const det = await PhotosApp.detectRaw(c, {side, pad}), kp = PhotosCore.figureFromDetection(det, c.width, c.height);
      if (kp) return {kp, mask: det.mask};
    }
    return {kp: null, mask: null};
  }

  /** Вырезка зоны на лист (JPEG base64): масштаб s (alignAll) × TILE, уточнённый контур — зелёный там, где край уверенный, иначе красный. */
  function tile(c, id, kp, z, s, label) {
    const Z = PhotosZones, m = Z.cropMatrix(id, kp, s);
    if (!m) return null;
    const {w, h} = Z.ZONES[Z.kind(id)], t = canvas(Math.round(w * TILE), Math.round(h * TILE)), ctx = t.getContext("2d");
    try {
      ctx.fillStyle = PhotosCore.FRAME.BG; ctx.fillRect(0, 0, t.width, t.height);
      ctx.imageSmoothingQuality = "high";
      ctx.setTransform(m[0] * TILE, m[1] * TILE, m[2] * TILE, m[3] * TILE, m[4] * TILE, m[5] * TILE);
      ctx.drawImage(c, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const pts = z.pts || [], at = p => [TILE * (m[0] * p.x + m[2] * p.y + m[4]), TILE * (m[1] * p.x + m[3] * p.y + m[5])];
      ctx.lineWidth = 2;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length], a = at(p), b = at(q);
        ctx.strokeStyle = p.ok === true && q.ok === true ? "#1fbf4a" : "#e5322d";
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      ctx.font = "16px sans-serif"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, t.width, 22); ctx.fillStyle = "#fff";
      ctx.fillText(`${label || ""} ${id}${z.meas.why ? " · нет замера: " + z.meas.why : ""}`, 6, 16);
      return t.toDataURL("image/jpeg", 0.85).split(",")[1];
    } finally { t.width = 0; t.height = 0; }
  }

  /**
   * Замеры зон по вариантам дрожания [{id, box?, side?, mirror?}] (scripts/photos_bench_lib.js zoneVariants) снимка позы pose →
   * {variants: {вариант: {зона: {v, why, vMask, ms}}}, tiles: [{id, b64}]}; px снимка (срез и зеркало — без масштаба).
   * opts.s — масштаб снимка для листа (вырезки только у full); без него листа нет. ms — время zoneContours.
   */
  async function zones(variants, pose, opts = {}) {
    const out = {}, tiles = [];
    for (const v of variants) {
      let c = img;
      if (v.box || v.mirror) {
        const b = v.box || {x: 0, y: 0, w: img.width, h: img.height};
        c = canvas(b.w, b.h);
        const ctx = c.getContext("2d");
        if (v.mirror) ctx.setTransform(-1, 0, 0, 1, b.w, 0);
        ctx.drawImage(img, -b.x, -b.y);
      }
      try {
        const vp = v.mirror ? mirrorPose(pose) : pose;
        const {kp, mask} = v.side ? await detectAt(c, v.side) : await PhotosApp.detectFull(c);
        const t0 = performance.now(), zc = kp ? PhotosApp.zoneContours(c, kp, mask, vp) : null, ms = Math.round(performance.now() - t0), res = {};
        for (const id of PhotosZones.zonesFor(vp)) {
          const z = zc && zc[id];
          res[id] = z ? {v: rnd(z.meas.v), why: z.meas.why, vMask: rnd(z.measMask.v), ms} : {v: null, why: kp ? "обрезано" : "нет фигуры", vMask: null, ms};
          if (z && v.id === "full" && opts.s) { const b64 = tile(c, id, kp, z, opts.s, opts.label); if (b64) tiles.push({id, b64}); }
        }
        out[v.id] = res;
      } finally { if (c !== img) { c.width = 0; c.height = 0; } }
    }
    return {variants: out, tiles};
  }

  /** Лист для глаз: вырезки (JPEG base64) сеткой по cols в ряд → JPEG base64. */
  async function sheet(b64s, cols = 4) {
    const ims = await Promise.all(b64s.map(b => {
      const bin = atob(b), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return createImageBitmap(new Blob([u], {type: "image/jpeg"}));
    }));
    const g = 6, tw = Math.max(...ims.map(i => i.width)), th = Math.max(...ims.map(i => i.height));
    const n = Math.min(cols, ims.length), rows = Math.ceil(ims.length / n), c = canvas(n * tw + (n + 1) * g, rows * th + (rows + 1) * g);
    try {
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ims.forEach((im, i) => ctx.drawImage(im, g + (i % n) * (tw + g), g + Math.floor(i / n) * (th + g)));
      return c.toDataURL("image/jpeg", 0.85).split(",")[1];
    } finally { ims.forEach(i => i.close()); c.width = 0; c.height = 0; }
  }

  root.Bench = {load, free, run, zones, sheet};
})(window);
