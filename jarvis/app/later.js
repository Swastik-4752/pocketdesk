// A window that only draws when it is told to, such as the labels on the screen
// or Jarvis's own pointer, needs no page until then. Every open page is a
// process of its own, so its page is loaded with the first message, and the
// messages wait for it.
function loadLater(win, file, { skip = [] } = {}) {
  const wc = win.webContents;
  const send = wc.send.bind(wc);
  let waiting = [];
  let started = false;
  wc.send = (channel, ...args) => {
    if (!waiting) return send(channel, ...args);
    // Nothing is drawn yet, so there is nothing to clear.
    if (!started && skip.includes(channel)) return;
    waiting.push([channel, ...args]);
    if (started) return;
    started = true;
    wc.once("did-finish-load", () => {
      const all = waiting;
      waiting = null;
      for (const message of all) send(...message);
    });
    win.loadFile(file);
  };
  return win;
}
module.exports = { loadLater };
