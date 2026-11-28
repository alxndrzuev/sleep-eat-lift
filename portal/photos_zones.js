// Страница «Фото»: зоны сравнения (плечи, руки, живот сбоку) — какие вырезки у позы, рамка зоны по суставам, область поиска края,
// контур маски MediaPipe и уточнение края по самому снимку в полном разрешении.
// Чистая логика без DOM; подключается обычным <script> после photos_core.js (берёт оттуда FRAME). Тесты — desktop/test/portal_photos_zones.test.js.
// В зонах — только поворот и сдвиг, масштаб — общий (из PhotosCore.alignAll). Замеры — в px оригинала.
(function (root) {
  "use strict";
  const ZONES_VERSION = 2;                                            // 2 — край «тело → не тело», рука — свободная часть, плечи и живот — средняя по полосе
  const FRAME_HS = root.PhotosCore.FRAME.HS;                           // рост в шаблоне, px (4300)
  const esc = x => String(x).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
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
  // край по цвету: признак цвета — отход от серого (r, g − среднее) / (r + g + b) × CHROMA и яркость (/765) × 1: кожа цветная, стена,
  // тень, рама — почти серые; тень на стене — фон, линия на коже — тело. У тёмных (r + g + b < DARK) отход делится на DARK:
  // цветность почти чёрного — шум ~1/(r + g + b), он рвал бы полосу фона
  const CHROMA = 20, DARK = 300;
  const SEP = 0.15;                                                   // цвет тела и фона различимы: расстояние признаков ≥ SEP, иначе неуверенно
  const BG_W = 16, BG_NB = 7;                                         // цвет фона — медиана 16 px за полосой; не влезло — медиана соседей ±7
  const RUN = 2;                                                      // фон короче 2 px (и обрезанный концом полосы) — шум, не край
  const XW = 4;                                                       // середина края (α = ½) ищется в ±4 px от перехода тело → фон
  const HUE = [0.05, 0.15];                                           // доля оттенка в перепаде «тело − фон»: ≤ 0.05 — полный RGB, ≥ 0.15 — только оттенок, между — плавно
  const ACROSS = [-1, 0, 1];                                          // профиль — среднее трёх линий через 1 px вдоль края: шум ÷ √3
  const SIDE = [4, 8];                                                // перепад: средний цвет в 4–8 px внутрь и наружу от края

  /** Признак цвета для «тело или фон»: [CHROMA·(r − m)/max(Σ, DARK), то же для g, яркость Σ/765], m = Σ/3. */
  const feat = (r, g, b) => { const s = r + g + b, m = s / 3, d = CHROMA / Math.max(s, DARK); return [d * (r - m), d * (g - m), s / 765]; };
  const fdist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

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

  /** Полоса поиска края по корпусу kp: K отсчётов в каждую сторону (шаг DT), R = K·DT px, M — полуокно гаусса, E — запас отсчётов
   *  за полосой (сглаживание, перепад), ext = (K + E)·DT. */
  function bandOf(kp) {
    const K = Math.round(SEARCH * torsoOf(kp) / DT), M = Math.ceil(3 * SIGMA / DT), E = Math.max(M + 1, Math.ceil(SIDE[1] / DT));
    return {K, R: K * DT, M, E, ext: (K + E) * DT};
  }

  /**
   * Только для набора (scripts/photos_bench.js): приложение этот поиск не вызывает — макушка и подошвы по маске (разбор: задача 9, не взято).
   * Поиск края у одной точки — общий для контура (refineContour) и макушки с подошвами (refinePoint). pix = {x0, y0, w, h, data: RGBA},
   * полоса ±SEARCH·корпус kp. → null (корпус мал, pix пуст) или {R, refs, edge}:
   * refs(p, nx, ny) — цвет тела body (медиана начала полосы и ещё R глубже, против нормали n) и фона back (медиана BG_W px за полосой;
   * не влезло в pix — null); полоса с запасом не помещается в pix — null.
   * edge(p, nx, ny, body, back) — профиль цвета вдоль нормали наружу (шаг 0.5 px, билинейно, среднее трёх линий ±1 px вдоль края,
   * сглаживание гауссом σ 1.5 px); каждый отсчёт — «тело» или «фон»: ближе по признаку цвета (feat: цветность весит больше яркости) к
   * body или back; край — первый изнутри переход тело → фон, после которого фон держится дольше RUN px внутри полосы (серая тень
   * вплотную к телу, рама двери — фон; линия на коже — тело); положение — по RGB: доля тела α = ½ (проекция на «тело − фон»; ось
   * серого — с весом по доле оттенка: 0 при ≥ 0.15, полный при ≤ 0.05) в ±XW px от перехода; уверенность ok — тело и фон различимы
   * (≥ SEP), переход есть (не у конца полосы) и перепад среднего цвета в 4–8 px по обе стороны края ≥ CONTRAST_MIN.
   * → {t — сдвиг края вдоль нормали, |t| ≤ R; ok}.
   */
  function edgeKit(pix, kp) {
    const {K, R, M, E, ext} = bandOf(kp);
    if (K < 3 || !(pix && pix.w >= 2 && pix.h >= 2)) return null;
    const sg = SIGMA / DT, ker = new Float64Array(2 * M + 1);
    let ks = 0;
    for (let i = -M; i <= M; i++) ks += ker[i + M] = Math.exp(-i * i / (2 * sg * sg));
    for (let i = 0; i < ker.length; i++) ker[i] /= ks;
    const NS = 2 * (K + E) + 1, NB = Math.ceil(BG_W / DT);            // отсчётов профиля; фона за полосой
    const raw = new Float64Array(3 * NS), sm = new Float64Array(3 * NS), cls = new Int8Array(2 * K + 1);
    const buf = [0, 1, 2].map(() => new Float64Array(Math.max(E + K, NB)));
    const {x0, y0, w, h, data} = pix;
    const fits = (x, y) => x >= x0 + 0.5 && x <= x0 + w - 0.5 && y >= y0 + 0.5 && y <= y0 + h - 0.5;  // центры пикселей
    const at = (px, py, o, c) => {                                    // цвет в точке (билинейно, у края pix — по краю), канал c в o[c]
      const u = px - x0 - 0.5, v = py - y0 - 0.5, ix = Math.max(0, Math.min(Math.floor(u), w - 2)), iy = Math.max(0, Math.min(Math.floor(v), h - 2));
      const fx = Math.max(0, Math.min(1, u - ix)), fy = Math.max(0, Math.min(1, v - iy)), q = (iy * w + ix) * 4, q2 = q + w * 4;
      for (let k = 0; k < 3; k++) o[k][c] = (data[q + k] * (1 - fx) + data[q + 4 + k] * fx) * (1 - fy) + (data[q2 + k] * (1 - fx) + data[q2 + 4 + k] * fx) * fy;
    };
    const medOf = (arr, m) => arr.slice(0, m).sort()[m >> 1];
    const lo = Math.ceil(SIDE[0] / DT), hi = Math.floor(SIDE[1] / DT), run = Math.ceil(RUN / DT), xw = Math.round(XW / DT);

    function refs(p, nx, ny) {
      if (!fits(p[0] - ext * nx, p[1] - ext * ny) || !fits(p[0] + ext * nx, p[1] + ext * ny)) return null;
      for (let d = 0; d < E + K; d++) { const t = -ext - K * DT + d * DT; at(p[0] + t * nx, p[1] + t * ny, buf, d); }
      const body = [0, 1, 2].map(c => medOf(buf[c], E + K)), tf = ext + NB * DT;
      if (!fits(p[0] + tf * nx, p[1] + tf * ny)) return {body, back: null};
      for (let d = 0; d < NB; d++) { const t = ext + (d + 1) * DT; at(p[0] + t * nx, p[1] + t * ny, buf, d); }
      return {body, back: [0, 1, 2].map(c => medOf(buf[c], NB))};
    }

    function edge(p, nx, ny, body, back) {
      const fb = feat(body[0], body[1], body[2]), fg = feat(back[0], back[1], back[2]);
      raw.fill(0);
      for (const o of ACROSS) for (let s = 0; s < NS; s++) {          // цвет вдоль нормали, билинейно; среднее по линиям ±ACROSS px вдоль края
        const t = (s - K - E) * DT, u = p[0] + t * nx - o * ny - x0 - 0.5, v = p[1] + t * ny + o * nx - y0 - 0.5;
        const ix = Math.max(0, Math.min(Math.floor(u), w - 2)), iy = Math.max(0, Math.min(Math.floor(v), h - 2));
        const fx = Math.max(0, Math.min(1, u - ix)), fy = Math.max(0, Math.min(1, v - iy)), q = (iy * w + ix) * 4, q2 = q + w * 4;
        for (let c = 0; c < 3; c++)
          raw[s * 3 + c] += ((data[q + c] * (1 - fx) + data[q + 4 + c] * fx) * (1 - fy) + (data[q2 + c] * (1 - fx) + data[q2 + 4 + c] * fx) * fy) / ACROSS.length;
      }
      for (let s = M; s < NS - M; s++) for (let c = 0; c < 3; c++) {   // сглаживание вдоль t
        let acc = 0;
        for (let j = -M; j <= M; j++) acc += ker[j + M] * raw[(s + j) * 3 + c];
        sm[s * 3 + c] = acc;
      }
      for (let k = 0; k <= 2 * K; k++) {                              // класс отсчёта: 1 тело, 0 фон
        const s = k + E, f = feat(sm[s * 3], sm[s * 3 + 1], sm[s * 3 + 2]);
        cls[k] = fdist(f, fb) < fdist(f, fg) ? 1 : 0;
      }
      let kc = -1;                                                    // первый отсчёт фона, после которого фон держится дольше run
      for (let k = 0; k <= 2 * K && kc < 0; k++) {
        if (cls[k]) continue;
        let e = k;
        while (e <= 2 * K && !cls[e]) e++;
        if (e - k > run) kc = k; else k = e;
      }
      // положение: доля тела α(t) по RGB — проекция (цвет − фон) на (тело − фон); размытие смешивает RGB линейно, поэтому α = ½ —
      // середина края при любом фоне, тёмном тоже. Тело и фон различаются оттенком — проекция без оси серого (тень, рама, тёмный фон
      // серые: α ≈ 0 на любом из них); почти только яркостью (одежда без оттенка на стене) — по полному RGB; между — вес оси серого
      // плавно по доле оттенка (HUE), без скачка между соседними точками
      // α = ½ — ближайшее к переходу в ±XW px (нет — сам переход). Уточнение пиком |d/dt RGB| снято: ни в одной сцене не помогало
      let t = 0;
      if (kc > 0) {
        const br = back[0], bgc = back[1], bb = back[2], vr = body[0] - br, vg = body[1] - bgc, vb = body[2] - bb;
        const vm = (vr + vg + vb) / 3, hs = Math.sqrt(((vr - vm) ** 2 + (vg - vm) ** 2 + (vb - vm) ** 2) / (vr * vr + vg * vg + vb * vb || 1));
        const grey = 3 * Math.max(0, Math.min(1, (HUE[1] - hs) / (HUE[1] - HUE[0])));   // вес оси серого: 0 — только оттенок, 3 — полный RGB
        const ip = (a0, a1, a2) => { const m = (a0 + a1 + a2) / 3; return (a0 - m) * (vr - vm) + (a1 - m) * (vg - vm) + (a2 - m) * (vb - vm) + grey * m * vm; };
        const vv = ip(vr, vg, vb) || 1e-9, half = k => { const s = (k + E) * 3; return ip(sm[s] - br, sm[s + 1] - bgc, sm[s + 2] - bb) / vv - 0.5; };
        let kx = -1;
        for (let d = 0; d <= xw && kx < 0; d++) for (const k of [kc - 1 - d, kc - 1 + d]) {
          if (kx >= 0 || k < 0 || k >= 2 * K) continue;
          const a = half(k), b = half(k + 1);
          if (a >= 0 && b < 0) kx = k + a / (a - b);
        }
        if (kx < 0) kx = kc - 0.5;
        t = kx * DT - R;
      }
      // перепад: средний цвет (до сглаживания) в 4–8 px внутрь и наружу от найденного края
      let dr = 0, dg = 0, db = 0, cnt = 0;
      const s0 = Math.round(t / DT) + K + E;
      for (let j = lo; j <= hi; j++) {
        const sa = Math.min(NS - 1, s0 + j) * 3, sb = Math.max(0, s0 - j) * 3;
        dr += raw[sa] - raw[sb]; dg += raw[sa + 1] - raw[sb + 1]; db += raw[sa + 2] - raw[sb + 2]; cnt++;
      }
      return {t, ok: kc > 0 && fdist(fb, fg) >= SEP && Math.hypot(dr, dg, db) / cnt >= CONTRAST_MIN};
    }

    return {R, refs, edge};
  }

  /**
   * Уточнение края по снимку: для каждой точки контура poly ([x, y], px снимка) — поиск края у точки (edgeKit) вдоль нормали наружу
   * (нормаль — к касательной по точкам ±3) в полосе ±SEARCH·корпус; цвет фона, не влезший в pix, — медиана фона соседей ±BG_NB.
   * pix = {x0, y0, w, h, data: RGBA} — прямоугольник снимка. → [{x, y, ok}]: ok true — край найден;
   * false — тело и фон неразличимы, перехода нет (или он у конца полосы) или перепад слабый (точка как была) либо выброс против соседей (точка — по медиане соседей
   * от сглаженного контура, без ступенек маски; уверенных соседей в окне ±3, кроме самой точки, — не меньше 4 из 6: ещё fix true —
   * замер по ней можно);
   * null — полоса не помещается в pix (точка как была).
   */
  function refineContour(pix, poly, kp) {
    const n = poly.length, out = poly.map(p => ({x: p[0], y: p[1], ok: null})), kit = n >= 3 ? edgeKit(pix, kp) : null;
    if (!kit) return out;
    const T = new Float64Array(n), NX = new Float64Array(n), NY = new Float64Array(n), st = new Int8Array(n);  // st: 0 вне, 1 край, 2 неуверенно
    const BODY = new Float64Array(3 * n), BACK = new Float64Array(3 * n), hasB = new Uint8Array(n), use = new Uint8Array(n);
    let area = 0;                                                     // знак площади → куда «наружу»
    for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    const sgn = area >= 0 ? 1 : -1, tn = Math.min(TAN, (n - 1) >> 1);
    // 1) нормали, цвет тела и цвет фона
    for (let i = 0; i < n; i++) {
      const p = poly[i], a = poly[(i + n - tn) % n], b = poly[(i + tn) % n];
      const tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty);
      if (!tl) continue;
      const nx = sgn * ty / tl, ny = -sgn * tx / tl, r = kit.refs(p, nx, ny);
      if (!r) continue;
      NX[i] = nx; NY[i] = ny; use[i] = 1;
      for (let c = 0; c < 3; c++) BODY[i * 3 + c] = r.body[c];
      if (r.back) { for (let c = 0; c < 3; c++) BACK[i * 3 + c] = r.back[c]; hasB[i] = 1; }
    }
    // фон за кадром или за pix — медиана фона соседей по контуру (±BG_NB точек)
    const BK = new Float64Array(3 * n), okB = new Uint8Array(n), tmp = [[], [], []];
    for (let i = 0; i < n; i++) {
      if (!use[i]) continue;
      if (hasB[i]) { for (let c = 0; c < 3; c++) BK[i * 3 + c] = BACK[i * 3 + c]; okB[i] = 1; continue; }
      tmp[0].length = tmp[1].length = tmp[2].length = 0;
      for (let j = -BG_NB; j <= BG_NB; j++) { const q = (i + j + n) % n; if (hasB[q]) for (let c = 0; c < 3; c++) tmp[c].push(BACK[q * 3 + c]); }
      if (!tmp[0].length) continue;
      for (let c = 0; c < 3; c++) BK[i * 3 + c] = tmp[c].sort((x, y) => x - y)[tmp[c].length >> 1];
      okB[i] = 1;
    }
    // 2) край у каждой точки
    for (let i = 0; i < n; i++) {
      if (!use[i]) continue;
      const p = poly[i], nx = NX[i], ny = NY[i];
      if (!okB[i]) { out[i].ok = false; st[i] = 2; continue; }
      const e = kit.edge(p, nx, ny, [BODY[i * 3], BODY[i * 3 + 1], BODY[i * 3 + 2]], [BK[i * 3], BK[i * 3 + 1], BK[i * 3 + 2]]);
      st[i] = e.ok ? 1 : 2;
      T[i] = e.t;
      if (e.ok) { out[i].x = p[0] + e.t * nx; out[i].y = p[1] + e.t * ny; out[i].ok = true; } else out[i].ok = false;
    }
    // выбросы: край e_i — вдоль нормали от сглаженного контура p̄_i (среднее точек ±3), чтобы ступеньки маски не были «выбросами»;
    // e_i против скользящей медианы уверенных соседей > 3·MAD + 2 px → неуверенно, на p̄_i + медиана
    const hw = Math.min(MED_WIN, (n - 1) >> 1), win = new Float64Array(2 * hw + 1), med = new Float64Array(n), dev = [];
    const BX = new Float64Array(n), BY = new Float64Array(n), Ev = new Float64Array(n), cnt = new Int8Array(n);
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
      med[i] = c & 1 ? win[c >> 1] : (win[c / 2 - 1] + win[c / 2]) / 2; cnt[i] = c;
      dev.push(Math.abs(Ev[i] - med[i]));
    }
    if (!dev.length) return out;
    dev.sort((a, b) => a - b);
    const lim = 3 * dev[dev.length >> 1] + 2;
    for (let i = 0; i < n; i++) {
      if (st[i] !== 1 || Math.abs(Ev[i] - med[i]) <= lim) continue;
      out[i].x = BX[i] + med[i] * NX[i]; out[i].y = BY[i] + med[i] * NY[i]; out[i].ok = false;
      if (cnt[i] - 1 > hw) out[i].fix = true;                         // уверенных соседей (без самой точки) — больше половины из 2·hw: по замене можно мерить
    }
    return out;
  }

  /**
   * Макушка (dir [0, −1]: тело ниже, фон выше) или подошвы (dir [0, 1]: тело выше, фон — пол) по краю снимка — тем же поиском, что
   * refineContour (edgeKit), вдоль dir от точки силуэта pt ([x, y], px снимка): цвет тела — медиана из головы (волос) или стоп чуть
   * глубже полосы, фона — за полосой. → {pt, ok}: ok false — тело и фон не различить, края в полосе нет, перепад слабый или профиль
   * не помещается в pix: точка как была. Сдвиг — вдоль dir и не дальше полосы (±SEARCH·корпус).
   */
  function refinePoint(pix, pt, dir, kp) {
    const no = {pt: pt ? [pt[0], pt[1]] : null, ok: false}, kit = pt && dir ? edgeKit(pix, kp) : null;
    if (!kit) return no;
    const r = kit.refs(pt, dir[0], dir[1]);
    if (!r || !r.back) return no;
    const e = kit.edge(pt, dir[0], dir[1], r.body, r.back);
    return e.ok ? {pt: [pt[0] + e.t * dir[0], pt[1] + e.t * dir[1]], ok: true} : no;
  }

  /** Только для набора. Прямоугольник снимка W×H (целые px) вокруг pt, где refinePoint берёт всё (полоса, цвет тела глубже, фон за ней): квадрат ±(ext + max(R, BG_W) + 2),
   *  обрезанный кадром; корпуса нет или пусто → null. */
  function pointBox(pt, kp, W, H) {
    const {K, R, ext} = bandOf(kp);
    if (!(K >= 3) || !pt) return null;
    const d = ext + Math.max(R, BG_W) + 2;
    const x0 = Math.max(0, Math.floor(pt[0] - d)), y0 = Math.max(0, Math.floor(pt[1] - d));
    const x1 = Math.min(W, Math.ceil(pt[0] + d)), y1 = Math.min(H, Math.ceil(pt[1] + d));
    return x1 > x0 && y1 > y0 ? {x: x0, y: y0, w: x1 - x0, h: y1 - y0} : null;
  }

  // полосы замера: плечи — доли корпуса вниз от линии плеч (дельты; ниже руки расходятся — ширина там про руки, не про плечи),
  // рука — доли плечо–локоть, живот — доли шея–таз (под рёбрами до резинки трусов; ниже — ягодицы и кисть, выше — грудь)
  const BAND = {shoulders: [0.05, 0.20], arm: [0.25, 0.75], belly: [0.50, 0.78]};
  const WRIST_SKIP = 0.06;                                            // строки живота вокруг запястья (доля корпуса) не в счёт
  const TOP = 5;                                                      // рука: v — среднее 5 сечений; меньше 5 строк — нет замера
  const TOUCH = 2;                                                    // контур в 2 px от края кадра — «касается»
  const ARM_Q = 0.8;                                                  // рука: v — 5 сечений вокруг 80-го процентиля ширины (не максимум: устойчив к сбоям края)
  const GOOD = 0.6;                                                   // рука: сечений с уверенными концами — не меньше 60 %, иначе «край»
  const WEAK_MAX = 0.25, WEAK_RUN = 0.15;                             // плечи, живот: неуверенных строк — не больше 25 %, подряд — не дольше 15 % полосы
  const RUN_MIN = 0.2;                                                // рука: свободная часть короче 20 % полосы — «край»
  const SLOPE = 1, SLOPE_D = 0.01;                                    // рука: конец сечения круче 45° (наклон по соседям ±1 % корпуса) — не свободная рука

  /**
   * Сечения свободной руки: из строк rows ({v, o0, o1}, по возрастанию v с шагом 1; с запасом d за полосой) — те, где оба конца отрезка идут пологим
   * краем (|наклон| ≤ SLOPE по строкам v ± d), непрерывный участок, содержащий середину полосы mid (такого нет — ближайший к ней).
   * Скачок конца (сечение ушло в предплечье, корпус, голову) и скругления у подмышки и локтевого сгиба круче — они делят полосу
   * на участки и сами в замер не идут. Пологих строк нет → [].
   */
  function freeRun(rows, d, mid) {
    const at = new Map(rows.map((r, i) => [Math.round(r.v * 2), i])), runs = [];
    const nb = (r, k) => { const i = at.get(Math.round((r.v + k) * 2)); return i === undefined ? null : rows[i]; };
    let cur = null;
    for (const r of rows) {
      const a = nb(r, -d), b = nb(r, d);
      const ok = a && b && Math.abs(b.o0 - a.o0) <= 2 * d * SLOPE && Math.abs(b.o1 - a.o1) <= 2 * d * SLOPE;
      if (ok && cur && Math.abs(r.v - cur[cur.length - 1].v - 1) < 1e-6) cur.push(r);
      else if (ok) runs.push(cur = [r]);
      else cur = null;
    }
    let best = [], bd = Infinity;
    for (const run of runs) {
      const e = mid < run[0].v ? run[0].v - mid : mid > run[run.length - 1].v ? mid - run[run.length - 1].v : 0;
      if (e < bd) { bd = e; best = run; }
    }
    return best;
  }

  /**
   * Замер зоны, px снимка: поворот точек на frame.angle вокруг frame.center, затем строки/сечения шагом 1 px;
   * строка неуверенная, если её конец на неуверенном ребре (ok false, кроме выбросов, заменённых по соседям, — fix). Отрезок строки:
   * shoulders — от левой до правой точки контура, arm и belly — содержащий точку оси.
   * v: shoulders, belly — средняя ширина всех строк полосы (не максимум: он садится на край полосы — руки, ягодицы, кисть), ширина
   * неуверенной — линейно по ближайшим уверенным; неуверенных > WEAK_MAX или подряд > WEAK_RUN полосы — «край».
   * arm — только сечения свободной руки (freeRun: нет их или короче RUN_MIN полосы — «край»), среднее 5 сечений вокруг ARM_Q-го
   * процентиля ширины среди всех; неуверенное сечение не уже самого узкого из этих 5 или уверенных < GOOD — «край».
   * pts = [{x, y, ok}] (refineContour). Нет замера: why «обрезано» — полоса за roi/кадром, контур касается края кадра,
   * конец строки в непроверенном месте (ok null) или меньше 5 строк.
   * dbg — необязательно, для проверочного набора: dbg.segs = [[x0, y0, x1, y1]] — отрезки замера в px снимка, dbg.weak — доля
   * неуверенных строк.
   */
  function measure(id, pts, kp, roi, dbg) {
    const NO = why => ({v: null, why}), f = frame(id, kp), L = torsoOf(kp), n = pts ? pts.length : 0;
    if (!f || n < 3 || !(L > 0) || !kp.w || !kp.h) return NO("обрезано");
    const k = kind(id), co = Math.cos(f.angle), si = Math.sin(f.angle), cx = f.center[0], cy = f.center[1];
    const rot = (x, y) => [cx + co * (x - cx) - si * (y - cy), cy + si * (x - cx) + co * (y - cy)];
    const inv = (x, y) => [cx + co * (x - cx) + si * (y - cy), cy - si * (x - cx) + co * (y - cy)];
    const P = pts.map(p => rot(p.x, p.y)), A = rot(f.axis[0][0], f.axis[0][1]), B = rot(f.axis[1][0], f.axis[1][1]);
    // dim — по какой координате «строка» (1: y = v, пересечения по x; 0: x = v, пересечения по y); ap — координата оси, null — крайние точки
    let dim, lo, hi, ap = null, skip = null;
    if (k === "shoulders") { dim = 1; lo = (A[1] + B[1]) / 2 + BAND.shoulders[0] * L; hi = (A[1] + B[1]) / 2 + BAND.shoulders[1] * L; }
    else if (k === "arm") { dim = 0; lo = A[0] + BAND.arm[0] * (B[0] - A[0]); hi = A[0] + BAND.arm[1] * (B[0] - A[0]); ap = (A[1] + B[1]) / 2; }
    else {
      dim = 1; lo = A[1] + BAND.belly[0] * L; hi = A[1] + BAND.belly[1] * L; ap = (A[0] + B[0]) / 2;
      const ws = ["wl", "wr"].map(w => kp.j && kp.j[w] ? rot(kp.j[w][0], kp.j[w][1])[1] : null).filter(y => y !== null);
      skip = v => ws.some(y => Math.abs(v - y) <= WRIST_SKIP * L);
    }
    if (lo > hi) { const t = lo; lo = hi; hi = t; }
    let rows = [];
    const o = 1 - dim;
    const ext = k === "arm" ? Math.max(2, Math.round(SLOPE_D * L)) : 0;   // рука: строки за полосой — соседи для наклона у её краёв
    for (let v = lo - ext; v <= hi + ext + 1e-9; v++) {
      if (skip && skip(v)) continue;
      const xs = [];
      for (let i = 0; i < n; i++) {
        const a = P[i], b = P[(i + 1) % n];
        if ((a[dim] <= v) !== (b[dim] <= v)) xs.push({o: a[o] + (v - a[dim]) / (b[dim] - a[dim]) * (b[o] - a[o]), i});
      }
      if (xs.length < 2) continue;
      xs.sort((p, q) => p.o - q.o);
      let s = null;
      if (ap === null) s = [xs[0], xs[xs.length - 1]];
      else for (let j = 0; j + 1 < xs.length; j += 2) if (xs[j].o <= ap && ap <= xs[j + 1].o) { s = [xs[j], xs[j + 1]]; break; }
      if (s) rows.push({v, w: s[1].o - s[0].o, s, o0: s[0].o, o1: s[1].o});
    }
    if (k === "arm") {                                                // рука — только свободная часть, без предплечья, корпуса и скруглений
      if (rows.filter(r => r.v >= lo && r.v <= hi + 1e-9).length < TOP) return NO("обрезано");
      rows = freeRun(rows, ext, (lo + hi) / 2).filter(r => r.v >= lo && r.v <= hi + 1e-9);
      if (rows.length < TOP || rows.length < RUN_MIN * (hi - lo)) return NO("край");   // свободной руки почти нет — мерить нечего
    }
    if (rows.length < TOP) return NO("обрезано");
    // прямоугольник полосы (повёрнутые координаты): вдоль — рассчитанный диапазон, поперёк — по найденным отрезкам
    const cmin = Math.min(...rows.map(r => r.o0)), cmax = Math.max(...rows.map(r => r.o1));
    const rx = dim === 1 ? [cmin, cmax] : [lo, hi], ry = dim === 1 ? [lo, hi] : [cmin, cmax];
    const inside = (x, y, r) => x >= r.x - 0.5 && y >= r.y - 0.5 && x <= r.x + r.w + 0.5 && y <= r.y + r.h + 0.5;
    const photo = {x: 0, y: 0, w: kp.w, h: kp.h};
    for (const x of rx) for (const y of ry) {
      const q = inv(x, y);
      if (!inside(q[0], q[1], photo) || (roi && !inside(q[0], q[1], roi))) return NO("обрезано");
    }
    for (let i = 0; i < n; i++) {
      const q = P[i], x = pts[i].x, y = pts[i].y;
      if (q[0] >= rx[0] && q[0] <= rx[1] && q[1] >= ry[0] && q[1] <= ry[1] &&
          (x <= TOUCH || y <= TOUCH || x >= kp.w - TOUCH || y >= kp.h - TOUCH)) return NO("обрезано");
    }
    // конец строки в непроверенном месте (ok null) — «обрезано»; на неуверенном ребре (ok false, не fix) — строка неуверенная (weak)
    let cut = false;
    for (const r of rows) {
      r.weak = false;
      for (const e of r.s) for (const p of [pts[e.i], pts[(e.i + 1) % n]]) { if (p.ok === null) cut = true; else if (p.ok === false && !p.fix) r.weak = true; }
    }
    if (cut) return NO("обрезано");
    const nw = rows.filter(r => r.weak).length;
    if (dbg) dbg.weak = nw / rows.length;
    const seg = r => { const a = dim === 1 ? inv(r.o0, r.v) : inv(r.v, r.o0), b = dim === 1 ? inv(r.o1, r.v) : inv(r.v, r.o1); return [a[0], a[1], b[0], b[1]]; };
    if (k === "arm") {
      // рука: окно из 5 сечений вокруг ARM_Q-го процентиля ширины — среди всех сечений; неуверенное сечение не уже самого узкого
      // в окне (могло бы стоять в окне или выше) → «край»; неуверенные узкие на замер не влияют. Уверенных меньше GOOD — «край»
      if (rows.length - nw < GOOD * rows.length) return NO("край");
      const all = rows.slice().sort((p, q) => q.w - p.w);
      const j = Math.max(0, Math.min(all.length - TOP, Math.round((1 - ARM_Q) * (all.length - 1)) - (TOP >> 1))), sel = all.slice(j, j + TOP);
      if (dbg) dbg.segs = sel.map(seg);
      const wmin = sel[sel.length - 1].w;
      if (all.some(r => r.weak && r.w >= wmin)) return NO("край");
      return {v: sel.reduce((a, r) => a + r.w, 0) / TOP, why: null};
    }
    // плечи, живот: средняя ширина всех строк полосы; ширина неуверенной строки — по ближайшим уверенным строкам (линейно по v).
    // Неуверенных больше WEAK_MAX или подряд дольше WEAK_RUN полосы — «край»
    if (nw > WEAK_MAX * rows.length || rows.length - nw < TOP) return NO("край");
    let run = 0, from = null;
    for (const r of rows) {
      if (!r.weak) { from = null; continue; }
      if (from === null) from = r.v;
      run = Math.max(run, r.v - from + 1);
    }
    if (run > WEAK_RUN * (hi - lo)) return NO("край");
    let sum = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.weak) { sum += r.w; continue; }
      let a = i - 1, b = i + 1;
      while (a >= 0 && rows[a].weak) a--;
      while (b < rows.length && rows[b].weak) b++;
      const A = a >= 0 ? rows[a] : null, Bq = b < rows.length ? rows[b] : null;
      sum += !A ? Bq.w : !Bq ? A.w : A.w + (Bq.w - A.w) * (r.v - A.v) / (Bq.v - A.v);
    }
    if (dbg) dbg.segs = rows.filter((r, i) => i % 15 === 0 && !r.weak).map(seg);
    const v = sum / rows.length;
    return v > 0 ? {v, why: null} : NO("обрезано");
  }

  /** Матрица вырезки для canvas.setTransform(a, b, c, d, e, f): снимок → вырезка; поворот на frame.angle, масштаб s, frame.center → ZONES[kind].at. */
  function cropMatrix(id, kp, s) {
    const f = frame(id, kp);
    if (!f) return null;
    const at = ZONES[kind(id)].at, co = s * Math.cos(f.angle), si = s * Math.sin(f.angle);
    return [co, si, -si, co, at[0] - (co * f.center[0] - si * f.center[1]), at[1] - (si * f.center[0] + co * f.center[1])];
  }

  /** Упрощение замкнутого контура (Дуглас–Пекер, допуск tol, px); точки — [x, y] или {x, y}; возвращает исходные элементы. */
  function simplify(pts, tol) {
    const n = pts.length, X = p => p.x !== undefined ? p.x : p[0], Y = p => p.y !== undefined ? p.y : p[1];
    if (n <= 3) return pts.slice();
    let far = 1, fd = -1;                                             // разрез кольца: самая дальняя от первой точка
    for (let i = 1; i < n; i++) { const d = Math.hypot(X(pts[i]) - X(pts[0]), Y(pts[i]) - Y(pts[0])); if (d > fd) { fd = d; far = i; } }
    const chain = (a, b) => {                                         // a…b — индексы по кругу; → индексы оставленных точек, концы включены
      const idx = []; for (let i = a; ; i = (i + 1) % n) { idx.push(i); if (i === b) break; }
      const keep = new Uint8Array(idx.length); keep[0] = keep[idx.length - 1] = 1;
      const st = [[0, idx.length - 1]];
      while (st.length) {
        const [i0, i1] = st.pop(), p = pts[idx[i0]], q = pts[idx[i1]];
        const dx = X(q) - X(p), dy = Y(q) - Y(p), len = Math.hypot(dx, dy);
        let bi = -1, bd = tol;
        for (let i = i0 + 1; i < i1; i++) {
          const r = pts[idx[i]], d = len ? Math.abs(dx * (Y(r) - Y(p)) - dy * (X(r) - X(p))) / len : Math.hypot(X(r) - X(p), Y(r) - Y(p));
          if (d > bd) { bd = d; bi = i; }
        }
        if (bi >= 0) { keep[bi] = 1; st.push([i0, bi], [bi, i1]); }
      }
      return idx.filter((_, i) => keep[i]);
    };
    const a = chain(0, far), b = chain(far, 0);
    return a.concat(b.slice(1, -1)).map(i => pts[i]);
  }

  /**
   * Контур в координатах вырезки w×h: точки по матрице m (cropMatrix), упрощение с tol 1.5 (больше 400 точек — tol растёт),
   * только внутри вырезки +20 px; целые, плоский массив [x0, y0, x1, y1, …]; выход за вырезку — разрыв «-1, -1» после участка.
   */
  function contourInCrop(pts, m, w, h) {
    const M = 20, MAX = 400, X = p => p.x !== undefined ? p.x : p[0], Y = p => p.y !== undefined ? p.y : p[1];
    const q = pts.map(p => [m[0] * X(p) + m[2] * Y(p) + m[4], m[1] * X(p) + m[3] * Y(p) + m[5]]);
    const ins = p => p[0] >= -M && p[1] >= -M && p[0] <= w + M && p[1] <= h + M;
    for (let tol = 1.5; ; tol *= 1.5) {
      const s = simplify(q, tol), out = [], k = s.findIndex(p => !ins(p));
      const put = p => { const x = Math.round(p[0]), y = Math.round(p[1]); out.push(x, x === -1 && y === -1 ? 0 : y); };   // (−1, −1) занято под разрыв
      if (k < 0) s.forEach(put);
      else {
        let run = false;
        for (let j = 1; j <= s.length; j++) {
          const p = s[(k + j) % s.length];
          if (ins(p)) { put(p); run = true; }
          else if (run) { out.push(-1, -1); run = false; }
        }
      }
      if (out.length <= 2 * MAX || s.length <= 3) return out;
    }
  }

  // ---- ряды замеров, шум, перевод в мм, график ----
  // нижняя граница шума, px шаблона: не меньше p90 повторяемости по проверочному набору (scripts/photos_bench.js eval; на 28.11.2026
  // p90 ниже этих границ — границы прежние)
  const NOISE_FLOOR = {shoulders: 7, arm: 5, belly: 7};
  const LINES = [
    {id: "shoulders_front", zone: "shoulders", poses: ["front"], name: "Ширина по дельтам, спереди"},
    {id: "shoulders_back", zone: "shoulders", poses: ["back"], name: "Ширина по дельтам, сзади"},
    {id: "arm_front", zone: "arm", poses: ["front_flex"], name: "Ширина руки, бицепс спереди"},
    {id: "arm_back", zone: "arm", poses: ["back_flex"], name: "Ширина руки, бицепс сзади"},
    {id: "belly", zone: "belly", poses: ["side", "side_left"], name: "Толщина живота сбоку"}];

  /**
   * Ряд линии замеров по индексу фото: [{date, v}] по возрастанию даты, v — px шаблона (замер × sfit, нет sfit — × s).
   * Рука — только даты, где замерены обе: v — среднее arm_r и arm_l, плюс {r, l} для подсказки (среднее двух против одной руки —
   * это разница рук, а не рост). Снимки без зон, с устаревшей версией зон
   * или без замера пропускаются; у даты берётся первая поза линии с замером (живот: side, иначе side_left).
   */
  function series(index, lineId) {
    const line = LINES.find(l => l.id === lineId), out = [];
    if (!line) return out;
    const byDate = {};
    for (const p of Object.values((index && index.photos) || {})) if (p && line.poses.includes(p.pose)) (byDate[p.date] = byDate[p.date] || {})[p.pose] = p;
    for (const date of Object.keys(byDate).sort()) {
      for (const pose of line.poses) {
        const p = byDate[date][pose], z = p && p.zones;
        if (!z || z.v !== ZONES_VERSION) continue;
        const k = p.sfit != null ? p.sfit : p.s, val = id => z[id] && z[id].meas && Number.isFinite(z[id].meas.v) ? z[id].meas.v * k : null;
        if (!(k > 0)) continue;
        if (line.zone === "arm") {
          const r = val("arm_r"), l = val("arm_l");
          if (r == null || l == null) continue;
          out.push({date, v: (r + l) / 2, r, l});
        } else {
          const v = val(line.zone);
          if (v == null) continue;
          out.push({date, v});
        }
        break;
      }
    }
    return out;
  }

  const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

  /**
   * Шум ряда: тренд — скользящая медиана окна 3 (по краям окно 2); sigma = max(1.4826 · медиана |v − тренд|, floor);
   * меньше 5 значений — оценка грубая (rough), sigma = floor.
   */
  function noise(values, floor) {
    const n = values.length;
    const trend = values.map((_, i) => median(values.slice(Math.max(0, i - 1), Math.min(n, i + 2))));
    const rough = n < 5;
    return {trend, sigma: rough ? floor : Math.max(1.4826 * median(values.map((v, i) => Math.abs(v - trend[i]))), floor), rough};
  }

  /** Рост из поля ввода: «175», «175,5» → см; вне 100–250 или не число → ошибка. */
  function parseHeight(v) {
    const t = String(v == null ? "" : v).trim().replace(",", "."), x = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
    if (!(x >= 100 && x <= 250)) throw new Error("Рост: число от 100 до 250 см");
    return x;
  }

  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const num = (x, d) => x.toFixed(d).replace(".", ",");
  const signed = (x, d) => { const t = Math.abs(x).toFixed(d); return (Number(t) === 0 ? "" : x < 0 ? "−" : "+") + t.replace(".", ","); };

  /**
   * Подпись изменения A → B (a, b, sigma — px шаблона): с ростом — «47,1 → 47,6 см (+5 мм) · шум ±6 мм» (шум — ±2σ, как полоса на графике), без — «+1,1 % к A · шум ±1,2 %».
   * within — |b − a| < 2·sigma (тогда в текст добавляется «в пределах погрешности»); нет a или b → «нет замера»
   * (без роста и a ≤ 0 — тоже: проценты к нулю не считаются).
   */
  function fmtChange(a, b, sigma, heightCm) {
    if (a == null || b == null || (!(heightCm > 0) && !(a > 0))) return {text: "нет замера", within: null};
    const within = Math.abs(b - a) < 2 * sigma, tail = within ? " · в пределах погрешности" : "";
    if (heightCm > 0) {
      const mm = x => x * heightCm * 10 / FRAME_HS;
      return {text: `${num(mm(a) / 10, 1)} → ${num(mm(b) / 10, 1)} см (${signed(mm(b) - mm(a), 0)} мм) · шум ±${num(mm(2 * sigma), 0)} мм${tail}`, within};
    }
    return {text: `${signed((b - a) / a * 100, 1)} % к A · шум ±${num(2 * sigma / a * 100, 1)} %${tail}`, within};
  }

  /**
   * SVG-график ряда: точки (цвет серии 1), линия тренда, полоса ±2σ вокруг тренда, отметки A и B (даты в пределах ряда; цвета серий 1 и 2),
   * подпись «оценка грубая». opts: {sigma, trend, rough, a, b, width, height, fmt (v → подпись оси), dateFmt (дата → подпись; экранируется)}.
   * Только числа и даты.
   * Точки с неверной датой или нечисловым v пропускаются (вместе со своим значением тренда).
   */
  function chartSvg(points, opts) {
    const o = opts || {}, W = o.width || 360, H = o.height || 160, fmt = o.fmt || (v => String(Math.round(v))), df = o.dateFmt || (d => d);
    const t = d => DAY.test(String(d)) ? Date.parse(d + "T00:00:00Z") : NaN, tr0 = o.trend || [];
    const keep = (points || []).map((p, i) => i).filter(i => points[i] && Number.isFinite(t(points[i].date)) && Number.isFinite(points[i].v));
    points = keep.map(i => points[i]);
    const L = 46, R = 10, T = 10, B = 22, sg = Number.isFinite(o.sigma) ? o.sigma : 0, tr1 = keep.map(i => tr0[i]);
    const tr = tr0.length && tr1.every(Number.isFinite) ? tr1 : [];   // тренд с дырами — без тренда и полосы
    const ts = points.map(p => t(p.date));
    const lo0 = Math.min(...ts), span = Math.max(...ts) - lo0;
    const ys = points.map(p => p.v).concat(tr.flatMap(v => [v - 2 * sg, v + 2 * sg]).filter(Number.isFinite));
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (!ys.length || !Number.isFinite(y0)) { y0 = 0; y1 = 1; }
    const pad = (y1 - y0) * 0.1 || 1; y0 -= pad; y1 += pad;
    const X = d => L + (span > 0 ? (t(d) - lo0) / span : 0.5) * (W - L - R), Y = v => T + (y1 - v) / (y1 - y0) * (H - T - B);
    const f = x => (Math.round(x * 10) / 10).toString();
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">`;
    for (const v of [y0 + pad, (y0 + y1) / 2, y1 - pad])
      s += `<line x1="${L}" x2="${W - R}" y1="${f(Y(v))}" y2="${f(Y(v))}" stroke="var(--grid, #ddd)" stroke-width="1"/><text x="${L - 4}" y="${f(Y(v) + 3)}" text-anchor="end" font-size="10" fill="var(--muted, #888)">${fmt(v)}</text>`;
    if (tr.length === points.length && points.length > 1 && sg > 0) {
      const up = points.map((p, i) => `${f(X(p.date))},${f(Y(tr[i] + 2 * sg))}`), dn = points.map((p, i) => `${f(X(p.date))},${f(Y(tr[i] - 2 * sg))}`).reverse();
      s += `<polygon points="${up.concat(dn).join(" ")}" fill="var(--series-1)" fill-opacity="0.15" stroke="none"/>`;
    }
    if (tr.length === points.length && points.length > 1)
      s += `<polyline points="${points.map((p, i) => `${f(X(p.date))},${f(Y(tr[i]))}`).join(" ")}" fill="none" stroke="var(--series-1)" stroke-width="1.5"/>`;
    for (const [d, c] of [[o.a, "var(--series-1)"], [o.b, "var(--series-2)"]])
      if (d && t(d) >= lo0 && t(d) <= lo0 + span) s += `<line x1="${f(X(d))}" x2="${f(X(d))}" y1="${T}" y2="${H - B}" stroke="${c}" stroke-width="1" stroke-dasharray="3 3"/>`;
    for (const p of points) {
      const c = p.date === o.b ? "var(--series-2)" : "var(--series-1)", big = p.date === o.a || p.date === o.b;
      s += `<circle cx="${f(X(p.date))}" cy="${f(Y(p.v))}" r="${big ? 4.5 : 3}" fill="${c}"/>`;
    }
    if (points.length) s += `<text x="${L}" y="${H - 6}" font-size="10" fill="var(--muted, #888)">${esc(df(points[0].date))}</text><text x="${W - R}" y="${H - 6}" text-anchor="end" font-size="10" fill="var(--muted, #888)">${esc(df(points[points.length - 1].date))}</text>`;
    if (o.rough) s += `<text x="${W - R}" y="${T + 8}" text-anchor="end" font-size="10" fill="var(--muted, #888)">оценка грубая</text>`;
    return s + "</svg>";
  }

  root.PhotosZones = {ZONES_VERSION, ZONES, CONTRAST_MIN, SEARCH, STEP, zonesFor, kind, frame, roi, stepOf, maskContour, refineContour, refinePoint, pointBox, measure, cropMatrix, simplify, contourInCrop,
    NOISE_FLOOR, LINES, series, noise, parseHeight, fmtChange, chartSvg};
})(globalThis);
