// Страница «Фото»: зоны сравнения (плечи, руки, живот сбоку) — какие вырезки у позы, рамка зоны по суставам, область поиска края,
// контур маски MediaPipe и уточнение края по самому снимку в полном разрешении.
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
  // уточнение края (подбираются в проверке на своих снимках)
  const CONTRAST_MIN = 12;                                            // наименьший перепад цвета «тело ↔ фон» у края, единиц RGB (|внутри − снаружи|)
  const SEARCH = 0.018;                                               // полуширина полосы поиска вдоль нормали, доля корпуса
  const STEP = 0.004;                                                 // шаг точек контура, доля корпуса
  const DT = 0.5, SIGMA = 1.5;                                        // шаг профиля вдоль нормали и его сглаживание (гаусс), px снимка
  const MED_WIN = 3;                                                  // полуокно скользящей медианы смещений (окно 7)
  const TAN = 3;                                                      // касательная — по точкам ±3 (на ±1 нормаль ходит по ступенькам маски)
  const SIDE = [4, 8];                                                // перепад: средний цвет в 4–8 px внутрь и наружу от края

  /** Корпус |шея − таз|, px снимка; точек нет → 0. */
  const torsoOf = kp => kp && kp.neck && kp.root ? Math.hypot(kp.root[0] - kp.neck[0], kp.root[1] - kp.neck[1]) : 0;

  /** Шаг точек контура, px снимка: 0.4 % корпуса. */
  const stepOf = kp => STEP * torsoOf(kp);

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
    const k = torsoOf(kp) / TORSO_T;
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

  /**
   * Внешний контур самой большой связной области маски (порог 0.5, связность 8): обход Мура по клеткам, центры клеток —
   * в px снимка W×H, затем равномерно по длине дуги с шагом ≈ step. Замкнутый, последняя точка ≠ первой; пустая маска → [].
   */
  function maskContour(mask, W, H, step) {
    const w = mask.w, h = mask.h, d = mask.data, n = w * h, lab = new Int32Array(n), queue = new Int32Array(n);
    let best = 0, bestN = 0, start = -1, cur = 0;
    for (let s = 0; s < n; s++) {                                     // разметка областей; первая клетка области — верхняя левая
      if (lab[s] || !(d[s] > 0.5)) continue;
      let qh = 0, qt = 0;
      lab[s] = ++cur; queue[qt++] = s;
      while (qh < qt) {
        const p = queue[qh++], x = p % w, y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx, Y = y + dy, q = Y * w + X;
          if (X >= 0 && Y >= 0 && X < w && Y < h && !lab[q] && d[q] > 0.5) { lab[q] = cur; queue[qt++] = q; }
        }
      }
      if (qt > bestN) { bestN = qt; best = cur; start = s; }
    }
    if (!best) return [];
    // обход Мура: соседи по часовой (ось y вниз) с востока; b — направление на последнюю пустую клетку
    const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1], DIR = [5, 6, 7, 4, -1, 0, 3, 2, 1];
    const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && lab[y * w + x] === best;
    const next = (x, y, b) => { for (let k = 1; k <= 8; k++) { const e = (b + k) & 7; if (on(x + DX[e], y + DY[e])) return e; } return -1; };
    const sx = start % w, sy = (start - sx) / w, cells = [[sx, sy]], e0 = next(sx, sy, 4);   // слева от первой клетки — пусто
    for (let x = sx, y = sy, e = e0, guard = 4 * n; e >= 0 && guard > 0; guard--) {
      const bx = x + DX[(e + 7) & 7], by = y + DY[(e + 7) & 7];      // пустая клетка, проверенная перед найденной
      x += DX[e]; y += DY[e];
      e = next(x, y, DIR[(by - y + 1) * 3 + (bx - x + 1)]);
      if (x === sx && y === sy && e === e0) break;                    // вернулись в начало тем же ходом — контур замкнулся
      cells.push([x, y]);
    }
    const P = cells.map(([i, j]) => [(i + 0.5) * W / w, (j + 0.5) * H / h]), m = P.length;
    if (m < 2 || !(step > 0)) return P;
    // равномерно по длине дуги замкнутой ломаной
    const cum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) { const a = P[i], c = P[(i + 1) % m]; cum[i + 1] = cum[i] + Math.hypot(c[0] - a[0], c[1] - a[1]); }
    const N = Math.max(3, Math.round(cum[m] / step)), ds = cum[m] / N, out = [];
    for (let k = 0, i = 0; k < N; k++) {
      const s = k * ds;
      while (cum[i + 1] < s) i++;
      const a = P[i], c = P[(i + 1) % m], len = cum[i + 1] - cum[i], f = len > 0 ? (s - cum[i]) / len : 0;
      out.push([a[0] + f * (c[0] - a[0]), a[1] + f * (c[1] - a[1])]);
    }
    return out;
  }

  /**
   * Уточнение края по снимку: для каждой точки контура poly ([x, y], px снимка) — профиль цвета вдоль нормали наружу
   * (нормаль — к касательной по точкам ±3) в полосе ±SEARCH·корпус (шаг 0.5 px, билинейно, сглаживание гауссом σ 1.5 px);
   * край — пик |d/dt RGB| с уточнением параболой; уверенность — перепад среднего цвета в 4–8 px по обе стороны края ≥ CONTRAST_MIN.
   * pix = {x0, y0, w, h, data: RGBA} — прямоугольник снимка. → [{x, y, ok}]: ok true — край найден;
   * false — слабый перепад или пик у края полосы (точка как была) либо выброс против соседей (точка — по медиане соседей
   * от сглаженного контура, без ступенек маски);
   * null — полоса не помещается в pix (точка как была).
   */
  function refineContour(pix, poly, kp) {
    const n = poly.length, out = poly.map(p => ({x: p[0], y: p[1], ok: null}));
    const K = Math.round(SEARCH * torsoOf(kp) / DT), R = K * DT;      // полоса t ∈ [−R, R], отсчёты k = 0…2K
    if (n < 3 || K < 3 || !(pix.w >= 2 && pix.h >= 2)) return out;
    const sg = SIGMA / DT, M = Math.ceil(3 * sg), ker = new Float64Array(2 * M + 1);
    let ks = 0;
    for (let i = -M; i <= M; i++) ks += ker[i + M] = Math.exp(-i * i / (2 * sg * sg));
    for (let i = 0; i < ker.length; i++) ker[i] /= ks;
    const E = Math.max(M + 1, Math.ceil(SIDE[1] / DT)), NS = 2 * (K + E) + 1, ext = (K + E) * DT;  // запас: сглаживание, производная, перепад
    const raw = new Float64Array(3 * NS), sm = new Float64Array(3 * NS), g = new Float64Array(2 * K + 1);
    const T = new Float64Array(n), NX = new Float64Array(n), NY = new Float64Array(n), st = new Int8Array(n);  // st: 0 вне, 1 край, 2 неуверенно
    let area = 0;                                                     // знак площади → куда «наружу»
    for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    const sgn = area >= 0 ? 1 : -1, tn = Math.min(TAN, (n - 1) >> 1);
    const {x0, y0, w, h, data} = pix;
    const fits = (x, y) => x >= x0 + 0.5 && x <= x0 + w - 0.5 && y >= y0 + 0.5 && y <= y0 + h - 0.5;  // центры пикселей
    for (let i = 0; i < n; i++) {
      const p = poly[i], a = poly[(i + n - tn) % n], b = poly[(i + tn) % n];
      const tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty);
      if (!tl) continue;
      const nx = sgn * ty / tl, ny = -sgn * tx / tl;
      if (!fits(p[0] - ext * nx, p[1] - ext * ny) || !fits(p[0] + ext * nx, p[1] + ext * ny)) continue;
      NX[i] = nx; NY[i] = ny;
      for (let s = 0; s < NS; s++) {                                  // цвет вдоль нормали, билинейно
        const t = (s - K - E) * DT, u = p[0] + t * nx - x0 - 0.5, v = p[1] + t * ny - y0 - 0.5;
        const ix = Math.max(0, Math.min(Math.floor(u), w - 2)), iy = Math.max(0, Math.min(Math.floor(v), h - 2)), fx = u - ix, fy = v - iy;
        const q = (iy * w + ix) * 4, q2 = q + w * 4;
        for (let c = 0; c < 3; c++)
          raw[s * 3 + c] = (data[q + c] * (1 - fx) + data[q + 4 + c] * fx) * (1 - fy) + (data[q2 + c] * (1 - fx) + data[q2 + 4 + c] * fx) * fy;
      }
      for (let s = M; s < NS - M; s++) for (let c = 0; c < 3; c++) {   // сглаживание вдоль t
        let acc = 0;
        for (let j = -M; j <= M; j++) acc += ker[j + M] * raw[(s + j) * 3 + c];
        sm[s * 3 + c] = acc;
      }
      let kb = 0;
      for (let k = 0; k <= 2 * K; k++) {                              // g(t) = |d/dt RGB|
        const s = k + E;
        const dr = sm[(s + 1) * 3] - sm[(s - 1) * 3], dg = sm[(s + 1) * 3 + 1] - sm[(s - 1) * 3 + 1], db = sm[(s + 1) * 3 + 2] - sm[(s - 1) * 3 + 2];
        g[k] = Math.hypot(dr, dg, db) / (2 * DT);
        if (g[k] > g[kb]) kb = k;
      }
      let t = kb * DT - R;
      if (kb > 0 && kb < 2 * K) {                                     // вершина параболы по трём отсчётам
        const den = g[kb - 1] - 2 * g[kb] + g[kb + 1];
        if (den < 0) t += Math.max(-0.5, Math.min(0.5, 0.5 * (g[kb - 1] - g[kb + 1]) / den)) * DT;
      }
      // перепад: средний цвет (до сглаживания) в 4–8 px внутрь и наружу от найденного края
      let dr = 0, dg = 0, db = 0, cnt = 0;
      const lo = Math.ceil(SIDE[0] / DT), hi = Math.floor(SIDE[1] / DT), s0 = Math.round(t / DT) + K + E;
      for (let j = lo; j <= hi; j++) {
        const sa = Math.min(NS - 1, s0 + j) * 3, sb = Math.max(0, s0 - j) * 3;
        dr += raw[sa] - raw[sb]; dg += raw[sa + 1] - raw[sb + 1]; db += raw[sa + 2] - raw[sb + 2]; cnt++;
      }
      st[i] = Math.hypot(dr, dg, db) / cnt >= CONTRAST_MIN && Math.abs(t) < R - 2 ? 1 : 2;
      T[i] = t;
      if (st[i] === 1) { out[i].x = p[0] + t * nx; out[i].y = p[1] + t * ny; out[i].ok = true; } else out[i].ok = false;
    }
    // выбросы: край e_i — вдоль нормали от сглаженного контура p̄_i (среднее точек ±3), чтобы ступеньки маски не были «выбросами»;
    // e_i против скользящей медианы уверенных соседей > 3·MAD + 2 px → неуверенно, на p̄_i + медиана
    const hw = Math.min(MED_WIN, (n - 1) >> 1), win = new Float64Array(2 * hw + 1), med = new Float64Array(n), dev = [];
    const BX = new Float64Array(n), BY = new Float64Array(n), Ev = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (st[i] !== 1) continue;
      let sx = 0, sy = 0;
      for (let j = -hw; j <= hw; j++) { const q = poly[(i + j + n) % n]; sx += q[0]; sy += q[1]; }
      BX[i] = sx / (2 * hw + 1); BY[i] = sy / (2 * hw + 1);
      Ev[i] = T[i] + (poly[i][0] - BX[i]) * NX[i] + (poly[i][1] - BY[i]) * NY[i];
    }
    for (let i = 0; i < n; i++) {
      if (st[i] !== 1) continue;
      let c = 0;
      for (let j = -hw; j <= hw; j++) { const q = (i + j + n) % n; if (st[q] === 1) win[c++] = Ev[q]; }
      for (let a = 1; a < c; a++) for (let b = a; b > 0 && win[b - 1] > win[b]; b--) { const x = win[b]; win[b] = win[b - 1]; win[b - 1] = x; }
      med[i] = c & 1 ? win[c >> 1] : (win[c / 2 - 1] + win[c / 2]) / 2;
      dev.push(Math.abs(Ev[i] - med[i]));
    }
    if (!dev.length) return out;
    dev.sort((a, b) => a - b);
    const lim = 3 * dev[dev.length >> 1] + 2;
    for (let i = 0; i < n; i++) {
      if (st[i] !== 1 || Math.abs(Ev[i] - med[i]) <= lim) continue;
      out[i].x = BX[i] + med[i] * NX[i]; out[i].y = BY[i] + med[i] * NY[i]; out[i].ok = false;
    }
    return out;
  }

  root.PhotosZones = {ZONES_VERSION, ZONES, CONTRAST_MIN, SEARCH, STEP, zonesFor, kind, frame, roi, stepOf, maskContour, refineContour};
})(globalThis);
