// PocketDesk's live screen helper. PocketDesk starts it when a phone opens the live screen and ends it afterwards.
// It has no server of its own: PocketDesk talks to it over a private process channel and decides who may watch and control.
const { app, BrowserWindow, desktopCapturer, ipcMain, powerMonitor, powerSaveBlocker, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Input, windowsDriver } = require('./input.cjs');
const { Curtain } = require('./curtain.cjs');
const { windowList } = require('./windows.cjs');

if (!process.send || !process.env.PD_LIVE_DATA || !process.env.PD_LIVE_KOFFI) {
  console.error('This is started by PocketDesk.');
  app.exit(1);
}
app.setPath('userData', process.env.PD_LIVE_DATA);
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

let win = null;
let blocker = null;
let input = null;
let driver = null;
let curtain = null;
let windows = null;
let ring = null;
let ringTimer = null;
function clearMark() {
  clearTimeout(ringTimer);
  ring?.destroy();
  ring = null;
}
/** A red outline on the laptop around what the phone pointed at, so Jarvis sees it too. Clicks go through it. */
async function mark({ x, y, w, h }) {
  clearMark();
  if (![x, y, w, h].every((n) => typeof n === 'number' && n >= 0 && n <= 1)) throw new Error('Bad place');
  const d = screen.getPrimaryDisplay().bounds;
  const pad = 8;
  const box = new BrowserWindow({
    x: Math.round(d.x + x * d.width) - pad, y: Math.round(d.y + y * d.height) - pad, width: Math.max(24, Math.round(w * d.width)) + pad * 2, height: Math.max(24, Math.round(h * d.height)) + pad * 2,
    show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, webPreferences: { sandbox: true },
  });
  ring = box;
  box.setIgnoreMouseEvents(true);
  box.setAlwaysOnTop(true, 'screen-saver');
  await box.loadURL('data:text/html,<body style="margin:0;height:100vh;box-sizing:border-box;border:5px solid red;border-radius:18px">');
  if (ring !== box) return;
  box.showInactive();
  ringTimer = setTimeout(clearMark, 60_000);
}
const tell = (m) => process.connected && process.send(m);
process.on('disconnect', async () => {
  input?.setAllowed(false);
  // PocketDesk is gone while the screen is private: lock Windows before the desktop shows again
  if (curtain?.on && !(await curtain.lockAndLift())) curtain.lift();
  await Promise.race([curtain?.lighting, new Promise((r) => setTimeout(r, 9000))]);
  app.exit(0);
});

const isLocked = () => powerMonitor.getSystemIdleState(3600) === 'locked';
// Runs one of the page's functions. userGesture lets it start the screen capture.
const page = (fn, ...args) => win.webContents.executeJavaScript(`live.${fn}(${args.map((a) => JSON.stringify(a ?? null)).join(',')})`, true);

function rest() {
  if (blocker != null) powerSaveBlocker.stop(blocker);
  blocker = null;
}

// Only counts, never what was typed: shows where it stops when private mode misbehaves on some laptop.
let received = 0;
let noting = null;
function noteCounts() {
  clearInterval(noting);
  const file = path.join(process.env.PD_LIVE_DATA, 'private.log');
  const line = (o) => fs.promises.appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`).catch(() => {});
  fs.rmSync(file, { force: true });
  noting = setInterval(async () => {
    if (!curtain.on) return clearInterval(noting);
    line({ received, control: input.allowed, ...curtain.counts, ...(await page('stats').catch((e) => ({ error: e.message }))) });
  }, 3000);
}

// While a window that runs as administrator is in front, Windows refuses our input. The phone is told, so it can explain it.
let adminTimer = null;
function watchAdmin(on) {
  clearInterval(adminTimer);
  let last = false;
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    const now = await windows.stuck().catch(() => last);
    busy = false;
    if (now !== last) page('admin', (last = now)).catch(() => {});
  };
  if (on) adminTimer = setInterval(look, 250);
}

const calls = {
  async start({ quality }) {
    if (blocker == null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    // a tiny pointer move wakes a screen that switched itself off
    for (const step of [1, -1]) driver.mouse(0x1, step, 0, 0);
    await page('start', quality);
    return { locked: isLocked() };
  },
  offer: ({ sdp }) => page('offer', sdp),
  frame: ({ after, width }) => page('frame', after, width),
  control({ on }) {
    input.setAllowed(on);
    watchAdmin(on === true);
    return page('control', on === true);
  },
  input({ events }) {
    received += events.length;
    for (const e of events) input.handle(e);
  },
  /** on: black for people at the laptop. off: shows the screen again, or locks Windows first. */
  async private({ on, lock }) {
    if (on) {
      await curtain.start();
      noteCounts();
    }
    else if (!lock) curtain.lift();
    else if (curtain.on && !(await curtain.lockAndLift())) throw new Error('Windows did not lock');
    return { on: curtain.on };
  },
  windows: () => windows.list(),
  window: ({ win: id }) => (input.allowed ? windows.open(id) : null),
  mark,
  unmark: () => clearMark(),
  async stop() {
    clearMark();
    input.setAllowed(false);
    watchAdmin(false);
    if (!curtain.on) rest(); // while private the laptop stays awake, so the phone can come back
    await page('stop');
  },
};

process.on('message', async (m) => {
  try {
    if (!Object.hasOwn(calls, m?.op)) throw new Error('Unknown request');
    tell({ id: m.id, ok: true, result: (await calls[m.op](m)) ?? null });
  } catch (e) {
    tell({ id: m?.id, ok: false, error: e.message });
  }
});

app.whenReady().then(async () => {
  const koffi = require(process.env.PD_LIVE_KOFFI);
  driver = windowsDriver(koffi);
  input = new Input(driver);
  windows = windowList(koffi);
  input.quiet = () => curtain.on;
  curtain = new Curtain({ BrowserWindow, screen, koffi, dir: process.env.PD_LIVE_DATA, lock: driver.lock, isLocked, onLift: () => tell({ private: false }) });
  session.defaultSession.setDisplayMediaRequestHandler(async (req, done) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const primary = String(screen.getPrimaryDisplay().id);
      const video = sources.find((s) => s.display_id === primary) || sources[0];
      done(video ? { video, ...(req.audioRequested ? { audio: 'loopback' } : {}) } : {});
    } catch {
      done({});
    }
  });
  win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', () => app.exit(1));
  ipcMain.on('input', (e, m) => {
    if (e.sender !== win.webContents) return;
    received++;
    input.handle(m);
  });
  await win.loadFile(path.join(__dirname, 'page.html'));
  for (const [event, locked] of [['lock-screen', true], ['unlock-screen', false]]) powerMonitor.on(event, () => page('locked', locked).catch(() => {}));
  powerMonitor.on('lock-screen', () => curtain.lift());
  let timer = null;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      curtain.changed().catch(() => {}); // the old cover stays
      page('recapture').catch(() => {});
    }, 700);
  };
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, changed);
  powerMonitor.on('unlock-screen', changed);
  tell({ ready: true });
}).catch((e) => {
  console.error(e);
  app.exit(1);
});
app.on('window-all-closed', () => app.exit(0));
