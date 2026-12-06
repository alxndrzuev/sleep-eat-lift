// Картинки окна установки (dmg) из build/dmg/*.html → build/ (в git; перерисовать — только если поменялся HTML):
//   background.png 660×420 и background@2x.png 1320×840 — фон окна (electron-builder склеит их в один tiff для Retina);
//   «Если SEL не открывается.png» 1200×900 — подсказка, лежит в окне рядом с SEL.
// Рисует headless Chrome:  node scripts/dmg_art.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SRC = path.join(__dirname, '..', 'build', 'dmg');
const OUT = path.join(__dirname, '..', 'build');

/** Нарисовать html (width×height CSS-пикселей, scale — плотность) во временный файл и только проверенный положить в file. */
function render(html, width, height, scale, file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-dmg-'));
  try {
    const png = path.join(tmp, 'i.png');
    const r = spawnSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', `--force-device-scale-factor=${scale}`,
      `--window-size=${width},${height}`, `--screenshot=${png}`, 'file://' + html], {encoding: 'utf8'});
    if (r.error || r.status !== 0 || !fs.existsSync(png))
      throw new Error('Chrome не нарисовал ' + path.basename(file) + '\n' + (r.error ? r.error.message : r.stderr));
    const b = fs.readFileSync(png), w = width * scale, h = height * scale;
    if (b.readUInt32BE(16) !== w || b.readUInt32BE(20) !== h) throw new Error(`${file}: ${b.readUInt32BE(16)}×${b.readUInt32BE(20)}, нужно ${w}×${h}`);
    fs.copyFileSync(png, file);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}

render(path.join(SRC, 'background.html'), 660, 420, 1, path.join(OUT, 'background.png'));
render(path.join(SRC, 'background.html'), 660, 420, 2, path.join(OUT, 'background@2x.png'));
render(path.join(SRC, 'help.html'), 1200, 900, 1, path.join(OUT, 'Если SEL не открывается.png'));
console.log('картинки окна установки →', OUT);
