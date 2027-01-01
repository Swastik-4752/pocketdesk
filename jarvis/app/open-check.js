// After Jarvis opens an app, check which app actually came to the front. Only
// names we are sure of are listed. Anything else is unknown and not checked,
// so a slow or unusual app is never reported as wrong.
const { setTimeout: wait } = require("node:timers/promises");

// Windows: the executable of the foreground window, lower case.
// macOS: the bundle identifier of the frontmost application.
const expected = {
  win32: {
    chrome: ["chrome.exe"],
    notes: ["notepad.exe"],
    notepad: ["notepad.exe"],
    textedit: ["notepad.exe"],
    calculator: ["calculatorapp.exe"],
    files: ["explorer.exe"],
    desktop: ["explorer.exe"],
    downloads: ["explorer.exe"],
    documents: ["explorer.exe"],
    pictures: ["explorer.exe"],
    videos: ["explorer.exe"],
    edge: ["msedge.exe"],
    word: ["winword.exe"],
    excel: ["excel.exe"],
    vscode: ["code.exe"],
    slack: ["slack.exe"],
    spotify: ["spotify.exe"],
  },
  darwin: {
    chrome: ["com.google.chrome"],
    notes: ["com.apple.notes"],
    notepad: ["com.apple.textedit"],
    textedit: ["com.apple.textedit"],
    calculator: ["com.apple.calculator"],
    files: ["com.apple.finder"],
    desktop: ["com.apple.finder"],
    downloads: ["com.apple.finder"],
    documents: ["com.apple.finder"],
    pictures: ["com.apple.finder"],
    videos: ["com.apple.finder"],
    browser: ["com.apple.safari"],
    settings: ["com.apple.systempreferences"],
    music: ["com.apple.music"],
    camera: ["com.apple.photobooth"],
    calendar: ["com.apple.ical"],
    mail: ["com.apple.mail"],
    spotify: ["com.spotify.client"],
    slack: ["com.tinyspeck.slackmacgap"],
  },
};
// These host many different apps, so they say nothing about which one opened.
const hosts = new Set(["applicationframehost.exe", "explorer.exe"]);

function expects(name, platform = process.platform) {
  return expected[platform]?.[name] || null;
}

// Resolves to null when the result can't be known, { ok: true } when the
// requested app is in front, or { ok: false, found } with the app's name.
async function checkOpened(
  name,
  {
    front,
    self = [],
    // The app in front before opening. Still seeing it means the new app
    // hasn't appeared yet, which is not a wrong app.
    before = null,
    platform = process.platform,
    timeout = 2500,
    interval = 150,
    signal,
    now = () => performance.now(),
    sleep = wait,
  },
) {
  const want = expects(name, platform);
  if (!want) return null;
  const own = new Set(
    [...self, before?.id].filter(Boolean).map((id) => String(id).toLowerCase()),
  );
  const deadline = now() + timeout;
  let last = null;
  for (;;) {
    signal?.throwIfAborted();
    const app = front();
    const id = app?.id?.toLowerCase();
    if (id && want.includes(id)) return { ok: true };
    // Jarvis's own windows and shared hosts are not an answer. Keep looking.
    if (id && !own.has(id) && !(hosts.has(id) && !want.includes(id)))
      last = app;
    if (now() >= deadline) break;
    await sleep(interval, undefined, signal ? { signal } : undefined);
  }
  return last ? { ok: false, found: last.name || last.id } : null;
}

module.exports = { checkOpened, expects };
