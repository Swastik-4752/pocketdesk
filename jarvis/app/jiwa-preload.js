const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pilot", {
  transcript: (fn) => ipcRenderer.on("jiwa:transcript", (_, text) => fn(text)),
  send: (op, data) => ipcRenderer.invoke("jiwa:action", op, data),
  tab: (fn) => ipcRenderer.on("jiwa:tab", (_, id) => fn(id)),
  watch: (fn) => ipcRenderer.on("jiwa:event", (_, data) => fn(data)),
});
