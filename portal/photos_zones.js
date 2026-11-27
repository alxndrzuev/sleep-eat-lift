// Страница «Фото»: зоны сравнения (плечи, руки, живот сбоку) — какие вырезки у позы, рамка зоны по суставам и область поиска края.
// Чистая логика без DOM; подключается обычным <script> после photos_core.js (берёт оттуда FRAME). Тесты — desktop/test/portal_photos_zones.test.js.
// В зонах — только поворот и сдвиг, масштаб — общий (из PhotosCore.alignAll). Замеры — в px оригинала.
(function (root) {
  "use strict";
  const ZONES_VERSION = 1;
  // размер вырезки и куда ставится опорная точка — px шаблона (= px вырезки)
  const ZONES = {shoulders: {poses: ["front", "back"], w: 2000, h: 1300, at: [1000, 480]},
                 arm: {poses: ["front_flex", "back_flex"], w: 1300, h: 900, at: [650, 450]},
                 belly: {poses: ["side", "side_left"], w: 1500, h: 1700, at: [750, 850]}};
  const TORSO_T = 1260;                                               // корпус (шея–таз) в шаблоне, px
  const PAD = 0.1;                                                    // поле области поиска, доля от размера вырезки с каждой стороны
  const BELLY_AT = 0.65;                                              // опорная точка живота: доля пути от шеи к тазу

  /** Тип зоны по id вырезки: shoulders | arm (arm_r, arm_l) | belly. */
  const kind = id => id.startsWith("arm") ? "arm" : id;

  /** Id вырезок позы: плечи — спереди и сзади, две руки — в позах с бицепсом, живот — сбоку; иначе []. */
  function zonesFor(pose) {
    for (const [k, z] of Object.entries(ZONES)) if (z.poses.includes(pose)) return k === "arm" ? ["arm_r", "arm_l"] : [k];
    return [];
  }

  /** Угол, приводящий отрезок a→b к горизонтали, наименьшим поворотом (±π/2: отрезок «слева направо» и «справа налево» равны). */
  function levelAngle(a, b) {
    let t = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (t > Math.PI / 2) t -= Math.PI; else if (t < -Math.PI / 2) t += Math.PI;
    return t;
  }

  /**
   * Рамка зоны в px снимка: angle — поворот снимка (радианы), после которого ось зоны горизонтальна (живот — вертикальна),
   * center — опорная точка, axis — отрезок, вдоль которого меряем. Нужной точки нет → null.
   */
  function frame(id, kp) {
    const j = (kp && kp.j) || {};
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const seg = (a, b) => a && b ? {angle: levelAngle(a, b), center: mid(a, b), axis: [a, b]} : null;
    if (id === "shoulders") return seg(j.sl, j.sr);
    if (id === "arm_r") return seg(j.sr, j.er);
    if (id === "arm_l") return seg(j.sl, j.el);
    if (id === "belly") {
      const n = kp && kp.neck, r = kp && kp.root;
      if (!n || !r) return null;
      return {angle: Math.PI / 2 - Math.atan2(r[1] - n[1], r[0] - n[0]),
              center: [n[0] + BELLY_AT * (r[0] - n[0]), n[1] + BELLY_AT * (r[1] - n[1])], axis: [n, r]};
    }
    return null;
  }

  /** Прямоугольник снимка (px), где ищем край: вырезка зоны в px снимка (масштаб корпус/1260) + поле 10 %, обрезанная кадром w×h. */
  function roi(id, kp, w, h) {
    const f = frame(id, kp), z = ZONES[kind(id)];
    if (!f || !kp.neck || !kp.root) return null;
    const k = Math.hypot(kp.root[0] - kp.neck[0], kp.root[1] - kp.neck[1]) / TORSO_T;
    if (!(k > 0)) return null;
    // углы вырезки (от опорной точки) → в снимок: снимок поворачивают на angle, значит вырезку — обратно
    const co = Math.cos(-f.angle), si = Math.sin(-f.angle), xs = [], ys = [];
    for (const [dx, dy] of [[-z.at[0], -z.at[1]], [z.w - z.at[0], -z.at[1]], [z.w - z.at[0], z.h - z.at[1]], [-z.at[0], z.h - z.at[1]]]) {
      const ex = dx * (1 + PAD) * k, ey = dy * (1 + PAD) * k;
      xs.push(f.center[0] + co * ex - si * ey); ys.push(f.center[1] + si * ex + co * ey);
    }
    const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys));
    const x1 = Math.min(w, Math.max(...xs)), y1 = Math.min(h, Math.max(...ys));
    if (x1 <= x0 || y1 <= y0) return null;
    return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
  }

  root.PhotosZones = {ZONES_VERSION, ZONES, zonesFor, kind, frame, roi};
})(globalThis);
