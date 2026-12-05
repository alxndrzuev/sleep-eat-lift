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

test('prompt names the range, asks for Russian and read-only', () => {
  const p = cr.prompt({from: 'origin/main', to: 'HEAD'});
  assert.match(p, /origin\/main\.\.HEAD/);
  assert.match(p, /по-русски/);
  assert.match(p, /Только чтение/);
  assert.match(p, /CLAUDE\.md/);
});

test('codex runs without user config, read-only, home closed, nothing saved, no sandbox bypass', () => {
  const a = cr.codexArgs('/tmp/out.md', cr.closed('/Users/someone'));
  assert.deepStrictEqual(a.slice(0, 2), ['exec', 'review']);
  for (const x of ['--ignore-user-config', '--ephemeral', 'default_permissions="sel-review"',
                   'permissions.sel-review.extends=":read-only"', 'approval_policy="never"',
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
