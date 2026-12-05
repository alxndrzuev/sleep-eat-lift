// Собрать слушатель весов native/selscale.swift → native/build/selscale (arm64 + x86_64). Только на Mac; вызывается из
// prepare.js перед сборкой Mac и перед npm start (prestart, --if-stale: только если нет или исходник новее). На Windows —
// ничего (весов там нет).
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const HERE = path.join(__dirname, '..');
const SRC = path.join(HERE, 'native', 'selscale.swift'), OUT = path.join(HERE, 'native', 'build', 'selscale');

/** Собран и не старше исходника — пересобирать незачем. */
const fresh = () => fs.existsSync(OUT) && fs.statSync(OUT).mtimeMs >= fs.statSync(SRC).mtimeMs;

function build({ifStale = false} = {}) {
  if (process.platform !== 'darwin') { console.log('Слушатель весов — только на Mac: пропуск'); return null; }
  if (ifStale && fresh()) return OUT;
  fs.mkdirSync(path.dirname(OUT), {recursive: true});
  const parts = ['arm64', 'x86_64'].map(arch => {
    const o = `${OUT}-${arch}`;
    execFileSync('xcrun', ['swiftc', '-O', '-target', `${arch}-apple-macos12`, '-o', o, SRC, '-framework', 'CoreBluetooth'], {stdio: 'inherit'});
    return o;
  });
  execFileSync('lipo', ['-create', '-output', OUT, ...parts]);
  for (const p of parts) fs.rmSync(p);
  console.log('Слушатель весов: ' + path.relative(HERE, OUT));
  return OUT;
}

if (require.main === module) build({ifStale: process.argv.includes('--if-stale')});
module.exports = {build, fresh, OUT, SRC};
