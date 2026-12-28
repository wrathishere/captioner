// Development only: exercise electron/main.js with Electron stubbed out, against the real backend.
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');

const handlers = {};
const events = [];
let appProtocol;
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-main-'));
const win = { webContents: { send: (c, v) => events.push([c, v]), setWindowOpenHandler() {}, on() {} }, on() {}, loadURL() {} };
const electron = {
  app: { isPackaged: false, getPath: () => appData, requestSingleInstanceLock: () => true, on() {}, whenReady: () => Promise.resolve(), quit() {} },
  BrowserWindow: function () { return win; },
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { handlers[n] = f; }, once() {} },
  dialog: { showSaveDialog: async () => ({ canceled: false, filePath: path.join(appData, 'out.mp4') }) },
  protocol: { registerSchemesAsPrivileged() {}, handle: (_s, f) => { appProtocol = f; } },
  shell: {}, Menu: { setApplicationMenu() {} },
};
const load = Module._load;
Module._load = (request, ...rest) => (request === 'electron' ? electron : load(request, ...rest));
require('../../electron/main.js');

const video = process.argv[2];
const get = (url, range) => appProtocol({ url, headers: new Headers(range ? { range } : {}) });
(async () => {
  await new Promise((r) => setImmediate(r));
  const rpc = (method, params, id) => handlers.rpc({}, method, params, id);
  const media = `app://bundle/media/${encodeURIComponent(video)}`;
  assert.equal((await get(media)).status, 403, 'unknown files are blocked');
  const info = await rpc('probe', { path: video }, 1);
  assert.equal(info.id, 1);
  const part = await get(media, 'bytes=10-19');
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  assert.equal((await get('app://bundle/index.html')).status, 200);
  assert.equal((await get('app://bundle/..%2F..%2Fpackage.json')).status, 403);
  const project = await rpc('projects.create', { video: info.result }, 2);
  assert.ok(fs.existsSync(path.join(appData, 'Caption Studio', 'data', 'projects', `${project.result.id}.json`)));
  const cues = [{ id: 'a', start: 0, end: 3, words: [{ text: 'hello', start: 0, end: 3 }] }];
  const output = path.join(appData, 'out.mp4');
  const params = { source: video, cues, style: {}, output, settings: { encoder: 'cpu' } };
  assert.match((await rpc('render', params, 3)).error, /Choose where/);
  await handlers['save-file']({}, 'out.mp4', 'video');
  const done = await rpc('render', params, 4);
  assert.equal(done.error, undefined);
  assert.ok(events.some(([c, v]) => c === 'progress' && v.id === 4), 'progress uses the page request id');
  const long = rpc('render', params, 5);
  setTimeout(() => handlers.cancel({}, 5), 300);
  assert.equal((await long).cancelled, true);
  console.log('main.js checks passed');
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
