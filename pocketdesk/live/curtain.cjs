// Private mode: the laptop's own screen is black and its own keyboard and mouse do nothing, while the phone still
// sees and controls everything. The black windows are left out of screen captures, so only people at the laptop see them.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const VK_L = 0x4c;
const WIN_KEYS = [0x5b, 0x5c];
const HINT = 'Private mode is on. Press Windows + L to sign in.';
const PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(`<body style="margin:0;height:100vh;background:#000;cursor:none;display:grid;place-items:center;font:18px 'Segoe UI',sans-serif;color:#000">${HINT}</body>`)}`;

/**
 * Decides about one key or mouse event of the laptop. `sent` marks events made by programs (the phone, Jarvis): they pass.
 * Releases always pass, so no key stays stuck down. Windows + L still works at the laptop, as the way back in.
 */
class Gate {
  constructor() {
    this.win = false;
  }

  key(vk, up, sent) {
    if (sent) return 'pass';
    if (WIN_KEYS.includes(vk)) this.win = !up;
    if (up) return 'pass';
    return vk === VK_L && this.win ? 'lock' : 'block';
  }

  mouse(up, sent) {
    return sent || up ? 'pass' : 'block';
  }
}

function hooks(koffi, onKey, onLock, counts) {
  const user32 = koffi.load('user32.dll');
  const proc = koffi.pointer(koffi.proto('intptr_t __stdcall PdHookProc(int, uintptr_t, void *)'));
  const set = user32.func('SetWindowsHookExW', 'void *', ['int', proc, 'void *', 'uint32_t']);
  const unset = user32.func('int UnhookWindowsHookEx(void *)');
  const next = user32.func('intptr_t CallNextHookEx(void *, int, uintptr_t, void *)');
  const mod = koffi.load('kernel32.dll').func('void * GetModuleHandleW(void *)')(null);
  let gate = new Gate();
  const guard = (decide) => koffi.register((code, wp, lp) => {
    let act = 'pass';
    try {
      if (code >= 0) act = decide(Number(wp), lp);
    } catch { /* never hold up the keyboard */ }
    if (code >= 0) counts[act === 'pass' ? 'passed' : 'blocked']++;
    if (act === 'pass') return next(null, code, wp, lp);
    setImmediate(act === 'lock' ? onLock : onKey);
    return 1;
  }, proc);
  const keyboard = guard((_wp, lp) => {
    const [vk, , flags] = koffi.decode(lp, 'uint32_t', 3);
    return gate.key(vk, !!(flags & 0x80), !!(flags & 0x10));
  });
  const mouse = guard((wp, lp) => gate.mouse([0x202, 0x205, 0x208, 0x20c].includes(wp), !!(koffi.decode(lp, 12, 'uint32_t') & 1)));
  let set_ = [];
  const off = () => {
    set_.forEach((h) => unset(h));
    set_ = [];
  };
  return {
    on() {
      off();
      gate = new Gate();
      set_ = [set(13, keyboard, mod, 0), set(14, mouse, mod, 0)];
      if (set_.every(Boolean)) return;
      set_ = set_.filter(Boolean);
      off();
      throw new Error('Windows did not allow blocking the keyboard');
    },
    off,
  };
}

/** The mouse pointer is drawn above every window, so it is swapped for an empty one. show() loads the person's own pointers again. */
function pointer(koffi) {
  const user32 = koffi.load('user32.dll');
  const create = user32.func('void * CreateCursor(void *, int, int, int, int, const void *, const void *)');
  const replace = user32.func('int SetSystemCursor(void *, uint32_t)');
  const params = user32.func('int SystemParametersInfoW(uint32_t, uint32_t, void *, uint32_t)');
  const SHAPES = [32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651];
  const clear = Buffer.alloc(128, 0xff);
  const none = Buffer.alloc(128);
  return {
    hide: () => SHAPES.forEach((id) => replace(create(null, 0, 0, 32, 32, clear, none), id)),
    show: () => params(0x57, 0, null, 0), // SPI_SETCURSORS
  };
}

/** Screen brightness, kept in a file so it comes back even after a crash. Laptops without this setting are left alone. */
function brightness(file) {
  const ps = (script) => new Promise((done) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000 }, (e, out) => done(e ? null : String(out).trim())));
  // sets it and looks whether it stayed: some laptops ignore a change that comes too soon after another
  const put = (n) => ps(`foreach ($i in 1..4) { Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]0;Brightness=[byte]${n}} | Out-Null; Start-Sleep -Milliseconds 400; if ((Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness -eq ${n}) { 'ok'; break } }`);
  return {
    async dim() {
      const now = await ps('(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1).CurrentBrightness');
      if (!/^\d{1,3}$/.test(now || '')) return;
      if (!fs.existsSync(file)) fs.writeFileSync(file, now);
      await put(0);
    },
    async restore() {
      let n;
      try {
        n = Number(fs.readFileSync(file, 'utf8'));
      } catch {
        return;
      }
      if (!(n >= 0 && n <= 100) || (await put(n)) === 'ok') fs.rmSync(file, { force: true });
    },
  };
}

class Curtain {
  constructor({ BrowserWindow, screen, koffi, dir, lock, isLocked, onLift }) {
    Object.assign(this, { BrowserWindow, screen, lock, isLocked, onLift });
    this.light = brightness(path.join(dir, 'brightness.txt'));
    this.pointer = pointer(koffi);
    this.pointer.show(); // left hidden by a crash
    this.counts = { passed: 0, blocked: 0 };
    this.hooks = hooks(koffi, () => this.hint(), () => lock(), this.counts);
    this.affinity = koffi.load('user32.dll').func('int GetWindowDisplayAffinity(void *, void *)');
    this.handle = (w) => koffi.decode(w.getNativeWindowHandle(), 'void *');
    this.covers = [];
    this.on = false;
    this.lighting = this.light.restore(); // left dark by a crash
  }

  /** The black comes from the page: over a window that is solid by itself, the taskbar and Start ignore clicks. */
  async cover() {
    const old = this.covers;
    const fresh = this.screen.getAllDisplays().map(({ bounds }) => {
      const w = new this.BrowserWindow({ ...bounds, show: false, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, roundedCorners: false, transparent: true, webPreferences: { sandbox: true, backgroundThrottling: false } });
      w.setContentProtection(true);
      w.setIgnoreMouseEvents(true);
      w.setAlwaysOnTop(true, 'screen-saver');
      w.webContents.on('render-process-gone', () => this.on && this.covers.includes(w) && this.lock()); // no longer black
      return { w, bounds };
    });
    try {
      await Promise.all(fresh.map(({ w }) => w.loadURL(PAGE)));
      for (const { w, bounds } of fresh) {
        w.showInactive();
        w.setBounds(bounds);
      }
    } catch (e) {
      fresh.forEach(({ w }) => w.destroy());
      throw e;
    }
    this.covers = fresh.map(({ w }) => w);
    old.forEach((w) => w.destroy());
    // it must be black for people but invisible for the phone; anything else is worse than no private mode
    for (const w of this.covers) {
      const b = Buffer.alloc(4);
      if (!this.affinity(this.handle(w), b) || b.readUInt32LE(0) !== 0x11) throw new Error('This Windows cannot hide the screen from people only');
    }
  }

  start() {
    this.starting ||= this.begin().finally(() => (this.starting = null));
    return this.starting;
  }

  async begin() {
    if (this.on) return;
    if (this.isLocked()) throw new Error('Windows is locked');
    try {
      await this.cover();
      if (this.isLocked()) throw new Error('Windows is locked');
      this.hooks.on();
      this.pointer.hide();
    } catch (e) {
      this.clear();
      throw e;
    }
    this.on = true;
    this.lighting = this.lighting.then(() => this.on && this.light.dim());
    let n = 0;
    this.timer = setInterval(() => {
      if (this.isLocked()) return this.lift();
      this.covers.forEach((w) => w.moveTop());
      if (++n % 20 === 0) this.hooks.on(); // Windows drops a hook that was once too slow
    }, 500);
  }

  /** Shows the way back in for a moment to whoever presses a key at the laptop. */
  hint() {
    const color = (c) => this.covers.forEach((w) => w.webContents.executeJavaScript(`document.body.style.color='${c}'`).catch(() => {}));
    if (!this.on || this.hinting) return;
    color('#777');
    this.hinting = setTimeout(() => {
      this.hinting = null;
      color('#000');
    }, 4000);
  }

  clear() {
    clearInterval(this.timer);
    this.hooks.off();
    this.pointer.show();
    this.covers.forEach((w) => w.destroy());
    this.covers = [];
  }

  /** Shows the screen again. */
  lift() {
    if (!this.on) return;
    this.on = false;
    this.clear();
    this.lighting = this.lighting.then(() => this.light.restore());
    this.onLift();
  }

  /** Locks Windows first, so nobody at the laptop gets to see the desktop. False when Windows did not lock. */
  async lockAndLift() {
    this.lock();
    for (let i = 0; i < 40 && !this.isLocked(); i++) await new Promise((r) => setTimeout(r, 100));
    if (!this.isLocked()) return false;
    this.lift();
    return true;
  }

  async changed() {
    if (!this.on) return;
    await this.cover();
    if (!this.on) this.clear(); // ended meanwhile
  }
}

module.exports = { Curtain, Gate, brightness };
