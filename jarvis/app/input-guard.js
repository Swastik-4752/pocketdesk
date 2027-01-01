// Distances use the logical screen coordinates reported by the desktop.
const limits = { sensitive: 5, standard: 10, controller: 16 };
function pointerMode(value, platform = process.platform) {
  if (typeof value === "string" && Object.hasOwn(limits, value)) return value;
  return platform === "win32" ? "standard" : "sensitive";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// While executing, always measure from the intended position. An accepted
// offset must never let the next step drift farther from its target.
function movedDuringAction(mode, expected, current) {
  return distance(expected, current) > limits[pointerMode(mode)];
}

// Start fresh for each model wait. Only Controller follows gradual drift.
// Compare before following, and cap both the per-sample and total allowance
// so a long event-loop stall or a series of small moves can't hide a takeover.
function watchMovement(mode) {
  const limit = Math.max(6, limits[pointerMode(mode)]);
  let origin, anchor, previous;
  return (point, now = performance.now()) => {
    if (!origin) {
      origin = anchor = point;
      previous = now;
      return false;
    }
    const offset = distance(anchor, point);
    if (offset > limit) return true;
    if (mode === "controller") {
      if (distance(origin, point) > 64) return true;
      // Allow up to 25 logical pixels per second of slow stick drift.
      const allowance = Math.min(150, Math.max(0, now - previous)) / 40;
      previous = now;
      const fraction = offset ? Math.min(1, allowance / offset) : 0;
      anchor = {
        x: anchor.x + (point.x - anchor.x) * fraction,
        y: anchor.y + (point.y - anchor.y) * fraction,
      };
    }
    return false;
  };
}

// A hand that just clicked a button may still drift. Until `settleUntil`,
// follow it instead of reporting a takeover, then measure from where it rests.
function watchSettling(mode, settleUntil, now = () => performance.now()) {
  let moved = watchMovement(mode);
  let origin;
  return (point) => {
    origin ??= point;
    if (!moved(point, now())) return false;
    if (now() >= settleUntil || distance(origin, point) > 24) return true;
    moved = watchMovement(mode);
    moved(point, now());
    return false;
  };
}

// While the AI thinks, nothing is being clicked, so a bump of the desk or a
// brush of the touchpad should not end the task. Taking over is a movement
// that goes somewhere, or goes on.
function takeover(mode, settleUntil, now = () => performance.now()) {
  let moved = watchSettling(mode, settleUntil, now);
  let from, at, hits = 0;
  return (point) => {
    from ??= point;
    if (!moved(point)) {
      if (at !== undefined && now() - at > 700) {
        // It stopped nearby. Measure from here.
        from = point;
        at = undefined;
        hits = 0;
      }
      return false;
    }
    if (distance(from, point) > 80 || ++hits >= 4) return true;
    at = now();
    moved = watchSettling(mode, 0, now);
    moved(point);
    return false;
  };
}

// Windows sends a click wherever the cursor is. Use the user's tolerance to
// decide whether to retry a drifting pointer, never to accept a nearby click.
function alignWindowsPointer(target, current, screen, move, mode) {
  const atTarget = (p) => p.x === target.x && p.y === target.y;
  if (atTarget(current)) return;
  const physical = screen.dipToScreenPoint(target);
  move(physical);
  const observed = screen.getCursorScreenPoint();
  if (atTarget(observed)) return;
  if (mode && !movedDuringAction(mode, target, observed)) {
    move(physical);
    if (atTarget(screen.getCursorScreenPoint())) return;
  }
  throw Error("Paused · The pointer moved off target");
}

// A non-repeating key can stay marked down long after the last input.
// Check Windows idle time again on every positive sample. A fresh event,
// even on the same key, immediately restores the takeover signal.
function filterIdleKeyState(read, idleMs) {
  return (vk) => {
    const state = read(vk);
    if (
      state >= 0 ||
      vk <= 18 ||
      vk === 27 ||
      vk === 46 ||
      (vk >= 91 && vk <= 93) ||
      (vk >= 160 && vk <= 165)
    )
      return state;
    const idle = idleMs();
    return idle >= 2000 && idle < 0x80000000 ? 0 : state;
  };
}
function* windowsKeys(held) {
  for (let vk = 8; vk < 223; vk++) {
    // Some media devices leave VK_MEDIA_PLAY_PAUSE latched even at rest.
    // It cannot type into the target. Still check every other keyboard key.
    if (vk === 0xb3) continue;
    // VK_GAMEPAD_A through VK_GAMEPAD_RIGHT_THUMBSTICK_LEFT are controller
    // states. A separately mapped keyboard key still counts as typing.
    if (vk >= 0xc3 && vk <= 0xda) continue;
    if (held(vk) < 0) yield vk;
  }
}
function windowsTyping(held) {
  return !windowsKeys(held).next().done;
}

// Notepad can repeat the last VK_PACKET character in a burst. Give the
// receiving window time to process each code point, including surrogate pairs.
// The caller must supply the window selected before any approval wait.
async function typeWindowsText(text, driver, check, delay, target) {
  for (const character of text) {
    await check();
    if (!target || driver.active() !== target)
      throw Object.assign(Error("Paused · The target changed. Ask again."), {
        changed: true,
      });
    await driver.type(character);
    await delay(15);
  }
}

// Windows fires on key down. Only keys held at the first sample may
// remain down, and each loses its exception as soon as it's released.
async function waitForRelease(
  held,
  allowed,
  {
    signal,
    interrupted,
    delay = require("node:timers/promises").setTimeout,
    now = () => performance.now(),
  },
) {
  let remaining = new Set(allowed);
  const deadline = now() + 600;
  for (;;) {
    signal.throwIfAborted();
    const down = [...windowsKeys(held)];
    if (
      now() >= deadline ||
      interrupted() ||
      [1, 2, 4, 5, 6].some((button) => held(button) < 0) ||
      down.some((key) => !remaining.has(key))
    )
      throw Error("Paused · You took control");
    if (!down.length) return;
    remaining = new Set(down);
    await delay(12);
  }
}

function waitForApprovalRelease(held, options) {
  // Ctrl+Shift+Enter including the left and right modifier variants.
  return waitForRelease(held, [13, 16, 17, 0xa0, 0xa1, 0xa2, 0xa3], options);
}

function waitForEnterRelease(held, options) {
  return waitForRelease(held, [13], options);
}

// Screenshots and clicks depend on a display's bounds, scale and rotation.
// The work area alone changes whenever the Dock or taskbar does, for example
// when macOS adds a minimized window to the Dock, and that moves nothing on
// screen. Any other or unknown change still counts.
function displayMoved(changedMetrics) {
  return !(
    Array.isArray(changedMetrics) &&
    changedMetrics.length > 0 &&
    changedMetrics.every((metric) => metric === "workArea")
  );
}

module.exports = {
  displayMoved,
  filterIdleKeyState,
  pointerMode,
  movedDuringAction,
  watchMovement,
  watchSettling,
  takeover,
  alignWindowsPointer,
  windowsTyping,
  typeWindowsText,
  waitForApprovalRelease,
  waitForEnterRelease,
};
