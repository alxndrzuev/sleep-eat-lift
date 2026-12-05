// «Поделиться» PDF (страница «Питание» → окно «Подробно»): HTML отчёта (portal/foodreport.js) печатается в скрытом окне
// без JavaScript, без preload и без сети в PDF; на Mac — системное меню «Поделиться» с этим файлом, на Windows — «Сохранить».
// SEL сама ничего не отправляет: адресата выбирает человек. Файл для меню — во временной папке SEL-share: PDF старше
// 10 минут удаляются перед каждым новым, вся папка — при запуске и выходе SEL (сразу нельзя: Почта и AirDrop читают
// файл уже после выбора); каждый PDF ещё и по таймеру через 10 минут. Electron передаёт main.js (тест —
// test/share.test.js).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX = 2 * 1024 * 1024;   // неделя питания — десятки КБ; больше — не отчёт

/** Имя файла без символов, недопустимых в путях Mac и Windows, всегда .pdf, не длиннее 120 символов. */
function safeName(name) {
  let s = String(name ?? '').replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().replace(/\.pdf$/i, '');
  if (!s) s = 'Отчёт';
  return [...s].slice(0, 116).join('').trim() + '.pdf';
}

const dir = (tmp = os.tmpdir()) => path.join(tmp, 'SEL-share');
/** Удалить временную папку со всеми файлами (нет — не ошибка). */
function clean(tmp) { fs.rmSync(dir(tmp), {recursive: true, force: true}); }

const KEEP = 10 * 60e3;   // столько живёт PDF после «Поделиться»: Почте и AirDrop хватает; SEL в трее может не выходить днями
/** Удалить из временной папки PDF старше KEEP (перед новым). */
function prune(tmp, now = Date.now()) {
  for (const f of fs.readdirSync(dir(tmp))) {
    const p = path.join(dir(tmp), f);
    try { if (now - fs.statSync(p).mtimeMs > KEEP) fs.rmSync(p, {force: true}); } catch { /* уже удалён */ }
  }
}

const PARTITION = 'sel-share';   // своя сессия в памяти: без app:// и без чужих куки

/** HTML → PDF (Buffer) в скрытом окне; наружу (и в app://) окно не ходит; окно закрывается в любом случае. */
async function print(html, {BrowserWindow, session}) {
  session.fromPartition(PARTITION).webRequest.onBeforeRequest((d, cb) => cb({cancel: !d.url.startsWith('data:')}));
  const w = new BrowserWindow({show: false, width: 800, height: 1100,
    webPreferences: {javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: PARTITION}});
  try {
    w.webContents.on('will-navigate', e => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    await w.webContents.loadURL('data:text/html;base64,' + Buffer.from(html, 'utf8').toString('base64'));
    return await w.webContents.printToPDF({pageSize: 'A4', printBackground: true});
  } finally { if (!w.isDestroyed()) w.destroy(); }
}

/** Отчёт → PDF → «Поделиться» (darwin) или «Сохранить» (остальные). → {ok} | {ok, saved} | {ok, canceled}. */
async function pdf({html, name, win, electron, platform = process.platform, tmp, docs = os.homedir(), later = setTimeout}) {
  if (typeof html !== 'string' || !html.startsWith('<!DOCTYPE html>') || Buffer.byteLength(html) > MAX) throw new Error('Отчёт не собран');
  const file = safeName(name);
  const bytes = await print(html, electron);
  if (platform === 'darwin') {
    fs.mkdirSync(dir(tmp), {recursive: true});
    prune(tmp);
    const f = path.join(dir(tmp), file);
    fs.writeFileSync(f, bytes);
    // через KEEP — удалить и этот: SEL в трее может не выходить днями, а нового «Поделиться» может не быть
    const t = later(() => { try { prune(tmp); } catch { /* папки уже нет */ } }, KEEP + 1000);
    if (t && t.unref) t.unref();
    new electron.ShareMenu({filePaths: [f]}).popup({browserWindow: win});
    return {ok: true};
  }
  const r = await electron.dialog.showSaveDialog(win, {defaultPath: path.join(docs, file), filters: [{name: 'PDF', extensions: ['pdf']}]});
  if (r.canceled || !r.filePath) return {ok: true, canceled: true};
  fs.writeFileSync(r.filePath, bytes);
  return {ok: true, saved: r.filePath};
}

module.exports = {safeName, dir, clean, pdf};
