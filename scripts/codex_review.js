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

/** Аргумент командной строки → {from, to} (диапазон) или {to, single: true} (ровно один коммит — и корневой, и слияние). */
function parseRange(arg) {
  if (!arg) return {from: 'origin/main', to: 'HEAD'};
  const m = /^(.+?)\.\.\.?(.+)$/.exec(arg);
  return m ? {from: m[1], to: m[2]} : {to: arg, single: true};
}

const DONE = 'РЕВЬЮ ВЫПОЛНЕНО', FAIL = 'РЕВЬЮ НЕ ВЫПОЛНЕНО';
/** Ответ ревьюера засчитан: последняя строка — ровно DONE, и нигде нет FAIL. */
const completed = text => !text.includes(FAIL) && text.trim().split('\n').pop().trim() === DONE;

/** Указания ревьюеру. shas — коммиты от старого к новому, посчитанные в исходном репозитории: в клоне может не быть from
 *  (после переписанной истории старый origin/main есть только в refs/remotes). merges — {хеш слияния: файл с его патчем}:
 *  git show --remerge-diff пишет во время работы в .git/objects, а песочница Codex — только чтение, поэтому патч готовим заранее. */
function prompt({shas, merges = {}}) {
  return [
    `Ты — ревьюер кода. Проверь изменения в коммитах этого репозитория — их ${shas.length}, от старого к новому:`,
    ...shas.map(h => merges[h] ? `${h} — слияние, его патч (что внесло само слияние) — в файле ${merges[h]}` : h),
    'Смотри патч каждого коммита: git show <хеш>; у слияний — файл из списка (в GitHub уйдут все коммиты, не только итог).',
    `Если какой-то коммит или файл открыть не удалось — напиши «${FAIL}» и объясни почему.`,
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
    `Самая последняя строка ответа, только если ты посмотрел все коммиты, — ровно «${DONE}».`,
  ].join('\n');
}

/** Что закрыть для чтения командам Codex: домашняя папка целиком, внешние диски (там бывают копии Time Machine), сам
 *  проект (в нём secrets/, CLAUDE.local.md, photo-bench-own/), папка данных SEL и журнал работы рядом с ней (logs/) —
 *  где бы они ни были. */
/** Папка данных из настроек SEL — и пропавшая (переименовали, диск отключён): журнал logs/ рядом с ней может остаться. */
function savedData(userData = datadir.appUserData()) {
  try { const c = datadir.current(userData); return c.dir || c.missing; } catch { return null; }
}

function closed(home = os.homedir(), data = savedData(), root = ROOT) {
  const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const out = [home, '/Volumes'];
  const add = p => { if (p && !out.some(d => p === d || p.startsWith(d + path.sep))) out.push(p); };
  for (const p of [root, data, data && path.join(path.dirname(data), 'logs')]) { if (p) { add(path.resolve(p)); add(real(p)); } }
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

const git = (...a) => execFileSync('git', a, {cwd: ROOT, encoding: 'utf8', env: cleanGitEnv()}).trim();

function main() {
  const range = parseRange(process.argv[2]);
  if (!process.argv[2]) {                                        // что уйдёт в GitHub — от его настоящего состояния
    try { git('fetch', '-q', 'origin', 'main'); }
    catch { console.error('Не удалось обновить origin/main с GitHub — укажите диапазон явно: A..B'); return 1; }
  }
  const v = spawnSync('codex', ['--version']);
  if (v.error || v.status !== 0) { console.error('Нет codex: brew install codex, потом codex login'); return 1; }

  const name = range.single ? range.to : `${range.from}..${range.to}`;
  let from, to;
  try { to = git('rev-parse', '--verify', `${range.to}^{commit}`); if (!range.single) from = git('rev-parse', '--verify', `${range.from}^{commit}`); }
  catch { console.error(`Нет такого коммита: ${name}`); return 1; }
  const log = range.single ? git('log', '-1', '--oneline', to) : git('log', '--oneline', `${from}..${to}`);
  if (!log) { console.log(`Нечего проверять: в ${name} нет коммитов.`); return 0; }
  const shas = range.single ? [to] : git('rev-list', '--reverse', `${from}..${to}`).split('\n');
  if (git('status', '--porcelain')) console.log('Внимание: незакоммиченные правки в ревью не попадут.\n');
  console.log(`Ревью Codex: ${name}\n${log}\n`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-codex-review-'));
  try {
    const repo = path.join(tmp, 'repo'), out = path.join(tmp, 'review.md'), env = cleanGitEnv();
    // только to и его предки (file:// — объекты из коммитов, без брошенного в индексе), без других веток и тегов проекта
    execFileSync('git', ['init', '-q', repo], {env});
    execFileSync('git', ['fetch', '-q', '--no-tags', `file://${ROOT}`, to], {cwd: repo, env});
    execFileSync('git', ['checkout', '-q', '--detach', to], {cwd: repo, env});
    const lost = missing(repo, shas);
    if (lost.length) { console.error(`В клоне нет коммитов: ${lost.join(' ')} — ревью не выполнено`); return 1; }
    // патчи слияний — до песочницы (см. prompt); не получился — ревью не выполнено
    const merges = {};
    for (const h of shas) {
      const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', h], {cwd: repo, env, encoding: 'utf8'}).trim().split(' ').length - 1;
      if (parents < 2) continue;
      // --remerge-diff умеет только два родителя: у слияния трёх веток патча не будет — не делаем вид, что он есть
      if (parents > 2) { console.error(`Слияние ${h} из ${parents} веток — патч не собрать, ревью не выполнено`); return 1; }
      const r = spawnSync('git', ['show', '--remerge-diff', h], {cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28});
      if (r.status !== 0) { console.error(`Не получился патч слияния ${h}: ${(r.stderr || '').trim()} — ревью не выполнено`); return 1; }
      fs.writeFileSync(merges[h] = path.join(tmp, `merge-${h.slice(0, 12)}.diff`), r.stdout);
    }
    // в указаниях — хеши: в клоне свои HEAD и origin, имена из этого репозитория там значат другое
    const r = spawnSync('codex', codexArgs(out), {cwd: repo, env: codexEnv(tmp), input: prompt({shas, merges}),
                                                   encoding: 'utf8', maxBuffer: 1 << 28});
    const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim() : '';
    if (r.status !== 0 || !text || !completed(text)) {
      // ответ без отметки о конце — целиком: в нём могут быть замечания, их читают до решения о push
      console.error(`Codex не справился (код ${r.status}). Вывод:\n${text || (r.stderr || r.stdout || '').trim().split('\n').slice(-30).join('\n')}`);
      return 1;
    }
    console.log(text.replaceAll(fs.realpathSync(repo) + path.sep, '').replaceAll(repo + path.sep, ''));   // пути — от корня проекта
    return 0;
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
}

module.exports = {parseRange, prompt, completed, codexArgs, codexEnv, closed, savedData, cleanGitEnv, missing, DONE, FAIL};
if (require.main === module) process.exitCode = main();
