#!/usr/bin/env node
// Ревью кода через Codex CLI (подписка ChatGPT) — перед push в GitHub.
//
// Codex смотрит коммиты в отдельном клоне репозитория во временной папке: там только то, что в git, — без
// CLAUDE.local.md, secrets/ и прочего из .gitignore. Команды Codex идут в его песочнице (проверено на Mac): только чтение,
// а домашняя папка (папка данных SEL, настройки, ~/.claude, сам проект) и внешние диски закрыты и для чтения — тесты,
// которые ищут настоящую папку данных, её не найдут; папка данных SEL закрыта, и если она вне домашней. Без настроек пользователя (~/.codex/config.toml: плагины,
// MCP-серверы), без сохранения сессии; вход — тот же, что у codex login.
//
//   node scripts/codex_review.js              # что ещё не отправлено в GitHub: origin/main..HEAD
//   node scripts/codex_review.js A..B         # любой диапазон коммитов
//   node scripts/codex_review.js <коммит>     # один коммит
//
// Печатает замечания Codex (Markdown, по-русски). Код выхода: 0 — ревью прошло (замечания могут быть), 1 — сбой.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const datadir = require('../desktop/datadir');
const MODEL = 'gpt-6.2-astra';     // самая сильная модель подписки (codex debug models)
const EFFORT = 'max';

/** Аргумент командной строки → {from, to}. */
function parseRange(arg) {
  if (!arg) return {from: 'origin/main', to: 'HEAD'};
  const m = /^(.+?)\.\.\.?(.+)$/.exec(arg);
  return m ? {from: m[1], to: m[2]} : {from: `${arg}~1`, to: arg};
}

/** Указания ревьюеру. shas — коммиты from..to от старого к новому, посчитанные в исходном репозитории: в клоне может не
 *  быть from (после переписанной истории старый origin/main есть только в refs/remotes, а их клон не берёт). */
function prompt({from, to, shas}) {
  return [
    `Ты — ревьюер кода. Проверь изменения в коммитах ${from}..${to} этого репозитория — их ${shas.length}, от старого к новому:`,
    ...shas,
    'Смотри патч каждого коммита: git show <хеш>, у слияний — git show --remerge-diff <хеш> (в GitHub уйдут все, не только итог).',
    'Если какой-то коммит открыть не удалось — начни ответ со строки «РЕВЬЮ НЕ ВЫПОЛНЕНО» и объясни почему.',
    'Правила проекта — CLAUDE.md и README.md в корне; смотри окружающий код, а не только diff.',
    '',
    'Ищи то, что реально сломается:',
    '- ошибки логики, падения, необработанные ошибки и крайние случаи (пустые данные, первый запуск, нет сети);',
    '- потерю или порчу данных пользователя (CSV, фото, токены, настройки), запись в CSV в обход desktop/store.js;',
    '- безопасность Electron: IPC, CSP, текст из CSV и от сервисов в innerHTML без esc(), открытие внешних ссылок;',
    '- утечки личного: в публичный репозиторий, в журнал работы (log.js), в сеть;',
    '- гонки и асинхронность, расхождения Mac / Windows;',
    '- нарушения правил из CLAUDE.md (схема CSV, заметки в CHANGELOG, build.files, тесты к новой логике).',
    'Стиль и вкусовщину не пиши.',
    '',
    'Только чтение: ничего не меняй и не создавай. Не открывай файлы вне этой папки — рядом лежат личные данные пользователя.',
    '',
    'Ответ — по-русски, Markdown. Список замечаний от важного к мелкому; у каждого: важность (критично / важно / мелочь),',
    'файл:строка, что не так, при каком сценарии проявится, как исправить. Замечаний нет — так и напиши.',
    'В конце — одной строкой общий вывод.',
  ].join('\n');
}

/** Что закрыть для чтения командам Codex: домашняя папка целиком, внешние диски (там бывают копии Time Machine) и папка
 *  данных SEL, где бы она ни была. */
function closed(home = os.homedir(), data = (() => { try { return datadir.configured(); } catch { return null; } })()) {
  const out = [home, '/Volumes'];
  if (data && !out.some(d => data === d || data.startsWith(d + path.sep))) out.push(data);
  return out;
}

/** Аргументы codex: без настроек пользователя; песочница — только чтение, closed() закрыто; ответ — в файл out. */
function codexArgs(out, deny = closed()) {
  const fsRules = deny.map(d => `${JSON.stringify(d)}="none"`).join(', ');
  return ['exec', 'review', '--ignore-user-config', '--ephemeral',
    '-c', 'default_permissions="sel-review"', '-c', 'permissions.sel-review.extends=":read-only"',
    '-c', `permissions.sel-review.filesystem={${fsRules}}`,
    '-c', 'approval_policy="never"', '-c', `model="${MODEL}"`, '-c', `model_reasoning_effort="${EFFORT}"`,
    '-o', out, '-'];
}

/** Окружение codex: git без ~/.gitconfig (он закрыт песочницей), тесты — без настоящей папки данных. */
const codexEnv = (tmp, env = process.env) =>
  ({...cleanGitEnv(env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', HEALTH_DATA: path.join(tmp, 'no-data')});

/** Окружение без переменных, которые уводят git в другой репозиторий (GIT_DIR, GIT_WORK_TREE…). */
const cleanGitEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('GIT_')));
/** Каких коммитов из shas нет в репозитории repo. */
const missing = (repo, shas) => shas.filter(h => spawnSync('git', ['cat-file', '-e', `${h}^{commit}`], {cwd: repo, env: cleanGitEnv()}).status !== 0);

const git = (...a) => execFileSync('git', a, {cwd: ROOT, encoding: 'utf8'}).trim();

function main() {
  const range = parseRange(process.argv[2]);
  if (!process.argv[2]) {                                        // что уйдёт в GitHub — от его настоящего состояния
    try { git('fetch', '-q', 'origin', 'main'); }
    catch { console.error('Не удалось обновить origin/main с GitHub — укажите диапазон явно: A..B'); return 1; }
  }
  const v = spawnSync('codex', ['--version']);
  if (v.error || v.status !== 0) { console.error('Нет codex: brew install codex, потом codex login'); return 1; }

  let from, to;
  try { from = git('rev-parse', '--verify', `${range.from}^{commit}`); to = git('rev-parse', '--verify', `${range.to}^{commit}`); }
  catch { console.error(`Нет такого коммита: ${range.from}..${range.to}`); return 1; }
  const log = git('log', '--oneline', `${from}..${to}`);
  if (!log) { console.log(`Нечего проверять: в ${range.from}..${range.to} нет коммитов.`); return 0; }
  const shas = git('rev-list', '--reverse', `${from}..${to}`).split('\n');
  if (git('status', '--porcelain')) console.log('Внимание: незакоммиченные правки в ревью не попадут.\n');
  console.log(`Ревью Codex: ${range.from}..${range.to}\n${log}\n`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-codex-review-'));
  try {
    const repo = path.join(tmp, 'repo'), out = path.join(tmp, 'review.md');
    // file:// — копируются только объекты из коммитов, без брошенного в индексе
    execFileSync('git', ['clone', '-q', '--no-local', '--no-checkout', `file://${ROOT}`, repo], {env: cleanGitEnv()});
    execFileSync('git', ['checkout', '-q', '--detach', to], {cwd: repo, env: cleanGitEnv()});
    const lost = missing(repo, shas);
    if (lost.length) { console.error(`В клоне нет коммитов: ${lost.join(' ')} — ревью не выполнено`); return 1; }
    // в указаниях — хеши: в клоне свои HEAD и origin, имена из этого репозитория там значат другое
    const r = spawnSync('codex', codexArgs(out), {cwd: repo, env: codexEnv(tmp), input: prompt({from, to, shas}),
                                                   encoding: 'utf8', maxBuffer: 1 << 28});
    const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim() : '';
    if (r.status !== 0 || !text || /^РЕВЬЮ НЕ ВЫПОЛНЕНО/m.test(text)) {
      console.error(`Codex не справился (код ${r.status}). Вывод:\n${(text || r.stderr || r.stdout || '').trim().split('\n').slice(-30).join('\n')}`);
      return 1;
    }
    console.log(text.replaceAll(fs.realpathSync(repo) + path.sep, '').replaceAll(repo + path.sep, ''));   // пути — от корня проекта
    return 0;
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
}

module.exports = {parseRange, prompt, codexArgs, codexEnv, closed, cleanGitEnv, missing};
if (require.main === module) process.exitCode = main();
