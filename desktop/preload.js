// Мост для страниц портала в приложении: window.health — только эти функции (contextIsolation, sandbox).
const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('health', {
  status: () => ipcRenderer.invoke('health:status'),
  update: () => ipcRenderer.invoke('health:update'),
  connect: service => ipcRenderer.invoke('health:connect', service),
  codeEntered: verifier => ipcRenderer.invoke('health:code', verifier),
  // FatSecret другого человека: ссылка для входа у него (код он пришлёт — вводится тем же codeEntered), отменить ссылку
  fatsecretLink: () => ipcRenderer.invoke('health:fsLink'),
  fatsecretLinkCancel: () => ipcRenderer.invoke('health:fsLinkCancel'),
  disconnect: service => ipcRenderer.invoke('health:disconnect', service),
  saveTargets: vals => ipcRenderer.invoke('health:targets', vals),
  removeTarget: (kind, date) => ipcRenderer.invoke('health:removeTarget', kind, date),
  savePlan: vals => ipcRenderer.invoke('health:plan', vals),
  removePlan: date => ipcRenderer.invoke('health:removePlan', date),
  addSupplement: vals => ipcRenderer.invoke('health:supplementAdd', vals),
  stopSupplement: vals => ipcRenderer.invoke('health:supplementStop', vals),
  removeSupplement: vals => ipcRenderer.invoke('health:supplementRemove', vals),
  answerAlcohol: (morning, value, page) => ipcRenderer.invoke('health:alcohol', morning, value, page),
  addAlcohol: (evening, level, note, page) => ipcRenderer.invoke('health:alcoholAdd', evening, level, note, page),
  editAlcohol: (evening, changes) => ipcRenderer.invoke('health:alcoholEdit', evening, changes),
  removeAlcohol: (evening, page) => ipcRenderer.invoke('health:alcoholRemove', evening, page),
  openDataFolder: () => ipcRenderer.invoke('health:folder'),
  changeDataFolder: () => ipcRenderer.invoke('health:changeFolder'),
  // профили: список, переключить, создать, переименовать, удалить; вес вручную (окно загрузки фото)
  profiles: () => ipcRenderer.invoke('health:profiles'),
  switchProfile: id => ipcRenderer.invoke('health:profileSwitch', id),
  // opts.stay — знакомство: профиль создать и открыть, окно остаётся на знакомстве (шаг «Подключите сервисы»)
  createProfile: (name, opts) => ipcRenderer.invoke('health:profileCreate', name, opts),
  renameProfile: (id, name) => ipcRenderer.invoke('health:profileRename', id, name),
  removeProfile: id => ipcRenderer.invoke('health:profileRemove', id),
  profileInfo: id => ipcRenderer.invoke('health:profileInfo', id),
  skipAdopt: () => ipcRenderer.invoke('health:profileSkipAdopt'),
  // знакомство при первом запуске: где лежат данные, «У меня уже есть данные SEL» (выбор папки), «Готово» → сводка
  welcomeInfo: () => ipcRenderer.invoke('health:welcomeInfo'),
  pickFolder: () => ipcRenderer.invoke('health:pickFolder'),
  welcomeDone: () => ipcRenderer.invoke('health:welcomeDone'),
  setWeight: (date, kg) => ipcRenderer.invoke('health:weight', date, kg),
  openExternal: url => ipcRenderer.invoke('health:external', url),
  // «Поделиться» PDF (неделя питания): HTML отчёта и имя файла → {ok, saved?, canceled?} | {ok: false, error}
  sharePdf: (html, name) => ipcRenderer.invoke('health:sharePdf', html, name),
  // «Что нового»: что показать в окне после обновления, «Понятно», вся история
  whatsNew: () => ipcRenderer.invoke('health:whatsNew'),
  whatsNewSeen: () => ipcRenderer.invoke('health:whatsNewSeen'),
  changelog: () => ipcRenderer.invoke('health:changelog'),
  onStatus: cb => ipcRenderer.on('health:status', (e, s) => cb(s)),
  // о человеке (рост, год рождения, пол — для жира с весов): прочитать и сохранить в открытом профиле
  person: () => ipcRenderer.invoke('health:person'),
  savePerson: vals => ipcRenderer.invoke('health:personSave', vals),
  // весы (только Mac): состояние и настройки, сохранить, проверка (живые замеры, ничего не пишет)
  scale: () => ipcRenderer.invoke('health:scale'),
  scaleSave: vals => ipcRenderer.invoke('health:scaleSave', vals),
  scaleTest: on => ipcRenderer.invoke('health:scaleTest', on),
  onScale: cb => ipcRenderer.on('health:scale', (e, s) => cb(s)),
  onScalePacket: cb => ipcRenderer.on('health:scalePacket', (e, p) => cb(p)),
  // запуск: автозапуск при входе в систему (закрытое окно — в трей)
  login: () => ipcRenderer.invoke('health:login'),
  loginSave: on => ipcRenderer.invoke('health:loginSave', on),
  onLogin: cb => ipcRenderer.on('health:login', (e, s) => cb(s)),
  // файлы фото — только внутри data/photos (страница строит из них папку: portal/photos_fs.js)
  photos: {
    list: rel => ipcRenderer.invoke('health:photos', 'list', rel),
    read: rel => ipcRenderer.invoke('health:photos', 'read', rel),
    write: (rel, bytes) => ipcRenderer.invoke('health:photos', 'write', rel, bytes),
    mkdir: rel => ipcRenderer.invoke('health:photos', 'mkdir', rel),
    remove: rel => ipcRenderer.invoke('health:photos', 'remove', rel),
    exists: rel => ipcRenderer.invoke('health:photos', 'exists', rel),
  },
});
