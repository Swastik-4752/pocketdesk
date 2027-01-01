const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");

// The real batch dispatcher and Guard, as in keyboard-approval.test.js, with
// the person's review level as a parameter.
function desktop(platform, reviewMode) {
  const state = { focus: "editor", frame: 1, keys: [], approvals: [], x: 500 };
  const driver = {
    typing: () => false,
    move() {},
    click() {
      state.focus = "editor";
      state.frame++;
    },
    press: (key) => state.keys.push([state.focus, key]),
    type: (text) => state.keys.push([state.focus, text]),
    ...(platform === "win32"
      ? { active: () => state.focus }
      : { keyboardTarget: async () => state.focus }),
  };
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  const mocks = {
    electron: {
      app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
      ipcMain,
      globalShortcut: { unregister() {} },
      screen: {
        getPrimaryDisplay: () => ({ bounds }),
        getCursorScreenPoint: () => ({ x: state.x, y: state.y ?? 500 }),
        dipToScreenPoint: (point) => point,
        dipToScreenRect: (_, rect) => rect,
      },
    },
    "./native": driver,
    "./linux": { linux: () => driver },
    "./updates": { Updates: class {} },
    "./controls/platform": {
      platformAccess: () => ({
        close() {},
        run: async (method, data) => state.access?.(method, data) ?? null,
      }),
    },
    "./controls/front": { frontApp: () => null },
    "./controls/review": {
      reviewing: () => false,
      patchMatches: (a, b) => a === b,
      async approve({ step }) {
        state.approvals.push(step.action);
        if (step.action !== "click") await state.onReview?.();
        return true;
      },
    },
    "node:timers/promises": { setTimeout: async () => {} },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  // Skip native startup and replace only the display, timing and input.
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { reviewMode: ${JSON.stringify(reviewMode)} };
      bar = { isDestroyed: () => false, isFocused: () => false, webContents: { send() {} } };
      visibility = { park: () => false, restore() {} };
      guard.read = async () => {
        state.reads = (state.reads || 0) + 1;
        return String(state.frame);
      };
      guard.delay = async () => {};
      return {
        act,
        runBatch,
        localClick() {
          hub = { notify() {} };
          return act([{ action: "click" }], true);
        },
        cancel,
        stop: () => ipcMain.emit("stop", { sender: bar.webContents }),
        observe: (frame) => guard.observe(frame),
        actWithMovingScreen(steps) {
          guard.read = async () => String(state.frame++);
          return act(steps);
        },
      };`,
    ["require", "process", "state", "reviewMode"],
    { filename },
  );
  const api = boot(
    (name) => mocks[name] ?? load(name),
    { platform, env: {}, argv: [] },
    state,
    reviewMode,
  );
  return Object.assign(state, api, { driver });
}

const type = { action: "type", text: "hello", effect: "none" };
const click = { action: "click", x: 500, y: 500, effect: "none" };

test("a lost window reports back to the model instead of pausing", async () => {
  const desk = desktop("win32", "matters");
  desk.focus = null;
  const result = await desk.act([type, { ...type, text: "more" }]);
  assert.match(result, /active window changed/);
  assert.match(result, /new screenshot/);
  assert.match(result, /Remaining actions were skipped/);
  assert.deepEqual(desk.keys, []);
});

test("a screen that moved before an unnamed click reports back without clicking", async () => {
  const desk = desktop("win32", "matters");
  let clicks = 0;
  desk.driver.click = () => clicks++;
  desk.guard = undefined;
  const result = await desk.actWithMovingScreen([click]);
  assert.match(result, /Nothing was clicked/);
  assert.equal(clicks, 0);
});

test("someone who reviews every action still gets the pause", async () => {
  const desk = desktop("win32", "all");
  desk.focus = null;
  await assert.rejects(desk.act([type]), /target changed/);
  assert.deepEqual(desk.keys, []);
});

test("hands-free never asks, even when the screen keeps moving", async () => {
  const desk = desktop("win32", "never");
  let clicks = 0;
  desk.driver.click = () => clicks++;
  for (let i = 0; i < 3; i++) {
    const result = await desk.actWithMovingScreen([click]);
    assert.match(result, /Nothing was clicked/);
  }
  assert.deepEqual(desk.approvals, []);
  assert.equal(clicks, 0);
});

test("a click that changed nothing twice is reported back unless clicks are reviewed", async () => {
  for (const mode of ["never", "matters", "clicks"]) {
    const desk = desktop("win32", mode);
    let clicks = 0;
    // The click lands but the screen stays the same.
    desk.driver.click = () => clicks++;
    await desk.act([click]);
    await desk.observe(String(desk.frame));
    const again = desk.act([click, type]);
    if (mode === "clicks") await assert.rejects(again, /no visible effect/);
    else {
      const result = await again;
      assert.match(result, /already tried/);
      assert.match(result, /Remaining actions were skipped/);
    }
    assert.equal(clicks, 1, mode);
    assert.deepEqual(desk.approvals, mode === "clicks" ? ["click"] : [], mode);
    assert.deepEqual(desk.keys, [], mode);
  }
});

test("hands-free sends a failed step back to the model to fix", async () => {
  const tab = { action: "press", text: "tab", effect: "none" };
  for (const mode of ["never", "matters"]) {
    const desk = desktop("win32", mode);
    desk.driver.press = () => {
      throw Error("Keyboard blocked");
    };
    const attempt = desk.act([tab, type]);
    if (mode === "never") {
      const result = await attempt;
      assert.match(result, /press step did not work: Keyboard blocked/);
      assert.match(result, /fix it another way/);
      assert.match(result, /Do not ask the user/);
      assert.match(result, /Remaining actions were skipped/);
    } else await assert.rejects(attempt, /Keyboard blocked/);
    assert.deepEqual(desk.approvals, [], mode);
    assert.deepEqual(desk.keys, [], mode);
  }
});

test("hands-free still stops when the person takes over", async () => {
  const desk = desktop("win32", "never");
  desk.driver.typing = () => true;
  await assert.rejects(desk.act([type]), /You took control/);
  assert.deepEqual(desk.keys, []);
});

function movingButton() {
  const desk = desktop("win32", "never");
  desk.snapshots = 0;
  desk.clicks = [];
  desk.window = "first";
  desk.position = 500;
  desk.access = (method, target) => {
    if (method === "snapshot") {
      desk.snapshots++;
      const button = {
        name: "Connect",
        role: "button",
        id: "connect",
        x: desk.position - 40,
        y: 480,
        width: 80,
        height: 40,
      };
      return {
        window: desk.window,
        controls: desk.duplicate
          ? [button, { ...button, id: "other", x: 300 }]
          : [button],
      };
    }
    if (method === "matches") {
      desk.onCheck?.();
      return (
        target.window === desk.window &&
        target.control.x === desk.position - 40 &&
        (!target.point || target.point.x === desk.position)
      );
    }
    return false;
  };
  desk.driver.move = (p) => {
    desk.x = p.x;
    desk.y = p.y;
  };
  desk.driver.click = (_, button) => {
    desk.clicks.push([desk.x, button]);
    desk.frame++;
  };
  return desk;
}
test("hands-free refreshes after layout shift and continues the batch at the matching control", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.position = 790;
  desk.frame = 2;
  await desk.act([
    { ...click, target: "Connect" },
    { action: "press", text: "tab" },
  ]);
  assert.deepEqual(desk.clicks, [[790, "left"]]);
  assert.deepEqual(desk.keys, [["editor", "tab"]]);
  assert.ok(desk.reads >= 3);
  assert.equal(desk.snapshots, 2);
  assert.deepEqual(desk.approvals, []);
});
test("if the button moves during mouse travel, only the new position gets a right click", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.onCheck = () => {
    desk.position = 780;
    desk.frame = 2;
  };
  await desk.act([{ ...click, action: "right_click", target: "Connect" }]);
  assert.deepEqual(desk.clicks, [[780, "right"]]);
  assert.equal(desk.snapshots, 2);
  assert.deepEqual(desk.approvals, []);
});
test("a replacement window, duplicate or constantly moving control goes back to the model without a click", async () => {
  for (const mode of ["window", "ambiguous", "moving"]) {
    const desk = movingButton();
    await desk.observe("1");
    desk.frame++;
    desk.position = 780;
    if (mode === "window") desk.window = "another";
    if (mode === "ambiguous") desk.duplicate = true;
    if (mode === "moving")
      desk.onCheck = () => {
        desk.position = 860;
      };
    const result = await desk.act([{ ...click, target: "Connect" }, type]);
    assert.match(result, /Nothing was clicked/);
    assert.match(result, /new screenshot/);
    assert.match(result, /Remaining actions were skipped/);
    assert.deepEqual(desk.clicks, []);
    assert.deepEqual(desk.keys, []);
    assert.deepEqual(desk.approvals, []);
    assert.equal(desk.snapshots, 2);
  }
});
test("a local pointer click follows the same control without an approval", async () => {
  const desk = movingButton();
  desk.onCheck = () => {
    desk.position = 720;
    desk.frame = 2;
  };
  await desk.localClick();
  assert.deepEqual(desk.clicks, [[720, "left"]]);
  assert.deepEqual(desk.approvals, []);
});
test("stop while reacquiring a control prevents the retry", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.frame++;
  const read = desk.access;
  desk.access = (method, data) => {
    desk.cancel();
    return read(method, data);
  };
  await assert.rejects(desk.act([{ ...click, target: "Connect" }]));
  assert.deepEqual(desk.clicks, []);
});
test("a blocked workflow step cannot be reported as completed", async () => {
  const desk = desktop("win32", "never");
  desk.driver.press = () => {
    throw Error("Keyboard blocked");
  };
  await assert.rejects(
    desk.runBatch(
      [{ action: "press", text: "tab" }, type],
      false,
      async (step) => step,
    ),
    /Keyboard blocked/,
  );
  assert.deepEqual(desk.keys, []);
});
