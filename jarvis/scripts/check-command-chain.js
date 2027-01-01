// Windows integration check. Two isolated Electron windows stand in for apps.
// Only their handles are eligible for switching. Never launch a real browser.
const { app, BrowserWindow, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const wait = require("node:timers/promises").setTimeout;
const ffi = require("koffi");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-chain-"));
app.setPath("userData", folder);
fs.writeFileSync(path.join(folder, "jiwa-sound.txt"), "off");
fs.writeFileSync(
  path.join(folder, "preferences.json"),
  JSON.stringify({
    provider: "gemini",
    autoListen: false,
    automaticUpdates: false,
    reviewMode: "never",
  }),
);
for (const key of Object.keys(process.env))
  if (/API_KEY|^OPENSKY_/.test(key)) delete process.env[key];
process.env.GEMINI_API_KEY = "test-only";
dialog.showErrorBox = (title, text) => {
  console.error(title, text);
  app.exit(1);
};
const windows = new Map();
require("../app/controls/front").windows = () => (handle) =>
  windows.get(String(ffi.address(handle)));
const launched = [];
const cp = require("node:child_process");
const spawn = cp.spawn;
cp.spawn = (exe, ...args) => {
  if (/(?:chrome|notepad)(?:\.exe)?$/i.test(exe)) {
    launched.push(exe);
    throw Error("Unexpected new app");
  }
  return spawn(exe, ...args);
};
const find = (name) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(name),
  );
async function until(fn, label) {
  for (let i = 0; i < 90; i++) {
    const answer = await fn();
    if (answer) return answer;
    await wait(60);
  }
  throw Error("Timeout waiting for " + label);
}
async function mockWindow(name, title) {
  const win = new BrowserWindow({
    width: 440,
    height: 230,
    show: false,
    webPreferences: { sandbox: true },
  });
  await win.loadURL(
    "data:text/html," +
      encodeURIComponent(
        "<title>" + title + "</title><p>Jiwa offline focus test</p>",
      ),
  );
  const id = win.getNativeWindowHandle().readBigUInt64LE().toString();
  windows.set(id, { name, id: name + ".exe" });
  win.show();
  return win;
}
setTimeout(() => app.exit(2), 90000).unref();
require("../app/main");
(async () => {
  const hub = await until(() => find("jiwa.html"), "dashboard");
  const js = (s) => hub.webContents.executeJavaScript(s);
  await until(
    () =>
      js(
        "typeof pilot !== 'undefined' && !!document.getElementById('spaceShortcuts')",
      ),
    "controls",
  );
  const note = await mockWindow("notepad", "Jiwa offline check - Notepad");
  const video = await mockWindow(
    "chrome",
    "Jiwa offline check - YouTube - Google Chrome",
  );
  hub.show();
  hub.focus();
  await until(() => hub.isFocused(), "dashboard focus");
  const state = () => js("pilot.send('state')");
  for (const key of ["shareDesktop", "spaceShortcuts"]) {
    assert.equal((await state())[key], false);
    for (const value of [true, false]) {
      await js("document.getElementById('" + key + "').click()");
      await until(async () => (await state())[key] === value, key);
    }
  }
  console.log("Both shortcuts and desktop sharing require opt-in.");
  const events = [];
  const fg = () => String(require("../app/native").active());
  const id = (win) => win.getNativeWindowHandle().readBigUInt64LE().toString();
  note.on("focus", () => events.push("notepad"));
  video.on("focus", () => events.push("youtube"));
  note.minimize();
  video.focus();
  await wait(200);
  hub.focus();
  hub.setTitle("Jiwa PR13 offline check");
  console.log(
    "Activate the Jiwa PR13 offline check window to run the focus test.",
  );
  for (let i = 0; i < 600 && fg() !== id(hub); i++) await wait(100);
  assert.equal(
    fg(),
    id(hub),
    "Activate Jiwa PR13 offline check before the test.",
  );
  await wait(750);
  const send = (text) => js("pilot.send('send'," + JSON.stringify(text) + ")");
  await send("Notepad kholo aur Chrome kholo");
  await until(
    () =>
      events.indexOf("notepad") >= 0 &&
      events.lastIndexOf("youtube") > events.indexOf("notepad"),
    "ordered focus",
  );
  await until(async () => !(await state()).active, "chain end");
  assert.ok(!note.isMinimized() && video.isFocused());
  assert.equal(fg(), id(video));
  console.log("Minimized window restored and both app steps ran in order.");
  note.focus();
  await until(() => note.isFocused(), "note");
  await send("YouTube kholo");
  assert.ok(video.isFocused());
  assert.deepEqual(launched, []);
  console.log("Existing YouTube window reused without opening a new tab.");
  await send("Notepad kholo aur Chrome kholo");
  await send("phir Notepad kholo");
  await until(() => fg() === id(video), "second step");
  await until(() => fg() === id(note), "queued follow-up");
  await until(async () => !(await state()).active, "follow-up completion");
  console.log("A queued follow-up ran after the existing chain.");
  await send("Notepad kholo aur Chrome kholo");
  assert.ok(note.isFocused());
  const count = events.length;
  await js("pilot.send('stop')");
  await wait(800);
  assert.equal(events.length, count);
  assert.deepEqual(launched, []);
  console.log("Stop between steps cancels the queued command.");
  app.exit(0);
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
