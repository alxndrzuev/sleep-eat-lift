// Подсказка в окне dmg (только Mac, из prepare.js): копия build/«Если SEL не открывается.png» → build/dmg-out/«Как открыть SEL.png»
// (не в git) со своим значком (build/help-icon.png) и скрытым «.png» — иначе Finder рисует безликий значок «PNG» и длинную
// подпись в две строки. dmgbuild копирует файл через ditto — значок (resource fork) и флаг скрытого расширения доходят до dmg.
// Путь копии — package.json → build.dmg.contents. Значок и флаг ставит AppKit через osascript (JavaScript for Automation).
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const BUILD = path.join(__dirname, '..', 'build');
const SRC = path.join(BUILD, 'Если SEL не открывается.png');
const ICON = path.join(BUILD, 'help-icon.png');
const OUT = path.join(BUILD, 'dmg-out', 'Как открыть SEL.png');

const JXA = `
function run(argv) {
  ObjC.import('AppKit');
  const [file, icon] = argv;
  const img = $.NSImage.alloc.initWithContentsOfFile(icon);
  if (!img || img.isNil()) throw new Error('не читается значок ' + icon);
  if (!$.NSWorkspace.sharedWorkspace.setIconForFileOptions(img, file, 0)) throw new Error('значок не поставился');
  const attrs = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), $.NSFileExtensionHidden);
  if (!$.NSFileManager.defaultManager.setAttributesOfItemAtPathError(attrs, file, null)) throw new Error('расширение не скрылось');
  return 'ok';
}`;

/** Сделать копию подсказки со значком и скрытым расширением; путь — OUT. */
function make() {
  fs.rmSync(path.dirname(OUT), {recursive: true, force: true});
  fs.mkdirSync(path.dirname(OUT), {recursive: true});
  fs.copyFileSync(SRC, OUT);
  execFileSync('osascript', ['-l', 'JavaScript', '-e', JXA, OUT, ICON], {encoding: 'utf8'});
  // проверка: значок лежит в resource fork, флаг «свой значок» и «скрытое расширение» — в FinderInfo
  const fork = execFileSync('xattr', ['-l', OUT], {encoding: 'utf8'});
  if (!/com\.apple\.ResourceFork/.test(fork) || !/com\.apple\.FinderInfo/.test(fork)) throw new Error('у подсказки нет значка: ' + OUT);
  return OUT;
}

module.exports = {make, OUT};
if (require.main === module) console.log('подсказка для dmg →', make());
