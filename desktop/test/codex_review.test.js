// scripts/codex_review.js: диапазон коммитов, указания ревьюеру, запуск codex без настроек пользователя и только на чтение.
const test = require('node:test');
const assert = require('node:assert');
const cr = require('../../scripts/codex_review');

test('range: default — not yet pushed; A..B; one commit', () => {
  assert.deepStrictEqual(cr.parseRange(), {from: 'origin/main', to: 'HEAD'});
  assert.deepStrictEqual(cr.parseRange('abc..def'), {from: 'abc', to: 'def'});
  assert.deepStrictEqual(cr.parseRange('abc...def'), {from: 'abc', to: 'def'});
  assert.deepStrictEqual(cr.parseRange('abc'), {from: 'abc~1', to: 'abc'});
});

test('prompt names the range and every commit by hash, asks for Russian and read-only', () => {
  const p = cr.prompt({from: 'origin/main', to: 'HEAD', shas: ['1111111', '2222222']});
  assert.match(p, /origin\/main\.\.HEAD/);
  assert.match(p, /их 2[^\n]*\n1111111\n2222222\n/, 'хеши — из исходного репозитория: from в клоне может не быть');
  assert.match(p, /git show <хеш>/, 'патч каждого коммита, не только итоговый diff');
  assert.match(p, /--remerge-diff/, 'у слияний — правки самого слияния');
  assert.match(p, /РЕВЬЮ НЕ ВЫПОЛНЕНО/);
  assert.match(p, /по-русски/);
  assert.match(p, /Только чтение/);
  assert.match(p, /CLAUDE\.md/);
});

test('missing: commits absent from the clone are reported', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), {execFileSync} = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-missing-'));
  const g = (...a) => execFileSync('git', a, {cwd: dir, encoding: 'utf8', env: cr.cleanGitEnv()}).trim();
  g('init', '-q');
  g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'a');
  const head = g('rev-parse', 'HEAD'), gone = 'f'.repeat(40);
  assert.deepStrictEqual(cr.missing(dir, [head, gone]), [gone]);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('codex runs without user config, read-only, home closed, nothing saved, no sandbox bypass', () => {
  const a = cr.codexArgs('/tmp/out.md', cr.closed('/Users/someone', null));
  assert.deepStrictEqual(a.slice(0, 2), ['exec', 'review']);
  for (const x of ['--ignore-user-config', '--ephemeral', 'default_permissions="sel-review"',
                   'permissions.sel-review.extends=":read-only"', 'approval_policy="never"',
                   'model="gpt-6.2-astra"', 'model_reasoning_effort="max"',
                   'permissions.sel-review.filesystem={"/Users/someone"="none", "/Volumes"="none"}'])
    assert.ok(a.includes(x), x);
  assert.ok(!a.some(x => /dangerously|full-access|workspace-write/.test(x)));
  assert.strictEqual(a[a.indexOf('-o') + 1], '/tmp/out.md');
  assert.strictEqual(a.at(-1), '-');                                     // указания — из stdin
});

test('codex env: git without the closed ~/.gitconfig, tests without the real data folder', () => {
  const e = cr.codexEnv('/tmp/x', {PATH: '/bin', HEALTH_DATA: '/real'});
  assert.strictEqual(e.PATH, '/bin');
  assert.strictEqual(e.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.strictEqual(e.GIT_CONFIG_NOSYSTEM, '1');
  assert.strictEqual(e.HEALTH_DATA, '/tmp/x/no-data');
});

test('closed: data folder outside home is closed too; inside home — already covered', () => {
  assert.deepStrictEqual(cr.closed('/Users/a', '/Users/Shared/SEL/data'), ['/Users/a', '/Volumes', '/Users/Shared/SEL/data']);
  assert.deepStrictEqual(cr.closed('/Users/a', '/Users/a/Documents/SEL/data'), ['/Users/a', '/Volumes']);
  assert.deepStrictEqual(cr.closed('/Users/a', '/Volumes/Disk/SEL'), ['/Users/a', '/Volumes']);
});

test('git env: variables that point git at another repository are dropped', () => {
  const e = cr.cleanGitEnv({PATH: '/bin', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/i'});
  assert.deepStrictEqual(e, {PATH: '/bin'});
  assert.ok(!('GIT_DIR' in cr.codexEnv('/tmp/x', {GIT_DIR: '/x/.git'})));
});
