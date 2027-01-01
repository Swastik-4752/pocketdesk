const { app, BrowserWindow, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const delay = require("node:timers/promises").setTimeout;
require("electron").dialog.showErrorBox = (title, text) => {
  console.error(title, text);
  app.exit(1);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-mic-test-"));
app.setPath("userData", dir);
app.setPath("pictures", dir);
fs.writeFileSync(path.join(dir, "jiwa-sound.txt"), "off");
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
for (const k of Object.keys(process.env))
  if (/API_KEY|^OPENSKY_/.test(k)) delete process.env[k];
fs.writeFileSync(
  path.join(dir, "preferences.json"),
  JSON.stringify({
    provider: "gemini",
    models: { gemini: "gemini-4-live" },
    reviewMode: "matters",
    localVoice: false,
    autoListen: false,
    spaceShortcuts: true,
    automaticUpdates: false,
  }),
);

process.env.GEMINI_API_KEY = "test-only";
const mod = require("../app/gemini");
const requests = [];
let client,
  blocks = 0;
mod.Gemini = class extends mod.Gemini {
  constructor(key, callbacks) {
    super(key, {
      ...callbacks,
      observe: undefined,
      act: async (steps) => {
        requests.push(steps);
        if (steps.length === 1 && steps[0].action === "save_screenshot")
          return callbacks.act(steps);
        return "Done";
      },
    });
    client = this;
  }
  async connect() {
    this.screen = {
      previous: "data:image/jpeg;base64,Ymx1ZQ==",
      update: async () => "Ymx1ZQ==",
      close() {},
    };
  }
  audio() {
    this.streaming = true;
    blocks++;
  }
};
const find = (name) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(name),
  );
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw Error("Timeout: " + fn + " blocks=" + blocks);
}
const sample = { pressed: false, count: 0, modifiers: false };
require("../app/native").spaceKey = () => ({ ...sample });
async function tapSpace() {
  sample.pressed = true;
  sample.count++;
  await delay(85);
  sample.pressed = false;
}
require("../app/main");
(async () => {
  const hub = await until(() => find("jiwa.html"));
  const bar = await until(() => find("bar.html"));
  const js = (s) => hub.webContents.executeJavaScript(s);
  await until(() =>
    js("document.getElementById('model').textContent.includes('Gemini')"),
  );
  await bar.webContents.executeJavaScript(
    `navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d');
      const stream=canvas.captureStream(12);
      const timer=setInterval(()=>{
        if(!stream.active) return clearInterval(timer);
        ctx.fillStyle='blue';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      },65);
      return stream;
    };true`,
  );
  hub.show();
  hub.focus();
  await until(() => hub.isFocused());
  for (const enabled of [false, true]) {
    await js("document.getElementById('liveReplies').click()");
    await until(() =>
      js("pilot.send('state').then(d => d.liveReplies === " + enabled + ")"),
    );
  }
  console.log("Live reply mute and unmute verified");
  await js("document.getElementById('mic').click()");
  await until(() => blocks > 5);
  await tapSpace();
  await until(() => js("pilot.send('state').then(d=>d.muted)"));
  await delay(1200);
  const count = blocks;
  await delay(250);
  assert.equal(blocks, count, "Muting must stop live audio");
  await tapSpace();
  await until(() => blocks > count);
  assert.equal(await js("pilot.send('state').then(d=>d.muted)"), false);
  console.log("Space mutes and resumes the fake microphone");
  assert.equal(
    await js("pilot.send('state').then(d => d.voice && !d.startingMic)"),
    true,
  );

  const barJS = (x) => bar.webContents.executeJavaScript(x);
  const originalInterrupt = client.interrupt.bind(client);
  client.interrupt = () => {
    console.log("Interruption", {
      barFocused: bar.isFocused(),
      typing: require("../app/native").typing(),
    });
    originalInterrupt();
  };
  await client.receive({ spoken: true, transcript: "test audio" });
  await client.receive({ audio: [Buffer.alloc(48000)] });
  await until(() =>
    barJS("replySources.size === 1 && context.state === 'running'"),
  );
  assert.equal(
    await js(
      "document.getElementById('hint').textContent.includes('test audio')",
    ),
    true,
  );
  await client.receive({ started: true });
  await until(() => barJS("replySources.size === 0"));
  console.log(
    "Live audio scheduled, transcript shown and playback interrupted.",
  );
  for (const name of ["chrome", "calculator"]) {
    await client.receive({ spoken: true, transcript: name + " khol lo" });
    await delay(550);
    assert.ok(client.turn, "Paused without a takeover: " + name);
    const step = require("../app/commands").local(name + " khol lo");
    assert.deepEqual(step, { action: "open", text: name });
    await client.receive({
      calls: [{ id: name, name: "desktop", args: { steps: [step] } }],
    });
    await client.receive({ done: true });
    if (client.turn) await client.receive({ done: true });
  }
  assert.equal(requests.length, 2);
  await client.receive({ spoken: true, transcript: "screenshot lo" });
  await client.receive({
    calls: [
      {
        id: "screen",
        name: "desktop",
        args: { steps: [{ action: "save_screenshot" }] },
      },
    ],
  });
  const saved = fs.readdirSync(path.join(dir, "Jiwa"));
  assert.equal(saved.length, 1);
  assert.ok(saved[0].endsWith(".png"));
  assert.equal(await js("pilot.send('state').then(d => d.taskFile)"), saved[0]);
  console.log("Voice to PNG and current file verified on a fake screen");
  await client.receive({ spoken: true, transcript: "open chrome" });
  await delay(100);
  bar.show();
  bar.focus();
  await until(() => barJS("!document.getElementById('carry').hidden"));
  await barJS("document.getElementById('carry').click()");
  await delay(300);
  assert.equal(await barJS("document.getElementById('carry').hidden"), true);
  assert.equal(bar.isFocused(), false);
  assert.equal(requests.length, 3);
  await js("pilot.send('stop')");
  console.log("Voice commands, deliberate pause and resume passed.");
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
