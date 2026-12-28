const { contextBridge, ipcRenderer, webUtils } = require('electron');

const listen = (channel) => (callback) => {
  const handler = (_event, value) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('studio', {
  rpc: (method, params, id) => ipcRenderer.invoke('rpc', method, params, id),
  cancel: (id) => ipcRenderer.send('cancel', id),
  onProgress: listen('progress'),
  onFlush: (callback) => listen('flush')(async () => { await callback(); ipcRenderer.send('flushed'); }),
  openVideo: () => ipcRenderer.invoke('open-video'),
  saveFile: (name, kind) => ipcRenderer.invoke('save-file', name, kind),
  // Only a real dropped File has a path, so the page cannot invent one.
  pathFor: (file) => ipcRenderer.invoke('dropped', webUtils.getPathForFile(file)),
  mediaUrl: (path) => `app://bundle/media/${encodeURIComponent(path)}`,
  showItem: (path) => ipcRenderer.send('show-item', path),
});
