const { setTimeout: wait } = require("node:timers/promises");
const apps = {
  chrome: ["chrome.exe", "Google Chrome"],
  edge: ["msedge.exe", "Microsoft Edge"],
  notepad: ["notepad.exe", "TextEdit"],
  calculator: ["calculatorapp.exe", "Calculator"],
  files: ["explorer.exe", "Finder"],
  vscode: ["code.exe", "Visual Studio Code"],
  word: ["winword.exe", "Microsoft Word"],
  excel: ["excel.exe", "Microsoft Excel"],
  slack: ["slack.exe", "Slack"],
  spotify: ["spotify.exe", "Spotify"],
  active: ["*", "Active Window"],
};
const operations = [
  "close_window",
  "minimize_window",
  "maximize_window",
  "restore_window",
  "snap_left",
  "snap_right",
];
function windowCommand(input) {
  const s = input
    .toLowerCase()
    .replace(/[.!?।]+$/u, "")
    .replace(/^(?:ab |phir )/, "")
    .replace(/^(?:google chrome|(?:गूगल )?क्रोम)(?= |$)/, "chrome")
    .replace(
      /^(close|minimi[sz]e|maximi[sz]e|restore) (?:the )?google chrome(?= |$)/,
      "$1 chrome",
    )
    .replace(/^कैलकुलेटर/, "calculator")
    .replace(/^(?:vs code|visual studio code)/, "vscode");
  // Active / current foreground window ("close this window", "is window ko band karo", etc.)
  const activeClose =
    /^(?:close (?:this|the current|current|active|front)? ?window|(?:is|ye|current|active) window (?:ko )?(?:band|close)(?: karo| kar do| kar de)?|window (?:band|close)(?: karo| kar do| kar de)?|इस विंडो को बंद करो)$/u.test(
      s,
    );
  if (activeClose) return { action: "close_window", text: "active" };
  const activeMin =
    /^(?:minimi[sz]e (?:this|the current|current|active|front)? ?window|(?:is|ye|current|active) window (?:ko )?minimi[sz]e(?: karo| kar do| kar de)?|window minimi[sz]e(?: karo| kar do| kar de)?)$/u.test(
      s,
    );
  if (activeMin) return { action: "minimize_window", text: "active" };
  const activeMax =
    /^(?:maximi[sz]e (?:this|the current|current|active|front)? ?window|(?:is|ye|current|active) window (?:ko )?maximi[sz]e(?: karo| kar do| kar de)?|window maximi[sz]e(?: karo| kar do| kar de)?)$/u.test(
      s,
    );
  if (activeMax) return { action: "maximize_window", text: "active" };
  const activeRestore =
    /^(?:restore (?:this|the current|current|active|front)? ?window|(?:is|ye|current|active) window (?:ko )?restore(?: karo| kar do| kar de)?)$/u.test(
      s,
    );
  if (activeRestore) return { action: "restore_window", text: "active" };
  const activeSnap =
    /^(?:snap |move |put )?(?:this |current |active )?window (?:to |on )?(?:the )?(left|right)(?: side| half)?$/u.exec(
      s,
    );
  if (activeSnap) return { action: "snap_" + activeSnap[1], text: "active" };
  const en =
    /^(close|minimi[sz]e|maximi[sz]e|restore) (?:the )?([a-z]+)(?: window)?$/.exec(
      s,
    );
  const side =
    /^(?:snap |move |put )?([a-z]+) (?:ko |ki window ko )?(?:(?:minimi[sz]e |छोटा )(?:karke |kar ke |करके ))?(?:to |on )?(?:the )?(left|right)(?: side| half)?(?: mein| me| par| pe)?(?: laga do| laga de| kar do| rakho)?(?: screen ke)?$/.exec(
      s,
    );
  const hi =
    /^([a-z]+) (?:ko |को )?(band|close|minimi[sz]e|maximi[sz]e|restore|बंद)(?: kar do| kar de| karo| कर दो| कर दे| करो)?$/.exec(
      s,
    );
  let app = en?.[2] || side?.[1] || hi?.[1];
  if (!Object.hasOwn(apps, app)) return anyWindow(s);
  const action = side
    ? "snap_" + side[2]
    : (en?.[1] || hi[2]).replace(/^(band|बंद)$/, "close").replace("ise", "ize") +
      "_window";
  return { action, text: app };
}
// "close whatsapp", "vs code ko minimize karo": any window that is open now.
// Without one the words go to the AI, so "close the popup" stays a request.
let isOpen = () => false;
function useOpenWindows(find) {
  isOpen = find;
}
const doIt = "(?: kar do| kar de| karo| कर दो| कर दे| करो)?";
const said = [
  /^(close|minimi[sz]e|maximi[sz]e|restore) (?:the |my )?(.{2,60}?)(?: (?:window|app))?$/u,
  new RegExp(
    `^(.{2,60}?)(?: (?:window|app))? (?:ko |को )?(band|close|minimi[sz]e|maximi[sz]e|restore|बंद)${doIt}$`,
    "u",
  ),
];
function anyWindow(s) {
  const first = said[0].exec(s);
  const second = !first && said[1].exec(s);
  const verb = first?.[1] || second?.[2];
  const app = (first?.[2] || second?.[1])?.trim();
  if (!verb || /\b(?:tabs?|popup|dialog|it|this|that)$/.test(app)) return;
  if (!isOpen(app)) return;
  return {
    action:
      verb.replace(/^(band|बंद)$/, "close").replace("ise", "ize") + "_window",
    text: app,
  };
}
const plain = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
// Which open windows a name means, by app first and then by title. Each entry
// is { app, title }; the result keeps their order, front first.
function matching(list, name) {
  const want = plain(name);
  if (want.length < 2) return [];
  const has = (text) => (" " + text + " ").includes(" " + want + " ");
  const squeezed = want.replaceAll(" ", "");
  for (const test of [
    (w) => w.app === squeezed,
    (w) => w.title === want || w.title.endsWith(" " + want),
    (w) => squeezed.length > 3 && w.app.startsWith(squeezed),
    (w) => has(w.title),
  ]) {
    const found = list.filter((w) =>
      test({ app: plain(w.app).replaceAll(" ", ""), title: plain(w.title) }),
    );
    if (found.length) return found;
  }
  return [];
}
function placement(op, box) {
  const half = Math.floor(box.width / 2);
  if (op === "snap_left") return { ...box, width: half };
  if (op === "snap_right")
    return { ...box, x: box.x + half, width: box.width - half };
  return { ...box };
}
// The list is in z-order, top first. With several windows of the app, use the
// active one, otherwise the one used most recently, instead of asking.
function choose(list, active) {
  if (!list.length) throw Error("No matching window is open.");
  if (list.includes(active)) return active;
  return list[0];
}
function windowsBackend() {
  const user = require("koffi").load("user32.dll");
  const active = user.func("void *GetForegroundWindow()");
  const top = user.func("void *GetTopWindow(void *)");
  const next = user.func("void *GetWindow(void *, uint32_t)");
  const visible = user.func("int IsWindowVisible(void *)");
  const name = user.func("int GetClassNameW(void *, void *, int)");
  const caption = user.func("int GetWindowTextW(void *, void *, int)");
  const cloaked = require("koffi")
    .load("dwmapi.dll")
    .func(
      "int DwmGetWindowAttribute(void *, uint32_t, _Out_ uint32_t *, uint32_t)",
    );
  const show = user.func("int ShowWindowAsync(void *, int)");
  const post = user.func(
    "int PostMessageW(void *, uint32_t, uintptr_t, intptr_t)",
  );
  const iconic = user.func("int IsIconic(void *)");
  const zoomed = user.func("int IsZoomed(void *)");
  const rect = user.func("int GetWindowRect(void *, void *)");
  const place = user.func(
    "int SetWindowPos(void *, void *, int, int, int, int, uint32_t)",
  );
  const identify = require("./controls/front").windows();
  const isSelf = (hwnd) => {
    const pid = identify(hwnd)?.pid;
    return pid && pid === process.pid;
  };
  // Store apps such as Calculator and Settings all belong to one host
  // process, and stay behind as hidden windows after they close.
  const host = "applicationframehost.exe";
  const hidden = (hwnd) => {
    const out = [0];
    return !cloaked(hwnd, 14, out, 4) && !!out[0];
  };
  const titleOf = (hwnd) => {
    const buf = Buffer.alloc(1024);
    return buf.toString("utf16le", 0, 2 * caption(hwnd, buf, 512)).trim();
  };
  function* all() {
    const seen = new Set();
    for (let h = top(null); h && seen.size < 4096; h = next(h, 2)) {
      if (seen.has(h)) return;
      seen.add(h);
      yield h;
    }
  }
  // A listed name keeps its exact rule; any other name is looked up among the
  // titles and apps of the windows that are open.
  function named(app) {
    const open = [];
    for (const h of all())
      if (matches(h, "active") && !hidden(h) && titleOf(h))
        open.push({
          h,
          id: identify(h)?.id || "",
          app: (identify(h)?.id || "").replace(/\.exe$/i, ""),
          title: titleOf(h),
        });
    return matching(open, app);
  }
  function matches(hwnd, app) {
    if (!hwnd || !visible(hwnd) || next(hwnd, 4)) return false;
    const buf = Buffer.alloc(512);
    const cls = buf.toString("utf16le", 0, 2 * name(hwnd, buf, 256));
    // Closing the desktop or taskbar would open the shutdown window.
    if (app === "active")
      return (
        !isSelf(hwnd) &&
        !["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"].includes(cls)
      );
    if (app === "files" && cls !== "CabinetWClass") return false;
    if (["chrome", "edge"].includes(app) && cls !== "Chrome_WidgetWin_1")
      return false;
    const id = identify(hwnd)?.id.toLowerCase();
    if (id === host)
      return !hidden(hwnd) && plain(titleOf(hwnd)) === app;
    return id === apps[app][0];
  }
  function select(app) {
    if (app === "active") {
      // Never guess another window: this may be about to close it.
      const fg = active();
      if (fg && matches(fg, "active")) return fg;
      throw Error("Click the window you want first, then try again.");
    }
    const found = [];
    for (const h of all()) if (matches(h, app)) found.push(h);
    return choose(found, active());
  }
  // The window for any other name. Different apps with that name: ask.
  function pick(app) {
    const found = named(app);
    if (new Set(found.map((w) => w.id.toLowerCase())).size > 1)
      throw Error(
        "More than one window matches “" + app + "”. Say more of its title.",
      );
    return choose(
      found.map((w) => w.h),
      active(),
    );
  }
  const plan = (name, op, area) => {
    const known = Object.hasOwn(apps, name);
    const h = known ? select(name) : pick(name);
    // From here on this exact window counts, whatever its title becomes.
    const app = known ? name : "active";
    const owner = identify(h)?.pid;
    return async (check) => {
      await check();
      if (
        !matches(h, app) ||
        identify(h)?.pid !== owner ||
        (known && select(app) !== h)
      )
        throw Error("Window changed. Try again.");
      if (op === "close_window") {
        // SC_CLOSE respects the application's own unsaved-work prompt.
        if (!post(h, 0x112, 0xf060, 0))
          throw Error("Windows blocked the close request.");
        // Apps take a moment to close. One still there is asking to save.
        for (let i = 0; i < 15; i++) {
          await wait(100);
          if (!matches(h, app) || hidden(h)) return "Window closed";
        }
        return "Close requested. Check for a save prompt.";
      }
      const cmd = { minimize_window: 6, maximize_window: 3, restore_window: 9 }[
        op
      ];
      if (cmd) {
        if (!show(h, cmd)) throw Error("Windows blocked the window change.");
        await wait(280);
        if (
          (!matches(h, app) && !(cmd === 6 && iconic(h))) ||
          !(cmd === 6
            ? iconic(h)
            : cmd === 3
              ? zoomed(h)
              : !iconic(h) && !zoomed(h))
        )
          throw Error("The app did not accept the requested window state.");
        return (
          "Window " + { 6: "minimized", 3: "maximized", 9: "restored" }[cmd]
        );
      }
      if (iconic(h) || zoomed(h)) {
        show(h, 9);
        await wait(260);
      }
      const box = placement(op, area);
      const buf = Buffer.alloc(16);
      if (!rect(h, buf)) throw Error("Cannot read window bounds.");
      const x = buf.readInt32LE(0),
        y = buf.readInt32LE(4);
      const start = {
        x,
        y,
        width: buf.readInt32LE(8) - x,
        height: buf.readInt32LE(12) - y,
      };
      const then = performance.now();
      for (;;) {
        await check();
        if (!matches(h, app)) throw Error("Window changed while moving.");
        const t = Math.min(1, (performance.now() - then) / 240);
        const v = t * t * (3 - 2 * t);
        const n = (k) => Math.round(start[k] + (box[k] - start[k]) * v);
        if (!place(h, null, n("x"), n("y"), n("width"), n("height"), 0x0014))
          throw Error("Windows blocked resizing.");
        if (t === 1) break;
        await wait(16);
      }
      if (
        !rect(h, buf) ||
        Math.abs(buf.readInt32LE(0) - box.x) > 16 ||
        Math.abs(buf.readInt32LE(8) - box.x - box.width) > 16
      )
        throw Error("The app limits how far it can resize.");
      return op === "snap_left" ? "Window on the left" : "Window on the right";
    };
  };
  plan.open = (name) => {
    try {
      return Object.hasOwn(apps, name) ? !!select(name) : !!named(name).length;
    } catch {
      return false;
    }
  };
  // Every window gets the same polite request, so each can ask about its own
  // unsaved work.
  plan.closeAll = async () => {
    const list = [...all()].filter(
      (h) => matches(h, "active") && !hidden(h) && titleOf(h),
    );
    for (const h of list) post(h, 0x112, 0xf060, 0);
    await wait(1800);
    const left = list.filter((h) => matches(h, "active") && !hidden(h)).length;
    return (
      `Closed ${list.length - left} of ${list.length} windows.` +
      (left ? " The others may be asking to save." : "")
    );
  };
  return plan;
}
let windows;
const backend = () => (windows ??= windowsBackend());
const windowOpen = (name) =>
  process.platform === "win32" && backend().open(name);
const closeAllWindows = () => backend().closeAll();
function planWindow(app, op, area, platform = process.platform) {
  if (
    !operations.includes(op) ||
    (platform !== "win32" && !Object.hasOwn(apps, app))
  )
    throw Error("Unsupported window command");
  if (platform === "win32") return backend()(app, op, area);
  if (platform !== "darwin")
    throw Error("Window commands require Windows or macOS.");
  return async (check) => {
    const { x, y, width, height } = placement(op, area);
    const name = apps[app][1];
    const action =
      op === "close_window"
        ? 'click (first button of w whose subrole is "AXCloseButton")'
        : op === "minimize_window"
          ? 'set value of attribute "AXMinimized" of w to true'
          : op === "restore_window"
            ? 'set value of attribute "AXMinimized" of w to false'
            : `set value of attribute "AXMinimized" of w to false
       set size of w to {${width},${height}}
       set position of w to {${x},${y}}`;
    await check();
    await require("node:util")
      .promisify(require("node:child_process").execFile)(
        "/usr/bin/osascript",
        [
          "-e",
          `tell application "System Events" to tell process "${name}"
        if (count windows) is not 1 and not frontmost then error "Select one window"
        set w to window 1
        ${action}
      end tell`,
        ],
        { timeout: 4000 },
      )
      .catch(() => {
        throw Error("Select the app window and check Accessibility access.");
      });
    return "Window change requested";
  };
}
module.exports = {
  apps,
  operations,
  placement,
  choose,
  planWindow,
  windowCommand,
  matching,
  useOpenWindows,
  windowOpen,
  closeAllWindows,
};
