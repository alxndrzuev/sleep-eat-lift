// Ключи приложений (не пользователя): FatSecret consumer_key/secret, Whoop client_id/secret.
// В собранном приложении — <name>_app.json рядом с main.js (кладёт scripts/prepare.js). При разработке и сборке — из
// secrets/<name>_app.json в корне репозитория (в .gitignore). Это ключи программы, а не человека: в папке данных их нет.
const fs = require('node:fs');
const path = require('node:path');

const FIELDS = {fatsecret: ['consumer_key', 'consumer_secret'], whoop: ['client_id', 'client_secret', 'redirect_uri']};

const filled = v => typeof v === 'string' && v.trim() !== '' && !v.startsWith('ВСТАВЬ');   // «ВСТАВЬ_…» — незаполненный шаблон

function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (filled(obj[f])) out[f] = obj[f];
  return out;
}

/** Ключи приложений для разработки и сборки: secrets/ в корне репозитория (не в git). */
const SECRETS = path.join(__dirname, '..', 'secrets');

function appKey(name, {packaged = false, here = __dirname, secrets = SECRETS} = {}) {
  const cands = [path.join(here, `${name}_app.json`)];
  if (!packaged && secrets) cands.push(path.join(secrets, `${name}_app.json`));
  for (const f of cands) {
    if (!fs.existsSync(f)) continue;
    const k = pick(JSON.parse(fs.readFileSync(f, 'utf8')), FIELDS[name]);
    if (k[FIELDS[name][0]] && k[FIELDS[name][1]]) return k;
  }
  return null;
}

module.exports = {appKey, FIELDS, pick, SECRETS};
