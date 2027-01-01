// One key that turns Jarvis on and off from any app: F1 to F12, or the left
// Ctrl key pressed twice quickly.
const DOUBLE = "Ctrl twice";
const choices = ["off", DOUBLE, ...Array.from({ length: 12 }, (_, i) => "F" + (i + 1))];

// Two brief taps of Ctrl on its own. Ctrl+C, Ctrl and a click, or holding
// Ctrl are something else. key_watch.py does the same while Jarvis is closed.
class CtrlTaps {
  constructor({ gap = 400, tap = 250 } = {}) {
    Object.assign(this, { gap, tap, since: null, clean: true, up: null, held: false });
  }
  // held: left Ctrl is down. other(): any other key or button is down; asked
  // only from the first tap on. True once, when the second tap ends.
  sample(held, other, now) {
    if (this.up != null && now - this.up > this.gap && !held) this.up = null;
    if (!held && !this.held && this.up == null) return false;
    if (other()) {
      this.clean = false;
      this.up = null;
    }
    if (held && !this.held) {
      this.held = true;
      this.since = now;
      this.clean = !other();
      this.second = this.clean && this.up != null && now - this.up <= this.gap;
      this.up = null;
    } else if (!held && this.held) {
      this.held = false;
      const good = this.clean && now - this.since <= this.tap;
      if (good && this.second) return true;
      this.up = good ? now : null;
    }
    return false;
  }
}
// key(vk) is GetAsyncKeyState, negative while the key is down.
const LEFT_CTRL = 0xa2;
const others = Array.from({ length: 0xfe }, (_, i) => i + 1).filter(
  // Ctrl itself, and the codes that are no real keys.
  (vk) => ![0x11, LEFT_CTRL, 0x03, 0x07, 0x0a, 0x0b, 0x0e, 0x0f, 0xff].includes(vk) &&
    !(vk >= 0x15 && vk <= 0x1a) && !(vk >= 0x1c && vk <= 0x1f) && !(vk >= 0xe0 && vk !== 0xe2),
);
function watchCtrl(key, onDouble, { every = 15, now = () => performance.now() } = {}) {
  const taps = new CtrlTaps();
  const other = () => others.some((vk) => key(vk) < 0);
  const id = setInterval(() => {
    try {
      if (taps.sample(key(LEFT_CTRL) < 0, other, now())) onDouble();
    } catch {}
  }, every);
  return () => clearInterval(id);
}

class JarvisKey {
  // watch(press) follows left Ctrl and returns a function that stops.
  constructor(globalShortcut, { active, on, off, watch, now = Date.now }) {
    Object.assign(this, { globalShortcut, active, on, off, watch, now });
    this.current = "off";
    this.last = 0;
  }
  press() {
    // A key that is held down repeats. That is still one press.
    const held = this.now() - this.last < 600;
    this.last = this.now();
    if (held) return;
    return this.active() ? this.off() : this.on();
  }
  // Keeps the key that worked when another app already owns the new one.
  set(key) {
    if (!choices.includes(key)) return false;
    if (key === this.current) return true;
    let taken = key === "off";
    let stop = null;
    try {
      if (key === DOUBLE) taken = !!(stop = this.watch?.(() => this.press()));
      else taken ||= this.globalShortcut.register(key, () => this.press());
    } catch {}
    if (!taken) return false;
    this.stop?.();
    if (/^F/.test(this.current)) this.globalShortcut.unregister(this.current);
    this.stop = stop;
    this.current = key;
    return true;
  }
}
module.exports = { JarvisKey, CtrlTaps, watchCtrl, choices, DOUBLE };
