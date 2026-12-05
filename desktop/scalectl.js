// Запуск слушателя весов (native/selscale): по строке JSON из stdout — состояние Bluetooth (onState) и пакеты весов (onPacket).
// Упал — перезапуск через 30 с; stop — закрыть stdin (слушатель выходит сам) и не перезапускать. Состояния, кроме
// присланных слушателем: 'stopped' (вышел), 'missing' (нет файла слушателя).
const childProcess = require('node:child_process');

function create({bin, spawn = childProcess.spawn, onState, onPacket, log = null, restartMs = 30000,
                 setTimeout = globalThis.setTimeout, clearTimeout = globalThis.clearTimeout}) {
  let child = null, want = false, timer = null;

  function line(s) {
    let j;
    try { j = JSON.parse(s); } catch (e) { return; }
    if (j.t === 'state') onState(String(j.v));
    else if (j.t === 'adv' && typeof j.d === 'string') onPacket({u: String(j.u), p: String(j.p || ''), d: j.d, r: Number(j.r), at: new Date()});
  }

  function start() {
    want = true;
    if (child || timer) return;
    let c, buf = '', missing = false;
    try { c = spawn(bin, [], {stdio: ['pipe', 'pipe', 'ignore']}); }
    catch (e) { onState('missing'); return; }
    child = c;
    c.stdout.on('data', b => {
      buf += b.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    c.on('error', e => {                                     // нет файла или не запускается
      missing = true;
      if (child === c) child = null;
      onState('missing');
      if (log) log.warn('слушатель весов не запускается', {error: e.message});
    });
    c.on('exit', code => {
      if (child === c) child = null;
      if (missing) return;
      onState('stopped');
      if (want) {
        if (log) log.warn('слушатель весов завершился — перезапуск', {code});
        timer = setTimeout(() => { timer = null; if (want) start(); }, restartMs);
      }
    });
  }

  function stop() {
    want = false;
    if (timer) { clearTimeout(timer); timer = null; }
    if (child) { try { child.stdin.end(); } catch (e) {} const c = child; setTimeout(() => { try { c.kill(); } catch (e) {} }, 2000); }
  }

  return {start, stop, running: () => !!child};
}

module.exports = {create};
