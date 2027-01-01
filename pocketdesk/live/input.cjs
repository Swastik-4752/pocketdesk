// Turns checked messages from the phone into Windows mouse and keyboard input.
// Coordinates are 0..1 of the primary screen, which is the one being shown.
const KEYS = {
  enter: 13, tab: 9, space: 32, escape: 27, backspace: 8, delete: 46, insert: 45, left: 37, up: 38, right: 39, down: 40,
  home: 36, end: 35, pageup: 33, pagedown: 34, ctrl: 17, shift: 16, alt: 18, win: 91, printscreen: 44, menu: 93,
  '-': 189, '=': 187, ',': 188, '.': 190, '/': 191, '[': 219, ']': 221, ';': 186, "'": 222, '`': 192, '\\': 220,
};
for (let i = 0; i < 26; i++) KEYS[String.fromCharCode(97 + i)] = 65 + i;
for (let i = 0; i < 10; i++) KEYS[i] = 48 + i;
for (let i = 1; i <= 12; i++) KEYS[`f${i}`] = 111 + i;
const EXTENDED = new Set([33, 34, 35, 36, 37, 38, 39, 40, 44, 45, 46, 91, 93]);
const MODS = ['ctrl', 'shift', 'alt', 'win'];
const BUTTONS = { left: [0x2, 0x4], right: [0x8, 0x10], middle: [0x20, 0x40] };
const PAD_MS = 1200; // controller keys are let go when the phone stops confirming them
const PAD_MOUSE = { mouseleft: BUTTONS.left, mouseright: BUTTONS.right };
const MAX_TEXT = 2000;
const SWITCH_MS = 4000; // Alt is never held longer than this without another swipe

const ratio = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null);
const steps = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(-1200, Math.min(1200, Math.round(n))) : 0);

/** Opens Windows' app switcher or the overview of all windows. */
const isSwitcher = (e) => e.t === 'switch' || (e.t === 'key' && String(e.k).toLowerCase() === 'tab' && Array.isArray(e.m) && (e.m.includes('alt') || e.m.includes('win')));

class Input {
  /** driver: { mouse(flags, x, y, data), key(vk, down, extended), hold(vk, down, extended), unicode(code, down), lock() } */
  constructor(driver) {
    this.driver = driver;
    this.allowed = false; // only PocketDesk's server switches this on, after the PIN
    this.quiet = () => false; // private mode: Windows' own switcher would show on the laptop, above the black
    this.held = new Set();
    this.pad = new Set(); // keys held by the game controller
    this.padTimer = null;
    this.switching = null; // timer while Alt is held for the app switcher
  }

  setAllowed(on) {
    if (!on) {
      this.releaseAll();
      this.endSwitch();
      this.setPad([]);
    }
    this.allowed = on === true;
  }

  releaseAll() {
    for (const b of this.held) this.driver.mouse(BUTTONS[b][1], 0, 0, 0);
    this.held.clear();
  }

  setPad(keys) {
    clearTimeout(this.padTimer);
    const press = (k, down) => {
      if (Object.hasOwn(PAD_MOUSE, k)) this.driver.mouse(PAD_MOUSE[k][down ? 0 : 1], 0, 0, 0);
      else this.driver.hold(KEYS[k], down, EXTENDED.has(KEYS[k]));
    };
    const want = new Set(keys.slice(0, 10).filter((k) => typeof k === 'string' && (Object.hasOwn(PAD_MOUSE, k) || Object.hasOwn(KEYS, k)) && k !== 'win'));
    for (const k of this.pad) if (!want.has(k)) press(k, false);
    for (const k of want) if (!this.pad.has(k)) press(k, true);
    this.pad = want;
    if (!want.size) return;
    this.padTimer = setTimeout(() => this.setPad([]), PAD_MS);
    this.padTimer.unref?.();
  }

  endSwitch() {
    if (!this.switching) return false;
    clearTimeout(this.switching);
    this.switching = null;
    this.driver.key(18, false, false);
    return true;
  }

  move(e) {
    const x = ratio(e.x);
    const y = ratio(e.y);
    if (x == null || y == null) return false;
    this.driver.mouse(0x8001, Math.round(x * 65535), Math.round(y * 65535), 0); // absolute move
    return true;
  }

  /** One message. Returns true when something was sent to Windows. */
  handle(e) {
    if (!this.allowed || !e || typeof e !== 'object') return false;
    if (this.quiet() && isSwitcher(e)) return false;
    const d = this.driver;
    if (e.t !== 'switch' && e.t !== 'move') this.endSwitch();
    const button = Object.hasOwn(BUTTONS, e.b ?? 'left') ? e.b ?? 'left' : null;
    switch (e.t) {
      case 'move':
        return this.move(e);
      case 'click': {
        if (!button || !this.move(e)) return false;
        this.releaseAll();
        d.mouse(BUTTONS[button][0], 0, 0, 0);
        d.mouse(BUTTONS[button][1], 0, 0, 0);
        return true;
      }
      case 'down':
        if (!button || !this.move(e)) return false;
        if (!this.held.has(button)) d.mouse(BUTTONS[button][0], 0, 0, 0);
        this.held.add(button);
        return true;
      case 'up':
        if (!button || !this.held.delete(button)) return false;
        this.move(e);
        d.mouse(BUTTONS[button][1], 0, 0, 0);
        return true;
      case 'wheel': {
        const dy = steps(e.dy);
        const dx = steps(e.dx);
        if (e.x != null) this.move(e);
        if (dy) d.mouse(0x800, 0, 0, -dy);
        if (dx) d.mouse(0x1000, 0, 0, dx);
        return !!(dy || dx);
      }
      case 'pad':
        if (!Array.isArray(e.keys)) return false;
        this.setPad(e.keys);
        return true;
      case 'look': {
        const dx = steps(e.dx);
        const dy = steps(e.dy);
        if (dx || dy) d.mouse(0x1, dx, dy, 0); // relative, the way games read the mouse
        return !!(dx || dy);
      }
      case 'zoom': { // what a touchpad pinch sends: Ctrl + wheel
        const dy = steps(e.dy);
        if (!dy) return false;
        if (e.x != null) this.move(e);
        d.key(17, true, false);
        d.mouse(0x800, 0, 0, dy);
        d.key(17, false, false);
        return true;
      }
      case 'switch': { // three fingers sideways: Alt stays down so the switcher stays open
        if (e.step !== 1 && e.step !== -1) return false;
        if (this.switching) clearTimeout(this.switching);
        else d.key(18, true, false);
        this.switching = setTimeout(() => this.endSwitch(), SWITCH_MS);
        this.switching.unref?.();
        if (e.step < 0) d.key(16, true, false);
        d.key(9, true, false);
        d.key(9, false, false);
        if (e.step < 0) d.key(16, false, false);
        return true;
      }
      case 'switchend':
        return true; // let go above
      case 'key': {
        const key = String(e.k ?? '').toLowerCase();
        if (!Object.hasOwn(KEYS, key)) return false;
        const mods = MODS.filter((m) => Array.isArray(e.m) && e.m.includes(m) && m !== key);
        if (key === 'l' && mods.length === 1 && mods[0] === 'win') return d.lock(), true; // Windows ignores a sent Win+L
        const chord = [...mods, key].map((k) => KEYS[k]);
        const down = [];
        try {
          for (const vk of chord) {
            d.key(vk, true, EXTENDED.has(vk));
            down.unshift(vk);
          }
        } finally {
          for (const vk of down) d.key(vk, false, EXTENDED.has(vk));
        }
        return true;
      }
      case 'text': {
        const s = typeof e.s === 'string' ? e.s.slice(0, MAX_TEXT) : '';
        for (let i = 0; i < s.length; i++) {
          if (s[i] === '\n') {
            d.key(13, true, false);
            d.key(13, false, false);
          } else if (s.charCodeAt(i) >= 32) {
            d.unicode(s.charCodeAt(i), true);
            d.unicode(s.charCodeAt(i), false);
          }
        }
        return s.length > 0;
      }
      default:
        return false;
    }
  }
}

function windowsDriver(koffi) {
  const user32 = koffi.load('user32.dll');
  const sendInput = user32.func('uint32_t SendInput(uint32_t, const void *, int)');
  const scanCode = user32.func('uint32_t MapVirtualKeyW(uint32_t, uint32_t)');
  const lockWorkStation = user32.func('int LockWorkStation()');
  const send = (b) => sendInput(1, b, 40);
  const key = (vk, scan, flags) => {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1, 0);
    b.writeUInt16LE(vk, 8);
    b.writeUInt16LE(scan, 10);
    b.writeUInt32LE(flags, 12);
    send(b);
  };
  return {
    mouse(flags, x, y, data) {
      const b = Buffer.alloc(40);
      b.writeInt32LE(x, 8);
      b.writeInt32LE(y, 12);
      b.writeInt32LE(data, 16);
      b.writeUInt32LE(flags, 20);
      send(b);
    },
    key: (vk, down, extended) => key(vk, 0, (extended ? 1 : 0) | (down ? 0 : 2)),
    hold: (vk, down, extended) => key(vk, scanCode(vk, 0), 8 | (extended ? 1 : 0) | (down ? 0 : 2)), // games read scan codes
    unicode: (code, down) => key(0, code, 4 | (down ? 0 : 2)),
    lock: () => lockWorkStation(),
  };
}

module.exports = { Input, windowsDriver, KEYS };
