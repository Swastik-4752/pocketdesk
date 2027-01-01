const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jarvisNotch", {
  onState: (fn) => ipcRenderer.on("notch:state", (_, data) => fn(data)),
  onLevel: (fn) => ipcRenderer.on("notch:level", (_, level) => fn(level)),
  onLevels: (fn) => ipcRenderer.on("notch:levels", (_, levels) => fn(levels)),
  onGhost: (fn) => ipcRenderer.on("notch:ghost", (_, down) => fn(down)),
  onOpen: (fn) => ipcRenderer.on("notch:open", () => fn()),
  onSide: (fn) => ipcRenderer.on("notch:side", (_, side) => fn(side)),
  mouse: (over) => ipcRenderer.send("notch:mouse", !!over),
  ask: (text) => ipcRenderer.send("notch:ask", text),
  action: (name, payload) => ipcRenderer.send("notch:action", name, payload),
  dragStart: () => ipcRenderer.send("notch:drag-start"),
  dragMove: (dx, dy, pill) => ipcRenderer.send("notch:drag-move", dx, dy, pill),
  dragEnd: () => ipcRenderer.send("notch:drag-end"),
  goHome: () => ipcRenderer.send("notch:go-home"),
});
