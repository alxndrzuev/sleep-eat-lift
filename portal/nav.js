/* Меню портала — общее для всех страниц: пункты по данным (Питание — есть питание или вес; Тренировки и Восстановление —
   есть Whoop); «Настройки» — только в приложении (desktop/, там есть window.health). Подключается после dataset.js. */
var Nav = (function () {
  const has = (d, k) => ((d && d[k]) || []).length > 0;
  const ALL = [
    ["dashboard.html", "Сводка", () => true],
    ["nutrition.html", "Питание", d => has(d, "nutrition") || has(d, "kcal") || has(d, "food_targets")],   // как data-needs страницы: один вес (весы) — не дневник
    ["training.html", "Тренировки", d => has(d, "whoop_daily")],
    ["recovery.html", "Восстановление", d => has(d, "whoop_daily")],
    ["photos.html", "Фото", () => true],
    ["settings.html", "Настройки", (d, inApp) => inApp],
  ];

  // Логотип SEL (sleep · eat · lift). Основной — три плитки (сон, еда, железо) и SEL по центру над «sleep · eat · lift»:
  // меню, «О приложении», пустая страница, README (docs/logo/sel-logo-*.svg собираются из logoSvg — тест). Круг из трёх
  // дуг (как на значке приложения, docs/logo/sel-icon.svg) — только где нужен квадрат: знак перед заголовком «Что нового».
  const TAG = "SEL — sleep · eat · lift";
  const TILES = [
    ["#7F77DD", "#EEEDFE", '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>'],
    ["#1D9E75", "#E1F5EE", '<path d="M6 3v5a2.5 2.5 0 0 0 5 0V3"/><path d="M8.5 3v18"/><path d="M18 21V3c-2.4 1.2-3.5 4-3.5 8.5h3.5"/>'],
    ["#D85A30", "#FAECE7", '<path d="M7 12h10"/><rect x="4" y="7" width="3" height="10" rx="1"/><rect x="17" y="7" width="3" height="10" rx="1"/><path d="M2 10v4"/><path d="M22 10v4"/>'],
  ];
  const r2 = v => +v.toFixed(2);
  /** Три плитки в ряд: левый верх (x, y), сторона size, зазор gap; sw — толщина линий значка (в его 24-единицах). */
  const tiles = (x, y, size, gap, sw = 2) => TILES.map(([bg, fg, icon], i) => {
    const tx = x + i * (size + gap);
    return `<rect x="${r2(tx)}" y="${r2(y)}" width="${r2(size)}" height="${r2(size)}" rx="${r2(size * 0.26)}" fill="${bg}"/>` +
      `<g transform="translate(${r2(tx + size * 0.225)} ${r2(y + size * 0.225)}) scale(${r2(size * 0.55 / 24)})" fill="none" stroke="${fg}" ` +
      `stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${icon}</g>`;
  }).join("");
  const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
  const TEXT_W = 206;   // ширина «sleep · eat · lift»; SEL растянут на ту же ширину и стоит по центру над ней
  /** Логотип целиком (svg 588×140): плитки, SEL, «sleep · eat · lift»; sel, tag — цвета надписей (#… или var(--…)). */
  function logoSvg(sel, tag, attrs = 'width="588" height="140"') {
    const cx = 372 + TEXT_W / 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 588 140" ${attrs} role="img"><title>${TAG}</title>` + tiles(10, 22, 96, 16) +
      `<text x="${cx}" y="85" text-anchor="middle" textLength="${TEXT_W}" lengthAdjust="spacing" style="fill:${sel};font:600 80px ${FONT}">SEL</text>` +
      `<text x="${cx}" y="117" text-anchor="middle" textLength="${TEXT_W}" lengthAdjust="spacing" style="fill:${tag};font:400 22px ${FONT}">sleep · eat · lift</text></svg>`;
  }
  /** Знак-круг из трёх дуг размером px — для квадратного места. */
  const ARCS = [["#7F77DD", -80], ["#1D9E75", 40], ["#D85A30", 160]];
  const mark = px => `<svg class="selmark" viewBox="0 0 24 24" width="${px}" height="${px}" aria-hidden="true"><g fill="none" stroke-width="3.2" stroke-linecap="round">` +
    ARCS.map(([c, a]) => `<circle cx="12" cy="12" r="8.5" stroke="${c}" stroke-dasharray="13.9 39.5" transform="rotate(${a} 12 12)"/>`).join("") +
    "</g></svg>";
  /** Слева в меню: три маленькие плитки и слово SEL. */
  const MARK = `<span class="brand" title="${TAG}" aria-label="${TAG}" role="img">` +
    `<svg viewBox="0 0 64 20" width="64" height="20" aria-hidden="true">${tiles(0, 0, 20, 2, 2.4)}</svg><b class="wm">SEL</b></span>`;
  /** Крупный логотип в странице: высота px, цвета темы. */
  const logo = px => `<div class="sellogo">${logoSvg("var(--text-primary)", "var(--text-secondary)", `height="${px}" width="${r2(px * 588 / 140)}"`)}</div>`;

  /** Пункты меню: [href, название][]. */
  function items(data, inApp) {
    return ALL.filter(([, , show]) => show(data, inApp)).map(([href, title]) => [href, title]);
  }

  /** Название страницы меню по имени файла («settings.html» → «Настройки»); не из меню — null. */
  function title(page) {
    const it = ALL.find(([h]) => h === page);
    return it ? it[1] : null;
  }

  function inApp() { return typeof window !== "undefined" && !!window.health; }

  function render() {
    const el = document.getElementById("nav");
    if (!el) return;
    const cur = location.pathname.split("/").pop() || "dashboard.html";
    const data = typeof DATA !== "undefined" ? DATA : {};
    try { if (title(cur)) sessionStorage.setItem("navLast", cur); } catch (e) {}   // для «← …» на странице «Что нового»
    el.innerHTML = MARK + items(data, inApp()).map(([h, t]) => `<a href="${h}"${h === cur ? ' class="on"' : ""}>${t}</a>`).join("");
    const bad = dataErrors(data.errors);
    if (bad && !document.getElementById("dataerr")) {          // испорченный CSV: страница открылась, но эти данные пустые
      const div = document.createElement("div");
      div.id = "dataerr"; div.className = "err"; div.style.cssText = "margin:8px 0;font-size:13px;color:var(--critical)";
      div.textContent = bad;                                    // текст из файла — только как текст
      el.insertAdjacentElement("afterend", div);
    }
  }

  /** Строка про файлы данных, которые не читаются (DATA.errors), или "". */
  function dataErrors(errors) {
    return errors && errors.length ? "Не читается файл в папке данных — эти данные не показаны, пока его не поправить: " + errors.join(" · ") : "";
  }

  // ---------- только в приложении: «Обновить», статус, подвалы с указанием источника ----------
  const NAMES = {fatsecret: "FatSecret", whoop: "Whoop"};
  const FS_PAGES = ["dashboard.html", "nutrition.html", "photos.html"], WH_PAGES = ["dashboard.html", "training.html", "recovery.html"];

  function when(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("ru-RU", {day: "numeric", month: "short"}).replace(".", "") + ", " +
           d.toLocaleTimeString("ru-RU", {hour: "2-digit", minute: "2-digit"});
  }

  /** Строка статуса: «обновляю…» / ошибки подключённых сервисов / «обновлено …». */
  function statusText(s) {
    if (s.updating) return {text: "обновляю…", err: false};
    const on = Object.entries(s.services || {}).filter(([, v]) => v.connected);
    const errs = on.filter(([, v]) => v.lastError).map(([, v]) => v.lastError);
    if (errs.length) return {text: errs.join(" · "), err: true};
    const last = on.map(([, v]) => v.lastUpdate).filter(Boolean).sort().pop();
    return {text: last ? "обновлено " + when(last) : "", err: false};
  }

  const UPDATE_PAGES = ["nutrition.html", "training.html", "recovery.html"];   // «Обновить» — на профильных страницах сервисов; ещё — в «Настройках» у FatSecret и Whoop

  /** Время обновления и «Обновить» — в конце строки под заголовком (#sub), не в верхнем меню. */
  function updateLine() {
    const sub = document.getElementById("sub");
    const cur = location.pathname.split("/").pop() || "dashboard.html";
    if (!sub || !inApp() || !UPDATE_PAGES.includes(cur)) return;
    profStyle();
    sub.style.display = "inline";                       // текст периода страница пишет в #sub; строка обновления — сразу за ним
    const line = document.createElement("span");
    line.className = "sub updl";
    line.innerHTML = '<span class="sep"> · </span><span id="upd"></span> · <button class="lnk" id="updbtn" title="Загрузить свежие данные из FatSecret и Whoop">Обновить</button>';
    sub.insertAdjacentElement("afterend", line);
    const show = s => {
      const t = statusText(s), u = document.getElementById("upd"), b = document.getElementById("updbtn");
      u.textContent = t.text || "ещё не обновлялось"; u.style.color = t.err ? "var(--critical)" : "";
      const any = Object.values(s.services || {}).some(v => v.connected);
      line.hidden = !any; b.disabled = s.updating;
    };
    window.health.status().then(show);
    window.health.onStatus(show);
    document.getElementById("updbtn").onclick = () => { window.selEditing = false; window.health.update(); };   // сами попросили — перезагрузить
  }

  // ---------- профили (только в приложении): имя текущего ▾ справа в меню ----------
  const escH = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  const PROF_CSS = ".prof{position:relative;font-size:13px}.prof summary{list-style:none;cursor:pointer;padding:3px 10px;border-radius:6px;" +
    "border:1px solid var(--border);color:var(--text-primary);background:var(--surface-1);white-space:nowrap}.prof summary::-webkit-details-marker{display:none}" +
    ".prof-list{position:absolute;right:0;top:calc(100% + 4px);z-index:40;min-width:220px;background:var(--surface-1);border:1px solid var(--border);" +
    "border-radius:10px;padding:6px;box-shadow:0 6px 24px rgba(0,0,0,.15);display:flex;flex-direction:column}" +
    ".prof-list button,.prof-list a{all:unset;cursor:pointer;padding:6px 10px;border-radius:6px;color:var(--text-primary)}" +
    ".prof-list button:hover:not(:disabled),.prof-list a:hover{background:var(--page)}.prof-list button:disabled{opacity:.45;cursor:default}" +
    ".prof-list [aria-current]{font-weight:600}.prof-list hr{border:0;border-top:1px solid var(--border);margin:4px 0}" +
    ".prof-lock{padding:4px 10px 6px;color:var(--text-secondary);font-size:12px;max-width:240px}" +
    "dialog.ask{border:1px solid var(--border);border-radius:12px;background:var(--surface-1);color:var(--text-primary);padding:18px;min-width:320px}" +
    "dialog.ask::backdrop{background:rgba(0,0,0,.4)}dialog.ask label{display:flex;flex-direction:column;gap:8px;font:inherit}" +
    "dialog.ask input{font:inherit;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--page);color:var(--text-primary)}" +
    ".ask-b{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}.ask-b button{font:inherit;padding:5px 14px;border-radius:8px;" +
    "border:1px solid var(--border);background:var(--surface-1);color:var(--text-primary);cursor:pointer}" +
    ".ask-b button[value=ok]{background:var(--series-1);border-color:var(--series-1);color:#fff;font-weight:600}" +
    "dialog.profs{width:min(600px,92vw)}.profs-h{display:flex;justify-content:space-between;align-items:center;font-size:17px;margin-bottom:6px}" +
    ".profs-x{all:unset;cursor:pointer;width:28px;height:28px;text-align:center;line-height:28px;border-radius:50%;border:1px solid var(--border);color:var(--text-secondary)}" +
    ".profs-d{color:var(--text-secondary);font-size:13px;margin-bottom:10px}.profs-t{border-collapse:collapse;width:100%}" +
    ".profs-t td{padding:8px 14px 8px 0;border-bottom:1px solid var(--border)}.profs-t tr.now td:first-child{font-weight:600}" +
    ".lnk{all:unset;cursor:pointer;color:var(--text-secondary);text-decoration:underline}.lnk:disabled{opacity:.45;cursor:default}" +
    ".profs-new{display:flex;gap:8px;margin-top:14px}.profs-new input{flex:1}.profs-new button{font:inherit;padding:5px 14px;border-radius:8px;" +
    "border:1px solid var(--series-1);background:var(--series-1);color:#fff;font-weight:600;cursor:pointer}.profs-new button:disabled{opacity:.5}" +
    ".profs-err{color:var(--critical);margin-top:8px;min-height:1em;font-size:13px}" +
    "#sub:empty+.updl>.sep{display:none}";   // строка под заголовком пустая — «обновлено …» без точки впереди
  function profStyle() {
    if (document.getElementById("profstyle")) return;
    const st = document.createElement("style"); st.id = "profstyle"; st.textContent = PROF_CSS; document.head.appendChild(st);
  }

  /** Вопрос с полем ввода — вместо window.prompt (в Electron его нет). → Promise: введённая строка или null (Отмена, Esc). */
  function ask(title, value = "") {
    return new Promise(done => {
      profStyle();
      const d = document.createElement("dialog");
      d.className = "ask";
      d.innerHTML = `<form><label>${escH(title)}<input maxlength="80" autocomplete="off"></label>` +
        `<div class="ask-b"><button type="button" data-no>Отмена</button><button value="ok">OK</button></div></form>`;
      const inp = d.querySelector("input");
      inp.value = value;
      let res = null;
      d.querySelector("form").onsubmit = e => { e.preventDefault(); res = inp.value; d.close(); };
      d.querySelector("[data-no]").onclick = () => d.close();
      d.addEventListener("close", () => { d.remove(); done(res); });
      (document.querySelector(".viz-root") || document.body).appendChild(d);   // цвета темы и шрифт заданы на .viz-root
      d.showModal(); inp.select();
    });
  }

  /** Меню профилей: {list: [{id, name}], current, locked: причина или null} → HTML (имена — только через escH). */
  function profileMenu(info) {
    const list = info.list || [], cur = list.find(p => p.id === info.current), off = info.locked ? " disabled" : "";
    return `<details class="prof"><summary title="Профиль — чьи данные открыты">${escH(cur ? cur.name : "Профиль")} ▾</summary><div class="prof-list">` +
      (info.locked ? `<div class="prof-lock">${escH(info.locked)}</div>` : "") +
      list.map(p => `<button data-prof="${escH(p.id)}"${p.id === info.current ? ' aria-current="true"' : ""}${p.id === info.current ? "" : off}>` +
        `${p.id === info.current ? "✓ " : ""}${escH(p.name)}</button>`).join("") +
      `<hr><button data-prof-new${off}>Новый профиль…</button><button data-prof-manage>Профили…</button></div></details>`;
  }

  /** Строки таблицы окна «Профили»: имя, открыт/открыть, переименовать, удалить (если профилей больше одного). */
  function profilesTable(info) {
    const list = info.list || [], off = info.locked ? " disabled" : "";
    return list.map(p => { const id = escH(p.id), cur = p.id === info.current;
      return `<tr${cur ? ' class="now"' : ""}><td>${escH(p.name)}</td>` +
        `<td>${cur ? "открыт" : `<button class="lnk" data-open="${id}"${off}>открыть</button>`}</td>` +
        `<td><button class="lnk" data-ren="${id}">переименовать</button></td>` +
        `<td>${list.length > 1 ? `<button class="lnk" data-del="${id}"${off}>удалить</button>` : ""}</td></tr>`; }).join("");
  }

  /** Окно «Профили» (из меню справа сверху): список, открыть, переименовать, удалить, создать. changed() — обновить меню. */
  function profilesWindow(changed) {
    profStyle();
    const H = window.health, d = document.createElement("dialog");
    d.className = "ask profs";
    d.innerHTML = `<div class="profs-h"><b>Профили</b><button type="button" class="profs-x" data-close aria-label="Закрыть" title="Закрыть (Esc)">✕</button></div>
      <div class="profs-d">Один профиль — один человек: у каждого свои питание, сон, тренировки, фото и подключения FatSecret и Whoop.</div>
      <table class="profs-t"></table>
      <form class="profs-new"><input maxlength="40" placeholder="Имя нового профиля" autocomplete="off"><button>Создать профиль</button></form>
      <div class="profs-err"></div>`;
    const $ = q => d.querySelector(q), err = t => { $(".profs-err").textContent = t || ""; };
    const draw = () => H.profiles().then(info => { $(".profs-t").innerHTML = profilesTable(info); if (info.locked) err(info.locked); });
    d.addEventListener("click", async e => {
      // ✕ или клик по затемнению — за границами окна (клик по полям окна тоже приходит на сам <dialog>: его не закрываем)
      const rc = d.getBoundingClientRect(), outside = e.clientX < rc.left || e.clientX > rc.right || e.clientY < rc.top || e.clientY > rc.bottom;
      if ((e.target === d && outside) || e.target.closest("[data-close]")) { d.close(); return; }
      const b = e.target.closest("button.lnk");
      if (!b || b.disabled) return;
      err("");
      let r;
      if (b.dataset.open) {
        const busy = pageBusy();
        if (busy) { err("Сейчас нельзя сменить профиль: " + busy); return; }
        r = await H.switchProfile(b.dataset.open);                       // получилось — приложение перезагрузит страницу
      } else if (b.dataset.ren) {
        const cur = b.closest("tr").cells[0].textContent, name = await ask("Новое имя профиля", cur);
        if (name === null || name === cur) return;
        r = await H.renameProfile(b.dataset.ren, name);
      } else if (b.dataset.del) {
        const busy = pageBusy();
        if (busy) { err("Сейчас нельзя удалить профиль: " + busy); return; }
        let p;
        try { p = await H.profileInfo(b.dataset.del); } catch (x) { err("Профиль не найден — возможно, его папку убрали вне SEL"); draw(); return; }
        if (!confirm(`Удалить профиль «${p.name}»?\n\nПапка с его данными и фото (снимков: ${p.photos}) уйдёт в Корзину — оттуда её ещё можно вернуть.`)) return;
        r = await H.removeProfile(b.dataset.del);
      }
      if (r && !r.ok) err(r.error); else { draw(); changed(); }
    });
    $(".profs-new").onsubmit = async e => {
      e.preventDefault();
      const busy = pageBusy();
      if (busy) { err("Сейчас нельзя сменить профиль: " + busy); return; }
      const btn = $(".profs-new button");
      btn.disabled = true; err("");                                      // двойной клик не создаёт два профиля
      const r = await H.createProfile($(".profs-new input").value);    // получилось — приложение откроет новый профиль
      btn.disabled = false;
      if (!r.ok) err(r.error);
    };
    d.addEventListener("close", () => d.remove());
    (document.querySelector(".viz-root") || document.body).appendChild(d);   // цвета темы и шрифт заданы на .viz-root
    draw();
    d.showModal();
  }

  /** Страница сейчас что-то пишет (например, «Фото» — снимки) → причина, иначе "": тогда профиль не переключаем. */
  const pageBusy = () => (typeof window.pageBusy === "function" && window.pageBusy()) || "";

  function profileBar() {
    const nav = document.getElementById("nav");
    if (!nav || !inApp() || !window.health.profiles) return;
    profStyle();
    nav.style.alignItems = "center";
    const box = document.createElement("span");
    box.style.marginLeft = "auto";
    nav.appendChild(box);
    // обновить список, не трогая сам <details>: заменить его или поставить open заново — это снова «toggle» → refresh →
    // бесконечная перерисовка, кнопки всё время новые, и клик по ним не срабатывает
    const draw = info => {
      const t = document.createElement("span"), old = box.querySelector("details");
      t.innerHTML = profileMenu(info);
      if (old) old.replaceChildren(...t.firstChild.childNodes); else box.appendChild(t.firstChild);
    };
    const refresh = () => window.health.profiles().then(draw);
    refresh();
    box.addEventListener("toggle", e => { if (e.target.open) refresh(); }, true);
    // закрыть меню: клик в любом месте страницы вне меню или Esc (повторный клик по имени — тоже, это details)
    const close = () => { const d = box.querySelector("details[open]"); if (d) d.open = false; return d; };
    document.addEventListener("click", e => { if (!box.contains(e.target)) close(); });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) { const d = close(); if (d) d.querySelector("summary").focus(); }
    });
    box.addEventListener("click", async e => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      if (b.hasAttribute("data-prof-manage")) { box.querySelector("details").open = false; profilesWindow(refresh); return; }
      const busy = pageBusy();
      if (busy) { alert("Сейчас нельзя сменить профиль: " + busy); return; }
      let r;
      if (b.hasAttribute("data-prof-new")) {
        box.querySelector("details").open = false;
        const name = await ask("Имя нового профиля");
        if (name === null) return;
        r = await window.health.createProfile(name);
      } else if (b.getAttribute("aria-current")) { box.querySelector("details").open = false; return; }
      else r = await window.health.switchProfile(b.dataset.prof);
      if (r && !r.ok) { alert(r.error); refresh(); }
    });
  }

  function footer() {
    if (!inApp() || typeof DATA === "undefined") return;
    const cur = location.pathname.split("/").pop() || "dashboard.html", m = DATA.modules || [];
    const parts = [];
    if (m.includes("fatsecret") && FS_PAGES.includes(cur))
      parts.push('<a href="https://www.fatsecret.com" data-ext>Powered by fatsecret</a>',
                 '<a href="https://platform.fatsecret.com/terms" data-ext>Условия fatsecret Platform API</a> — пользуясь приложением, вы принимаете условия fatsecret Platform API');
    if (m.includes("whoop") && WH_PAGES.includes(cur)) parts.push("Данные Whoop");
    parts.push("Не медицинская консультация");
    document.querySelectorAll("footer:not(.foot)").forEach(x => x.hidden = true);   // старые подвалы страниц (вне приложения)
    const f = document.createElement("footer");
    f.className = "foot";
    f.innerHTML = parts.map(p => `<span>${p}</span>`).join("");
    (document.querySelector(".wrap") || document.body).appendChild(f);
    f.querySelectorAll("a[data-ext]").forEach(a => a.onclick = e => { e.preventDefault(); window.health.openExternal(a.href); });
  }

  // ---------- тема: светлая / тёмная / авто (как в системе) — одна на всё приложение, выбирается в «Настройках» ----------
  /** Режим → значение data-theme у <html>: light / dark; авто и всё прочее — null (атрибута нет, решает система). */
  const themeAttr = m => (m === "light" || m === "dark" ? m : null);
  function theme() { try { return themeAttr(localStorage.getItem("theme")) || "auto"; } catch (e) { return "auto"; } }
  function applyTheme(m = theme()) {
    const a = themeAttr(m), r = document.documentElement;
    if (a) r.dataset.theme = a; else delete r.dataset.theme;
  }
  /** Выбрать тему (из «Настроек»): запомнить и применить. Графики других страниц возьмут её при открытии. */
  function setTheme(m) {
    try { if (themeAttr(m)) localStorage.setItem("theme", m); else localStorage.removeItem("theme"); } catch (e) {}
    applyTheme(m);
  }

  if (typeof document !== "undefined") {
    // человек что-то набрал в поле (план, заметка, цель) — SEL после фонового обновления не перезагружает страницу
    // (main.js смотрит window.selEditing), иначе набранное пропало бы; после сохранения страница перезагружается сама
    document.addEventListener("input", e => {
      const t = e.target;
      if (e.isTrusted && t && t.matches && t.matches("textarea, input:not([type=file]):not([type=checkbox]):not([type=radio])")) window.selEditing = true;
    }, true);
    applyTheme();
    render();
    if (inApp()) { profileBar(); updateLine(); if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", footer); else footer(); }
  }
  return {items, title, render, inApp, statusText, dataErrors, themeAttr, theme, setTheme, profileMenu, profilesTable, ask, NAMES, MARK, mark, logo, logoSvg};
})();
