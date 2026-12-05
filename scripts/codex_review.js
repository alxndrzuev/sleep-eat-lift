#!/usr/bin/env node
// Ревью кода через Codex CLI (подписка ChatGPT) — перед push в GitHub.
//
// Codex смотрит коммиты в чистой копии репозитория (git worktree во временной папке): там только то, что в git,
// — без CLAUDE.local.md, secrets/ и прочего из .gitignore. Запуск — без настроек пользователя (~/.codex/config.toml:
// плагины, MCP-серверы), только чтение, без сохранения сессии; вход — тот же, что у codex login.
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
const EFFORT = 'xhigh';

/** Аргумент командной строки → {from, to}. */
function parseRange(arg) {
  if (!arg) return {from: 'origin/main', to: 'HEAD'};
  const m = /^(.+?)\.\.\.?(.+)$/.exec(arg);
  return m ? {from: m[1], to: m[2]} : {from: `${arg}~1`, to: arg};
}

/** Указания ревьюеру. */
function prompt({from, to}) {
  return [
    `Ты — ревьюер кода. Проверь изменения в коммитах ${from}..${to} этого репозитория (git log ${from}..${to}, git diff ${from} ${to}).`,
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

/** Аргументы codex: без настроек пользователя, только чтение, ответ — в файл out. */
function codexArgs(out) {
  return ['exec', 'review', '--ignore-user-config', '--ephemeral',
    '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"',
    '-c', `model_reasoning_effort="${EFFORT}"`,
    '-o', out, '-'];
}

const git = (...a) => execFileSync('git', a, {cwd: ROOT, encoding: 'utf8'}).trim();

function main() {
  const range = parseRange(process.argv[2]);
  const v = spawnSync('codex', ['--version']);
  if (v.error || v.status !== 0) { console.error('Нет codex: brew install codex, потом codex login'); return 1; }

  let to;
  try { git('rev-parse', '--verify', `${range.from}^{commit}`); to = git('rev-parse', '--verify', `${range.to}^{commit}`); }
  catch { console.error(`Нет такого коммита: ${range.from}..${range.to}`); return 1; }
  const log = git('log', '--oneline', `${range.from}..${range.to}`);
  if (!log) { console.log(`Нечего проверять: в ${range.from}..${range.to} нет коммитов.`); return 0; }
  if (git('status', '--porcelain')) console.log('Внимание: незакоммиченные правки в ревью не попадут.\n');
  console.log(`Ревью Codex: ${range.from}..${range.to}\n${log}\n`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sel-codex-review-'));
  const wt = path.join(tmp, 'repo'), out = path.join(tmp, 'review.md'), codexLog = path.join(tmp, 'codex.log');
  git('worktree', 'add', '--detach', wt, to);
  try {
    const r = spawnSync('codex', codexArgs(out), {cwd: wt, input: prompt(range), encoding: 'utf8', maxBuffer: 1 << 28});
    fs.writeFileSync(codexLog, `${r.stdout || ''}\n${r.stderr || ''}`);
    const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim() : '';
    if (r.status !== 0 || !text) {
      console.error(`Codex не справился (код ${r.status}). Вывод:\n${(r.stderr || r.stdout || '').trim().split('\n').slice(-30).join('\n')}`);
      return 1;
    }
    console.log(text.replaceAll(fs.realpathSync(wt) + path.sep, '').replaceAll(wt + path.sep, ''));   // пути — от корня проекта
    return 0;
  } finally {
    try { git('worktree', 'remove', '--force', wt); } catch { git('worktree', 'prune'); }
    fs.rmSync(tmp, {recursive: true, force: true});
  }
}

module.exports = {parseRange, prompt, codexArgs};
if (require.main === module) process.exitCode = main();
