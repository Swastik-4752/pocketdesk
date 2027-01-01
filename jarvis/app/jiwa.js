const { BrowserWindow, ipcMain, app, shell } = require("electron");
const path = require("node:path"),
  fs = require("node:fs"),
  { promisify } = require("node:util"),
  { spawn, execFile } = require("node:child_process");

const {
  translateCommand,
  search,
  splitCommand,
  followUp,
} = require("./jiwa-commands");
function chrome() {
  for (const key of ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]) {
    const root = process.env[key];
    if (!root) continue;
    const exe = path.join(
      root,
      "Google",
      "Chrome",
      "Application",
      "chrome.exe",
    );
    if (fs.existsSync(exe)) return exe;
  }
  throw Error("Chrome installation not found.");
}
// Open a page in Chrome and say where it opened. chrome() only knows the
// Windows install folders. macOS finds Chrome by name, and without Chrome the
// page opens in the default browser, as it does on Linux.
async function openPage(url, platform = process.platform) {
  if (platform === "win32") {
    await new Promise((resolve, reject) => {
      const child = spawn(chrome(), ["--new-tab", url], {
        stdio: "ignore",
        detached: true,
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
    return "Chrome";
  }
  if (platform === "darwin")
    try {
      await promisify(execFile)("/usr/bin/open", ["-a", "Google Chrome", url]);
      return "Chrome";
    } catch {
      // Chrome isn't installed. The default browser will do.
    }
  await shell.openExternal(url);
  return "your browser";
}
// PowerShell can't read scripts inside the app archive. They ship unpacked.
const script = (name) =>
  path
    .join(__dirname, name)
    .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
const windows = process.platform === "win32";
// The offline Freefall test needs the developer's Python environment.
const labPython = path.resolve(__dirname, "../../.jiwa-env/Scripts/python.exe");
function start(adapter) {
  const { nativeTheme } = require("electron");
  const themePath = path.join(app.getPath("userData"), "jiwa-theme.txt");
  const themes = ["system", "dark", "light"];
  try {
    const t = fs.readFileSync(themePath, "utf8");
    if (themes.includes(t)) nativeTheme.themeSource = t;
  } catch {}
  // A soft chime tells the person Jarvis heard them, like a smart speaker.
  const soundPath = path.join(app.getPath("userData"), "jiwa-sound.txt");
  let sound = true;
  try {
    sound = fs.readFileSync(soundPath, "utf8") !== "off";
  } catch {}
  const state = () => ({
    ...adapter.state(),
    theme: nativeTheme.themeSource,
    sound,
    speak: speak ?? !!adapter.state().jarvisVoice,
    recent: adapter.recent?.() || [],
    // Dictation and spoken replies use Windows speech.
    windows,
    lab: windows && fs.existsSync(labPython),
  });
  let chimed = 0;
  function chime(kind = "on") {
    if (!sound || pulse.isDestroyed()) return;
    const now = Date.now();
    // One moment, one sound.
    if (kind === "on" && now - chimed < 1500) return;
    chimed = now;
    pulse.webContents.send("jiwa:chime", kind);
  }
  // Fit the dashboard on small or scaled screens, centered in the work area.
  const area = require("electron").screen.getPrimaryDisplay().workArea;
  const width = Math.min(1060, area.width - 48),
    height = Math.min(738, area.height - 48);
  const w = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    minWidth: Math.min(920, width),
    minHeight: Math.min(600, height),
    show: false,
    backgroundColor: "#0c0405",
    autoHideMenuBar: true,
    title: "Jarvis",
    icon: path.join(__dirname, "../assets/jiwa.png"),
    webPreferences: {
      preload: path.join(__dirname, "jiwa-preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  w.removeMenu();
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  let generation = 0,
    lab,
    openingPage = false,
    dictation,
    fade,
    speaker,
    speak = null;
  // Kept between runs. Until someone chooses, only the Jarvis voice speaks.
  const speakPath = path.join(app.getPath("userData"), "jiwa-speak.txt");
  try {
    speak = fs.readFileSync(speakPath, "utf8") === "on";
  } catch {}
  const quiet = () =>
    !!(dictation || adapter.state().voice);
  function speakReply(text) {
    if (!speak || quiet() || !text) return;
    if (speaker) speaker.kill();
    const { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, PATH } =
      process.env;
    const p = (speaker = spawn(
      path.join(SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-File", script("speak.ps1")],
      {
        env: { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, PATH },
        windowsHide: true,
        stdio: ["pipe", "ignore", "ignore"],
      },
    ));
    p.on("error", () => notify("error", "Speech unavailable"));
    p.on("exit", (code) => {
      if (speaker === p) {
        speaker = null;
        if (code) notify("error", "Windows speech could not play");
      }
    });
    p.stdin.on("error", () => {});
    p.stdin.end(String(text).slice(0, 450));
  }
  const pulse = new BrowserWindow({
    width: 340,
    height: 84,
    show: false,
    frame: false,
    transparent: true,
    focusable: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "pulse-preload.js"),
      // The chime plays without a click, even while the card is hidden.
      autoplayPolicy: "no-user-gesture-required",
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  pulse.setIgnoreMouseEvents(true);
  pulse.setContentProtection(true);
  require("./later").loadLater(pulse, path.join(__dirname, "pulse.html"));
  w.on("restore", () => pulse.isDestroyed() || pulse.hide());
  const notify = (kind, text = "") => {
    if (kind === "voice") chime("on");
    if (kind === "mute" || kind === "unmute") chime(kind);
    if (kind === "ended") {
      chime("off");
    }
    if (!w.isDestroyed())
      w.webContents.send("jiwa:event", { kind, text, ...state() });
    if (pulse.isDestroyed() || w.isDestroyed()) return;
    if (kind === "stop") {
      pulse.hide();
      return;
    }
    // The Jarvis notch says it at the top, so no second card in the corner.
    if (adapter.announce) {
      if (!w.isFocused() || w.isMinimized()) adapter.announce(kind, text);
      return;
    }
    // On a Mac with a notch the island already shows this.
    if (
      !w.isFocused() &&
      !adapter.island?.() &&
      [
        "voice",
        "heard",
        "missed",
        "step",
        "busy",
        "done",
        "review",
        "notice",
        "reply",
        "paused",
      ].includes(kind)
    ) {
      const a = require("electron").screen.getPrimaryDisplay().workArea;
      const [width, height] = pulse.getSize();
      pulse.setPosition(a.x + a.width - width - 8, a.y + a.height - height - 8);
      pulse.webContents.send("jiwa:pulse", { kind, text });
      pulse.showInactive();
      clearTimeout(fade);
      // A question or a pause stays until the next event; news fades.
      const keep = ["review", "paused", "notice"].includes(kind);
      fade = setTimeout(
        () => {
          if (pulse.isDestroyed()) return;
          pulse.webContents.send("jiwa:pulse", null);
          fade = setTimeout(() => pulse.isDestroyed() || pulse.hide(), 260);
        },
        keep ? 9000 : kind === "voice" ? 4200 : 3200,
      );
    }
  };
  // Stop ends what is happening.
  function halt() {
    adapter.hush?.();
    expires = 0;
    generation++;
    if (speaker) {
      speaker.kill();
      speaker = null;
    }
    if (dictation) {
      dictation.kill();
      dictation = null;
    }
    if (lab) {
      lab.kill();
      lab = null;
    }
    adapter.stop();
    notify("stop", "Stopped");
  }
  function dictate() {
    const { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, PATH } =
      process.env;
    const p = (dictation = spawn(
      path.join(SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-File", script("dictate.ps1")],
      {
        env: { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, PATH },
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    ));
    adapter.dictating?.();
    notify("dictating", "Starting Windows speech • English US");
    function end(text) {
      if (dictation !== p) return;
      dictation = null;
      p.kill();
      if (text)
        w.webContents.send(
          "jiwa:transcript",
          text.slice(0, 1500),
        );
      notify(
        text ? "dictated" : "error",
        text
          ? "Voice draft ready • review and send"
          : "No speech detected. Check your Windows microphone.",
      );
    }
    require("node:readline")
      .createInterface({ input: p.stdout })
      .on("line", (s) => {
        if (dictation !== p) return;
        if (s === "READY")
          notify("dictating", "Listening locally • one English command");
        if (s.startsWith("TEXT ")) end(s.slice(5));
      });
    p.on("exit", () => end());
    p.on("error", () => end());
    setTimeout(() => end(), 20000).unref();
  }
  function show() {
    if (!w.isDestroyed()) {
      w.restore();
      w.show();
      w.focus();
    }
  }
  function demo() {
    const env = {
      SystemRoot: process.env.SystemRoot,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      APPDATA: process.env.APPDATA,
      USERPROFILE: process.env.USERPROFILE,
      PATH: process.env.PATH,
      TEMP: process.env.TEMP,
    };
    const child = (lab = spawn(
      labPython,
      ["-B", path.join(__dirname, "lab.py")],
      { env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    ));
    notify("lab", "Freefall • starting offline test");
    require("node:readline")
      .createInterface({ input: child.stdout })
      .on("line", (s) => {
        if (lab === child && s.length < 120) notify("lab", s);
      });
    child.on("error", () => {
      if (lab === child) {
        lab = null;
        notify("error", "Freefall environment unavailable");
      }
    });
    child.on("exit", (code) => {
      if (lab === child) {
        lab = null;
        notify(
          code ? "error" : "done",
          code ? "Freefall test failed" : "Offline test completed",
        );
      }
    });
  }
  let lastSite,
    expires = 0;
  async function web(text, chained = false) {
    const tool = adapter.tools?.toolCommand(text);
    if (tool?.page) {
      show();
      w.webContents.send("jiwa:tab", "tools");
      notify("done", "Tools opened");
      return "opened";
    }
    const dest =
      tool?.url || search(text, Date.now() < expires ? lastSite : undefined);
    if (!dest) return false;
    if (openingPage || adapter.state().active) {
      notify("error", "Finish the current task first.");
      return "blocked";
    }
    if (!chained) adapter.dropChain?.();
    if (dest === "query") {
      show();
      w.webContents.send(
        "jiwa:transcript",
        /google/i.test(text) ? "Google par " : "YouTube par ",
      );
      notify(
        "error",
        "Enter your search after the site name, then press Send.",
      );
      return "blocked";
    }
    const id = generation;
    openingPage = true;
    adapter.webCommand?.();
    try {
      // The site is open already: use that tab instead of a new one.
      const reused = await adapter.reusePage?.(dest);
      if (id !== generation) return "blocked";
      const where = reused ? "the tab that was open" : await openPage(dest);
      if (id === generation) {
        adapter.opened?.(dest, where);
        const site = /^https:\/\/www\.(youtube|google)\.com\//.exec(dest)?.[1];
        lastSite = site;
        adapter.replied?.(
          "Opened " + (site || new URL(dest).hostname) + " in " + where,
        );
        expires = site ? Date.now() + 120000 : 0;
        notify(
          "done",
          "Opened " + (site || new URL(dest).hostname) + " in " + where,
        );
        return "opened";
      }
    } catch {
      if (id === generation)
        notify("error", "Browser action interrupted. Check the active window.");
    } finally {
      openingPage = false;
    }
    return "blocked";
  }
  function setTheme(value) {
    nativeTheme.themeSource = value;
    fs.writeFileSync(themePath, value);
  }
  function setSound(on) {
    sound = on === true;
    fs.writeFileSync(soundPath, sound ? "on" : "off");
    if (sound) {
      chimed = 0;
      chime("on");
    }
  }
  function setSpeak(on) {
    speak = on === true;
    fs.writeFileSync(speakPath, speak ? "on" : "off");
    if (!speak && speaker) {
      speaker.kill();
      speaker = null;
    }
    notify("note", speak ? "Spoken replies enabled for text tasks" : "Replies muted");
  }
  // The same settings from the paired phone. Throws with the reason when one
  // cannot change now.
  async function set(op, value) {
    if (op === "theme") setTheme(value);
    else if (op === "sound") setSound(value);
    else if (op === "speak") setSpeak(value);
    else if (op === "liveReplies") adapter.liveReplies(value);
    else if (op === "jarvisKey") {
      if (!adapter.setJarvisKey(value)) throw Error("Another app already uses that key.");
    } else if (op === "sleepAfter") adapter.setSleepAfter(value);
    else {
      if (adapter.state().active || occupied()) throw Error("Stop the current task first.");
      await adapter.taskSetting(op, value, w);
    }
    // The dashboard shows the change too.
    notify("sync");
  }
  ipcMain.handle("jiwa:action", async (e, op, data) => {
    if (
      w.isDestroyed() ||
      e.sender !== w.webContents ||
      e.senderFrame !== w.webContents.mainFrame
    )
      return;
    if (op === "state") return state();
    if (op === "getApiData") return adapter.getApiData?.();
    if (op === "saveCombo") {
      return adapter.saveCombo?.(data) || adapter.getApiData?.();
    }
    if (op === "getChatData") return adapter.getChatData?.();
    if (op === "projects")
      return adapter.tools.recentProjects({ fresh: data === true });
    if (op === "github") return adapter.tools.github();
    if (op === "quit") return void app.quit();
    if (op === "typing") return void adapter.warmUp?.();
    if (op === "pc") return adapter.pcStatus();
    if (op === "system" && typeof data === "string")
      try {
        notify("done", await adapter.system(data));
        return;
      } catch (error) {
        return error.message;
      }
    if (["openProject", "openUrl", "compose"].includes(op))
      try {
        if (op === "openProject")
          notify("done", await adapter.tools.openFolder(data));
        else {
          const url =
            op === "compose"
              ? adapter.tools.composeURL(data)
              : adapter.tools.browseURL(data);
          notify(
            "done",
            "Opened " + new URL(url).hostname + " in " + (await openPage(url)),
          );
        }
        return;
      } catch (error) {
        return error.message;
      }
    if (op === "openVoiceStudio") {
      if (!adapter.openVoiceStudio()) return "VoiceStudio is not installed.";
      return state();
    }
    if (op === "testVoice")
      try {
        await adapter.testVoice();
        return;
      } catch {
        return "VoiceStudio could not speak. Check that it is open and its model is ready.";
      }
    if (op === "chats") return adapter.getChats?.(typeof data === "string" ? data : "");
    if (op === "chat" && typeof data === "string") return adapter.getChat?.(data);
    if (op === "activity") return adapter.getActivity?.();
    if (op === "clearActivity") {
      adapter.memoryAction?.(op);
      return adapter.getActivity?.();
    }
    if (op === "editMemory" && data && typeof data.id === "string" && typeof data.text === "string") {
      adapter.memoryAction?.("edit", data);
      return adapter.getChatData?.();
    }
    if (op === "newChat" || ((op === "openChat" || op === "deleteChat") && typeof data === "string")) {
      adapter.memoryAction?.(op, data);
      return adapter.getChats?.("");
    }
    if (op === "addMemory") {
      adapter.memoryAction?.("add", data);
      return adapter.getChatData?.();
    }
    if (op === "deleteMemory") {
      adapter.memoryAction?.("delete", data);
      return adapter.getChatData?.();
    }
    if (op === "clearMemory") {
      adapter.memoryAction?.("clearMemory");
      return adapter.getChatData?.();
    }
    if (op === "clearChatHistory") {
      adapter.memoryAction?.("clearHistory");
      return adapter.getChatData?.();
    }
    if (
      [
        "chooseFile",
        "showFile",
        "forgetFile",
        "routine",
        "spaceShortcuts",
        "shareDesktop",
        "shareControls",
      ].includes(op)
    ) {
      if (!w.isFocused() || adapter.state().active || occupied())
        return "Stop the current task first.";
      await adapter.taskSetting(op, data, w);
      return state();
    }
    if (op === "analytics" && typeof data === "boolean" && w.isFocused()) {
      await adapter.setAnalytics(data);
      return state();
    }
    if (op === "scan" || op === "install" || op === "daily") {
      if (op === "daily" && typeof data === "boolean") adapter.daily(data);
      if (op === "scan") await adapter.scan();
      if (op === "install" && typeof data === "string")
        await adapter.install(data);
      return state();
    }
    if (op === "theme" && themes.includes(data)) return setTheme(data), state();
    if (op === "sound") return setSound(data), state();
    if (op === "jarvisKey" && typeof data === "string" && w.isFocused())
      return adapter.setJarvisKey(data) ? state() : "Another app already uses that key.";
    if (op === "sleepAfter" && w.isFocused()) return adapter.setSleepAfter(Number(data)), state();
    if (op === "sleepNow") return adapter.sleepNow();
    if (op === "liveReplies" && typeof data === "boolean" && w.isFocused()) {
      adapter.liveReplies(data);
      return state();
    }
    if (op === "speak") return setSpeak(data);
    if (
      op === "stop" ||
      (op === "send" &&
        typeof data === "string" &&
        /^(stop|ruko|रुको)$/i.test(data.trim()))
    )
      return halt();
    if (op === "quit") return app.quit();
    if (
      op === "send" &&
      typeof data === "string" &&
      data.length <= 1500 &&
      adapter.queueFollowUp(data)
    )
      return;
    if (openingPage || lab || dictation || adapter.state().active)
      return "Stop the current task first.";
    if (op === "voice-settings") {
      await adapter.panel("voice");
      return;
    }
    if (op === "dictate" || op === "voice") {
      if (speaker) {
        speaker.kill();
        speaker = null;
      }
      if (op === "dictate" || !adapter.state().direct) {
        dictate();
        return;
      }
    }
    if (op === "demo") {
      demo();
      return;
    }
    if (
      !["bar", "voice", "ai", "main", "ask", "send", "key", "server"].includes(
        op,
      )
    )
      return;
    const id = ++generation;
    const text = op === "send" && typeof data === "string" ? data.trim() : "";
    if (op === "send" && (!text || text.length > 1500))
      return "Use a command up to 1,500 characters.";
    if (op === "send" && (await web(text))) return adapter.record?.(text);
    if (["main", "ai", "ask", "key", "server"].includes(op)) {
      await adapter.panel(op);
      return;
    }
    notify(
      "route",
      op === "bar"
        ? "Floating controls opened"
        : op === "voice"
          ? "Voice requested"
          : "Command submitted",
    );
    // Keep foreground permission until Windows has activated the chosen app.
    // Minimizing first can hand the keyboard to an unrelated window.
    if (op === "send" && adapter.directOpen(text)) {
      await adapter.dispatch(op, text);
      return;
    }
    w.minimize();
    await new Promise((r) => setTimeout(r, 360));
    if (id === generation && !w.isDestroyed()) await adapter.dispatch(op, text);
  });
  // Closing puts the dashboard away; Jarvis goes on in the notch and the tray.
  // Only quitting ends it, so opening it again always finds a window to show.
  let quitting = false;
  app.on("before-quit", () => (quitting = true));
  w.on("close", (event) => {
    if (quitting || !adapter.stays?.()) return;
    event.preventDefault();
    w.hide();
    adapter.closed?.();
  });
  w.once("closed", () => {
    if (speaker) speaker.kill();
    if (dictation) dictation.kill();
    if (lab) lab.kill();
    clearTimeout(fade);
    app.quit();
  });
  w.once("ready-to-show", () => {
    if (!adapter.hidden) show();
    notify("ready", "Windows controller ready");
  });
  w.loadFile(path.join(__dirname, "jiwa.html"));
  const occupied = () =>
    !!(openingPage || lab || dictation || speaker);
  return {
    notify,
    show,
    speakReply,
    maySpeak: () => speak !== false && !quiet(),
    web,
    settings: state,
    set,
    openTab: (id) => w.webContents.send("jiwa:tab", id),
    window: w,
    occupied,
    acknowledge: () => chime("complete"),
  };
}
module.exports = {
  start,
  translateCommand,
  search,
  splitCommand,
  followUp,
  chrome,
  openPage,
};
