const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desk', { input: (m) => ipcRenderer.send('input', m) });
