const { app, BrowserWindow, ipcMain, dialog, protocol, shell, Menu } = require('electron');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');

const SMOKE = process.argv.includes('--smoke-test');
const VIDEO_EXT = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mts', 'm2ts', 'ts', 'mpg', 'mpeg', '3gp'];
const resources = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const dataDir = path.join(app.getPath('appData'), 'Caption Studio', 'data');

// Files the page may read: chosen by the user or reported by the backend.
const allowed = new Set();
const approvedOutputs = new Set();
let win;
let backend;
const pending = new Map();
let internalId = 0;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', woff2: 'font/woff2',
  ttf: 'font/ttf', otf: 'font/otf', ttc: 'font/collection', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' };

function serveFile(file, request) {
  let size;
  try { size = fs.statSync(file).size; } catch { return new Response('Not found', { status: 404 }); }
  const headers = { 'Content-Type': MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); }
    else start = Math.max(0, size - Number(range[2]));
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null;
  return new Response(body, { status, headers });
}

function handleApp(request) {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/media/')) {
    const file = decodeURIComponent(pathname.slice('/media/'.length));
    return allowed.has(file) ? serveFile(file, request) : new Response('Forbidden', { status: 403 });
  }
  const dist = path.join(__dirname, '..', 'dist');
  const file = path.join(dist, decodeURIComponent(pathname));
  if (!file.startsWith(dist + path.sep)) return new Response('Forbidden', { status: 403 });
  return serveFile(file, request);
}

function startBackend() {
  const bundled = path.join(resources, 'python', 'python.exe');
  const python = process.env.CAPTION_STUDIO_PYTHON || (fs.existsSync(bundled) ? bundled : process.platform === 'win32' ? 'python' : 'python3');
  const env = { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', CAPTION_STUDIO_DATA: dataDir,
    CAPTION_STUDIO_FONTS: path.join(resources, app.isPackaged ? 'fonts' : path.join('vendor', 'fonts')) };
  // NVIDIA libraries are loaded by name, so their folder must be on PATH.
  const nvidia = path.join(resources, 'python', 'nvidia');
  if (fs.existsSync(nvidia)) {
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    env[key] = `${nvidia}${path.delimiter}${env[key] || ''}`;
  }
  const ffmpeg = path.join(resources, app.isPackaged ? 'ffmpeg' : path.join('vendor', 'ffmpeg'));
  if (fs.existsSync(ffmpeg)) env.CAPTION_STUDIO_FFMPEG = ffmpeg;
  const child = spawn(python, ['-u', path.join(resources, 'backend', 'server.py')], { env, windowsHide: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const log = fs.createWriteStream(path.join(dataDir, 'backend.log'));
  child.stderr.pipe(log);
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.event === 'progress') win?.webContents.send('progress', { ...message, id: pageIds.get(message.id) });
    else { pending.get(message.id)?.(message); pending.delete(message.id); }
  });
  const gone = () => {
    if (backend !== child) return;
    backend = null; // the next request starts a new one
    for (const resolve of pending.values()) resolve({ error: `The processing engine stopped. Details are in ${path.join(dataDir, 'backend.log')}` });
    pending.clear();
  };
  child.on('error', gone);
  child.on('exit', gone);
  child.stdin.on('error', gone);
  backend = child;
}

// The page numbers its requests; a reload restarts numbering, so ids are remapped.
const ids = new Map(); // page id -> backend id
const pageIds = new Map(); // backend id -> page id
function call(method, params, clientId) {
  if (!backend) startBackend();
  const id = ++internalId;
  ids.set(clientId, id);
  pageIds.set(id, clientId);
  return new Promise((resolve) => {
    pending.set(id, (message) => {
      ids.delete(clientId);
      pageIds.delete(id);
      resolve({ ...message, id: clientId });
    });
    backend.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
}

function remember(method, result) {
  if (!result) return;
  if (method === 'probe') allowed.add(result.path);
  if (method === 'projects.load') allowed.add(result.video.path);
  if (method === 'preview') result.fonts.forEach((f) => allowed.add(f));
  if (method === 'proxy') allowed.add(result);
}

ipcMain.handle('rpc', async (_e, method, params, clientId) => {
  const output = method === 'exportSrt' || method === 'render' ? params?.output : null;
  if (output && !approvedOutputs.has(output)) return { error: 'Choose where to save the file first.' };
  const reply = await call(method, params, clientId);
  if (!reply.error) remember(method, reply.result);
  return reply;
});
ipcMain.on('cancel', (_e, clientId) => {
  if (backend && ids.has(clientId)) backend.stdin.write(`${JSON.stringify({ method: 'cancel', params: { id: ids.get(clientId) } })}\n`);
});
ipcMain.handle('open-video', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Video', extensions: VIDEO_EXT }] });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('dropped', (_e, file) => (file && VIDEO_EXT.includes(path.extname(file).slice(1).toLowerCase()) ? file : null));
ipcMain.handle('save-file', async (_e, name, kind) => {
  const filters = kind === 'srt' ? [{ name: 'SubRip subtitles', extensions: ['srt'] }]
    : [{ name: 'MP4 video', extensions: ['mp4'] }, { name: 'MKV video', extensions: ['mkv'] }, { name: 'QuickTime video', extensions: ['mov'] }];
  const result = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('videos'), path.basename(name)), filters });
  if (result.canceled) return null;
  approvedOutputs.add(result.filePath);
  return result.filePath;
});
ipcMain.on('show-item', (_e, file) => { if (approvedOutputs.has(file)) shell.showItemInFolder(file); });

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 640, backgroundColor: '#0e0f14', show: !SMOKE,
    title: 'Caption Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Save the project before closing.
  let flushed = false;
  win.on('close', (e) => {
    if (flushed || SMOKE) return;
    e.preventDefault();
    const finish = () => { if (flushed) return; flushed = true; ipcMain.removeListener('flushed', finish); win.close(); };
    ipcMain.once('flushed', finish);
    win.webContents.send('flush');
    setTimeout(finish, 3000);
  });
  win.loadURL('app://bundle/index.html');
}

// Used by the build to prove the installed app really starts.
async function smokeTest() {
  const deadline = setTimeout(() => app.exit(2), 90000);
  try {
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    for (let i = 0; i < 60; i++) {
      if (await win.webContents.executeJavaScript("!!document.querySelector('.start')")) {
        clearTimeout(deadline);
        return app.exit(0);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  } catch (error) { console.error(error); }
  app.exit(1);
}

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle('app', handleApp);
    startBackend();
    createWindow();
    if (SMOKE) smokeTest();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('quit', () => backend?.stdin.end());
}
