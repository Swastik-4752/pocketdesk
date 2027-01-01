// Jarvis's own mouse and keyboard on Windows. Input goes straight to the
// window Jarvis works in, so the person's pointer never moves and they can go
// on using another window. Windows has one real pointer, so the second one is
// a drawing (own-cursor.html) that shows where Jarvis is working.
const { setTimeout: delay } = require("node:timers/promises");

const WM = {
  activate: 0x06,
  keyDown: 0x100,
  keyUp: 0x101,
  char: 0x102,
  system: 0x112,
  move: 0x200,
  wheel: 0x20a,
};
const buttons = {
  left: { down: 0x201, up: 0x202, twice: 0x203, held: 1 },
  right: { down: 0x204, up: 0x205, twice: 0x206, held: 2 },
};
// Virtual key, scan code, and whether it is one of the extended keys.
const plainKeys = {
  enter: [13, 0x1c],
  tab: [9, 0x0f],
  space: [32, 0x39],
  escape: [27, 0x01],
  backspace: [8, 0x0e],
  delete: [46, 0x53, 1],
  left: [37, 0x4b, 1],
  right: [39, 0x4d, 1],
  up: [38, 0x48, 1],
  down: [40, 0x50, 1],
  home: [36, 0x47, 1],
  end: [35, 0x4f, 1],
  pageup: [33, 0x49, 1],
  pagedown: [34, 0x51, 1],
};
// Windows known to treat a posted click like a real one: browsers, apps built
// on them, and the classic text boxes and buttons. Others get the real mouse.
const accepts = (name) =>
  /^(?:Chrome_|Mozilla|Edit$|Button$|RichEdit|RICHEDIT|Scintilla$)/.test(name);
// The desktop and taskbar open other things. They are never worked in.
const shells = ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

const point = (x, y) => ((y & 0xffff) << 16) | (x & 0xffff);

function native() {
  const ffi = require("koffi");
  const user = ffi.load("user32.dll");
  ffi.struct("JarvisPoint", { x: "int", y: "int" });
  const className = user.func("int GetClassNameW(intptr_t, void *, int)");
  const owner = user.func(
    "uint32_t GetWindowThreadProcessId(intptr_t, _Out_ uint32_t *)",
  );
  const info = user.func("int GetGUIThreadInfo(uint32_t, void *)");
  const toClient = user.func("int ScreenToClient(intptr_t, _Inout_ JarvisPoint *)");
  const send = user.func(
    "intptr_t SendMessageTimeoutW(intptr_t, uint32_t, intptr_t, intptr_t, uint32_t, uint32_t, _Out_ intptr_t *)",
  );
  const under = user.func("intptr_t WindowFromPoint(JarvisPoint)");
  const ancestor = user.func("intptr_t GetAncestor(intptr_t, uint32_t)");
  const front = user.func("intptr_t GetForegroundWindow()");
  const isWindow = user.func("int IsWindow(intptr_t)");
  const visible = user.func("int IsWindowVisible(intptr_t)");
  const iconic = user.func("int IsIconic(intptr_t)");
  const child = user.func("int IsChild(intptr_t, intptr_t)");
  const post = user.func("int PostMessageW(intptr_t, uint32_t, intptr_t, intptr_t)");
  const raise = user.func("int SetForegroundWindow(intptr_t)");
  const attach = user.func("int AttachThreadInput(uint32_t, uint32_t, int)");
  const thread = ffi.load("kernel32.dll").func("uint32_t GetCurrentThreadId()");
  const text = user.func("int GetWindowTextW(intptr_t, void *, int)");
  const rect = user.func("int GetWindowRect(intptr_t, void *)");
  const held = user.func("int16_t GetAsyncKeyState(int)");
  const pidOf = (h) => {
    const pid = [0];
    owner(h, pid);
    return pid[0];
  };
  return {
    front: () => Number(front()),
    under: (p) => Number(under(p)),
    root: (h) => Number(ancestor(h, 2)),
    usable: (h) => !!(h && isWindow(h) && visible(h) && !iconic(h)),
    name: (h) => {
      const buffer = Buffer.alloc(512);
      return buffer.toString("utf16le", 0, 2 * className(h, buffer, 256));
    },
    title: (h) => {
      const buffer = Buffer.alloc(1024);
      return buffer.toString("utf16le", 0, 2 * text(h, buffer, 512));
    },
    pid: pidOf,
    client: (h, p) => {
      const at = { x: p.x, y: p.y };
      toClient(h, at);
      return at;
    },
    // Which part of a window is there: 1 is its content, 20 its close button.
    part: (h, p) => {
      const out = [0];
      return send(h, 0x84, 0, point(p.x, p.y), 2, 200, out) ? Number(out[0]) : 0;
    },
    focused: (h) => {
      const buffer = Buffer.alloc(72);
      buffer.writeUInt32LE(72);
      if (!info(owner(h, [0]), buffer)) return 0;
      const focus = Number(buffer.readBigUInt64LE(16));
      return focus && (focus === h || child(h, focus)) ? focus : 0;
    },
    post: (h, message, w, l) => !!post(h, message, w, l),
    // Windows refuses this to an app in the background, unless it shares the
    // input of the window that is in front. Only for this one call.
    raise: (h) => {
      if (raise(h)) return;
      const mine = thread();
      const other = owner(Number(front()), [0]);
      const joined = other && other !== mine && attach(mine, other, 1);
      try {
        raise(h);
      } finally {
        if (joined) attach(mine, other, 0);
      }
    },
    covers: (h, p) => {
      const box = Buffer.alloc(16);
      if (!rect(h, box)) return true;
      const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => box.readInt32LE(at));
      return p.x >= left && p.x < right && p.y >= top && p.y < bottom;
    },
    mouseHeld: () => [1, 2, 4].some((button) => held(button) < 0),
  };
}

class OwnCursor {
  constructor({ api, self = process.pid, now = () => performance.now() } = {}) {
    this.api = api || native();
    this.self = self;
    this.now = now;
    // Windows where a posted click did nothing. They get the real mouse.
    this.stubborn = new Set();
    this.reset();
  }
  reset() {
    // True after a click that was not sent: the words meant for that place
    // must not land in whatever window happens to be in front.
    this.lost = false;
    this.rest();
    this.window = 0;
    this.child = 0;
    this.used = 0;
  }
  // New words can be about the window the person has in front now. Words in
  // the middle of a task, or a voice on the television, change nothing.
  newRequest() {
    if (this.now() - this.used > 10_000) this.reset();
  }
  // The window Jarvis works in, or the one in front when it has none.
  target() {
    const { api } = this;
    const front = api.front();
    if (this.window && this.now() - this.used > 90_000) this.reset();
    if (!api.usable(this.window)) this.reset();
    // A dialog of the same app opened on top.
    if (front && this.window && front !== this.window && api.pid(front) === api.pid(this.window))
      this.work(front);
    return this.window || front;
  }
  work(window) {
    const { api } = this;
    if (window !== this.window) {
      this.child = 0;
      this.rest();
    }
    this.lost = false;
    const ok =
      window && api.pid(window) !== this.self && !shells.includes(api.name(window));
    this.window = ok ? window : 0;
    this.used = this.now();
  }
  at(p) {
    return this.api.root(this.api.under(p));
  }
  aimAt(p) {
    const window = this.at(p);
    this.work(window);
    return window;
  }
  switching(p) {
    return [this.api.front(), p ? this.at(p) : 0].some((h) =>
      /^(?:XamlExplorerHostIslandWindow|MultitaskingViewFrame|TaskSwitcherWnd)$/.test(
        this.api.name(h),
      ),
    );
  }
  // Something Jarvis did opened another window, so it goes on there. A window
  // the person clicked themselves stays theirs.
  async follow(run) {
    const { api } = this;
    const before = api.front();
    let theirs = false;
    const watch = setInterval(() => (theirs ||= api.mouseHeld()), 15);
    try {
      return await run();
    } finally {
      clearInterval(watch);
      const front = api.front();
      if (!theirs && front && front !== before) this.work(front);
    }
  }
  // False means the window needs the real mouse.
  async click(p, button = "left", count = 1) {
    const { api } = this;
    const h = api.under(p);
    const root = h && api.root(h);
    if (!root || api.pid(root) === this.self) return false;
    if (this.stubborn.has(root) || !accepts(api.name(h))) return false;
    if (h === root) {
      const part = api.part(root, p);
      if (part === 20 && button === "left") return api.post(root, WM.system, 0xf060, 0);
      if (part !== 1) return false;
    }
    const at = api.client(h, p);
    const where = point(at.x, at.y);
    const b = buttons[button];
    const theirs = api.front();
    this.work(root);
    await this.wake(root);
    if (!api.post(h, WM.move, 0, where)) return false;
    for (let i = 0; i < count; i++) {
      api.post(h, i ? b.twice : b.down, b.held, where);
      await delay(20);
      api.post(h, b.up, 0, where);
    }
    this.child = h;
    await this.giveBack(theirs, root, p);
    return true;
  }
  // A browser takes keys only while it believes it is the active window. Tell
  // it so, without taking the keyboard from the window the person is in.
  async wake(root = this.target()) {
    const { api } = this;
    if (!root || api.front() === root || this.awake === root) return;
    if (!/^(?:Chrome_|Mozilla)/.test(api.name(root))) return;
    this.rest();
    if (!api.post(root, WM.activate, 1, 0)) return;
    this.awake = root;
    await delay(60);
  }
  rest() {
    const { api, awake } = this;
    this.awake = 0;
    if (awake && api.usable(awake) && api.front() !== awake)
      api.post(awake, WM.activate, 0, 0);
  }
  // A browser comes to the front when it is clicked. The person's window gets
  // the keyboard back, unless it would cover the place Jarvis works in.
  async giveBack(theirs, root, p) {
    const { api } = this;
    if (!theirs || theirs === root || !api.usable(theirs)) return;
    if (api.pid(theirs) === api.pid(root) || shells.includes(api.name(theirs))) return;
    if (api.covers(theirs, p)) return;
    for (let i = 0; i < 12; i++) {
      if (api.front() === root) {
        api.raise(theirs);
        // That told the window it is no longer active.
        this.awake = 0;
      }
      await delay(15);
    }
  }
  hover(p) {
    const { api } = this;
    const h = api.under(p);
    if (!h || !accepts(api.name(h))) return false;
    const at = api.client(h, p);
    return api.post(h, WM.move, 0, point(at.x, at.y));
  }
  wheel(p, dy) {
    const { api } = this;
    const h = api.under(p);
    if (!h || !accepts(api.name(h))) return false;
    const by = Math.max(-32000, Math.min(32000, Math.round(-dy)));
    // The wheel is the one message that takes screen coordinates.
    return api.post(h, WM.wheel, by << 16, point(p.x, p.y));
  }
  keyboard() {
    const { api } = this;
    const root = this.target();
    if (!root) return 0;
    const h =
      api.focused(root) || (api.usable(this.child) ? this.child : 0) || root;
    return accepts(api.name(h)) ? h : 0;
  }
  type(character) {
    const h = this.keyboard();
    if (!h) return false;
    for (let i = 0; i < character.length; i++)
      if (!this.api.post(h, WM.char, character.charCodeAt(i), 1)) return false;
    return true;
  }
  // Only keys without Ctrl, Alt, Shift or Win. An app reads those from the
  // real keyboard.
  press(name) {
    const key = plainKeys[String(name).trim().toLowerCase()];
    const h = key && this.keyboard();
    if (!h) return false;
    const [code, scan, extended = 0] = key;
    const flags = 1 | (scan << 16) | (extended << 24);
    return (
      this.api.post(h, WM.keyDown, code, flags) &&
      this.api.post(h, WM.keyUp, code, flags | 0xc0000000)
    );
  }
  // Real keys go to the window in front, so Jarvis's window must be there.
  async raise() {
    const { api } = this;
    const window = this.target();
    if (!window || api.front() === window) return true;
    api.raise(window);
    for (let i = 0; i < 8 && api.front() !== window; i++) await delay(40);
    return api.front() === window;
  }
}

module.exports = { OwnCursor };
