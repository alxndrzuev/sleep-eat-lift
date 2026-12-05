// Весы по Bluetooth: Xiaomi Mi Body Composition Scale 2 (XMTZC05HM) открыто рассылает каждый замер (service data 0x181B,
// 13 байт) — без привязки и аккаунта Xiaomi. Слушает native/selscale (scalectl.js), здесь — разбор пакета, процент жира,
// приём замеров (из многих пакетов — один) и запись в body.csv профиля. Дизайн — docs/superpowers/specs/2026-12-05-scale-design.md
const store = require('./store');

const TYPES = {'xiaomi-mibfs2': {name: 'Xiaomi Mi Body Composition Scale 2 (XMTZC05HM)', uuid: '181B'}};
const NOTE = 'Весы';
const FAR_KG = 5;                                  // дальше от последнего веса профиля — на весы встал кто-то другой

const pad = n => String(n).padStart(2, '0');
const round = (x, k) => Math.round(x * 10 ** k) / 10 ** k;

/** Пакет 0x181B (hex) → {kg, stable, removed, impedance, clock} | null. Байт 0: бит 0 — фунты; байт 1: бит 7 — сошли,
 *  бит 6 — цзини, бит 5 — вес устоялся, бит 1 — сопротивление измерено; 2–8 — часы весов (год LE, месяц, день, ч, м, с);
 *  9–10 — сопротивление, Ом (LE); 11–12 — вес (LE): кг ×200, фунты и цзини ×100. Разметка — как в openScale (MiScale2). */
function parse(hex) {
  if (!/^[0-9a-f]{26}$/i.test(String(hex))) return null;
  const b = Buffer.from(hex, 'hex'), c0 = b[0], c1 = b[1];
  const raw = b.readUInt16LE(11), lb = !!(c0 & 1), jin = !!(c1 & 0x40);
  const kg = lb ? raw / 100 * 0.45359237 : jin ? raw / 100 * 0.5 : raw / 200;
  const imp = b.readUInt16LE(9);
  return {kg: round(kg, 2), stable: !!(c1 & 0x20), removed: !!(c1 & 0x80),
          impedance: c1 & 0x02 && imp > 0 && imp < 3000 ? imp : null,
          clock: `${b.readUInt16LE(2)}-${pad(b[4])}-${pad(b[5])}T${pad(b[6])}:${pad(b[7])}:${pad(b[8])}`};
}

/** Процент жира по сопротивлению (формула openScale MiScaleLib) → число с 1 знаком или null (нет сопротивления, роста, возраста). */
function fatPct({kg, impedance, height, age, sex}) {
  if (!impedance || !height || !age || !kg || !['m', 'f'].includes(sex)) return null;   // пол не указан — формулу не угадываем
  const female = sex === 'f';
  const lbm = (height * 9.058 / 100) * (height / 100) + kg * 0.32 + 12.226 - impedance * 0.0068 - age * 0.0542;
  const sub = female ? (age <= 49 ? 9.25 : 7.25) : 0.8;
  let coeff = 1;
  if (!female && kg < 61) coeff = 0.98;
  else if (female && kg > 60) coeff = 0.96 * (height > 160 ? 1.03 : 1);
  else if (female && kg < 50) coeff = 1.02 * (height > 160 ? 1.03 : 1);
  let fat = (1 - (lbm - sub) * coeff / kg) * 100;
  if (fat > 63) fat = 75;
  return fat > 0 ? round(fat, 1) : null;
}

/** Приём замеров одних весов. Весы шлют один замер десятки раз (пока стоите и ещё минуты после); замер готов, когда вес
 *  устоялся и сопротивление измерено (Mac мог уснуть до «сошли») или пришло «сошли» при устоявшемся весе —
 *  save({at, kg, impedance}) один раз на замер. Часы весов не настроены, но идут ровно: пока вес не устоялся,
 *  в пакете — текущее время весов, по нему узнаём сдвиг (offset, мс; onOffset — запомнить). Время замера — часы весов + сдвиг
 *  (так и после сна Mac время верное); сдвига ещё нет — время приёма. */
const CLOCK_SLACK = 24 * 3600e3;                   // замер старше суток по часам весов — часы весов сбились (замена батареек)
const SAME_MS = 10 * 60e3;                         // тот же вес и сопротивление в пределах 10 минут — тот же замер

function createReceiver({save, offset = null, onOffset = () => {}}) {
  const seen = new Set();
  let off = offset, done = null;                    // done — последний записанный замер {kg, impedance, t}
  return {
    packet(hex, at = new Date()) {
      const p = parse(hex);
      if (!p) return null;
      const t = Date.parse(p.clock + 'Z');
      if (!p.stable && !p.removed && Number.isFinite(t)) {
        const o = at.getTime() - t;
        if (off == null || Math.abs(o - off) > 60e3) onOffset(o);
        off = o;
      }
      if (!p.stable || !(p.removed || p.impedance != null)) return p;
      const key = `${p.clock}|${p.kg}`;
      if (seen.has(key)) return p;
      // время по часам весов + сдвиг; после замены батареек часы весов сбрасываются, а сдвиг ещё прежний — тогда время приёма
      let when = off != null && Number.isFinite(t) ? new Date(t + off) : at;
      if (when > at.getTime() + 60e3 || at - when > CLOCK_SLACK) when = at;
      // «сошли» после уже записанного готового замера (то же взвешивание: часы в пакете другие) — не второй замер
      if (done && done.kg === p.kg && (p.impedance == null || done.impedance === p.impedance) && Math.abs(when - done.t) < SAME_MS) {
        seen.add(key); return p;
      }
      save({at: when, kg: p.kg, impedance: p.impedance});         // упало (файл занят) — замер не помечен: повтор пакета запишет
      seen.add(key);
      done = {kg: p.kg, impedance: p.impedance, t: when.getTime()};
      return p;
    },
  };
}

const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Записать замер m в body.csv папки dir: одно значение в день — первое с весов; день с весом из FatSecret — заменить,
 *  с ручным — не трогать; дальше ±5 кг от последнего веса — чужой. person: {height, birthYear, sex} — для жира.
 *  → {written: true, date} | {written: false, why: 'day'|'manual'|'far', date}. */
function record(dir, m, person = {}) {
  const date = localDate(m.at);
  const rows = store.read(dir, 'body.csv');
  const day = rows.find(r => r.date === date);
  if (day && day.note === NOTE) return {written: false, why: 'day', date};
  // свой вес или своя заметка человека за этот день (и без веса) — не трогаем
  if (day && (day.weight_kg !== '' || day.note !== '') && day.note !== 'FatSecret') return {written: false, why: 'manual', date};
  // ориентир «не чужой ли»: вес из FatSecret за этот день, иначе последний прежний (запятая — как в store.load)
  const kgOf = r => Number(String(r.weight_kg).replace(',', '.'));
  const ref = day && day.weight_kg !== '' ? day
    : rows.filter(r => r.date < date && Number.isFinite(kgOf(r)) && r.weight_kg !== '').sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  if (ref && Math.abs(kgOf(ref) - m.kg) > FAR_KG) return {written: false, why: 'far', date};
  const age = person.birthYear ? m.at.getFullYear() - Number(person.birthYear) : null;
  const fat = fatPct({kg: m.kg, impedance: m.impedance, height: Number(person.height) || null, age, sex: person.sex});
  store.upsert(dir, 'body.csv', {[date]: {weight_kg: m.kg, note: NOTE, fat_pct: fat ?? '', impedance: m.impedance ?? ''}});
  return {written: true, date};
}

/** Чей замер: весы привязаны к устройству device (null — ещё нет) → {write, bind}: писать ли замер с устройства dev и
 *  привязать ли к нему (первый замер после включения). Весы той же модели у соседей — не пишем. */
function ownDevice(device, dev) {
  if (!device) return {write: true, bind: true};
  return {write: device === dev, bind: false};
}

module.exports = {parse, fatPct, createReceiver, record, localDate, ownDevice, TYPES, NOTE};
