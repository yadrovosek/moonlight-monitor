const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('monitor', {
  getState: () => ipcRenderer.invoke('widget:state'),
  pin: () => ipcRenderer.invoke('widget:pin'),
  monitor: () => ipcRenderer.invoke('widget:monitor'),
  hide: () => ipcRenderer.invoke('widget:hide'),
  settings: () => ipcRenderer.invoke('widget:settings'),
  onState: (callback) => ipcRenderer.on('widget:state', (_event, state) => callback(state)),
  onSample: (callback) => ipcRenderer.on('widget:sample', (_event, sample) => callback(sample))
});
