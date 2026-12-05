// Собрать слушатель весов native/selscale.swift → native/build/selscale (arm64 + x86_64). Только на Mac; вызывается из
// prepare.js перед сборкой и вручную для разработки: node scripts/build_scale.js. На Windows — ничего (весов там нет).
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const HERE = path.join(__dirname, '..');
const SRC = path.join(HERE, 'native', 'selscale.swift'), OUT = path.join(HERE, 'native', 'build', 'selscale');

function build() {
  if (process.platform !== 'darwin') { console.log('Слушатель весов — только на Mac: пропуск'); return null; }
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

if (require.main === module) build();
module.exports = {build, OUT};
