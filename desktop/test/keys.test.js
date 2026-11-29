// Ключи приложений: только нужные поля; в собранном приложении — только файл рядом с main.js, при разработке — secrets/ репозитория.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {appKey, SECRETS} = require('../keys');

test('app key: own file first, dev fallback to secrets/ of the repo, packaged ignores dev; token files are not keys', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-keys-'));
  const here = path.join(root, 'desktop'); fs.mkdirSync(here);
  const secrets = path.join(root, 'secrets'); fs.mkdirSync(secrets);
  fs.writeFileSync(path.join(secrets, 'fatsecret.json'), JSON.stringify({consumer_key: 'ck', consumer_secret: 'cs', access_token: 'USER'}));
  assert.strictEqual(appKey('fatsecret', {here, secrets}), null);           // файл с токенами — не ключ приложения
  fs.writeFileSync(path.join(secrets, 'fatsecret_app.json'), JSON.stringify({consumer_key: 'ck', consumer_secret: 'cs', x: 1}));
  assert.deepStrictEqual(appKey('fatsecret', {here, secrets}), {consumer_key: 'ck', consumer_secret: 'cs'});
  assert.strictEqual(appKey('fatsecret', {here, secrets, packaged: true}), null);
  fs.writeFileSync(path.join(here, 'fatsecret_app.json'), JSON.stringify({consumer_key: 'k2', consumer_secret: 's2'}));
  assert.deepStrictEqual(appKey('fatsecret', {here, secrets, packaged: true}), {consumer_key: 'k2', consumer_secret: 's2'});
  assert.deepStrictEqual(appKey('fatsecret', {here, secrets}), {consumer_key: 'k2', consumer_secret: 's2'});   // своё — первым
  assert.strictEqual(appKey('whoop', {here, secrets}), null);
  fs.writeFileSync(path.join(secrets, 'whoop_app.json'),
    JSON.stringify({client_id: 'id', client_secret: 'sec', redirect_uri: 'http://localhost:8765/callback'}));
  assert.deepStrictEqual(appKey('whoop', {here, secrets}), {client_id: 'id', client_secret: 'sec', redirect_uri: 'http://localhost:8765/callback'});
  assert.strictEqual(appKey('whoop', {here, secrets, packaged: true}), null);
});

test('dev keys live in secrets/ at the repo root, which git ignores — not in the data folder', () => {
  const repo = path.join(__dirname, '..', '..');
  assert.strictEqual(SECRETS, path.join(repo, 'secrets'));
  const ignored = require('node:child_process').execFileSync('git', ['check-ignore', 'secrets/x_app.json', 'photo-bench-own/x.json'],
    {cwd: repo, encoding: 'utf8'}).trim().split('\n');
  assert.deepStrictEqual(ignored, ['secrets/x_app.json', 'photo-bench-own/x.json']);
});

test('placeholder values from the template are not a key', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-keys-'));
  const here = path.join(root, 'desktop'); fs.mkdirSync(here);
  const secrets = path.join(root, 'secrets'); fs.mkdirSync(secrets);
  fs.writeFileSync(path.join(secrets, 'whoop_app.json'),
    JSON.stringify({client_id: 'ВСТАВЬ_CLIENT_ID', client_secret: 'ВСТАВЬ_CLIENT_SECRET', redirect_uri: 'https://health.local/whoop'}));
  assert.strictEqual(appKey('whoop', {here, secrets}), null);
});
