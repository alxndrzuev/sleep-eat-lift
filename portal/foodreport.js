// «Питание» → окно «Подробно» → «Поделиться»: неделя питания как отдельный HTML-документ для PDF (А4, светлый, без
// скриптов). Без DOM и без common.js — проверяется в Node (desktop/test/portal_foodreport.test.js); печатает его main
// (desktop/share.js). Текст из CSV и имя профиля — только через esc.
const FoodReport = (() => {
  const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  // цвета светлой темы (portal/common.css) — отчёт всегда светлый
  const ST = {hit: ['#0ca30c', 'выполнил'], near: ['#fab219', 'рядом с целью'], miss: ['#d03b3b', 'мимо цели'],
              full: ['#2a78d6', 'записан, без сравнения с целью'], partial: ['#d9d7d0', 'неполный день (до 1200 ккал)']};

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  const D = s => new Date(s + 'T00:00:00Z');
  const add = (s, n) => new Date(D(s).getTime() + n * 864e5).toISOString().slice(0, 10);
  const n = v => v == null ? '—' : String(Math.round(v));
  const short = s => `${D(s).getUTCDate()} ${MS[D(s).getUTCMonth()]}`;
  const dm = s => `${String(D(s).getUTCDate()).padStart(2, '0')}.${String(D(s).getUTCMonth() + 1).padStart(2, '0')}`;

  /** «1–7 декабря 2026» · «30 ноября – 6 декабря 2026» · «28 декабря 2026 – 3 января 2027». */
  function range(a, b) {
    const x = D(a), y = D(b), dx = x.getUTCDate(), dy = y.getUTCDate(), mx = MON[x.getUTCMonth()], my = MON[y.getUTCMonth()];
    if (x.getUTCFullYear() !== y.getUTCFullYear()) return `${dx} ${mx} ${x.getUTCFullYear()} – ${dy} ${my} ${y.getUTCFullYear()}`;
    if (mx !== my) return `${dx} ${mx} – ${dy} ${my} ${y.getUTCFullYear()}`;
    return `${dx}–${dy} ${my} ${y.getUTCFullYear()}`;
  }

  /** Цели, действовавшие в неделю [a, b]: та, что была на её начало, и все, что начались внутри. */
  function weekTargets(targets, a, b) {
    const list = (targets || []).filter(t => t.start <= b).sort((p, q) => p.start < q.start ? -1 : 1);
    const before = list.filter(t => t.start <= a).pop();
    return (before ? [before] : []).concat(list.filter(t => t.start > a));
  }
  const tline = t => `${n(t.kcal)} ккал · Б ${n(t.protein)} · Ж ${n(t.fat)} · У ${n(t.carbs)}`;

  function day(d, today) {
    const head = `${WD[D(d.date).getUTCDay()]} ${short(d.date)}`;
    const has = d.meals && d.meals.length;   // продукты без итога (итог дня не пришёл) — день всё равно записан
    if (!d.k && !has) return `<section class="day empty"><h3><span class="dt">${head}</span> <span class="note">— ${d.date === today ? 'сегодня — пока пусто' : 'не записывал'}</span></h3></section>`;
    const dot = d.k ? `<i style="background:${(ST[d.status] || ST.partial)[0]}"></i>` : '';
    const body = has
      ? d.meals.map(([, label, items]) => `<div class="meal"><div class="ml">${esc(label)}</div><div class="it">` +
          items.map(x => `${esc(x.name)}${x.amount ? ` <span>${esc(x.amount)}</span>` : ''}`).join(' · ') + '</div></div>').join('')
      : '<div class="note">продукты не загружены</div>';
    return `<section class="day"><h3>${dot}<span class="dt">${head}</span> ` +
      `<span class="tot">${n(d.k)} ккал · Б ${n(d.p)} Ж ${n(d.f)} У ${n(d.c)}</span></h3>${body}</section>`;
  }

  /** Документ отчёта: {profile, start, today, created, days: [{date, status, k, p, f, c, meals}], targets}. */
  function html({profile, start, today, created, days, targets}) {
    const end = add(start, 6), shown = (days || []).filter(d => d.date <= today);
    const tg = weekTargets(targets, start, end);
    const goal = !tg.length ? '<div class="goal">Цель не задана</div>'
      : tg.length === 1 && tg[0].start <= start ? `<div class="goal">Цель: ${tline(tg[0])}</div>`
      : tg.map(t => `<div class="goal">с ${short(t.start < start ? start : t.start)}: ${tline(t)}</div>`).join('');
    const used = Object.keys(ST).filter(k => shown.some(d => d.k && d.status === k));
    const legend = used.length ? `<div class="legend">${used.map(k => `<span><i style="background:${ST[k][0]}"></i>${ST[k][1]}</span>`).join('')}</div>` : '';
    return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Питание · ${esc(profile)} · ${range(start, end)}</title>
<style>
@page{size:A4 portrait;margin:14mm 14mm 16mm}
body{font:10.5pt/1.4 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#0b0b0b;background:#fff;margin:0}
h1{font-size:16pt;margin:0 0 4px}
.goal{color:#52514e}
.legend{display:flex;gap:14px;flex-wrap:wrap;color:#52514e;font-size:9pt;margin:6px 0 10px}
.legend i,.day h3 i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:0}
.day{border-top:1px solid #e4e2dc;padding:7px 0 6px;break-inside:avoid}
.day h3{font-size:11pt;margin:0 0 3px;font-weight:600}
.day .tot{font-weight:500;font-variant-numeric:tabular-nums}
.day.empty h3{color:#7c7b76;font-weight:500}
.meal{display:flex;gap:10px;margin:2px 0 0 14px}
.ml{flex:none;width:68px;color:#7c7b76;font-size:8pt;text-transform:uppercase;letter-spacing:.04em;padding-top:2px}
.it span,.note{color:#7c7b76}
.note{margin-left:14px}
.day.empty .note{margin-left:0}
footer{margin-top:12px;color:#7c7b76;font-size:8.5pt;text-align:right}
</style></head><body>
<h1>Питание · ${esc(profile)} · ${range(start, end)}</h1>
${goal}
${legend}
${shown.map(d => day(d, today)).join('\n')}
<footer>SEL · сформировано ${short(created)} ${D(created).getUTCFullYear()}</footer>
</body></html>`;
  }

  /** «Питание Александр 01.12–07.12.pdf»; символы, недопустимые в именах файлов, убраны. */
  function fileName(profile, start) {
    const who = String(profile ?? '').replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
    return `Питание ${who ? who + ' ' : ''}${dm(start)}–${dm(add(start, 6))}.pdf`;
  }

  return {html, fileName};
})();
