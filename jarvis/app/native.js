// Bind once. No shell or helper process on the input path.
const ffi = require("koffi");
const {
  filterIdleKeyState,
  windowsTyping,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("./input-guard");
const { normalizeShortcut } = require("./commands");
const { windowsSpaceKey } = require("./double-space");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  // State 1 is the keyboard itself, so keys Jarvis sends never count here.
  const keyState = lib.func("bool CGEventSourceKeyState(int, uint16_t)");
  const pressCount = lib.func(
    "uint32_t CGEventSourceCounterForEventType(int, uint32_t)",
  );
  const flagsState = lib.func("uint64_t CGEventSourceFlagsState(int)");
  // ⇧ ⌃ ⌥ ⌘ and fn. Caps Lock doesn't stop a tap.
  const modifierMask = 0x9e0000;
  const emit = (e) => {
    post(0, e);
    release(e);
  };
  return {
    typing: () => idle(1, 10) < 0.032,
    spaceKey: () => ({
      pressed: keyState(1, keys.space[0]),
      count: pressCount(1, 10),
      modifiers: (Number(flagsState(1)) & modifierMask) !== 0,
    }),
    move: (p) => emit(mouse(null, 5, p, 0)),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = mouse(null, type, p, +right);
          field(e, 1, i);
          emit(e);
        }
    },
    scroll: (dy) => emit(wheel(null, 0, 1, "int", -dy)),
    key(code, down, mask) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      emit(e);
    },
    type(value) {
      for (const chunk of value.match(/.{1,12}/gsu) || []) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, chunk.length, Buffer.from(chunk, "utf16le"));
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const lock = lib.func("int LockWorkStation()");
  const lastInput = lib.func("int GetLastInputInfo(void *)");
  const tick = ffi.load("kernel32.dll").func("uint32_t GetTickCount()");
  const info = Buffer.alloc(8);
  info.writeUInt32LE(info.length);
  const held = filterIdleKeyState(
    lib.func("int16_t GetAsyncKeyState(int)"),
    () => (lastInput(info) ? (tick() - info.readUInt32LE(4)) >>> 0 : 0),
  );
  // Page Up through the arrows and Delete share scan codes with the keypad.
  // Without the extended flag, Num Lock makes Windows release Shift around them.
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46]);
  function key(code, down, unicode = false) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? 10 : 8);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      12,
    );
    if (!send(1, b, 40)) throw Error("Windows blocked input to this window.");
  }
  // A game or a film over the whole screen: its Space is not for Jarvis.
  const rectOf = lib.func("int GetWindowRect(void *, _Out_ int *)");
  const monitorOf = lib.func("void *MonitorFromWindow(void *, uint32_t)");
  const monitorInfo = lib.func("int GetMonitorInfoW(void *, _Inout_ uint32_t *)");
  const classOf = lib.func("int GetClassNameA(void *, _Out_ uint8_t *, int)");
  const wholeScreen = () => {
    const h = active();
    if (!h) return false;
    const name = Buffer.alloc(64);
    const n = classOf(h, name, 64);
    // The desktop covers the screen as well.
    if (/^(?:Progman|WorkerW)$/.test(name.toString("latin1", 0, n))) return false;
    const r = new Int32Array(4);
    const info = new Uint32Array(10);
    info[0] = 40;
    if (!rectOf(h, r) || !monitorInfo(monitorOf(h, 2), info)) return false;
    const m = new Int32Array(info.buffer, 4, 4);
    return r[0] <= m[0] && r[1] <= m[1] && r[2] >= m[2] && r[3] >= m[3];
  };
  return {
    active,
    focus,
    lock,
    wholeScreen,
    typing: () => windowsTyping(held),
    spaceKey: windowsSpaceKey(held),
    keyDown: held,
    enterHeld: () => held(13) < 0,
    waitForApprovalRelease: (options) => waitForApprovalRelease(held, options),
    waitForEnterRelease: (options) => waitForEnterRelease(held, options),
    move: (p) => {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
    },
    click(p, button, count) {
      const flag = button === "right" ? 8 : 2;
      for (let i = 0; i < count; i++) {
        mouse(flag, 0, 0, 0, 0);
        mouse(flag * 2, 0, 0, 0, 0);
      }
    },
    // Holds the left button from one point to another, slowly enough for
    // apps that draw or drop while the mouse moves.
    async drag(from, to) {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      move(from.x, from.y);
      await pause(30);
      mouse(2, 0, 0, 0, 0);
      try {
        await pause(60);
        for (let i = 1; i <= 24; i++) {
          move(
            Math.round(from.x + ((to.x - from.x) * i) / 24),
            Math.round(from.y + ((to.y - from.y) * i) / 24),
          );
          await pause(10);
        }
        await pause(60);
      } finally {
        mouse(4, 0, 0, 0, 0);
      }
    },
    scroll: (dy) => mouse(2048, 0, 0, -dy >>> 0, 0),
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
driver.press = (value) => {
  const chord = normalizeShortcut(value).split("+");
  const modifiers = {
    primary: 1 << 20,
    meta: 1 << 20,
    shift: 1 << 17,
    ctrl: 1 << 18,
    alt: 1 << 19,
  };
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  // Windows ignores Win+L from programs. They must ask for the lock itself.
  if (driver.lock && chord.join("+") === "meta+l") {
    if (!driver.lock()) throw Error("Windows could not lock the screen.");
    return;
  }
  let mask = 0;
  const held = [];
  try {
    for (const k of chord) {
      mask |= modifiers[k] || 0;
      driver.key(keys[k][mac ? 0 : 1], true, mask);
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], false, mask);
    }
  }
};
module.exports = driver;
