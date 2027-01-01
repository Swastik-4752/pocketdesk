// The open windows, for the list on the phone. It switches without opening Windows' own switcher.
const MAX = 40;

function windowList(koffi) {
  const user32 = koffi.load('user32.dll');
  const f = (sig) => user32.func(sig);
  const top = f('intptr_t GetTopWindow(intptr_t)');
  const near = f('intptr_t GetWindow(intptr_t, uint32_t)');
  const visible = f('int IsWindowVisible(intptr_t)');
  const small = f('int IsIconic(intptr_t)');
  const style = f('int GetWindowLongW(intptr_t, int)');
  const text = f('int GetWindowTextW(intptr_t, void *, int)');
  const className = f('int GetClassNameW(intptr_t, void *, int)');
  const owner = f('uint32_t GetWindowThreadProcessId(intptr_t, void *)');
  const front = f('intptr_t GetForegroundWindow()');
  const show = f('int ShowWindow(intptr_t, int)');
  const focus = f('int SetForegroundWindow(intptr_t)');
  const switchTo = f('void SwitchToThisWindow(intptr_t, int)');
  const attribute = koffi.load('dwmapi.dll').func('int DwmGetWindowAttribute(intptr_t, uint32_t, void *, uint32_t)');
  const str = (fn, h) => {
    const b = Buffer.alloc(1024);
    return b.toString('utf16le', 0, fn(h, b, 512) * 2);
  };
  const cloaked = (h) => { // on another desktop, or a sleeping store app
    const b = Buffer.alloc(4);
    return attribute(h, 14, b, 4) === 0 && b.readUInt32LE(0) !== 0;
  };
  const mine = (h) => {
    const b = Buffer.alloc(4);
    owner(h, b);
    return b.readUInt32LE(0) === process.pid;
  };

  const kernel32 = koffi.load('kernel32.dll');
  const advapi32 = koffi.load('advapi32.dll');
  const openProcess = kernel32.func('intptr_t OpenProcess(uint32_t, int, uint32_t)');
  const close = kernel32.func('int CloseHandle(intptr_t)');
  const openToken = advapi32.func('int OpenProcessToken(intptr_t, uint32_t, void *)');
  const tokenInfo = advapi32.func('int GetTokenInformation(intptr_t, int, void *, uint32_t, void *)');
  /** How much a program may do in Windows' eyes: 0x2000 is normal, 0x3000 administrator. 0 when it cannot be read. */
  function level(pid) {
    const p = openProcess(0x1000, 0, pid);
    if (!p) return 0;
    try {
      const t = Buffer.alloc(8);
      if (!openToken(p, 8, t)) return 0;
      const token = Number(t.readBigInt64LE(0));
      const info = Buffer.alloc(128);
      const ok = tokenInfo(token, 25, info, 128, Buffer.alloc(4));
      close(token);
      // the structure (16 bytes) is followed by the SID it points to: revision, count, authority, then the level
      return ok ? info.readUInt32LE(16 + 8 + 4 * (info[17] - 1)) : 0;
    } finally {
      close(p);
    }
  }
  const own = level(process.pid);
  /** Windows refuses our mouse and keyboard while such a window is in front. */
  const above = (h) => {
    const b = Buffer.alloc(4);
    owner(h, b);
    return own > 0 && level(b.readUInt32LE(0)) > own;
  };

  /** Frontmost first: the same windows Alt+Tab would show. */
  function list() {
    const out = [];
    const now = front();
    for (let h = top(0); h && out.length < MAX; h = near(h, 2)) {
      if (!visible(h) || near(h, 4) || style(h, -20) & 0x80 || cloaked(h) || mine(h) || ['Progman', 'WorkerW'].includes(str(className, h))) continue;
      const title = str(text, h).trim();
      if (title) out.push({ id: h, title: title.slice(0, 200), front: h === now, small: !!small(h), admin: above(h) });
    }
    return out;
  }
  async function open(id) {
    if (!list().some((w) => w.id === id)) throw new Error('That window is closed');
    await bring(id);
  }
  const post = f('int PostMessageW(intptr_t, uint32_t, uintptr_t, intptr_t)');
  const find = f('intptr_t FindWindowW(const void *, const void *)');
  const named = (name) => find(Buffer.from(`${name}\0`, 'utf16le'), null);
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (ok, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await pause(25)) if (ok()) return true;
    return ok();
  };
  const showDesktop = () => post(named('Shell_TrayWnd'), 0x111, 407, 0); // what the desktop button of the taskbar does
  const minimiseAll = () => post(named('Shell_TrayWnd'), 0x111, 419, 0);
  /** Windows often refuses to let a program change the window in front, so this goes from the quick way to the sure one. */
  async function bring(id) {
    const there = () => front() === id;
    const raise = () => {
      if (small(id)) show(id, 9);
      switchTo(id, 1);
      focus(id);
    };
    raise();
    if (await until(there, 200)) return;
    show(id, 6);
    await pause(80);
    raise();
    if (await until(there, 300)) return;
    const stuckOn = front();
    showDesktop();
    await until(() => front() !== stuckOn, 800);
    raise();
    if (!(await until(there, 500))) throw new Error('Windows did not switch to it');
  }
  const exists = f('int IsWindow(intptr_t)');
  let before = 0; // the last window in front that we may control
  /**
   * True while a window that we may not control is in front. When it only came up because the one before it was closed
   * or minimised, the next normal window (or the desktop) is brought forward and it stays false.
   */
  async function stuck() {
    const now = front();
    if (!now) return false;
    if (!above(now)) {
      before = now;
      return false;
    }
    if (!before || (exists(before) && visible(before) && !small(before))) return true; // opened on purpose
    before = 0;
    const next = list().find((w) => !w.admin && !w.small && !(style(w.id, -20) & 0x8)); // not the always-on-top ones
    if (next) await bring(next.id).catch(() => {});
    else {
      minimiseAll(); // not showDesktop: that is a switch, and would undo a desktop that is shown already
      await until(() => front() !== now, 800);
    }
    return above(front());
  }
  return { list, open, stuck };
}

module.exports = { windowList };
