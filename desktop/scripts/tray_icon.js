// Значки трея из docs/logo/sel-tray.svg → desktop/tray/ (в git; перерисовать — только если поменялся SVG):
//   trayTemplate.png, trayTemplate@2x.png — Mac, строка меню: дуги чёрные, macOS сама красит под светлую/тёмную тему;
//   tray.png, tray@2x.png — Windows: цветные дуги. Рисует headless Chrome:  node scripts/tray_icon.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SVG = path.join(__dirname, '..', '..', 'docs', 'logo', 'sel-tray.svg');
const OUT = path.join(__dirname, '..', 'tray');

function render(svg, size, file) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-tray-'));
  const html = path.join(tmp, 'i.html');
  fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;background:transparent">` +
    svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}" style="display:block"`) + '</body></html>');
  const r = spawnSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--default-background-color=00000000', `--window-size=${size},${size}`, `--screenshot=${file}`, 'file://' + html], {encoding: 'utf8'});
  fs.rmSync(tmp, {recursive: true, force: true});
  if (!fs.existsSync(file)) throw new Error('Chrome не нарисовал ' + file + '\n' + r.stderr);
  const b = fs.readFileSync(file);
  if (b.readUInt32BE(16) !== size || b.readUInt32BE(20) !== size) throw new Error(`${file}: ${b.readUInt32BE(16)}×${b.readUInt32BE(20)}, нужно ${size}`);
}

const color = fs.readFileSync(SVG, 'utf8');
const black = color.replace(/stroke="#[0-9A-Fa-f]{6}"/g, 'stroke="#000"');
fs.mkdirSync(OUT, {recursive: true});
for (const [name, svg] of [['trayTemplate', black], ['tray', color]]) {
  render(svg, 16, path.join(OUT, name + '.png'));
  render(svg, 32, path.join(OUT, name + '@2x.png'));
}
console.log('значки трея →', OUT);
