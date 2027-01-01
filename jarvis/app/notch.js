const path = require("path");
const { BrowserWindow, screen, ipcMain } = require("electron");

const place = require("./notch-place");
const { w: WIN_W, h: WIN_H } = place.WIN;

class DynamicNotch {
  constructor({ onAsk, onAction, getPosition, setPosition }) {
    this.onAsk = onAsk;
    this.onAction = onAction;
    this.getPosition = getPosition || (() => null);
    this.setPosition = setPosition || (() => {});
    this.win = null;
    this.ready = false;
    this.glide = null;
    this.dragOrigin = null;
    this.side = { h: "center", v: "top" };
    this.state = {
      mode: "idle",
      status: "",
      userSaid: "",
      reply: "",
      providerLabel: "Jarvis",
      combo: [],
      comboEnabled: false,
      history: [],
      memory: [],
      media: null,
      art: null,
      lyrics: null,
      lyricsBusy: false,
      lyricsOffset: 0,
      autoSync: true,
      subtitlesOn: false,
      speech: "",
      lyricLine: -1, // of lyrics without times, once a caption fits a line
      lyricLineAt: 0,
      googleCaptions: false,
      eqPreset: "balanced",
      news: [],
      newsCategory: "ai",
      newsStatus: "",
      notice: null,
      mediaStatus: "",
      voiceStatus: "off",
      dashboardVisible: true,
      pc: null,
      toast: null,
    };
  }

  // The screen that the middle of this notch is on.
  screenOf(rect) {
    return screen.getDisplayNearestPoint({
      x: Math.round(rect.x + rect.w / 2),
      y: Math.round(rect.y + rect.h / 2),
    });
  }

  placeWindow() {
    if (!this.win || this.win.isDestroyed()) return;
    const saved = place.upgrade(this.getPosition());
    const at = saved
      ? place.fit(saved, screen.getDisplayNearestPoint({ x: Math.round(saved.x), y: Math.round(saved.y) }).bounds)
      : place.home(screen.getPrimaryDisplay().bounds);
    this.attach(at);
    this.win.setBounds({ ...place.windowAt(at), width: WIN_W, height: WIN_H });
  }

  // Which edges of its window the notch holds on to.
  attach({ h, v }) {
    this.side = { h, v };
    if (this.ready) this.win.webContents.send("notch:side", this.side);
  }

  // From where it is now to a new place, without a jump.
  moveTo(at, rect) {
    if (at.h !== this.side.h || at.v !== this.side.v) {
      this.attach(at);
      const here = {
        ...at,
        x: at.h === "left" ? rect.x : at.h === "right" ? rect.x + rect.w : rect.x + rect.w / 2,
        y: at.v === "bottom" ? rect.y + rect.h : rect.y,
      };
      this.win.setBounds({ ...place.windowAt(here), width: WIN_W, height: WIN_H });
    }
    this.glideTo(place.windowAt(at), 220);
  }

  glideTo({ x, y }, ms = 300) {
    if (!this.win || this.win.isDestroyed()) return;
    clearInterval(this.glide);
    const [sx, sy] = this.win.getPosition();
    const t0 = Date.now();
    this.glide = setInterval(() => {
      if (!this.win || this.win.isDestroyed()) {
        clearInterval(this.glide);
        return;
      }
      const t = Math.min(1, (Date.now() - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      this.win.setBounds({
        x: Math.round(sx + (x - sx) * e),
        y: Math.round(sy + (y - sy) * e),
        width: WIN_W,
        height: WIN_H,
      });
      if (t >= 1) {
        clearInterval(this.glide);
        this.glide = null;
      }
    }, 16);
  }

  goHome(size = { w: 290, h: 34 }) {
    const [x, y] = this.win.getPosition();
    this.setPosition(null);
    this.moveTo(place.home(screen.getPrimaryDisplay().bounds), place.notchAt({ x, y }, this.side, size));
  }

  start() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const win = (this.win = new BrowserWindow({
      width: WIN_W,
      height: WIN_H,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      focusable: true,
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "notch-preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    }));

    this.placeWindow();
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });
    try {
      win.setContentProtection(true);
    } catch {}
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("console-message", ({ level, message }) => {
      if (level === "warning" || level === "error")
        console.error("[notch-ui]", message);
    });
    win.webContents.on("did-finish-load", () => {
      this.ready = true;
      this.placeWindow();
      win.setAlwaysOnTop(true, "screen-saver");
      if (this.shown !== false) win.showInactive();
      win.moveTop();
      win.webContents.send("notch:state", this.state);
    });
    win.loadFile(path.join(__dirname, "notch.html"));

    const mine = (e) => this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;

    ipcMain.on("notch:mouse", (e, over) => {
      if (!mine(e)) return;
      this.win.setIgnoreMouseEvents(!over, { forward: true });
    });

    ipcMain.on("notch:ask", (e, text) => {
      if (!mine(e)) return;
      if (this.onAsk) this.onAsk(String(text || "").trim());
    });

    ipcMain.on("notch:action", (e, name, payload) => {
      if (!mine(e)) return;
      if (name === "home") return this.goHome();
      if (this.onAction) this.onAction(name, payload);
    });

    ipcMain.on("notch:drag-start", (e) => {
      if (!mine(e)) return;
      clearInterval(this.glide);
      this.glide = null;
      const [x, y] = this.win.getPosition();
      this.dragOrigin = { x, y, size: { w: 290, h: 34 } };
    });

    ipcMain.on("notch:drag-move", (e, dx, dy, pill) => {
      if (!mine(e) || !this.dragOrigin) return;
      if (pill?.w > 0 && pill?.h > 0) this.dragOrigin.size = { w: pill.w, h: pill.h };
      const { x, y, size } = this.dragOrigin;
      const wanted = place.notchAt({ x: x + dx, y: y + dy }, this.side, size);
      const kept = place.keepOn(wanted, this.screenOf(wanted).bounds);
      this.win.setBounds({
        x: Math.round(x + dx + kept.x - wanted.x),
        y: Math.round(y + dy + kept.y - wanted.y),
        width: WIN_W,
        height: WIN_H,
      });
    });

    ipcMain.on("notch:drag-end", (e) => {
      if (!mine(e) || !this.dragOrigin) return;
      const { size } = this.dragOrigin;
      this.dragOrigin = null;
      const [wx, wy] = this.win.getPosition();
      const rect = place.notchAt({ x: wx, y: wy }, this.side, size);
      const display = this.screenOf(rect);
      const b = display.bounds;
      if (
        display.id === screen.getPrimaryDisplay().id &&
        Math.abs(rect.x + rect.w / 2 - (b.x + b.width / 2)) < 48 &&
        rect.y - b.y < 40
      )
        return this.goHome(size);
      const next = place.placeFor(rect, b, display.workArea);
      this.setPosition(next);
      this.moveTo(next, rect);
    });

    ipcMain.on("notch:go-home", (e) => mine(e) && this.goHome());

    screen.on("display-metrics-changed", () => this.placeWindow());
    screen.on("display-added", () => this.placeWindow());
    screen.on("display-removed", () => this.placeWindow());
    return win;
  }

  update(patch) {
    // Album art and lyrics are large. Send only what is different.
    const changed = {};
    for (const [key, value] of Object.entries(patch)) {
      const before = this.state[key];
      if (before === value) continue;
      if (
        value &&
        typeof value === "object" &&
        JSON.stringify(before) === JSON.stringify(value)
      )
        continue;
      changed[key] = value;
    }
    if (!Object.keys(changed).length) return;
    this.state = { ...this.state, ...changed };
    if (changed.toast || (changed.mode && changed.mode !== "idle")) this.peekNow();
    if (this.ready && this.win && !this.win.isDestroyed()) {
      this.win.webContents.send("notch:state", changed);
    }
  }

  toast(title, text, kind = "done") {
    this.update({ toast: { title, text, kind, at: Date.now() } });
  }

  // The notch rarely has the keyboard, so Ctrl is watched for it.
  ghost(down) {
    if (this.ready && this.win && !this.win.isDestroyed())
      this.win.webContents.send("notch:ghost", !!down);
  }

  level(value) {
    if (this.ready && this.win && !this.win.isDestroyed()) {
      this.win.webContents.send("notch:level", value);
    }
  }

  levels(arr) {
    if (this.ready && this.win && !this.win.isDestroyed()) {
      this.win.webContents.send("notch:levels", arr);
    }
  }

  // The keyboard goes to the notch, ready to type a request.
  open() {
    if (!this.ready || !this.win || this.win.isDestroyed()) return false;
    this.closed = false;
    clearTimeout(this.peek);
    this.shown = true;
    this.win.show();
    this.win.focus();
    this.win.setIgnoreMouseEvents(false);
    this.win.webContents.send("notch:open");
    return true;
  }
  // Put away with its own button. It comes back with its shortcut, the tray or
  // the app, and for a moment whenever Jarvis has something to show.
  setClosed(closed) {
    this.closed = closed;
    clearTimeout(this.peek);
    this.setShown(!closed);
  }
  peekNow() {
    if (!this.closed) return;
    clearTimeout(this.peek);
    if (!this.win?.isVisible()) this.setShown(true, true);
    const away = () => {
      if (!this.closed) return;
      if (this.state.mode !== "idle" || this.win?.isFocused())
        return (this.peek = setTimeout(away, 2000));
      this.setShown(false);
    };
    this.peek = setTimeout(away, 6000);
  }
  setShown(shown, peeking = false) {
    if (!this.win || this.win.isDestroyed()) return;
    if (shown && this.closed && !peeking) return;
    this.shown = shown;
    if (!shown) this.win.hide();
    else if (this.ready) {
      this.win.showInactive();
      this.win.setAlwaysOnTop(true, "screen-saver");
    }
  }

  close() {
    clearInterval(this.glide);
    if (this.win && !this.win.isDestroyed()) this.win.close();
    this.win = null;
    this.ready = false;
  }
}

module.exports = { DynamicNotch };
